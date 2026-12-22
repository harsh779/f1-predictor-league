'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { version: release } = require('../package.json');

/** Changes whenever any public file changes, so installed apps always notice an update. */
function buildVersion(dir = path.join(__dirname, '..', 'public')) {
    const hash = crypto.createHash('sha256');
    for (const name of fs.readdirSync(dir, { recursive: true }).map(String).sort()) {
        const file = path.join(dir, name);
        if (fs.statSync(file).isFile()) hash.update(name).update(fs.readFileSync(file));
    }
    return `${release}-${hash.digest('hex').slice(0, 8)}`;
}

function loadSeasonFile(season) {
    const file = path.join(__dirname, 'data', 'seasons', `${season}.json`);
    if (!fs.existsSync(file)) {
        throw new Error(`No driver and team list for season ${season}. Create src/data/seasons/${season}.json (copy the previous season's file and update it).`);
    }
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    const drivers = data.teams.flatMap(team => team.drivers.map(driver => driver.name));
    if (data.season !== season) throw new Error(`${file} says season ${data.season}, expected ${season}`);
    if (!data.teams.length || data.teams.some(team => team.drivers.length !== 2)) throw new Error(`${file}: every team needs exactly two drivers`);
    if (new Set(drivers).size !== drivers.length) throw new Error(`${file}: duplicate driver`);
    const numbers = data.teams.flatMap(team => team.drivers.map(driver => driver.num));
    if (numbers.some(number => !Number.isInteger(number)) || new Set(numbers).size !== numbers.length) throw new Error(`${file}: every driver needs their own car number`);
    return data;
}

function loadConfig(env = process.env) {
    const port = Number(env.PORT || 3000);
    const appUrl = (env.APP_URL || `http://localhost:${port}`).replace(/\/+$/, '');
    // A public https address is production even when NODE_ENV was forgotten.
    const production = env.NODE_ENV === 'production' || appUrl.startsWith('https://');
    if (production && !env.JWT_SECRET) throw new Error('JWT_SECRET must be set in production');
    if (production && !env.F1_TIMING_API) throw new Error('F1_TIMING_API must be set in production');
    // Without this, picks would go to a local file that disappears at the next deploy.
    if (production && !env.TURSO_DATABASE_URL) throw new Error('TURSO_DATABASE_URL must be set in production');
    if (Boolean(env.TURSO_BACKUP_DATABASE_URL) !== Boolean(env.TURSO_BACKUP_AUTH_TOKEN)) {
        throw new Error('Set both TURSO_BACKUP_DATABASE_URL and TURSO_BACKUP_AUTH_TOKEN, or neither');
    }
    const season = Number(env.F1_SEASON || 2026);
    // "embedded" runs f1-live-api inside this service, reachable only from this machine.
    const embedded = env.F1_TIMING_API === 'embedded';
    const embeddedPort = Number(env.DATA_SERVICE_PORT || 4100);
    if (embedded && embeddedPort === port) throw new Error('DATA_SERVICE_PORT must differ from PORT');
    return {
        version: buildVersion(),
        port,
        appUrl,
        production,
        season,
        seasonData: loadSeasonFile(season),
        jwtSecret: env.JWT_SECRET || 'local-development-only',
        timingApi: embedded
            ? { embedded, url: `http://127.0.0.1:${embeddedPort}`, key: env.F1_TIMING_API_KEY || crypto.randomBytes(24).toString('hex') }
            : { embedded, url: (env.F1_TIMING_API || 'http://localhost:4100').replace(/\/+$/, ''), key: env.F1_TIMING_API_KEY || '' },
        database: {
            url: env.TURSO_DATABASE_URL || `file:${path.resolve(__dirname, '..', 'local-preview.db')}`,
            authToken: env.TURSO_AUTH_TOKEN
        },
        backup: env.TURSO_BACKUP_DATABASE_URL ? { url: env.TURSO_BACKUP_DATABASE_URL, authToken: env.TURSO_BACKUP_AUTH_TOKEN } : null,
        google: { clientId: env.GOOGLE_CLIENT_ID || '', clientSecret: env.GOOGLE_CLIENT_SECRET || '' },
        discordWebhook: env.DISCORD_WEBHOOK || '',
        adminAuthIds: new Set((env.ADMIN_AUTH_IDS || '').split(',').map(id => id.trim()).filter(Boolean)),
        devLogin: !production && env.ENABLE_LOCAL_AUTH === '1'
    };
}

module.exports = { loadConfig, loadSeasonFile, buildVersion };
