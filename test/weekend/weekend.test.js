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
const path = require('path');
const { available, HOUR, order, facts, sleep, chineseWeekend, createWorld } = require('./harness');

const calendar = require('./fixtures/calendar-2026.json');
const entries = require('./fixtures/china-picks.json');

test('a season with a simulated Formula 1', { skip: !available && 'f1-live-api is not next to this repository', timeout: 240_000 }, async t => {
    const truth = chineseWeekend();
    const world = await createWorld(t, { season: 2026, calendar, slug: 'china', truth });
    const { dir, sim, messages, players, setTime, at, start, kill, app, api, until, signIn, stored, apiConnected, scoreMessages, run, finalise, boardMatches, liveScreen } = world;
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
        assert.deepEqual((await app('GET', '/api/season-leaderboard')).json.map(row => [row.name, row.total_score]), [['Dev Player A', 0], ['Dev Player B', 0]]);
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

    await t.test('Sprint Qualifying is shown live and stored exactly', async () => {
        sim.partialPages.set('china', ['sprint_qualifying', 'qualifying']);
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
                // The app may keep the data service's status for a second, and a board made from it for another.
                // Something that read it just before the session went live, like the health check, is still served until then.
                await sleep(2100);
                const boards = await Promise.all(Array.from({ length: 100 }, () => app('GET', '/api/live/board')));
                const bad = {};
                for (const { status, json } of boards) {
                    if (status === 200 && json?.live) continue;
                    const kind = `HTTP ${status}, ${json?.code || `live ${json?.live}, session ${json?.status?.session?.SessionStatus}`}`;
                    bad[kind] = (bad[kind] || 0) + 1;
                }
                assert.deepEqual(bad, {}, `Some of the 100 boards were not live. Data service: ${JSON.stringify(await api('/status')).slice(0, 300)}`);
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
        const races = await api('/calendar');
        assert.equal(races.length, 23, 'no race disappears because one page failed');
        assert.ok(races[1].sessions.sprint_qualifying && races[1].hasSprint, 'a page with half a weekend changes nothing');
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
