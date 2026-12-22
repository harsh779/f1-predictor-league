'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

/** The f1-live-api folder: an explicit path, the installed package, or a checkout beside this one. */
function findDataService(env = process.env) {
    const candidates = [env.F1_LIVE_API_DIR, path.join(__dirname, '..', 'node_modules', 'f1-live-api'), path.join(__dirname, '..', '..', 'f1-live-api')];
    const dir = candidates.find(candidate => candidate && fs.existsSync(path.join(candidate, 'src', 'index.js')));
    if (!dir) throw new Error('F1_TIMING_API is "embedded", but f1-live-api was not found. Install it, or set F1_LIVE_API_DIR.');
    return dir;
}

/** Only what the data service needs. The app's own secrets stay in the app. */
function childEnv(config, env) {
    const passed = ['PATH', 'HOME', 'NODE_ENV', 'NODE_OPTIONS', 'TZ', 'DATA_DIR', 'F1_PROXY_URL', 'F1_LIVE_ORIGIN', 'F1_SITE_ORIGIN', 'TEST_CLOCK_FILE'];
    const own = Boolean(env.DATA_SERVICE_DATABASE_URL);
    return {
        ...Object.fromEntries(passed.filter(key => env[key]).map(key => [key, env[key]])),
        PORT: new URL(config.timingApi.url).port,
        HOST: '127.0.0.1',
        API_KEYS: config.timingApi.key,
        F1_SEASON: String(config.season),
        // The tables of both services have different names, so one database can hold both.
        TURSO_DATABASE_URL: (own ? env.DATA_SERVICE_DATABASE_URL : env.TURSO_DATABASE_URL) || '',
        TURSO_AUTH_TOKEN: (own ? env.DATA_SERVICE_AUTH_TOKEN : env.TURSO_AUTH_TOKEN) || ''
    };
}

/**
 * Runs f1-live-api as a child process, so one free hosting service can hold both.
 * A crash of the data service never stops the app: it is started again, and the
 * app keeps answering from its own copies in the meantime.
 */
function startDataService(config, { env = process.env, log = console, minWaitMs = 1000, maxWaitMs = 60_000, stableMs = 60_000 } = {}) {
    const dir = findDataService(env);
    let child = null;
    let timer = null;
    let stopping = false;
    let wait = minWaitMs;

    function start() {
        const startedAt = Date.now();
        child = spawn(process.execPath, ['src/index.js'], { cwd: dir, env: childEnv(config, env), stdio: ['ignore', 'inherit', 'inherit'] });
        child.once('error', error => log.error(`[DATA SERVICE] ${error.message}`));
        child.once('close', (code, signal) => {
            child = null;
            if (stopping) return;
            if (Date.now() - startedAt >= stableMs) wait = minWaitMs;
            log.error(`[DATA SERVICE] Stopped (${signal || code}). Starting again in ${wait / 1000} s.`);
            timer = setTimeout(start, wait);
            wait = Math.min(wait * 2, maxWaitMs);
        });
    }
    start();

    return {
        get pid() { return child?.pid; },
        /** Lets the data service save its state before the host stops everything. */
        async stop(limitMs = 6000) {
            stopping = true;
            clearTimeout(timer);
            if (!child) return;
            const current = child;
            const closed = new Promise(resolve => current.once('close', resolve));
            current.kill('SIGTERM');
            const kill = setTimeout(() => current.kill('SIGKILL'), limitMs);
            await closed;
            clearTimeout(kill);
        }
    };
}

module.exports = { startDataService, findDataService, childEnv };
