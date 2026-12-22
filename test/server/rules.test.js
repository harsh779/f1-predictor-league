'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const rules = require('../../src/rules');
const { GRID, PICKS, seasonData } = require('./helpers');

const rows = (order = GRID.map(driver => driver.name), { out = [], grid = order } = {}) => order.map((name, index) => ({
    driver: name, team: GRID.find(driver => driver.name === name).team, position: index + 1, grid: grid.indexOf(name) + 1, out: out.includes(name)
}));
const swap = (list, a, b) => { const copy = [...list]; [copy[a], copy[b]] = [copy[b], copy[a]]; return copy; };
const names = GRID.map(driver => driver.name);

test('exact picks earn the bonus and misses cost one point per position', () => {
    const outcome = rules.buildOutcome({ race: rows() });
    const score = rules.scorePicks({ p1: names[0], p2: names[4], p10: names[9] }, outcome);
    assert.deepEqual(score.drivers.map(item => item.points), [2, -3, 2]);
});

test('a driver who did not finish, or did not take part, counts as last', () => {
    const outcome = rules.buildOutcome({ race: rows(names, { out: [names[0]] }) });
    assert.equal(rules.scorePicks({ p22: names[0] }, outcome).total, 2);
    assert.equal(rules.scorePicks({ p1: 'Reserve Driver' }, outcome).total, -21);
});

test('tied teams share every rank they span', () => {
    // Teams finish 1+4 and 2+3: both have a sum of 5 and span ranks 1 to 2.
    const order = [names[0], names[2], names[3], names[1], ...names.slice(4)];
    const outcome = rules.buildOutcome({ race: rows(order) });
    const team = index => GRID.find(driver => driver.name === names[index]).team;
    assert.deepEqual(outcome.teamRanks.get(rules.normalizeTeam(team(0))), { min: 1, max: 2 });
    const score = rules.scorePicks({ c1: team(2), c2: team(0) }, outcome);
    assert.deepEqual(score.teams.map(item => item.points), [2, 2]);
});

test('wildcards reward every tied driver and ignore pit lane starters', () => {
    const race = rows(swap(swap(names, 0, 10), 1, 11), { grid: names });
    const outcome = rules.buildOutcome({ race, sprint: rows(swap(names, 0, 5), { grid: names }) });
    assert.deepEqual(new Set(outcome.raceLosers), new Set([names[0], names[1]].map(rules.normalizeName)));
    assert.equal(rules.scorePicks({ w_race_loser: names[1], w_sprint_gainer: names[5], w_sprint_loser: names[0] }, outcome).wildcardPoints, 15);
    race.find(row => row.driver === names[0]).grid = 0;
    assert.deepEqual(rules.buildOutcome({ race }).raceLosers, [rules.normalizeName(names[1])]);
});

test('sprint wildcards score nothing on a normal weekend', () => {
    const score = rules.scorePicks({ w_sprint_gainer: names[0] }, rules.buildOutcome({ race: rows() }));
    assert.equal(score.wildcardPoints, 0);
});

test('issue 29: the same driver may be used in two wildcards, but not in two positions', () => {
    const context = { teams: seasonData.teams, hasSprint: true };
    const valid = { ...PICKS, w_sprint_gainer: 'Lando Norris', w_sprint_loser: 'Lando Norris' };
    assert.equal(rules.validatePicks(rules.cleanPicks(valid), context), null);
    assert.match(rules.validatePicks(rules.cleanPicks({ ...valid, p2: valid.p1 }), context), /different driver/);
    assert.match(rules.validatePicks(rules.cleanPicks(PICKS), context), /w_sprint_gainer is required/);
    assert.match(rules.validatePicks(rules.cleanPicks({ ...valid, p1: '<script>' }), context), /Unknown driver/);
});

test('an incomplete or inconsistent classification is refused', () => {
    const size = { fieldSize: 22, teamCount: 11 };
    assert.equal(rules.validateClassification(rows(), 'Race', size), null);
    assert.match(rules.validateClassification([], 'Race', size), /expected 22/);
    assert.match(rules.validateClassification(rows().map(row => ({ ...row, grid: null })), 'Race', size), /grid is incomplete/);
    assert.match(rules.validateClassification(rows().map(row => ({ ...row, position: 1 })), 'Race', size), /duplicate position/);
});

test('the car number identifies a driver, whatever spelling F1 uses', () => {
    const { classification } = require('../../src/results');
    const session = name => ({ drivers: { 12: { name, team: 'Mercedes' }, 34: { name: 'Reserve Driver', team: 'Alpine' } }, results: [{ driver_number: '12', position: 1 }, { driver_number: '34', position: 2 }] });
    const rowsNow = classification(session('Andrea Kimi Antonelli'), session('Kimi Antonelli'), new Map([['12', 'Kimi Antonelli']]));
    assert.deepEqual(rowsNow.map(row => [row.driver, row.grid]), [['Kimi Antonelli', 1], ['Reserve Driver', 2]]);
});

test('every season file is usable', () => {
    const { loadSeasonFile } = require('../../src/config');
    for (const season of [2026, 2027]) assert.equal(loadSeasonFile(season).teams.length, 11);
    const names2027 = loadSeasonFile(2027).teams.flatMap(team => team.drivers.map(driver => `${driver.num} ${driver.name}`));
    assert.ok(names2027.includes('4 Lando Norris') && names2027.includes('50 Rafael Camara'));
});
