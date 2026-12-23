'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, PICKS, HOUR } = require('./helpers');

test('picks: save, replace, lock and stay secret until the lock', async t => {
    const app = await startApp();
    t.after(app.stop);
    const ann = await app.addPlayer('Ann');
    const bob = await app.addPlayer('Bob');
    app.beforeLock(1);
    assert.equal((await app.post('/predict', PICKS, { anonymous: true })).json.code, 'AUTH_REQUIRED');
    assert.equal((await app.post('/predict', { ...PICKS, p1: '' }, { as: ann })).json.code, 'INVALID_PICKS');
    await app.post('/predict', PICKS, { as: ann });
    await app.post('/predict', { ...PICKS, w_race_loser: 'Max Verstappen' }, { as: ann });
    assert.equal((await app.get('/api/my-prediction', { as: ann })).json.w_race_loser, 'Max Verstappen');
    assert.equal((await app.get('/api/predictions', { as: bob })).json.code, 'PICKS_HIDDEN');
    app.world.now = Date.parse(app.world.calendar[0].sessions.qualifying) - 30_000;
    assert.equal((await app.post('/predict', PICKS, { as: bob })).json.code, 'PICKS_LOCKED');
    const shown = (await app.get('/api/predictions', { as: bob })).json;
    assert.deepEqual(shown.map(row => [row.player_id, row.user_name, row.w_race_loser]), [[ann.id, 'Ann', 'Max Verstappen']]);
    assert.equal((await app.db.get('SELECT COUNT(*) AS n FROM prediction_log')).n, 2, 'every submission is kept');
});

test('issue 16: a partial draft is stored per race and removed on submit', async t => {
    const app = await startApp();
    t.after(app.stop);
    const ann = await app.addPlayer('Ann');
    app.beforeLock(1);
    assert.ok((await app.post('/api/draft-picks', { p1: 'Lando Norris', junk: 'x' }, { as: ann })).json.saved_at);
    const draft = (await app.get('/api/draft-picks', { as: ann })).json;
    assert.equal(draft.p1, 'Lando Norris');
    assert.ok(!('junk' in draft));
    await app.post('/predict', PICKS, { as: ann });
    assert.equal((await app.get('/api/draft-picks', { as: ann })).json, null);
});

test('issue 25: champion picks must be on the grid and lock with the first race', async t => {
    const app = await startApp();
    t.after(app.stop);
    const ann = await app.addPlayer('Ann');
    app.beforeLock(1);
    assert.equal((await app.post('/api/season-picks', { season_driver: '<b>x</b>', season_constructor: 'nonsense' }, { as: ann })).json.code, 'INVALID_PICKS');
    assert.equal((await app.post('/api/season-picks', { season_driver: 'Lando Norris', season_constructor: 'McLaren' }, { as: ann })).status, 200);
    app.finish(1);
    assert.equal((await app.post('/api/season-picks', { season_driver: 'Lando Norris', season_constructor: 'McLaren' }, { as: ann })).json.code, 'SEASON_PICKS_LOCKED');
});

test('300 simultaneous submissions are all saved', async t => {
    const app = await startApp();
    t.after(app.stop);
    const players = [];
    for (let i = 0; i < 300; i += 1) players.push(await app.addPlayer(`Player ${i}`));
    app.beforeLock(1);
    for (const player of players) await app.services.league.play(player.id);
    const statuses = [];
    // Fifty connections at a time, as a browser population would arrive through a proxy.
    for (let i = 0; i < players.length; i += 50) {
        statuses.push(...await Promise.all(players.slice(i, i + 50).map(player => app.post('/predict', PICKS, { as: player }).then(response => response.status))));
    }
    assert.ok(statuses.every(status => status === 200));
    assert.equal((await app.db.get('SELECT COUNT(*) AS n FROM predictions')).n, 300);
    app.finish(1);
    const [race] = await app.services.scoring.pendingRaces();
    await app.services.scoring.finalizeRace(race);
    assert.equal((await app.get('/api/season-leaderboard')).json.length, 300);
});

