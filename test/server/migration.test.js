'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openDatabase } = require('../../src/db');
const { migrate } = require('../../src/migrations');
const { createBackup } = require('../../src/backup');
const { restoreBackup } = require('../../scripts/restore-backup');
const { PICKS, quiet } = require('./helpers');

function database(t, name = 'x') {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `f1-${name}-`));
    const db = openDatabase({ url: `file:${path.join(dir, 'test.db')}` });
    t.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
    return db;
}

// The shape of a version 2 backup from the 2026 app, with invented people.
const driver = (id, name, total, extra = {}) => ({ id, name, total_score: total, has_participated: 1, is_vip: 0, auth_id: `google_${id}`, season_driver: 'George Russell', season_constructor: 'Mercedes', is_admin: 0, auth_email: null, ...extra });
const score = (round, race, name, value, prediction = PICKS, at = '2026-04-01T00:00:00Z') => ({ id: null, round, race_name: race, user_name: name, prediction: JSON.stringify(prediction), score: value, scored_at: at });
const legacy = {
    schema_version: 2,
    drivers: [driver(3, 'Ann', -30, { is_admin: 1 }), driver(7, 'Bob', -45), driver(9, 'Watcher', 0, { has_participated: 0 })],
    history: [
        score('R1', 'Australian Grand Prix', 'Ann', -20, { backfill: true }, '2026-03-08T10:00:00Z'),
        score('R20', 'São Paulo Grand Prix', 'Ann', -10),
        score('R20', 'São Paulo Grand Prix', 'Bob', -15, { penalty: 'no submission' }),
        score('R19', 'New Joiner Penalty', 'Bob', -25, { penalty: 'new joiner' })
    ],
    predictions: [{ id: 1, user_name: 'Ann', prediction_round: 'R23', ...PICKS }],
    prediction_archive: [
        { id: 1, user_name: 'Bob', prediction_round: 'R17', prediction: JSON.stringify({ ...PICKS, p1: 'Max Verstappen' }), source: 'player-submit', saved_at: '2026-10-08T00:00:00Z' },
        { id: 2, user_name: 'Bob', prediction_round: 'R17', prediction: JSON.stringify(PICKS), source: 'player-submit', saved_at: '2026-10-09T00:00:00Z' },
        { id: 3, user_name: 'Ann', prediction_round: 'R20', prediction: JSON.stringify(PICKS), source: 'player-submit', saved_at: '2026-11-01T00:00:00Z' }
    ],
    drafts: [], finalization: [], meta: [{ key: 'app_version', value: 'v8.4' }]
};

test('the 2026 database migrates with every total intact', async t => {
    const db = database(t);
    await restoreBackup(db, structuredClone(legacy), quiet);
    const totals = Object.fromEntries((await db.all('SELECT player_id, SUM(score) AS total FROM score_entries GROUP BY player_id')).map(row => [row.player_id, row.total]));
    assert.deepEqual(totals, { 3: -30, 7: -45 });
    const kinds = (await db.all('SELECT player_id, kind, race_slug, score FROM score_entries ORDER BY id')).map(row => Object.values(row).join(' '));
    assert.deepEqual(kinds, ['3 imported australia -20', '3 prediction brazil -10', '7 no_submission brazil -15', '7 new_joiner  -25', '7 adjustment  -5']);
    assert.equal((await db.all('SELECT * FROM entrants')).length, 2);
    assert.equal((await db.get('SELECT is_admin FROM players WHERE id = 3')).is_admin, 1);
    assert.equal((await db.all('SELECT * FROM f1_drivers')).length, 3, 'old tables stay for a rollback');
});

test('unscored picks are recovered and no 2026 race is scored without a decision', async t => {
    const db = database(t);
    await restoreBackup(db, structuredClone(legacy), quiet);
    const recovered = await db.get("SELECT picks FROM predictions WHERE race_slug = 'singapore' AND player_id = 7");
    assert.equal(JSON.parse(recovered.picks).p1, PICKS.p1, 'the latest submission wins');
    assert.equal((await db.get("SELECT status FROM finalizations WHERE race_slug = 'singapore'")).status, 'needs_review');
    assert.equal((await db.get("SELECT status FROM finalizations WHERE race_slug = 'brazil'")).status, 'completed');
    assert.equal((await db.get("SELECT COUNT(*) AS n FROM finalizations WHERE status = 'needs_review'")).n, 21);
});

