'use strict';

// Faults found by the independent review of version 9, each reproduced before it was fixed.

const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, makeCalendar, PICKS, HOUR, GRID, quiet } = require('./helpers');
const { createSharedCache } = require('../../src/shared-cache');

const names = GRID.map(driver => driver.name);
const status = (app, slug) => app.db.get('SELECT status FROM finalizations WHERE race_slug = ?', [slug]).then(row => row?.status);
async function league(t, options) {
    const app = await startApp(options);
    t.after(app.stop);
    const admin = await app.addPlayer('Admin', { admin: true });
    return { app, admin, ann: await app.addPlayer('Ann'), bob: await app.addPlayer('Bob'), asAdmin: (path, body) => app.post(path, body, { as: admin }) };
}

test('a late failure never replaces a finished or dismissed race', async t => {
    const { app, ann, asAdmin } = await league(t);
    const { finalizeRace } = app.services.scoring;
    for (const [round, decide, expected] of [[1, 'score', 'completed'], [3, 'dismiss', 'dismissed']]) {
        app.beforeLock(round);
        await app.post('/predict', PICKS, { as: ann });
        app.finish(round);
        const race = await app.services.calendar.byRound(round);
        // A second server process whose data service fails only after the decision was made here.
        const { createScoring } = require('../../src/scoring');
        let fail;
        const slow = new Promise((_, reject) => { fail = reject; });
        const other = createScoring({ ...app.services, season: 2026, results: { forScoring: () => slow } });
        const late = other.finalizeRace(race);
        await new Promise(resolve => setTimeout(resolve, 20));
        if (decide === 'score') await finalizeRace(race);
        else await asAdmin('/api/admin/dismiss-race', { round });
        fail(new Error('timeout'));
        await assert.rejects(late, /timeout/);
        assert.equal(await status(app, race.slug), expected);
        assert.ok(!(await app.services.scoring.pendingRaces()).some(item => item.slug === race.slug));
    }
});

test('a race that has not started cannot be scored, skipped or overwritten', async t => {
    const { app, ann, asAdmin } = await league(t);
    app.beforeLock(3);
    await app.post('/predict', PICKS, { as: ann });
    for (const response of [await asAdmin('/api/finalize', { round: 4 }), await asAdmin('/api/admin/manual-finalize', { round: 3, submissions: [{ player_id: ann.id, ...PICKS, w_race_loser: 'Max Verstappen' }] })]) {
        assert.equal(response.status, 409);
    }
    assert.equal(await status(app, 'race-4'), undefined);
    assert.equal((await app.get('/api/my-prediction', { as: ann })).json.w_race_loser, PICKS.w_race_loser);
});

test('a race skipped without picks is scored after picks are added', async t => {
    const { app, ann, asAdmin } = await league(t);
    app.finish(1);
    await asAdmin('/api/finalize');
    assert.equal(await status(app, 'race-1'), 'skipped');
    const response = await asAdmin('/api/admin/manual-finalize', { round: 1, submissions: [{ player_id: ann.id, ...PICKS }] });
    assert.equal(response.json.success, true);
    assert.equal(await status(app, 'race-1'), 'completed');
});

test('merging into a mid-season sign-in removes the late joiner penalty', async t => {
    const { app, bob, asAdmin } = await league(t);
    const imported = await app.addPlayer('Cara', { linked: false });
    const signedIn = await app.addPlayer('Cara');
    const play = async (round, players) => {
        app.beforeLock(round);
        for (const player of players) { await app.services.league.play(player.id); await app.services.league.submit(player.id, PICKS); }
        app.finish(round);
        assert.equal((await asAdmin('/api/finalize', { round })).json.success, true);
    };
    await play(1, [bob, imported]);
    await play(3, [bob, signedIn]);
    assert.notEqual(await app.total(signedIn), await app.total(bob));
    assert.equal((await asAdmin('/api/admin/merge-driver', { sourceId: imported.id, targetId: signedIn.id })).status, 200);
    assert.equal(await app.total(signedIn), await app.total(bob));
});

test('imports and submissions need a fixed number of database round trips', async t => {
    const { app, ann, asAdmin } = await league(t);
    app.beforeLock(1);
    let trips = 0;
    const { db } = app.services;
    for (const name of ['run', 'all', 'get', 'batch', 'transaction']) {
        const original = db[name];
        db[name] = (...args) => { trips += 1; return original(...args); };
    }
    const submissions = Array.from({ length: 200 }, (_, index) => ({ user_name: `Player ${index}`, ...PICKS }));
    assert.equal((await asAdmin('/api/admin/import-predictions', { submissions })).json.imported, 200);
    assert.ok(trips < 10, `import used ${trips}`);
    await app.services.league.play(ann.id);
    trips = 0;
    await app.services.league.submit(ann.id, PICKS);
    assert.ok(trips <= 2, `submit used ${trips}`);
    assert.equal((await asAdmin('/api/admin/import-predictions', { submissions: [submissions[0], submissions[0]] })).status, 400);
});

