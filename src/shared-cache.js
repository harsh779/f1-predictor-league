'use strict';

/**
 * One shared answer per key for every visitor: concurrent callers wait for the
 * same request, and a failed refresh falls back to the last good answer.
 */
function createSharedCache({ now = Date.now } = {}) {
    const entries = new Map();

    async function get(key, { ttlMs, staleMs = 0 }, load) {
        let entry = entries.get(key);
        if (!entry) entries.set(key, entry = { value: undefined, at: -Infinity, pending: null });
        if (now() - entry.at < ttlMs) return { value: entry.value, stale: false, at: entry.at };
        if (!entry.pending) {
            entry.pending = Promise.resolve().then(load)
                .then(value => { entry.value = value; entry.at = now(); })
                .finally(() => { entry.pending = null; });
        }
        try {
            await entry.pending;
            return { value: entry.value, stale: false, at: entry.at };
        } catch (error) {
            if (now() - entry.at < staleMs) return { value: entry.value, stale: true, at: entry.at };
            throw error;
        }
    }

    return { get, clear: () => entries.clear() };
}

module.exports = { createSharedCache };
