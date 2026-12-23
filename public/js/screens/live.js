import { h, fill } from '../dom.js';
import { get, getSaved } from '../api.js';
import { driverByName, myPicks, nextRace, safeColor, simplify, state } from '../state.js';
import { dressedFor } from '../theme.js';
import { dateTime, now, plural, shortRace, surname, time } from '../format.js';
import { band, card, chevron, emptyState, errorState, load, pageHead, shared, skeleton, teamBar, tyre } from '../ui.js';
import { classification, lastResult, openResult, sessionName, weekends } from '../results.js';
import { openLiveDriver, radioItem } from '../telemetry.js';

const LIVE_MS = 5000; // the server usually asks for less
const IDLE_MS = 60000;
// A phone that changes network can lose a request without noticing. Waiting for it would freeze the board.
const GIVE_UP_MS = 6000;
const RETRY_MS = [1000, 2000, 4000, 8000, 15000];
const list = value => (Array.isArray(value) ? value : []).filter(Boolean);

/** The server sends only what changed since the version this screen has (src/live-board.js). */
function complete(last, answer) {
  if (!answer.base) return answer;
  const board = { ...last, ...answer };
  if (answer.timing) {
    const before = new Map(last.timing.drivers.map(row => [row.driver_number, row]));
    board.timing = { drivers: answer.timing.drivers.map(row => ({ ...before.get(row.driver_number), ...row })) };
  }
  return board;
}

export default {
  title: 'Live',
  render(root, { signal }) {
    const top = h('div', {}, skeleton(8));
    const past = h('div');
    nextRace(signal).catch(() => {}); // for the colours of the race, when the app opens here
    const results = shared(() => getSaved('/api/live/results', { signal }));
    root.append(top, card('Session results', past));
    load(past, signal, ({ saved }) => (saved ? getSaved('/api/live/results', { saved }) : results()), pastSessions, { instant: true });

    let idle = null;
    const drawIdle = facts => { const stamp = JSON.stringify(facts); if (stamp !== idle || mode !== null) fill(top, idleView(facts)); idle = stamp; };
    // Between sessions nothing is measured, so what this device has can be shown while the server is asked.
    nextRace(signal, { saved: true }).then(async race => {
      const quiet = Object.values(race.sessions || {}).filter(Boolean).every(at => Math.abs(new Date(at) - now()) > 4 * 3600e3);
      const facts = quiet && race.nextSession && await idleFacts(race.nextSession, () => getSaved('/api/live/results', { saved: true }), signal, true);
      if (facts?.data && mode === null && !signal.aborted) drawIdle(facts);
    }).catch(() => {});

    let timer; let mode = null; let feeds = null; let last = null; let failures = 0; let running = null;
    const tick = async () => {
      clearTimeout(timer);
      // Only one request at a time: two answers in the wrong order would mix up the board.
      running?.abort();
      if (signal.aborted || document.hidden) return;
      const mine = running = new AbortController();
      let wait = IDLE_MS;
      try {
        const answer = await get(`/api/live/board${last ? `?have=${encodeURIComponent(last.version)}` : ''}`, { signal: AbortSignal.any([signal, mine.signal]), timeoutMs: GIVE_UP_MS });
        if (mine !== running) return;
        failures = 0;
        const board = last = complete(last, answer);
        const isLive = board.live && list(board.timing?.drivers).length > 0;
        wait = board.nextMs || (isLive ? LIVE_MS : IDLE_MS);
        if (isLive) {
          if (mode !== 'live') { feeds = liveLayout(signal); fill(top, feeds.el); }
          feeds.update(board);
        } else if (mode !== 'idle') {
          const facts = await idleFacts(board.nextSession, results, signal);
          if (mine !== running) return;
          drawIdle(facts);
        }
        mode = isLive ? 'live' : 'idle';
      } catch (error) {
        if (signal.aborted || mine !== running) return;
        wait = RETRY_MS[Math.min(failures, RETRY_MS.length - 1)];
        failures += 1;
        if (mode === 'live') feeds.lost();
        else if (mode !== 'idle') { fill(top, pageHead('Live'), errorState(error, tick)); mode = 'error'; }
      }
      timer = setTimeout(tick, wait);
    };
    window.addEventListener('online', () => tick(), { signal });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); }, { signal });
    signal.addEventListener('abort', () => clearTimeout(timer));
    tick();
  }
};

