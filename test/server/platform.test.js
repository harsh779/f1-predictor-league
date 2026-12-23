'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { startApp, makeCalendar, HOUR, quiet, PICKS } = require('./helpers');
const { splitMessage, createDiscord } = require('../../src/discord');
const { repeat } = require('../../src/jobs');
const { calendarProblem, normalizeRace } = require('../../src/calendar');
const { parseNews } = require('../../src/live');

test('issues 20 and 36: every API failure is JSON with a code', async t => {
    const app = await startApp();
    t.after(app.stop);
    const ann = await app.addPlayer('Ann');
    app.world.down = true;
    for (const response of [await app.get('/api/next-race'), await app.post('/predict', PICKS, { as: ann })]) {
        assert.equal(response.status, 503);
        assert.equal(response.json.code, 'CALENDAR_UNAVAILABLE');
    }
    assert.equal((await app.get('/api/nope')).json.code, 'NOT_FOUND');
    assert.equal((await app.get('/assets/missing.png')).status, 404);
});

test('issue 7: a hundred viewers cost the data service one set of requests', async t => {
    const app = await startApp();
    t.after(app.stop);
    app.world.status = { live: true, stale: false, connected: true, session: { Name: 'Race' }, last_update: 'now' };
    Object.assign(app.world.routes, { '/timing': { drivers: [{ driver_number: '1' }] }, '/race-control': [{ Message: 'GREEN' }, null], '/pits': { drivers: [] }, '/team-radio': { messages: [{ audio_url: 'https://livetiming.formula1.com/static/2026/x/y.mp3' }, { audio_url: 'https://elsewhere.test/a.mp3' }] }, '/weather': { AirTemp: '20', WindSpeed: '2' } });
    const boards = await Promise.all(Array.from({ length: 100 }, () => app.get('/api/live/board')));
    assert.ok(boards.every(board => board.status === 200 && board.json.live));
    const counts = {};
    app.world.requests.forEach(path => { counts[path] = (counts[path] || 0) + 1; });
    assert.ok(Object.values(counts).every(count => count === 1), JSON.stringify(counts));
    const board = boards[0].json;
    assert.equal(board.raceControl.length, 1);
    assert.equal(board.weather.windKmh, 7.2);
    assert.deepEqual(board.teamRadio.messages.map(item => item.audio_url), ['/api/live/radio-audio?path=2026%2Fx%2Fy.mp3', undefined]);
});

test('the live board is small, and details come again only when they changed', async t => {
    const app = await startApp();
    t.after(app.stop);
    app.world.status = { live: true, stale: false, connected: true, session: { Name: 'Race' }, last_update: 'now' };
    Object.assign(app.world.routes, {
        '/timing': { drivers: [{ driver_number: '1', position: '1', headshot_url: 'https://x.test/a.png', in_pit: false, retired: true, sectors: [{ value: '29.1', segments: [1, 2] }] }] },
        '/race-control': [{ Message: 'GREEN', Utc: 'x', Flag: 'GREEN' }], '/team-radio': { messages: [] }, '/weather': {},
        '/pits': { drivers: [{ driver_number: '1', acronym: 'NOR', total_stops: 1, pit_stops: [{ stop_number: 1, lap: 18, compound: 'HARD' }] }, { driver_number: '2', total_stops: 0, pit_stops: [] }] }
    });
    const first = await app.get('/api/live/board');
    assert.deepEqual(first.json.timing.drivers, [{ driver_number: '1', position: '1', retired: true, sectors: [{ value: '29.1' }] }]);
    assert.deepEqual(first.json.pits.drivers, [{ driver_number: '1', acronym: 'NOR', total_stops: 1, pit_stops: [{ stop_number: 1, lap: 18, compound: 'HARD' }] }]);
    assert.equal(first.headers.get('content-encoding'), 'gzip');
    app.world.routes['/timing'] = { drivers: [{ driver_number: '2', position: '1' }, { driver_number: '1', position: '2', gap_to_leader: '+1.4', sectors: [{ value: '29.1' }] }] };
    app.world.now += 10_000;
    const again = (await app.get(`/api/live/board?have=${first.json.version}`)).json;
    assert.equal(again.base, first.json.version);
    assert.equal(again.raceControl, undefined);
    assert.deepEqual(again.timing.drivers, [{ driver_number: '2', position: '1', sectors: [] }, { driver_number: '1', position: '2', gap_to_leader: '+1.4', retired: null }]);
    const unknown = (await app.get('/api/live/board?have=old')).json;
    assert.equal(unknown.base, undefined);
    assert.equal(unknown.raceControl.length, 1);
});

