'use strict';

/**
 * The first release kept accounts with readable passwords in a table named "drivers".
 * Nothing has used it since sign-in moved to Google. The owner asked for its removal
 * on 22 December 2026. The table is recognised by its columns, not only by its name.
 */
async function up(tx) {
    const columns = new Set((await tx.all("SELECT name FROM pragma_table_info('drivers')")).map(row => row.name));
    if (!columns.has('username') || !columns.has('password')) return 'nothing to remove';
    const { count } = await tx.get('SELECT count(*) AS count FROM drivers');
    // Its companion table refers to it, so it goes first. It is only removed when it is empty.
    if (await tx.get("SELECT 1 AS yes FROM sqlite_master WHERE type = 'table' AND name = 'old_predictions'")) {
        const old = await tx.get('SELECT count(*) AS count FROM old_predictions');
        if (old.count) throw new Error('old_predictions still holds data. Check it before removing the first accounts.');
        await tx.run('DROP TABLE old_predictions');
    }
    await tx.run('DROP TABLE drivers');
    return `${count} unused accounts of the first release removed`;
}

module.exports = { id: '002-remove-first-release-accounts', up };
