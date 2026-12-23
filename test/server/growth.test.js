'use strict';

/** Invitations, private data, notifications, and alerts about the app itself. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, quiet, PICKS, HOUR, DAY } = require('./helpers');
const { createPhoneReminders, repeat } = require('../../src/jobs');

const MINUTE = 60_000;
const device = (name, host = 'fcm.googleapis.com') => ({ endpoint: `https://${host}/fcm/send/${name}`, keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) } });
const codeFor = async (app, people) => (await app.services.invites.create(people)).code;
async function start(t, options) { const app = await startApp(options); t.after(app.stop); return app; }
const enable = (app, player, name, host) => app.post('/api/push/subscribe', { subscription: device(name, host) }, { as: player });

async function join(app, id, invite) {
    app.world.google = { id, name: `Person ${id}`, email: `${id}@example.test` };
    return joinAs(app, invite);
}

test('a new person without the invitation only watches, and a member never needs it again', async t => {
    const app = await start(t);
    const admin = await app.addPlayer('Admin', { admin: true });
    const { code, places, link } = (await app.post('/api/admin/invites', { places: 2 }, { as: admin })).json.invitation;
    assert.deepEqual([places, link], [2, `http://localhost/?invite=${code}`]);
    const person = async id => ({ ...(await app.db.get('SELECT * FROM players WHERE auth_id = ?', [`google_${id}`])) });
    const me = async id => (await app.get('/api/me', { as: { auth_id: `google_${id}` } })).json;
    assert.equal(await join(app, '900', 'WRONG234'), '/?error=invite_wrong');
    assert.equal((await person('900')).id, undefined, 'a wrong code creates nobody');
    assert.equal(await join(app, '900'), '/');
    assert.deepEqual([(await me('900')).member, (await me('900')).playing, (await me('900')).prizeText], [false, false, null]);
    assert.equal(await join(app, '900', code.toLowerCase()), '/', 'the link admits somebody who only watched');
    assert.equal((await me('900')).member, true);
    assert.equal(await join(app, '900'), '/');
    assert.equal((await me('900')).member, true, 'and it stays');

    const player = await app.addPlayer('Ann');
    for (const [method, path] of [['GET', '/api/admin/invites'], ['POST', '/api/admin/invites'], ['POST', '/api/admin/delete-invite']]) assert.equal((await app.call(method, path, { as: player, body: method === 'POST' ? { places: 5 } : undefined })).status, 403);
});

test('nothing about players and nothing expensive is open to strangers', async t => {
    const app = await start(t);
    const ann = await app.addPlayer('Ann');
    for (const path of ['/api/season-leaderboard', `/api/players/${ann.id}/scores`, '/api/seasons', '/api/calendar', '/api/live/board', '/api/live/telemetry/stream/1', '/api/live/radio-audio?path=x', '/api/predictions', '/api/push/key', '/api/admin/users']) {
        const { status, json } = await app.get(path, { anonymous: true });
        assert.deepEqual([path, status, json.code], [path, 401, 'AUTH_REQUIRED']);
    }
    for (const path of ['/api/config', '/api/next-race', '/api/health', '/healthz', '/', '/privacy.html']) assert.equal((await app.get(path, { anonymous: true })).status, 200, path);
});

test('only real push services are accepted, and a device follows who signed in last', async t => {
    const app = await start(t);
    const [ann, bob] = [await app.addPlayer('Ann'), await app.addPlayer('Bob')];
    for (const endpoint of ['http://fcm.googleapis.com/x', 'https://evil.test/x', 'https://googleapis.com.evil.test/x', 'https://127.0.0.1/x', 'https://fcm.googleapis.com:8443/x', 'nonsense']) {
        assert.equal((await app.post('/api/push/subscribe', { subscription: { ...device('x'), endpoint } }, { as: ann })).json.code, 'INVALID_SUBSCRIPTION', endpoint);
    }
    for (const host of ['fcm.googleapis.com', 'web.push.apple.com', 'updates.push.services.mozilla.com', 'wns2-db3p.notify.windows.com']) assert.equal((await enable(app, ann, 'one', host)).status, 200, host);
    assert.equal((await enable(app, bob, 'one')).status, 200);
    assert.equal((await app.services.push.devicesOf(ann.id)).length, 3);
    assert.equal((await app.post('/api/push/test', { endpoint: device('one').endpoint }, { as: ann })).json.code, 'PUSH_FAILED', 'nobody can notify the device of another player');
    assert.equal((await app.post('/api/push/test', { endpoint: device('one').endpoint }, { as: bob })).status, 200);
    assert.equal(app.world.pushes.at(-1).title, 'It works');
    await app.post('/api/push/unsubscribe', { endpoint: device('one').endpoint }, { as: ann });
    assert.equal((await app.services.push.devicesOf(bob.id)).length, 1);
    await app.post('/api/push/unsubscribe', { endpoint: device('one').endpoint }, { as: bob });
    assert.equal((await app.services.push.devicesOf(bob.id)).length, 0);
    for (let i = 0; i < 12; i += 1) { app.world.now += 1000; await enable(app, bob, `many-${i}`); }
    assert.equal((await app.services.push.devicesOf(bob.id)).length, 10);
    assert.equal((await app.get('/api/push/key', { as: bob })).json.key, await app.services.push.publicKey());
});

test('phones are reminded one day and one hour before the lock, only without submitted picks, and without Discord', async t => {
    const app = await start(t);
    const [ann, bob] = [await app.addPlayer('Ann'), await app.addPlayer('Bob')];
    const watching = await app.addPlayer('Member who only follows');
    await enable(app, ann, 'ann'); await enable(app, ann, 'ann-laptop'); await enable(app, bob, 'bob'); await enable(app, watching, 'nobody');
    for (const player of [ann, bob]) await app.services.league.play(player.id);
    const check = createPhoneReminders(app.services);
    const lock = (await app.get('/api/next-race')).json.lockTime;
    const at = hours => { app.world.now = Date.parse(lock) - hours * HOUR; };
    at(30); await check();
    assert.equal(app.world.pushes.length, 0);
    at(20); await check(); await check();
    assert.deepEqual(app.world.pushes.map(push => push.endpoint.split('/').at(-1)).sort(), ['ann', 'ann-laptop', 'bob']);
    assert.equal(app.world.pushes[0].url, '/#/predict');
    await app.post('/predict', PICKS, { as: ann });
    await app.post('/api/draft-picks', { p1: PICKS.p1 }, { as: bob });
    app.world.pushes.length = 0;
    at(0.9); app.world.pushStatus = 503;
    await assert.rejects(check(), /no reminder was accepted/);
    app.world.pushStatus = null; await check(); await check();
    assert.deepEqual(app.world.pushes.map(push => [push.endpoint.split('/').at(-1), push.options.urgency]), [['bob', 'high']]);
    assert.ok(app.world.pushes[0].options.TTL <= 0.9 * 3600, 'a late phone does not get a reminder after the lock');
    at(-0.1); await check();
    assert.equal(app.world.pushes.length, 1);
});

test('a device that is gone is forgotten, others still get the message', async t => {
    const app = await start(t);
    const ann = await app.addPlayer('Ann');
    await enable(app, ann, 'old'); await enable(app, ann, 'new');
    app.world.pushStatus = target => (target.endpoint.endsWith('old') ? 410 : null);
    assert.deepEqual(await app.services.push.sendTo(await app.services.push.devicesOf(ann.id), { title: 'x' }), { sent: 1, gone: 1, failed: 0 });
    assert.deepEqual((await app.services.push.devicesOf(ann.id)).map(row => row.endpoint), [device('new').endpoint]);
});

test('merging players moves their devices', async t => {
    const app = await start(t);
    const [old, real] = [await app.addPlayer('Old'), await app.addPlayer('Real')];
    await enable(app, old, 'phone');
    await app.services.players.merge(old.id, real.id);
    assert.equal((await app.services.push.devicesOf(real.id)).length, 1);
});

test('administrators hear once that something broke and once that it is solved', async t => {
    const app = await start(t);
    const [admin, ann] = [await app.addPlayer('Admin', { admin: true }), await app.addPlayer('Ann')];
    await enable(app, admin, 'admin'); await enable(app, ann, 'ann');
    const { health } = app.services;
    app.world.status = { live: true, connected: true, session: {}, last_update: new Date(app.world.now).toISOString() };
    const minute = async () => { app.world.now += MINUTE; await health.watch(); };
    await minute();
    assert.deepEqual((await app.get('/api/health', { anonymous: true })).json.problems, []);

    for (let i = 0; i < 2; i += 1) health.report('independent backup', new Error('no space'));
    await minute(); await minute();
    assert.deepEqual(app.world.pushes.map(push => [push.endpoint.split('/').at(-1), push.title]), [['admin', 'League app: needs attention']]);
    const answer = await app.get('/api/health', { anonymous: true });
    assert.deepEqual([answer.status, answer.json.problems], [503, ['job-independent-backup']]);
    assert.doesNotMatch(answer.text, /no space/);
    health.report('independent backup', null); await minute(); await minute();
    assert.deepEqual(app.world.pushes.map(push => push.title), ['League app: needs attention', 'League app: solved']);

    app.world.pushes.length = 0; app.world.down = true;
    for (let i = 0; i < 5; i += 1) await minute();
    assert.equal(app.world.pushes.length, 1);
    assert.match(app.world.pushes[0].body, /does not answer/);
    app.world.now += 11 * MINUTE;
    assert.ok((await app.get('/api/health', { anonymous: true })).json.problems.includes('checks-stopped'));
});

test('silence from Formula 1 is a problem only while a session is on', async t => {
    const app = await start(t);
    const { health } = app.services;
    const codes = async () => (await health.check()).map(problem => problem.code);
    const fp1 = Date.parse(app.world.calendar[0].sessions.fp1);
    const feed = (connected, age) => { app.world.status = { connected, session: {}, last_update: new Date(app.world.now - age).toISOString() }; };
    app.world.now = fp1 - DAY; feed(true, 5 * DAY); assert.deepEqual(await codes(), []);
    app.world.now = fp1 + 10 * MINUTE; feed(true, 5000); assert.deepEqual(await codes(), []);
    app.world.now += MINUTE; feed(true, 6 * MINUTE); assert.deepEqual(await codes(), ['live-data']);
    app.world.now += MINUTE; feed(false, 5000); assert.deepEqual(await codes(), ['live-data']);
    app.world.now = fp1 + 50 * MINUTE; feed(true, 20 * MINUTE); assert.deepEqual(await codes(), []);
});

test('a race that is still not scored after eight hours is a problem', async t => {
    const app = await start(t);
    const { health } = app.services;
    const race = Date.parse(app.world.calendar[0].sessions.race);
    const codes = async () => (await health.check()).map(problem => problem.code);
    app.world.now = race + 3 * HOUR; await health.reportScoring([{ round: 1, status: 'failed', waiting: true }]);
    assert.deepEqual(await codes(), []);
    app.world.now = race + 9 * HOUR; await health.reportScoring([{ round: 1, status: 'failed', waiting: true }]);
    assert.deepEqual(await codes(), ['scoring-race-1']);
    await health.reportScoring([]);
    assert.deepEqual(await codes(), []);
});

test('a job reports every failure and the recovery', async () => {
    const seen = [];
    const awake = setInterval(() => {}, 1000); // the job's own timer lets the process end
    await new Promise(resolve => {
        let runs = 0;
        const stop = repeat('x', async () => { runs += 1; if (runs < 3) throw new Error('no'); }, { everyMs: 5, firstMs: 1, log: quiet, report: (name, error) => { seen.push(error?.message || 'ok'); if (!error) { stop(); resolve(); } } });
    });
    clearInterval(awake);
    assert.deepEqual(seen, ['no', 'no', 'ok']);
});

test('administrators can download a recording, and backups leave recordings out', async t => {
    const app = await start(t);
    const admin = await app.addPlayer('Admin', { admin: true });
    app.world.routes['/recordings'] = { recordings: [{ session: '2027-03-12_X', parts: 1, bytes: 3 }] };
    app.world.routes['/recordings/2027-03-12_X'] = Buffer.from('abc');
    assert.equal((await app.get('/api/admin/recordings', { as: admin })).json.recordings.length, 1);
    assert.equal((await app.get('/api/admin/recordings/2027-03-12_X', { as: admin })).text, 'abc');
    assert.equal((await app.get('/api/admin/recordings/other', { as: admin })).status, 404);
    assert.equal((await app.get('/api/admin/recordings/..%2Fstatus', { as: admin })).status, 400);
    await app.db.run('CREATE TABLE f1_recordings (session TEXT, part INTEGER, payload BLOB)');
    const { tables } = await app.services.backup.exportAll();
    assert.ok(tables.players && tables.push_subscriptions && !tables.f1_recordings);
});

test('a removed player loses the account at once, keeps the name in closed seasons, and can return as somebody new', async t => {
    const app = await start(t);
    const [admin, ann, bob] = [await app.addPlayer('Admin', { admin: true }), await app.addPlayer('Ann'), await app.addPlayer('Bob')];
    await app.db.run('UPDATE players SET email = ? WHERE id = ?', ['ann@example.test', ann.id]);
    await enable(app, ann, 'ann');
    await app.db.run("INSERT INTO seasons (season, status, winner_id) VALUES (2025, 'closed', ?)", [ann.id]);
    for (const season of [2025, 2026]) {
        await app.db.run('INSERT INTO entrants (season, player_id, joined_at) VALUES (?, ?, ?)', [season, ann.id, 'x']);
        await app.db.run("INSERT INTO score_entries (season, player_id, kind, round, race_slug, race_name, score, created_at) VALUES (?, ?, 'imported', 1, 'race-1', 'Test', -5, 'x')", [season, ann.id]);
    }
    const table = season => app.get(`/api/season-leaderboard?season=${season}`, { as: admin }).then(answer => answer.json.map(row => [row.name, row.total_score]));
    assert.equal((await app.get('/api/live/board', { as: ann })).status, 200);
    const remove = (player, as = admin) => app.post('/api/admin/remove-player', { playerId: player.id }, { as });
    assert.equal((await remove(bob, ann)).status, 403);
    assert.equal((await remove(admin)).json.code, 'IS_ADMIN');

    assert.equal((await remove(ann)).json.kept, true);
    assert.equal((await remove(bob)).json.kept, false);
    for (const path of ['/api/me', '/api/live/board', '/api/season-leaderboard']) assert.equal((await app.get(path, { as: ann })).status, 401, path);
    assert.deepEqual(await table(2025), [['Ann', -5]]);
    assert.deepEqual(await table(2026), []);
    assert.equal((await app.get('/api/seasons', { as: admin })).json.find(row => row.season === 2025).winner, 'Ann');
    const all = JSON.stringify((await app.services.backup.exportAll()).tables);
    assert.ok(!all.includes('ann@example.test') && !all.includes(ann.auth_id) && !all.includes('Bob') && !all.includes('fcm.googleapis.com'));
    assert.deepEqual((await app.get('/api/admin/users', { as: admin })).json.map(row => row.name), ['Admin']);

    // The same person comes back with the invitation. The same name must not lead to the old record.
    app.world.google = { id: ann.auth_id.replace('google_', ''), name: 'Ann', email: 'ann@example.test' };
    assert.equal(await joinAs(app, null), '/');
    const back = await app.db.get('SELECT id, member FROM players WHERE auth_id = ?', [ann.auth_id]);
    assert.notEqual(back.id, ann.id);
    assert.equal(back.member, 0, 'without the invitation only to watch');
});

async function joinAs(app, invite) {
    const begin = await app.get(`/auth/google${invite ? `?invite=${invite}` : ''}`, { anonymous: true });
    const cookie = begin.headers.getSetCookie().map(value => value.split(';')[0]).filter(value => !value.endsWith('=')).join('; ');
    const back = await app.get(`/auth/google/callback?code=x&state=${new URL(begin.headers.get('location')).searchParams.get('state')}`, { cookie });
    return back.headers.get('location');
}

test('a watcher sees the racing but nothing of the league, and can join with the code inside the app', async t => {
    const app = await start(t);
    const [zoe, ann] = [await app.addPlayer('Zoe', { member: false }), await app.addPlayer('Ann')];
    app.beforeLock(1);
    await app.post('/predict', PICKS, { as: ann });
    for (const path of ['/api/me', '/api/live/board', '/api/calendar', '/api/next-race', '/api/config']) assert.equal((await app.get(path, { as: zoe })).status, 200, path);
    const closed = [['GET', '/api/season-leaderboard'], ['GET', '/api/season-progress'], ['GET', `/api/players/${ann.id}/scores`], ['GET', '/api/seasons'], ['GET', '/api/predictions'], ['GET', '/api/my-prediction'], ['GET', '/api/draft-picks'],
        ['GET', '/api/season-picks'], ['GET', '/api/push/key'], ['POST', '/predict'], ['POST', '/api/my-prediction'], ['POST', '/api/draft-picks'], ['POST', '/api/season-picks'], ['POST', '/api/play'], ['POST', '/api/push/subscribe']];
    for (const [method, path] of closed) {
        const { status, json, text } = await app.call(method, path, { as: zoe, body: method === 'POST' ? PICKS : undefined });
        assert.deepEqual([path, status, json.code], [path, 403, 'MEMBERS_ONLY']);
        assert.ok(!text.includes('Ann'));
    }
    assert.ok(!(await app.get('/api/config', { anonymous: true })).text.includes('\u20b9'), 'the prize is not public');
    assert.equal((await app.post('/api/join', { code: 'NOPE2345' }, { as: zoe })).json.code, 'INVITE_WRONG');
    assert.equal((await app.post('/api/join', { code: await codeFor(app, 1) }, { as: zoe })).status, 200);
    assert.equal((await app.get('/api/season-leaderboard', { as: zoe })).status, 200);
});

test('nobody plays, or owes anything, without confirming it', async t => {
    const app = await start(t);
    const ann = await app.addPlayer('Ann');
    app.beforeLock(1);
    for (const [path, body] of [['/predict', PICKS], ['/api/season-picks', { season_driver: 'Lando Norris', season_constructor: 'McLaren' }]]) {
        assert.equal((await app.post(path, body, { as: ann, strict: true })).json.code, 'NOT_PLAYING', path);
    }
    assert.deepEqual((await app.get('/api/season-leaderboard', { as: ann })).json, []);
    await app.post('/api/play', {}, { as: ann }); await app.post('/api/play', {}, { as: ann });
    assert.equal((await app.get('/api/me', { as: ann })).json.playing, true);
    assert.equal((await app.post('/predict', PICKS, { as: ann, strict: true })).status, 200);
    assert.deepEqual((await app.get('/api/season-leaderboard', { as: ann })).json.map(row => [row.name, row.total_score]), [['Ann', 0]]);
});

test('there is room for 100 watchers, and always for invited people', async t => {
    const app = await start(t);
    const admin = await app.addPlayer('Admin', { admin: true });
    await app.db.batch(Array.from({ length: 99 }, (_, i) => ({ sql: "INSERT INTO players (name, auth_id, member, created_at) VALUES (?, ?, 0, 'x')", args: [`W${i}`, `google_w${i}`] })));
    assert.equal(await join(app, '900'), '/');
    assert.equal(await join(app, '901'), '/?error=watchers_full');
    assert.equal(await join(app, '900'), '/', 'who is in stays in');
    const code = await codeFor(app, 1);
    const { watchers, watcherLimit } = (await app.get('/api/admin/invites', { as: admin })).json;
    assert.deepEqual([watchers, watcherLimit], [100, 100]);
    assert.equal(await join(app, '901', code), '/');
    const [first] = (await app.get('/api/admin/users', { as: admin })).json.filter(row => !row.member);
    await app.post('/api/admin/remove-player', { playerId: first.id }, { as: admin });
    assert.equal(await join(app, '902'), '/', 'removing a watcher makes room');
});

test('who confirms after the lock is not penalized for that race, stands last, and cannot win without racing', async t => {
    const app = await start(t);
    const admin = await app.addPlayer('Admin', { admin: true });
    const [ann, late, early] = [await app.addPlayer('Ann'), await app.addPlayer('Late'), await app.addPlayer('Early')];
    app.beforeLock(1);
    await app.post('/predict', { ...PICKS, p1: PICKS.p22, p22: PICKS.p1 }, { as: ann });
    await app.post('/api/play', {}, { as: early });
    const lock = Date.parse((await app.get('/api/next-race')).json.lockTime);
    app.world.now = lock + 1000; // before the race itself
    await app.post('/api/play', {}, { as: late });
    app.finish(1);
    await app.post('/api/finalize', { round: 1 }, { as: admin });
    const rows = (await app.get('/api/season-leaderboard')).json.map(row => [row.name, row.races]);
    assert.deepEqual(rows, [['Ann', 1], ['Early', 1], ['Late', 0]]);
    assert.ok(await app.total(ann) < 0);
    assert.equal((await app.db.get('SELECT COUNT(*) AS n FROM score_entries WHERE player_id = ?', [late.id])).n, 0);

    for (let round = 2; round <= 5; round += 1) { app.finish(round); await app.post('/api/admin/dismiss-race', { round }, { as: admin }); }
    const closed = await app.post('/api/admin/season-close', { season: 2026, driverChampion: 'Lando Norris', constructorChampion: 'McLaren' }, { as: admin });
    assert.deepEqual([closed.json.success, closed.json.winner], [true, 'Ann']);
    assert.equal((await app.get('/api/seasons')).json[0].winner, 'Ann');
});

test('a code can be checked before signing in, but not guessed', async t => {
    const app = await start(t);
    const check = code => app.post('/api/invite/check', { code }, { anonymous: true });
    assert.equal((await check(await codeFor(app, 1))).status, 200);
    for (const code of ['WRONG234', '', null, { a: 1 }]) assert.equal((await check(code)).json.code, 'INVITE_WRONG');
    let last;
    for (let i = 0; i < 31; i += 1) last = await check(`GUESS${i}`);
    assert.equal(last.json.code, 'RATE_LIMITED');
});

/** Ann, Bob and Cid play round 1. Returns their explained scores. */
async function scoredRound(t, picks) {
    const app = await start(t);
    const admin = await app.addPlayer('Admin', { admin: true });
    const players = {};
    for (const name of ['Ann', 'Bob', 'Cid']) { players[name] = await app.addPlayer(name); await enable(app, players[name], name.toLowerCase()); await app.services.league.play(players[name].id); }
    app.beforeLock(1);
    for (const [name, own] of Object.entries(picks)) assert.equal((await app.post('/predict', { ...PICKS, ...own }, { as: players[name] })).status, 200);
    app.finish(1);
    assert.equal((await app.post('/api/finalize', { round: 1 }, { as: admin })).json.success, true);
    const why = async name => (await app.get(`/api/players/${players[name].id}/scores/race-1`, { as: admin })).json;
    return { app, admin, players, why };
}