test('a result that F1 has not finalised is refused, however late it is', async t => {
    const { app, ann, asAdmin } = await league(t);
    app.beforeLock(1);
    await app.post('/predict', PICKS, { as: ann });
    app.finish(1);
    const raceSession = app.world.weekends['race-1'].sessions.find(item => item.meta.session_name === 'Race');
    raceSession.meta.session_status = 'Started';
    assert.match((await asAdmin('/api/finalize')).json.message, /not final yet/);
    raceSession.meta.session_status = 'Finalised';
    assert.equal((await asAdmin('/api/finalize')).json.success, true);
});

test('champion picks are secret until they lock', async t => {
    const { app, ann, bob, asAdmin } = await league(t);
    app.beforeLock(1);
    await app.post('/api/season-picks', { season_driver: 'Lando Norris', season_constructor: 'McLaren' }, { as: ann });
    await app.post('/api/season-picks', { season_driver: 'Lando Norris', season_constructor: 'McLaren' }, { as: bob });
    await app.post('/predict', PICKS, { as: ann });
    assert.deepEqual((await app.get('/api/season-leaderboard')).json.map(row => [row.name, row.season_driver]), [['Ann', null], ['Bob', null]]);
    app.finish(1);
    await asAdmin('/api/finalize');
    assert.equal(await app.total(bob), await app.total(ann) - 5, 'a player who missed the race');
    assert.equal((await app.get('/api/season-leaderboard')).json[0].season_driver, 'Lando Norris');
});

test('a pick that arrived before the lock counts even when the calendar answers late', async t => {
    const { app, ann } = await league(t);
    const lock = Date.parse(app.world.calendar[0].sessions.qualifying) - 60_000;
    app.world.now = lock - 1000;
    await app.services.league.play(ann.id);
    const load = app.services.calendar.current;
    app.services.calendar.current = async () => { const answer = await load(); app.world.now = lock + 5000; return answer; };
    assert.equal((await app.post('/predict', PICKS, { as: ann })).status, 200);
    assert.equal((await app.post('/predict', PICKS, { as: ann })).json.code, 'PICKS_LOCKED');
});

test('a hanging data service never holds up a visitor once a calendar is known', async () => {
    let time = 0; let calls = 0;
    const cache = createSharedCache({ now: () => time });
    const options = { ttlMs: 60, backgroundMs: 1000, staleMs: 1000 };
    await cache.get('calendar', options, async () => 'good');
    time = 100;
    const hang = () => { calls += 1; return new Promise(() => {}); };
    for (let i = 0; i < 5; i += 1) assert.deepEqual(await cache.get('calendar', options, hang), { value: 'good', stale: true, at: 0 });
    assert.equal(calls, 1);
});

test('after a failure the source rests, and the cache stays small', async () => {
    let time = 0; let calls = 0;
    const cache = createSharedCache({ now: () => time, retryPauseMs: 10, maxEntries: 20 });
    const fail = async () => { calls += 1; throw new Error('down'); };
    for (let i = 0; i < 5; i += 1) await assert.rejects(cache.get('x', { ttlMs: 1 }, fail), /down/);
    assert.equal(calls, 1);
    time = 11;
    assert.equal((await cache.get('x', { ttlMs: 1 }, async () => 'back')).value, 'back');
    for (let i = 0; i < 100; i += 1) await cache.get(`key${i}`, { ttlMs: 1 }, async () => i);
    assert.ok(cache.size() <= 20);
});

test('made-up result names never reach the data service', async t => {
    const { app } = await league(t);
    app.world.routes['/results'] = [{ filename: '2026_R01_Race.json' }];
    app.world.routes['/results/2026_R01_Race.json'] = { results: [] };
    assert.equal((await app.get('/api/live/results/2026_R01_Race.json')).status, 200);
    app.world.requests.length = 0;
    for (let i = 10; i < 40; i += 1) assert.equal((await app.get(`/api/live/results/2026_R${i}_Fake.json`)).status, 404);
    assert.equal(app.world.requests.length, 0);
});

test('a closed season is final', async t => {
    const { app, ann, asAdmin } = await league(t, { calendar: makeCalendar(2026, 1) });
    app.beforeLock(1);
    await app.post('/predict', PICKS, { as: ann });
    app.finish(1);
    await asAdmin('/api/finalize');
    assert.equal((await asAdmin('/api/admin/season-close', { driverChampion: names[0], constructorChampion: 'McLaren' })).status, 200);
    for (const response of [await asAdmin('/api/admin/adjust-score', { playerId: ann.id, points: 5, reason: 'x' }), await asAdmin('/api/rescore', { round: 1 })]) {
        assert.equal(response.json.code, 'SEASON_CLOSED');
    }
});