test('tables of the first release make room, and its unused accounts are removed', async t => {
    const db = database(t);
    // As found in the live database. The accounts here are invented.
    await db.run('CREATE TABLE drivers (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE, password TEXT, total_points INTEGER DEFAULT 0)');
    await db.run('CREATE TABLE predictions (id INTEGER PRIMARY KEY AUTOINCREMENT, driver_id INTEGER, race_name TEXT, FOREIGN KEY(driver_id) REFERENCES drivers(id))');
    await db.run("INSERT INTO drivers (username, password) VALUES ('first', 'readable')");
    await migrate(db, quiet);
    const names = (await db.all("SELECT name FROM sqlite_master WHERE type = 'table'")).map(row => row.name);
    assert.ok(names.includes('predictions') && names.includes('players'));
    assert.ok(!names.includes('drivers') && !names.includes('old_predictions'));
    await migrate(db, quiet);
});

test('old data is never dropped, and another table named drivers is left alone', async t => {
    const kept = database(t, 'kept');
    await kept.run('CREATE TABLE drivers (id INTEGER PRIMARY KEY, username TEXT, password TEXT)');
    await kept.run('CREATE TABLE predictions (id INTEGER PRIMARY KEY, driver_id INTEGER, race_name TEXT)');
    await kept.run("INSERT INTO predictions (race_name) VALUES ('Old race')");
    await assert.rejects(migrate(kept, quiet), /still holds data/);
    assert.equal((await kept.get('SELECT race_name FROM old_predictions')).race_name, 'Old race');

    const other = database(t, 'other');
    await other.run('CREATE TABLE drivers (id INTEGER PRIMARY KEY, car TEXT)');
    await migrate(other, quiet);
    assert.ok(await other.get("SELECT 1 AS yes FROM sqlite_master WHERE name = 'drivers'"));
});

test('migrating twice, or on a new database, is safe', async t => {
    const db = database(t);
    await restoreBackup(db, structuredClone(legacy), quiet);
    await migrate(db, quiet);
    assert.equal((await db.get('SELECT COUNT(*) AS n FROM score_entries')).n, 5);
    const empty = database(t, 'empty');
    await migrate(empty, quiet);
    assert.equal((await empty.get('SELECT COUNT(*) AS n FROM players')).n, 0, 'issue 37: no invented people or corrections');
});

test('data written by the old app after conversion stops the start instead of being lost', async t => {
    const db = database(t);
    await restoreBackup(db, structuredClone(legacy), quiet);
    await db.run("INSERT INTO f1_drivers (name, auth_id) VALUES ('admin', 'admin_override')");
    await migrate(db, quiet); // starting the old app alone changes nothing that matters
    await db.run("UPDATE f1_drivers SET total_score = total_score + 1 WHERE id = 3");
    await assert.rejects(migrate(db, quiet), /version 8 app wrote data/);
});

test('a failed migration leaves the database unchanged', async t => {
    const db = database(t);
    const broken = structuredClone(legacy);
    broken.history.push(score('R2', 'Chinese Grand Prix', 'Nobody', 1));
    await assert.rejects(restoreBackup(db, broken, quiet), /unknown player/);
    assert.equal(await db.get("SELECT 1 FROM sqlite_master WHERE name = 'players'"), null);
});

test('a new backup restores to an identical database, and only into an empty one', async t => {
    const source = database(t);
    await restoreBackup(source, structuredClone(legacy), quiet);
    const target = database(t, 'target');
    const backup = await createBackup({ db: source, backupDb: target, log: quiet });
    await backup.setup();
    await backup.run('test');
    const saved = JSON.parse((await backup.latest()).json);
    const copy = database(t, 'copy');
    await restoreBackup(copy, saved, quiet);
    for (const table of ['players', 'score_entries', 'prediction_log', 'finalizations', 'f1_drivers']) {
        assert.deepEqual(await copy.all(`SELECT * FROM ${table}`), await source.all(`SELECT * FROM ${table}`), table);
    }
    await assert.rejects(copy.run("INSERT INTO score_entries (season, player_id, kind, race_slug, score, created_at) VALUES (2026, 7, 'prediction', 'brazil', 1, '')"), /UNIQUE/);
    await assert.rejects(restoreBackup(copy, saved, quiet), /not empty/);
});
