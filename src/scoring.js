'use strict';

const { AppError } = require('./errors');
const { buildOutcome, scorePicks, explainScore, withPlaces, missedRoundScore, newJoinerScore, normalizeName, normalizeTeam, RULES } = require('./rules');
const { lockOf, raceStart } = require('./calendar');
const { plainText } = require('./discord');

const RACE_KINDS = "('prediction', 'imported', 'no_submission')";
const ordinal = place => `${place}${{ one: 'st', two: 'nd', few: 'rd', other: 'th' }[new Intl.PluralRules('en', { type: 'ordinal' }).select(place)]}`;
const signed = value => (value > 0 ? `+${value}` : String(value));

function createScoring({ db, calendar, results, league, discord, push, season, now = Date.now, onChange = () => {}, log = console }) {
    const timestamp = () => new Date(now()).toISOString();
    const statusOf = (race, executor = db) => executor.get('SELECT status, detail FROM finalizations WHERE season = ? AND race_slug = ?', [season, race.slug]);

    const setStatus = (executor, race, status, detail = null) => executor.run(`
        INSERT INTO finalizations (season, race_slug, round, status, updated_at, detail) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT (season, race_slug) DO UPDATE SET round = excluded.round, status = excluded.status, updated_at = excluded.updated_at, detail = excluded.detail
        WHERE finalizations.status != 'completed' AND (? OR finalizations.status NOT IN ('dismissed', 'needs_review'))`,
    [season, race.slug, race.round, status, timestamp(), detail, status === 'completed' || status === 'dismissed' ? 1 : 0]);

    async function requireOpenSeason(executor = db) {
        const row = await executor.get('SELECT status FROM seasons WHERE season = ?', [season]);
        if (row?.status === 'closed') throw new AppError(409, 'SEASON_CLOSED', `The ${season} season is closed. Its scores are final.`);
    }

    function requireStarted(race) {
        if (raceStart(race) > now()) throw new AppError(409, 'RACE_NOT_FINISHED', `${race.name} has not started yet.`);
    }

    // One settlement per race at a time inside this process. The database guards against a second process.
    const queues = new Map();
    function inTurn(race, work) {
        const turn = (queues.get(race.slug) || Promise.resolve()).then(work, work);
        queues.set(race.slug, turn);
        const clear = () => { if (queues.get(race.slug) === turn) queues.delete(race.slug); };
        turn.then(clear, clear);
        return turn;
    }

    /** For somebody without picks: the lowest score of the round, and the penalty on top. */
    const missedWhy = missed => ({ lowest: missed - RULES.missedRoundPenalty, penalty: RULES.missedRoundPenalty });

    /** Compute and store every score of one race in a single transaction. */
    async function writeScores(race, outcome) {
        return db.transaction(async tx => {
            await requireOpenSeason(tx);
            if ((await statusOf(race, tx))?.status === 'completed') throw new AppError(409, 'ALREADY_SCORED', `${race.name} is already scored.`);
            const picks = await tx.all('SELECT player_id, picks FROM predictions WHERE season = ? AND race_slug = ?', [season, race.slug]);
            if (!picks.length) throw new AppError(409, 'NO_PICKS', `Nobody submitted picks for ${race.name}.`);
            const entrants = await tx.all(`SELECT e.player_id, e.joined_at, COALESCE(SUM(s.score), 0) AS total,
                    COALESCE(SUM(s.kind IN ${RACE_KINDS}), 0) AS races, COALESCE(SUM(s.kind = 'new_joiner'), 0) AS joined
                FROM entrants e LEFT JOIN score_entries s ON s.player_id = e.player_id AND s.season = e.season
                WHERE e.season = ? GROUP BY e.player_id`, [season]);

            const scored = new Map(picks.map(row => {
                const parsed = JSON.parse(row.picks);
                return [row.player_id, { picks: parsed, breakdown: scorePicks(parsed, outcome), why: explainScore(parsed, outcome) }];
            }));
            const missed = missedRoundScore([...scored.values()].map(item => item.breakdown.total));
            const established = entrants.filter(entrant => entrant.races > 0).map(entrant => entrant.total);
            const lastChance = Math.min(lockOf(race)?.lockTime.getTime() ?? Infinity, raceStart(race));
            const statements = [];
            const add = (playerId, kind, score, extra = {}) => statements.push({
                sql: 'INSERT INTO score_entries (season, player_id, kind, round, race_slug, race_name, score, picks, note, exact, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                args: [season, playerId, kind, race.round, race.slug, race.name, score, extra.picks ? JSON.stringify(extra.picks) : null, extra.note || null, extra.why?.exact || 0, extra.why ? JSON.stringify(extra.why) : null, timestamp()]
            });
            for (const entrant of entrants) {
                const entry = scored.get(entrant.player_id);
                // Nobody is penalized for a race they could no longer pick when they joined.
                if (!entry && Date.parse(entrant.joined_at) >= lastChance) continue;
                if (entry) add(entrant.player_id, 'prediction', entry.breakdown.total, { picks: entry.picks, why: entry.why });
                else add(entrant.player_id, 'no_submission', missed, { why: missedWhy(missed) });
                // Catch-up penalty: only for someone joining a league that has already scored a race.
                if (established.length && !entrant.races && !entrant.joined) {
                    add(entrant.player_id, 'new_joiner', newJoinerScore(established), { note: 'Joined mid-season' });
                }
            }
            await tx.batch(statements);
            await setStatus(tx, race, 'completed');
            return { players: statements.length, missed };
        });
    }

    /** `automatic` runs respect a decision an administrator made while they were waiting. */
    const finalizeRace = (race, { automatic = false } = {}) => inTurn(race, async () => {
        requireStarted(race);
        if (automatic && !(await pendingRaces()).some(item => item.slug === race.slug)) return { status: 'unchanged', message: `${race.name} no longer needs a score.` };
        await requireOpenSeason();
        const [row, picks] = await Promise.all([statusOf(race), db.get('SELECT COUNT(*) AS total FROM predictions WHERE season = ? AND race_slug = ?', [season, race.slug])]);
        if (row?.status === 'completed') throw new AppError(409, 'ALREADY_SCORED', `${race.name} is already scored.`);
        if (!picks.total) {
            await setStatus(db, race, 'skipped', 'Nobody submitted picks');
            return { status: 'skipped', message: `Nobody submitted picks for ${race.name}.` };
        }
        try {
            await writeScores(race, buildOutcome(await results.forScoring(race)));
        } catch (error) {
            // Never replaces "completed": another server may have scored the race meanwhile.
            await setStatus(db, race, 'failed', String(error.message).slice(0, 500)).catch(() => {});
            throw error;
        }
        onChange('race-scored');
        await announce(race).catch(error => log.warn(`[SCORING] ${race.name} was scored but not announced: ${error.message}`));
        await tellPlayers(race).catch(error => log.warn(`[SCORING] Players were not notified about ${race.name}: ${error.message}`));
        return { status: 'completed', message: `${race.name} is scored.` };
    });

    /** Every race that has started and still needs a score, not only the latest one. */
    async function pendingRaces() {
        const [races, rows] = await Promise.all([calendar.load(), db.all(`
            SELECT f.race_slug, f.status, EXISTS (SELECT 1 FROM predictions p WHERE p.season = f.season AND p.race_slug = f.race_slug) AS has_picks
            FROM finalizations f WHERE f.season = ?`, [season])]);
        const known = new Map(rows.map(row => [row.race_slug, row]));
        // A race skipped for lack of picks comes back when picks are imported.
        const waiting = row => !row || row.status === 'failed' || (row.status === 'skipped' && row.has_picks);
        return races.filter(race => raceStart(race) < now() && waiting(known.get(race.slug)));
    }

    async function settle(races, options) {
        const outcomes = [];
        for (const race of races) {
            const outcome = await finalizeRace(race, options).catch(error => {
                if (!(error instanceof AppError)) log.error('[SCORING]', error);
                return { status: 'failed', message: error instanceof AppError ? error.message : 'Unexpected error, see the server log.', waiting: error.code === 'RACE_NOT_FINISHED' };
            });
            outcomes.push({ round: race.round, name: race.name, ...outcome });
        }
        return outcomes;
    }

    /** Recalculate a scored race from its stored picks. Imported scores have no picks and never change. */
    const rescore = race => inTurn(race, async () => {
        await requireOpenSeason();
        if ((await statusOf(race))?.status !== 'completed') throw new AppError(409, 'NOT_SCORED', `${race.name} has not been scored yet.`);
        const outcome = buildOutcome(await results.refresh(race));
        const changes = await db.transaction(async tx => {
            const rows = await tx.all(`SELECT s.id, s.player_id, p.name, s.kind, s.score, s.picks FROM score_entries s JOIN players p ON p.id = s.player_id
                                       WHERE s.season = ? AND s.race_slug = ? AND s.kind IN ${RACE_KINDS}`, [season, race.slug]);
            if (!rows.some(row => row.kind === 'prediction')) throw new AppError(409, 'NO_PICKS', `${race.name} has no stored picks to score again.`);
            const next = new Map(rows.filter(row => row.kind !== 'no_submission')
                .map(row => [row.id, row.kind === 'prediction' ? scorePicks(JSON.parse(row.picks), outcome).total : row.score]));
            const missed = missedRoundScore([...next.values()]);
            const changed = rows.map(row => ({ ...row, after: next.get(row.id) ?? missed })).filter(row => row.after !== row.score);
            // The explanation follows the corrected result, also when the total stays the same.
            await tx.batch(rows.filter(row => row.kind !== 'imported').map(row => {
                const why = row.kind === 'prediction' ? explainScore(JSON.parse(row.picks), outcome) : missedWhy(missed);
                return { sql: 'UPDATE score_entries SET score = ?, exact = ?, detail = ? WHERE id = ?', args: [next.get(row.id) ?? missed, why.exact || 0, JSON.stringify(why), row.id] };
            }));
            return changed.map(row => ({ player_id: row.player_id, name: row.name, before: row.score, after: row.after }));
        });
        if (changes.length) {
            onChange('race-rescored');
            await announce(race, 'Corrected scores');
            await tellPlayers(race, new Set(changes.map(change => change.player_id))).catch(error => log.warn(`[SCORING] ${error.message}`));
        }
        return changes;
    });

    async function announce(race, title = 'Scores') {
        const result = await results.forScoring(race);
        const outcome = buildOutcome(result);
        const rows = await db.all(`SELECT s.player_id, p.name, s.kind, s.score, s.picks FROM score_entries s JOIN players p ON p.id = s.player_id
                                   WHERE s.season = ? AND s.race_slug = ? AND s.kind IN ${RACE_KINDS} ORDER BY s.score DESC, p.name`, [season, race.slug]);
        const totals = new Map((await league.standings()).map(row => [row.player_id, row.total_score]));
        const label = new Map([...result.race, ...(result.sprint || [])].map(row => [normalizeName(row.driver), row.driver]));
        const names = list => list.map(name => label.get(name)).join(', ') || 'none';
        const width = Math.min(24, Math.max(6, ...rows.map(row => plainText(row.name).length)));
        const lines = [
            `**${title}: ${race.name} (Round ${race.round})**`,
            `Race loser: ${names(outcome.raceLosers)}`,
            ...(outcome.hasSprint ? [`Sprint gainer: ${names(outcome.sprintGainers)}`, `Sprint loser: ${names(outcome.sprintLosers)}`] : []),
            '```', ` #  ${'Player'.padEnd(width)}  Round  Season`,
            ...rows.map((row, index) => `${String(index + 1).padStart(2)}  ${plainText(row.name).slice(0, width).padEnd(width)}  ${signed(row.score).padStart(5)}  ${String(totals.get(row.player_id) ?? '').padStart(6)}${row.kind === 'no_submission' ? '  no picks' : ''}`),
            '```'
        ];
        return discord.send(lines.join('\n'));
    }

    /** Everybody hears their own result. `corrected` limits it to players whose score changed. */
    async function tellPlayers(race, corrected = null) {
        const [devices, scores, table] = await Promise.all([
            push.devicesScoredIn(season, race.slug),
            db.all(`SELECT player_id, kind, score FROM score_entries WHERE season = ? AND race_slug = ? AND kind IN ${RACE_KINDS}`, [season, race.slug]),
            league.standings()
        ]);
        const score = new Map(scores.map(row => [row.player_id, row]));
        const standing = new Map(withPlaces(table).map(row => [row.player_id, row]));
        const waiting = devices.filter(device => !corrected || corrected.has(device.player_id));
        await Promise.all(Array.from({ length: 10 }, async () => {
            for (let device = waiting.shift(); device; device = waiting.shift()) {
                const { kind, score: points } = score.get(device.player_id);
                const { place, total_score: total } = standing.get(device.player_id);
                await push.sendTo([device], {
                    title: `${race.name}: ${corrected ? 'corrected to' : 'you scored'} ${signed(points)}`,
                    body: `${kind === 'no_submission' ? 'You did not submit picks. ' : ''}You are ${ordinal(place)} of ${table.length} with ${signed(total)}. Tap to see why.`,
                    url: `/#/standings/round/${race.slug}`, tag: `result-${race.slug}`
                });
            }
        }));
    }

    /** Pay the champion bonuses once and close the season. */
    async function closeSeason({ driverChampion, constructorChampion }, seasonData) {
        const driver = seasonData.teams.flatMap(team => team.drivers).find(item => normalizeName(item.name) === normalizeName(driverChampion))?.name;
        const team = seasonData.teams.find(item => normalizeTeam(item.name) === normalizeTeam(constructorChampion))?.name;
        if (!driver || !team) throw new AppError(400, 'INVALID_CHAMPION', 'Choose both champions from this season\'s grid.');
        const { seasonComplete, races } = await calendar.current();
        if (!seasonComplete) throw new AppError(409, 'SEASON_ACTIVE', 'The season is not over yet.');
        const open = await db.all("SELECT race_slug, status FROM finalizations WHERE season = ? AND status IN ('completed', 'skipped', 'dismissed')", [season]);
        const settled = new Set(open.map(row => row.race_slug));
        const waiting = races.filter(race => !settled.has(race.slug));
        if (waiting.length) throw new AppError(409, 'RACES_UNSETTLED', `Score or dismiss these races first: ${waiting.map(race => race.name).join(', ')}.`);

        await db.transaction(async tx => {
            const { rowsAffected } = await tx.run("UPDATE seasons SET status = 'closed', driver_champion = ?, constructor_champion = ?, closed_at = ? WHERE season = ? AND status = 'open'",
                [driver, team, timestamp(), season]);
            if (!rowsAffected) throw new AppError(409, 'SEASON_CLOSED', `The ${season} season is already closed.`);
            const picks = await tx.all('SELECT sp.player_id, sp.driver, sp.constructor FROM season_picks sp JOIN entrants e ON e.season = sp.season AND e.player_id = sp.player_id WHERE sp.season = ?', [season]);
            const award = (playerId, kind, score, note) => ({
                sql: 'INSERT INTO score_entries (season, player_id, kind, score, note, created_at) VALUES (?, ?, ?, ?, ?, ?)',
                args: [season, playerId, kind, score, note, timestamp()]
            });
            await tx.batch(picks.flatMap(row => [
                ...(normalizeName(row.driver) === normalizeName(driver) ? [award(row.player_id, 'driver_champion', RULES.driverChampion, driver)] : []),
                ...(normalizeTeam(row.constructor) === normalizeTeam(team) ? [award(row.player_id, 'constructor_champion', RULES.constructorChampion, team)] : [])
            ]));
            await tx.run(`UPDATE seasons SET winner_id = (SELECT e.player_id FROM entrants e JOIN players p ON p.id = e.player_id
                LEFT JOIN score_entries s ON s.player_id = e.player_id AND s.season = e.season WHERE e.season = ?
                GROUP BY e.player_id ORDER BY COALESCE(SUM(s.kind IN ${RACE_KINDS}), 0) > 0 DESC, COALESCE(SUM(s.score), 0) DESC, COALESCE(SUM(s.exact), 0) DESC, p.name COLLATE NOCASE LIMIT 1) WHERE season = ?`, [season, season]);
        });
        const table = withPlaces(await league.standings());
        const winners = table.filter(row => row.place === 1).map(row => row.name);
        const winner = new Intl.ListFormat('en').format(winners);
        onChange('season-closed');
        await discord.send([`**${season} season complete**`, `Champions: ${driver} and ${team}`,
            `${winners.length > 1 ? 'League winners, shared' : 'League winner'}: ${plainText(winner)}`, '```',
            ...table.map(row => `${String(row.place).padStart(2)}  ${plainText(row.name).slice(0, 24).padEnd(24)} ${String(row.total_score).padStart(6)}`), '```'].join('\n'));
        return { winner: winner || null };
    }

    return {
        requireStarted, finalizeRace, settle, pendingRaces, rescore, announce, closeSeason,

        /** Decide that a race will not count. */
        dismiss: race => inTurn(race, async () => {
            requireStarted(race);
            await requireOpenSeason();
            const { rowsAffected } = await setStatus(db, race, 'dismissed', 'Dismissed by an administrator');
            if (!rowsAffected) throw new AppError(409, 'ALREADY_SCORED', `${race.name} is already scored.`);
        }),

        async adjust(playerId, points, reason) {
            const value = Number(points);
            const note = String(reason || '').trim().slice(0, 200);
            if (!Number.isInteger(value) || !value || Math.abs(value) > 1000) throw new AppError(400, 'INVALID_ADJUSTMENT', 'Points must be a whole number between -1000 and 1000, not 0.');
            if (!note) throw new AppError(400, 'INVALID_ADJUSTMENT', 'Give a reason. Players can see it.');
            await db.transaction(async tx => {
                await requireOpenSeason(tx);
                await tx.run('INSERT INTO entrants (season, player_id, joined_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', [season, playerId, timestamp()]);
                // It counts from the latest scored race on, so that the places of earlier races stay as they were.
                await tx.run(`INSERT INTO score_entries (season, player_id, kind, round, score, note, created_at)
                              SELECT ?, ?, 'adjustment', (SELECT MAX(round) FROM score_entries WHERE season = ? AND race_slug IS NOT NULL), ?, ?, ?`, [season, playerId, season, value, note, timestamp()]);
            });
            onChange('adjustment');
        },

        async overview() {
            const [races, rows, counts] = await Promise.all([calendar.load(),
                db.all('SELECT race_slug, status, detail FROM finalizations WHERE season = ?', [season]),
                db.all('SELECT race_slug, COUNT(*) AS total FROM predictions WHERE season = ? GROUP BY race_slug', [season])]);
            const saved = new Map(rows.map(row => [row.race_slug, row]));
            const picks = new Map(counts.map(row => [row.race_slug, row.total]));
            return races.map(race => ({
                round: race.round, slug: race.slug, name: race.name, hasSprint: race.hasSprint, canReopen: calendar.canReopen(race), picks: picks.get(race.slug) || 0, detail: saved.get(race.slug)?.detail || null,
                status: saved.get(race.slug)?.status || (raceStart(race) < now() ? 'pending' : calendar.isLocked(race) ? 'locked' : 'open')
            }));
        }
    };
}

module.exports = { createScoring };
