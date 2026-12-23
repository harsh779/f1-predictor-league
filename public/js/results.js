import { h, icon } from './dom.js';
import { getSaved } from './api.js';
import { openDialog } from './dialog.js';
import { emptyState, load, teamBar, tyre } from './ui.js';
import { properName } from './format.js';
import { driverByName, safeColor } from './state.js';
import { openTelemetryChart } from './telemetry.js';

const ORDER = ['practice 1', 'practice 2', 'practice 3', 'sprint qualifying', 'sprint', 'qualifying', 'race'];
export const sessionName = s => (/^sprint race$/i.test(s.session_type || '') ? 'Sprint' : s.session_name || s.session_type || 'Session');
const rank = s => { const i = ORDER.indexOf(sessionName(s).toLowerCase()); return i < 0 ? 99 : i; };

/** Groups saved sessions into weekends, newest weekend first. */
export function weekends(list) {
  const groups = new Map();
  for (const item of list) {
    const key = `${String(item.date || item.filename).slice(0, 4)}:${item.meeting}`;
    if (!groups.has(key)) groups.set(key, { meeting: item.meeting, circuit: item.circuit, round: item.round, date: item.date, sessions: [] });
    const group = groups.get(key);
    if (!group.sessions.some(s => sessionName(s) === sessionName(item))) group.sessions.push(item);
    if (String(item.date) > String(group.date)) group.date = item.date;
  }
  return [...groups.values()]
    .map(g => ({ ...g, sessions: g.sessions.sort((a, b) => rank(a) - rank(b)) }))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

export function classification(data, filename) {
  const rows = [...(data.results || [])].sort((a, b) => (a.position || 99) - (b.position || 99));
  if (!rows.length) return emptyState('No classification yet', 'This session was saved without results. An administrator can enter them.');
  const chart = Boolean(data.meta?.archive_path) && filename;
  return h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
    h('thead', {}, h('tr', {}, h('th', { class: 'num' }, 'Pos'), h('th', {}, 'Driver'), h('th', { class: 'num' }, 'Gap'),
      h('th', { class: 'num wide-only' }, 'Best lap'), h('th', { class: 'num wide-only' }, 'Laps'), h('th', {}, 'Tyres'), chart && h('th', {}, h('span', { class: 'sr-only' }, 'Telemetry')))),
    h('tbody', {}, rows.map(row => {
      const info = data.drivers?.[row.driver_number] || {};
      const name = properName(info.name || info.acronym || `No. ${row.driver_number}`);
      const color = safeColor(info.team_color || info.team_colour || driverByName(name)?.color);
      return h('tr', {},
        h('td', { class: 'num strong' }, row.position || 'n/a'),
        h('td', {}, h('span', { class: 'name-cell' }, teamBar(color), h('span', {}, name, h('small', {}, info.team))), row.retired && h('span', { class: 'tag tag-red' }, 'Retired')),
        h('td', { class: 'num' }, row.position === 1 ? 'Leader' : row.gap_to_leader || '\u00b7'),
        h('td', { class: 'num wide-only' }, row.best_lap_time || '\u00b7'),
        h('td', { class: 'num wide-only' }, row.laps_completed || '\u00b7'),
        h('td', {}, h('span', { class: 'tyres' }, (row.stints || []).map(s => tyre(s.compound)))),
        chart && h('td', {}, h('button', { class: 'icon-btn', type: 'button', 'aria-label': `${name} telemetry chart`,
          on: { click: () => openTelemetryChart({ filename, number: row.driver_number, name, color, bestLap: row.best_lap_time }) } }, icon('chart'))));
    }))));
}

export const fetchResult = (filename, signal, saved = false) => getSaved(`/api/live/results/${encodeURIComponent(filename)}`, { signal, saved });

/** The newest session with a classification. Some are saved without one. */
export async function lastResult(sessions, signal, saved = false) {
  const newest = (Array.isArray(sessions) ? sessions : []).filter(s => s?.date).sort((a, b) => String(b.date).localeCompare(String(a.date)));
  for (const session of newest.slice(0, 4)) {
    const data = await fetchResult(session.filename, signal, saved).catch(() => null);
    if (data?.results?.length) return { session, data };
  }
  return {};
}

export function openResult(session) {
  const abort = new AbortController();
  const dialog = openDialog({ title: `${session.meeting}: ${sessionName(session)}`, size: 'wide', onClose: () => abort.abort() });
  load(dialog.body, abort.signal, ({ saved }) => fetchResult(session.filename, abort.signal, saved), data => classification(data, session.filename), { instant: true });
}
