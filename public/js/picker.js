import { h, icon } from './dom.js';
import { state } from './state.js';
import { openDialog } from './dialog.js';
import { openDriver } from './driver.js';
import { teamBar } from './ui.js';

/** Opens a list of drivers or teams. `taken` maps a name to the place it is already used in. */
export function openPicker({ title, type, value, taken = new Map(), onPick }) {
  const teams = [...state.config.teams].sort((a, b) => a.name.localeCompare(b.name));
  const dialog = openDialog({ title });
  const choose = name => { dialog.close(); onPick(name); };

  const option = (name, color, detail) => {
    const usedIn = name === value ? null : taken.get(name);
    return h('button', {
      class: 'option', type: 'button', disabled: Boolean(usedIn), 'aria-pressed': String(name === value),
      vars: { '--team': color }, on: { click: () => choose(name) }
    }, teamBar(color), h('span', { class: 'option-name' }, name), h('span', { class: 'option-meta' }, usedIn ? `In ${usedIn}` : detail));
  };

  const list = type === 'team'
    ? h('div', { class: 'option-grid' }, teams.map(team => option(team.name, team.color, '')))
    : h('div', { class: 'option-teams' }, teams.map(team => h('section', {},
      h('h3', {}, team.name),
      team.drivers.map(driver => h('div', { class: 'option-row' },
        option(driver.name, team.color, driver.num),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': `${driver.name}, career details`, on: { click: () => openDriver(driver.name) } }, icon('info')))))));
  dialog.set(list, value && h('div', { class: 'button-row' },
    h('button', { class: 'btn btn-quiet', type: 'button', on: { click: () => choose('') } }, 'Clear this pick')));
  (dialog.body.querySelector('[aria-pressed="true"]') || dialog.body.querySelector('.option:not(:disabled)'))?.focus();
}
