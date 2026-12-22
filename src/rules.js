'use strict';

/**
 * The league's rules: the only place that knows how picks are checked and scored.
 * Pure functions, no database and no network. The Rules page reads RULES too.
 */

const RULES = Object.freeze({
    exact: 2,
    missPerPosition: -1,
    wildcard: 5,
    driverChampion: 50,
    constructorChampion: 25,
    missedRoundPenalty: -5,
    newJoinerPenalty: -5,
    lockMinutes: 1,
    uniqueWildcards: false
});

const DRIVER_PICKS = [
    { field: 'p1', rank: 1 }, { field: 'p2', rank: 2 }, { field: 'p3', rank: 3 },
    { field: 'p10', rank: 10 }, { field: 'p11', rank: 11 },
    { field: 'p21', rank: 21 }, { field: 'p22', rank: 22 }
];
const TEAM_PICKS = [
    { field: 'c1', rank: 1 }, { field: 'c2', rank: 2 }, { field: 'c5', rank: 5 },
    { field: 'c6', rank: 6 }, { field: 'c11', rank: 11 }
];
const WILDCARD_PICKS = [
    { field: 'w_race_loser', key: 'raceLosers', label: 'Race loser', sprint: false },
    { field: 'w_sprint_gainer', key: 'sprintGainers', label: 'Sprint gainer', sprint: true },
    { field: 'w_sprint_loser', key: 'sprintLosers', label: 'Sprint loser', sprint: true }
];
const PICK_FIELDS = [...DRIVER_PICKS, ...TEAM_PICKS, ...WILDCARD_PICKS].map(pick => pick.field);

