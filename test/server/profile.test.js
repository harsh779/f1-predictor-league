'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, PICKS } = require('./helpers');
const { playSeason } = require('../season/season');

/** Every number of a profile once more, straight from the stored rows and written differently from src/profile.js. */
async function recount(app, id) {
    const all = await app.db.all("SELECT * FROM score_entries WHERE season = 2027 AND kind IN ('prediction', 'no_submission', 'new_joiner') ORDER BY round");
    const rounds = [...new Set(all.map(row => row.round))];
    const mine = all.filter(row => row.player_id === id && row.kind !== 'new_joiner');
    const played = mine.filter(row => row.kind === 'prediction').map(row => ({ ...row, points: Object.fromEntries(JSON.parse(row.detail).lines.map(line => [line.field, line.points])) }));
    const good = (row, ...fields) => fields.every(field => row.points[field] > 0);
    const place = rounds.map(round => {
        const table = {};
        for (const row of all.filter(item => item.round <= round)) { table[row.player_id] ||= [0, 0]; table[row.player_id][0] += row.score; table[row.player_id][1] += row.exact; }
        if (!table[id]) return null;
        const order = Object.entries(table).sort(([, a], [, b]) => b[0] - a[0] || b[1] - a[1]);
        const [total, exact] = table[id];
        return order.findIndex(([, row]) => row[0] === total && row[1] === exact) + 1;
    });
    const won = played.filter(row => all.filter(other => other.round === row.round && other.kind !== 'new_joiner').every(other => other.score <= row.score)).length;
    let row_ = 0; const inARow = (list, test_) => { row_ = 0; return Math.max(0, ...list.map(item => (row_ = test_(item) ? row_ + 1 : 0))); };
    const climbs = place.filter((now, i) => i && place[i - 1] && place[i - 1] - now >= 2).length;
    return {
        races: mine.length, submitted: played.length, missed: mine.length - played.length, exact: mine.reduce((sum, row) => sum + row.exact, 0),
        best: Math.max(...played.map(row => row.score)), worst: Math.min(...played.map(row => row.score)), average: Math.round((played.reduce((sum, row) => sum + row.score, 0) * 10) / played.length) / 10,
        places: place, roundsWon: won, roundsLed: place.filter((now, i) => now === 1 && new Set(all.filter(row => row.round <= rounds[i]).map(row => row.player_id)).size > 1).length,
        badges: {
            start: 1, round: won, leader: place.filter(now => now === 1).length, podium: played.filter(row => good(row, 'p1', 'p2', 'p3')).length, sharp: played.filter(row => row.exact >= 6).length,
            plus: played.filter(row => row.score > 0).length, back: played.filter(row => good(row, 'p21', 'p22')).length, climb: climbs,
            winners: played.filter(row => good(row, 'p1')).length >= 5 ? 1 : 0, streak: inARow(played, row => good(row, 'p1')) >= 3 ? 1 : 0,
            wild: played.filter(row => ['w_race_loser', 'w_sprint_gainer', 'w_sprint_loser'].some(field => row.points[field] > 0)).length >= 3 ? 1 : 0, always: inARow(mine, row => row.kind === 'prediction') >= 10 ? 1 : 0
        }
    };
}

