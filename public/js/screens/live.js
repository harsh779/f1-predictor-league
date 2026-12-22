import { h, fill } from '../dom.js';
import { get, getSaved } from '../api.js';
import { safeColor } from '../state.js';
import { dateTime, plural, shortRace, time } from '../format.js';
import { card, emptyState, errorState, load, pageHead, shared, skeleton, teamBar, tyre } from '../ui.js';
import { classification, fetchResult, openResult, sessionName, weekends } from '../results.js';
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
    const results = shared(() => getSaved('/api/live/results', { signal }));
    root.append(top, card('Session results', past));
    load(past, signal, results, pastSessions);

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
          if (mode !== 'live') { feeds = liveLayout(); fill(top, feeds.el); }
          feeds.update(board);
        } else if (mode !== 'idle') {
          const idle = await idleView(board, results, signal);
          if (mine !== running) return;
          fill(top, idle);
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

async function idleView(board, results, signal) {
  const next = board.nextSession;
  const head = pageHead('Live', next ? `Next: ${next.label}, ${dateTime(next.time)}` : 'No session is running.');
  const latest = list(await results().catch(() => [])).filter(r => r.date).sort((a, b) => String(b.date).localeCompare(String(a.date)));
  // Skip sessions saved without a classification, so the last real result shows.
  for (const session of latest.slice(0, 4)) {
    const data = await fetchResult(session.filename, signal).catch(() => null);
    if (data?.results?.length) return [head, card(`Latest result: ${shortRace(session.meeting)}, ${sessionName(session)}`, classification(data, session.filename))];
  }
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

function liveLayout() {
  const title = h('h1'); const sub = h('p', { class: 'muted' }); const track = h('p', { class: 'track-flag' });
  const quiet = h('p', { class: 'notice', role: 'status', hidden: true });
  const body = h('tbody'); const control = h('div'); const pits = h('div'); const radio = h('div');
  const el = h('div', {},
    h('div', { class: 'page-head' }, h('div', {}, title, sub), track),
    quiet,
    h('div', { class: 'live-grid' },
      h('div', { class: 'table-wrap' }, h('table', { class: 'table table-live' },
        h('thead', {}, h('tr', {}, h('th', { class: 'num' }, 'Pos'), h('th', {}, 'Driver'), h('th', {}, 'Tyre'), h('th', { class: 'num' }, 'Gap'),
          h('th', { class: 'num wide-only' }, 'Interval'), h('th', { class: 'num' }, 'Last'), h('th', { class: 'num wide-only' }, 'Best'),
          ['S1', 'S2', 'S3'].map(s => h('th', { class: 'num wide-only' }, s)))), body)),
      h('div', { class: 'stack' }, card('Race control', control), card('Pit stops', pits), card('Team radio', radio))));

  const pace = (value, overall, personal) => h('td', { class: ['num', 'wide-only', overall ? 'is-overall' : personal && 'is-personal'] }, value || '\u00b7');
  // Panels are only redrawn when their data changes, so reading or tapping is not interrupted.
  const seen = new Map();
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
      const session = board.status?.session;
      const laps = board.status?.lap_count;
      title.textContent = `${shortRace(session?.Meeting?.Name) || 'Live'}: ${session?.Name || 'session'}`;
      sub.textContent = [laps?.CurrentLap && `Lap ${laps.CurrentLap}${laps.TotalLaps ? ` of ${laps.TotalLaps}` : ''}`, `updated ${time(board.fetchedAt || new Date())}`, board.stale && 'our server is catching up'].filter(Boolean).join(' \u00b7 ');
      quiet.hidden = !board.silentSeconds;
      quiet.textContent = board.silentSeconds ? `Formula 1 has sent nothing for ${board.silentSeconds} seconds. These times may be old. The app keeps trying to connect.` : '';
      const message = board.status?.track_status?.Message || '';
      const state = FLAGS.find(([re]) => re.test(message));
      track.hidden = !message;
      track.className = `track-flag flag-${state?.[1] || 'green'}`;
      track.textContent = state?.[2] || message;

      const focused = document.activeElement?.closest?.('.table-live')?.contains(document.activeElement) ? document.activeElement.dataset.driver : null;
      fill(body, list(board.timing.drivers).map(row => h('tr', { class: row.retired && 'is-out' },
        h('td', { class: 'num strong' }, row.position || '\u00b7'),
        h('td', {}, h('button', { class: 'text-btn name-cell', type: 'button', data: { driver: row.driver_number }, 'aria-label': `${row.name || row.acronym}, live details`, on: { click: () => openLiveDriver(row, board) } },
          teamBar(safeColor(row.team_colour)), h('span', {}, row.acronym || row.name)),
        row.retired ? h('span', { class: 'tag tag-red' }, 'Out') : row.in_pit && h('span', { class: 'tag tag-gold' }, 'Pit')),
        h('td', {}, h('span', { class: 'tyres' }, tyre(row.tyre_compound), row.tyre_laps && h('small', { class: 'muted' }, row.tyre_laps))),
        h('td', { class: 'num' }, String(row.position) === '1' ? 'Leader' : row.gap_to_leader || '\u00b7'),
        h('td', { class: 'num wide-only' }, String(row.position) === '1' ? '' : row.interval || '\u00b7'),
        h('td', { class: ['num', row.last_lap_overall_best ? 'is-overall' : row.last_lap_personal_best && 'is-personal'] }, row.last_lap_time || '\u00b7'),
        h('td', { class: 'num wide-only' }, row.best_lap_time || '\u00b7'),
        [0, 1, 2].map(i => pace(row.sectors?.[i]?.value, row.sectors?.[i]?.overall_best, row.sectors?.[i]?.personal_best)))));
      if (focused) body.querySelector(`[data-driver="${CSS.escape(focused)}"]`)?.focus();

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