test('players who share a name can be told apart', async t => {
    const { app } = await league(t);
    const [one, two] = [await app.addPlayer('Sam'), await app.addPlayer('sam')];
    app.beforeLock(1);
    for (const player of [one, two]) await app.post('/predict', PICKS, { as: player });
    assert.deepEqual((await app.get('/api/season-leaderboard')).json.map(row => row.name).sort(), [`Sam #${one.id}`, `sam #${two.id}`]);
});

// Second review.

test('a moved session never opens picks again by itself', async t => {
    const { app, admin, ann, bob, asAdmin } = await league(t);
    app.beforeLock(1);
    await app.post('/predict', PICKS, { as: ann });
    const race = app.world.calendar[0];
    app.world.now = Date.parse(race.sessions.qualifying) - 30_000;
    assert.equal((await app.get('/api/predictions', { as: bob })).json.length, 1);
    race.sessions.qualifying = new Date(Date.parse(race.sessions.qualifying) + 20 * HOUR).toISOString();
    app.world.now += 120_000; // the shared calendar has been refreshed
    await app.get('/api/next-race');
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal((await app.get('/api/next-race')).json.status, 'locked');
    assert.equal((await app.post('/predict', PICKS, { as: bob })).json.code, 'PICKS_LOCKED');
    assert.equal((await app.post('/api/season-picks', { season_driver: 'Lando Norris', season_constructor: 'McLaren' }, { as: bob })).json.code, 'SEASON_PICKS_LOCKED');
    assert.equal((await app.get('/api/admin/races', { as: admin })).json[0].canReopen, true);
    assert.equal((await asAdmin('/api/admin/reopen-picks', { round: 1 })).status, 200);
    assert.equal((await app.post('/predict', PICKS, { as: bob })).status, 200);
    assert.equal((await asAdmin('/api/admin/reopen-picks', { round: 1 })).json.code, 'CANNOT_REOPEN');
    assert.equal((await app.post('/api/season-picks', { season_driver: 'Lando Norris', season_constructor: 'McLaren' }, { as: bob })).json.code, 'SEASON_PICKS_LOCKED', 'reopening a race does not reopen champion picks');

    // The calendar briefly shows the old time again.
    const moved = race.sessions.qualifying;
    race.sessions.qualifying = new Date(Date.parse(moved) - 20 * HOUR).toISOString();
    app.world.now += 120_000;
    await app.get('/api/next-race');
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal((await app.get('/api/next-race')).json.status, 'open');
    race.sessions.qualifying = moved;
    app.world.now = Date.parse(moved) - 30_000;
    assert.equal((await app.post('/predict', PICKS, { as: bob })).json.code, 'PICKS_LOCKED', 'the new lock is kept');
});

test('picks name their race, and picks for another race are refused', async t => {
    const { app, ann } = await league(t);
    app.beforeLock(1);
    assert.equal((await app.post('/predict', { ...PICKS, race_slug: 'race-9' }, { as: ann })).json.code, 'RACE_CHANGED');
    assert.equal((await app.post('/api/draft-picks', { p1: 'x', race_slug: 'race-9' }, { as: ann })).json.code, 'RACE_CHANGED');
    assert.equal((await app.post('/predict', { ...PICKS, race_slug: 'race-1' }, { as: ann })).status, 200);
    const mine = (await app.get('/api/my-prediction', { as: ann })).json;
    assert.deepEqual([mine.season, mine.race_slug], [2026, 'race-1']);
});

test('merging keeps season awards and the recorded winner', async t => {
    const { app, ann, bob, asAdmin } = await league(t, { calendar: makeCalendar(2026, 1) });
    app.beforeLock(1);
    for (const player of [ann, bob]) await app.post('/predict', PICKS, { as: player });
    await app.post('/api/season-picks', { season_driver: names[0], season_constructor: 'McLaren' }, { as: ann });
    app.finish(1);
    await asAdmin('/api/finalize');
    await asAdmin('/api/admin/season-close', { driverChampion: names[0], constructorChampion: 'McLaren' });
    const before = await app.total(ann);
    const returned = await app.addPlayer('Ann again');
    assert.equal((await asAdmin('/api/admin/merge-driver', { sourceId: ann.id, targetId: returned.id })).status, 200);
    assert.equal(await app.total(returned), before);
    assert.equal((await app.get('/api/seasons')).json[0].winner, 'Ann again');
});

