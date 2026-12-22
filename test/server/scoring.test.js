'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, GRID, PICKS, HOUR, session, weekend } = require('./helpers');

const names = GRID.map(driver => driver.name);
const entries = (app, where = '1 = 1') => app.db.all(`SELECT player_id, season, kind, race_slug, score FROM score_entries WHERE ${where} ORDER BY id`);

async function league(options) {
    const app = await startApp(options);
    const admin = await app.addPlayer('Admin', { admin: true });
    const ann = await app.addPlayer('Ann');
    const bob = await app.addPlayer('Bob');
    const submit = (player, picks = PICKS) => app.post('/predict', picks, { as: player });
    const finalize = body => app.post('/api/finalize', body, { as: admin });
    return { app, admin, ann, bob, submit, finalize };
}

test('a round is scored once, absent entrants get lowest minus five', async t => {
    const { app, admin, ann, bob, submit, finalize } = await league({ discord: true });
    t.after(app.stop);
    app.beforeLock(1);
    assert.equal((await submit(ann)).status, 200);
    assert.equal((await submit(bob, { ...PICKS, p1: 'Lance Stroll', p22: 'George Russell' })).status, 200);
    app.finish(1);
    const [first, second] = await Promise.all([finalize({ round: 1 }), finalize({ round: 1 })]);
    assert.deepEqual([first.status, second.status].sort(), [200, 409]);
    assert.equal((await entries(app)).length, 2);

    app.beforeLock(2);
    const sprint = { ...PICKS, w_sprint_gainer: names[0], w_sprint_loser: names[1] };
    assert.equal((await submit(ann, sprint)).status, 200);
    app.finish(2);
    assert.equal((await finalize()).json.success, true);
    const round2 = await entries(app, "race_slug = 'race-2'");
    const annScore = round2.find(row => row.player_id === ann.id).score;
    assert.deepEqual(round2.find(row => row.player_id === bob.id), { player_id: bob.id, season: 2026, kind: 'no_submission', race_slug: 'race-2', score: annScore - 5 });
    assert.ok(app.world.messages.at(-1).includes('Test 2 Grand Prix'));
    assert.ok(!round2.some(row => row.player_id === admin.id), 'an administrator who does not play is not scored');
});

test('issue 1: a new season starts clean in the same database', async t => {
    const fs = require('fs'); const os = require('os'); const path = require('path');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'f1-seasons-'));
    const dbFile = path.join(dir, 'league.db');
    const old = await league({ dbFile });
    old.app.beforeLock(1);
    await old.submit(old.ann);
    old.app.finish(1);
    await old.finalize();
    const total2026 = await old.app.total(old.ann);
    await old.app.stop();

    const app = await startApp({ season: 2027, dbFile });
    t.after(async () => { await app.stop(); fs.rmSync(dir, { recursive: true }); });
    assert.deepEqual((await app.get('/api/season-leaderboard')).json, []);
    app.beforeLock(1);
    assert.equal((await app.post('/predict', PICKS, { as: old.ann })).status, 200);
    app.world.now = Date.parse(app.world.calendar[0].sessions.race);
    assert.equal((await app.get('/api/predictions', { as: old.bob })).json.length, 1, 'the 2027 pick is visible after lock');
    app.finish(1);
    assert.equal((await app.post('/api/finalize', {}, { as: old.admin })).json.success, true);
    assert.equal((await entries(app, 'season = 2027')).length, 1);
    assert.equal((await app.get('/api/season-leaderboard?season=2026')).json[0].total_score, total2026);
});

test('issue 4: a result for another race or season is never used', async t => {
    const { app, ann, submit, finalize } = await league();
    t.after(app.stop);
    app.beforeLock(1);
    await submit(ann);
    app.finish(1);
    for (const wrong of [weekend(2026, 'race-9', [session('Race'), session('Qualifying')]), weekend(2025, 'race-1', [session('Race'), session('Qualifying')])]) {
        app.world.weekends['race-1'] = wrong;
        const response = await finalize();
        assert.equal(response.status, 409);
        assert.match(response.json.message, /different race/);
    }
    assert.equal((await entries(app)).length, 0);
    app.finish(1);
    assert.equal((await finalize()).json.success, true, 'it recovers when the right result arrives');
});

test('missed rounds: an older unscored race is still settled, and later picks do not replace earlier ones', async t => {
    const { app, ann, submit, finalize } = await league();
    t.after(app.stop);
    app.beforeLock(1);
    await submit(ann);
    app.finish(1);
    app.world.weekends['race-1'] = weekend(2026, 'race-1', [session('Race')]); // qualifying is missing
    const blocked = await finalize();
    assert.match(blocked.json.message, /starting grid is incomplete/);
    app.beforeLock(3);
    await submit(ann);
    app.finish(1);
    app.finish(3);
    const settled = (await finalize()).json.results;
    assert.deepEqual(settled.map(item => [item.round, item.status]), [[1, 'completed'], [2, 'skipped'], [3, 'completed']]);
});

