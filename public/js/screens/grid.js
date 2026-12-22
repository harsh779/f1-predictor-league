import { h } from '../dom.js';
import { state } from '../state.js';
import { pageHead } from '../ui.js';
import { plural } from '../format.js';
import { driverLink } from '../driver.js';

export default {
  title: 'Grid',
  render(root) {
    const { teams, season } = state.config;
    root.append(pageHead(`${season} grid`, `${plural(teams.length, 'team')} and ${plural(teams.flatMap(t => t.drivers).length, 'driver')}. Choose a driver for career details.`),
      h('div', { class: 'team-grid' }, teams.map(t => h('section', { class: 'card team-card', vars: { '--team': t.color } }, h('h2', { class: 'card-title' }, t.name),
        h('ul', {}, t.drivers.map(d => h('li', {}, h('span', { class: 'driver-number' }, d.num), driverLink(d.name))))))));
  }
};
