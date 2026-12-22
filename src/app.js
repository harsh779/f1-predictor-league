'use strict';

const path = require('path');
const compression = require('compression');
const express = require('express');
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const { AppError } = require('./errors');
const { createTimingApi } = require('./timing-api');
const { createCalendar } = require('./calendar');
const { createResults } = require('./results');
const { createDiscord } = require('./discord');
const { createPlayers } = require('./players');
const { createInvites } = require('./invites');
const { createPush } = require('./push');
const { createHealth } = require('./health');
const { createLeague } = require('./league');
const { createScoring } = require('./scoring');
const { createBackup } = require('./backup');
const { createLive } = require('./live');
const { createAuth } = require('./auth');
const careers = require('./data/driver-careers.json');

const PUBLIC = path.join(__dirname, '..', 'public');
const CSP = [
    "default-src 'self'", "script-src 'self'", "style-src 'self' https://fonts.googleapis.com", "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: https:", "connect-src 'self'", "media-src 'self'", "object-src 'none'", "frame-ancestors 'none'", "base-uri 'none'", "form-action 'self'"
].join('; ');

/** Wire every part together. Tests pass their own clock and HTTP client. */
function createServices({ config, db, backupDb = null, now = Date.now, http, sendPush, log = console }) {
    const { season, seasonData } = config;
    const backup = createBackup({ db, backupDb, log });
    const onChange = source => backup.schedule(source);
    const api = createTimingApi(config.timingApi, { http, now });
    const calendar = createCalendar({ api, db, season, now, log });
    const results = createResults({ api, db, season, seasonData, now });
    const discord = createDiscord({ webhook: config.discordWebhook, http, log });
    const players = createPlayers({ db, config });
    const push = createPush({ db, config, players, send: sendPush, log, now });
    const league = createLeague({ db, calendar, players, season, seasonData, now, onChange });
    const scoring = createScoring({ db, calendar, results, league, discord, push, season, now, onChange, log });
    const live = createLive({ api, calendar, careers, http, now });
    const health = createHealth({ db, api, calendar, push, now, log });
    const invites = createInvites({ db, config, push, now, log });
    return { config, season, db, api, calendar, results, discord, players, invites, push, health, league, scoring, backup, live, now, log, http };
}

function createApp(services) {
    const { config, log } = services;
    const app = express();
    app.set('trust proxy', 1);
    app.disable('x-powered-by');

    const limit = (perMinute, byPlayer = false, skip = () => false) => rateLimit({
        skip,
        windowMs: 60_000, limit: perMinute, standardHeaders: false, legacyHeaders: false,
        keyGenerator: req => (byPlayer && req.player ? `player:${req.player.id}` : ipKeyGenerator(req.ip)),
        handler: (_req, _res, next) => next(new AppError(429, 'RATE_LIMITED', 'Too many requests. Please wait a minute.'))
    });
    const auth = createAuth({ ...services, limiter: limit(20) });
    const context = {
        heavyLimiter: limit(30),
        ...services, requireSession: auth.requireSession, requirePlayer: auth.requirePlayer, requireMember: auth.requireMember, requireAdmin: auth.requireAdmin,
        writeLimiter: limit(60, true), adminLimiter: limit(60, true), streamLimiter: limit(60)
    };

    // Free hosting counts every byte. Event streams stay uncompressed, or their messages would wait in a buffer.
    app.use(compression({ filter: (req, res) => !String(res.getHeader('Content-Type')).startsWith('text/event-stream') && compression.filter(req, res) }));
    app.use((req, res, next) => {
        // Page rules mean nothing to this data answer, and every viewer asks for it every five seconds.
        if (req.path === '/api/live/board') { res.set('X-Content-Type-Options', 'nosniff'); return next(); }
        res.set({
            'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
            'Referrer-Policy': 'same-origin', 'Cross-Origin-Opener-Policy': 'same-origin',
            ...(config.production ? { 'Strict-Transport-Security': 'max-age=31536000' } : {})
        });
        next();
    });
    app.get('/healthz', async (_req, res) => {
        await services.db.get('SELECT 1 AS ok');
        res.json({ status: 'ok', version: config.version });
    });
    // Files revalidate on every load, so a deploy is picked up at once and unchanged files cost nothing.
    app.use(express.static(PUBLIC, { setHeaders: res => res.set('Cache-Control', 'no-cache') }));

    // A pick counts from the moment it arrived, not from when slower checks finished.
    app.use((req, _res, next) => { req.receivedAt = services.now(); next(); });
    // Friends on one mobile network or at one party share an address. The board is ready-made, so it allows 125 of them.
    app.use('/api/live/board', limit(1500));
    app.use(['/api', '/predict'], limit(600, false, req => req.originalUrl.startsWith('/api/live/board')));
    app.use(['/api', '/predict', '/auth'], (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
    app.use(express.json({ limit: '1mb' }));
    app.use('/auth', auth.router);
    app.use(require('./routes/player')(context));
    app.use('/api', require('./routes/public')(context));
    app.use('/api', require('./routes/admin')(context));

    app.use((req, res, next) => {
        const wantsPage = req.method === 'GET' && !req.path.startsWith('/api/') && !path.extname(req.path) && req.accepts('html');
        if (!wantsPage) return next(new AppError(404, 'NOT_FOUND', 'Not found.'));
        res.set('Cache-Control', 'no-cache').sendFile(path.join(PUBLIC, 'index.html'));
    });
    app.use((error, req, res, _next) => {
        if (res.headersSent) return res.destroy();
        const badRequest = !(error instanceof AppError) && error.status >= 400 && error.status < 500;
        const known = error instanceof AppError ? error : badRequest ? new AppError(error.status, 'BAD_REQUEST', 'The request could not be read.')
            : new AppError(500, 'INTERNAL_ERROR', 'Something went wrong on our side. Please try again.');
        if (known.status === 500) log.error(`[HTTP] ${req.method} ${req.path}`, error);
        res.status(known.status).json({ success: false, error: known.message, message: known.message, code: known.code });
    });
    return app;
}

module.exports = { createServices, createApp };
