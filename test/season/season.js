'use strict';

/**
 * A whole season with pretend players, through the real app: picks are sent over HTTP, races are
 * scored by the real scoring. The same numbers come out every time.
 */
const { startApp, makeCalendar, GRID, HOUR } = require('../server/helpers');

/** Small random numbers that are the same on every computer. */
function dice(seed) {
    let state = seed;
    return () => { state = (state * 1664525 + 1013904223) % 4294967296; return state / 4294967296; };
}
const bell = roll => roll() + roll() + roll() - 1.5; // around zero

/** `care`: how closely somebody follows Formula 1. `skips`: rounds without picks. `joins`: the first round of a late player. */
const PEOPLE = [
    { name: 'Meera', care: 3.3, color: '#6741d9', number: 7 }, { name: 'Harsh', care: 3.2, color: '#c8102e', number: 27 },
    { name: 'Kabir', care: 3.6, color: '#0b7285', number: 44 }, { name: 'Aarav', care: 3.9, skips: [6, 13], color: '#f2b705', number: 99 },
    { name: 'Riya', care: 4.2, color: '#237a35', number: 5 }, { name: 'Dev', care: 4.6, skips: [3, 4, 11, 17] },
    { name: 'Zoya', care: 3.4, joins: 9, color: '#a61e4d', number: 63 }, { name: 'Ishaan', care: 5.4 }
];
const COUNTRIES = [['Bahrain', 'bh'], ['Saudi Arabian', 'sa'], ['Australian', 'au'], ['Japanese', 'jp'], ['Chinese', 'cn'], ['Miami', 'us'], ['Canadian', 'ca'], ['Monaco', 'mc'], ['Spanish', 'es'], ['Austrian', 'at'], ['British', 'gb'], ['Belgian', 'be'],
    ['Hungarian', 'hu'], ['Dutch', 'nl'], ['Italian', 'it'], ['Azerbaijan', 'az'], ['Singapore', 'sg'], ['United States', 'us'], ['Mexico City', 'mx'], ['São Paulo', 'br'], ['Las Vegas', 'us'], ['Qatar', 'qa'], ['Turkish', 'tr'], ['Abu Dhabi', 'ae']];
const SPRINTS = new Set([1, 5, 6, 11, 20, 22]);

const calendarOf = season => makeCalendar(season, COUNTRIES.length).map((race, i) => {
    const [name, country] = COUNTRIES[i];
    const at = hours => new Date(Date.parse(race.sessions.race) + hours * HOUR).toISOString();
    const hasSprint = SPRINTS.has(i + 1);
    return { ...race, slug: name.toLowerCase().replace(/[^a-z]+/g, '-'), name: `${name} Grand Prix`, country: name, country_code: country, hasSprint,
        sessions: { fp1: at(-48), ...(hasSprint ? { sprint_qualifying: at(-47), sprint: at(-28) } : { fp2: at(-45), fp3: at(-27) }), qualifying: at(-24), race: at(0) } };
});

function picksFrom(order, hasSprint, roll, usual) {
    const place = name => order.indexOf(name) + 1;
    const teams = [...new Set(GRID.map(driver => driver.team))].map(team => ({ team, sum: GRID.filter(driver => driver.team === team).reduce((sum, driver) => sum + place(driver.name), 0) })).sort((a, b) => a.sum - b.sum).map(item => item.team);
    const anyone = () => usual[8 + Math.floor(roll() * 12)];
    return { p1: order[0], p2: order[1], p3: order[2], p10: order[9], p11: order[10], p21: order[20], p22: order[21], c1: teams[0], c2: teams[1], c5: teams[4], c6: teams[5], c11: teams[10],
        w_race_loser: anyone(), ...(hasSprint && { w_sprint_gainer: anyone(), w_sprint_loser: anyone() }) };
}

/** Plays `rounds` races and stops before the next lock. `afterRound(round)` runs after each scored race. */
async function playSeason({ season = 2027, seed = 2027, rounds = COUNTRIES.length, people = PEOPLE, t = null, afterRound = async () => {} } = {}) {
    const calendar = calendarOf(season);
    const app = await startApp({ season, now: Date.parse(calendar[0].sessions.fp1) - 48 * HOUR, calendar });
    t?.after(app.stop); // also when a race fails half way
    const strength = GRID.map((driver, i) => ({ name: driver.name, at: i }));
    const usual = strength.map(driver => driver.name);
    const roll = dice(seed);
    const shuffled = spread => strength.map(driver => ({ name: driver.name, at: driver.at + bell(roll) * spread })).sort((a, b) => a.at - b.at).map(driver => driver.name);
    const players = [];
    const admin = await app.addPlayer('Race control', { admin: true });
    const must = answer => { if (answer.status !== 200) throw new Error(`${answer.status} ${answer.text}`); return answer; };

    async function arrive(round) {
        app.beforeLock(round);
        for (const person of people.filter(item => (item.joins || 1) === round)) {
            const player = { ...person, ...await app.addPlayer(person.name) };
            players.push(player);
            must(await app.call('POST', '/api/play', { as: player, body: {} }));
            if (person.number) must(await app.post('/api/profile', { name: person.name, color: person.color, number: person.number }, { as: player }));
        }
    }
    for (let round = 1; round <= rounds; round += 1) {
        const race = calendar[round - 1];
        await arrive(round);
        for (const player of players.filter(item => !item.skips?.includes(round))) {
            must(await app.post('/predict', picksFrom(shuffled(player.care * 2), race.hasSprint, roll, usual), { as: player }));
        }
        const order = shuffled(6);
        const out = [18, 19, 20, 21].filter(() => roll() < 0.35).map(i => order[i]);
        app.finish(round, { order, out, qualifying: shuffled(5), ...(race.hasSprint && { sprint: shuffled(5), sprintQualifying: shuffled(5) }) });
        const [outcome] = await app.services.scoring.settle(await app.services.scoring.pendingRaces(), { automatic: true });
        if (outcome?.status !== 'completed') throw new Error(`Round ${round}: ${outcome?.message}`);
        await afterRound(round, { app, players });
    }
    if (rounds < calendar.length) await arrive(rounds + 1);
    return { app, players, admin, calendar, picksFor: (player, race) => picksFrom(shuffled(player.care * 2), race.hasSprint, roll, usual) };
}

module.exports = { playSeason, PEOPLE };
