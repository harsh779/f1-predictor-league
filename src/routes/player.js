'use strict';

const { Router } = require('express');
const { AppError } = require('../errors');

module.exports = function playerRoutes({ config, league, players, invites, push, requirePlayer, requireMember, writeLimiter }) {
    const router = Router();
    const member = [requirePlayer, requireMember];
    const submit = async (req, res) => {
        await league.submit(req.player.id, req.body, req.receivedAt);
        res.json({ success: true });
    };

    router.get('/api/me', requirePlayer, async (req, res) => res.json({
        ...req.player, playing: req.player.member && await league.showsAsPlaying(req.player.id), prizeText: req.player.member ? config.seasonData.prizeText || null : null
    }));
    router.post('/api/join', requirePlayer, writeLimiter, async (req, res) => {
        if (!req.player.member) await invites.redeem(req.body?.code, await players.byId(req.player.id));
        res.json({ success: true });
    });
    router.post('/api/profile', requirePlayer, writeLimiter, async (req, res) => {
        res.json({ success: true, ...await players.saveProfile(req.player.id, req.body) });
    });
    router.post('/api/play', member, writeLimiter, async (req, res) => {
        await league.play(req.player.id);
        res.json({ success: true });
    });
    router.post(['/predict', '/api/my-prediction'], member, writeLimiter, submit);
    router.get('/api/my-prediction', member, async (req, res) => res.json(await league.mine(req.player.id)));
    router.get('/api/draft-picks', member, async (req, res) => res.json(await league.draft(req.player.id)));
    router.post('/api/draft-picks', member, writeLimiter, async (req, res) => {
        res.json({ success: true, saved_at: await league.saveDraft(req.player.id, req.body) });
    });
    router.get('/api/season-picks', member, async (req, res) => res.json(await league.seasonPicks(req.player.id)));
    router.post('/api/season-picks', member, writeLimiter, async (req, res) => {
        await league.saveSeasonPicks(req.player.id, req.body, req.receivedAt);
        res.json({ success: true });
    });
    router.get('/api/push/key', member, async (_req, res) => res.json({ key: await push.publicKey() }));
    router.post('/api/push/subscribe', member, writeLimiter, async (req, res) => {
        await push.subscribe(req.player.id, req.body?.subscription);
        res.json({ success: true });
    });
    router.post('/api/push/unsubscribe', member, writeLimiter, async (req, res) => {
        await push.unsubscribe(req.player.id, req.body?.endpoint);
        res.json({ success: true });
    });
    router.post('/api/push/test', member, writeLimiter, async (req, res) => {
        const devices = req.body?.endpoint ? await push.devicesOf(req.player.id, String(req.body.endpoint)) : [];
        const { sent } = await push.sendTo(devices, { title: 'It works', body: 'Reminders will appear like this.', url: '/#/profile/settings', tag: 'test' }, { ttlSeconds: 300, urgent: true });
        if (!sent) throw new AppError(502, 'PUSH_FAILED', 'The notification was not accepted. Turn notifications off and on again.');
        res.json({ success: true, message: 'Sent. It should appear in a few seconds.' });
    });
    router.get('/api/predictions', member, async (req, res) => res.json(await league.visiblePicks(req.player.isAdmin)));
    return router;
};
