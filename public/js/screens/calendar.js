import { h } from '../dom.js';
import { getSaved } from '../api.js';
import { nextRace, state } from '../state.js';
import { dateRange, dateTime, plural, sessionList, shortRace, zone } from '../format.js';
import { chevron, emptyState, flag, load, pageHead } from '../ui.js';

export default {
  title: 'Calendar',
  render(root, { signal }) {
    const body = h('div');
    root.append(pageHead(`${state.config.season} calendar`, `Times are in your time zone (${zone()}).`), body);
    load(body, signal, async () => ({ races: await getSaved('/api/calendar', { signal }), next: await nextRace(signal).catch(() => null) }), ({ races, next }) => {
      if (!races.length) return emptyState('The calendar is not published yet');
      const current = next?.status !== 'season_complete' && next?.round;
      return [h('p', { class: 'muted' }, `${plural(races.length, 'round')}, ${races.filter(r => r.hasSprint).length} with a Sprint.`),
        h('ol', { class: 'calendar' }, races.map(r => {
          const past = new Date(r.sessions?.race) < new Date();
          return h('li', {}, h('details', { class: ['race', r.round === current ? 'is-next' : past && 'is-past'], open: r.round === current },
            h('summary', {}, h('span', { class: 'race-round' }, r.round), flag(r), h('span', { class: 'grow' }, h('strong', {}, shortRace(r.name)), h('small', { class: 'muted' }, r.circuit)),
              r.hasSprint && h('span', { class: 'tag tag-gold' }, 'Sprint'), r.round === current && h('span', { class: 'tag tag-red' }, next.status === 'locked' ? 'Now' : 'Next'),
              h('span', { class: 'race-dates' }, dateRange(r.sessions)), chevron()),
            h('ul', { class: 'schedule' }, sessionList(r.sessions).map(s => h('li', {}, h('span', {}, s.label), h('time', { datetime: s.time }, dateTime(s.time)))))));
        }))];
    }, { rows: 10 });
  }
};
