'use strict';

/**
 * One season through the two real services, against a simulated Formula 1.
 *
 * The oracle is history: the picks and scores are the ones the league recorded for
 * the 2026 Chinese Grand Prix, and the sessions end exactly as F1 reported them.
 *
 * Needs f1-live-api next to this repository, or its path in F1_LIVE_API_DIR.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const APP = path.join(__dirname, '..', '..');
const API = process.env.F1_LIVE_API_DIR || path.join(APP, '..', 'f1-live-api');
const PORTS = { sim: 4710, api: 4711, app: 4712, discord: 4713 };
const HOUR = 3600e3;
const CLOCK = path.join(__dirname, 'clock.js');
const available = fs.existsSync(path.join(API, 'tools', 'simulator', 'simulator.js'));

const calendar = require('./fixtures/calendar-2026.json');
const entries = require('./fixtures/china-picks.json');
const saved = name => JSON.parse(fs.readFileSync(path.join(API, 'src/data/results', `2026_R02_${name}.json`), 'utf8'));
const truth = { sprint_qualifying: saved('Sprint_Qualifying'), sprint: saved('Sprint'), qualifying: saved('Qualifying'), race: saved('Race') };
const order = result => [...result.results].sort((a, b) => a.position - b.position).map(row => row.driver_number);
const facts = result => [...result.results].sort((a, b) => a.position - b.position).map(row => `${row.position} ${row.driver_number} ${Boolean(row.retired)} ${Boolean(row.stopped)}`);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

test('a season with a simulated Formula 1', { skip: !available && 'f1-live-api is not next to this repository', timeout: 240_000 }, async t => {
    const { Simulator } = require(path.join(API, 'tools', 'simulator', 'simulator.js'));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'f1-weekend-'));
    const clockFile = path.join(dir, 'clock');
    const china = calendar.find(race => race.slug === 'china');
    const sim = new Simulator({ season: 2026, races: calendar });
    const messages = [];
    const discord = http.createServer((req, res) => {
        let body = '';
        req.on('data', chunk => { body += chunk; });
        req.on('end', () => { messages.push(JSON.parse(body).content); res.writeHead(204).end(); });
    });
    const running = {};
    const logs = { api: '', app: '' };

    function setTime(time) {
        fs.writeFileSync(clockFile, String(new Date(time).getTime() - Date.now()));
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40); // both services re-read the file every 20 ms
    }
    const at = (key, offset = 0) => setTime(Date.parse(china.sessions[key]) + offset);

    function start(name) {
        const common = { PATH: process.env.PATH, HOME: process.env.HOME, TEST_CLOCK_FILE: clockFile, F1_SEASON: '2026' };
        const [cwd, file, env] = name === 'api'
            ? [API, 'src/index.js', { PORT: PORTS.api, DATA_DIR: path.join(dir, 'api'), API_KEYS: 'weekend-key', TURSO_DATABASE_URL: `file:${dir}/api.db`, TURSO_AUTH_TOKEN: 'local',
                F1_LIVE_ORIGIN: `http://127.0.0.1:${PORTS.sim}`, F1_SITE_ORIGIN: `http://127.0.0.1:${PORTS.sim}` }]
            : [APP, 'server.js', { PORT: PORTS.app, F1_TIMING_API: `http://127.0.0.1:${PORTS.api}`, F1_TIMING_API_KEY: 'weekend-key', TURSO_DATABASE_URL: `file:${dir}/app.db`, JWT_SECRET: 'weekend',
                ENABLE_LOCAL_AUTH: '1', DISCORD_WEBHOOK: `http://127.0.0.1:${PORTS.discord}/hook` }];
        const child = spawn(process.execPath, ['-r', CLOCK, file], { cwd, env: { ...common, ...env } });
        for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { logs[name] += chunk; });
        running[name] = child;
    }
    async function kill(name) {
        const child = running[name];
        if (!child || child.exitCode !== null || child.signalCode) return;
        const gone = new Promise(resolve => child.once('exit', resolve));
        child.kill('SIGKILL'); // a crash, not a polite stop
        await gone;
    }
    const request = async (base, method, target, { cookie, body, headers } = {}) => {
        const response = await fetch(base + target, { method, redirect: 'manual', headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), ...headers }, body: body && JSON.stringify(body) });
        const text = await response.text();
        let json = null;
        try { json = JSON.parse(text); } catch { /* page */ }
        return { status: response.status, json, cookie: response.headers.getSetCookie?.()[0]?.split(';')[0] };
    };
    const app = (method, target, options) => request(`http://127.0.0.1:${PORTS.app}`, method, target, options);
    const api = target => request(`http://127.0.0.1:${PORTS.api}`, 'GET', target, { headers: { 'x-api-key': 'weekend-key' } }).then(response => response.json);
    async function until(what, check, ms = 20_000) {
        const end = Date.now() + ms;
        let last;
        while (Date.now() < end) {
            try { last = await check(); if (last) return last; } catch (error) { last = error.message; }
            await sleep(100);
        }
        throw new Error(`Timed out waiting for ${what}. Last: ${JSON.stringify(last)}\nAPI log:\n${logs.api.slice(-1500)}\nApp log:\n${logs.app.slice(-1500)}`);
    }
    const signIn = async name => (await app('GET', `/auth/local-dev?as=${encodeURIComponent(name)}`)).cookie;
    const stored = async name => (await api('/results/race/china')).sessions.find(item => item.meta.session_name === name);
    const apiConnected = () => until('the live feed', async () => (await api('/status')).connected && sim.sockets.size === 1);
    const scoreMessages = () => messages.filter(text => text.startsWith('**Scores: Chinese'));

    t.after(async () => {
        await Promise.all([kill('api'), kill('app')]);
        await sim.close();
        discord.close();
        fs.rmSync(dir, { recursive: true, force: true });
    });

    await sim.listen(PORTS.sim);
    await new Promise(resolve => discord.listen(PORTS.discord, '127.0.0.1', resolve));
    const players = {};
    let admin;

    await t.test('before the season: both services start and champion picks are taken', async () => {
        setTime(Date.parse(calendar[0].sessions.fp1) - 200 * HOUR);
        start('api');
        await until('the calendar', async () => (await api('/calendar'))?.length === 23);
        start('app');
        await until('the app', async () => (await app('GET', '/api/next-race')).json?.slug === 'australia');
        admin = await signIn('admin');
        for (const { player } of entries) players[player] = await signIn(player);
        const pick = (player, driver, team) => app('POST', '/api/season-picks', { cookie: players[player], body: { season_driver: driver, season_constructor: team } });
        assert.equal((await pick('Player A', 'Kimi Antonelli', 'Mercedes')).status, 200);
        assert.equal((await pick('Player B', 'Max Verstappen', 'Mercedes')).status, 200);
        assert.deepEqual((await app('GET', '/api/season-leaderboard')).json, []);
    });

    await t.test('a reminder goes out, picks arrive until the last second and stay secret', async () => {
        at('sprint_qualifying', -23 * HOUR);
        await until('the reminder', () => messages.some(text => text.includes('Make your picks: Chinese')));
        const submit = (entry, picks = entry.picks) => app('POST', '/predict', { cookie: players[entry.player], body: picks });
        for (const entry of entries.slice(0, 5)) assert.equal((await submit(entry)).status, 200, entry.player);
        assert.equal((await app('GET', '/api/predictions', { cookie: players['Player A'] })).json.code, 'PICKS_HIDDEN');
        at('sprint_qualifying', -65_000);
        assert.equal((await submit(entries[5])).status, 200);
        at('sprint_qualifying', -59_000);
        assert.equal((await submit(entries[0], { ...entries[0].picks, w_race_loser: 'Lando Norris' })).json.code, 'PICKS_LOCKED');
        assert.equal((await app('GET', '/api/predictions', { cookie: players['Player A'] })).json.length, 6);
        await until('the lock notice', () => messages.some(text => text.includes('Picks are locked: Chinese')));
    });

    async function run(key, name, { grid, during = async () => {}, laps = 4, ending = async () => {} }) {
        at(key, -5 * 60_000);
        sim.startSession(china, key, truth[key], grid);
        at(key);
        sim.status('Started');
        for (let i = 0; i < laps; i += 1) { sim.lap(); await sleep(30); }
        await until(`${name} to be live`, async () => (await api('/status')).live && (await api('/status')).session.Name === name);
        await during();
        await ending();
        sim.finish();
        sim.status('Finished');
        await until(`${name} to be stored`, async () => (await stored(name))?.results.length === 22);
    }
    async function finalise(key, name) {
        sim.status('Finalised');
        await until(`${name} to be final`, async () => (await stored(name))?.meta.session_status === 'Finalised');
        assert.deepEqual(facts(await stored(name)), facts(truth[key]), name);
    }
    /** The live board must equal what a perfect client would hold. */
    async function boardMatches() {
        const lines = sim.topics.TimingData.Lines;
        const stints = sim.topics.TimingAppData.Lines;
        await until('the live board to be right', async () => {
            const { json: board } = await app('GET', '/api/live/board');
            if (!board.live || board.timing.drivers.length !== 22) return false;
            const wrong = board.timing.drivers.filter(row => {
                const line = lines[row.driver_number];
                return String(row.position) !== line.Position || row.tyre_compound !== 'MEDIUM' || row.laps_completed !== line.NumberOfLaps
                    || row.sectors.some((sector, i) => sector.value !== line.Sectors[i].Value) || row.tyre_laps !== stints[row.driver_number].Stints[0].TotalLaps;
            });
            return wrong.length === 0;
        });
    }

    /** What a player sees in Chrome while the race is running. */
    async function liveScreen() {
        const { chromium } = require('playwright-core');
        const browser = await chromium.launch({ channel: 'chrome' });
        try {
            for (const [width, height] of [[390, 844], [1440, 900]]) {
                const context = await browser.newContext({ viewport: { width, height } });
                const [name, value] = players['Player A'].split('=');
                await context.addCookies([{ name, value, url: `http://localhost:${PORTS.app}` }]);
                await context.addInitScript(offset => {
                    const Real = Date;
                    window.Date = class extends Real { constructor(...args) { super(...(args.length ? args : [Real.now() + offset])); } static now() { return Real.now() + offset; } };
                }, Number(fs.readFileSync(clockFile, 'utf8')));
                const page = await context.newPage();
                const errors = [];
                page.on('pageerror', error => errors.push(error.message));
                page.on('console', message => message.type() === 'error' && errors.push(message.text()));
                await page.goto(`http://localhost:${PORTS.app}/#live`);
                const leader = sim.current.result.drivers[Object.entries(sim.topics.TimingData.Lines).find(([, line]) => line.Position === '1')[0]].acronym;
                await until('the Live screen', async () => (await page.innerText('main')).includes(leader), 8000)
                    .catch(async error => { throw new Error(`${error.message.slice(0, 120)}\nThe page shows:\n${await page.innerText('body')}\n${errors.join('\n')}`); });
                const text = await page.innerText('main');
                const missing = Object.values(sim.current.result.drivers).filter(driver => !text.includes(driver.acronym));
                assert.deepEqual(missing.map(driver => driver.name), []);
                if (process.env.WEEKEND_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.WEEKEND_SCREENSHOTS, `live-${width}.png`) });
                assert.deepEqual(errors, []);
                await context.close();
            }
        } finally {
            await browser.close();
        }
    }

    await t.test('Sprint Qualifying is shown live and stored exactly', async () => {
        await run('sprint_qualifying', 'Sprint Qualifying', { during: boardMatches });
        await finalise('sprint_qualifying', 'Sprint Qualifying');
    });

    await t.test('Sprint: red flag and lost connection change nothing, and the Sprint is never scored as the race', async () => {
        await run('sprint', 'Sprint', {
            grid: order(truth.sprint_qualifying),
            during: async () => {
                ['GREEN LIGHT', 'YELLOW IN SECTOR 2', 'RED FLAG'].forEach(text => sim.control(text));
                sim.radio('44');
                sim.track('5', 'Red');
                sim.status('Aborted');
                await until('the red flag', async () => { const { json } = await app('GET', '/api/live/board'); return json.live && json.status.track_status?.Message === 'Red' && json.raceControl.length === 3; });
                for (let i = 0; i < 2; i += 1) { sim.drop(); await until('a reconnect', () => sim.sockets.size === 1); }
                sim.status('Started');
                sim.track('1', 'AllClear');
                sim.lap();
                await boardMatches();
                assert.equal((await api('/race-control')).length, 3, 'reconnecting repeats nothing');
                assert.equal((await api('/team-radio')).total, 1);
            }
        });
        await finalise('sprint', 'Sprint');
        await sleep(8000); // longer than one scoring check
        assert.equal(scoreMessages().length, 0);
    });

    await t.test('Qualifying: the data service crashes mid-session and returns on an empty disk', async () => {
        await run('qualifying', 'Qualifying', {
            during: async () => {
                await sleep(800); // state is saved every half second of test time
                await kill('api');
                fs.rmSync(path.join(dir, 'api'), { recursive: true, force: true });
                sim.lap();
                start('api');
                await apiConnected();
                await boardMatches();
                assert.equal((await stored('Sprint')).results.length, 22, 'earlier sessions came back');
            }
        });
        await finalise('qualifying', 'Qualifying');
    });

    await t.test('Race: many viewers, a broken calendar page, the feed lost at the flag, and an app crash', async () => {
        await run('race', 'Race', {
            grid: order(truth.qualifying),
            laps: 8,
            during: async () => {
                sim.brokenPages.add('japan');
                const boards = await Promise.all(Array.from({ length: 100 }, () => app('GET', '/api/live/board')));
                assert.ok(boards.every(board => board.status === 200 && board.json.live));
                await boardMatches();
                await liveScreen();
            },
            ending: async () => {
                sim.drop({ stayDown: true });
                await kill('app');
                setTimeout(() => sim.up(), 1500);
            }
        });
        start('app');
        await until('the app', async () => (await app('GET', '/healthz')).status === 200);
        at('race', 2 * HOUR);
        const early = await app('POST', '/api/finalize', { cookie: admin, body: { round: 2 } });
        assert.equal(early.status, 409, 'a provisional result is not scored');
        assert.equal(scoreMessages().length, 0);
        assert.equal((await api('/calendar')).length, 23, 'no race disappears because one page failed');
    });

    await t.test('the race is scored without anyone pressing a button, exactly as history recorded it', async () => {
        await finalise('race', 'Race');
        await until('automatic scoring', () => scoreMessages().length === 1, 40_000);
        const table = (await app('GET', '/api/season-leaderboard')).json;
        const totals = Object.fromEntries(table.map(row => [row.name.replace('Dev ', ''), row.total_score]));
        assert.deepEqual(totals, Object.fromEntries(entries.map(entry => [entry.player, entry.score])));
    });

    await t.test('restarting everything afterwards keeps the result and sends nothing twice', async () => {
        await Promise.all([kill('api'), kill('app')]);
        fs.rmSync(path.join(dir, 'api'), { recursive: true, force: true });
        start('api');
        await apiConnected();
        start('app');
        await sleep(14_000); // the first scoring check runs after ten seconds
        assert.deepEqual(facts(await stored('Race')), facts(truth.race));
        assert.equal(scoreMessages().length, 1);
        const again = await app('POST', '/api/rescore', { cookie: admin, body: { round: 2 } });
        assert.deepEqual(again.json.changes, []);
    });

    await t.test('the next race opens, and closing the season pays the champion bonuses', async () => {
        at('race', 5 * HOUR);
        assert.deepEqual((await until('the next race', async () => { const { json } = await app('GET', '/api/next-race'); return json.slug === 'japan' && json; })).status, 'open');
        setTime(Date.parse(calendar.at(-1).sessions.race) + 30 * HOUR);
        assert.equal((await app('GET', '/api/me', { cookie: admin })).status, 401, 'a sign-in lasts thirty days');
        admin = await signIn('admin');
        await until('every race to be settled', async () => (await app('GET', '/api/admin/races', { cookie: admin })).json.every(race => ['completed', 'skipped'].includes(race.status)), 30_000);
        const closed = await app('POST', '/api/admin/season-close', { cookie: admin, body: { driverChampion: 'Kimi Antonelli', constructorChampion: 'Mercedes' } });
        assert.equal(closed.status, 200, JSON.stringify(closed.json));
        const bonus = { 'Player A': 75, 'Player B': 25 };
        for (const row of (await app('GET', '/api/season-leaderboard')).json) {
            const name = row.name.replace('Dev ', '');
            assert.equal(row.total_score, entries.find(entry => entry.player === name).score + (bonus[name] || 0), name);
        }
    });
});