/** What to show without a session: the next one and the last result. */
async function idleFacts(next, results, signal, saved = false) {
  return { next, ...await lastResult(await results().catch(() => []), signal, saved) };
}

function idleView({ next, session, data }) {
  const head = pageHead('Live', next ? `Next: ${next.label}, ${dateTime(next.time)}` : 'No session is running.');
  if (data) return [head, card(`Latest result: ${shortRace(session.meeting)}, ${sessionName(session)}`, classification(data, session.filename))];
  return [head, emptyState('Nothing to show yet', 'Timing appears here as soon as a session starts.')];
}

function pastSessions(items) {
  const groups = weekends(list(items).filter(i => !/practice/i.test(sessionName(i))));
  if (!groups.length) return emptyState('No saved sessions yet');
  return h('ul', { class: 'weekend-list' }, groups.map(g => h('li', {},
    h('div', {}, h('strong', {}, shortRace(g.meeting)), h('small', { class: 'muted' }, [g.round && `Round ${g.round}`, g.circuit].filter(Boolean).join(' \u00b7 '))),
    h('div', { class: 'button-row' }, g.sessions.map(s => h('button', { class: 'btn btn-secondary btn-small', type: 'button', on: { click: () => openResult(s) } }, sessionName(s)))))));
}

const FLAGS = [[/red/i, 'red', 'Red flag'], [/vsc/i, 'yellow', 'Virtual safety car'], [/sc|safety/i, 'yellow', 'Safety car'], [/yellow/i, 'yellow', 'Yellow flag'], [/clear|green/i, 'green', 'Track clear']];

// On the road in a race: a second behind the car ahead is this many pixels, up to a limit so that everybody fits.
const ROAD = { perSecond: 5, most: 64 };
const seconds = value => (/^\+?\d+(\.\d+)?$/.test(value || '') ? Number(String(value).replace('+', '')) : null);
function behind(row, ahead) {
  if (!ahead) return 0;
  const own = seconds(row.interval);
  if (own !== null) return own;
  const [mine, theirs] = [seconds(row.gap_to_leader), String(ahead.position) === '1' ? 0 : seconds(ahead.gap_to_leader)];
  return mine === null || theirs === null ? Infinity : Math.max(0, mine - theirs); // laps behind, or out
}

const still = matchMedia('(prefers-reduced-motion: reduce)');
/**
 * Keeps one table row per driver. A row is only filled again when something in it changed, so a tap is not lost,
 * and a driver who wins or loses a place slides there.
 */
function drawRows(body, rows, drawn, look, cells) {
  const before = new Map(rows.map(({ driver_number: id }) => [id, drawn.get(id)?.el.offsetTop]));
  const moving = [];
  rows.forEach((row, i) => {
    const id = row.driver_number;
    if (!drawn.has(id)) drawn.set(id, { el: h('tr'), stamp: null, position: row.position });
    const known = drawn.get(id);
    const { class: classes, space } = look(row, i);
    known.el.className = classes.filter(Boolean).join(' ');
    known.el.style.setProperty('--space', `${space}px`);
    const stamp = JSON.stringify(row);
    if (stamp !== known.stamp) {
      const focused = known.el.contains(document.activeElement);
      fill(known.el, cells(row));
      if (focused) known.el.querySelector('button')?.focus();
      known.stamp = stamp;
    }
    if (known.position !== row.position) { moving.push(id); known.position = row.position; }
    if (body.children[i] !== known.el) body.insertBefore(known.el, body.children[i] || null);
  });
  while (body.children.length > rows.length) body.lastChild.remove();
  if (still.matches || document.hidden) return;
  for (const id of moving) {
    const { el } = drawn.get(id);
    const from = before.get(id) - el.offsetTop;
    if (from) for (const cell of el.children) cell.animate([{ transform: `translateY(${from}px)` }, { transform: 'none' }], { duration: 700, easing: 'cubic-bezier(.6, 0, .2, 1)' });
  }
}

