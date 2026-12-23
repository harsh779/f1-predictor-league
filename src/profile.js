'use strict';

/**
 * What the stored scores of a season say about one player. Pure functions, no database.
 * Everything comes from the explanations that were stored when a race was scored, so a corrected
 * result corrects the profile too.
 */

/** Badge colours. White or black text can be read on each of them (public/js/badge.js chooses). */
const COLORS = ['#c8102e', '#e8590c', '#f2b705', '#237a35', '#0b7285', '#1864ab', '#364fc7', '#6741d9', '#a61e4d', '#5c4033', '#495057', '#12131a'];

const GROUPS = [
    { id: 'podium', title: 'Podium', fields: ['p1', 'p2', 'p3'] },
    { id: 'cutoff', title: 'Points cut-off', fields: ['p10', 'p11'] },
    { id: 'back', title: 'Back of the field', fields: ['p21', 'p22'] },
    { id: 'teams', title: 'Constructors', fields: ['c1', 'c2', 'c5', 'c6', 'c11'] },
    { id: 'wildcards', title: 'Wildcards', fields: ['w_race_loser', 'w_sprint_gainer', 'w_sprint_loser'] }
];
const RACES = new Set(['prediction', 'imported', 'no_submission']);
/** Exact places earn points, and so do correct wildcards. Nothing else does. */
const isHit = line => line.points > 0;

/** The table after every round: player → place. Equal points and exact calls share a place, as in the standings. */
function tablesOf({ rounds, players }) {
    const totals = new Map();
    return rounds.map((_, i) => {
        for (const [id, player] of Object.entries(players)) {
            if (player.scores[i] === null) continue;
            // Corrections from before the first race of this player count from that race on.
            const row = totals.get(id) || { id: Number(id), total: player.adjusted.slice(0, i).reduce((sum, value) => sum + value, 0), exact: 0 };
            row.total += player.scores[i]; row.exact += player.exact[i];
            totals.set(id, row);
        }
        for (const row of totals.values()) row.total += players[row.id].adjusted[i] + (i === rounds.length - 1 ? players[row.id].extra : 0);
        const rows = [...totals.values()];
        return new Map(rows.map(row => [row.id, 1 + rows.filter(other => other.total > row.total || (other.total === row.total && other.exact > row.exact)).length]));
    });
}

/** `entries`: this player's score_entries, oldest first, with `detail` as an object. `progress`: everybody's scores per round. */
function summarise(playerId, entries, progress) {
    const races = entries.filter(entry => RACES.has(entry.kind));
    const played = races.filter(entry => entry.kind !== 'no_submission');
    const explained = played.filter(entry => entry.detail?.lines);
    const brief = entry => entry && { round: entry.round, slug: entry.race_slug, name: entry.race_name, score: entry.score };
    const pickOf = (entry, field) => entry.detail.lines.find(line => line.field === field);
    const hit = (entry, field) => Boolean(pickOf(entry, field) && isHit(pickOf(entry, field)));

    // The first of equals: the best race stays the best until somebody does better.
    const best = played.reduce((top, entry) => (!top || entry.score > top.score ? entry : top), null);
    const worst = played.reduce((low, entry) => (!low || entry.score < low.score ? entry : low), null);

    const groups = GROUPS.map(({ id, title, fields }) => {
        const lines = explained.flatMap(entry => entry.detail.lines.filter(line => fields.includes(line.field)));
        return { id, title, hits: lines.filter(isHit).length, calls: lines.length };
    }).filter(group => group.calls);

    const winners = new Map();
    for (const entry of explained) {
        const line = pickOf(entry, 'p1');
        if (!line) continue;
        const known = winners.get(line.pick) || { name: line.pick, times: 0, right: 0 };
        known.times += 1; known.right += isHit(line) ? 1 : 0;
        winners.set(line.pick, known);
    }
    const favourite = [...winners.values()].sort((a, b) => b.times - a.times || b.right - a.right)[0] || null;

    const tables = tablesOf(progress);
    const places = tables.map(table => table.get(playerId) ?? null);
    const known = places.filter(place => place !== null);
    // The best score of a round. Who did not submit cannot win it, and alone there is nothing to win.
    const submitted = new Set(played.map(entry => entry.race_slug));
    const top = progress.rounds.map(({ slug }, i) => {
        const scores = Object.values(progress.players).map(player => player.races[i]).filter(score => score !== null);
        return submitted.has(slug) && scores.length > 1 && progress.players[playerId].races[i] === Math.max(...scores);
    });
    const led = tables.map(table => table.size > 1 && table.get(playerId) === 1);

    return {
        races: races.length, submitted: played.length, missed: races.length - played.length,
        average: played.length ? Math.round((played.reduce((sum, entry) => sum + entry.score, 0) / played.length) * 10) / 10 : null,
        best: brief(best), worst: brief(worst),
        exact: races.reduce((sum, entry) => sum + entry.exact, 0), calls: explained.reduce((sum, entry) => sum + entry.detail.lines.length, 0),
        groups, favourite,
        roundsWon: top.filter(Boolean).length, roundsLed: led.filter(Boolean).length,
        bestPlace: known.length ? Math.min(...known) : null, places,
        badges: badgesOf({ races, played, explained, hit, places, top, led, rounds: progress.rounds })
    };
}