test('every score is explained, and the explanation adds up', async t => {
    const { app, admin, players, why } = await scoredRound(t, { Ann: {}, Bob: { p1: PICKS.p22, p22: PICKS.p1 } });
    for (const name of ['Ann', 'Bob']) {
        const { score, detail, exact } = await why(name);
        assert.equal(detail.lines.length, 13);
        assert.equal(detail.lines.reduce((sum, line) => sum + line.points, 0), score, name);
        assert.equal(exact, detail.lines.filter(line => line.points > 0).length);
        assert.ok(detail.lines.every(line => line.pick && line.result));
    }
    const missed = await why('Cid');
    assert.equal(missed.detail.lowest + missed.detail.penalty, missed.score);
    const list = (await app.get(`/api/players/${players.Ann.id}/scores`, { as: admin })).json;
    assert.deepEqual([list[0].race_slug, list[0].explained], ['race-1', true]);
    const stranger = await app.addPlayer('Stranger', { member: false });
    assert.equal((await app.get(`/api/players/${players.Ann.id}/scores/race-1`, { as: stranger })).json.code, 'MEMBERS_ONLY');
    assert.equal((await app.get(`/api/players/${players.Ann.id}/scores/other`, { as: admin })).status, 404);
});

test('everybody hears their own result once, and again only if it is corrected', async t => {
    const { app, admin, players, why } = await scoredRound(t, { Ann: {}, Bob: { p1: PICKS.p22, p22: PICKS.p1 } });
    const messages = () => Object.fromEntries(app.world.pushes.splice(0).map(push => [push.endpoint.split('/').at(-1), push]));
    const first = messages();
    assert.deepEqual(Object.keys(first).sort(), ['ann', 'bob', 'cid']);
    const table = (await app.get('/api/season-leaderboard', { as: admin })).json;
    assert.ok(first.ann.title.endsWith(`you scored ${(await why('Ann')).score}`));
    assert.match(first[table[0].name.toLowerCase()].body, /^You are 1st of 3 with/);
    assert.match(first.cid.body, /^You did not submit picks\. You are 3rd of 3/);
    assert.equal(first.ann.url, '/#/standings/round/race-1');

    await app.post('/api/rescore', { round: 1 }, { as: admin });
    assert.deepEqual(messages(), {}, 'nothing changed');
    const { GRID } = require('./helpers');
    const order = GRID.map(driver => driver.name);
    app.finish(1, { order: [...order.slice(1), order[0]] });
    await app.post('/api/rescore', { round: 1 }, { as: admin });
    const corrected = messages();
    assert.ok(Object.keys(corrected).length > 0);
    assert.ok(Object.values(corrected).every(push => /corrected to/.test(push.title)));
    for (const name of ['Ann', 'Bob']) { const { score, detail } = await why(name); assert.equal(detail.lines.reduce((sum, line) => sum + line.points, 0), score); }
    assert.ok(players);
});

