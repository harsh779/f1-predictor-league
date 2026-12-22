'use strict';

const { AppError } = require('./errors');
const { normalizeName, normalizeTeam, validateClassification } = require('./rules');
const { raceStart, RACE_WINDOW_MS } = require('./calendar');

const FINAL = new Set(['Finalised', 'Ends']);

function findSession(sessions, name) {
    return sessions.find(session => normalizeName(session.meta?.session_name) === name) || null;
}

/**
 * Combine a race session with the qualifying session that set its grid.
 * A car number belongs to one driver for the season, while F1 has used more than
 * one spelling of the same name ("Andrea Kimi Antonelli"). So the number decides
 * who it is, and the name in the data is only used for substitutes.
 */
function classification(session, qualifying, driverByNumber = new Map()) {
    if (!session) return null;
    const grid = new Map((qualifying?.results || []).map(row => [String(row.driver_number), Number(row.position)]));
    // One source for the whole field. Next to official places, a car without one started
    // from the pit lane or not at all. Its Qualifying place now belongs to someone else.
    const official = (session.results || []).some(row => Number.isInteger(row.grid));
    return (session.results || []).map(row => {
        const driver = session.drivers?.[row.driver_number] || {};
        return {
            driver: driverByNumber.get(String(row.driver_number)) || driver.name || '', team: driver.team || '', position: Number(row.position),
            grid: official ? row.grid ?? 0 : grid.get(String(row.driver_number)) ?? null,
            out: Boolean(row.retired || row.stopped)
        };
    });
}

function createResults({ api, db, season, seasonData, now = Date.now }) {
    const driverByNumber = new Map(seasonData.teams.flatMap(team => team.drivers.map(driver => [String(driver.num), driver.name])));
    const field = {
        fieldSize: seasonData.teams.reduce((count, team) => count + team.drivers.length, 0),
        teamCount: seasonData.teams.length
    };

    function check(race, { race: rows, sprint }) {
        const problem = validateClassification(rows, 'Race', field)
            || (race.hasSprint && !sprint ? 'Sprint: result is missing' : null)
            || (sprint ? validateClassification(sprint, 'Sprint', field) : null);
        if (problem) throw new AppError(409, 'RESULT_INCOMPLETE', `${race.name}: ${problem}.`);
    }

    async function save(race, result, source) {
        await db.run(`INSERT INTO race_results (season, race_slug, source, race, sprint, saved_at) VALUES (?, ?, ?, ?, ?, ?)
                      ON CONFLICT(season, race_slug) DO UPDATE SET source = excluded.source, race = excluded.race,
                          sprint = excluded.sprint, saved_at = excluded.saved_at`,
        [season, race.slug, source, JSON.stringify(result.race), result.sprint ? JSON.stringify(result.sprint) : null, new Date(now()).toISOString()]);
        return result;
    }

    async function fetchFromApi(race) {
        const weekend = await api.readFresh(`/results/race/${encodeURIComponent(race.slug)}?season=${season}`, 15_000).catch(error => {
            if (error.code === 'NOT_FOUND') throw new AppError(409, 'RESULT_INCOMPLETE', `${race.name}: no result is available yet.`);
            throw error;
        });
        // The answer must be about the race that was asked for.
        if (weekend.slug !== race.slug || Number(weekend.season) !== season) {
            throw new AppError(502, 'WRONG_RACE', `The F1 data service answered with a different race for ${race.name}.`);
        }
        const sessions = weekend.sessions || [];
        for (const name of ['race', ...(race.hasSprint ? ['sprint'] : [])]) {
            // Results saved before the data service recorded a status carry none. They are only used long after the race.
            const status = findSession(sessions, name)?.meta?.session_status;
            if (status && !FINAL.has(status)) throw new AppError(409, 'RESULT_NOT_FINAL', `${race.name}: the ${name} result is not final yet (${status}).`);
        }
        return {
            race: classification(findSession(sessions, 'race'), findSession(sessions, 'qualifying'), driverByNumber),
            sprint: classification(findSession(sessions, 'sprint'), findSession(sessions, 'sprint qualifying'), driverByNumber)
        };
    }

    /** Before the four-hour mark only a session that F1 itself marked final may be scored. */
    async function assertRaceIsOver(race) {
        if (now() >= raceStart(race) + RACE_WINDOW_MS) return;
        if (now() < raceStart(race)) throw new AppError(409, 'RACE_NOT_FINISHED', `${race.name} has not started yet.`);
        const { session } = await api.readFresh('/status', 8000);
        const startsAt = Date.parse(String(session?.StartDate || '').slice(0, 10));
        const sameWeekend = Math.abs(startsAt - raceStart(race)) < 36 * 60 * 60 * 1000;
        if (normalizeName(session?.Name) !== 'race' || session?.SessionStatus !== 'Finalised' || !sameWeekend) {
            throw new AppError(409, 'RACE_NOT_FINISHED', `${race.name} has not been confirmed as finished.`);
        }
    }

    return {
        /** The stored result, or a checked result from the API which is then stored for good. */
        async forScoring(race) {
            const saved = await db.get('SELECT race, sprint FROM race_results WHERE season = ? AND race_slug = ?', [season, race.slug]);
            if (saved) return { race: JSON.parse(saved.race), sprint: saved.sprint ? JSON.parse(saved.sprint) : null };
            await assertRaceIsOver(race);
            const result = await fetchFromApi(race);
            check(race, result);
            return save(race, result, 'api');
        },
        /** For re-scoring: ask the API again (penalties change results) unless an administrator entered the result. */
        async refresh(race) {
            const saved = await db.get("SELECT 1 AS found FROM race_results WHERE season = ? AND race_slug = ? AND source = 'admin'", [season, race.slug]);
            if (saved) return this.forScoring(race);
            const result = await fetchFromApi(race);
            check(race, result);
            return save(race, result, 'api');
        },
        /** An administrator's result replaces whatever is stored. */
        async saveManual(race, input) {
            if (now() < raceStart(race)) throw new AppError(409, 'RACE_NOT_FINISHED', `${race.name} has not started yet.`);
            const teamOf = new Map(seasonData.teams.flatMap(team => team.drivers.map(driver => [normalizeName(driver.name), team.name])));
            const parse = rows => (Array.isArray(rows) ? rows.map(row => ({
                driver: String(row?.driver || '').trim(),
                team: String(row?.team || teamOf.get(normalizeName(row?.driver)) || '').trim(),
                position: Number(row?.position), grid: row?.grid === '' || row?.grid == null ? null : Number(row.grid), out: Boolean(row?.retired)
            })) : null);
            const result = { race: parse(input.results) || [], sprint: race.hasSprint ? parse(input.sprint) : null };
            const known = new Set(seasonData.teams.map(team => normalizeTeam(team.name)));
            const stranger = [...result.race, ...(result.sprint || [])].find(row => !known.has(normalizeTeam(row.team)));
            if (stranger) throw new AppError(400, 'INVALID_RESULT', `Unknown team "${stranger.team}" for ${stranger.driver || 'a driver'}.`);
            check(race, result);
            return save(race, result, 'admin');
        }
    };
}

module.exports = { createResults, classification };
