'use strict';

const MIGRATIONS = [
    require('./001-season-model'),
    require('./002-remove-first-release-accounts'),
    require('./003-push-subscriptions'),
    require('./004-former-players'),
    require('./005-members'),
    require('./006-score-details'),
    require('./007-invitations'),
    require('./008-profiles'),
    require('./009-change-times')
];

/** Apply each migration once, in order, inside its own transaction. */
async function migrate(db, log = console) {
    await db.run('CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
    const applied = new Set((await db.all('SELECT id FROM schema_migrations')).map(row => row.id));
    for (const migration of MIGRATIONS) {
        if (applied.has(migration.id)) continue;
        await db.transaction(async tx => {
            // Re-check inside the write transaction: two servers may start together.
            if (await tx.get('SELECT 1 AS done FROM schema_migrations WHERE id = ?', [migration.id])) return;
            const summary = await migration.up(tx);
            await tx.run('INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)', [migration.id, new Date().toISOString()]);
            log.log(`[DB] Applied ${migration.id}: ${summary}`);
        });
    }
    for (const migration of MIGRATIONS) await migration.verify?.(db);
}

module.exports = { migrate };
