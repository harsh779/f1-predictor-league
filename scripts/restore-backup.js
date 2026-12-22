'use strict';

/**
 * Load a full backup (the JSON from Admin > Download full backup) into an EMPTY database.
 * Used to build a test environment from real data, or to recover.
 *
 *   TURSO_DATABASE_URL=file:/tmp/test.db node scripts/restore-backup.js backup.json
 */

const fs = require('fs');
const { openDatabase } = require('../src/db');
const { migrate } = require('../src/migrations');

// Backups made by the single-season app (schema_version 2) name their sections differently.
const LEGACY_TABLES = {
    drivers: 'f1_drivers', predictions: 'f1_predictions_v4', prediction_archive: 'f1_prediction_archive',
    drafts: 'f1_draft_picks', history: 'f1_round_history', finalization: 'f1_round_finalization', meta: 'f1_meta'
};
// The version 8 schema. A restored database must behave like the original, also for a rollback.
const LEGACY_SCHEMA = [
    `CREATE TABLE f1_drivers (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, auth_id TEXT, total_score INTEGER DEFAULT 0, has_participated INTEGER DEFAULT 0,
        is_vip INTEGER DEFAULT 0, is_admin INTEGER DEFAULT 0, auth_email TEXT, season_driver TEXT, season_constructor TEXT)`,
    `CREATE TABLE f1_predictions_v4 (id INTEGER PRIMARY KEY AUTOINCREMENT, user_name TEXT UNIQUE, prediction_round TEXT, p1 TEXT, p2 TEXT, p3 TEXT, p10 TEXT, p11 TEXT,
        p21 TEXT, p22 TEXT, c1 TEXT, c2 TEXT, c5 TEXT, c6 TEXT, c11 TEXT, w_race_loser TEXT, w_sprint_gainer TEXT, w_sprint_loser TEXT)`,
    'CREATE TABLE f1_meta (key TEXT PRIMARY KEY, value TEXT)',
    `CREATE TABLE f1_round_history (id INTEGER PRIMARY KEY AUTOINCREMENT, round TEXT, race_name TEXT, user_name TEXT, prediction TEXT, score INTEGER, scored_at TEXT)`,
    'CREATE TABLE f1_draft_picks (user_name TEXT PRIMARY KEY, prediction_round TEXT, picks TEXT NOT NULL, saved_at TEXT NOT NULL)',
    `CREATE TABLE f1_prediction_archive (id INTEGER PRIMARY KEY AUTOINCREMENT, user_name TEXT NOT NULL, prediction_round TEXT NOT NULL, prediction TEXT NOT NULL,
        source TEXT NOT NULL, saved_at TEXT NOT NULL)`,
    'CREATE INDEX idx_prediction_archive_round_user ON f1_prediction_archive (prediction_round, user_name, id DESC)',
    `CREATE TABLE f1_round_finalization (round TEXT PRIMARY KEY, status TEXT NOT NULL, lock_owner TEXT, locked_at TEXT, completed_at TEXT, last_error TEXT)`
];
const identifier = name => {
    if (!/^\w+$/.test(name)) throw new Error(`Unsafe name in backup: ${name}`);
    return name;
};

async function insertRows(db, table, rows) {
    for (let i = 0; i < rows.length; i += 200) {
        await db.batch(rows.slice(i, i + 200).map(row => {
            const columns = Object.keys(row).map(identifier);
            return { sql: `INSERT INTO ${identifier(table)} (${columns}) VALUES (${columns.map(() => '?')})`, args: Object.values(row) };
        }));
    }
}

async function restoreBackup(db, backup, log = console) {
    const tables = await db.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'");
    if (tables.length) throw new Error('Refusing to restore: the target database is not empty');
    if (backup.schema_version === 2) {
        await db.batch(LEGACY_SCHEMA.map(sql => ({ sql, args: [] })));
        for (const [section, table] of Object.entries(LEGACY_TABLES)) {
            const rows = backup[section] || [];
            const known = new Set((await db.all(`PRAGMA table_info(${table})`)).map(column => column.name));
            for (const column of new Set(rows.flatMap(Object.keys))) {
                if (!known.has(column)) await db.run(`ALTER TABLE ${table} ADD COLUMN ${identifier(column)}`); // left by even older releases
            }
            await insertRows(db, table, rows);
        }
        await migrate(db, log);
    } else if (backup.schema_version === 3) {
        if (backup.schema.some(sql => !/^CREATE (TABLE|INDEX|UNIQUE INDEX) /i.test(sql))) throw new Error('Backup contains an unexpected statement');
        for (const sql of backup.schema) await db.run(sql);
        for (const [table, rows] of Object.entries(backup.tables)) await insertRows(db, table, rows);
        await migrate(db, log); // the backup may be older than this release
    } else {
        throw new Error(`Unsupported backup version: ${backup.schema_version}`);
    }
}

if (require.main === module) {
    const [file] = process.argv.slice(2);
    const url = process.env.TURSO_DATABASE_URL;
    if (!file || !url) {
        console.error('Usage: TURSO_DATABASE_URL=<empty database> node scripts/restore-backup.js <backup.json>');
        process.exit(1);
    }
    const db = openDatabase({ url, authToken: process.env.TURSO_AUTH_TOKEN });
    restoreBackup(db, JSON.parse(fs.readFileSync(file, 'utf8')))
        .then(() => console.log('Restore complete'))
        .catch(error => { console.error(`Restore failed: ${error.message}`); process.exitCode = 1; });
}

module.exports = { restoreBackup };
