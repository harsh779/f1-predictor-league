'use strict';

const axios = require('axios');
const { AppError } = require('./errors');
const { createSharedCache } = require('./shared-cache');

const HOUR = 60 * 60 * 1000;

/** The only client for f1-live-api. Every read goes through the shared cache. */
function createTimingApi({ url, key }, { http = axios, now } = {}) {
    const cache = createSharedCache({ now });
    const headers = key ? { 'x-api-key': key } : {};

    async function fetchJson(path, timeout = 10_000) {
        try {
            const { data } = await http.get(url + path, { headers, timeout });
            if (data === null || typeof data !== 'object') throw new Error('response was not JSON');
            return data;
        } catch (error) {
            const status = error.response?.status;
            if (status === 404) throw new AppError(404, 'NOT_FOUND', error.response.data?.error || 'Not found');
            throw new AppError(502, 'TIMING_API_UNAVAILABLE', `The F1 data service is unavailable${status ? ` (HTTP ${status})` : ''}.`);
        }
    }

    return {
        /**
         * Cached read: returns { value, stale, at }. `accept` checks and converts an answer
         * before it is kept, so a bad answer counts as a failure and never replaces a good one.
         */
        read: (path, { ttlMs, staleMs = HOUR, backgroundMs, restMs, timeout, accept = answer => answer } = { ttlMs: 30_000 }) =>
            cache.get(path, { ttlMs, staleMs, backgroundMs, restMs }, async () => accept(await fetchJson(path, timeout))),
        /** Uncached read for scoring decisions, which must never use an old answer. */
        readFresh: fetchJson,
        openFile: path => http.get(url + path, { headers, responseType: 'arraybuffer', timeout: 60_000 }).then(response => Buffer.from(response.data), error => {
            throw error.response?.status === 404 ? new AppError(404, 'NOT_FOUND', 'That file does not exist.') : new AppError(502, 'TIMING_API_UNAVAILABLE', 'The F1 data service is unavailable.');
        }),
        openStream: (path, signal) => http.get(url + path, {
            headers: { ...headers, Accept: 'text/event-stream' }, responseType: 'stream', timeout: 0, signal
        }).then(response => response.data)
    };
}

module.exports = { createTimingApi };
