'use strict';

/**
 * Moves the single-season tables to a model keyed by permanent identities:
 * player id, season, and race slug. A player's total is the sum of their score
 * entries and is never stored separately.
 *
 * The old f1_* tables are read and left untouched, so the previous release can
 * still run against this database.
 */

const crypto = require('crypto');
const { cleanPicks } = require('../rules');

const LEGACY_SEASON = 2026;
const LEGACY_MARK = 'legacy_converted_state';
const TABLES = [
    `CREATE TABLE players (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        auth_id TEXT UNIQUE,
        email TEXT,
        is_admin INTEGER NOT NULL DEFAULT 0,
        is_vip INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
    )`,
    `CREATE TABLE seasons (
        season INTEGER PRIMARY KEY,
        status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
        driver_champion TEXT,
        constructor_champion TEXT,
        closed_at TEXT,
        winner_id INTEGER
    )`,
    `CREATE TABLE race_locks (
        season INTEGER NOT NULL,
        race_slug TEXT NOT NULL,
        locked_at TEXT NOT NULL,
        reopened_for TEXT,
        PRIMARY KEY (season, race_slug)
    )`,
    `CREATE TABLE entrants (
        season INTEGER NOT NULL,
        player_id INTEGER NOT NULL REFERENCES players(id),
        joined_at TEXT NOT NULL,
        PRIMARY KEY (season, player_id)
    )`,
    `CREATE TABLE season_picks (
        season INTEGER NOT NULL,
        player_id INTEGER NOT NULL REFERENCES players(id),
        driver TEXT NOT NULL,
        constructor TEXT NOT NULL,
        saved_at TEXT NOT NULL,
        PRIMARY KEY (season, player_id)
    )`,
    `CREATE TABLE predictions (
        season INTEGER NOT NULL,
        race_slug TEXT NOT NULL,
        player_id INTEGER NOT NULL REFERENCES players(id),
        round INTEGER NOT NULL,
        picks TEXT NOT NULL,
        submitted_at TEXT NOT NULL,
        PRIMARY KEY (season, race_slug, player_id)
    )`,
    `CREATE TABLE prediction_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        season INTEGER NOT NULL,
        race_slug TEXT NOT NULL,
        player_id INTEGER NOT NULL,
        round INTEGER NOT NULL,
        picks TEXT NOT NULL,
        source TEXT NOT NULL,
        saved_at TEXT NOT NULL
    )`,
    'CREATE INDEX idx_prediction_log ON prediction_log (season, race_slug, player_id, id DESC)',
    `CREATE TABLE drafts (
        season INTEGER NOT NULL,
        race_slug TEXT NOT NULL,
        player_id INTEGER NOT NULL REFERENCES players(id),
        picks TEXT NOT NULL,
        saved_at TEXT NOT NULL,
        PRIMARY KEY (season, race_slug, player_id)
    )`,
    `CREATE TABLE score_entries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        season INTEGER NOT NULL,
        player_id INTEGER NOT NULL REFERENCES players(id),
        kind TEXT NOT NULL CHECK (kind IN ('prediction', 'imported', 'no_submission', 'new_joiner', 'driver_champion', 'constructor_champion', 'adjustment')),
        round INTEGER,
        race_slug TEXT,
        race_name TEXT,
        score INTEGER NOT NULL,
        picks TEXT,
        note TEXT,
        created_at TEXT NOT NULL
    )`,
    'CREATE INDEX idx_score_entries_player ON score_entries (season, player_id)',
    `CREATE UNIQUE INDEX idx_one_score_per_race ON score_entries (season, race_slug, player_id)
        WHERE kind IN ('prediction', 'imported', 'no_submission')`,
    `CREATE UNIQUE INDEX idx_one_season_award ON score_entries (season, player_id, kind)
        WHERE kind IN ('new_joiner', 'driver_champion', 'constructor_champion')`,
    `CREATE TABLE race_results (
        season INTEGER NOT NULL,
        race_slug TEXT NOT NULL,
        source TEXT NOT NULL CHECK (source IN ('api', 'admin')),
        race TEXT NOT NULL,
        sprint TEXT,
        saved_at TEXT NOT NULL,
        PRIMARY KEY (season, race_slug)
    )`,
    `CREATE TABLE finalizations (
        season INTEGER NOT NULL,
        race_slug TEXT NOT NULL,
        round INTEGER NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('completed', 'skipped', 'dismissed', 'failed', 'needs_review')),
        updated_at TEXT NOT NULL,
        detail TEXT,
        PRIMARY KEY (season, race_slug)
    )`,
    `CREATE TABLE link_requests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        auth_id TEXT NOT NULL UNIQUE,
        google_name TEXT NOT NULL,
        google_email TEXT,
        player_id INTEGER NOT NULL REFERENCES players(id),
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
        requested_at TEXT NOT NULL
    )`,
    'CREATE TABLE IF NOT EXISTS f1_meta (key TEXT PRIMARY KEY, value TEXT)'
];

