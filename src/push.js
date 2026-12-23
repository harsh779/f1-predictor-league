'use strict';

const webpush = require('web-push');
const { AppError } = require('./errors');

const KEYS = 'push_keys';
const DEVICES_PER_PLAYER = 10;
const AT_ONCE = 10;
/** The push services of Chrome and Android, Safari and iPhone, Firefox, and Edge. The app never sends to any other address. */
const SERVICES = /^(?:[\w-]+\.)*(?:googleapis\.com|google\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/;

/** Notifications on phones and computers (Web Push). It works without an app store and without an account anywhere. */
function createPush({ db, config, players, send = webpush.sendNotification, log = console, now = Date.now }) {
    // The push services want an address of who sends.
    const subject = config.appUrl.startsWith('https://') ? config.appUrl : 'mailto:local@example.test';
    let keys = null;

    /** Made once and kept: with new keys every device would have to subscribe again. */
    async function loadKeys() {
        if (!keys) {
            await db.run('INSERT INTO f1_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING', [KEYS, JSON.stringify(webpush.generateVAPIDKeys())]);
            keys = JSON.parse((await db.get('SELECT value FROM f1_meta WHERE key = ?', [KEYS])).value);
        }
        return keys;
    }

    async function subscribe(playerId, subscription) {
        const { endpoint, keys: { p256dh, auth } = {} } = subscription || {};
        let url;
        try { url = new URL(endpoint); } catch { url = null; }
        const valid = url && url.protocol === 'https:' && !url.port && SERVICES.test(url.hostname) && endpoint.length <= 1000
            && /^[\w-]{80,100}={0,2}$/.test(p256dh || '') && /^[\w-]{16,30}={0,2}$/.test(auth || '');
        if (!valid) throw new AppError(400, 'INVALID_SUBSCRIPTION', 'This browser sent an unusable notification address.');
        // Devices tell their address at every start. Nearly always it is the known one.
        const known = await db.cached.get('SELECT player_id, p256dh, auth FROM push_subscriptions WHERE endpoint = ?', [endpoint]);
        if (known?.player_id === playerId && known.p256dh === p256dh && known.auth === auth) return;
        // A shared device belongs to whoever signed in last.
        await db.run(`INSERT INTO push_subscriptions (endpoint, player_id, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?)
                      ON CONFLICT(endpoint) DO UPDATE SET player_id = excluded.player_id, p256dh = excluded.p256dh, auth = excluded.auth`,
        [endpoint, playerId, p256dh, auth, new Date(now()).toISOString()]);
        await db.run(`DELETE FROM push_subscriptions WHERE player_id = ? AND endpoint NOT IN
                      (SELECT endpoint FROM push_subscriptions WHERE player_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?)`, [playerId, playerId, DEVICES_PER_PLAYER]);
    }
    const unsubscribe = (playerId, endpoint) => db.run('DELETE FROM push_subscriptions WHERE endpoint = ? AND player_id = ?', [String(endpoint || ''), playerId]);

    async function deliver(device, body, options) {
        const target = { endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } };
        for (let attempt = 1; ; attempt += 1) {
            try { await send(target, body, options); return 'sent'; } catch (error) {
                // The person removed the app or turned notifications off.
                if (error.statusCode === 404 || error.statusCode === 410) {
                    await db.run('DELETE FROM push_subscriptions WHERE endpoint = ?', [device.endpoint]);
                    return 'gone';
                }
                const temporary = !error.statusCode || error.statusCode === 429 || error.statusCode >= 500;
                if (!temporary || attempt === 2) { log.warn(`[PUSH] Not delivered: ${error.statusCode || error.message}`); return 'failed'; }
            }
        }
    }

    /** `message` is {title, body, url, tag}. A newer message with the same tag replaces the older one on the device. */
    async function sendTo(devices, message, { ttlSeconds = 24 * 60 * 60, urgent = false } = {}) {
        const { publicKey, privateKey } = await loadKeys();
        const options = { vapidDetails: { subject, publicKey, privateKey }, TTL: Math.max(60, Math.floor(ttlSeconds)), urgency: urgent ? 'high' : 'normal', timeout: 10_000 };
        const counts = { sent: 0, gone: 0, failed: 0 };
        const waiting = [...devices];
        await Promise.all(Array.from({ length: AT_ONCE }, async () => {
            while (waiting.length) counts[await deliver(waiting.shift(), JSON.stringify(message), options)] += 1;
        }));
        return counts;
    }

    return {
        publicKey: async () => (await loadKeys()).publicKey,
        subscribe, unsubscribe, sendTo,
        devicesOf: (playerId, endpoint) => db.all('SELECT * FROM push_subscriptions WHERE player_id = ? AND (? IS NULL OR endpoint = ?)', [playerId, endpoint || null, endpoint || null]),
        /** Devices of this season's players without submitted picks for a race. A draft does not count. */
        devicesWithoutPicks: (season, slug) => db.all(`SELECT d.* FROM push_subscriptions d JOIN entrants e ON e.player_id = d.player_id AND e.season = ? WHERE NOT EXISTS
            (SELECT 1 FROM predictions p WHERE p.season = e.season AND p.race_slug = ? AND p.player_id = d.player_id)`, [season, slug]),
        devicesScoredIn: (season, slug) => db.all(`SELECT * FROM push_subscriptions WHERE player_id IN
            (SELECT player_id FROM score_entries WHERE season = ? AND race_slug = ? AND kind IN ('prediction', 'imported', 'no_submission'))`, [season, slug]),
        async adminDevices() {
            const rows = await db.all('SELECT d.*, p.auth_id, p.is_admin FROM push_subscriptions d JOIN players p ON p.id = d.player_id');
            return rows.filter(row => players.isAdmin(row));
        }
    };
}

module.exports = { createPush };
