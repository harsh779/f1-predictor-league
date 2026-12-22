'use strict';

/**
 * A race at real speed on the machine that will run the app: a stand-in for Formula 1,
 * and the app with the embedded data service. Start test/load/viewers.js elsewhere.
 *
 *   PORT=3000 node test/load/race-host.js
 *
 * F1 sent about 15 messages a second during the 2026 Monaco race (f1-live-api, docs/DECISIONS.md).
 * RACE_RATE=2 doubles that. FREEZE_AT=60 lets the connection to F1 go dead after 60 seconds, without closing it. Fake data only: anyone who can reach the port can sign in.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { spawn, execFileSync } = require('child_process');

const APP = path.join(__dirname, '..', '..');
const API = process.env.F1_LIVE_API_DIR || path.join(APP, '..', 'f1-live-api');
const { Simulator } = require(path.join(API, 'tools', 'simulator', 'simulator.js'));
const calendar = require('../weekend/fixtures/calendar-2027.json');
const RATE = Number(process.env.RACE_RATE || 1);
const SIM_PORT = 4730;
const SEP = '\x1e';
const pack = value => zlib.deflateRawSync(JSON.stringify(value)).toString('base64');
const pick = list => list[Math.floor(Math.random() * list.length)];

function truth() {
    const race = JSON.parse(fs.readFileSync(path.join(API, 'src/data/results/2026_R02_Qualifying.json'), 'utf8'));
    return { ...race, results: race.results.map((row, i) => ({ ...row, position: i + 1, retired: false, stopped: false })) };
}

/** Prepared once, so that the stand-in itself costs little. Four samples of 22 cars per message, like F1. */
function telemetryFrames(numbers) {
    const frame = (topic, entries) => JSON.stringify({ type: 1, target: 'feed', arguments: [topic, pack(entries), ''] }) + SEP;
    return Array.from({ length: 12 }, () => {
        const Utc = new Date().toISOString();
        const cars = () => Object.fromEntries(numbers.map(num => [num, { Channels: { 0: 9000 + Math.floor(Math.random() * 3000), 2: Math.floor(Math.random() * 330), 3: 1 + Math.floor(Math.random() * 8), 4: Math.floor(Math.random() * 101), 5: pick([0, 100]), 45: 8 } }]));
        const places = () => Object.fromEntries(numbers.map(num => [num, { Status: 'OnTrack', X: Math.floor(Math.random() * 20000), Y: Math.floor(Math.random() * 20000), Z: 100 }]));
        return [frame('CarData.z', { Entries: [0, 1, 2, 3].map(() => ({ Utc, Cars: cars() })) }), frame('Position.z', { Position: [0, 1, 2, 3].map(() => ({ Timestamp: Utc, Entries: places() })) })];
    });
}

