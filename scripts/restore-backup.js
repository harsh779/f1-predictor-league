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
        for (const [section, table] of Object.entries(LEGACY_TABLES)) {
            const rows = backup[section] || [];
            if (!rows.length) continue;
            const columns = [...new Set(rows.flatMap(Object.keys))].map(identifier);
            await db.run(table === 'f1_meta' ? 'CREATE TABLE f1_meta (key TEXT PRIMARY KEY, value TEXT)' : `CREATE TABLE ${table} (${columns})`);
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