// formula1.com slugs for every 2026 name the old app could have stored.
const RACE_SLUGS_2026 = {
    'australian grand prix': 'australia', 'chinese grand prix': 'china', 'japanese grand prix': 'japan',
    'miami grand prix': 'miami', 'canadian grand prix': 'canada', 'monaco grand prix': 'monaco',
    'barcelona grand prix': 'barcelona-catalunya', 'barcelona-catalunya grand prix': 'barcelona-catalunya',
    'austrian grand prix': 'austria', 'british grand prix': 'great-britain', 'belgian grand prix': 'belgium',
    'hungarian grand prix': 'hungary', 'dutch grand prix': 'netherlands', 'italian grand prix': 'italy',
    'spanish grand prix': 'spain', 'azerbaijan grand prix': 'azerbaijan', 'bahrain grand prix': 'bahrain',
    'singapore grand prix': 'singapore', 'united states grand prix': 'united-states', 'mexico city grand prix': 'mexico',
    'sao paulo grand prix': 'brazil', 'brazilian grand prix': 'brazil', 'las vegas grand prix': 'las-vegas',
    'qatar grand prix': 'qatar', 'abu dhabi grand prix': 'united-arab-emirates'
};
// Final 2026 order. Used for rows that stored a round but no race name.
const ROUNDS_2026 = [
    'australia', 'china', 'japan', 'miami', 'canada', 'monaco', 'barcelona-catalunya', 'austria', 'great-britain',
    'belgium', 'hungary', 'netherlands', 'italy', 'spain', 'azerbaijan', 'bahrain', 'singapore', 'united-states',
    'mexico', 'brazil', 'las-vegas', 'qatar', 'united-arab-emirates'
];

const plain = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const roundNumber = label => Number(String(label || '').replace(/^R/i, '')) || null;

function slugFor(raceName, round) {
    const slug = RACE_SLUGS_2026[plain(raceName)] || ROUNDS_2026[round - 1];
    if (!slug) throw new Error(`Cannot identify 2026 race "${raceName}" (round ${round})`);
    return slug;
}