test('a whole season: every profile is right after every race, and nobody\u2019s open picks are told', async t => {
    let checked = 0;
    const { app, players, admin, calendar, picksFor } = await playSeason({
        t, async afterRound(round, { app: running, players: people }) {
            const { json: table } = await running.get('/api/season-leaderboard', { as: people[0] });
            for (const player of people) {
                const { status, json, text } = await running.get(`/api/players/${player.id}/profile`, { as: people[0] });
                assert.equal(status, 200, text);
                const expected = await recount(running, player.id);
                const { badges, best, worst, ...facts } = expected;
                assert.deepEqual(Object.fromEntries(Object.keys(facts).map(key => [key, json[key]])), facts, `${player.name}, round ${round}`);
                assert.deepEqual([json.best.score, json.worst.score], [best, worst]);
                assert.deepEqual(Object.fromEntries(json.badges.map(badge => [badge.id, badge.count])), badges, `${player.name}, round ${round}`);
                for (const badge of json.badges) assert.equal(Boolean(badge.count), Boolean(badge.first), badge.id);
                const row = table.find(item => item.player_id === player.id);
                assert.deepEqual([json.total, json.name, json.color, json.number], [row.total_score, row.name, row.color, row.number]);
                assert.equal(json.place, json.places.at(-1), 'the standings and the chart agree');
                assert.equal(json.rounds.reduce((sum, entry) => sum + entry.score, 0), json.total);
                assert.ok(json.groups.reduce((sum, group) => sum + group.hits, 0) === json.exact);
                checked += 1;
            }
        }
    });
    assert.equal(checked, 24 * 8 - 8, 'eight players, one of them from round nine');
    const [meera, harsh] = players;
    // Somebody who never played has no profile page, but an administrator who only looks on has an empty one.
    const watcher = await app.addPlayer('Watcher', { member: false });
    assert.equal((await app.get(`/api/players/${watcher.id}/profile`, { as: meera })).status, 404);
    assert.equal((await app.get(`/api/players/${meera.id}/profile`, { as: watcher })).status, 403);
    assert.equal((await app.get(`/api/players/${meera.id}/profile`, { anonymous: true })).status, 401);
    const empty = (await app.get(`/api/players/${admin.id}/profile`, { as: admin })).json;
    assert.deepEqual([empty.playing, empty.place, empty.average, empty.best, empty.exact, empty.rounds.length, empty.badges.filter(badge => badge.count).length], [false, null, null, null, 0, 0, 0]);
    // After the season: champion points count, the chart keeps its races.
    app.world.now = Date.parse(calendar.at(-1).sessions.race) + 30 * 3600e3;
    const before = (await app.get(`/api/players/${harsh.id}/profile`, { as: meera })).json;
    await app.db.run("INSERT INTO season_picks (season, player_id, driver, constructor, saved_at) VALUES (2027, ?, 'George Russell', 'Ferrari', 'x')", [harsh.id]);
    const answer = await app.post('/api/admin/season-close', { season: 2027, driverChampion: 'George Russell', constructorChampion: 'Mercedes' }, { as: admin });
    assert.equal(answer.status, 200, answer.text);
    const closed = (await app.get(`/api/players/${harsh.id}/profile`, { as: meera })).json;
    const row = (await app.get('/api/season-leaderboard', { as: meera })).json.find(item => item.player_id === harsh.id);
    assert.equal(closed.total, row.total_score); assert.equal(closed.total, before.total + 50, 'the champion bonus counts');
    assert.equal(closed.place, closed.places.at(-1)); assert.deepEqual(closed.places.slice(0, -1), before.places.slice(0, -1));
    assert.deepEqual(closed.champions, { driver: 'George Russell', constructor: 'Ferrari' }); assert.ok(picksFor);
});

test('open picks and champion picks stay out of a profile until they lock', async t => {
    const { app, players, calendar, picksFor } = await playSeason({ rounds: 2, t });
    const [meera, harsh] = players;
    const before = (await app.get(`/api/players/${harsh.id}/profile`, { as: meera })).text;
    assert.equal((await app.post('/predict', { ...picksFor(harsh, calendar[2]), p1: 'Valtteri Bottas' }, { as: harsh })).status, 200);
    const after = await app.get(`/api/players/${harsh.id}/profile`, { as: meera });
    assert.equal(after.text, before);
    assert.doesNotMatch(after.text, /email|auth|google/i);
    const fresh = await startApp(); t.after(fresh.stop);
    const [ann, bob] = [await fresh.addPlayer('Ann'), await fresh.addPlayer('Bob')];
    await fresh.post('/predict', PICKS, { as: ann });
    assert.equal((await fresh.post('/api/season-picks', { season_driver: 'George Russell', season_constructor: 'Mercedes' }, { as: ann })).status, 200);
    assert.deepEqual((await fresh.get(`/api/players/${ann.id}/profile`, { as: bob })).json.champions, { driver: null, constructor: null });
});

