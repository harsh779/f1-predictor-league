'use strict';

const { lockOf } = require('./calendar');

const HOUR = 60 * 60 * 1000;
const REMINDERS = [{ key: '1h', label: '1 hour', ms: HOUR }, { key: '1d', label: '1 day', ms: 24 * HOUR }, { key: '3d', label: '3 days', ms: 72 * HOUR }];

/**
 * Runs a task forever with exactly one timer. A failure only lengthens the wait,
 * so attempts can never pile up.
 */
function repeat(name, task, { everyMs, retryMs = everyMs, maxRetryMs = everyMs * 5, firstMs = 5000, log = console, report = () => {} }) {
    let timer;
    let failures = 0;
    let stopped = false;
    const next = ms => { if (!stopped) { timer = setTimeout(tick, ms); timer.unref?.(); } };
    async function tick() {
        try {
            await task();
            failures = 0;
            report(name, null);
        } catch (error) {
            failures += 1;
            report(name, error);
            log.warn(`[JOB] ${name} failed (${failures}): ${error.message}`);
        }
        next(failures ? Math.min(retryMs * 2 ** (failures - 1), maxRetryMs) : everyMs);
    }
    next(firstMs);
    return () => { stopped = true; clearTimeout(timer); };
}

function createReminders({ db, calendar, discord, season, now = Date.now }) {
    const sent = key => db.get('SELECT 1 AS yes FROM f1_meta WHERE key = ?', [key]);
    const mark = key => db.run('INSERT INTO f1_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING', [key, new Date(now()).toISOString()]);
    const stamp = (date, style) => `<t:${Math.floor(date.getTime() / 1000)}:${style}>`;

    return async function check() {
        if (!discord.configured) return;
        const { race, seasonComplete } = await calendar.current();
        const lock = lockOf(race);
        if (seasonComplete || !lock) return;
        const scope = `${season}_${race.slug}`;
        const left = lock.startsAt.getTime() - now();

        if (now() >= lock.lockTime.getTime()) {
            const key = `notice_locked_${scope}`;
            if (now() - lock.lockTime.getTime() < 2 * HOUR && !await sent(key)
                && await discord.send(`**Picks are locked: ${race.name} (Round ${race.round})**\n${lock.label} starts ${stamp(lock.startsAt, 'R')}.`)) await mark(key);
            return;
        }
        // Send only the most urgent reminder that is due, and count the earlier ones as sent.
        const index = REMINDERS.findIndex(reminder => left <= reminder.ms);
        if (index < 0) return;
        const key = reminder => `notice_reminder_${scope}_${reminder.key}`;
        if (await sent(key(REMINDERS[index]))) return;
        if (await discord.send(`**Make your picks: ${race.name} (Round ${race.round})**\nPicks lock ${stamp(lock.lockTime, 'R')} (${stamp(lock.lockTime, 'F')}).`)) {
            for (const reminder of REMINDERS.slice(index)) await mark(key(reminder));
        }
    };
}

const PHONE_REMINDERS = [
    { key: '1h', ms: HOUR, text: 'Less than 1 hour left.', urgent: true },
    { key: '1d', ms: 24 * HOUR, text: 'Picks lock within 24 hours.', urgent: false }
];

/** Reminders on phones, only for players who have not submitted. They do not depend on Discord. */
function createPhoneReminders({ db, calendar, push, season, now = Date.now }) {
    return async function check() {
        const { race, seasonComplete } = await calendar.current();
        const lock = lockOf(race);
        if (seasonComplete || !lock || calendar.isLocked(race)) return;
        const left = lock.lockTime.getTime() - now();
        const index = PHONE_REMINDERS.findIndex(reminder => left > 0 && left <= reminder.ms);
        if (index < 0) return;
        const reminder = PHONE_REMINDERS[index];
        const key = item => `push_reminder_${season}_${race.slug}_${item.key}`;
        if (await db.get('SELECT 1 AS yes FROM f1_meta WHERE key = ?', [key(reminder)])) return;
        const devices = await push.devicesWithoutPicks(season, race.slug);
        const { sent, failed } = await push.sendTo(devices, { title: `Make your picks: ${race.name}`, body: reminder.text, url: '/#/predict', tag: `picks-${race.slug}` },
            { ttlSeconds: left / 1000, urgent: reminder.urgent });
        // When every message failed, the push services had a problem. The next minute tries again.
        if (failed && !sent) throw new Error(`no reminder was accepted (${failed})`);
        for (const item of PHONE_REMINDERS.slice(index)) await db.run('INSERT INTO f1_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING', [key(item), new Date(now()).toISOString()]);
    };
}

module.exports = { repeat, createReminders, createPhoneReminders };
