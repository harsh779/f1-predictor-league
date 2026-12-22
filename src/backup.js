'use strict';

const crypto = require('crypto');
const zlib = require('zlib');
const { AppError } = require('./errors');

const KEEP = 180;
const digest = buffer => crypto.createHash('sha256').update(buffer).digest('hex');

/** Full export plus an optional second database that receives compressed snapshots. */
function createBackup({ db, backupDb, log = console }) {
    let timer = null;
    let running = null;

    async function exportAll() {
        const tables = {};
        // The schema travels with the data, so a restore never depends on which release reads it.
        const objects = await db.all("SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name <> 'f1_recordings' ORDER BY type = 'index', rowid");
        // Recordings of the live feed are large and only serve tests.
        for (const { type, name } of objects) if (type === 'table') tables[name] = await db.all(`SELECT * FROM "${name}"`);
        return { schema_version: 3, exported_at: new Date().toISOString(), schema: objects.map(object => object.sql), tables };
    }

    const setMeta = (key, value) => db.run('INSERT INTO f1_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [key, JSON.stringify(value)]);
    const requireTarget = () => { if (!backupDb) throw new AppError(409, 'BACKUP_NOT_CONFIGURED', 'The independent backup database is not configured.'); };

    async function write(source) {
        const backup = await exportAll();
        const payload = zlib.gzipSync(JSON.stringify(backup));
        const snapshot = { backup_id: crypto.randomUUID(), created_at: backup.exported_at, source, checksum_sha256: digest(payload) };
        await backupDb.run("INSERT INTO f1_backup_snapshots (backup_id, created_at, source, checksum_sha256, encoding, payload) VALUES (?, ?, ?, ?, 'gzip+base64', ?)",
            [snapshot.backup_id, snapshot.created_at, source, snapshot.checksum_sha256, payload.toString('base64')]);
        await backupDb.run('DELETE FROM f1_backup_snapshots WHERE backup_id NOT IN (SELECT backup_id FROM f1_backup_snapshots ORDER BY created_at DESC LIMIT ?)', [KEEP]);
        await setMeta('independent_backup_last_success', snapshot);
        return snapshot;
    }

    function run(source) {
        requireTarget();
        running ||= write(source).finally(() => { running = null; });
        return running;
    }

    return {
        exportAll, run,
        async setup() {
            if (!backupDb) return;
            await backupDb.run(`CREATE TABLE IF NOT EXISTS f1_backup_snapshots (backup_id TEXT PRIMARY KEY, created_at TEXT NOT NULL, source TEXT NOT NULL,
                                checksum_sha256 TEXT NOT NULL, encoding TEXT NOT NULL, payload TEXT NOT NULL)`);
            await backupDb.run('CREATE INDEX IF NOT EXISTS idx_backup_snapshots_created_at ON f1_backup_snapshots (created_at DESC)');
        },
        /** One snapshot for all changes within ten minutes. Each one leaves the hosting service in full, which counts as traffic. */
        schedule(source, delayMs = 10 * 60_000) {
            if (!backupDb || timer) return;
            timer = setTimeout(() => {
                timer = null;
                run(source).catch(async error => {
                    log.error('[BACKUP] Snapshot failed:', error.message);
                    await setMeta('independent_backup_last_error', { at: new Date().toISOString(), message: error.message }).catch(() => {});
                });
            }, delayMs);
            timer.unref();
        },
        async status() {
            const read = async key => JSON.parse((await db.get('SELECT value FROM f1_meta WHERE key = ?', [key]))?.value || 'null');
            return { configured: Boolean(backupDb), pending: Boolean(timer || running), last_success: await read('independent_backup_last_success'), last_error: await read('independent_backup_last_error') };
        },
        async latest() {
            requireTarget();
            const row = await backupDb.get('SELECT * FROM f1_backup_snapshots ORDER BY created_at DESC LIMIT 1');
            if (!row) throw new AppError(404, 'NO_BACKUP', 'No independent backup exists yet.');
            const payload = Buffer.from(row.payload, 'base64');
            if (row.encoding !== 'gzip+base64' || digest(payload) !== row.checksum_sha256) throw new Error('Backup failed its integrity check');
            return { createdAt: row.created_at, json: zlib.gunzipSync(payload) };
        }
    };
}

module.exports = { createBackup };
