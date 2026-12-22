import { h } from './dom.js';
import { getSaved } from './api.js';
import { openDialog } from './dialog.js';
import { load, teamBar } from './ui.js';
import { monthYear } from './format.js';
import { driverByName, safeColor } from './state.js';

export const driverLink = (name, label = name) => name
  ? h('button', { class: 'text-btn', type: 'button', 'aria-label': `${name}, career details`, on: { click: () => openDriver(name) } }, label)
  : h('span', { class: 'muted' }, 'None');

export function openDriver(name) {
  const abort = new AbortController();
  const known = driverByName(name);
  const dialog = openDialog({ title: name, size: 'small', onClose: () => abort.abort() });
  load(dialog.body, abort.signal, () => getSaved(`/api/driver-stats/${encodeURIComponent(name)}`, { signal: abort.signal }), s => {
    const age = s.dateOfBirth ? Math.floor((Date.now() - new Date(s.dateOfBirth)) / 31557600000) : null;
    const facts = [['Championships', s.championships], ['Wins', s.wins], ['Podiums', s.podiums], ['Poles', s.poles], ['Races', s.totalRaces], ['Debut', s.debut]];
    return h('div', { class: 'driver-profile' },
      h('div', { class: 'driver-head' },
        /^https:\/\//.test(s.headshot || '') && h('img', { src: s.headshot, alt: '', width: 88, height: 88, on: { error: e => e.target.remove() } }),
        h('div', {},
          h('p', { class: 'driver-team' }, teamBar(safeColor(s.teamColour || known?.color)), s.team || known?.team || 'No current team'),
          h('p', { class: 'muted' }, [s.number && `No. ${s.number}`, s.nationality, age && `${age} years old`].filter(Boolean).join(' \u00b7 ')))),
      s.rookie ? h('p', { class: 'notice' }, 'Rookie season.') : h('dl', { class: 'stat-grid' },
        facts.map(([label, value]) => h('div', {}, h('dt', {}, label), h('dd', {}, value ?? 'n/a')))),
      s.asOf && h('p', { class: 'fine' }, `Career totals as of ${monthYear(s.asOf)}`));
  });
}
