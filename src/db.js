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

const REMEMBERED = { ms: 60 * 60_000, answers: 2000 };

/**
 * Every question costs a trip to the database's region, about as long as everything else in a request together.
 * This process is the only one that writes, so an answer stays right until it writes: then all of them are forgotten.
 * Two things break that rule, and are covered. While a deploy replaces the old process both run for a moment, so nothing
 * is remembered in the first minutes. After a repair by hand, a restart or an hour brings the new data.
 * For showing data only: checks, scoring and jobs ask the database itself.
 */
function rememberReads({ all, now = Date.now, startsAt = now() + 3 * 60_000 }) {
    const answers = new Map();
    let writes = 0; let writing = 0;
    const read = async (sql, args = []) => {
        const key = JSON.stringify([sql, args]);
        const known = answers.get(key);
        if (known && now() < known.until) return known.rows.map(row => ({ ...row }));
        const before = writes;
        const rows = await all(sql, args);
        if (!writing && before === writes && now() >= startsAt) {
            if (answers.size >= REMEMBERED.answers) answers.clear();
            answers.set(key, { rows, until: now() + REMEMBERED.ms });
        }
        return rows.map(row => ({ ...row }));
    };
    return {
        cached: { all: read, get: async (sql, args) => (await read(sql, args))[0] || null },
        /** Around every write: nothing read before or during it is used after it, also when it fails half way. */
        async writes(work) {
            writing += 1;
            try { return await work(); } finally { writing -= 1; writes += 1; answers.clear(); }
        }
    };
}

function openDatabase({ now, rememberFrom, ...options }) {
    const client = createClient(options);
    const direct = wrap(client);
    const { cached, writes } = rememberReads({ all: (sql, args) => db.all(sql, args), now, startsAt: rememberFrom });
    const db = {
        ...direct,
        cached,
        run: (sql, args) => writes(() => direct.run(sql, args)),
        batch: statements => (statements.length ? writes(() => client.batch(statements, 'write')) : Promise.resolve([])),
        transaction: work => writes(async () => {
            const tx = await client.transaction('write');
            try {
                const result = await work(wrap(tx));
                await tx.commit();
                return result;
            } finally {
                tx.close(); // rolls back when commit was not reached
            }
        }),
        close: () => client.close()
    };
    return db;
}

module.exports = { openDatabase, rememberReads };
