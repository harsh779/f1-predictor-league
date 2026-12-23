'use strict';
// Serves public/ with the production content security policy and fixture answers
// for the API contract. Test controls: POST /__test {set:{...}} changes the scenario.
const http = require('http');
const fs = require('fs');
const path = require('path');

const PUBLIC = path.join(__dirname, '..', '..', 'public');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.woff2': 'font/woff2' };
const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data: https:; media-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self' https://accounts.google.com";
const HOSTILE = `Pat O'Neil" onmouseover='window.pwned=1' <img src=x onerror=window.pwned=1>`;
const iso = h => new Date(Date.now() + h * 3600e3).toISOString();

const teams = [
  ['Red Bull Racing', '#4781D7', 'Max Verstappen', 3, 'Isack Hadjar', 6], ['McLaren', '#F47600', 'Lando Norris', 1, 'Oscar Piastri', 81],
  ['Ferrari', '#ED1131', 'Charles Leclerc', 16, 'Lewis Hamilton', 44], ['Mercedes', '#00D7B6', 'George Russell', 63, 'Kimi Antonelli', 12],
  ['Aston Martin', '#229971', 'Fernando Alonso', 14, 'Lance Stroll', 18], ['Williams', '#1868DB', 'Carlos Sainz', 55, 'Alexander Albon', 23],
  ['Alpine', '#00A1E8', 'Pierre Gasly', 10, 'Franco Colapinto', 43], ['Racing Bulls', '#6C98FF', 'Liam Lawson', 30, 'Arvid Lindblad', 41],
  ['Haas', '#9C9FA2', 'Esteban Ocon', 31, 'Oliver Bearman', 87], ['Audi', '#F50537', 'Nico Hulkenberg', 27, 'Gabriel Bortoleto', 5],
  ['Cadillac', '#909090', 'Sergio Perez', 11, 'Valtteri Bottas', 77]
].map(([name, color, a, an, b, bn]) => ({ name, color, drivers: [{ name: a, num: an }, { name: b, num: bn }] }));
const drivers = teams.flatMap(t => t.drivers.map(d => ({ ...d, team: t.name, color: t.color })));
const races = [['Australian', 'au', 'Albert Park Circuit'], ['Chinese', 'cn', 'Shanghai International Circuit'], ['Japanese', 'jp', 'Suzuka Circuit'], ['Miami', 'us', 'Miami International Autodrome'], ['Canadian', 'ca', 'Circuit Gilles-Villeneuve'], ['Monaco', 'mc', 'Circuit de Monaco'], ['Barcelona', 'es', 'Circuit de Barcelona-Catalunya'], ['Austrian', 'at', 'Red Bull Ring'], ['British', 'gb', 'Silverstone Circuit'], ['São Paulo', 'br', 'Interlagos'], ['Las Vegas', 'us', 'Las Vegas Strip Circuit'], ['Abu Dhabi', 'ae', 'Yas Marina Circuit']];
const CURRENT = 4;
const race = (i, lockIn) => {
  const start = lockIn + (i - CURRENT + 1) * 168; const hasSprint = [2, 4].includes(i + 1);
  return { season: 2027, round: i + 1, slug: races[i][0].toLowerCase(), name: `${races[i][0]} Grand Prix`, countryCode: races[i][1], country: races[i][0], circuit: races[i][2], hasSprint, totalRounds: races.length,
    sessions: hasSprint ? { fp1: iso(start - 4), sprintQuali: iso(start), sprint: iso(start + 20), quali: iso(start + 24), race: iso(start + 48) } : { fp1: iso(start - 28), fp2: iso(start - 24), fp3: iso(start - 4), quali: iso(start), race: iso(start + 24) },
    trackDetails: { length: '5.412 km', laps: 57, corners: 19, firstGP: 2022, record: '1:29.708' } };
};
const pickSet = n => { const d = i => drivers[(i * 7 + n * 3) % 22].name; const t = i => teams[(i * 3 + n) % 11].name; return { p1: d(0), p2: d(1), p3: d(2), p10: d(3), p11: d(4), p21: d(5), p22: d(6), c1: t(0), c2: t(1), c5: t(2), c6: t(3), c11: t(4), w_race_loser: d(1), w_sprint_gainer: d(8), w_sprint_loser: d(1) }; };
const names = ['Asha Rao', 'Ben Carter', 'Chen Li', 'Dev Player', HOSTILE, 'Elena Rossi', 'Farid Nasser', 'Grace Kim', 'Hugo Martin', 'Ines Costa'];
const totals = [-12, -18, -18, -31, -40, -44, -52, -61, -70, -95];
const board = names.map((name, i) => ({ player_id: i + 1, name, total_score: totals[i], races: 3, is_vip: i === 0 ? 1 : 0, season_driver: drivers[i].name, season_constructor: teams[i % 11].name }));
const seasonRounds = ['australian', 'chinese', 'japanese'].map((slug, i) => ({ round: i + 1, slug, name: `${races[i][0]} Grand Prix` }));
const firstTwo = [[-9, -2], [-4, -6], [-7, -5], [-3, -8], [-14, -10], [-20, -11], [-16, -22], [-25, -19], [-30, -12], [-28, -33]];
const progress = () => ({ rounds: seasonRounds, players: Object.fromEntries(totals.map((total, i) => [i + 1, { scores: [...firstTwo[i], total - firstTwo[i][0] - firstTwo[i][1]], exact: [2, 1, 3], adjusted: [0, 0, 0], extra: 0 }])) });
// Names as somebody could type them, and the real calculation, so that this page can never differ from the app's.
const { summarise, COLORS } = require('../../src/profile');
const own = new Map();
const lineOf = (field, i, k) => ({ field, pick: field.startsWith('c') ? teams[(i + k) % 11].name : drivers[(i * 3 + k) % 22].name, result: 'P4', points: (i + k) % 4 === 0 ? 2 : -(k % 5) });
const profileOf = id => {
  const i = id - 1; const table = board[i]; const all = progress();
  const entries = all.players[id].scores.map((score, r) => ({ kind: 'prediction', round: r + 1, race_slug: seasonRounds[r].slug, race_name: seasonRounds[r].name, score, exact: all.players[id].exact[r], detail: { lines: ['p1', 'p2', 'p3', 'p10', 'p11', 'p21', 'p22', 'c1', 'c2', 'c5', 'c6', 'c11', 'w_race_loser'].map((field, k) => lineOf(field, i + r, k)) } }));
  Object.values(all.players).forEach(player => { player.races = player.scores; });
  return { id, name: table.name, color: null, number: null, ...own.get(id), season: 2027, playing: true, place: [1, 2, 2, 4, 5, 6, 7, 8, 9, 10][i], of: 10, total: table.total_score, champions: { driver: null, constructor: null },
    rounds: entries.map(e => ({ kind: e.kind, round: e.round, slug: e.race_slug, name: e.race_name, score: e.score, exact: e.exact, explained: true })), ...summarise(id, entries, all), seasons: [{ season: 2026, place: 2, of: 6, total: -528, status: 'closed' }] };
};
const result = () => ({ meta: { meeting: 'Japanese Grand Prix', session_name: 'Race', session_type: 'Race', archive_path: 'x/' }, drivers: Object.fromEntries(drivers.map(d => [d.num, { name: d.name.replace(/\S+$/, s => s.toUpperCase()), team: d.team, team_color: d.color }])),
  results: drivers.map((d, i) => ({ position: i + 1, driver_number: String(d.num), gap_to_leader: i ? `+${(i * 3.217).toFixed(3)}` : null, best_lap_time: `1:3${i % 10}.${100 + i}`, laps_completed: i > 19 ? 31 : 53, retired: i > 19, stints: [{ compound: 'MEDIUM' }, { compound: 'HARD' }] })) });

