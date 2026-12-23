import { h } from './dom.js';
import { getSaved } from './api.js';
import { openDialog } from './dialog.js';
import { load } from './ui.js';
import { plural, properName, shortRace, signed } from './format.js';
import { PICK_GROUPS } from './screens/predict.js';

/** One race of one player, pick by pick. The server stored it when the race was scored. */
export function openScore({ playerId, season, slug }, signal) {
  const body = h('div');
  const dialog = openDialog({ title: 'Round score', content: body });
  load(body, signal, ask => getSaved(`/api/players/${playerId}/scores/${encodeURIComponent(slug)}?season=${season}`, ask), data => {
    dialog.setTitle(`${shortRace(data.race_name)}: ${properName(data.name)}`);
    return explain(data);
  }, { rows: 8, instant: true });
}

function explain({ kind, score, detail }) {
  const total = h('p', { class: 'score-total' }, h('span', {}, 'Total'), h('b', { class: 'num' }, signed(score)));
  if (kind === 'no_submission') {
    return [h('p', {}, 'No picks were submitted for this race.'), detail && h('dl', { class: 'pick-list' },
      h('div', {}, h('dt', {}, 'Lowest score of the round'), h('dd', { class: 'num' }, signed(detail.lowest))),
      h('div', {}, h('dt', {}, 'For missing the race'), h('dd', { class: 'num' }, signed(detail.penalty)))), total];
  }
  if (!detail) return [h('p', { class: 'muted' }, 'This score is from before the app kept the details.'), total];
  const line = new Map(detail.lines.map(item => [item.field, item]));
  return [
    h('p', { class: 'muted' }, `${plural(detail.exact, 'exact call')} out of ${detail.lines.length}.`),
    PICK_GROUPS.map(group => {
      const rows = group.fields.filter(([id]) => line.has(id));
      return rows.length > 0 && h('table', { class: 'table table-score' }, h('caption', {}, group.title),
        h('thead', { class: 'sr-only' }, h('tr', {}, h('th', {}, 'Pick'), h('th', {}, 'Result'), h('th', {}, 'Points'))),
        h('tbody', {}, rows.map(([id, label, code]) => {
          const { pick, result, out, points } = line.get(id);
          const wildcard = group.group === 'wildcard';
          return h('tr', { class: points > 0 && 'is-hit' },
            h('td', {}, h('small', { class: 'muted' }, wildcard ? label : `${label} (${code})`), h('strong', {}, pick)),
            h('td', {}, h('small', { class: 'muted' }, wildcard ? 'Was' : 'Finished'), h('span', {}, wildcard ? result || 'Nobody' : group.group === 'team' ? `Team ${result}` : result, out && h('small', { class: 'muted' }, ' did not finish'))),
            h('td', { class: 'num strong' }, points === 0 ? '0' : signed(points)));
        })));
    }), total];
}