test('an administrator can enter a result when no data service has it', async t => {
    const { app, admin, ann, submit, finalize } = await league();
    t.after(app.stop);
    app.beforeLock(1);
    await submit(ann);
    app.finish(1);
    delete app.world.weekends['race-1'];
    assert.equal((await finalize()).status, 409);
    const results = names.map((driver, index) => ({ position: index + 1, driver, grid: index + 1, retired: false }));
    assert.equal((await app.post('/api/admin/race-result', { round: 1, results: results.slice(1) }, { as: admin })).status, 409);
    assert.equal((await app.post('/api/admin/race-result', { round: 1, results }, { as: admin })).status, 200);
    assert.equal((await finalize()).json.success, true);
});

test('issues 9 and 10: re-scoring follows corrected results and leaves imported scores alone', async t => {
    const { app, admin, ann, bob, submit, finalize } = await league();
    t.after(app.stop);
    app.beforeLock(1);
    await submit(ann);
    await submit(bob);
    app.finish(1);
    await finalize();
    const before = await app.total(ann);
    await app.db.run("UPDATE score_entries SET kind = 'imported', picks = NULL, score = -23 WHERE player_id = ?", [bob.id]);
    app.finish(1, { out: ['George Russell'] });
    const response = await app.post('/api/rescore', { round: 1 }, { as: admin });
    assert.equal(response.status, 200);
    assert.notEqual(await app.total(ann), before);
    assert.equal(await app.total(bob), -23);
    assert.equal((await app.post('/api/rescore', { round: 1 }, { as: admin })).json.changes.length, 0, 'running it twice changes nothing');
});

test('issue 11: nobody is a late joiner in the first scored round, but later joiners are, once', async t => {
    const { app, ann, bob, submit, finalize } = await league();
    t.after(app.stop);
    app.beforeLock(1);
    await submit(ann);
    app.finish(1);
    await finalize();
    assert.ok(!(await entries(app)).some(row => row.kind === 'new_joiner'));
    const lowest = await app.total(ann);
    app.beforeLock(3);
    await submit(bob);
    await submit(ann);
    app.finish(3);
    await finalize({ round: 3 });
    const joiner = (await entries(app, "kind = 'new_joiner'"));
    assert.deepEqual(joiner.map(row => [row.player_id, row.score]), [[bob.id, lowest - 5]]);
    app.beforeLock(4);
    await submit(bob);
    app.finish(4);
    await finalize({ round: 4 });
    assert.equal((await entries(app, "kind = 'new_joiner'")).length, 1);
});

test('a player is not penalized for a race before they joined', async t => {
    const { app, ann, bob, submit, finalize } = await league();
    t.after(app.stop);
    app.beforeLock(1);
    await submit(ann);
    app.beforeLock(3);
    await submit(bob);
    app.finish(1);
    app.world.now = Date.parse(app.world.calendar[2].sessions.race) + 5 * HOUR;
    await finalize({ round: 1 });
    assert.deepEqual((await entries(app)).map(row => row.player_id), [ann.id]);
});

test('issue 9: closing the season pays each champion bonus once', async t => {
    const { app, admin, ann, bob, submit, finalize } = await league({ calendar: require('./helpers').makeCalendar(2026, 2) });
    t.after(app.stop);
    app.beforeLock(1);
    await submit(ann);
    await submit(bob);
    assert.equal((await app.post('/api/season-picks', { season_driver: 'Kimi Antonelli', season_constructor: 'Mercedes' }, { as: ann })).status, 200);
    assert.equal((await app.post('/api/season-picks', { season_driver: 'Max Verstappen', season_constructor: 'Mercedes' }, { as: bob })).status, 200);
    app.finish(1);
    const close = () => app.post('/api/admin/season-close', { driverChampion: 'Kimi Antonelli', constructorChampion: 'Mercedes' }, { as: admin });
    assert.equal((await close()).json.code, 'SEASON_ACTIVE');
    await finalize();
    const [annBefore, bobBefore] = [await app.total(ann), await app.total(bob)];
    app.finish(2);
    assert.equal((await close()).json.code, 'RACES_UNSETTLED');
    assert.equal((await app.post('/api/admin/dismiss-race', { round: 2 }, { as: admin })).status, 200);
    assert.equal((await close()).json.winner, 'Ann');
    assert.equal((await close()).json.code, 'SEASON_CLOSED');
    assert.deepEqual([await app.total(ann) - annBefore, await app.total(bob) - bobBefore], [75, 25]);
    assert.equal((await app.get('/api/next-race')).json.status, 'season_complete');
    assert.equal((await app.get('/api/seasons')).json[0].winner, 'Ann');
});

test('a race is not scored before it is over', async t => {
    const { app, ann, submit, finalize } = await league();
    t.after(app.stop);
    app.beforeLock(1);
    await submit(ann);
    app.finish(1);
    const start = Date.parse(app.world.calendar[0].sessions.race);
    app.world.now = start + 2 * HOUR;
    assert.match((await finalize()).json.message, /not been confirmed/);
    app.world.status = { live: false, session: { Name: 'Race', SessionStatus: 'Finalised', StartDate: new Date(start).toISOString().slice(0, 19) } };
    assert.equal((await finalize()).json.success, true);
});