// The same rule as the real server: the choice made last counts.
const { applyChanges } = require('../../src/changes');

function createMock() {
  own.clear();
  const s = { scenario: 'open', isAdmin: true, member: true, playing: true, newcomer: false, invites: [{ id: 2, code: 'BOXBOX22', places: 5, used: 2, people: 'Asha Rao, Ben Carter', link: 'http://localhost/?invite=BOXBOX22' }, { id: 1, code: 'GRIDGRID', places: 1, used: 1, people: 'Chen Li', link: 'http://localhost/?invite=GRIDGRID' }], country: null, slow: 0, boards: 0, hang: 0, silent: null, overtake: false, flag: 'AllClear', nextMs: 500, signedIn: true, version: '9.9.0', fail: null, forecast: false, closed: false, predictions: null, draft: null, seasonPicks: {}, streams: 0, posts: [], failPost: null, delayPost: 0, serverAhead: 0, slug: null };
  const lockIn = () => (s.scenario === 'open' ? 30 : -2);
  const nextRace = () => {
    const status = { open: 'open', locked: 'locked', live: 'locked', complete: 'season_complete' }[s.scenario];
    const r = race(s.scenario === 'complete' ? 11 : CURRENT - 1, s.scenario === 'complete' ? -1600 : lockIn());
    return { ...r, slug: s.slug || r.slug, countryCode: s.country || r.countryCode, serverTime: iso(s.serverAhead), status, isLocked: status !== 'open', lockTime: r.sessions.sprintQuali || r.sessions.quali,
      nextSession: status === 'season_complete' ? null : status === 'open' ? { key: 'fp1', label: 'Practice 1', time: r.sessions.fp1 } : { key: 'sprint', label: 'Sprint', time: r.sessions.sprint } };
  };
  const weather = () => (s.forecast ? { source: 'forecast', airTemp: 22.4, trackTemp: null, humidity: 64, windKmh: 11, raining: false, observedAt: iso(0) }
    : { source: 'live', airTemp: 27.2, trackTemp: 41, humidity: 60, windKmh: 12, raining: false, observedAt: iso(-.05) });
  const liveBoard = () => s.scenario !== 'live' ? { live: false, stale: true, status: null, timing: { drivers: [] }, raceControl: [], pits: null, teamRadio: null, weather: null, nextSession: nextRace().nextSession, fetchedAt: iso(0) } : {
    live: true, stale: false, fetchedAt: iso(0), nextSession: null, weather: weather(),
    status: { session: { Name: 'Race', Type: 'Race', Meeting: { Name: 'Miami Grand Prix' } }, lap_count: { CurrentLap: 23, TotalLaps: 57 }, track_status: { Status: '1', Message: s.flag } },
    timing: { drivers: drivers.map((d, i) => ({ driver_number: String(d.num), name: d.name, acronym: d.name.split(' ').pop().slice(0, 3).toUpperCase(), team: d.team, team_colour: d.color.slice(1), position: String(i + 1), gap_to_leader: i ? `+${(i * 1.4).toFixed(3)}` : null, interval: i ? '+1.400' : null, tyre_compound: i % 3 ? 'HARD' : 'MEDIUM', tyre_laps: 12, last_lap_time: '1:31.204', last_lap_overall_best: i === 2, last_lap_personal_best: i === 4, best_lap_time: '1:30.9', laps_completed: 23, retired: i === 21, in_pit: i === 9, sectors: [{ value: '29.1', overall_best: i === 2 }, { value: '33.0', personal_best: i === 5 }, { value: '28.7' }] })) },
    raceControl: [{ Utc: '2027-05-02T20:31:04', Lap: 21, Message: 'TRACK LIMITS: CAR 4 WARNING' }, { Utc: '2027-05-02T20:10:00', Lap: 9, Message: 'GREEN FLAG' }],
    pits: { drivers: [{ driver_number: '16', acronym: 'LEC', total_stops: 1, pit_stops: [{ stop_number: 1, lap: 18, compound: 'HARD' }] }] },
    teamRadio: { messages: [{ driver_number: '16', acronym: 'LEC', name: 'Charles Leclerc', timestamp: iso(-.1), audio_url: '/api/live/radio-audio?path=x.mp3' }] } };
  const adminStatus = ['completed', 'needs_review', 'failed', 'locked'];
  const get = {
    '/api/config': () => ({ version: s.version, season: 2027, seasonStatus: s.scenario === 'complete' ? 'complete' : 'active', teams, playerColors: COLORS, devLogin: true, rules: { exact: 2, missPerPosition: -1, wildcard: 5, driverChampion: 50, constructorChampion: 25, missedRoundPenalty: -5, newJoinerPenalty: -5, lockMinutes: 1, uniqueWildcards: false, prizeText: null } }),
    '/api/me': () => ({ id: 4, name: 'Dev Player', color: null, number: null, ...own.get(4), isAdmin: s.isAdmin, member: s.member, playing: s.playing, prizeText: s.member ? 'The winner receives a prize.' : null }), '/api/next-race': nextRace, '/api/calendar': () => races.map((_, i) => race(i, lockIn())),
    '/api/my-prediction': () => s.predictions && { season: 2027, race_slug: nextRace().slug, ...s.predictions }, '/api/draft-picks': () => s.draft && { season: 2027, race_slug: nextRace().slug, ...s.draft }, '/api/season-picks': () => ({ ...s.seasonPicks, seasonLockTime: iso(s.scenario === 'open' ? 30 : -400), seasonLocked: s.scenario !== 'open' }),
    '/api/predictions': () => s.scenario === 'open' ? [403, { error: 'hidden', message: 'Picks are hidden until the lock.', code: 'PICKS_HIDDEN' }] : s.scenario === 'complete' ? [] : names.map((user_name, i) => ({ player_id: i + 1, user_name, round: 4, race_name: 'Miami Grand Prix', submitted_at: iso(-4), ...pickSet(i) })),
    '/api/season-leaderboard': () => (s.newcomer ? [...board, { player_id: 11, name: 'Nia New', total_score: 0, races: 0, is_vip: 0, season_driver: null, season_constructor: null }] : board),
    '/api/season-progress': progress,
    '/api/seasons': () => [{ season: 2027, status: s.closed ? 'closed' : 'open', players: 10, winner: s.closed ? 'Asha Rao' : null }, { season: 2026, status: 'closed', players: 6, winner: 'Asha Rao', driver_champion: 'Kimi Antonelli', constructor_champion: 'Mercedes' }],
    '/api/standings/drivers': () => ({ source: 'live', standings: drivers.map((d, i) => ({ position: i + 1, name: d.name, team: d.team, points: 200 - i * 9, wins: i < 3 ? 3 - i : 0, podiums: i < 6 ? 6 - i : 0 })) }),
    '/api/standings/constructors': () => ({ source: 'live', standings: teams.map((t, i) => ({ position: i + 1, team: t.name, points: 380 - i * 31, wins: i < 2 ? 2 : 0 })) }),
    '/api/live/board': url => { // like the server: only the changes, for who has a version
      s.boards += 1;
      if (s.scenario !== 'live') return liveBoard();
      if (!/^v[12]$/.test(url.searchParams.get('have'))) return { ...liveBoard(), version: 'v1', nextMs: s.nextMs, silentSeconds: s.silent };
      if (s.overtake) { // the third passes the second, and is then close behind the leader
        const rows = liveBoard().timing.drivers; const [second, third] = [rows[1], rows[2]];
        Object.assign(third, { position: '2', gap_to_leader: '+0.700', interval: '+0.700' }); Object.assign(second, { position: '3', gap_to_leader: '+12.700', interval: '+12.000' });
        return { version: 'v2', base: 'v1', status: liveBoard().status, nextMs: s.nextMs, fetchedAt: iso(0), timing: { drivers: [rows[0], third, second, ...rows.slice(3)] } };
      }
      return { version: 'v1', base: 'v1', nextMs: s.nextMs, silentSeconds: s.silent, fetchedAt: iso(0), timing: { drivers: liveBoard().timing.drivers.map((row, i) => ({ driver_number: row.driver_number, ...(i === 1 && { gap_to_leader: '+9.876' }), ...(i === 9 && { in_pit: null }) })) } };
    }, '/api/live/weather': weather,
    '/api/live/results': () => [['2027_R04_Sprint.json', 'Sprint', 'Miami Grand Prix', 4, '2027-05-01'], ['2027_R03_Race.json', 'Race', 'Japanese Grand Prix', 3, '2027-03-28'], ['2027_R03_Qualifying.json', 'Qualifying', 'Japanese Grand Prix', 3, '2027-03-27'], ['2027_R02_Race.json', 'Race', 'Chinese Grand Prix', 2, '2027-03-14']].map(([filename, session_name, meeting, round, date]) => ({ filename, session_name, session_type: session_name, meeting, round, date, circuit: races[round - 1][2] })),
    '/api/paddock-news': () => ({ items: [{ title: 'Teams confirm plans for the next round <b>"live"</b>', link: 'https://example.com/1', pubDate: iso(-5) }, { title: 'Bad link', link: 'javascript:alert(1)' }] }),
    '/api/push/key': () => ({ key: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM' }),
    '/api/admin/invites': () => ({ invitations: s.invites, watchers: 12, watcherLimit: 100 }),
    '/api/admin/recordings': () => ({ recordings: [{ session: '2027-03-12_Bahrain_Grand_Prix_Practice_1', started: iso(-30), parts: 12, bytes: 812345 }] }),
    '/api/admin/users': () => board.map(b => ({ id: b.player_id, name: b.name, total_score: b.total_score, is_vip: b.is_vip, linked: b.player_id !== 3, admin: b.player_id === 4, member: b.player_id !== 9, entered: b.player_id < 8 })),
    '/api/admin/link-requests': () => [{ id: 1, google_name: 'Chen Li', google_email: 'chen@example.test', player_id: 3, player_name: 'Chen Li', requested_at: iso(-3) }],
    '/api/admin/races': () => races.map((r, i) => ({ round: i + 1, slug: r[0].toLowerCase(), name: `${r[0]} Grand Prix`, status: adminStatus[i] || 'open', detail: i === 1 ? 'No picks were submitted.' : i === 2 ? 'The race classification is incomplete.' : null, picks: i === 1 ? 0 : i < 4 ? 9 : 0 }))
  };
  const post = {
    '/predict': ({ chosen_at: chosen = Date.now() + s.serverAhead * 3600e3, ...data }) => {
      const newer = Object.fromEntries(Object.entries(s.draft?.times || {}).filter(([id, at]) => at > chosen && s.draft[id] !== data[id]));
      s.predictions = { ...data, submitted_at: iso(s.serverAhead) }; s.chosen = chosen;
      s.draft = Object.keys(newer).length ? { ...data, ...Object.fromEntries(Object.keys(newer).map(id => [id, s.draft[id]])), times: newer, saved_at: s.predictions.submitted_at } : null;
      return { success: true, submitted_at: s.predictions.submitted_at, submitted: data, picks: s.draft || data };
    }, '/api/draft-picks': data => {
      const newer = s.draft && (!s.predictions?.submitted_at || !s.draft.saved_at || s.draft.saved_at >= s.predictions.submitted_at) ? s.draft : null;
      const next = applyChanges({ values: { ...(newer || s.predictions), submitted_at: undefined }, times: newer?.times, floor: s.chosen || Date.parse(s.predictions?.submitted_at || 0), now: Date.now() + s.serverAhead * 3600e3, changes: data.changes });
      s.draft = { ...next.values, times: next.times, saved_at: iso(0) }; return { success: true, saved_at: s.draft.saved_at, picks: s.draft, draft: true };
    },
    '/api/season-picks': data => { const next = applyChanges({ values: { season_driver: s.seasonPicks.season_driver, season_constructor: s.seasonPicks.season_constructor }, times: s.seasonPicks.times, now: Date.now() + s.serverAhead * 3600e3, changes: data.changes }); s.seasonPicks = { ...next.values, times: next.times }; return { success: true, ...s.seasonPicks }; }, '/auth/logout': () => { s.signedIn = false; },
    '/api/finalize': data => ({ success: true, message: 'Scored.', results: [{ round: data.round || 3, name: 'Japanese Grand Prix', status: 'completed', message: 'Scored.' }] }),
    '/api/push/test': () => ({ success: true, message: 'Sent. It should appear in a few seconds.' }),
    '/api/admin/invites': data => { s.invites = [{ id: 3, code: 'PITLANE3', places: data.places, used: 0, people: null, link: 'http://localhost/?invite=PITLANE3' }, ...s.invites]; return { success: true, message: `Code PITLANE3 is ready for ${data.places} people.` }; },
    '/api/admin/delete-invite': data => { s.invites = s.invites.filter(row => row.id !== data.id); return { success: true, message: 'The code no longer works. Everybody who joined stays.' }; },
    '/api/play': () => { s.playing = true; }, '/api/profile': data => { own.set(4, data); return { success: true, ...data }; }, '/api/join': data => { if (/^BOXBOX22$/i.test(data.code)) s.member = true; else return { success: false }; },
    '/api/admin/remove-player': () => ({ success: true, message: 'Removed.' }),
    '/api/admin/test-discord': () => ({ success: true, message: 'Test message sent. Look for it in the Discord channel.' }),
    '/api/rescore': () => ({ success: true, message: 'Round 1 scored again.', changes: [{ player_id: 1, name: 'Asha Rao', before: -6, after: -4 }] })
  };
  const json = (res, code, body) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x'); const p = decodeURIComponent(url.pathname);
    let body = ''; for await (const c of req) body += c;
    const data = body ? JSON.parse(body) : {};
    if (p === '/__test') { Object.assign(s, data.set || {}); return json(res, 200, s); }
    if (p.startsWith('/api/') || p === '/predict' || p.startsWith('/auth/')) {
      if (s.fail && p.startsWith(s.fail)) return json(res, 500, { error: 'server_error', message: 'The server had a problem. Please try again.', code: 'SERVER' });
      if (!s.signedIn && !['/api/config', '/api/next-race', '/api/invite/check'].includes(p)) return json(res, 401, { error: 'unauthorized', message: 'Please sign in.', code: 'AUTH_REQUIRED' });
      if (p === '/api/live/board' && s.hang > 0) { s.hang -= 1; return undefined; } // the request is lost
      if (s.slow) await new Promise(resolve => setTimeout(resolve, s.slow));
      if (req.method === 'POST' && s.delayPost) await new Promise(resolve => setTimeout(resolve, s.delayPost));
      if (!s.member && /^\/(predict|api\/(season-|players|seasons|predictions|my-pred|draft|push))/.test(p)) return json(res, 403, { message: 'This part is for the league.', code: 'MEMBERS_ONLY' });
      if (p === '/api/invite/check' && !/^BOXBOX22$/i.test(data.code)) return json(res, 403, { message: 'That invitation code does not work.', code: 'INVITE_WRONG' });
      if (req.method === 'POST' && s.failPost === p) return json(res, 500, { message: 'The server had a problem. Please try again.', code: 'SERVER' });
      if (req.method === 'POST') { s.posts.push({ path: p, data }); return json(res, 200, post[p]?.(data) || { success: true }); }
      if (p.startsWith('/api/live/telemetry/stream/')) {
        s.streams += 1; res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        const t = setInterval(() => res.write(`data: ${JSON.stringify({ telemetry: { speed: 287, gear: 7, rpm: 11240, throttle: 92, brake: 0 } })}\n\n`), 100);
        res.on('close', () => { s.streams -= 1; clearInterval(t); }); return;
      }
      if (p.startsWith('/api/live/telemetry/archive/')) return json(res, 200, { session: { meeting: 'Japanese Grand Prix', session_name: 'Race' }, fastest_lap: { time: '1:30.965' }, samples: Array.from({ length: 1500 }, (_, i) => ({ d: i * 4, v: 190 + 120 * Math.sin(i / 60), rpm: 9500 + 2000 * Math.sin(i / 25), thr: Math.sin(i / 60) > 0 ? 100 : 0, brk: Math.sin(i / 60) < -.7 ? 1 : 0 })) });
      if (p.startsWith('/api/live/results/')) return json(res, 200, p.includes('Sprint') ? { meta: {}, results: [] } : result());
      if (p === '/api/players/1/scores/australian' || p === '/api/players/4/scores/australian') return json(res, 200, { kind: 'prediction', round: 1, race_name: 'Australian Grand Prix', name: 'Asha Rao', score: -6, exact: 3, detail: { exact: 3, lines: [
        ['p1', 'George Russell', 'P1', 2], ['p2', 'Max Verstappen', 'P6', -4], ['p3', 'Charles Leclerc', 'P22', -19, true], ['p10', 'Pierre Gasly', 'P11', -1], ['p11', 'Liam Lawson', 'P8', -3], ['p21', 'Lance Stroll', 'P22', -1, true], ['p22', 'Fernando Alonso', 'P20', -2],
        ['c1', 'Mercedes', '1', 2], ['c2', 'Ferrari', '4', -2], ['c5', 'Haas', '5-6', 2], ['c6', 'Racing Bulls', '7', -1], ['c11', 'Aston Martin', '10', -1], ['w_race_loser', 'Lando Norris', 'Charles Leclerc', 0]
      ].map(([field, pick, result, points, out]) => ({ field, pick, result, points, ...(out && { out }) })) } });
      if (/scores\/chinese$/.test(p)) return json(res, 200, { kind: 'no_submission', round: 2, race_name: 'Chinese Grand Prix', name: 'Asha Rao', score: -15, exact: 0, detail: { lowest: -10, penalty: -5 } });
      if (/^\/api\/players\/\d+\/profile$/.test(p)) { const id = Number(p.split('/')[3]); return id > 10 ? json(res, 404, { message: 'That player does not exist.', code: 'PLAYER_NOT_FOUND' }) : json(res, 200, profileOf(id)); }
      if (/^\/api\/players\/\d+\/scores$/.test(p)) return json(res, 200, [{ kind: 'prediction', round: 1, race_slug: 'australian', race_name: 'Australian Grand Prix', score: -6, exact: 3, explained: true }, { kind: 'no_submission', round: 2, race_slug: 'chinese', explained: true, race_name: 'Chinese Grand Prix', score: -15 }, { kind: 'prediction', round: 3, race_name: 'Japanese Grand Prix', score: 4 }, { kind: 'adjustment', round: null, race_name: null, score: 5, note: 'Late email picks' }]);
      if (p.startsWith('/api/driver-stats/')) { const name = p.split('/').pop(); const d = drivers.find(x => x.name === name); return json(res, 200, { name, number: d?.num, team: d?.team, teamColour: d?.color, nationality: 'British', dateOfBirth: '1998-02-15', championships: 0, wins: 6, podiums: 26, poles: 8, totalRaces: 154, debut: 2019, asOf: '2026-03' }); }
      const out = get[p]?.(url);
      if (out === undefined) return json(res, 404, { error: 'not_found', message: 'Not found', code: 'NOT_FOUND' });
      return Array.isArray(out) && typeof out[0] === 'number' ? json(res, ...out) : json(res, 200, out);
    }
    const file = path.join(PUBLIC, p === '/' ? 'index.html' : p);
    const found = file.startsWith(PUBLIC) && fs.existsSync(file) && fs.statSync(file).isFile() ? file : path.join(PUBLIC, 'index.html');
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(found)] || 'application/octet-stream', 'Content-Security-Policy': CSP, 'Cache-Control': 'no-store' });
    fs.createReadStream(found).pipe(res);
  });
  return { server, state: s };
}
module.exports = { createMock };
if (require.main === module) createMock().server.listen(Number(process.env.PORT || 4500), () => console.log('mock ready'));
