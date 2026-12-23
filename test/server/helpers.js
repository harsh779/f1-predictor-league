'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const jwt = require('jsonwebtoken');
const { openDatabase } = require('../../src/db');
const { migrate } = require('../../src/migrations');
const { loadSeasonFile } = require('../../src/config');
const { createServices, createApp } = require('../../src/app');

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const quiet = { log() {}, warn() {}, error() {} };
const seasonData = loadSeasonFile(2026);
const GRID = seasonData.teams.flatMap(team => team.drivers.map(driver => ({ name: driver.name, num: driver.num, team: team.name })));
const PICKS = {
    p1: 'George Russell', p2: 'Kimi Antonelli', p3: 'Charles Leclerc', p10: 'Pierre Gasly', p11: 'Liam Lawson', p21: 'Fernando Alonso', p22: 'Lance Stroll',
    c1: 'Mercedes', c2: 'Ferrari', c5: 'Haas', c6: 'Racing Bulls', c11: 'Aston Martin', w_race_loser: 'Lando Norris'
};

/** A calendar as f1-live-api sends it. Races are one week apart from `first`. */
function makeCalendar(season, count = 5, first = Date.UTC(season, 2, 8, 14)) {
    return Array.from({ length: count }, (_, index) => {
        const start = first + index * 7 * DAY;
        const at = offset => new Date(start + offset).toISOString();
        const hasSprint = index === 1;
        return {
            season, slug: `race-${index + 1}`, round: index + 1, name: `Test ${index + 1} Grand Prix`, hasSprint, country: 'Testland', country_code: 'GB', lat: 1, lon: 2,
            track: { length_km: 5, laps: 50, corners: 12, first_gp: 2000, lap_record: '1:20.000' },
            sessions: { fp1: at(-2 * DAY), ...(hasSprint ? { sprint_qualifying: at(-47 * HOUR), sprint: at(-DAY - 4 * HOUR) } : { fp2: at(-45 * HOUR), fp3: at(-27 * HOUR) }), qualifying: at(-DAY), race: at(0) }
        };
    });
}

function session(name, order = GRID.map(driver => driver.name), out = []) {
    const rows = order.map((driver, index) => ({ ...GRID.find(item => item.name === driver), position: index + 1 }));
    return {
        meta: { session_name: name },
        drivers: Object.fromEntries(rows.map(row => [row.num, { name: row.name, team: row.team }])),
        results: rows.map(row => ({ driver_number: String(row.num), position: row.position, retired: out.includes(row.name), stopped: false }))
    };
}
const weekend = (season, slug, sessions) => ({ season, slug, sessions });