test('merging keeps a late joiner penalty that is still right', async t => {
    const { app, ann, bob, asAdmin } = await league(t);
    const play = async (round, players) => {
        app.beforeLock(round);
        for (const player of players) { await app.services.league.play(player.id); await app.services.league.submit(player.id, PICKS); }
        app.finish(round);
        await asAdmin('/api/finalize', { round });
    };
    await play(1, [bob]);
    await play(3, [bob, ann]);
    const before = await app.total(ann);
    const fresh = await app.addPlayer('New account');
    await asAdmin('/api/admin/merge-driver', { sourceId: ann.id, targetId: fresh.id });
    assert.equal(await app.total(fresh), before);
});

test('an automatic run leaves a race alone that was dismissed while it waited', async t => {
    const { app, ann, asAdmin } = await league(t);
    app.beforeLock(1);
    await app.post('/predict', PICKS, { as: ann });
    app.finish(1);
    const waiting = await app.services.scoring.pendingRaces();
    await asAdmin('/api/admin/dismiss-race', { round: 1 });
    await app.services.scoring.settle(waiting, { automatic: true });
    assert.equal(await status(app, 'race-1'), 'dismissed');
    app.world.now += HOUR;
    assert.equal((await app.get('/api/predictions', { as: ann })).json.code, 'PICKS_HIDDEN', 'a dismissed race is over');
});

test('the official starting grid decides the wildcards, not Qualifying', async t => {
    const { app, ann, asAdmin } = await league(t);
    app.beforeLock(1);
    // Everyone finishes where they qualified, but the winner had started last after a penalty.
    await app.post('/predict', { ...PICKS, w_race_loser: names[1] }, { as: ann });
    app.finish(1);
    const race = app.world.weekends['race-1'].sessions.find(item => item.meta.session_name === 'Race');
    race.results.forEach(row => { row.grid = row.position === 1 ? 22 : row.position - 1; });
    await asAdmin('/api/finalize');
    const stored = JSON.parse((await app.db.get('SELECT race FROM race_results')).race);
    assert.deepEqual(stored.slice(0, 2).map(row => row.grid), [22, 1]);
    const entry = await app.db.get('SELECT score, picks FROM score_entries');
    const { buildOutcome, scorePicks } = require('../../src/rules');
    assert.equal(scorePicks(JSON.parse(entry.picks), buildOutcome({ race: stored })).wildcardPoints, 5);
});

test('an unusable calendar is never remembered as an answer', async t => {
    const { app } = await league(t);
    const good = app.world.calendar;
    app.world.calendar = [];
    assert.equal((await app.get('/api/next-race')).json.code, 'CALENDAR_UNAVAILABLE');
    app.world.calendar = good;
    app.world.now += 11_000; // the short rest after a failure
    assert.equal((await app.get('/api/next-race')).status, 200);
    app.world.calendar = [];
    app.world.now += 120_000;
    await app.get('/api/next-race');
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal((await app.get('/api/calendar')).json.length, 5, 'a bad answer does not replace the good one');
});

test('champion picks stay locked when the first race is postponed or cancelled', async t => {
    for (const change of ['postponed', 'cancelled']) {
        const { app, ann, bob } = await league(t);
        app.beforeLock(1);
        await app.post('/predict', PICKS, { as: ann });
        await app.post('/api/season-picks', { season_driver: 'Lando Norris', season_constructor: 'McLaren' }, { as: ann });
        app.world.now = Date.parse(app.world.calendar[0].sessions.qualifying);
        await app.get('/api/next-race');
        const [first, ...others] = app.world.calendar;
        const later = value => new Date(Date.parse(value) + 100 * 24 * HOUR).toISOString();
        if (change === 'postponed') others.push({ ...first, sessions: Object.fromEntries(Object.entries(first.sessions).map(([key, value]) => [key, later(value)])) });
        app.world.calendar = others.map((race, index) => ({ ...race, round: index + 1 }));
        app.world.now += 120_000;
        await app.get('/api/next-race');
        await new Promise(resolve => setTimeout(resolve, 20));
        assert.equal((await app.get('/api/next-race')).json.slug, 'race-2');
        assert.equal((await app.post('/api/season-picks', { season_driver: 'Lando Norris', season_constructor: 'McLaren' }, { as: bob })).json.code, 'SEASON_PICKS_LOCKED', change);
        assert.equal((await app.get('/api/season-leaderboard')).json[0].season_driver, 'Lando Norris', change);
    }
});

test('a car without a starting place does not block scoring', async t => {
    const { app, ann, asAdmin } = await league(t);
    app.beforeLock(1);
    await app.post('/predict', PICKS, { as: ann });
    app.finish(1);
    const race = app.world.weekends['race-1'].sessions.find(item => item.meta.session_name === 'Race');
    // The fifth car starts from the pit lane and everyone behind it moves up.
    race.results.forEach(row => { if (row.position !== 5) row.grid = row.position < 5 ? row.position : row.position - 1; });
    assert.equal((await asAdmin('/api/finalize')).json.success, true);
});
