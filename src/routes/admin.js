'use strict';

const { Router } = require('express');
const { AppError } = require('../errors');

module.exports = function adminRoutes({ config, calendar, league, players, scoring, results, backup, discord, invites, api, requirePlayer, requireAdmin, adminLimiter }) {
    const router = Router();
    const guard = [requirePlayer, requireAdmin, adminLimiter];
    router.use('/admin', ...guard);

    async function raceFrom(body) {
        const race = await calendar.byRound(body?.round ?? '');
        if (!race) throw new AppError(400, 'INVALID_ROUND', 'Choose a valid round.');
        return race;
    }
    const done = (res, message, extra = {}) => res.json({ success: true, message, ...extra });

    function settled(res, outcomes) {
        const failed = outcomes.filter(outcome => outcome.status === 'failed');
        res.status(failed.length && failed.length === outcomes.length ? 409 : 200).json({
            success: !failed.length, results: outcomes,
            message: outcomes.map(outcome => outcome.message).join(' ') || 'Every finished race is already settled.'
        });
    }

    router.post('/finalize', ...guard, async (req, res) => {
        const named = req.body?.round !== undefined && req.body.round !== '';
        settled(res, await scoring.settle(named ? [await raceFrom(req.body)] : await scoring.pendingRaces()));
    });
    router.post('/rescore', ...guard, async (req, res) => {
        const race = await raceFrom(req.body);
        const changes = await scoring.rescore(race);
        done(res, changes.length ? `${changes.length} score(s) changed for ${race.name}.` : `${race.name}: every score was already correct.`, { changes });
    });
    router.post('/resend-discord', ...guard, async (req, res) => {
        if (!discord.configured) throw new AppError(409, 'DISCORD_NOT_CONFIGURED', 'Discord is not configured.');
        const race = await raceFrom(req.body);
        if (!await scoring.announce(race)) throw new AppError(502, 'DISCORD_FAILED', 'Discord did not accept the message.');
        done(res, `Scores for ${race.name} were sent to Discord.`);
    });

    router.post('/admin/test-discord', async (_req, res) => {
        if (!discord.configured) throw new AppError(409, 'DISCORD_NOT_CONFIGURED', 'Discord is not configured.');
        if (!await discord.send(`**Test message**\nThe F1 ${config.season} league app can post in this channel.`)) {
            throw new AppError(502, 'DISCORD_FAILED', 'Discord did not accept the message. Check DISCORD_WEBHOOK in the hosting settings.');
        }
        done(res, 'Test message sent. Look for it in the Discord channel.');
    });

    router.get('/admin/races', async (_req, res) => res.json(await scoring.overview()));
    router.post('/admin/dismiss-race', async (req, res) => {
        const race = await raceFrom(req.body);
        await scoring.dismiss(race);
        done(res, `${race.name} will not count.`);
    });
    router.post('/admin/reopen-picks', async (req, res) => {
        const race = await raceFrom(req.body);
        await calendar.reopen(race);
        done(res, `Picks for ${race.name} are open again.`);
    });
    router.post('/admin/race-result', async (req, res) => {
        const race = await raceFrom(req.body);
        await results.saveManual(race, req.body);
        done(res, `Result saved for ${race.name}. Score or re-score the race to use it.`);
    });
    router.post('/admin/manual-finalize', async (req, res) => {
        const race = await raceFrom(req.body);
        scoring.requireStarted(race);
        const before = (await scoring.overview()).find(item => item.slug === race.slug);
        if (before.status === 'completed') throw new AppError(409, 'ALREADY_SCORED', `${race.name} is already scored.`);
        await league.importForRace(race, req.body.submissions, 'admin-manual-finalize');
        settled(res, await scoring.settle([race]));
    });
    router.post('/admin/season-close', async (req, res) => {
        if (req.body?.season !== undefined && Number(req.body.season) !== config.season) throw new AppError(400, 'INVALID_SEASON', `Only season ${config.season} can be closed.`);
        const { winner } = await scoring.closeSeason(req.body || {}, config.seasonData);
        done(res, `Season ${config.season} is closed.`, { winner });
    });

    router.post('/admin/import-predictions', async (req, res) => {
        const replace = req.body?.clearExisting === true;
        if (replace && req.body.confirmClearExisting !== true) throw new AppError(400, 'CONFIRMATION_REQUIRED', 'Confirm that existing picks should be replaced.');
        const { race, imported } = await league.importForOpenRace(req.body?.submissions, replace);
        done(res, `Imported ${imported} submission(s) for ${race.name}.`, { imported });
    });
    router.post('/admin/restore-predictions-from-archive', async (req, res) => {
        const race = await raceFrom(req.body);
        const restored = await league.restoreFromLog(race);
        done(res, `Restored ${restored} missing prediction(s) for ${race.name}.`, { restored });
    });

    router.get('/admin/users', async (_req, res) => res.json(await players.list(config.season)));
    router.post('/admin/toggle-vip', async (req, res) => {
        await players.setVip(req.body?.playerId, Boolean(req.body?.vipStatus));
        done(res, 'Saved.');
    });
    router.post('/admin/remove-player', async (req, res) => {
        const { name, kept, ...account } = await players.remove(req.body?.playerId);
        await invites.keepOut(account);
        backup.schedule('player-removed');
        done(res, kept ? `${name}'s account is removed. Past seasons still show the name.` : `${name} is removed.`, { kept });
    });
    router.post('/admin/adjust-score', async (req, res) => {
        const player = await players.requireById(req.body?.playerId);
        await scoring.adjust(player.id, req.body.points, req.body.reason);
        done(res, `Adjusted ${player.name}.`);
    });
    router.post('/admin/merge-driver', async (req, res) => {
        await players.merge(req.body?.sourceId, req.body?.targetId);
        done(res, 'Players merged.');
    });
    const withLink = row => ({ ...row, link: `${config.appUrl}/?invite=${row.code}` });
    router.get('/admin/invites', async (_req, res) => res.json({ invitations: (await invites.list()).map(withLink), watchers: await players.watchers(), watcherLimit: players.WATCHER_LIMIT }));
    router.post('/admin/invites', async (req, res) => {
        const made = await invites.create(req.body?.places);
        done(res, `Code ${made.code} is ready for ${made.places === 1 ? '1 person' : `${made.places} people`}.`, { invitation: withLink(made) });
    });
    router.post('/admin/delete-invite', async (req, res) => { await invites.remove(req.body?.id); done(res, 'The code no longer works. Everybody who joined stays.'); });

    router.get('/admin/recordings', async (_req, res) => res.json((await api.read('/recordings', { ttlMs: 30_000 })).value));
    router.get('/admin/recordings/:session', async (req, res) => {
        if (!/^[\w-]{1,100}$/.test(req.params.session)) throw new AppError(400, 'INVALID_FILE', 'Invalid recording name.');
        const file = await api.openFile(`/recordings/${req.params.session}`);
        res.set({ 'Content-Type': 'application/gzip', 'Content-Disposition': `attachment; filename="${req.params.session}.ndjson.gz"` }).send(file);
    });
    router.get('/admin/link-requests', async (_req, res) => res.json(await players.linkRequests()));
    router.post('/admin/link-requests/:id', async (req, res) => {
        if (typeof req.body?.approve !== 'boolean') throw new AppError(400, 'INVALID_DECISION', 'Choose approve or reject.');
        await players.decideLink(req.params.id, req.body.approve);
        done(res, req.body.approve ? 'Linked. They can sign in now.' : 'Rejected. With an invitation they get their own new player.');
    });

    const download = (res, name, json) => res.set('Content-Disposition', `attachment; filename="${name}"`).type('json').send(json);
    router.get('/admin/export', async (_req, res) => {
        const data = await backup.exportAll();
        download(res, `f1-league-backup-${data.exported_at.slice(0, 10)}.json`, JSON.stringify(data));
    });
    router.get('/admin/backup-status', async (_req, res) => res.json(await backup.status()));
    router.post('/admin/run-backup', async (_req, res) => done(res, 'Independent backup saved.', await backup.run('admin-manual')));
    router.get('/admin/download-independent-backup', async (_req, res) => {
        const { createdAt, json } = await backup.latest();
        download(res, `f1-independent-backup-${createdAt.slice(0, 10)}.json`, json);
    });
    return router;
};
