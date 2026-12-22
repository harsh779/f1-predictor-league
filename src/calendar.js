'use strict';

const { AppError } = require('./errors');
const { RULES } = require('./rules');

const HOUR = 60 * 60 * 1000;
const RACE_WINDOW_MS = 4 * HOUR;
const SESSIONS = [
    ['fp1', 'Practice 1'], ['fp2', 'Practice 2'], ['fp3', 'Practice 3'],
    ['sprintQuali', 'Sprint Qualifying'], ['sprint', 'Sprint'], ['quali', 'Qualifying'], ['race', 'Race']
];

function normalizeRace(raw) {
    const from = raw.sessions || {};
    const sessions = {
        fp1: from.fp1 || null, fp2: from.fp2 || null, fp3: from.fp3 || null,
        sprintQuali: from.sprint_qualifying || null, sprint: from.sprint || null,
        quali: from.qualifying || null, race: from.race || null
    };
    const track = raw.track;
    return {
        slug: raw.slug, round: Number(raw.round), name: raw.name, hasSprint: Boolean(raw.hasSprint),
        circuit: raw.circuit || null, city: raw.city || null, country: raw.country || null,
        countryCode: raw.country_code ? String(raw.country_code).toLowerCase() : null,
        lat: raw.lat ?? null, lon: raw.lon ?? null, date: sessions.race, sessions,
        trackDetails: track ? {
            length: track.length_km ? `${track.length_km} km` : null, laps: track.laps ?? null, corners: track.corners ?? null,
            firstGP: track.first_gp ?? null, record: track.lap_record ?? null
        } : null
    };
}

/** Returns a reason the calendar cannot be trusted, or null. */
function calendarProblem(races, season) {
    if (!races.length) return 'it is empty';
    if (races.some(race => !race.slug || !race.name || Number.isNaN(Date.parse(race.sessions.race)))) return 'a race has no identity or start time';
    if (new Set(races.map(race => race.slug)).size !== races.length) return 'a race appears twice';
    if (races.some(race => !race.sessions.quali || Boolean(race.sessions.sprint) !== Boolean(race.sessions.sprintQuali))) return 'a race has no Qualifying time';
    if (races.some((race, index) => race.round !== index + 1)) return 'round numbers are not consecutive';
    if (races.some(race => new Date(race.sessions.race).getUTCFullYear() !== season)) return `it is not the ${season} calendar`;
    return null;
}

function lockOf(race) {
    const key = race.hasSprint && race.sessions.sprintQuali ? 'sprintQuali' : 'quali';
    if (!race.sessions[key]) return race.lockedAt ? { key, label: 'Qualifying', startsAt: new Date(race.lockedAt), planned: null, lockTime: new Date(race.lockedAt) } : null;
    const startsAt = new Date(race.sessions[key]);
    const planned = new Date(startsAt.getTime() - RULES.lockMinutes * 60_000);
    const lockTime = race.lockedAt && Date.parse(race.lockedAt) < planned.getTime() ? new Date(race.lockedAt) : planned;
    return { key, label: SESSIONS.find(([id]) => id === key)[1], startsAt, planned, lockTime };
}

const raceStart = race => Date.parse(race.sessions.race);

function nextSessionOf(race, now) {
    return SESSIONS.map(([key, label]) => ({ key, label, time: race.sessions[key] }))
        .filter(session => session.time && Date.parse(session.time) > now)
        .sort((a, b) => Date.parse(a.time) - Date.parse(b.time))[0] || null;
}

/**
 * Picks lock once. If F1 moves Qualifying after the lock, everyone's picks have
 * already been shown, so the race stays locked at the time that was first
 * reached. Only an administrator can open it again.
 */
function createLocks({ db, season, now }) {
    let recorded = null;
    return {
        async apply(races) {
            recorded ||= new Map((await db.all('SELECT race_slug, locked_at FROM race_locks WHERE season = ?', [season])).map(row => [row.race_slug, row.locked_at]));
            for (const race of races) {
                const lock = lockOf(race);
                if (!recorded.has(race.slug) && lock && now() >= lock.lockTime.getTime()) {
                    const at = lock.lockTime.toISOString();
                    await db.run('INSERT INTO race_locks (season, race_slug, locked_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', [season, race.slug, at]);
                    recorded.set(race.slug, at);
                }
            }
            return races.map(race => (recorded.has(race.slug) ? { ...race, lockedAt: recorded.get(race.slug) } : race));
        },
        async release(race) {
            await db.run('DELETE FROM race_locks WHERE season = ? AND race_slug = ?', [season, race.slug]);
            recorded?.delete(race.slug);
        }
    };
}

function createCalendar({ api, db, season, now = Date.now, log = console }) {
    const locks = createLocks({ db, season, now });
    const metaKey = `calendar_${season}`;
    let lastSaved = null;

    const load = async () => locks.apply(await read());

    function accept(answer) {
        const races = (Array.isArray(answer) ? answer : []).map(normalizeRace).sort((a, b) => a.round - b.round);
        const problem = calendarProblem(races, season);
        if (problem) throw new Error(`Calendar rejected: ${problem}`);
        return races;
    }

    async function read() {
        try {
            const { value: races } = await api.read('/calendar', { ttlMs: 60_000, backgroundMs: 24 * HOUR, staleMs: 24 * HOUR, accept });
            const text = JSON.stringify(races);
            if (text !== lastSaved) {
                await db.run('INSERT INTO f1_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [metaKey, text]);
                lastSaved = text;
            }
            return races;
        } catch (error) {
            const saved = await db.get('SELECT value FROM f1_meta WHERE key = ?', [metaKey]);
            if (saved) return JSON.parse(saved.value);
            log.warn(`[CAL] ${error.message}`);
            throw new AppError(503, 'CALENDAR_UNAVAILABLE', 'The race calendar is unavailable right now. Please try again shortly.');
        }
    }

    /** The race weekend people are playing now, or the last race once the season is over. */
    async function current() {
        const races = await load();
        const race = races.find(item => raceStart(item) + RACE_WINDOW_MS > now());
        return { race: race || races[races.length - 1], seasonComplete: !race, races };
    }

    return {
        load,
        current,
        isLocked(race, at = now()) {
            const lock = lockOf(race);
            return !lock || at >= lock.lockTime.getTime();
        },
        /** Accept picks again until the new lock. An administrator's decision, for a session F1 moved. */
        async reopen(race) {
            const lock = lockOf(race);
            if (!race.lockedAt || !lock?.planned || now() >= lock.planned.getTime()) {
                throw new AppError(409, 'CANNOT_REOPEN', `${race.name}: picks can only be opened again when the session that locks them was moved to a later time.`);
            }
            await locks.release(race);
        },
        canReopen(race) {
            const lock = lockOf(race);
            return Boolean(race.lockedAt && lock?.planned && now() < lock.planned.getTime());
        },
        async bySlug(slug) {
            return (await load()).find(race => race.slug === slug) || null;
        },
        async byRound(round) {
            const number = Number(String(round).replace(/^R/i, ''));
            return (await load()).find(race => race.round === number) || null;
        },
        async seasonLock() {
            return lockOf((await load())[0]);
        }
    };
}

module.exports = { createCalendar, normalizeRace, calendarProblem, lockOf, nextSessionOf, raceStart, RACE_WINDOW_MS };
