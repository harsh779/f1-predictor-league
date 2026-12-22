'use strict';

const RETRY_PAUSE_MS = 10_000;
const MAX_ENTRIES = 300;

/**
 * One shared answer per key for every visitor. Concurrent callers wait for the
 * same request, a failed refresh falls back to the last good answer, and after a
 * failure the source gets a short rest instead of a request per visitor.
 *
 * ttlMs: how long an answer is current.
 * backgroundMs: up to this age an old answer is returned at once while a new one loads.
 * restMs: how long to leave the source alone after a failure.
 * staleMs: up to this age an old answer replaces a failed refresh.
 */
function createSharedCache({ now = Date.now, retryPauseMs = RETRY_PAUSE_MS, maxEntries = MAX_ENTRIES } = {}) {
    const entries = new Map();

    function trim() {
        for (const [key, entry] of entries) {
            if (entries.size <= maxEntries) return;
            if (!entry.pending) entries.delete(key);
        }
    }

    function refresh(key, entry, load) {
        entry.pending ||= Promise.resolve().then(load).then(value => {
            Object.assign(entry, { value, at: now(), error: null });
        }, error => {
            Object.assign(entry, { error, failedAt: now() });
            throw error;
        }).finally(() => {
            entry.pending = null;
            trim();
        });
        return entry.pending;
    }

    async function get(key, { ttlMs, staleMs = 0, backgroundMs = 0, restMs = retryPauseMs }, load) {
        const entry = entries.get(key) || { value: undefined, at: -Infinity, pending: null, error: null, failedAt: -Infinity };
        entries.delete(key);
        entries.set(key, entry); // most recently used goes last
        const age = now() - entry.at;
        const answer = stale => ({ value: entry.value, stale, at: entry.at });
        if (age < ttlMs) return answer(false);

        const resting = entry.error && now() - entry.failedAt < restMs;
        if (age < backgroundMs) {
            if (!resting) refresh(key, entry, load).catch(() => {});
            return answer(true);
        }
        try {
            if (resting) throw entry.error;
            await refresh(key, entry, load);
            return answer(false);
        } catch (error) {
            if (now() - entry.at < staleMs) return answer(true);
            throw error;
        }
    }

    return { get, clear: () => entries.clear(), size: () => entries.size };
}

module.exports = { createSharedCache };