test('with equal points the most exact calls win, and only a full tie is shared', async t => {
    for (const [exact, expected] of [[[3, 5, 1], ['Bob']], [[5, 5, 1], ['Ann', 'Bob']]]) {
        const app = await start(t);
        const admin = await app.addPlayer('Admin', { admin: true });
        for (const [index, name] of ['Ann', 'Bob', 'Cid'].entries()) {
            const { id } = await app.addPlayer(name);
            await app.services.league.play(id);
            await app.db.run("INSERT INTO score_entries (season, player_id, kind, round, race_slug, race_name, score, exact, created_at) VALUES (2026, ?, 'prediction', 1, 'race-1', 'Test', ?, ?, 'x')", [id, index === 2 ? -30 : -20, exact[index]]);
        }
        await app.db.run("INSERT INTO finalizations (season, race_slug, round, status, updated_at) VALUES (2026, 'race-1', 1, 'completed', 'x')");
        for (let round = 2; round <= 5; round += 1) { app.finish(round); await app.post('/api/admin/dismiss-race', { round }, { as: admin }); }
        const table = (await app.get('/api/season-leaderboard', { as: admin })).json;
        assert.equal(table[0].name, expected[0]);
        const closed = (await app.post('/api/admin/season-close', { season: 2026, driverChampion: 'Lando Norris', constructorChampion: 'McLaren' }, { as: admin })).json;
        assert.equal(closed.winner, expected.join(' and '));
        assert.deepEqual((await app.get('/api/seasons', { as: admin })).json[0].winners, expected);
    }
});

