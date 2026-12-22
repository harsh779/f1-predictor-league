'use strict';

const MINUTE = 60_000;
const LATE_SCORING_MS = 8 * 60 * MINUTE;
/** How often a job may fail in a row before it is a problem. */
const PATIENCE = { 'score finished races': 2, 'independent backup': 2 };

/**
 * Knows whether the parts nobody looks at still work. Administrators hear about a
 * problem on their own devices, once when it starts and once when it is over.
 * GET /api/health shows the same to the monitor outside (.github/workflows/monitor.yml).
 */
function createHealth({ db, api, calendar, push, now = Date.now, log = console }) {
    const failures = new Map(); // job → { count, message }
    const lateRaces = new Map(); // slug → name
    let unreachable = 0;
    let last = { at: now(), problems: [] };

    /** For repeat(): every job reports how it went. */
    function report(job, error) {
        if (!error) failures.delete(job);
        else failures.set(job, { count: (failures.get(job)?.count || 0) + 1, message: error.message });
    }

    /** A race whose result still has not come long after it started. */
    async function reportScoring(outcomes) {
        lateRaces.clear();
        for (const { round, status, waiting } of outcomes) {
            const race = waiting || status === 'failed' ? await calendar.byRound(round) : null;
            if (race && now() - Date.parse(race.sessions.race) > LATE_SCORING_MS) lateRaces.set(race.slug, race.name);
        }
    }

    /** During the first part of every session F1 sends something every few seconds. */
    async function feedProblem() {
        const { value: status, stale } = await api.read('/status', { ttlMs: 30_000, staleMs: 0 });
        if (stale) throw new Error('old answer');
        const { race } = await calendar.current();
        const running = Object.values(race?.sessions || {}).filter(Boolean).map(time => now() - Date.parse(time)).some(since => since > 6 * MINUTE && since < 40 * MINUTE);
        if (!running) return null;
        const age = now() - Date.parse(status.last_update || 0);
        return status.connected && age < 5 * MINUTE ? null : { code: 'live-data', text: 'A session is on, but Formula 1 sends no live data.' };
    }

    async function check() {
        const problems = [];
        for (const [job, { count, message }] of failures) {
            if (count >= (PATIENCE[job] || 3)) problems.push({ code: `job-${job.replace(/ /g, '-')}`, text: `"${job}" keeps failing: ${message}` });
        }
        for (const [slug, name] of lateRaces) problems.push({ code: `scoring-${slug}`, text: `${name} is still not scored. Open Admin to see why.` });
        try {
            const feed = await feedProblem();
            unreachable = 0;
            if (feed) problems.push(feed);
        } catch {
            unreachable += 1;
            if (unreachable >= 3) problems.push({ code: 'data-service', text: 'The F1 data service does not answer.' });
        }
        last = { at: now(), problems };
        return problems;
    }

    const mark = code => `alert_${code}`;
    const notify = async message => push.sendTo(await push.adminDevices(), { url: '/#/admin', ...message }, { urgent: true });

    /** Runs every minute. Marks are stored, so a restart does not repeat an alert. */
    async function watch() {
        const problems = await check();
        const open = new Set((await db.all("SELECT key FROM f1_meta WHERE key LIKE 'alert\\_%' ESCAPE '\\'")).map(row => row.key));
        for (const { code, text } of problems) {
            if (open.delete(mark(code))) continue;
            log.warn(`[HEALTH] ${text}`);
            await db.run('INSERT INTO f1_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING', [mark(code), text]);
            await notify({ title: 'League app: needs attention', body: text, tag: mark(code) });
        }
        for (const key of open) {
            const { value } = await db.get('SELECT value FROM f1_meta WHERE key = ?', [key]);
            await db.run('DELETE FROM f1_meta WHERE key = ?', [key]);
            await notify({ title: 'League app: solved', body: `No longer a problem: ${value}`, tag: key });
        }
    }

    return {
        report, reportScoring, check, watch,
        /** Codes only: the answer is public. */
        summary() {
            const codes = last.problems.map(problem => problem.code);
            if (now() - last.at > 10 * MINUTE) codes.push('checks-stopped');
            return { ok: !codes.length, problems: codes, checkedAt: new Date(last.at).toISOString() };
        }
    };
}

module.exports = { createHealth };