/** The real app on a real port, with a fake data service, a fake clock and a fresh database. */
async function startApp({ season = 2026, now = Date.UTC(season, 2, 1), calendar = makeCalendar(season), dbFile, databaseUrl, discord = false, config: extra = {} } = {}) {
    const dir = dbFile || databaseUrl ? null : fs.mkdtempSync(path.join(os.tmpdir(), 'f1-league-'));
    const url = databaseUrl || `file:${dbFile || path.join(dir, 'test.db')}`;
    const db = openDatabase({ url, rememberFrom: 0 }); // from the start, so that every test would notice an old answer
    await migrate(db, quiet);
    await db.run("INSERT INTO seasons (season, status) VALUES (?, 'open') ON CONFLICT DO NOTHING", [season]);

    const world = { now, calendar, weekends: {}, status: { live: false, session: {} }, down: false, requests: [], messages: [], pushes: [], pushStatus: null, google: null, routes: {} };
    const respond = status => { const error = new Error(`HTTP ${status}`); error.response = { status, data: {} }; throw error; };
    const http = {
        async get(address) {
            const { pathname, hostname } = new URL(address);
            world.requests.push(pathname);
            if (hostname.endsWith('googleapis.com')) return { data: world.google };
            if (world.down) respond(503);
            if (pathname in world.routes) return { data: world.routes[pathname] };
            if (pathname === '/calendar') return { data: world.calendar };
            if (pathname === '/status') return { data: world.status };
            const slug = pathname.match(/^\/results\/race\/(.+)$/)?.[1];
            if (slug) return world.weekends[slug] ? { data: world.weekends[slug] } : respond(404);
            return respond(404);
        },
        async post(address, body) {
            if (address.includes('googleapis')) return { data: { access_token: 'token' } };
            if (world.discordDown) respond(404);
            world.messages.push(body.content);
            return { data: {} };
        }
    };
    const config = {
        version: 'test', port: 0, appUrl: 'http://localhost', production: false, season, seasonData: { ...seasonData, season }, jwtSecret: 'test-secret',
        timingApi: { url: 'http://timing.test', key: '' }, google: { clientId: 'client', clientSecret: 'secret' }, discordWebhook: discord ? 'http://discord.test/hook' : '',
        adminAuthIds: new Set(), devLogin: false, ...extra
    };
    const services = createServices({ config, db, now: () => world.now, http, log: quiet, sendPush: async (target, body, options) => {
        const status = typeof world.pushStatus === 'function' ? world.pushStatus(target) : world.pushStatus;
        if (status) throw Object.assign(new Error(`HTTP ${status}`), { statusCode: status });
        world.pushes.push({ endpoint: target.endpoint, options, ...JSON.parse(body) });
    } });
    // Lets a request without `as` pass as somebody who is signed in.
    const { isKnown } = services.players;
    services.players.isKnown = async authId => authId === 'google_visitor' || isKnown(authId);
    for (const lookup of ['byAuthId', 'bySession']) {
        const real = services.players[lookup];
        services.players[lookup] = async authId => (authId === 'google_visitor' ? { id: 0, name: 'Visitor', auth_id: authId, member: 1 } : real(authId));
    }
    const server = await new Promise(resolve => { const listener = createApp(services).listen(0, '127.0.0.1', () => resolve(listener)); });
    const base = `http://127.0.0.1:${server.address().port}`;

    async function call(method, target, { as, body, headers = {}, cookie, anonymous = false } = {}) {
        // Without `as` the caller is signed in as nobody in particular.
        const session_ = !anonymous && `f1_session=${jwt.sign({ auth_id: as?.auth_id || 'google_visitor' }, config.jwtSecret)}`;
        const response = await fetch(base + target, {
            method, redirect: 'manual', body: body === undefined ? undefined : JSON.stringify(body),
            headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), cookie: cookie || session_ || '', ...headers }
        });
        const text = await response.text();
        let json = null;
        try { json = JSON.parse(text); } catch { /* not JSON */ }
        return { status: response.status, json, text, headers: response.headers };
    }
    let counter = 0;
    async function addPlayer(name, { admin = false, linked = true, member = true } = {}) {
        counter += 1;
        const authId = linked ? `google_${counter}` : null;
        const id = await services.players.create({ name, authId, member });
        if (admin) await db.run('UPDATE players SET is_admin = 1 WHERE id = ?', [id]);
        return { id, name, auth_id: authId };
    }
    async function stop() {
        await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
        db.close();
        if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
    return {
        base, world, db, services, call, addPlayer, stop,
        get: (target, options) => call('GET', target, options), /** Picks of somebody who has not confirmed yet are sent again after confirming, unless `strict`. */
        async post(target, body, options) {
            const send = () => call('POST', target, { ...options, body: body ?? {} });
            const answer = await send();
            if (answer.json?.code !== 'NOT_PLAYING' || options?.strict) return answer;
            await call('POST', '/api/play', { ...options, body: {} });
            return send();
        },
        /** Go to just after a race has finished and publish its result. */
        finish(round, { order, qualifying, out, sprint, sprintQualifying } = {}) {
            const race = world.calendar[round - 1];
            world.now = Date.parse(race.sessions.race) + 5 * HOUR;
            world.weekends[race.slug] = weekend(season, race.slug, [session('Qualifying', qualifying), session('Race', order, out),
                ...(race.hasSprint ? [session('Sprint Qualifying', sprintQualifying), session('Sprint', sprint)] : [])]);
        },
        beforeLock(round) { world.now = Date.parse(world.calendar[round - 1].sessions.fp1) - HOUR; },
        total: async player => (await services.league.standings()).find(row => row.player_id === player.id)?.total_score
    };
}

module.exports = { HOUR, DAY, GRID, PICKS, quiet, seasonData, makeCalendar, session, weekend, startApp };