test('a code lets in as many people as it was made for, and tells the administrator about each', async t => {
    const app = await start(t);
    const admin = await app.addPlayer('Admin', { admin: true });
    await enable(app, admin, 'admin');
    for (const places of [0, -1, 1.5, 'x', 201, undefined]) assert.equal((await app.post('/api/admin/invites', { places }, { as: admin })).json.code, 'INVALID_PLACES');
    const [two, one] = [await codeFor(app, 2), await codeFor(app, 1)];
    assert.equal(await join(app, '801', two), '/');
    assert.equal(await join(app, '801', two), '/', 'opening the link again uses no place');
    assert.equal(await join(app, '801', one), '/', 'a member uses no place of another code');
    assert.equal(await join(app, '802', two), '/');
    assert.equal(await join(app, '803', two), '/?error=invite_full');
    assert.equal((await app.db.get("SELECT COUNT(*) AS n FROM players WHERE auth_id = 'google_803'")).n, 0);
    assert.equal((await app.post('/api/invite/check', { code: two }, { anonymous: true })).json.code, 'INVITE_FULL');
    assert.equal(await join(app, '803', one), '/', 'the other code has its own place');
    const { invitations } = (await app.get('/api/admin/invites', { as: admin })).json;
    assert.deepEqual(invitations.map(row => [row.places, row.used, row.people]), [[1, 1, 'Person 803'], [2, 2, 'Person 801, Person 802']]);
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.deepEqual(app.world.pushes.map(push => push.title), ['Person 801 joined the league', 'Person 802 joined the league', 'Person 803 joined the league']);
    assert.match(app.world.pushes[0].body, /^1 of 2 used on code \w+\. /); assert.match(app.world.pushes[1].body, /closed now/);
});

