'use strict';

const { lockOf } = require('./calendar');

const HOUR = 60 * 60 * 1000;
const REMINDERS = [{ key: '1h', label: '1 hour', ms: HOUR }, { key: '1d', label: '1 day', ms: 24 * HOUR }, { key: '3d', label: '3 days', ms: 72 * HOUR }];

/**
 * Runs a task forever with exactly one timer. A failure only lengthens the wait,
 * so attempts can never pile up.
 */
function repeat(name, task, { everyMs, retryMs = everyMs, maxRetryMs = everyMs * 5, firstMs = 5000, log = console }) {
    let timer;
    let failures = 0;
    let stopped = false;
    const next = ms => { if (!stopped) { timer = setTimeout(tick, ms); timer.unref?.(); } };
    async function tick() {
        try {
            await task();
            failures = 0;
        } catch (error) {
            failures += 1;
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

module.exports = { repeat, createReminders };
