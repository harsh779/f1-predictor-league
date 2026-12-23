'use strict';

const { createClient } = require('@libsql/client');
const { Agent, fetch } = require('undici');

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

const REMEMBERED = { ms: 12 * 60 * 60_000, answers: 2000 };

/** The tables a statement writes to, or null when it is not one of the plain kinds. */
function written(sql) {
    const table = /^\s*(?:INSERT(?:\s+OR\s+\w+)?\s+INTO|REPLACE\s+INTO|UPDATE(?:\s+OR\s+\w+)?|DELETE\s+FROM)\s+"?(\w+)/i.exec(sql)?.[1];
    return table || null;
}

/**
 * Every question costs a trip to the database's region, about as long as everything else in a request together.
 * This process is the only one that writes, so an answer stays right until it writes to a table the question names:
 * then it is forgotten. Two things break that rule, and are covered. While a deploy replaces the old process both run
 * for a moment, so nothing is remembered in the first minutes. After a repair by hand the service has to be restarted.
 * For showing data only: locks, scoring and jobs ask the database itself.
 */
function rememberReads({ all, now = Date.now, startsAt = now() + 3 * 60_000 }) {
    const answers = new Map(); // question → { sql, rows, until }
    const asking = new Map(); // question → the answer on its way, shared by everybody who asks meanwhile
    let writes = 0; let writing = 0;

    const read = async (sql, args = []) => {
        const key = JSON.stringify([sql, args]);
        const known = answers.get(key);
        if (known && now() < known.until) return known.rows.map(row => ({ ...row }));
        const before = writes;
        const safe = () => !writing && before === writes;
        if (!asking.has(key) || !safe()) {
            const answer = all(sql, args).then(rows => {
                if (safe() && now() >= startsAt) {
                    if (answers.size >= REMEMBERED.answers) answers.clear();
                    answers.set(key, { sql, rows, until: now() + REMEMBERED.ms });
                }
                return rows;
            }).finally(() => { if (asking.get(key) === answer) asking.delete(key); });
            if (!safe()) return (await answer).map(row => ({ ...row }));
            asking.set(key, answer);
        }
        return (await asking.get(key)).map(row => ({ ...row }));
    };

    function forget(statements) {
        const tables = statements.map(written);
        if (tables.includes(null)) { answers.clear(); return; }
        const named = new RegExp(`\\b(?:${[...new Set(tables)].join('|')})\\b`, 'i');
        for (const [key, { sql }] of answers) if (named.test(sql)) answers.delete(key);
    }
    return {
        cached: { all: read, get: async (sql, args) => (await read(sql, args))[0] || null },
        /** Around every write. `work` gets a list for its statements. What was asked before or during it is not used after it, also when it fails half way. */
        async writes(work) {
            const statements = [];
            writing += 1; asking.clear();
            try { return await work(statements); } finally { writing -= 1; writes += 1; asking.clear(); if (statements.length) forget(statements); }
        }
    };
}

/**
 * Node closes a connection after four quiet seconds, and in a small league nearly everybody comes after four quiet
 * seconds: they waited for a new connection first, 280 ms measured. This one stays open; server.js uses it regularly.
 */
function steadyConnection() {
    const dispatcher = new Agent({ keepAliveTimeout: 2 * 60_000, keepAliveMaxTimeout: 10 * 60_000, connect: { timeout: 10_000 }, headersTimeout: 30_000, bodyTimeout: 30_000, allowH2: false });
    return {
        fetch: async request => fetch(request.url, { method: request.method, headers: Object.fromEntries(request.headers), body: request.method === 'GET' ? undefined : Buffer.from(await request.arrayBuffer()), dispatcher }),
        close: () => dispatcher.close().catch(() => {})
    };
}

const sqlOf = statement => (typeof statement === 'string' ? statement : statement.sql);

function openDatabase({ now, rememberFrom, ...options }) {
    const connection = steadyConnection();
    const client = createClient({ ...options, fetch: connection.fetch });
    const direct = wrap(client);
    const { cached, writes } = rememberReads({ all: (sql, args) => db.all(sql, args), now, startsAt: rememberFrom });
    const db = {
        ...direct,
        cached,
        run: (sql, args) => writes(list => { list.push(sql); return direct.run(sql, args); }),
        batch: statements => (statements.length ? writes(list => { list.push(...statements.map(sqlOf)); return client.batch(statements, 'write'); }) : Promise.resolve([])),
        transaction: work => writes(async list => {
            const tx = await client.transaction('write');
            const inside = wrap(tx);
            try {
                const result = await work({
                    ...inside,
                    run: (sql, args) => { list.push(sql); return inside.run(sql, args); },
                    batch: statements => { list.push(...statements.map(sqlOf)); return inside.batch(statements); }
                });
                await tx.commit();
                return result;
            } finally {
                tx.close(); // rolls back when commit was not reached
            }
        }),
        close: () => { client.close(); connection.close(); }
    };
    return db;
}

module.exports = { openDatabase, rememberReads };