test('admin import: all or nothing, replace keeps the log, duplicates by name are refused', async t => {
    const app = await startApp();
    t.after(app.stop);
    const admin = await app.addPlayer('Admin', { admin: true });
    const ann = await app.addPlayer('Ann');
    app.beforeLock(1);
    await app.post('/predict', PICKS, { as: ann });
    const send = body => app.post('/api/admin/import-predictions', body, { as: admin });
    assert.equal((await send({ submissions: [{ user_name: 'Cara', ...PICKS }, { user_name: 'Dan', p1: 'nobody' }], clearExisting: true, confirmClearExisting: true })).status, 400);
    assert.equal((await app.db.get('SELECT COUNT(*) AS n FROM predictions')).n, 1, 'a bad file changes nothing');
    assert.equal((await send({ submissions: [{ user_name: 'Cara', ...PICKS }], clearExisting: true })).json.code, 'CONFIRMATION_REQUIRED');
    assert.equal((await send({ submissions: [{ user_name: 'cara', ...PICKS }], clearExisting: true, confirmClearExisting: true })).json.imported, 1);
    assert.equal((await app.get('/api/my-prediction', { as: ann })).json, null);
    assert.equal((await app.post('/api/admin/restore-predictions-from-archive', { round: 1 }, { as: admin })).json.restored, 1);
    assert.ok((await app.get('/api/my-prediction', { as: ann })).json);
    await app.addPlayer('CARA');
    assert.match((await send({ submissions: [{ user_name: 'Cara', ...PICKS }] })).json.message, /More than one player/);
});

