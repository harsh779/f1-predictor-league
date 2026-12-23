'use strict';

const { idOf } = require('./ids');
const { AppError } = require('./errors');
const { withPlaces, cleanPicks, validatePicks, normalizeName, normalizeTeam, RULES } = require('./rules');
const { raceStart } = require('./calendar');
const { withDistinctName } = require('./players');
const { summarise } = require('./profile');
const { applyChanges, inOrder } = require('./changes');

/** Picks, drafts, champion picks and standings for one season. What is only shown comes from `db.cached` (src/db.js), what decides something from `db`. */
function createLeague({ db, calendar, players, season, seasonData, now = Date.now, onChange = () => {} }) {
    const timestamp = () => new Date(now()).toISOString();
    const joinStatement = playerId => ({ sql: 'INSERT INTO entrants (season, player_id, joined_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', args: [season, playerId, timestamp()] });

    function checked(raw, race) {
        const picks = cleanPicks(raw);
        const problem = validatePicks(picks, { teams: seasonData.teams, hasSprint: race.hasSprint });
        if (problem) throw new AppError(400, 'INVALID_PICKS', `${problem}.`);
        return picks;
    }

    /** The statements that store one submission. Sent as one batch, so nobody waits for anybody's round trips. */
    function pickStatements(race, playerId, picks, source, { at = timestamp(), chosenAt = null } = {}) {
        const text = JSON.stringify(picks);
        return [
            {
                sql: `INSERT INTO predictions (season, race_slug, player_id, round, picks, submitted_at, chosen_at) VALUES (?, ?, ?, ?, ?, ?, ?)
                      ON CONFLICT (season, race_slug, player_id) DO UPDATE SET round = excluded.round, picks = excluded.picks, submitted_at = excluded.submitted_at, chosen_at = excluded.chosen_at
                      WHERE excluded.chosen_at IS NULL OR predictions.chosen_at IS NULL OR predictions.chosen_at <= excluded.chosen_at`,
                args: [season, race.slug, playerId, race.round, text, at, chosenAt]
            },
            {
                sql: `INSERT INTO prediction_log (season, race_slug, player_id, round, picks, source, saved_at) SELECT ?, ?, ?, ?, ?, ?, ?
                      WHERE NOT EXISTS (SELECT 1 FROM predictions WHERE season = ? AND race_slug = ? AND player_id = ? AND chosen_at > ?)`,
                args: [season, race.slug, playerId, race.round, text, source, at, season, race.slug, playerId, chosenAt]
            }
        ];
    }

    /** The race that accepts picks. `expected` is the race the player was looking at. */
    async function openRace(at = now(), expected = null) {
        const { race, seasonComplete } = await calendar.current();
        if (expected && expected !== race.slug) throw new AppError(409, 'RACE_CHANGED', `Picks are now open for ${race.name}. Please check your picks for this race.`);
        if (seasonComplete) throw new AppError(403, 'SEASON_COMPLETE', `The ${season} season is over.`);
        if (calendar.isLocked(race, at)) throw new AppError(403, 'PICKS_LOCKED', `Picks for ${race.name} are locked.`);
        return race;
    }

    async function importPicks(race, submissions, source, { replace = false } = {}) {
        if (!Array.isArray(submissions) || !submissions.length || submissions.length > 1000) {
            throw new AppError(400, 'INVALID_IMPORT', 'Provide between 1 and 1000 submissions.');
        }
        const prepared = submissions.map((submission, index) => {
            try {
                return { picks: checked(submission, race) };
            } catch (error) {
                throw new AppError(400, 'INVALID_IMPORT', `Entry ${index + 1} (${submission?.user_name || submission?.player_id || 'no name'}): ${error.message}`);
            }
        });
        const playerIds = await players.resolveForImport(submissions);
        await db.batch([
            // Replaced picks stay in prediction_log.
            ...(replace ? [{ sql: 'DELETE FROM predictions WHERE season = ? AND race_slug = ?', args: [season, race.slug] }] : []),
            ...prepared.flatMap(({ picks }, index) => [...pickStatements(race, playerIds[index], picks, source), joinStatement(playerIds[index])])
        ]);
        return prepared.length;
    }

    const readPicks = row => ({ ...JSON.parse(row.picks), submitted_at: row.submitted_at });

    /** Players of this season. Nobody becomes one without saying so, because every race then counts. */
    const isPlaying = async (playerId, from = db) => Boolean(await from.get('SELECT 1 AS yes FROM entrants WHERE season = ? AND player_id = ?', [season, playerId]));
    async function requirePlaying(playerId) {
        // A remembered yes is enough: nobody stops playing without a write. A no is asked again.
        if (!await isPlaying(playerId, db.cached) && !await isPlaying(playerId)) throw new AppError(409, 'NOT_PLAYING', 'Confirm first that you want to play this season.');
    }

    const playerTurn = inOrder();
    /**
     * A submission always counts as a whole. Picks chosen after the button was pressed stay as a draft over it,
     * whether they arrived before the submission or arrive later. A submission that was pressed before the stored one but
     * arrives after it, because its request hung, changes nothing.
     */
    async function storeSubmission(playerId, race, picks, tappedAt) {
        const key = [season, race.slug, playerId];
        const at = timestamp();
        const chosen = Math.max(0, Math.min(Number.isFinite(tappedAt) ? tappedAt : now(), now()));
        const text = JSON.stringify(picks);
        const newer = "FROM json_each(drafts.changed) t WHERE t.value > ? AND json_extract(drafts.picks, '$.' || t.key) IS NOT json_extract(?, '$.' || t.key)";
        const latest = 'NOT EXISTS (SELECT 1 FROM predictions WHERE season = ? AND race_slug = ? AND player_id = ? AND chosen_at > ?)';
        const results = await db.batch([...pickStatements(race, playerId, picks, 'player-submit', { at, chosenAt: chosen }),
            { sql: `DELETE FROM drafts WHERE season = ? AND race_slug = ? AND player_id = ? AND (changed IS NULL OR NOT EXISTS (SELECT 1 ${newer})) AND ${latest}`, args: [...key, chosen, text, ...key, chosen] },
            {
                sql: `UPDATE drafts SET saved_at = ?, changed = (SELECT json_group_object(t.key, t.value) ${newer}),
                             picks = json_patch(?, (SELECT json_group_object(t.key, json_extract(drafts.picks, '$.' || t.key)) ${newer}))
                      WHERE season = ? AND race_slug = ? AND player_id = ? AND ${latest} RETURNING picks`,
                args: [at, chosen, text, text, chosen, text, ...key, ...key, chosen]
            }]);
        const [, logged] = results;
        if (!logged.rowsAffected) {
            const stored = await db.get('SELECT picks, submitted_at FROM predictions WHERE season = ? AND race_slug = ? AND player_id = ?', key);
            const draft = await db.get('SELECT picks FROM drafts WHERE season = ? AND race_slug = ? AND player_id = ?', key);
            return { submitted_at: stored.submitted_at, submitted: JSON.parse(stored.picks), picks: JSON.parse((draft || stored).picks) };
        }
        return { submitted_at: at, submitted: picks, picks: JSON.parse(results.at(-1).rows[0]?.picks || text) };
    }

    /** Single changes from one device, over the newest picks of all devices. */
    async function changeDraft(playerId, race, changes) {
        const key = [season, race.slug, playerId];
        // Remembered rows are right here: every write goes through this process, and those of one player in order.
        const [stored, sent] = await Promise.all([
            db.cached.get('SELECT picks, saved_at, changed FROM drafts WHERE season = ? AND race_slug = ? AND player_id = ?', key),
            db.cached.get('SELECT picks, submitted_at, chosen_at FROM predictions WHERE season = ? AND race_slug = ? AND player_id = ?', key)]);
        // Imported picks can be newer than a draft that was never sent.
        const draft = stored && (!sent || Date.parse(stored.saved_at) >= Date.parse(sent.submitted_at)) ? stored : null;
        const known = cleanPicks(Object.fromEntries(Object.entries(changes).map(([field, change]) => [field, change?.value])));
        const next = applyChanges({
            values: cleanPicks(JSON.parse((draft || sent)?.picks || '{}')), times: JSON.parse(draft?.changed || '{}'),
            floor: draft && !draft.changed ? Date.parse(draft.saved_at) : sent?.chosen_at ?? (Date.parse(sent?.submitted_at || 0) || 0), now: now(),
            changes: Object.fromEntries(Object.keys(known).filter(field => Object.hasOwn(changes, field)).map(field => [field, { value: known[field], at: changes[field]?.at }]))
        });
        const at = next.applied ? timestamp() : draft?.saved_at || sent?.submitted_at || timestamp();
        if (next.applied) {
            await db.run(`INSERT INTO drafts (season, race_slug, player_id, picks, saved_at, changed) VALUES (?, ?, ?, ?, ?, ?)
                          ON CONFLICT (season, race_slug, player_id) DO UPDATE SET picks = excluded.picks, saved_at = excluded.saved_at, changed = excluded.changed`,
            [...key, JSON.stringify(next.values), at, JSON.stringify(next.times)]);
        }
        return { saved_at: at, picks: next.values, draft: Boolean(next.applied || draft) };
    }

    return {
        openRace, isPlaying,
        showsAsPlaying: playerId => isPlaying(playerId, db.cached),

        async play(playerId) {
            const { seasonComplete } = await calendar.current();
            if (seasonComplete) throw new AppError(403, 'SEASON_COMPLETE', `The ${season} season is over.`);
            const { sql, args } = joinStatement(playerId);
            await db.run(sql, args);
            onChange('player-joined');
        },

        async submit(playerId, raw, receivedAt) {
            const race = await openRace(receivedAt, raw?.race_slug);
            const picks = checked(raw, race);
            await requirePlaying(playerId);
            const stored = await playerTurn(playerId, () => storeSubmission(playerId, race, picks, raw.chosen_at));
            onChange('prediction-submit');
            return stored;
        },

        async mine(playerId) {
            const { race } = await calendar.current();
            const row = await db.cached.get('SELECT picks, submitted_at FROM predictions WHERE season = ? AND race_slug = ? AND player_id = ?', [season, race.slug, playerId]);
            return row && { season, race_slug: race.slug, ...readPicks(row) };
        },

        async saveDraft(playerId, raw) {
            const race = await openRace(now(), raw?.race_slug);
            const at = timestamp();
            if (raw?.changes && typeof raw.changes === 'object') return playerTurn(playerId, () => changeDraft(playerId, race, raw.changes));
            await db.run(`INSERT INTO drafts (season, race_slug, player_id, picks, saved_at) VALUES (?, ?, ?, ?, ?)
                          ON CONFLICT (season, race_slug, player_id) DO UPDATE SET picks = excluded.picks, saved_at = excluded.saved_at, changed = NULL`,
            [season, race.slug, playerId, JSON.stringify(cleanPicks(raw)), at]);
            return { saved_at: at };
        },

        async draft(playerId) {
            const { race } = await calendar.current();
            const row = await db.cached.get('SELECT picks, saved_at FROM drafts WHERE season = ? AND race_slug = ? AND player_id = ?', [season, race.slug, playerId]);
            return row && { season, race_slug: race.slug, ...JSON.parse(row.picks), saved_at: row.saved_at };
        },

        /** Everyone's picks for the latest locked race. Administrators also see open ones. */
        async visiblePicks(viewerIsAdmin) {
            const { race: current, races } = await calendar.current();
            let race = current;
            if (!calendar.isLocked(current)) {
                const previous = races.find(item => item.round === current.round - 1);
                const waiting = previous && await db.cached.get(`SELECT 1 AS yes FROM predictions p WHERE season = ? AND race_slug = ? AND NOT EXISTS
                    (SELECT 1 FROM finalizations f WHERE f.season = p.season AND f.race_slug = p.race_slug AND f.status IN ('completed', 'dismissed'))`, [season, previous.slug]);
                if (waiting) race = previous;
                else if (!viewerIsAdmin) throw new AppError(403, 'PICKS_HIDDEN', 'Everyone\'s picks appear here once predictions lock.');
            }
            const rows = await db.cached.all(`SELECT p.player_id, pl.name AS user_name, p.picks, p.submitted_at, p.round
                                       FROM predictions p JOIN players pl ON pl.id = p.player_id
                                       WHERE p.season = ? AND p.race_slug = ? ORDER BY pl.name COLLATE NOCASE`, [season, race.slug]);
            return rows.map(row => ({ ...row, name: row.user_name })).map(withDistinctName).map(row => ({ player_id: row.player_id, user_name: row.name, round: row.round, race_name: race.name, ...readPicks(row) }));
        },

        async seasonPicks(playerId) {
            const [row, lock] = await Promise.all([
                db.cached.get('SELECT driver, constructor FROM season_picks WHERE season = ? AND player_id = ?', [season, playerId]), calendar.seasonLock()]);
            return {
                season_driver: row?.driver || null, season_constructor: row?.constructor || null,
                seasonLockTime: lock?.lockTime.toISOString() || null, seasonLocked: !lock || now() >= lock.lockTime.getTime()
            };
        },

        async saveSeasonPicks(playerId, raw, receivedAt = now()) {
            const lock = await calendar.seasonLock();
            if (!lock || receivedAt >= lock.lockTime.getTime()) throw new AppError(403, 'SEASON_PICKS_LOCKED', 'Champion picks are locked for this season.');
            await requirePlaying(playerId);
            return playerTurn(playerId, async () => {
                const row = await db.cached.get('SELECT driver, constructor, saved_at, changed FROM season_picks WHERE season = ? AND player_id = ?', [season, playerId]);
                const changes = raw?.changes && typeof raw.changes === 'object' ? raw.changes : { season_driver: { value: raw?.season_driver }, season_constructor: { value: raw?.season_constructor } };
                const next = applyChanges({
                    values: { season_driver: row?.driver, season_constructor: row?.constructor }, times: JSON.parse(row?.changed || '{}'), floor: row && !row.changed ? Date.parse(row.saved_at) || 0 : 0, now: now(),
                    changes: Object.fromEntries(['season_driver', 'season_constructor'].filter(field => Object.hasOwn(changes, field)).map(field => [field, changes[field]]))
                });
                const team = seasonData.teams.find(item => normalizeTeam(item.name) === normalizeTeam(next.values.season_constructor));
                const name = seasonData.teams.flatMap(item => item.drivers).find(item => normalizeName(item.name) === normalizeName(next.values.season_driver))?.name;
                if (!team || !name) throw new AppError(400, 'INVALID_PICKS', 'Choose a driver and a constructor from this season\'s grid.');
                if (next.applied) {
                    await db.run(`INSERT INTO season_picks (season, player_id, driver, constructor, saved_at, changed) VALUES (?, ?, ?, ?, ?, ?)
                                  ON CONFLICT (season, player_id) DO UPDATE SET driver = excluded.driver, constructor = excluded.constructor, saved_at = excluded.saved_at, changed = excluded.changed`,
                    [season, playerId, name, team.name, timestamp(), JSON.stringify(next.times)]);
                    onChange('season-picks');
                }
                return { season_driver: name, season_constructor: team.name };
            });
        },

        /**
         * Scores are usually negative, so somebody without a scored race comes last, not first with zero.
         * With equal points the most exact calls win.
         */
        standings: (forSeason = season, from = db) => from.all(`
            SELECT p.id AS player_id, p.name, p.is_vip, p.color, p.number, COALESCE(SUM(s.score), 0) AS total_score,
                   COALESCE(SUM(s.kind IN ('prediction', 'imported', 'no_submission')), 0) AS races, COALESCE(SUM(s.exact), 0) AS exact, sp.driver AS season_driver, sp.constructor AS season_constructor
            FROM entrants e JOIN players p ON p.id = e.player_id
            LEFT JOIN score_entries s ON s.player_id = p.id AND s.season = e.season
            LEFT JOIN season_picks sp ON sp.player_id = p.id AND sp.season = e.season
            WHERE e.season = ? GROUP BY p.id ORDER BY races > 0 DESC, total_score DESC, exact DESC, p.name COLLATE NOCASE`, [forSeason])
            .then(rows => rows.map(withDistinctName).map(row => ({ ...row, is_vip: Boolean(row.is_vip) }))),

        /** Standings as players may see them: champion picks stay secret until they lock. */
        async publicStandings(forSeason = season) {
            const [rows, lock] = await Promise.all([this.standings(forSeason, db.cached), forSeason === season ? calendar.seasonLock().catch(() => null) : null]);
            const open = forSeason === season && (!lock || now() < lock.lockTime.getTime());
            return open ? rows.map(row => ({ ...row, season_driver: null, season_constructor: null })) : rows;
        },

        /** Everybody's score in every round, for the chart and the profiles. `races` is without the penalty for joining late, `adjusted` what an administrator corrected, `extra` what belongs to no race, such as champion points. */
        async progress(forSeason = season) {
            const rows = await db.cached.all(`SELECT player_id, race_slug AS slug, CASE WHEN race_slug IS NULL THEN kind END AS other, MAX(round) AS round, MAX(race_name) AS name, SUM(score) AS score, SUM(exact) AS exact,
                                              SUM(CASE WHEN kind IN ('prediction', 'imported', 'no_submission') THEN score END) AS race
                                       FROM score_entries WHERE season = ? GROUP BY player_id, race_slug, other, CASE WHEN race_slug IS NULL THEN round END ORDER BY round, race_slug`, [forSeason]);
            const rounds = [...new Map(rows.filter(row => row.slug).map(row => [row.slug, { round: row.round, slug: row.slug, name: row.name }])).values()];
            const players = {};
            for (const row of rows) {
                const player = players[row.player_id] ||= { scores: rounds.map(() => null), exact: rounds.map(() => 0), races: rounds.map(() => null), adjusted: rounds.map(() => 0), extra: 0 };
                const i = rounds.findIndex(round => round.slug === row.slug);
                // An adjustment counts from its round on, champion points at the end.
                if (i < 0 && row.other === 'adjustment' && rounds.length) player.adjusted[Math.max(0, rounds.findLastIndex(round => round.round <= row.round))] += row.score;
                else if (i < 0) player.extra += row.score;
                else { player.scores[i] = row.score; player.exact[i] = row.exact; player.races[i] = row.race; }
            }
            return { rounds, players };
        },
        scoresOf: (playerId, forSeason = season) => db.cached.all(`SELECT kind, round, race_slug, race_name, score, note, exact, detail IS NOT NULL AS explained FROM score_entries
            WHERE season = ? AND player_id = ? ORDER BY COALESCE(round, 999), id`, [forSeason, idOf(playerId)]).then(rows => rows.map(row => ({ ...row, explained: Boolean(row.explained) }))),

        /** One player's season for the profile page. Only what was scored counts, so it never tells open picks. */
        async profile(playerId, forSeason = season) {
            const id = idOf(playerId);
            const [player, table, progress, entries, seasons] = await Promise.all([
                db.cached.get('SELECT id, name, color, number, member, is_admin, auth_id FROM players WHERE id = ?', [id]),
                this.publicStandings(forSeason), this.progress(forSeason),
                db.cached.all('SELECT kind, round, race_slug, race_name, score, exact, detail FROM score_entries WHERE season = ? AND player_id = ? ORDER BY COALESCE(round, 999), id', [forSeason, id]),
                this.seasons()
            ]);
            const row = withPlaces(table).find(item => item.player_id === id);
            // Somebody who only watches is nobody's business.
            if (!player || (!row && !players.isMember(player))) throw new AppError(404, 'PLAYER_NOT_FOUND', 'That player does not exist.');
            const raced = table.filter(item => item.races > 0).length;
            const stats = summarise(id, entries.map(entry => ({ ...entry, detail: entry.detail ? JSON.parse(entry.detail) : null })), progress);
            const past = await Promise.all(seasons.filter(item => item.season !== forSeason).map(async item => {
                const mine = withPlaces(await this.standings(item.season, db.cached)).find(other => other.player_id === id);
                return mine?.races ? { season: item.season, place: mine.place, of: item.players, total: mine.total_score, status: item.status } : null;
            }));
            return {
                id, name: row?.name || player.name, color: player.color, number: player.number, season: forSeason, playing: Boolean(row),
                place: row?.races ? row.place : null, of: raced, total: row?.races ? row.total_score : null,
                champions: row ? { driver: row.season_driver, constructor: row.season_constructor } : null,
                chartRounds: progress.rounds.map(item => item.round),
                rounds: entries.map(({ kind, round, race_slug: slug, race_name: name, score, exact, detail }) => ({ kind, round, slug, name, score, exact, explained: Boolean(detail) })),
                ...stats, seasons: past.filter(Boolean)
            };
        },

        /** One scored race of one player, pick by pick. */
        async explain(playerId, slug, forSeason = season) {
            const row = await db.cached.get(`SELECT s.kind, s.round, s.race_name, s.score, s.exact, s.detail, p.name FROM score_entries s JOIN players p ON p.id = s.player_id
                WHERE s.season = ? AND s.player_id = ? AND s.race_slug = ? AND s.kind IN ('prediction', 'imported', 'no_submission')`, [forSeason, idOf(playerId), String(slug)]);
            if (!row) throw new AppError(404, 'NOT_FOUND', 'That race has no score for this player.');
            return { ...row, detail: row.detail ? JSON.parse(row.detail) : null };
        },

        async seasons() {
            const rows = await db.cached.all(`SELECT s.season, s.status, s.driver_champion, s.constructor_champion, p.name AS winner
                                       FROM seasons s LEFT JOIN players p ON p.id = s.winner_id ORDER BY s.season DESC`);
            return Promise.all(rows.map(async row => {
                const table = await this.standings(row.season, db.cached);
                // Equal points and equal exact calls: the season is shared.
                const winners = row.status === 'closed' && table[0]?.races ? withPlaces(table).filter(item => item.place === 1).map(item => item.name) : [];
                return { ...row, winners: winners.length > 1 ? winners : [row.winner].filter(Boolean), players: table.length };
            }));
        },

        /** Import for the open race, optionally replacing everything already submitted for it. */
        async importForOpenRace(submissions, replace) {
            const race = await openRace();
            const imported = await importPicks(race, submissions, 'admin-import', { replace });
            onChange('admin-import');
            return { race, imported };
        },
        importForRace: importPicks,

        /** Bring back the latest logged picks for a race that has not been scored. */
        async restoreFromLog(race) {
            const done = await db.get("SELECT 1 AS yes FROM finalizations WHERE season = ? AND race_slug = ? AND status = 'completed'", [season, race.slug]);
            if (done) throw new AppError(409, 'ALREADY_SCORED', `${race.name} is already scored.`);
            const { rowsAffected } = await db.run(`
                INSERT INTO predictions (season, race_slug, player_id, round, picks, submitted_at)
                SELECT season, race_slug, player_id, ?, picks, saved_at FROM prediction_log l
                WHERE season = ? AND race_slug = ? AND id = (SELECT MAX(id) FROM prediction_log m WHERE m.season = l.season AND m.race_slug = l.race_slug AND m.player_id = l.player_id)
                  AND EXISTS (SELECT 1 FROM players p WHERE p.id = l.player_id)
                ON CONFLICT DO NOTHING`, [race.round, season, race.slug]);
            return rowsAffected;
        },

        async overview() {
            const { race, races, seasonComplete } = await calendar.current();
            const { status } = await db.get('SELECT status FROM seasons WHERE season = ?', [season]);
            const started = now() >= ((await calendar.seasonLock())?.lockTime.getTime() ?? raceStart(races[0]));
            return { race, races, status: status === 'closed' || seasonComplete ? 'complete' : started ? 'active' : 'upcoming', seasonComplete };
        },
        rules: RULES
    };
}

module.exports = { createLeague };
