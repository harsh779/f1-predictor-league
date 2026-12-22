'use strict';

const { createClient } = require('@libsql/client');

/** Thin wrapper that keeps query code short and transactions impossible to leak. */
function wrap(executor) {
    const run = (sql, args = []) => executor.execute({ sql, args });
    return {
        run,
        all: async (sql, args) => (await run(sql, args)).rows.map(row => ({ ...row })),
        get: async (sql, args) => { const row = (await run(sql, args)).rows[0]; return row ? { ...row } : null; },
        batch: statements => (statements.length ? executor.batch(statements) : Promise.resolve([]))
    };
}

function openDatabase(options) {
    const client = createClient(options);
    return {
        ...wrap(client),
        batch: statements => (statements.length ? client.batch(statements, 'write') : Promise.resolve([])),
        async transaction(work) {
            const tx = await client.transaction('write');
            try {
                const result = await work(wrap(tx));
                await tx.commit();
                return result;
            } finally {
                tx.close(); // rolls back when commit was not reached
            }
        },
        close: () => client.close()
    };
}

module.exports = { openDatabase };