async function up(tx) {
    await setAside(tx);
    await tx.batch(TABLES);

    const existing = new Set((await tx.all("SELECT name FROM sqlite_master WHERE type = 'table'")).map(row => row.name));
    if (!existing.has('f1_drivers')) return 'new database';
    const legacy = async table => (existing.has(table) ? tx.all(`SELECT * FROM ${table}`) : []);
    const now = new Date().toISOString();

    const drivers = (await legacy('f1_drivers')).filter(row => row.auth_id !== 'admin_override' || row.name !== 'admin');
    const idByName = new Map(drivers.map(row => [row.name, row.id]));
    const history = await legacy('f1_round_history');
    // Someone who joined mid-season must not be penalized for races before they joined.
    const joinedAt = new Map();
    for (const row of history) {
        const at = row.scored_at || now;
        if (!joinedAt.has(row.user_name) || at < joinedAt.get(row.user_name)) joinedAt.set(row.user_name, at);
    }
    const statements = [];
    const add = (sql, args) => statements.push({ sql, args });
    const idFor = name => {
        if (!idByName.has(name)) throw new Error(`Row refers to unknown player "${name}"`);
        return idByName.get(name);
    };

    add("INSERT INTO seasons (season, status) VALUES (?, 'open')", [LEGACY_SEASON]);
    for (const row of drivers) {
        add('INSERT INTO players (id, name, auth_id, email, is_admin, is_vip, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [row.id, row.name, row.auth_id || null, row.auth_email || null, row.is_admin ? 1 : 0, row.is_vip ? 1 : 0, now]);
        if (row.has_participated) add('INSERT INTO entrants (season, player_id, joined_at) VALUES (?, ?, ?)', [LEGACY_SEASON, row.id, joinedAt.get(row.name) || now]);
        if (row.season_driver && row.season_constructor) {
            add('INSERT INTO season_picks (season, player_id, driver, constructor, saved_at) VALUES (?, ?, ?, ?, ?)',
                [LEGACY_SEASON, row.id, row.season_driver, row.season_constructor, now]);
        }
    }

    const ledger = new Map();
    const scoredRounds = new Map();
    for (const row of history) {
        const playerId = idFor(row.user_name);
        const saved = JSON.parse(row.prediction || '{}');
        const round = roundNumber(row.round);
        const joiner = saved.penalty === 'new joiner';
        const kind = joiner ? 'new_joiner' : saved.penalty === 'no submission' ? 'no_submission' : saved.p1 ? 'prediction' : 'imported';
        const slug = joiner ? null : slugFor(row.race_name, round);
        // The old app filed the late joiner penalty under the round before the first race.
        if (!joiner) scoredRounds.set(slug, round);
        add(`INSERT INTO score_entries (season, player_id, kind, round, race_slug, race_name, score, picks, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [LEGACY_SEASON, playerId, kind, joiner ? round + 1 : round, slug, joiner ? null : row.race_name, row.score,
                kind === 'prediction' ? JSON.stringify(cleanPicks(saved)) : null, row.scored_at || now]);
        ledger.set(playerId, (ledger.get(playerId) || 0) + row.score);
    }
    // Totals the old app changed without a history row stay correct and become visible.
    let adjustments = 0;
    for (const row of drivers) {
        const difference = Number(row.total_score || 0) - (ledger.get(row.id) || 0);
        if (!difference) continue;
        adjustments += 1;
        add(`INSERT INTO score_entries (season, player_id, kind, score, note, created_at) VALUES (?, ?, 'adjustment', ?, ?, ?)`,
            [LEGACY_SEASON, row.id, difference, 'Carried over from the 2026 total', now]);
    }

    for (const row of await legacy('f1_prediction_archive')) {
        const round = roundNumber(row.prediction_round);
        add('INSERT INTO prediction_log (season, race_slug, player_id, round, picks, source, saved_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [LEGACY_SEASON, slugFor(null, round), idFor(row.user_name), round, JSON.stringify(cleanPicks(JSON.parse(row.prediction))), row.source, row.saved_at]);
    }
    for (const row of await legacy('f1_predictions_v4')) {
        const round = roundNumber(row.prediction_round);
        if (!round) throw new Error(`Active prediction for "${row.user_name}" has no round`);
        add('INSERT INTO predictions (season, race_slug, player_id, round, picks, submitted_at) VALUES (?, ?, ?, ?, ?, ?)',
            [LEGACY_SEASON, slugFor(null, round), idFor(row.user_name), round, JSON.stringify(cleanPicks(row)), now]);
    }
    // The old app kept one active pick per player, so a later submission replaced an unscored one.
    // The log still has those picks: bring back the latest one for every round that was never scored.
    const logged = statements.filter(statement => statement.sql.startsWith('INSERT INTO prediction_log'));
    const recovered = new Map();
    for (const { args: [, slug, playerId, round, picks, , savedAt] } of logged) {
        if (!scoredRounds.has(slug)) recovered.set(`${slug}|${playerId}`, [LEGACY_SEASON, slug, playerId, round, picks, savedAt]);
    }
    for (const args of recovered.values()) {
        add('INSERT INTO predictions (season, race_slug, player_id, round, picks, submitted_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING', args);
    }

    // An unscored 2026 race may change final standings, so an administrator decides, never a timer.
    let review = 0;
    ROUNDS_2026.forEach((slug, index) => {
        const done = scoredRounds.has(slug);
        if (!done) review += 1;
        add('INSERT INTO finalizations (season, race_slug, round, status, updated_at, detail) VALUES (?, ?, ?, ?, ?, ?)',
            [LEGACY_SEASON, slug, index + 1, done ? 'completed' : 'needs_review', now, done ? null : 'Not scored by the 2026 app']);
    });

    // One request: a remote database limits how long a transaction may stay open.
    add('INSERT INTO f1_meta (key, value) VALUES (?, ?)', [LEGACY_MARK, await legacyFingerprint(tx)]);
    await tx.batch(statements);
    return `${drivers.length} players, ${ledger.size} with scores, ${adjustments} adjustments, ${recovered.size} unscored picks recovered, ${review} races need review`;
}

/**
 * The first releases of 2026 used plain names such as "predictions". Any old table
 * with a name this model needs is kept under a new name. Nothing is deleted.
 */
async function setAside(tx) {
    const needed = TABLES.map(sql => /^CREATE TABLE (?!IF )(\w+)/.exec(sql)?.[1]).filter(Boolean);
    const existing = new Set((await tx.all("SELECT name FROM sqlite_master WHERE type = 'table'")).map(row => row.name));
    for (const name of needed.filter(table => existing.has(table))) {
        await tx.run(`ALTER TABLE ${name} RENAME TO old_${name}`);
    }
}

/** Identifies the content of the old tables that players and scoring write to. */
async function legacyFingerprint(db) {
    const columns = {
        f1_round_history: 'id, round, user_name, score', f1_prediction_archive: 'id', f1_predictions_v4: '*',
        f1_drivers: 'id, total_score, has_participated, auth_id, is_vip, is_admin, season_driver, season_constructor'
    };
    const hash = crypto.createHash('sha256');
    for (const [table, fields] of Object.entries(columns)) {
        if (!await db.get("SELECT 1 AS yes FROM sqlite_master WHERE type = 'table' AND name = ?", [table])) continue;
        // Version 8 adds an empty "admin" driver whenever it starts. That is not player data.
        const people = table === 'f1_drivers' ? "WHERE name != 'admin'" : '';
        hash.update(JSON.stringify(await db.all(`SELECT ${fields} FROM ${table} ${people} ORDER BY id`)));
    }
    return hash.digest('hex');
}

/** The old app kept running, or was brought back, after its data was converted: those writes would be lost. */
async function verify(db) {
    const mark = await db.get('SELECT value FROM f1_meta WHERE key = ?', [LEGACY_MARK]);
    if (mark && mark.value !== await legacyFingerprint(db)) {
        throw new Error('The version 8 app wrote data after this database was converted. See "Go back" in docs/DEPLOYMENT.md.');
    }
}

/**
 * Take the personal data of one account out of the version 8 table, and accept that change
 * in the check above. A mark that is already wrong stays wrong.
 */
async function forgetLegacyAccount(tx, authId) {
    const table = await tx.get("SELECT 1 AS yes FROM sqlite_master WHERE type = 'table' AND name = 'f1_drivers'");
    if (!table || !authId) return;
    const mark = await tx.get('SELECT value FROM f1_meta WHERE key = ?', [LEGACY_MARK]);
    const intact = mark && mark.value === await legacyFingerprint(tx);
    await tx.run('UPDATE f1_drivers SET auth_id = NULL, auth_email = NULL WHERE auth_id = ?', [authId]);
    if (intact) await tx.run('UPDATE f1_meta SET value = ? WHERE key = ?', [await legacyFingerprint(tx), LEGACY_MARK]);
}

module.exports = { id: '001-season-model', up, verify, forgetLegacyAccount };
