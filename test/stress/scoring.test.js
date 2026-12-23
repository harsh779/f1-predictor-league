'use strict';

/** A second calculator, written from the rules for players and not from the code, against thousands of random races. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { scorePicks, explainScore, buildOutcome, validatePicks, validateClassification } = require('../../src/rules');
const { GRID, seasonData } = require('../server/helpers');

const dice = seed => () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
const mix = (list, roll) => { const a = [...list]; for (let i = a.length - 1; i > 0; i -= 1) { const j = Math.floor(roll() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const TEAMS = seasonData.teams.map(team => team.name);

function classification(roll) {
    const finish = mix(GRID, roll); const grid = mix(GRID.map((_, i) => i + 1), roll);
    const stopped = roll() < 0.1 ? 22 : Math.floor(roll() * roll() * 14);
    return finish.map((driver, i) => ({ driver: driver.name, team: driver.team, position: i + 1, grid: roll() < 0.06 ? 0 : grid[i], out: i >= 22 - stopped }));
}

/** Points by hand: exact 2, one off for every place, 5 for a wildcard. A driver who did not finish counts as last. */
function byHand(picks, race, sprint) {
    const last = 22; const place = {}; for (const row of race) place[row.driver] = row.out ? last : row.position;
    let points = 0; let exact = 0;
    const add = distance => { if (distance === 0) { points += 2; exact += 1; } else points -= distance; };
    for (const [field, wanted] of [['p1', 1], ['p2', 2], ['p3', 3], ['p10', 10], ['p11', 11], ['p21', 21], ['p22', 22]]) add(Math.abs(place[picks[field]] - wanted));
    const sums = TEAMS.map(team => [team, race.filter(row => row.team === team).reduce((sum, row) => sum + place[row.driver], 0)]);
    for (const [field, wanted] of [['c1', 1], ['c2', 2], ['c5', 5], ['c6', 6], ['c11', 11]]) {
        const mine = sums.find(([team]) => team === picks[field])[1];
        const first = sums.filter(([, sum]) => sum < mine).length + 1; const lastOf = sums.filter(([, sum]) => sum <= mine).length;
        const spans = []; for (let p = first; p <= lastOf; p += 1) spans.push(Math.abs(p - wanted));
        add(Math.min(...spans));
    }
    const most = (rows, sign) => { const moved = rows.filter(row => row.grid > 0).map(row => [row.driver, sign * ((row.out ? last : row.position) - row.grid)]); const top = Math.max(...moved.map(([, by]) => by)); return moved.filter(([, by]) => by === top).map(([name]) => name); };
    const wild = (field, names) => { if (picks[field] && names.includes(picks[field])) { points += 5; exact += 1; } };
    wild('w_race_loser', most(race, 1));
    if (sprint) { wild('w_sprint_gainer', most(sprint, -1)); wild('w_sprint_loser', most(sprint, 1)); }
    return { points, exact };
}

test('4000 random races give the same points in a second calculator', () => {
    const roll = dice(42); const seen = { ties: 0, pitLane: 0, allOut: 0, sprints: 0 };
    for (let n = 0; n < 4000; n += 1) {
        const race = classification(roll); const sprint = roll() < 0.4 ? classification(roll) : null;
        assert.equal(validateClassification(race, 'Race', { fieldSize: 22, teamCount: 11 }), null);
        // Half of the picks are close to the truth, so that exact calls and near misses are common.
        const drivers = roll() < 0.5 ? race.map(row => row.driver) : mix(GRID.map(driver => driver.name), roll); const teams = mix(TEAMS, roll);
        const anyone = () => GRID[Math.floor(roll() * 22)].name;
        const picks = { p1: drivers[0], p2: drivers[1], p3: drivers[2], p10: drivers[9], p11: drivers[10], p21: drivers[20], p22: drivers[21], c1: teams[0], c2: teams[1], c5: teams[4], c6: teams[5], c11: teams[10], w_race_loser: anyone(), ...(sprint && { w_sprint_gainer: anyone(), w_sprint_loser: anyone() }) };
        assert.equal(validatePicks(picks, { teams: seasonData.teams, hasSprint: Boolean(sprint) }), null);
        const outcome = buildOutcome({ race, sprint }); const expected = byHand(picks, race, sprint);
        const { total } = scorePicks(picks, outcome); const why = explainScore(picks, outcome);
        assert.deepEqual({ points: total, exact: why.exact }, expected, JSON.stringify({ picks, race, sprint }));
        assert.equal(why.lines.reduce((sum, line) => sum + line.points, 0), total, 'the explanation adds up');
        assert.equal(why.lines.length, sprint ? 15 : 13);
        seen.sprints += sprint ? 1 : 0; seen.pitLane += race.some(row => !row.grid) ? 1 : 0; seen.allOut += race.every(row => row.out) ? 1 : 0; seen.ties += [...outcome.teamRanks.values()].some(range => range.min !== range.max) ? 1 : 0;
    }
    for (const [what, times] of Object.entries(seen)) assert.ok(times > 50, `${what} happened ${times} times`);
});