test('a removed person frees the place but cannot use the same code again, and a deleted code is over', async t => {
    const app = await start(t);
    const admin = await app.addPlayer('Admin', { admin: true });
    const two = await codeFor(app, 2);
    for (const id of ['801', '802']) assert.equal(await join(app, id, two), '/');
    const removed = await app.db.get("SELECT id FROM players WHERE auth_id = 'google_802'");
    await app.post('/api/admin/remove-player', { playerId: removed.id }, { as: admin });
    assert.equal(await join(app, '802', two), '/?error=invite_wrong');
    assert.equal(await join(app, '804', two), '/');
    assert.equal(await join(app, '802', await codeFor(app, 1)), '/', 'a new code lets them back in');

    // A deleted code lets nobody in, and nobody out.
    const open = await codeFor(app, 5);
    assert.equal(await join(app, '805', open), '/');
    const { id } = (await app.get('/api/admin/invites', { as: admin })).json.invitations.find(row => row.code === open);
    await app.post('/api/admin/delete-invite', { id }, { as: admin });
    assert.equal(await join(app, '806', open), '/?error=invite_wrong');
    assert.equal((await app.get('/api/me', { as: { auth_id: 'google_805' } })).json.member, true);
});

test('the last place goes to one person, also when many ask at the same moment', async t => {
    const app = await start(t);
    const people = []; for (let i = 0; i < 10; i += 1) people.push(await app.addPlayer(`W${i}`, { member: false }));
    const code = await codeFor(app, 3);
    const answers = await Promise.all(people.map(player => app.post('/api/join', { code }, { as: player })));
    assert.equal(answers.filter(answer => answer.status === 200).length, 3);
    assert.ok(answers.filter(answer => answer.status !== 200).every(answer => answer.json.code === 'INVITE_FULL'));
    assert.equal((await app.db.get('SELECT COUNT(*) AS n FROM players WHERE member = 1')).n, 3);
});

test('the code from before the update stays valid, for five people', async t => {
    const app = await start(t);
    const migration = require('../../src/migrations/007-invitations');
    await app.db.run('DROP TABLE invitations'); await app.db.run('ALTER TABLE players DROP COLUMN invitation_id');
    await app.db.run("INSERT INTO f1_meta (key, value) VALUES ('invite_code', 'OLDCODE2')");
    await app.db.transaction(tx => migration.up(tx));
    const [row] = await app.services.invites.list();
    assert.deepEqual([row.code, row.places, row.used], ['OLDCODE2', 5, 0]);
    assert.equal(await join(app, '801', 'oldcode2'), '/');
    assert.equal((await app.services.invites.list())[0].used, 1);
});