test('the last good calendar survives an outage and a restart', async t => {
    const app = await startApp();
    t.after(app.stop);
    assert.equal((await app.get('/api/calendar')).json.length, 5);
    app.world.down = true;
    const { createCalendar } = require('../../src/calendar');
    const restarted = createCalendar({ api: { read: async () => { throw new Error('down'); } }, db: app.db, season: 2026, log: quiet });
    assert.equal((await restarted.load()).length, 5);
});

test('issue 5: an incomplete or wrong calendar is rejected', () => {
    const races = makeCalendar(2026).map(normalizeRace);
    assert.equal(calendarProblem(races, 2026), null);
    assert.match(calendarProblem(races, 2027), /not the 2027/);
    assert.match(calendarProblem([], 2026), /empty/);
    assert.match(calendarProblem(races.filter(race => race.round !== 3), 2026), /not consecutive/);
    assert.match(calendarProblem([races[0], { ...races[1], slug: races[0].slug }], 2026), /twice/);
});

test('issue 22: a failing job keeps one timer and backs off', async () => {
    let running = 0; let most = 0; let runs = 0;
    const stop = repeat('test', async () => { running += 1; runs += 1; most = Math.max(most, running); await new Promise(resolve => setTimeout(resolve, 5)); running -= 1; throw new Error('no'); },
        { everyMs: 10, retryMs: 10, maxRetryMs: 40, firstMs: 1, log: quiet });
    await new Promise(resolve => setTimeout(resolve, 200));
    stop();
    assert.equal(most, 1);
    assert.ok(runs >= 3 && runs <= 9, `ran ${runs} times`);
});

