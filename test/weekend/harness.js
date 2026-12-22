'use strict';

/** Runs both real services against the Formula 1 simulator, with a clock the test controls. */
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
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

const order = result => [...result.results].sort((a, b) => a.position - b.position).map(row => row.driver_number);
const facts = result => [...result.results].sort((a, b) => a.position - b.position).map(row => `${row.position} ${row.driver_number} ${Boolean(row.retired)} ${Boolean(row.stopped)}`);
const remote = process.env.WEEKEND_REMOTE ? require('./remote-database') : null;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/** The 2026 Chinese Grand Prix weekend as F1 reported it. */
function chineseWeekend() {
    const saved = name => JSON.parse(fs.readFileSync(path.join(API, 'src/data/results', `2026_R02_${name}.json`), 'utf8'));
    return { sprint_qualifying: saved('Sprint_Qualifying'), sprint: saved('Sprint'), qualifying: saved('Qualifying'), race: saved('Race') };
}

async function createWorld(t, { season, calendar, slug, truth }) {
    const { Simulator } = require(path.join(API, 'tools', 'simulator', 'simulator.js'));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'f1-weekend-'));
    const clockFile = path.join(dir, 'clock');
    // By default local files. npm run test:weekend:remote puts both behind a real libSQL server.
    const databases = remote ? await remote.fresh() : { api: `file:${dir}/api.db`, app: `file:${dir}/app.db` };
    const weekend = calendar.find(race => race.slug === slug);
    const sim = new Simulator({ season, races: calendar });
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
    const at = (key, offset = 0) => setTime(Date.parse(weekend.sessions[key]) + offset);

    function start(name) {
        const common = { PATH: process.env.PATH, HOME: process.env.HOME, TEST_CLOCK_FILE: clockFile, F1_SEASON: String(season) };
        const [cwd, file, env] = name === 'api'
            ? [API, 'src/index.js', { PORT: PORTS.api, DATA_DIR: path.join(dir, 'api'), API_KEYS: 'weekend-key', TURSO_DATABASE_URL: databases.api, TURSO_AUTH_TOKEN: 'local',
                F1_LIVE_ORIGIN: `http://127.0.0.1:${PORTS.sim}`, F1_SITE_ORIGIN: `http://127.0.0.1:${PORTS.sim}` }]
            : [APP, 'server.js', { PORT: PORTS.app, F1_TIMING_API: `http://127.0.0.1:${PORTS.api}`, F1_TIMING_API_KEY: 'weekend-key', TURSO_DATABASE_URL: databases.app, JWT_SECRET: 'weekend',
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
    const open = (method, target, options) => request(`http://127.0.0.1:${PORTS.app}`, method, target, options);
    // Somebody who is signed in. No expiry, because the clock jumps by months.
    const anyone = `f1_session=${jwt.sign({ auth_id: 'dev_visitor' }, 'weekend')}`;
    let entered = null;
    /** Picks of somebody who has not confirmed yet are sent again after confirming. */
    const app = async (method, target, options) => {
        if (!options?.cookie) await (entered ||= open('GET', '/auth/local-dev?as=visitor').catch(error => { entered = null; throw error; }));
        const answer = await open(method, target, { cookie: anyone, ...options });
        if (answer.json?.code !== 'NOT_PLAYING') return answer;
        await open('POST', '/api/play', { ...options, body: {} });
        return open(method, target, options);
    };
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
    const signIn = async name => (await open('GET', `/auth/local-dev?as=${encodeURIComponent(name)}`)).cookie;
    const stored = async name => (await api(`/results/race/${slug}`)).sessions.find(item => item.meta.session_name === name);
    const apiConnected = () => until('the live feed', async () => (await api('/status')).connected && sim.sockets.size === 1);
    const scoreMessages = () => messages.filter(text => text.startsWith(`**Scores: ${weekend.name}`));

    t.after(async () => {
        await Promise.all([kill('api'), kill('app')]);
        await sim.close();
        discord.close();
        remote?.stop();
        fs.rmSync(dir, { recursive: true, force: true });
    });

    await sim.listen(PORTS.sim);
    await new Promise(resolve => discord.listen(PORTS.discord, '127.0.0.1', resolve));
    const players = {};

    async function run(key, name, { grid, gridPos, lateInfo, during = async () => {}, laps = 4, ending = async () => {} }) {
        at(key, -5 * 60_000);
        sim.startSession(weekend, key, truth[key], { order: grid, gridPos, lateInfo });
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

    return { dir, databases, sim, messages, logs, players, setTime, at, start, kill, app, api, until, signIn, stored, apiConnected, scoreMessages, run, finalise, boardMatches, liveScreen };
}

module.exports = { available, HOUR, order, facts, sleep, chineseWeekend, createWorld };