test('a name, colour and number of one\u2019s own: checked, unique, and not replaced at the next sign-in', async t => {
    const app = await startApp(); t.after(app.stop);
    const [ann, bob] = [await app.addPlayer('Ann Smith'), await app.addPlayer('Bob')];
    await app.post('/predict', PICKS, { as: ann }); await app.post('/predict', PICKS, { as: bob });
    const save = (body, as = ann) => app.post('/api/profile', body, { as });
    assert.deepEqual((await save({ name: '  Annie \u200b  the  Fast ', color: '#c8102e', number: 7 })).json, { success: true, name: 'Annie the Fast', color: '#c8102e', number: 7 });
    assert.equal((await app.get('/api/me', { as: ann })).json.name, 'Annie the Fast');
    const row = (await app.get('/api/season-leaderboard', { as: bob })).json.find(item => item.player_id === ann.id);
    assert.deepEqual([row.name, row.color, row.number], ['Annie the Fast', '#c8102e', 7]);
    for (const [body, status, code] of [
        [{ name: 'A' }, 400, 'INVALID_NAME'], [{ name: 'x'.repeat(25) }, 400, 'INVALID_NAME'], [{ name: '!!! ???' }, 400, 'INVALID_NAME'], [{ name: 'B\u00f3b' }, 409, 'NAME_TAKEN'], [{ name: 'b.o.b' }, 409, 'NAME_TAKEN'],
        [{ name: 'Annie', color: 'red' }, 400, 'INVALID_COLOR'], [{ name: 'Annie', number: 0 }, 400, 'INVALID_NUMBER'], [{ name: 'Annie', number: 1.5 }, 400, 'INVALID_NUMBER'], [{ name: 'Annie', number: 'x' }, 400, 'INVALID_NUMBER']
    ]) {
        const answer = await save(body);
        assert.deepEqual([answer.status, answer.json.code], [status, code], JSON.stringify(body));
    }
    const taken = await save({ name: 'Bob', number: 7 }, bob);
    assert.equal(taken.json.code, 'NUMBER_TAKEN'); assert.match(taken.json.message, /Annie the Fast/);
    // Two people want the same number at the same moment: exactly one gets it.
    const both = await Promise.all([save({ name: 'Annie the Fast', number: 11 }), save({ name: 'Bob', number: 11 }, bob)]);
    assert.deepEqual(both.map(answer => answer.status).sort(), [200, 409]);
    await save({ name: 'Annie the Fast', color: null, number: null });
    // Google still says Ann Smith. Bob never chose, so his name follows Google.
    const { players } = app.services;
    assert.equal((await players.signIn({ authId: ann.auth_id, name: 'Ann Smith', email: 'a@x.test' })).player.name, 'Annie the Fast');
    assert.equal((await players.byId(ann.id)).name, 'Annie the Fast');
    assert.equal((await players.signIn({ authId: bob.auth_id, name: 'Robert', email: 'b@x.test' })).player.name, 'Robert');
    // Whoever is removed gives the number back.
    await save({ name: 'Robert', number: 33 }, bob); await players.remove(bob.id);
    assert.equal((await save({ name: 'Annie the Fast', number: 33 })).status, 200);
});

test('a correction counts from the race it was made after, and never changes earlier places', async t => {
    const { app, players, admin } = await playSeason({ rounds: 3, t });
    const [meera] = players; const profile = async () => (await app.get(`/api/players/${meera.id}/profile`, { as: meera })).json;
    const before = await profile();
    assert.equal((await app.post('/api/admin/adjust-score', { playerId: meera.id, points: -900, reason: 'Test' }, { as: admin })).status, 200);
    const after = await profile();
    assert.deepEqual(after.places, [...before.places.slice(0, 2), 7]); assert.equal(after.place, 7);
    assert.equal(after.roundsLed, before.places.slice(0, 2).filter(place => place === 1).length);
    assert.deepEqual(after.rounds.filter(entry => entry.kind === 'adjustment').map(entry => [entry.round, entry.score]), [[3, -900]]);
    assert.equal(after.average, before.average, 'a correction is not a race');
});

test('merging keeps what the person chose, and people who only watch choose nothing', async t => {
    const app = await startApp(); t.after(app.stop);
    const admin = await app.addPlayer('Admin', { admin: true });
    const [alice, old] = [await app.addPlayer('Alice'), await app.addPlayer('Alice Old', { linked: false })];
    await app.post('/api/profile', { name: 'Speedy', color: '#c8102e', number: 44 }, { as: alice });
    assert.equal((await app.post('/api/admin/merge-driver', { sourceId: alice.id, targetId: old.id }, { as: admin })).status, 200);
    const { id, name, own_name: own, color, number, auth_id: auth } = await app.services.players.byId(old.id);
    assert.deepEqual([id, name, own, color, number, auth], [old.id, 'Speedy', 1, '#c8102e', 44, alice.auth_id]);
    const watcher = await app.addPlayer('Watcher', { member: false });
    const asked = await app.post('/api/profile', { name: 'Watcher', number: 44 }, { as: watcher });
    assert.equal(asked.status, 403); assert.doesNotMatch(asked.text, /Speedy/);
    // An emoji made of several signs stays whole while only the colour changes.
    const family = await app.addPlayer('Mia \u{1F469}\u200d\u{1F467}');
    assert.equal((await app.post('/api/profile', { name: family.name, color: '#1864ab', number: null }, { as: family })).json.name, family.name);
    assert.equal((await app.services.players.byId(family.id)).own_name, 0);
});

test('a correction without a race is shown, and the page does not invent a place', async t => {
    const app = await startApp(); t.after(app.stop);
    const admin = await app.addPlayer('Admin', { admin: true }); const ann = await app.addPlayer('Ann');
    await app.post('/api/admin/adjust-score', { playerId: ann.id, points: 5, reason: 'Late email' }, { as: admin });
    const profile = (await app.get(`/api/players/${ann.id}/profile`, { as: ann })).json;
    assert.deepEqual([profile.races, profile.place, profile.total, profile.rounds.length], [0, null, null, 1]);
});