test('admin routes refuse players and visitors', async t => {
    const app = await startApp();
    t.after(app.stop);
    const ann = await app.addPlayer('Ann');
    const source = require('fs').readFileSync(require.resolve('../../src/routes/admin'), 'utf8');
    const routes = [...source.matchAll(/router\.(get|post)\('([^']+)'/g)].map(([, method, route]) => [method.toUpperCase(), `/api${route.replace(':id', '1')}`]);
    assert.ok(routes.length > 18);
    for (const [method, route] of routes) {
        const body = method === 'POST' ? {} : undefined;
        assert.equal((await app.call(method, route, { body, anonymous: true })).status, 401, route);
        assert.equal((await app.call(method, route, { body, as: ann })).status, 403, route);
    }
});

test('merging a duplicate keeps every score and drops doubled penalties', async t => {
    const app = await startApp();
    t.after(app.stop);
    const admin = await app.addPlayer('Admin', { admin: true });
    const [real, copy] = [await app.addPlayer('Ann'), await app.addPlayer('Ann', { linked: false })];
    const add = (player, slug, kind, score) => app.db.run("INSERT INTO score_entries (season, player_id, kind, race_slug, race_name, score, created_at) VALUES (2026, ?, ?, ?, ?, ?, '')", [player.id, kind, slug, slug, score]);
    for (const player of [real, copy]) await app.db.run("INSERT INTO entrants VALUES (2026, ?, '')", [player.id]);
    await add(real, 'a', 'prediction', -10);
    await add(copy, 'a', 'no_submission', -30);
    await add(real, 'b', 'no_submission', -40);
    await add(copy, 'b', 'prediction', -5);
    assert.equal((await app.post('/api/admin/merge-driver', { sourceId: copy.id, targetId: real.id }, { as: admin })).status, 200);
    assert.equal(await app.total(real), -15);
    assert.equal((await app.get('/api/season-leaderboard')).json.length, 1);
});

test('score adjustments need a reason and are visible to players', async t => {
    const app = await startApp();
    t.after(app.stop);
    const admin = await app.addPlayer('Admin', { admin: true });
    const ann = await app.addPlayer('Ann');
    assert.equal((await app.post('/api/admin/adjust-score', { playerId: ann.id, points: 5 }, { as: admin })).status, 400);
    assert.equal((await app.post('/api/admin/adjust-score', { playerId: ann.id, points: 5, reason: 'Appeal upheld' }, { as: admin })).status, 200);
    assert.equal((await app.get(`/api/players/${ann.id}/scores`)).json[0].note, 'Appeal upheld');
    assert.equal(await app.total(ann), 5);
});

test('an administrator can test the Discord channel, and hears when it does not work', async t => {
    const app = await startApp({ discord: true });
    t.after(app.stop);
    const admin = await app.addPlayer('Admin', { admin: true });
    const ann = await app.addPlayer('Ann');
    const send = (as, target = app) => target.post('/api/admin/test-discord', {}, { as });
    assert.equal((await send(ann)).status, 403);
    assert.equal(app.world.messages.length, 0);
    assert.equal((await send(admin)).status, 200);
    assert.match(app.world.messages[0], /Test message/);
    app.world.discordDown = true;
    const refused = await send(admin);
    assert.deepEqual([refused.status, refused.json.code], [502, 'DISCORD_FAILED']);

    const without = await startApp();
    t.after(without.stop);
    assert.equal((await send(await without.addPlayer('Admin', { admin: true }), without)).status, 409);
});

test('reminders go out once per window and never after the season', async t => {
    const { createReminders } = require('../../src/jobs');
    const app = await startApp({ discord: true });
    t.after(app.stop);
    const check = createReminders(app.services);
    const lock = Date.parse(app.world.calendar[0].sessions.qualifying);
    app.world.now = lock - 100 * HOUR;
    await check();
    assert.equal(app.world.messages.length, 0);
    for (const hoursLeft of [70, 60, 23, 0.5]) { app.world.now = lock - hoursLeft * HOUR; await check(); await check(); }
    assert.equal(app.world.messages.length, 3);
    app.world.now = lock;
    await check(); await check();
    assert.match(app.world.messages[3], /locked/);
    const keys = (await app.db.all("SELECT key FROM f1_meta WHERE key LIKE 'notice%'")).map(row => row.key);
    assert.ok(keys.length === 4 && keys.every(key => key.includes('_2026_')), 'the same race next year is reminded again');
    app.finish(5);
    await check();
    assert.equal(app.world.messages.length, 4);
});

test('the season progress adds up to the table, and only members see it', async t => {
    const app = await startApp();
    t.after(app.stop);
    const [ann, bob] = [await app.addPlayer('Ann'), await app.addPlayer('Bob')];
    for (const player of [ann, bob]) await app.db.run("INSERT INTO entrants VALUES (2026, ?, '')", [player.id]);
    const add = (player, round, kind, score, exact = 0) => app.db.run("INSERT INTO score_entries (season, player_id, kind, round, race_slug, race_name, score, exact, created_at) VALUES (2026, ?, ?, ?, ?, ?, ?, ?, '')", [player.id, kind, round, round && `race-${round}`, round && `Race ${round}`, score, exact]);
    await add(ann, 2, 'prediction', -8, 1); await add(ann, 1, 'prediction', -10, 3);
    await add(bob, 2, 'new_joiner', -23); await add(bob, 2, 'prediction', -4, 2); await add(bob, null, 'driver_champion', 50);
    const { json } = await app.get('/api/season-progress', { as: ann });
    assert.deepEqual(json.rounds.map(r => [r.round, r.slug, r.name]), [[1, 'race-1', 'Race 1'], [2, 'race-2', 'Race 2']]);
    assert.deepEqual(json.players[ann.id], { scores: [-10, -8], exact: [3, 1], races: [-10, -8], adjusted: [0, 0], extra: 0 });
    assert.deepEqual(json.players[bob.id], { scores: [null, -27], exact: [0, 2], races: [null, -4], adjusted: [0, 0], extra: 50 });
    for (const player of [ann, bob]) assert.equal(json.players[player.id].scores.reduce((a, b) => a + b, 0) + json.players[player.id].extra, await app.total(player));
    assert.equal((await app.get('/api/season-progress', { anonymous: true })).status, 401);
});
