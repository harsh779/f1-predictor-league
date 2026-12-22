'use strict';

const { Router } = require('express');

module.exports = function playerRoutes({ league, requirePlayer, writeLimiter }) {
    const router = Router();
    const submit = async (req, res) => {
        await league.submit(req.player.id, req.body, req.receivedAt);
        res.json({ success: true });
    };

    router.get('/api/me', requirePlayer, (req, res) => res.json(req.player));
    router.post(['/predict', '/api/my-prediction'], requirePlayer, writeLimiter, submit);
    router.get('/api/my-prediction', requirePlayer, async (req, res) => res.json(await league.mine(req.player.id)));
    router.get('/api/draft-picks', requirePlayer, async (req, res) => res.json(await league.draft(req.player.id)));
    router.post('/api/draft-picks', requirePlayer, writeLimiter, async (req, res) => {
        res.json({ success: true, saved_at: await league.saveDraft(req.player.id, req.body) });
    });
    router.get('/api/season-picks', requirePlayer, async (req, res) => res.json(await league.seasonPicks(req.player.id)));
    router.post('/api/season-picks', requirePlayer, writeLimiter, async (req, res) => {
        await league.saveSeasonPicks(req.player.id, req.body, req.receivedAt);
        res.json({ success: true });
    });
    router.get('/api/predictions', requirePlayer, async (req, res) => res.json(await league.visiblePicks(req.player.isAdmin)));
    return router;
};