test('Discord messages keep code blocks whole, retry when limited and never ping', async () => {
    const parts = splitMessage(`Title\n\`\`\`\n${'row of text\n'.repeat(400)}\`\`\``);
    assert.ok(parts.length > 1);
    parts.forEach(part => { assert.ok(part.length <= 2000); assert.equal((part.match(/```/g) || []).length % 2, 0); });
    const sent = [];
    const http = { post: async (_url, body) => { sent.push(body); if (sent.length === 1) { const error = new Error('limited'); error.response = { status: 429, data: { retry_after: 0.01 } }; throw error; } } };
    assert.equal(await createDiscord({ webhook: 'x', http, log: quiet, sleep: async () => {} }).send('@everyone hi'), true);
    assert.equal(sent.length, 2);
    assert.deepEqual(sent[1].allowed_mentions, { parse: [] });
});

test('one telemetry stream is shared and closed with the last viewer', async () => {
    const { createLive } = require('../../src/live');
    let opened = 0; let aborted = 0;
    const live = createLive({ careers: { drivers: {} }, calendar: {}, api: { openStream: async (_path, signal) => { opened += 1; signal.addEventListener('abort', () => { aborted += 1; }); return new EventEmitter(); } } });
    const viewer = () => { const req = new EventEmitter(); const res = { writeHead() {}, write() {}, end() {} }; live.subscribe('1', req, res); return req; };
    const [a, b] = [viewer(), viewer()];
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(opened, 1);
    a.emit('close');
    assert.equal(aborted, 0);
    b.emit('close');
    assert.equal(aborted, 1);
});

test('news links must be https', () => {
    const item = (link, title) => `<item><title><![CDATA[${title}]]></title><link>${link}</link></item>`;
    assert.deepEqual(parseNews(item('javascript:alert(1)', 'bad') + item('https://ok.test/a', 'A &amp; B')).map(news => news.title), ['A & B']);
});

test('pages carry a strict content policy and no version of express', async t => {
    const app = await startApp();
    t.after(app.stop);
    const response = await app.get('/api/config');
    assert.match(response.headers.get('content-security-policy'), /script-src 'self';/);
    assert.equal(response.headers.get('x-powered-by'), null);
    assert.equal(response.json.teams.length, 11);
    assert.equal(response.json.seasonStatus, 'upcoming');
});

test('too many writes are refused per player, not per household', async t => {
    const app = await startApp();
    t.after(app.stop);
    const [ann, bob] = [await app.addPlayer('Ann'), await app.addPlayer('Bob')];
    app.beforeLock(1);
    const last = async player => { let response; for (let i = 0; i < 61; i += 1) response = await app.post('/api/draft-picks', { p1: 'x' }, { as: player }); return response; };
    assert.equal((await last(ann)).json.code, 'RATE_LIMITED');
    assert.equal((await app.post('/api/draft-picks', {}, { as: bob })).status, 200);
});

test('weather falls back to a forecast for the track and never invents a track temperature', async t => {
    const app = await startApp({ now: Date.UTC(2026, 2, 7) - HOUR });
    t.after(app.stop);
    app.world.routes['/v1/forecast'] = { current: { time: '2026-03-07T00:00', temperature_2m: 21, relative_humidity_2m: 40, wind_speed_10m: 9, precipitation: 0 } };
    const weather = (await app.get('/api/live/weather')).json;
    assert.deepEqual([weather.source, weather.airTemp, weather.trackTemp], ['forecast', 21, null]);
});

test('an embedded data service gets a private address, its own key and only its own settings', () => {
    const { loadConfig } = require('../../src/config');
    const { childEnv } = require('../../src/data-service');
    const env = { F1_TIMING_API: 'embedded', PORT: '3000', F1_SEASON: '2027', TURSO_DATABASE_URL: 'libsql://both', TURSO_AUTH_TOKEN: 't', JWT_SECRET: 's', GOOGLE_CLIENT_SECRET: 'g', DISCORD_WEBHOOK: 'd', APP_URL: 'https://league.test' };
    const config = loadConfig(env);
    assert.equal(config.timingApi.url, 'http://127.0.0.1:4100');
    assert.ok(config.timingApi.key.length >= 32);
    assert.throws(() => loadConfig({ ...env, PORT: '4100' }), /must differ/);
    const child = childEnv(config, env);
    assert.deepEqual([child.HOST, child.PORT, child.F1_SEASON, child.TURSO_DATABASE_URL], ['127.0.0.1', '4100', '2027', 'libsql://both']);
    assert.deepEqual(Object.keys(child).filter(key => /JWT|GOOGLE|DISCORD|APP_URL/.test(key)), []);
    assert.equal(childEnv(config, { ...env, DATA_SERVICE_DATABASE_URL: 'libsql://own' }).TURSO_AUTH_TOKEN, '', 'the token of one database is never sent to another');
});

test('the board is fresh, says when Formula 1 is silent, and asks many viewers to slow down', async t => {
    const app = await startApp();
    t.after(app.stop);
    const at = () => new Date(app.world.now).toISOString();
    app.world.status = { live: true, stale: false, connected: true, session: { Name: 'Race' }, last_update: at() };
    Object.assign(app.world.routes, { '/timing': { drivers: [{ driver_number: '1', position: '1', gap_to_leader: '+1' }] }, '/race-control': [], '/pits': { drivers: [] }, '/team-radio': { messages: [] }, '/weather': {} });
    const board = async () => (await app.get('/api/live/board')).json;
    let now = await board();
    assert.deepEqual([now.nextMs, now.silentSeconds], [2000, null]);

    app.world.routes['/timing'] = { drivers: [{ driver_number: '1', position: '1', gap_to_leader: '+2' }] };
    app.world.now += 1100;
    assert.equal((await board()).timing.drivers[0].gap_to_leader, '+2', 'a change is visible after about a second');

    // One failed request in between: the last board stays, and a second later it is current again.
    const timing = app.world.routes['/timing'];
    app.world.down = true; app.world.now += 1100;
    now = await board();
    assert.deepEqual([now.stale, now.timing.drivers.length], [true, 1]);
    app.world.down = false; app.world.now += 1100;
    assert.equal((await board()).stale, false);
    assert.ok(timing);

    app.world.now += 40_000;
    assert.equal((await board()).silentSeconds, 40);

    for (const [viewers, wait] of [[31, 3000], [61, 5000]]) {
        for (let i = 0; i < viewers; i += 1) app.services.live.watching(`viewer-${i}`);
        app.world.now += 1100;
        app.world.status.last_update = at();
        assert.equal((await board()).nextMs, wait, `${viewers} viewers`);
    }
    app.world.now += 31_000;
    await board(); app.world.now += 1100;
    assert.equal((await board()).nextMs, 2000, 'people who left do not count');

    app.world.status = { live: false, connected: true, session: {}, last_update: at() };
    const start = Date.parse(app.world.calendar[0].sessions.fp1);
    app.world.now = start - 60 * 60_000; assert.equal((await board()).nextMs, 60_000);
    app.world.now = start - 5 * 60_000; assert.equal((await board()).nextMs, 10_000, 'just before a session');
});

test('answers are remembered until their table is written, never across a write, and not right after a start', async () => {
    const { rememberReads } = require('../../src/db');
    let clock = 0; let trips = 0; let value = 'old'; let hold = null;
    const memory = rememberReads({ now: () => clock, startsAt: 100, all: async () => { trips += 1; const seen = value; if (hold) await hold; return [{ value: seen }]; } });
    const sql = 'SELECT d.x FROM drafts d JOIN players p ON p.id = d.id WHERE d.id = ?';
    const ask = async () => (await memory.cached.get(sql, [1])).value;
    const write = (text, work = async () => {}) => memory.writes(async list => { list.push(text); await work(); });
    await ask(); await ask();
    assert.equal(trips, 2, 'the process that is being replaced may still write');
    clock = 200;
    await ask(); (await memory.cached.get(sql, [1])).value = 'changed by the caller'; assert.equal(await ask(), 'old');
    assert.equal(trips, 3);
    await write('INSERT INTO f1_meta (key) VALUES (1)'); await write('INSERT INTO prediction_log (a) VALUES (1)'); await ask();
    assert.equal(trips, 3, 'other tables do not matter');
    for (const text of ['INSERT INTO drafts (a) VALUES (1)', 'UPDATE OR IGNORE drafts SET a = 1', 'update players set a = 1', 'DELETE FROM "players"', 'ALTER TABLE seasons ADD x', 'WITH a AS (SELECT 1) UPDATE seasons SET x = 1']) {
        const before = trips; await ask(); await write(text); await ask(); assert.equal(trips, before + 1, text);
    }
    // Everybody who asks at the same time shares one trip.
    await write('DELETE FROM drafts'); let before = trips;
    await Promise.all([ask(), ask(), ask()]); assert.equal(trips, before + 1);
    // Read before the write, answered after it: must not be remembered, nor handed to who asks after the write.
    await write('DELETE FROM drafts');
    let release; hold = new Promise(resolve => { release = resolve; });
    const early = ask();
    await write('UPDATE drafts SET x = 1', async () => { value = 'new'; });
    const late = ask(); release(); hold = null;
    assert.equal(await early, 'old'); assert.equal(await late, 'new'); assert.equal(await ask(), 'new');
    // Read while a write is under way that fails half way.
    await write('UPDATE drafts SET x = 1', async () => { await ask(); value = 'newer'; throw new Error('lost'); }).catch(() => {});
    assert.equal(await ask(), 'newer');
    before = trips; clock += 12 * 60 * 60_000; await ask(); assert.equal(trips, before + 1, 'half a day at most');
});

test('while somebody uses the app the database connection stays open, and afterwards nothing is asked', async t => {
    const http = require('http'); const { openDatabase, keepWarm } = require('../../src/db');
    let connections = 0; let asked = 0; let broken = 0;
    const answer = JSON.stringify({ baton: null, base_url: null, results: [{ type: 'ok', response: { type: 'execute', result: { cols: [{ name: 'ok' }], rows: [[{ type: 'integer', value: '1' }]], affected_row_count: 0, last_insert_rowid: null } } }, { type: 'ok', response: { type: 'close' } }] });
    const server = http.createServer((req, res) => { asked += 1; req.resume(); req.on('end', () => { res.setHeader('content-type', 'application/json'); res.setHeader('connection', 'keep-alive'); res.end(req.url === '/v3-protobuf' ? '' : answer); }); });
    server.keepAliveTimeout = 5000; // like the real one, which does not say so either
    server.on('connection', () => { connections += 1; });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); t.after(() => { server.closeAllConnections(); server.close(); });
    const db = openDatabase({ url: `http://127.0.0.1:${server.address().port}` }); t.after(() => db.close());
    const request = keepWarm({ ask: () => db.get('SELECT 1 AS ok').catch(error => { broken += 1; throw error; }), forMs: 7000 });
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
    request(); await sleep(300);
    const used = connections;
    await sleep(6500); request(); request();
    assert.deepEqual(await db.get('SELECT 1 AS ok'), { ok: 1 });
    assert.equal(connections, used); assert.equal(broken, 0);
    await sleep(9500); const quiet = asked; await sleep(4000);
    assert.equal(asked, quiet, 'nobody is there any more');
    request(); await sleep(300);
    assert.equal(asked, quiet + 1, 'and it starts again with the next person');
});

test('showing the league again asks the database nothing', async t => {
    const app = await startApp(); t.after(app.stop);
    const ann = await app.addPlayer('Ann');
    const paths = ['/api/me', '/api/my-prediction', '/api/draft-picks', '/api/season-picks', '/api/season-leaderboard', '/api/season-progress', '/api/seasons', `/api/players/${ann.id}/scores`];
    for (const path of paths) await app.get(path, { as: ann }); // the first ones also save the calendar, which is a write
    const first = []; for (const path of paths) first.push((await app.get(path, { as: ann })).json);
    let trips = 0; const asked = [];
    const { cached } = app.db; const [get, all] = [app.db.get, app.db.all];
    app.db.get = (...a) => { trips += 1; asked.push(a[0]); return get(...a); }; app.db.all = (...a) => { trips += 1; asked.push(a[0]); return all(...a); };
    assert.ok(cached);
    const again = []; for (const path of paths) again.push((await app.get(path, { as: ann })).json);
    assert.deepEqual(again, first); assert.equal(trips, 0, asked.join('; '));
});

test('trips to the database: none to open the app again, one to save or submit', async t => {
    const app = await startApp(); t.after(app.stop);
    const ann = await app.addPlayer('Ann');
    const { PICKS } = require('./helpers');
    await app.post('/predict', PICKS, { as: ann });
    let trips = 0;
    for (const name of ['get', 'all', 'run', 'batch', 'transaction']) { const real = app.db[name]; app.db[name] = (...args) => { trips += 1; return real(...args); }; }
    const cost = async work => { const before = trips; const answer = await work(); assert.equal(answer.status, 200, answer.text); return trips - before; };
    const subscription = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) } };
    const start = () => app.post('/api/push/subscribe', { subscription }, { as: ann });
    await start(); await start();
    assert.equal(await cost(start), 0, 'a known device writes nothing');
    assert.equal(await cost(() => app.post('/api/draft-picks', PICKS, { as: ann })), 1);
    assert.equal(await cost(() => app.post('/predict', PICKS, { as: ann })), 1);
    assert.equal((await app.get('/api/my-prediction', { as: ann })).json.p1, PICKS.p1);
});
