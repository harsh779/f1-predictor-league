import { h } from '../dom.js';
import { getSaved } from '../api.js';
import { plural, properName } from '../format.js';
import { emptyState, linkButton, load, pageHead } from '../ui.js';

const summary = s => (s.winners?.length > 1 ? `Shared by ${new Intl.ListFormat('en').format(s.winners.map(name => properName(name)))}` : s.winner ? `Won by ${properName(s.winner.name ?? s.winner)}` : s.status === 'closed' ? 'Complete' : 'In progress');

export default {
  title: 'Past seasons',
  render(root, { signal }) {
    const body = h('div');
    root.append(pageHead('Seasons', 'Every league season and its winner.'), body);
    load(body, signal, ask => getSaved('/api/seasons', ask), seasons => seasons.length
      ? h('ul', { class: 'season-list' }, [...seasons].sort((a, b) => b.season - a.season).map(s => h('li', { class: 'card' },
        h('div', { class: 'grow' }, h('h2', {}, s.season), h('p', {}, summary(s), s.players > 0 && h('span', { class: 'muted' }, `, ${plural(s.players, 'player')}`)),
          s.driver_champion && h('p', { class: 'muted' }, `World champions: ${[s.driver_champion, s.constructor_champion].filter(Boolean).join(' and ')}`)),
        linkButton(`#/standings/season/${s.season}`, 'Standings', 'secondary'))))
      : emptyState('No seasons yet'), { instant: true });
  }
};
