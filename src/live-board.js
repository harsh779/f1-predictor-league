'use strict';

/**
 * The live board as it travels to viewers. Everyone watching asks every five seconds and free hosting
 * counts every byte, so the board carries only what the Live screen shows, and a viewer who still has
 * a recent version gets only the values that changed since then.
 */
const crypto = require('crypto');
const zlib = require('zlib');

const KEPT_VERSIONS = 15; // about a minute of boards
const TIMING = ['driver_number', 'name', 'acronym', 'team_colour', 'position', 'in_pit', 'retired', 'gap_to_leader', 'interval', 'laps_completed',
    'last_lap_time', 'last_lap_personal_best', 'last_lap_overall_best', 'best_lap_time', 'tyre_compound', 'tyre_laps'];

const list = value => (Array.isArray(value) ? value.filter(Boolean) : []);
/** Empty and false values are left out: the screen treats a missing value the same way. */
const pick = (row, fields) => Object.fromEntries(fields.filter(field => row[field] !== null && row[field] !== undefined && row[field] !== false).map(field => [field, row[field]]));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function leanSections({ timing, raceControl, pits, radio }) {
    return {
        timing: { drivers: list(timing?.drivers).map(row => ({ ...pick(row, TIMING), sectors: (row.sectors || []).map(sector => pick(sector || {}, ['value', 'personal_best', 'overall_best'])) })) },
        raceControl: list(raceControl).slice(0, 25).map(message => pick(message, ['Utc', 'Lap', 'Message'])),
        pits: { drivers: list(pits?.drivers).filter(driver => driver.total_stops > 0).map(driver => ({
            ...pick(driver, ['driver_number', 'name', 'acronym', 'total_stops']), pit_stops: list(driver.pit_stops).map(stop => pick(stop, ['stop_number', 'lap', 'compound']))
        })) },
        teamRadio: { messages: list(radio).map(message => pick(message, ['driver_number', 'name', 'acronym', 'timestamp', 'text', 'audio_url'])) }
    };
}

/** What turns `from` into `to`. Every driver is listed, so the order is always complete. public/js/screens/live.js puts it together. */
function difference(from, to) {
    const { timing, ...sections } = to;
    const patch = Object.fromEntries(Object.entries(sections).filter(([key, value]) => !same(value, from[key])));
    if (!same(timing, from.timing)) {
        const before = new Map(from.timing.drivers.map(row => [row.driver_number, row]));
        patch.timing = { drivers: timing.drivers.map(row => {
            const old = before.get(row.driver_number) || {};
            const changed = Object.entries(row).filter(([field, value]) => field === 'driver_number' || !same(value, old[field]));
            const gone = Object.keys(old).filter(field => !(field in row)).map(field => [field, null]);
            return Object.fromEntries([...changed, ...gone]);
        }) };
    }
    return { ...patch, base: from.version };
}

function createBoardEncoder() {
    // A restart starts a new series, so a version from before it is never mistaken for a current one.
    const series = crypto.randomBytes(3).toString('hex');
    const kept = new Map(); // version → { board, texts }
    const versions = new WeakMap();
    let count = 0;

    function remember(board) {
        if (!versions.has(board)) {
            const version = `${series}-${count += 1}`;
            versions.set(board, { board: { version, ...board }, texts: new Map() });
            kept.set(version, versions.get(board).board);
            if (kept.size > KEPT_VERSIONS) kept.delete(kept.keys().next().value);
        }
        return versions.get(board);
    }

    /** The answer as bytes. Made once per board and form, however many people are watching. */
    return function encode(source, { have, gzip }) {
        const { board, texts } = remember(source);
        const base = kept.get(have);
        const form = `${base ? have : 'full'}${gzip ? '+gzip' : ''}`;
        if (!texts.has(form)) {
            const text = JSON.stringify(base ? difference(base, board) : board);
            texts.set(form, gzip ? zlib.gzipSync(text) : Buffer.from(text));
        }
        return texts.get(form);
    };
}

module.exports = { leanSections, createBoardEncoder };
