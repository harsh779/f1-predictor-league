'use strict';

/** One hosting service for both: the app runs f1-live-api itself. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const APP = path.join(__dirname, '..', '..');
const API = process.env.F1_LIVE_API_DIR || path.join(APP, '..', 'f1-live-api');
const PORTS = { sim: 4720, api: 4721, app: 4722 };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const json = async url => { const response = await fetch(url); return { status: response.status, body: await response.json().catch(() => null) }; };
async function until(what, check, log, ms = 20_000) {
    const end = Date.now() + ms;
    while (Date.now() < end) { try { const value = await check(); if (value) return value; } catch { /* not up yet */ } await sleep(100); }
    throw new Error(`Timed out waiting for ${what}\n${log().slice(-2000)}`);
}

test('the app runs the data service itself', { skip: !fs.existsSync(path.join(API, 'tools')) && 'f1-live-api is not available' }, async t => {
    const { Simulator } = require(path.join(API, 'tools', 'simulator', 'simulator.js'));
    const calendar = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', fs.readdirSync(path.join(__dirname, 'fixtures')).find(name => /2027/.test(name))), 'utf8'));
    const sim = new Simulator({ season: 2027, races: calendar.races || calendar });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'f1-embedded-'));
    await sim.listen(PORTS.sim);
    let log = '';
    const app = spawn(process.execPath, ['server.js'], { cwd: APP, env: {
        PATH: process.env.PATH, HOME: process.env.HOME, PORT: PORTS.app, F1_SEASON: '2027', ENABLE_LOCAL_AUTH: '1', JWT_SECRET: 'app-only-secret',
        F1_TIMING_API: 'embedded', DATA_SERVICE_PORT: PORTS.api, F1_LIVE_API_DIR: API, DATA_DIR: path.join(dir, 'api'), TURSO_DATABASE_URL: `file:${dir}/both.db`,
        F1_LIVE_ORIGIN: `http://127.0.0.1:${PORTS.sim}`, F1_SITE_ORIGIN: `http://127.0.0.1:${PORTS.sim}`
    } });
    for (const stream of [app.stdout, app.stderr]) stream.on('data', chunk => { log += chunk; });
    const exited = new Promise(resolve => app.once('exit', (code, signal) => resolve({ code, signal })));
    t.after(async () => { app.kill('SIGKILL'); await sim.close(); fs.rmSync(dir, { recursive: true, force: true }); });
    const child = () => Number(execFileSync('pgrep', ['-P', String(app.pid)]).toString().trim().split('\n')[0]);

    await until('the feed', () => sim.sockets.size === 1, () => log);
    const race = await until('the next race', async () => { const r = await json(`http://127.0.0.1:${PORTS.app}/api/next-race`); return r.status === 200 && r.body; }, () => log);
    assert.equal(race.totalRounds, 24);

    await t.test('the data service is reachable only from this machine, and does not know the app\'s secrets', async () => {
        const outside = Object.values(os.networkInterfaces()).flat().find(address => address.family === 'IPv4' && !address.internal);
        if (outside) await assert.rejects(fetch(`http://${outside.address}:${PORTS.api}/status`, { signal: AbortSignal.timeout(3000) }));
        assert.doesNotMatch(execFileSync('ps', ['eww', '-o', 'command=', '-p', String(child())]).toString(), /app-only-secret/);
    });

    await t.test('a crash of the data service leaves the app running, and it comes back', async () => {
        const before = child();
        process.kill(before, 'SIGKILL');
        assert.equal((await json(`http://127.0.0.1:${PORTS.app}/healthz`)).status, 200);
        await until('a new data service', () => { const now = child(); return now && now !== before && sim.sockets.size === 1; }, () => log);
        assert.equal((await json(`http://127.0.0.1:${PORTS.app}/api/next-race`)).status, 200);
    });

    await t.test('stopping the app stops both', async () => {
        const pid = child();
        app.kill('SIGTERM');
        assert.deepEqual(await exited, { code: 0, signal: null });
        assert.throws(() => process.kill(pid, 0), /ESRCH/);
        assert.match(log, /\[SHUTDOWN\] SIGTERM/);
    });
});
