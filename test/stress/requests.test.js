'use strict';

/** Every request the server knows, as everybody, with everything that does not belong in it. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const jwt = require('jsonwebtoken');
const { playSeason } = require('../season/season');
const { PICKS } = require('../server/helpers');

const JUNK = [undefined, null, '', ' ', 0, -1, 1.5, 1e308, '1e999', 'NaN', true, [], [1], {}, { a: { b: [] } }, 'x'.repeat(5000), "'; DROP TABLE players; --", '\u0000', '\ud800', '\u{1F3CE}\uFE0F', '__proto__', '../../etc/passwd', '%00', '<img src=x onerror=1>', '2027-13-45'];
const FIELDS = ['round', 'playerId', 'points', 'reason', 'name', 'color', 'number', 'code', 'places', 'id', 'season', 'sourceId', 'targetId', 'submissions', 'results', 'sprint', 'race_slug', 'season_driver', 'season_constructor', 'endpoint', 'subscription', 'approve', 'vipStatus', 'driverChampion', 'constructorChampion', 'clearExisting', 'confirmClearExisting', ...Object.keys(PICKS)];
const PARAMS = ['1', '0', '-1', '999999', '1e3', 'abc', '%00', '%', '..%2F..%2Fetc%2Fpasswd', "1'%20OR%201=1", 'x'.repeat(3000), '%F0%9F%8F%8E', '__proto__', 'bahrain'];

function routesOf() {
    const found = [];
    for (const [file, prefix] of [['routes/admin.js', '/api'], ['routes/player.js', ''], ['routes/public.js', '/api'], ['auth.js', '/auth']]) {
        const text = fs.readFileSync(path.join(__dirname, '../../src', file), 'utf8');
        for (const [, method, one, many] of text.matchAll(/router\.(get|post)\((?:'([^']+)'|\[([^\]]+)\])/g)) {
            for (const route of one ? [one] : [...many.matchAll(/'([^']+)'/g)].map(match => match[1])) found.push([method.toUpperCase(), prefix + route]);
        }
    }
    return [...found, ['GET', '/api/standings/drivers'], ['GET', '/api/standings/constructors'], ['GET', '/'], ['GET', '/healthz'], ['GET', '/nothing'], ['POST', '/nothing']];
}

test('no request, whoever sends it and whatever is in it, breaks the server or tells too much', { timeout: 120_000 }, async t => {
    const { app, players, admin } = await playSeason({ rounds: 2, t });
    app.world.google = { email: 'x@y.z' };
    const errors = []; const failed = [];
    const log = app.services.log; log.error = (...args) => errors.push(args.map(String).join(' ').slice(0, 400));
    await app.db.run("UPDATE players SET email = 'secret-' || id || '@mail.test'");
    // Limits are per address and per player. Different ones each time, or nearly everything would be refused.
    const crowd = async (count, options, name) => Promise.all(Array.from({ length: count }, (_, i) => app.addPlayer(`${name} ${i}`, options)));
    const roles = { visitor: [null], watcher: await crowd(14, { member: false }, 'Onlooker'), member: await crowd(14, {}, 'Member'), admin: await crowd(26, { admin: true }, 'Boss') };
    let sent = 0;
    async function ask(role, method, route, { raw, body } = {}) {
        sent += 1;
        const who = roles[role][sent % roles[role].length];
        const cookie = who ? `f1_session=${jwt.sign({ auth_id: who.auth_id }, 'test-secret')}` : '';
        const response = await fetch(app.base + route, { method, redirect: 'manual', signal: AbortSignal.timeout(8000), body: method === 'POST' ? raw ?? JSON.stringify(body ?? {}) : undefined,
            headers: { 'x-forwarded-for': `10.${sent >> 16 & 255}.${sent >> 8 & 255}.${sent & 255}`, cookie, ...(method === 'POST' && { 'content-type': 'application/json' }) } });
        const text = route.includes('/stream/') ? (await response.body?.cancel(), '') : await response.text();
        const label = `${role} ${method} ${route.slice(0, 80)} ${(raw ?? JSON.stringify(body) ?? '').slice(0, 90)}`;
        if (response.status === 500) failed.push(`500 ${label} ${errors.splice(0).join(' | ')}`);
        if (role !== 'admin' && /secret-\d+@|google_\d/.test(text)) failed.push(`tells an address: ${label}`);
        if (['visitor', 'watcher'].includes(role) && /Meera|Kabir|Ishaan/.test(text)) failed.push(`tells a name: ${label}`);
        return { status: response.status, text };
    }
    const open = new Set(['GET /', 'GET /nothing', 'GET /healthz', 'GET /api/config', 'GET /api/next-race', 'GET /api/health', 'POST /auth/logout', 'GET /auth/local-dev' /* only a page here */]);
    const routes = routesOf();
    assert.ok(routes.length > 60, `${routes.length} routes`);

    for (const [method, route] of routes) {
        const variants = route.includes(':') ? PARAMS.map(value => route.replace(/:\w+/g, value)) : [route];
        for (const role of Object.keys(roles)) {
            // Each value once in this role, spread over the routes, so that all pairs are met over time.
            await Promise.all(variants.map(async target => {
                const { status } = await ask(role, method, target);
                const name = `${method} ${route}`;
                if (role === 'visitor' && status < 300 && !open.has(name)) failed.push(`open to visitors: ${name} ${status}`);
                if (role !== 'admin' && /\/admin|finalize|rescore|resend/.test(route) && status < 400) failed.push(`open to ${role}: ${name} ${status}`);
            }));
        }
        if (method !== 'POST') continue;
        for (const role of ['member', 'admin']) {
            for (const raw of ['', 'null', '[]', '"text"', '5', '{', '{"a":', '\u0000', '{"__proto__":{"isAdmin":true}}', `{"a":"${'y'.repeat(1_100_000)}"}`]) await ask(role, method, route.replace(/:\w+/g, '1'), { raw });
            // Dangerous for the rest of this test: these may really do what they say.
            if (/logout|run-backup/.test(route)) continue;
            await Promise.all(JUNK.map((value, i) => ask(role, method, route.replace(/:\w+/g, PARAMS[i % PARAMS.length]), { body: Object.fromEntries(FIELDS.map((field, k) => [field, JUNK[(i + k * (role === 'admin' ? 7 : 3)) % JUNK.length]])) })));
            await Promise.all(JUNK.map(value => ask(role, method, route.replace(/:\w+/g, '1'), { body: Object.fromEntries(FIELDS.map(field => [field, value])) })));
        }
        for (const query of ['?season=abc', '?season=-1', '?season=9e99', '?season[]=1', '?season=2027&season=2026', '?have=%00', '?path=../../x']) await ask('member', 'GET', route.replace(/:\w+/g, '1') + query);
    }
    for (const [method, route] of routes.filter(([kind]) => kind === 'GET')) for (const query of ['?season=abc', '?season=-1', '?season=9e99', '?season[]=1', '?season=2027&season=2026', '?have=%00', '?path=../../x', '?error=<b>']) await ask('admin', method, route.replace(/:\w+/g, '1') + query);

    const summary = [...new Set(failed)];
    console.log(`${sent} requests, ${summary.length} problems`);
    assert.deepEqual(summary.map(line => line.slice(0, 260)).slice(0, 25), []);
    // After all of that the league is still itself.
    const { json } = await app.get('/api/season-leaderboard', { as: players[1] });
    assert.ok(json.length >= 7); assert.ok(admin);
});
