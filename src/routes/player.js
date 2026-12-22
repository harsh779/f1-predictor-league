'use strict';

const { Router } = require('express');
const { AppError } = require('../errors');

module.exports = function playerRoutes({ league, push, requirePlayer, writeLimiter }) {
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
    router.get('/api/push/key', requirePlayer, async (_req, res) => res.json({ key: await push.publicKey() }));
    router.post('/api/push/subscribe', requirePlayer, writeLimiter, async (req, res) => {
        await push.subscribe(req.player.id, req.body?.subscription);
        res.json({ success: true });
    });
    router.post('/api/push/unsubscribe', requirePlayer, writeLimiter, async (req, res) => {
        await push.unsubscribe(req.player.id, req.body?.endpoint);
        res.json({ success: true });
    });
    router.post('/api/push/test', requirePlayer, writeLimiter, async (req, res) => {
        const devices = req.body?.endpoint ? await push.devicesOf(req.player.id, String(req.body.endpoint)) : [];
        const { sent } = await push.sendTo(devices, { title: 'It works', body: 'Reminders will appear like this.', url: '/#/more', tag: 'test' }, { ttlSeconds: 300, urgent: true });
        if (!sent) throw new AppError(502, 'PUSH_FAILED', 'The notification was not accepted. Turn notifications off and on again.');
        res.json({ success: true, message: 'Sent. It should appear in a few seconds.' });
    });
    router.get('/api/predictions', requirePlayer, async (req, res) => res.json(await league.visiblePicks(req.player.isAdmin)));
    return router;
};
