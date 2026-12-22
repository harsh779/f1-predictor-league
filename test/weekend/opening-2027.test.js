'use strict';

/**
 * The first weekend of 2027 on the database that holds 2026, with the real 2027
 * calendar and grid. The live feed still shows Abu Dhabi 2026, as it does until
 * the first session of a new season.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { available, HOUR, order, facts, sleep, chineseWeekend, createWorld } = require('./harness');
const { openDatabase } = require('../../src/db');
const { restoreBackup } = require('../../scripts/restore-backup');
const { teams } = require('../../src/data/seasons/2027.json');

const calendar = require('./fixtures/calendar-2027.json');
const quiet = { log() {} };

/** The 2026 sessions with the 2027 numbers and names. F1 writes one name in full. */
function in2027(result) {
    const numbers = { 1: '4', 31: '50' };
    const move = num => numbers[num] || num;
    const drivers = Object.fromEntries(Object.entries(result.drivers).map(([num, info]) => [move(num), { ...info }]));
    Object.assign(drivers['50'], { name: 'Rafael Camara', acronym: 'CAM' });
    drivers['12'].name = 'Andrea Kimi Antonelli';
    return { ...result, drivers, results: result.results.map(row => ({ ...row, driver_number: move(row.driver_number) })) };
}

test('the 2027 season opens', { skip: !available && 'f1-live-api is not next to this repository', timeout: 180_000 }, async t => {
    const truth = Object.fromEntries(Object.entries(chineseWeekend()).map(([key, result]) => [key, in2027(result)]));
    const world = await createWorld(t, { season: 2027, calendar, slug: 'bahrain', truth });
    const { databases, sim, players, setTime, at, start, app, api, until, signIn, scoreMessages, run, finalise, boardMatches } = world;

    const db = openDatabase({ url: databases.app });
    const person = (id, name, total) => ({ id, name, auth_id: `dev_${name.slice(4).toLowerCase()}`, total_score: total, has_participated: 1, is_admin: 0, is_vip: 0 });
    await restoreBackup(db, { schema_version: 2, drivers: [person(1, 'Dev Ann', -530), person(2, 'Dev Bob', -553)], history: [
        { round: 'R1', race_name: 'Australian Grand Prix', user_name: 'Dev Ann', prediction: '{"backfill":true}', score: -530, scored_at: '2026-03-08T10:00:00Z' },
        { round: 'R1', race_name: 'Australian Grand Prix', user_name: 'Dev Bob', prediction: '{"backfill":true}', score: -553, scored_at: '2026-03-08T10:00:00Z' }
    ] }, quiet);
    db.close();

    const picks = Object.fromEntries(['p1', 'p2', 'p3', 'p10', 'p11', 'p21', 'p22'].map((field, i) => [field, teams[i].drivers[0].name]));
    Object.assign(picks, { p1: 'Kimi Antonelli', c1: 'Mercedes', c2: 'Ferrari', c5: 'Haas', c6: 'Racing Bulls', c11: 'Cadillac', w_race_loser: 'Oscar Piastri', w_sprint_gainer: 'Lando Norris', w_sprint_loser: 'Lando Norris' });
    if (new Set(Object.values(picks).slice(0, 7)).size !== 7) picks.p21 = 'Gabriel Bortoleto';
    const submit = (name, body = picks) => app('POST', '/predict', { cookie: players[name], body });

    await t.test('the last race of 2026 in the live feed does not disturb the new calendar', async () => {
        const old = { slug: 'x', name: 'Abu Dhabi Grand Prix', sessions: { race: '2026-12-06T13:00:00.000Z' } };
        sim.startSession(old, 'race', truth.race);
        sim.finish();
        sim.status('Finalised');
        setTime('2027-01-15T10:00:00Z');
        start('api');
        await until('the 2027 calendar', async () => (await api('/calendar'))?.length === 24);
        await sleep(600);
        const races = await api('/calendar');
        assert.equal(races.at(-1).sessions.race, '2027-12-12T13:00:00.000Z');
        assert.ok(races.every(race => race.track && race.country_code), 'every circuit is known');
        start('app');
        const next = await until('the app', async () => { const { json } = await app('GET', '/api/next-race'); return json?.slug === 'bahrain' && json; });
        assert.deepEqual([next.season, next.totalRounds, next.hasSprint, next.status], [2027, 24, true, 'open']);
        assert.equal((await app('GET', '/api/config')).json.seasonStatus, 'upcoming');
        assert.deepEqual((await app('GET', '/api/season-leaderboard')).json, []);
        assert.deepEqual((await app('GET', '/api/season-leaderboard?season=2026')).json.map(row => row.total_score), [-530, -553]);
    });

    await t.test('returning and new players pick, with the new driver', async () => {
        for (const name of ['ann', 'bob', 'cara']) players[name] = await signIn(name);
        assert.equal((await app('GET', '/api/me', { cookie: players.ann })).json.id, 1, 'the same account as in 2026');
        assert.equal((await submit('ann', { ...picks, p2: 'Esteban Ocon' })).json.code, 'INVALID_PICKS');
        for (const name of ['ann', 'cara']) assert.equal((await submit(name)).status, 200);
        assert.equal((await app('GET', '/api/next-race')).json.lockTime, new Date(Date.parse(calendar[0].sessions.sprint_qualifying) - 60_000).toISOString());
    });

    await t.test('the opening weekend is live and scores itself', async () => {
        await run('sprint_qualifying', 'Sprint Qualifying', { during: boardMatches });
        await finalise('sprint_qualifying', 'Sprint Qualifying');
        await run('sprint', 'Sprint', { grid: order(truth.sprint_qualifying) });
        await finalise('sprint', 'Sprint');
        await run('qualifying', 'Qualifying', { lateInfo: true });
        await finalise('qualifying', 'Qualifying');
        assert.deepEqual(facts(await world.stored('Sprint')), facts(truth.sprint), 'the next session does not touch the Sprint result');
        // Piastri starts last after an engine change and retires. From Qualifying he would have lost the most places.
        const qualified = order(truth.qualifying);
        const start_ = [...qualified.filter(num => num !== '81'), '81'];
        const gridPos = Object.fromEntries(start_.map((num, i) => [num, i + 1]));
        await run('race', 'Race', { grid: qualified, gridPos, lateInfo: true, during: boardMatches });
        await finalise('race', 'Race');
        await until('automatic scoring', () => scoreMessages().length === 1, 40_000);
        const table = (await app('GET', '/api/season-leaderboard')).json;
        assert.deepEqual(table.map(row => row.name).sort(), ['Dev ann', 'Dev cara'], 'someone who only played in 2026 is not penalized');
        const [entry, ...others] = (await app('GET', `/api/players/${table[0].player_id}/scores`)).json;
        assert.deepEqual([entry.kind, others.length], ['prediction', 0], 'no late joiner penalty in the first race');

        // Worked out here from the finishing order, not with the app's code.
        const finish = new Map(truth.race.results.map(row => [truth.race.drivers[row.driver_number].name.replace('Andrea ', ''), row.retired || row.stopped ? 22 : row.position]));
        const points = (name, wanted) => { const miss = Math.abs(wanted - finish.get(name)); return miss ? -miss : 2; };
        const drivers = { p1: 1, p2: 2, p3: 3, p10: 10, p11: 11, p21: 21, p22: 22 };
        const expected = Object.entries(drivers).reduce((sum, [field, wanted]) => sum + points(picks[field], wanted), 0);
        const sums = {};
        truth.race.results.forEach(row => { const { team, name } = truth.race.drivers[row.driver_number]; sums[team] = (sums[team] || 0) + finish.get(name.replace('Andrea ', '')); });
        const team = (name, wanted) => { const own = Object.entries(sums).find(([key]) => key.startsWith(name))[1]; const first = Object.values(sums).filter(sum => sum < own).length + 1; const last = first + Object.values(sums).filter(sum => sum === own).length - 1; return wanted >= first && wanted <= last ? 2 : -Math.min(Math.abs(wanted - first), Math.abs(wanted - last)); };
        const constructors = { c1: 1, c2: 2, c5: 5, c6: 6, c11: 11 };
        const total = expected + Object.entries(constructors).reduce((sum, [field, wanted]) => sum + team(picks[field], wanted), 0);
        const furthest = (rows, startOf, direction) => {
            const moves = rows.map(row => [row.driver_number, direction * ((row.retired || row.stopped ? 22 : row.position) - startOf(row.driver_number))]);
            const most = Math.max(...moves.map(([, move]) => move));
            return moves.filter(([, move]) => move === most).map(([num]) => num);
        };
        const sprintStart = num => order(truth.sprint_qualifying).indexOf(num) + 1;
        const wildcards = 5 * [furthest(truth.race.results, num => gridPos[num], 1).includes('81'),
            furthest(truth.sprint.results, sprintStart, -1).includes('4'), furthest(truth.sprint.results, sprintStart, 1).includes('4')].filter(Boolean).length;
        assert.equal(entry.score, total + wildcards);
        assert.notDeepEqual(furthest(truth.race.results, num => gridPos[num], 1), furthest(truth.race.results, num => qualified.indexOf(num) + 1, 1), 'the penalty matters in this test');

        // The stewards change the winner after the scores went out.
        const [first, second] = order(truth.race);
        sim.correct(first, second);
        await until('the correction', async () => order(await world.stored('Race'))[0] === second);
        const admin = await signIn('admin');
        const again = await app('POST', '/api/rescore', { cookie: admin, body: { round: 1 } });
        assert.equal(again.json.changes.length, 2, JSON.stringify(again.json));
        assert.equal((await app('POST', '/api/rescore', { cookie: admin, body: { round: 1 } })).json.changes.length, 0);
        at('race', 5 * HOUR);
        await until('the next race', async () => (await app('GET', '/api/next-race')).json.slug === 'saudi-arabia');
    });
});
