import { h } from '../dom.js';
import { getSaved } from '../api.js';
import { nextRace, state } from '../state.js';
import { dateTime, plural, properName, shortRace, surname } from '../format.js';
import { card, chevron, countdownView, emptyState, linkButton, load, pageHead } from '../ui.js';
import { driverLink } from '../driver.js';
import { PICK_GROUPS, predictTabs } from './predict.js';

export default {
  title: 'Everyone\u2019s picks',
  render(root, { signal }) {
    const body = h('div');
    root.append(predictTabs('picks'), body);
    const reload = () => load(body, signal, async () => {
      const race = await nextRace(signal);
      try { return { race, rows: await getSaved('/api/predictions', { signal }) }; }
      catch (error) { if (error.code === 'PICKS_HIDDEN' || error.status === 403) return { race, hidden: true }; throw error; }
    }, data => view(data, signal, reload), { rows: 6 });
    reload();
  }
};

function view({ race, rows, hidden }, signal, reload) {
  if (hidden) return [pageHead(shortRace(race.name), `Round ${race.round}`),
    h('div', { class: 'state' }, h('p', { class: 'state-title' }, 'Picks stay secret until the lock'),
      countdownView(race.lockTime, signal, reload), h('p', {}, `Everyone\u2019s picks appear here at ${dateTime(race.lockTime)}.`), linkButton('#/predict', 'Go to your picks'))];
  if (!rows.length) return emptyState(race.status === 'season_complete' ? `The ${race.season} season is complete` : 'No picks to show',
    race.status === 'season_complete' ? 'Round-by-round scores are in the standings.' : 'Picks for this round were not submitted, or have already been scored.', linkButton('#/standings', 'Standings'));

  // Until the last race is scored its picks stay here, while the next race is already open.
  const shown = { name: rows[0].race_name || race.name, round: rows[0].round ?? race.round };
  const fields = PICK_GROUPS.flatMap(g => g.fields.map(([id, label, code]) => ({ id, label, code: g.group === 'wildcard' ? `${code} ${/gain/i.test(id) ? 'gainer' : 'loser'}` : code, team: g.group === 'team' })))
    .filter(f => rows.some(r => r[f.id]));
  const favourite = id => {
    const count = new Map();
    rows.forEach(r => r[id] && count.set(r[id], (count.get(r[id]) || 0) + 1));
    return [...count].sort((a, b) => b[1] - a[1])[0];
  };
  const list = h('div');
  const cell = (row, f, full) => f.team || !row[f.id] ? (row[f.id] || '\u00b7') : driverLink(row[f.id], full ? row[f.id] : surname(row[f.id]));
  const mine = r => r.player_id === state.me.id;
  const ordered = [...rows].sort((a, b) => mine(b) - mine(a) || a.user_name.localeCompare(b.user_name));
  const draw = query => {
    const matches = ordered.filter(r => r.user_name.toLowerCase().includes(query.toLowerCase()));
    list.replaceChildren(matches.length ? h('div', {},
      h('div', { class: 'table-wrap desktop-only' }, h('table', { class: 'table table-picks' },
        h('caption', { class: 'sr-only' }, 'Picks by player'),
        h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Player'), fields.map(f => h('th', { scope: 'col' }, f.code)))),
        h('tbody', {}, matches.map(r => h('tr', { class: mine(r) && 'is-me' }, h('th', { scope: 'row' }, properName(r.user_name)), fields.map(f => h('td', {}, cell(r, f)))))))),
      h('div', { class: 'mobile-only stack' }, matches.map((r, i) => h('details', { class: 'card pick-card', open: i === 0 },
        h('summary', {}, h('strong', {}, properName(r.user_name)), h('span', { class: 'muted grow align-end' }, surname(r.p1)), chevron()),
        h('dl', { class: 'pick-list' }, fields.map(f => h('div', {}, h('dt', {}, h('span', { class: 'code' }, f.code)), h('dd', {}, cell(r, f, true)))))))))
      : emptyState('No player matches that name'));
  };
  draw('');
  return [
    pageHead(shortRace(shown.name), `Round ${shown.round}. ${plural(rows.length, 'player')} submitted.`),
    card('League favourites', h('dl', { class: 'stat-grid' }, [['Winner', 'p1'], ['Last place', 'p22'], ['Top team', 'c1'], ['Race loser', 'w_race_loser']].map(([label, id]) => {
      const top = favourite(id);
      return top && h('div', {}, h('dt', {}, label), h('dd', {}, top[0], h('small', {}, `${top[1]} of ${rows.length}`)));
    }))),
    rows.length > 8 && h('label', { class: 'search' }, h('span', {}, 'Find a player'), h('input', { type: 'search', on: { input: e => draw(e.target.value.trim()) } })),
    list
  ];
}