async function main() {
    const race = calendar.find(item => item.slug === 'bahrain');
    const result = truth();
    const numbers = Object.keys(result.drivers);
    const sim = new Simulator({ season: 2027, races: calendar });
    await sim.listen(SIM_PORT);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'f1-load-'));
    const clock = path.join(dir, 'clock');
    fs.writeFileSync(clock, String(Date.parse(race.sessions.race) + 5 * 60_000 - Date.now()));
    sim.startSession(race, 'race', result);
    sim.status('Started');

    const app = spawn(process.execPath, ['server.js'], { cwd: APP, stdio: 'inherit', env: {
        PATH: process.env.PATH, HOME: process.env.HOME, PORT: process.env.PORT || '3000', NODE_OPTIONS: `-r ${JSON.stringify(path.join(__dirname, 'shift-clock.js'))}`, TEST_CLOCK_FILE: clock,
        F1_SEASON: '2027', ENABLE_LOCAL_AUTH: '1', F1_TIMING_API: 'embedded', DATA_SERVICE_PORT: '4731', F1_LIVE_API_DIR: API, DATA_DIR: path.join(dir, 'api'),
        TURSO_DATABASE_URL: `file:${dir}/app.db`, DATA_SERVICE_DATABASE_URL: `file:${dir}/api.db`,
        F1_LIVE_ORIGIN: `http://127.0.0.1:${SIM_PORT}`, F1_SITE_ORIGIN: `http://127.0.0.1:${SIM_PORT}`
    } });
    app.once('exit', code => { console.log(`[LOAD] the app stopped (${code})`); process.exit(code || 0); });
    process.once('SIGTERM', () => app.kill('SIGTERM'));
    process.once('exit', () => app.kill('SIGKILL'));

    // The local sign-in works only on this machine, so the viewers' accounts are made here.
    // viewers.js then signs its own cookies with the published development secret.
    (async () => {
        for (let i = 0; i < Number(process.env.VIEWERS || 30);) {
            const response = await fetch(`http://localhost:${process.env.PORT || 3000}/auth/local-dev?as=viewer${i}`, { redirect: 'manual' }).catch(() => null);
            if (response?.status === 302) i += 1; else await new Promise(resolve => setTimeout(resolve, 3000));
        }
        console.log('[LOAD] viewer accounts ready');
    })();

    // Fifteen messages a second: two of telemetry, the rest small timing updates.
    const frames = telemetryFrames(numbers);
    let sent = 0;
    const raw = text => { sim.sockets.forEach(ws => ws.send(text)); sent += 1; };
    setInterval(() => { const [cars, places] = pick(frames); raw(cars); raw(places); }, 1000 / RATE);
    const order = [...numbers];
    let step = 0;
    if (process.env.FREEZE_AT) setTimeout(() => { console.log('[LOAD] the connection to F1 goes dead'); sim.freeze(); }, Number(process.env.FREEZE_AT) * 1000);
    setInterval(() => {
        step += 1;
        const Lines = {};
        for (const num of [order[step % 22], order[(step * 7) % 22]]) {
            Lines[num] = { GapToLeader: `+${(step % 900) / 10}`, IntervalToPositionAhead: { Value: `+0.${step % 1000}` }, Sectors: { [step % 3]: { Value: `2${step % 10}.${100 + (step % 900)}`, Segments: { 0: { Status: 2048 + (step % 3) }, 1: { Status: 2049 } } } },
                // The real moment this was sent, so a viewer can tell how old the board is.
                LastLapTime: { Value: `T${Date.now()}` }, NumberOfLaps: Math.floor(step / 1000) };
        }
        if (step % 100 === 0) { const i = (step / 100) % 20; [order[i], order[i + 1]] = [order[i + 1], order[i]]; order.slice(i, i + 2).forEach((num, k) => { Lines[num] = { ...Lines[num], Position: String(i + k + 1), Line: i + k + 1 }; }); }
        sim.send('TimingData', { Lines }); sent += 1;
        if (step % 130 === 0) sim.control(`Car ${pick(numbers)} noted for track limits`);
        if (step % 60 === 0) sim.send('WeatherData', { TrackTemp: String(30 + (step % 7)) });
    }, 1000 / (13 * RATE));

    // One line every 15 seconds: CPU and memory of each process, and how often the host held us back.
    const usage = () => {
        let rows;
        try { rows = execFileSync('ps', ['-axo', 'pid=,ppid=,rss=,time=,args='], { encoding: 'utf8' }).split('\n').map(row => row.trim().split(/\s+/)); } catch { return []; }
        const data = rows.find(row => Number(row[1]) === app.pid);
        return [['stand-in', process.pid], ['app', app.pid], ['data', Number(data?.[0])]]
            .map(([name, pid]) => ({ name, row: rows.find(row => Number(row[0]) === pid) })).filter(item => item.row)
            .map(({ name, row }) => ({ name, mb: Math.round(row[2] / 1024), time: row[3] }));
    };
    const throttle = () => { try { return Object.fromEntries(fs.readFileSync('/sys/fs/cgroup/cpu.stat', 'utf8').trim().split('\n').map(line => line.split(' '))); } catch { return {}; } };
    let before = throttle(); let lastSent = 0;
    setInterval(() => {
        const after = throttle();
        const change = key => Number(after[key] || 0) - Number(before[key] || 0);
        console.log(`[LOAD] msgs/s ${((sent - lastSent) / 15).toFixed(1)} | cpu ${(change('usage_usec') / 15e4).toFixed(1)}% of one core | held back ${change('nr_throttled')}/${change('nr_periods')} | ${usage().map(row => `${row.name} ${row.mb}MB ${row.time}`).join(', ')}`);
        before = after; lastSent = sent;
    }, 15_000);
}

main().catch(error => { console.error(error); process.exit(1); });