/** Longest row of `true`, and the index where it first reached `goal`. */
function run(values, goal) {
    let now = 0; let longest = 0; let at = -1;
    values.forEach((value, i) => { now = value ? now + 1 : 0; if (now > longest) longest = now; if (now === goal && at < 0) at = i; });
    return { longest, at };
}

function badgesOf({ races, played, explained, hit, places, top, led, rounds }) {
    const nameOf = entry => entry && { round: entry.round, name: entry.race_name };
    const inRound = i => (i >= 0 ? { round: rounds[i].round, name: rounds[i].name } : null);
    /** Earned each time `test` is true for a race. */
    const each = (list, test) => { const hits = list.filter(test); return { count: hits.length, first: nameOf(hits[0]) }; };
    /** Earned once, when the number of races that pass reaches `goal`. */
    const total = (list, test, goal) => { const hits = list.filter(test); return { count: hits.length >= goal ? 1 : 0, first: nameOf(hits[goal - 1]), now: Math.min(hits.length, goal), goal }; };
    /** Earned once, when that many races in a row pass. */
    const row = (list, test, goal) => { const { longest, at } = run(list.map(test), goal); return { count: at >= 0 ? 1 : 0, first: nameOf(list[at]), now: Math.min(longest, goal), goal }; };
    const exactIn = entry => entry.detail.lines.filter(isHit).length;
    const wild = entry => ['w_race_loser', 'w_sprint_gainer', 'w_sprint_loser'].some(field => hit(entry, field));
    const climbs = places.map((place, i) => (i && place !== null && places[i - 1] !== null ? places[i - 1] - place : 0));
    const timesOf = flags => ({ count: flags.filter(Boolean).length, first: inRound(flags.findIndex(Boolean)) });

    return [
        { id: 'start', title: 'Lights out', how: 'Have your first race scored.', ...total(played, () => true, 1) },
        { id: 'round', title: 'Race winner', how: 'Score more than everybody else in a race.', ...timesOf(top) },
        { id: 'leader', title: 'Championship leader', how: 'Lead the table after a race.', ...timesOf(led) },
        { id: 'podium', title: 'Perfect podium', how: 'Call all three podium places exactly in one race.', ...each(explained, entry => ['p1', 'p2', 'p3'].every(field => hit(entry, field))) },
        { id: 'sharp', title: 'Sharp eye', how: 'Make six exact calls in one race.', ...each(explained, entry => exactIn(entry) >= 6) },
        { id: 'plus', title: 'In the points', how: 'Finish a race with a score above zero.', ...each(played, entry => entry.score > 0) },
        { id: 'back', title: 'Eyes in the back', how: 'Call both last places exactly in one race.', ...each(explained, entry => ['p21', 'p22'].every(field => hit(entry, field))) },
        { id: 'climb', title: 'Overtake', how: 'Win two places in the table with one race.', ...timesOf(climbs.map(climb => climb >= 2)) },
        { id: 'winners', title: 'Winner caller', how: 'Call the race winner five times.', ...total(explained, entry => hit(entry, 'p1'), 5) },
        { id: 'streak', title: 'Hat-trick', how: 'Call the race winner three races in a row.', ...row(explained, entry => hit(entry, 'p1'), 3) },
        { id: 'wild', title: 'Wild card', how: 'Get a wildcard right in three races.', ...total(explained, wild, 3) },
        { id: 'always', title: 'Never missed', how: 'Submit your picks for ten races in a row.', ...row(races, entry => entry.kind !== 'no_submission', 10) }
    ];
}

module.exports = { COLORS, GROUPS, tablesOf, summarise };
