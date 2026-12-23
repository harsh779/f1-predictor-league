'use strict';

/**
 * Random actions of a whole league in random order, some at the same moment. After every step the
 * answers from memory must be the answers of the database, and the rules of the league must hold.
 * SEED=7 repeats one sequence, SEED=1-200 runs many, STEPS makes them longer.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, makeCalendar, GRID, HOUR, PICKS } = require('../server/helpers');

const dice = seed => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const STEPS = Number(process.env.STEPS || 140);

async function sequence(seed, t) {
    const roll = dice(seed * 7919); const any = list => list[Math.floor(roll() * list.length)];
    const mix = list => { const a = [...list]; for (let i = a.length - 1; i > 0; i -= 1) { const j = Math.floor(roll() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    const calendar = makeCalendar(2026, 5);
    const app = await startApp({ calendar, now: Date.parse(calendar[0].sessions.fp1) - 30 * HOUR }); t.after(app.stop);
    const errors = []; app.services.log.error = (...args) => errors.push(args.map(arg => arg?.stack || String(arg)).join(' ').slice(0, 500));
    // Too many requests in a minute are refused. The minute passes at once here, and every request comes from another address.
    const real = Date.now; let ahead = 0; let address = 0; Date.now = () => real() + ahead; t.after(() => { Date.now = real; });
    const call = app.call;
    app.call = async (method, path, options = {}) => {
        for (;;) {
            address += 1;
            const answer = await call(method, path, { ...options, headers: { 'x-forwarded-for': `10.1.${address >> 8 & 255}.${address & 255}` } });
            if (answer.status !== 429) return answer;
            ahead += 61_000;
        }
    };
    app.get = (path, options) => app.call('GET', path, options);
    const boss = await app.addPlayer('Boss', { admin: true });
    const people = [boss]; const history = []; let round = 1; let count = 0;
    const names = mix(GRID.map(driver => driver.name)); const teams = Object.values({ a: PICKS.c1, b: PICKS.c2, c: PICKS.c5, d: PICKS.c6, e: PICKS.c11 });
    const picks = race => { const d = mix(names); const c = mix(teams); return { p1: d[0], p2: d[1], p3: d[2], p10: d[3], p11: d[4], p21: d[5], p22: d[6], c1: c[0], c2: c[1], c5: c[2], c6: c[3], c11: c[4], w_race_loser: any(names), ...(race?.hasSprint && { w_sprint_gainer: any(names), w_sprint_loser: any(names) }), race_slug: race?.slug }; };
    const now = () => calendar[Math.min(round, calendar.length) - 1];
    const post = (path, body, as) => app.call('POST', path, { as, body });
    const actions = {
        arrive: async () => { count += 1; people.push(await app.addPlayer(`Person ${count}`, { member: roll() < 0.8 })); },
        play: () => post('/api/play', {}, any(people)),
        draft: () => post('/api/draft-picks', roll() < 0.5 ? picks(now()) : { p1: any(names), race_slug: now().slug }, any(people)),
        change: () => post('/api/draft-picks', { race_slug: now().slug, changes: Object.fromEntries([any(['p1', 'p2', 'p22', 'c1', 'w_race_loser']), any(['p3', 'p10'])].map(id => [id, { value: roll() < 0.1 ? null : id === 'c1' ? any(teams) : any(names), at: app.world.now - Math.floor(roll() * 90_000) }])) }, any(people)),
        submit: () => post('/predict', { ...picks(now()), chosen_at: app.world.now - Math.floor(roll() * 60_000) }, any(people)),
        champions: () => post('/api/season-picks', { season_driver: any(names), season_constructor: any(teams) }, any(people)),
        profile: () => post('/api/profile', { name: `${any(['Ace', 'Kay', 'Zed', 'Moe'])} ${Math.floor(roll() * 6)}`, color: any([null, '#c8102e', '#f2b705']), number: any([null, 1, 2, 3, 4]) }, any(people)),
        device: () => post('/api/push/subscribe', { subscription: { endpoint: `https://fcm.googleapis.com/fcm/send/${Math.floor(roll() * 5)}`, keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) } } }, any(people)),
        vip: () => post('/api/admin/toggle-vip', { playerId: any(people).id, vipStatus: roll() < 0.5 }, boss),
        adjust: () => post('/api/admin/adjust-score', { playerId: any(people).id, points: Math.floor(roll() * 20) - 10 || 1, reason: 'Test' }, boss),
        remove: async () => { const who = any(people.slice(1)); if (who && people.length > 5) { await post('/api/admin/remove-player', { playerId: who.id }, boss); if (!(await app.services.players.byId(who.id))?.auth_id) people.splice(people.indexOf(who), 1); } },
        merge: async () => { const [a, b] = [any(people.slice(1)), any(people)]; if (a && b && a !== b && people.length > 5 && (await post('/api/admin/merge-driver', { sourceId: a.id, targetId: b.id }, boss)).status === 200) people.splice(people.indexOf(a), 1); },
        import: () => post('/api/admin/import-predictions', { submissions: [{ ...picks(now()), user_name: `Guest ${Math.floor(roll() * 3)}` }], clearExisting: roll() < 0.2, confirmClearExisting: true }, boss),
        invite: async () => { const { json } = await post('/api/admin/invites', { places: 2 }, boss); await post('/api/join', { code: json.invitation.code }, any(people)); },
        rescore: async () => { const done = Math.max(1, round - 1); if (app.world.weekends[`race-${done}`]) { app.finish(done, { order: mix(names), out: [any(names)], qualifying: mix(names), sprint: mix(names), sprintQualifying: mix(names) }); if (round <= 5) app.beforeLock(round); await post('/api/rescore', { round: done }, boss); } },
        later: async () => {
            if (round > 5) return;
            if (roll() < 0.4) { app.world.now = Date.parse(now().hasSprint ? now().sessions.sprint_qualifying : now().sessions.qualifying) - 60_000 + Math.floor(roll() * 3 - 1); return; } // around the exact lock
            app.finish(round, { order: mix(names), out: mix(names).slice(0, Math.floor(roll() * 5)), qualifying: mix(names), ...(now().hasSprint && { sprint: mix(names), sprintQualifying: mix(names) }) });
            if (roll() < 0.15) await post('/api/admin/dismiss-race', { round }, boss); else await post('/api/finalize', { round }, boss);
            round += 1; if (round <= 5) app.beforeLock(round);
        }
    };
    const weights = { arrive: 3, play: 5, draft: 3, change: 7, submit: 9, champions: 3, profile: 5, device: 2, vip: 1, adjust: 2, remove: 1, merge: 1, import: 1, invite: 2, rescore: 2, later: 3 };
    const bag = Object.entries(weights).flatMap(([name, weight]) => Array(weight).fill(name));

    const { cached } = app.db; const remembered = { get: cached.get, all: cached.all };
    const story = () => `seed ${seed}, after: ${history.slice(-12).join(', ')}`;
    async function compare(viewer) {
        const target = any(people);
        const paths = ['/api/me', '/api/my-prediction', '/api/draft-picks', '/api/season-picks', '/api/predictions', '/api/season-leaderboard', '/api/season-progress', '/api/seasons', `/api/players/${target.id}/profile`, `/api/players/${target.id}/scores`, `/api/players/${target.id}/scores/race-1`];
        for (const path of paths) {
            const first = await app.get(path, { as: viewer });
            Object.assign(cached, { get: (...a) => app.db.get(...a), all: (...a) => app.db.all(...a) });
            const truth = await app.get(path, { as: viewer });
            Object.assign(cached, remembered);
            assert.equal(first.text, truth.text, `${path} is out of date. ${story()}`);
            assert.ok(first.status < 500, `${path} ${first.status} ${errors.join('\n')} ${story()}`);
        }
    }
    async function rules() {
        const race = now(); const open = round <= 5 && !(await app.get('/api/next-race')).json.isLocked;
        const member = people.find(person => person !== boss);
        const seen = member && await app.get('/api/predictions', { as: member });
        if (open && seen?.status === 200) assert.ok(seen.json.every(row => row.round < round), `open picks are visible. ${story()}`);
        const numbers = (await app.db.all('SELECT number FROM players WHERE number IS NOT NULL')).map(row => row.number);
        assert.equal(new Set(numbers).size, numbers.length, story());
        const { json: table } = await app.get('/api/season-leaderboard', { as: boss }); const { json: progress } = await app.get('/api/season-progress', { as: boss });
        for (const row of table) { const mine = progress.players[row.player_id]; const total = mine ? [...mine.scores, ...mine.adjusted].reduce((sum, score) => sum + (score || 0), 0) + mine.extra : 0; assert.equal(total, row.total_score, `chart and table differ for ${row.name}. ${story()}`); }
        for (const person of people.slice(0, 6)) {
            const { status, json: profile } = await app.get(`/api/players/${person.id}/profile`, { as: boss });
            if (status !== 200 || profile.place === null) continue;
            assert.equal(profile.places.at(-1), profile.place, `chart and place differ for ${profile.name}. ${story()}`);
            assert.equal(profile.rounds.reduce((sum, entry) => sum + entry.score, 0), profile.total, story());
        }
        const twice = await app.db.all("SELECT player_id, race_slug, COUNT(*) AS n FROM score_entries WHERE kind IN ('prediction', 'imported', 'no_submission') GROUP BY player_id, race_slug HAVING n > 1");
        assert.deepEqual(twice, [], story()); assert.ok(race);
        for (const table_ of ['predictions', 'drafts', 'season_picks', 'score_entries', 'entrants', 'push_subscriptions']) assert.equal((await app.db.get(`SELECT COUNT(*) AS n FROM ${table_} WHERE player_id NOT IN (SELECT id FROM players)`)).n, 0, `${table_} without a player. ${story()}`);
    }
    for (let step = 0; step < STEPS; step += 1) {
        const together = roll() < 0.35 ? Array.from({ length: 2 + Math.floor(roll() * 4) }, () => any(bag)).filter(name => !['later', 'rescore', 'merge', 'remove'].includes(name)) : [any(bag)];
        history.push(together.join('+'));
        const reading = roll() < 0.5 ? [app.get('/api/season-leaderboard', { as: any(people) }), app.get(`/api/players/${any(people).id}/profile`, { as: any(people) }), app.get('/api/my-prediction', { as: any(people) })] : [];
        await Promise.all([...together.map(name => actions[name]()), ...reading]);
        assert.deepEqual(errors, [], story());
        await compare(any(people)); if (step % 5 === 0) await rules();
    }
}

const [from, to] = (process.env.SEED || '1-6').split('-').map(Number);
const seeds = Array.from({ length: (to || from) - from + 1 }, (_, i) => from + i);
for (const seed of seeds) test(`random actions, sequence ${seed}`, { timeout: 100_000 }, async t => { await sequence(seed, t); });