/** The player's own calls against the race as it stands. Nothing here is a score. */
function picksNow(picks, drivers) {
  const place = new Map(drivers.map(row => [simplify(row.name), row]));
  return h('ul', { class: 'picks-now' }, [1, 2, 3, 10, 11, 21, 22].filter(p => picks[`p${p}`]).map(p => {
    const name = picks[`p${p}`];
    const row = place.get(simplify(name)) || drivers.find(d => String(d.driver_number) === String(driverByName(name)?.num));
    const now = row?.retired ? drivers.length : Number(row?.position) || null; // the rules count a retirement as last
    const off = now && Math.abs(now - p);
    return h('li', { class: off === 0 && 'is-exact' }, h('b', { class: 'code' }, `P${p}`), h('span', {}, h('strong', {}, surname(name)),
      h('small', {}, !now ? 'No position' : `${off === 0 ? 'Exact' : `${row.retired ? 'Out' : `Now P${now}`}, ${off} off`}`)));
  }));
}

function liveLayout(signal) {
  const title = h('h1'); const sub = h('p'); const track = h('p', { class: 'track-flag' });
  const quiet = h('p', { class: 'notice', role: 'status', hidden: true });
  const body = h('tbody'); const control = h('div'); const pits = h('div'); const radio = h('div');
  const mineCount = h('span', { class: 'muted' }); const mineList = h('div');
  const mine = h('details', { class: 'card mine', hidden: true, open: matchMedia('(min-width: 900px)').matches }, h('summary', {}, h('h2', {}, 'Your picks right now'), mineCount, chevron()), mineList);
  let picks = null; let asked = false; let table; let latest;
  const el = h('div', {},
    h('div', { class: 'hero hero-live' }, band(dressedFor(), h('div', { class: 'live-title' }, h('div', {}, title, sub), track))),
    quiet, mine,
    h('div', { class: 'live-grid' },
      h('div', {}, h('p', { class: 'fine road-hint' }, 'More space means a bigger gap on track. A thick line joins cars less than a second apart.'), h('div', { class: 'table-wrap' }, table = h('table', { class: 'table table-live' },
        h('thead', {}, h('tr', {}, h('th', { class: 'num' }, 'Pos'), h('td', { class: 'road' }), h('th', {}, 'Driver'), h('th', {}, 'Tyre'), h('th', { class: 'num' }, 'Gap'),
          h('th', { class: 'num wide-only' }, 'Interval'), h('th', { class: 'num' }, 'Last'), h('th', { class: 'num wide-only' }, 'Best'),
          ['S1', 'S2', 'S3'].map(s => h('th', { class: 'num wide-only' }, s)))), body))),
      h('div', { class: 'stack' }, card('Race control', control), card('Pit stops', pits), card('Team radio', radio))));

  const pace = (value, overall, personal) => h('td', { class: ['num', 'wide-only', overall ? 'is-overall' : personal && 'is-personal'] }, value || '\u00b7');
  // Panels are only redrawn when their data changes, so reading or tapping is not interrupted.
  const seen = new Map(); const drawn = new Map();
  // The time of the fastest lap seen so far, so that only a new one lights up.
  let fastest = null;
  const newBest = row => { if (!row.last_lap_overall_best || !row.last_lap_time || row.last_lap_time === fastest) return false; const first = fastest === null; fastest = row.last_lap_time; return !first; };
  const panel = (key, data, target, draw) => {
    const stamp = JSON.stringify(data ?? null);
    if (seen.get(key) === stamp) return;
    seen.set(key, stamp);
    fill(target, draw());
  };

  return {
    el,
    lost: () => { sub.textContent = 'Connection lost. Trying again.'; },
    update(board) {
      latest = board;
      const session = board.status?.session;
      const laps = board.status?.lap_count;
      title.textContent = `${shortRace(session?.Meeting?.Name) || 'Live'}: ${session?.Name || 'session'}`;
      sub.textContent = [laps?.CurrentLap && `Lap ${laps.CurrentLap}${laps.TotalLaps ? ` of ${laps.TotalLaps}` : ''}`, `updated ${time(board.fetchedAt || new Date())}`, board.stale && 'our server is catching up'].filter(Boolean).join(' \u00b7 ');
      quiet.hidden = !board.silentSeconds;
      quiet.textContent = board.silentSeconds ? `Formula 1 has sent nothing for ${board.silentSeconds} seconds. These times may be old. The app keeps trying to connect.` : '';
      const message = board.status?.track_status?.Message || '';
      const flag = FLAGS.find(([re]) => re.test(message));
      track.hidden = !message;
      track.className = `track-flag flag-${flag?.[1] || 'green'}`;
      track.textContent = flag?.[2] || message;

      const rows = list(board.timing.drivers);
      const racing = /^(race|sprint)$/i.test(session?.Name || '');
      const green = !flag?.[1] || flag[1] === 'green'; // behind a safety car everybody is close
      table.classList.toggle('is-race', racing);
      el.querySelector('.road-hint').hidden = !racing;
      const gaps = rows.map((row, i) => behind(row, rows[i - 1]));
      const fights = i => racing && green && i > 0 && gaps[i] < 1 && !rows[i]?.retired && !rows[i - 1].retired;
      drawRows(body, rows, drawn, (row, i) => ({
        class: [row.retired && 'is-out', fights(i) && 'is-fight', fights(i + 1) && 'is-chased', newBest(row) && 'is-fastest'],
        space: racing ? Math.round(Math.min(ROAD.most, Math.max(0, gaps[i] - 1) * ROAD.perSecond)) : 0
      }), row => [
        h('td', { class: 'num strong' }, row.position || '\u00b7'),
        h('td', { class: 'road', vars: { '--team': safeColor(row.team_colour) } }, h('span')),
        h('td', {}, h('button', { class: 'text-btn name-cell', type: 'button', data: { driver: row.driver_number }, 'aria-label': `${row.name || row.acronym}, live details`, on: { click: () => openLiveDriver(row, latest) } },
          teamBar(safeColor(row.team_colour)), h('span', {}, row.acronym || row.name))),
        h('td', {}, h('span', { class: 'tyres' }, tyre(row.tyre_compound), row.tyre_laps && h('small', { class: 'muted' }, row.tyre_laps))),
        h('td', { class: 'num' }, row.retired ? h('span', { class: 'tag tag-red' }, 'Out') : row.in_pit ? h('span', { class: 'tag tag-gold' }, 'Pit') : String(row.position) === '1' ? 'Leader' : row.gap_to_leader || '\u00b7'),
        h('td', { class: 'num wide-only' }, String(row.position) === '1' ? '' : row.interval || '\u00b7'),
        h('td', { class: ['num', row.last_lap_overall_best ? 'is-overall' : row.last_lap_personal_best && 'is-personal'] }, row.last_lap_time || '\u00b7'),
        h('td', { class: 'num wide-only' }, row.best_lap_time || '\u00b7'),
        [0, 1, 2].map(i => pace(row.sectors?.[i]?.value, row.sectors?.[i]?.overall_best, row.sectors?.[i]?.personal_best))]);

      if (/^race$/i.test(session?.Name || '') && state.me?.playing && !asked) {
        asked = true;
        nextRace(signal).then(race => (race.status === 'locked' ? myPicks(race, signal) : null)).then(found => { picks = found?.submitted || null; }).catch(() => { asked = false; });
      }
      mine.hidden = !picks;
      if (picks) panel('mine', rows.map(row => [row.driver_number, row.position, row.retired]), mineList, () => {
        const calls = picksNow(picks, rows);
        mineCount.textContent = `${calls.querySelectorAll('.is-exact').length} of ${calls.children.length} exact`;
        return calls;
      });

      const messages = list(board.raceControl).slice(0, 25);
      panel('control', messages, control, () => messages.length ? h('ul', { class: 'feed' }, messages.map(m => h('li', { class: 'feed-item' },
        h('small', { class: 'muted' }, [m.Lap && `Lap ${m.Lap}`, m.Utc && time(/z$/i.test(m.Utc) ? m.Utc : `${m.Utc}Z`)].filter(Boolean).join(' \u00b7 ')), h('p', {}, m.Message)))) : h('p', { class: 'muted' }, 'No messages yet.'));
      const stops = list(board.pits?.drivers).filter(d => d.total_stops > 0);
      panel('pits', stops, pits, () => stops.length ? h('ul', { class: 'feed' }, stops.map(d => h('li', { class: 'feed-item feed-row' }, h('strong', {}, d.acronym || d.name), h('span', { class: 'tyres' }, list(d.pit_stops).map(p => tyre(p.compound))), h('span', { class: 'muted' }, plural(d.total_stops, 'stop'))))) : h('p', { class: 'muted' }, 'No stops yet.'));
      const clips = list(board.teamRadio?.messages).slice(0, 15);
      panel('radio', clips, radio, () => clips.length ? h('ul', { class: 'feed' }, clips.map(m => radioItem(m))) : h('p', { class: 'muted' }, 'No radio yet.'));
    }
  };
}