function normalizeName(value) {
    return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

const TEAM_ALIASES = [
    [/mclaren/, 'mclaren'], [/red ?bull/, 'red bull'], [/ferrari/, 'ferrari'], [/mercedes/, 'mercedes'],
    [/aston/, 'aston martin'], [/alpine/, 'alpine'], [/haas/, 'haas'], [/racing bulls|\brb\b/, 'racing bulls'],
    [/williams/, 'williams'], [/sauber|audi/, 'audi'], [/cadillac/, 'cadillac']
];

function normalizeTeam(value) {
    const name = normalizeName(value);
    return (TEAM_ALIASES.find(([pattern]) => pattern.test(name)) || [null, name])[1];
}

/** Keep only known fields, as trimmed strings or null. */
function cleanPicks(raw) {
    const source = raw && typeof raw === 'object' ? raw : {};
    return Object.fromEntries(PICK_FIELDS.map(field => {
        const value = typeof source[field] === 'string' ? source[field].trim().slice(0, 80) : '';
        return [field, value || null];
    }));
}

/** Returns a message describing the first problem, or null when the picks are valid. */
function validatePicks(picks, { teams, hasSprint }) {
    const drivers = new Set(teams.flatMap(team => team.drivers.map(driver => normalizeName(driver.name))));
    const teamNames = new Set(teams.map(team => normalizeTeam(team.name)));
    const required = [...DRIVER_PICKS, ...TEAM_PICKS, ...WILDCARD_PICKS.filter(pick => !pick.sprint || hasSprint)];
    const missing = required.find(pick => !picks[pick.field]);
    if (missing) return `${missing.field} is required`;

    for (const { field } of [...DRIVER_PICKS, ...WILDCARD_PICKS]) {
        if (picks[field] && !drivers.has(normalizeName(picks[field]))) return `Unknown driver: ${picks[field]}`;
    }
    for (const { field } of TEAM_PICKS) {
        if (!teamNames.has(normalizeTeam(picks[field]))) return `Unknown constructor: ${picks[field]}`;
    }
    const unique = (fields, normalize) => new Set(fields.map(({ field }) => normalize(picks[field]))).size === fields.length;
    if (!unique(DRIVER_PICKS, normalizeName)) return 'Each finishing position needs a different driver';
    if (!unique(TEAM_PICKS, normalizeTeam)) return 'Each constructor position needs a different team';
    return null;
}

/**
 * Check a classification before it may be scored.
 * row: { driver, team, position, grid, out } where grid 0 means a pit lane start.
 */
function validateClassification(rows, label, { fieldSize, teamCount }) {
    if (!Array.isArray(rows) || rows.length !== fieldSize) return `${label}: expected ${fieldSize} drivers, received ${rows?.length || 0}`;
    const names = rows.map(row => normalizeName(row.driver));
    if (names.some(name => !name) || new Set(names).size !== fieldSize) return `${label}: missing or duplicate driver`;
    const positions = rows.map(row => row.position);
    if (positions.some(position => !Number.isInteger(position) || position < 1 || position > fieldSize) || new Set(positions).size !== fieldSize) {
        return `${label}: missing or duplicate position`;
    }
    const badGrid = rows.filter(row => !Number.isInteger(row.grid) || row.grid < 0).length;
    if (badGrid) return `${label}: starting grid is incomplete (${fieldSize - badGrid}/${fieldSize})`;
    const grids = rows.map(row => row.grid).filter(grid => grid > 0);
    if (new Set(grids).size !== grids.length) return `${label}: duplicate starting position`;
    const perTeam = {};
    rows.forEach(row => { const team = normalizeTeam(row.team); perTeam[team] = (perTeam[team] || 0) + 1; });
    if (perTeam[''] || Object.keys(perTeam).length !== teamCount || Object.values(perTeam).some(count => count !== 2)) {
        return `${label}: expected two drivers for each of ${teamCount} teams`;
    }
    return null;
}

/** Everyone who did not finish shares the last position. */
function finishingPosition(row, fieldSize) {
    return row.out ? fieldSize : row.position;
}

function extremes(rows, fieldSize, change) {
    let best = -Infinity;
    let names = [];
    rows.filter(row => row.grid > 0).forEach(row => {
        const value = change(row.grid, finishingPosition(row, fieldSize));
        if (value > best) { best = value; names = []; }
        if (value === best) names.push(normalizeName(row.driver));
    });
    return names;
}

/** Turn a race (and sprint, if any) classification into the facts picks are scored against. */
function buildOutcome({ race, sprint }) {
    const fieldSize = race.length;
    const positions = new Map(race.map(row => [normalizeName(row.driver), finishingPosition(row, fieldSize)]));
    const sums = new Map();
    race.forEach(row => {
        const team = normalizeTeam(row.team);
        sums.set(team, (sums.get(team) || 0) + finishingPosition(row, fieldSize));
    });
    // Teams with equal sums share every rank they span.
    const teamRanks = new Map([...sums].map(([team, sum]) => {
        const better = [...sums.values()].filter(other => other < sum).length;
        const tied = [...sums.values()].filter(other => other === sum).length;
        return [team, { min: better + 1, max: better + tied }];
    }));
    const drop = (grid, finish) => finish - grid;
    const gain = (grid, finish) => grid - finish;
    return {
        fieldSize,
        positions,
        teamRanks,
        raceLosers: extremes(race, fieldSize, drop),
        sprintGainers: sprint ? extremes(sprint, sprint.length, gain) : [],
        sprintLosers: sprint ? extremes(sprint, sprint.length, drop) : [],
        hasSprint: Boolean(sprint),
        names: new Map([...race, ...(sprint || [])].map(row => [normalizeName(row.driver), row.driver])),
        out: new Set(race.filter(row => row.out).map(row => normalizeName(row.driver)))
    };
}

function pointsForDistance(distance) {
    return distance === 0 ? RULES.exact : distance * RULES.missPerPosition;
}

function scorePicks(picks, outcome) {
    const drivers = DRIVER_PICKS.filter(({ field }) => picks[field]).map(({ field, rank }) => {
        const actual = outcome.positions.get(normalizeName(picks[field])) ?? outcome.fieldSize;
        return { field, pick: picks[field], actual: String(actual), points: pointsForDistance(Math.abs(rank - actual)) };
    });
    const teams = TEAM_PICKS.filter(({ field }) => picks[field]).map(({ field, rank }) => {
        const range = outcome.teamRanks.get(normalizeTeam(picks[field]));
        if (!range) throw new Error(`Team ${picks[field]} is not in the classification`);
        const distance = rank < range.min ? range.min - rank : Math.max(0, rank - range.max);
        return { field, pick: picks[field], actual: range.min === range.max ? `${range.min}` : `${range.min}-${range.max}`, points: pointsForDistance(distance) };
    });
    const wildcards = WILDCARD_PICKS.filter(({ field, sprint }) => picks[field] && (!sprint || outcome.hasSprint)).map(({ field, key }) => {
        const hit = outcome[key].includes(normalizeName(picks[field]));
        return { field, pick: picks[field], actual: hit ? 'hit' : 'miss', points: hit ? RULES.wildcard : 0 };
    });
    const sum = list => list.reduce((total, item) => total + item.points, 0);
    return {
        drivers, teams, wildcards,
        driverPoints: sum(drivers), teamPoints: sum(teams), wildcardPoints: sum(wildcards),
        total: sum(drivers) + sum(teams) + sum(wildcards)
    };
}

/**
 * The same score, pick by pick, for people: what was picked, what happened, and the points.
 * `exact` counts exact places and correct wildcards. It decides a tie.
 */
function explainScore(picks, outcome) {
    const { drivers, teams, wildcards } = scorePicks(picks, outcome);
    const lines = [
        ...drivers.map(item => ({ field: item.field, pick: item.pick, result: `P${item.actual}`, ...(outcome.out.has(normalizeName(item.pick)) && { out: true }), points: item.points })),
        ...teams.map(item => ({ field: item.field, pick: item.pick, result: item.actual, points: item.points })),
        ...wildcards.map(item => ({
            field: item.field, pick: item.pick, points: item.points,
            result: outcome[WILDCARD_PICKS.find(({ field }) => field === item.field).key].map(name => outcome.names.get(name)).join(', ')
        }))
    ];
    return { exact: [...drivers, ...teams].filter(item => item.points === RULES.exact).length + wildcards.filter(item => item.points > 0).length, lines };
}

/** Places for rows that are already in order. Equal points and equal exact calls share a place. */
function withPlaces(rows) {
    let place = 0;
    return rows.map((row, index) => {
        const before = rows[index - 1];
        if (!before || before.total_score !== row.total_score || before.exact !== row.exact) place = index + 1;
        return { ...row, place };
    });
}

function missedRoundScore(scores) {
    return Math.min(...scores) + RULES.missedRoundPenalty;
}

function newJoinerScore(establishedTotals) {
    return Math.min(...establishedTotals) + RULES.newJoinerPenalty;
}

module.exports = {
    RULES, PICK_FIELDS, WILDCARD_PICKS, normalizeName, normalizeTeam, cleanPicks, validatePicks,
    validateClassification, buildOutcome, scorePicks, explainScore, withPlaces, missedRoundScore, newJoinerScore
};
