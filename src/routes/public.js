'use strict';

const { Router } = require('express');
const { AppError } = require('../errors');
const { lockOf, nextSessionOf } = require('../calendar');
const { RULES } = require('../rules');

const RESULT_FILE = /^\d{4}_R\d{2}_\w+\.json$/;
const AUDIO_PATH = /^20\d{2}\/[\w\-/]+(?:\.[\w-]+)*\.(mp3|aac|m4a|ogg)$/i;
const MINUTE = 60_000;

const seasonParam = (req, fallback) => (/^20\d{2}$/.test(req.query.season || '') ? Number(req.query.season) : fallback);
const driverNumber = req => {
    if (!/^\d{1,3}$/.test(req.params.number)) throw new AppError(400, 'INVALID_DRIVER', 'Invalid driver number.');
    return req.params.number;
};

const { COLORS } = require('../profile');

module.exports = function publicRoutes({ health, invites, requireSession, requirePlayer, requireMember, config, api, calendar, league, live, streamLimiter, heavyLimiter, now = Date.now }) {
    const router = Router();
    const relay = (path, options) => async (_req, res) => res.json((await api.read(path, options)).value);

    const resultList = () => api.read(`/results?season=${config.season}`, { ttlMs: MINUTE });

    /** Only listed results are requested, so made-up names never reach the data service. */
    async function requireKnownFile(file) {
        const { value } = await resultList();
        if (!Array.isArray(value) || !value.some(item => item.filename === file)) throw new AppError(404, 'NOT_FOUND', 'That result does not exist.');
    }

    router.get('/config', async (_req, res) => {
        const status = await league.overview().then(overview => overview.status, () => null);
        res.json({
            version: config.version, season: config.season, seasonStatus: status, teams: config.seasonData.teams,
            rules: RULES, playerColors: COLORS, devLogin: config.devLogin
        });
    });

    router.get('/next-race', async (_req, res) => {
        const { race, races, seasonComplete, status } = await league.overview();
        const lock = lockOf(race);
        const isLocked = calendar.isLocked(race);
        res.json({
            ...race, season: config.season, serverTime: new Date(now()).toISOString(), totalRounds: races.length, isLocked, lockTime: lock?.lockTime.toISOString() || null,
            status: seasonComplete || status === 'complete' ? 'season_complete' : isLocked ? 'locked' : 'open',
            nextSession: seasonComplete ? null : nextSessionOf(race, now())
        });
    });

    router.get('/health', (_req, res) => { const summary = health.summary(); res.status(summary.ok ? 200 : 503).json(summary); });

    /** Tells somebody at once that a code is wrong, instead of after signing in. Limited per address, so codes cannot be guessed. */
    router.post('/invite/check', heavyLimiter, async (req, res) => {
        await invites.check(req.body?.code);
        res.json({ success: true });
    });

    // Everything below costs traffic, so it is for people who signed in. The league itself is for members.
    router.use(requireSession);
    router.get('/calendar', async (_req, res) => res.json(await calendar.load()));
    router.get('/seasons', requirePlayer, requireMember, async (_req, res) => res.json(await league.seasons()));
    router.get('/season-leaderboard', requirePlayer, requireMember, async (req, res) => res.json(await league.publicStandings(seasonParam(req, config.season))));
    router.get('/season-progress', requirePlayer, requireMember, async (req, res) => res.json(await league.progress(seasonParam(req, config.season))));
    router.get('/players/:id/profile', requirePlayer, requireMember, async (req, res) => res.json(await league.profile(req.params.id, seasonParam(req, config.season))));
    router.get('/players/:id/scores/:slug', requirePlayer, requireMember, async (req, res) => res.json(await league.explain(req.params.id, req.params.slug, seasonParam(req, config.season))));
    router.get('/players/:id/scores', requirePlayer, requireMember, async (req, res) => res.json(await league.scoresOf(req.params.id, seasonParam(req, config.season))));

    for (const table of ['drivers', 'constructors']) {
        router.get(`/standings/${table}`, async (_req, res) => {
            const { value, stale } = await api.read(`/standings/${table}`, { ttlMs: 5 * MINUTE, staleMs: 24 * 60 * MINUTE });
            if (Number(value.season) !== config.season) throw new AppError(502, 'WRONG_SEASON', 'The F1 data service answered for a different season.');
            res.json({ standings: value.standings || [], source: value.source || null, stale });
        });
    }

    router.get('/driver-stats/:name', async (req, res) => {
        const stats = await live.driverStats(req.params.name);
        if (!stats) throw new AppError(404, 'NOT_FOUND', 'No statistics for that driver.');
        res.json(stats);
    });
    router.get('/paddock-news', async (_req, res) => {
        const items = await live.news().catch(() => { throw new AppError(502, 'NEWS_UNAVAILABLE', 'News is unavailable right now.'); });
        res.json({ items });
    });

    router.get('/live/board', async (req, res) => {
        const gzip = Boolean(req.acceptsEncodings('gzip'));
        live.watching(req.authId);
        const body = live.encodeBoard(await live.board(), { have: String(req.query.have || ''), gzip });
        if (gzip) res.set('Content-Encoding', 'gzip');
        res.set({ 'Content-Type': 'application/json; charset=utf-8', Vary: 'Accept-Encoding' }).end(body);
    });
    router.get('/live/weather', async (_req, res) => {
        const weather = await live.weather().catch(() => null);
        if (!weather) throw new AppError(503, 'WEATHER_UNAVAILABLE', 'Weather is unavailable right now.');
        res.json(weather);
    });
    router.get('/live/results', relay(`/results?season=${config.season}`, { ttlMs: MINUTE }));
    router.get('/live/results/:file', async (req, res) => {
        if (!RESULT_FILE.test(req.params.file)) throw new AppError(400, 'INVALID_FILE', 'Invalid result name.');
        await requireKnownFile(req.params.file);
        await relay(`/results/${req.params.file}`, { ttlMs: 5 * MINUTE })(req, res);
    });
    router.get('/live/telemetry/archive/:file/:number', heavyLimiter, async (req, res) => {
        if (!RESULT_FILE.test(req.params.file)) throw new AppError(400, 'INVALID_FILE', 'Invalid result name.');
        await requireKnownFile(req.params.file);
        // Large answers are not kept in memory here. The data service caches them.
        res.json(await api.readFresh(`/telemetry/archive/${req.params.file}/${driverNumber(req)}`, 60_000));
    });
    router.get('/live/telemetry/stream/:number', streamLimiter, (req, res) => live.subscribe(driverNumber(req), req, res));
    router.get('/live/radio-audio', streamLimiter, async (req, res) => {
        const path = String(req.query.path || '');
        if (!AUDIO_PATH.test(path)) throw new AppError(400, 'INVALID_FILE', 'Invalid audio path.');
        const upstream = await live.openAudio(path).catch(() => { throw new AppError(502, 'AUDIO_UNAVAILABLE', 'That recording is unavailable.'); });
        res.set({ 'Content-Type': 'audio/mpeg', 'Cache-Control': 'public, max-age=86400' });
        upstream.data.on('error', () => res.destroy());
        res.on('close', () => upstream.data.destroy());
        upstream.data.pipe(res);
    });
    return router;
};
