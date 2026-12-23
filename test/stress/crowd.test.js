'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { execFileSync } = require('child_process');
const { playSeason } = require('../season/season');
const { startApp, PICKS } = require('../server/helpers');
const { openDatabase } = require('../../src/db');

test('120 people submit while the lock passes: before it everything counts, after it nothing, and nobody gets half', { timeout: 60_000 }, async t => {
    const app = await startApp(); t.after(app.stop);
    const people = await Promise.all(Array.from({ length: 120 }, (_, i) => app.addPlayer(`Person ${i}`)));
    await app.services.league.importForOpenRace(people.map(person => ({ ...PICKS, player_id: person.id })), false);
    const lock = Date.parse(app.world.calendar[0].sessions.qualifying) - 60_000;
    app.world.now = lock - 5;
    const mine = i => ({ ...PICKS, p1: PICKS.p2, p2: PICKS.p1, w_race_loser: i % 2 ? 'Lando Norris' : 'Oscar Piastri' });
    // A computer refuses new connections when too many come at once, before the app sees them. A browser tries again too.
    const send = async (person, i) => { for (;;) try { return await app.call('POST', '/predict', { as: person, body: mine(i), headers: { 'x-forwarded-for': `10.0.0.${i}` } }); } catch (error) { if (error.cause?.syscall !== 'connect') throw error; } };
    const ticking = setInterval(() => { app.world.now += 1; }, 4); t.after(() => clearInterval(ticking));
    const answers = await Promise.all(people.map(async (person, i) => {
        await new Promise(resolve => setTimeout(resolve, i / 3));
        const twice = await Promise.all([1, 2].map(() => send(person, i)));
        return twice.map(answer => answer.status);
    }));
    clearInterval(ticking);
    assert.ok(answers.flat().every(status => status === 200 || status === 403), JSON.stringify(answers.flat().filter(status => ![200, 403].includes(status))));
    assert.ok(answers.flat().includes(200) && answers.flat().includes(403), 'the lock passed in the middle');
    const stored = await app.db.all('SELECT player_id, picks, submitted_at FROM predictions'); assert.equal(stored.length, 120);
    for (const [i, person] of people.entries()) {
        const row = JSON.parse(stored.find(item => item.player_id === person.id).picks);
        assert.equal(row.p1, answers[i].includes(200) ? PICKS.p2 : PICKS.p1, `${person.name} ${answers[i]}`);
    }
    app.world.now = lock + 1000;
    const seen = (await app.get('/api/predictions', { as: people[0] })).json;
    assert.equal(seen.length, 120, 'everybody is shown after the lock');
});

test('a backup becomes the same league in an empty database, profiles included', { timeout: 60_000 }, async t => {
    const { app, players, admin } = await playSeason({ rounds: 9, t });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'f1-restore-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const { text } = await app.get('/api/admin/export', { as: admin });
    fs.writeFileSync(path.join(dir, 'backup.json'), text);
    const url = `file:${path.join(dir, 'new.db')}`;
    execFileSync(process.execPath, [path.join(__dirname, '../../scripts/restore-backup.js'), path.join(dir, 'backup.json')], { env: { ...process.env, TURSO_DATABASE_URL: url }, stdio: 'pipe' });
    const again = openDatabase({ url }); t.after(() => again.close());
    for (const table of ['players', 'score_entries', 'predictions', 'entrants', 'seasons', 'finalizations', 'race_results', 'race_locks', 'season_picks', 'invitations']) {
        const [before, after] = await Promise.all([app.db, again].map(db => db.all(`SELECT * FROM ${table} ORDER BY rowid`)));
        assert.deepEqual(after, before, table);
    }
    await assert.rejects(again.run('UPDATE players SET number = 27 WHERE number = 7'), /UNIQUE/, 'the rule for numbers came along');
    const copy = await startApp({ season: 2027, databaseUrl: url, calendar: app.world.calendar, now: app.world.now }); t.after(copy.stop);
    for (const player of players) assert.equal((await copy.get(`/api/players/${player.id}/profile`, { as: players[0] })).text, (await app.get(`/api/players/${player.id}/profile`, { as: players[0] })).text);
});
