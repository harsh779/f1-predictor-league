import { h, icon } from '../dom.js';
import { getSaved } from '../api.js';
import { safeColor, state, teamByName } from '../state.js';
import { properName, shortRace, signed } from '../format.js';
import { emptyState, load, pageHead, segments, teamBar } from '../ui.js';
import { driverLink } from '../driver.js';
import { openScore } from '../score.js';
import { ranked } from './home.js';

const TABS = [{ id: 'league', href: '#/standings', label: 'League' }, { id: 'drivers', href: '#/standings/drivers', label: 'Drivers' }, { id: 'constructors', href: '#/standings/constructors', label: 'Constructors' }];
const KINDS = { no_submission: 'No picks submitted', new_joiner: 'Joined late', driver_champion: 'Drivers\u2019 champion', constructor_champion: 'Constructors\u2019 champion', adjustment: 'Adjustment' };

export default {
  title: 'Standings',
  render(root, { signal, params: [first, second] }) {
    const tab = ['drivers', 'constructors'].includes(first) ? first : state.me.member ? 'league' : 'drivers';
    const season = Number(first === 'season' ? second : 0) || state.config.season;
    const body = h('div');
    const head = h('div');
    root.append(head, segments('Standings', TABS.filter(t => state.me.member || t.id !== 'league'), tab), body);
    head.append(pageHead('Standings', tab === 'league' ? `${season} league` : `${state.config.season} world championship`));
    // A result notification opens the explanation of that race.
    if (tab === 'league' && first === 'round' && second) openScore({ playerId: state.me.id, season, slug: second }, signal);
    if (tab !== 'league') return load(body, signal, () => getSaved(`/api/standings/${tab}`, { signal }), data => championship(data, tab === 'drivers'), { rows: 10 });
    getSaved('/api/seasons', { signal }).then(seasons => {
      if (signal.aborted || seasons.length < 2) return;
      head.querySelector('.page-head').append(h('label', { class: 'select-label' }, 'Season ',
        h('select', { on: { change: e => { location.hash = `#/standings/season/${e.target.value}`; } } }, seasons.map(s => h('option', { value: s.season, selected: s.season === season }, s.season)))));
    }).catch(() => {});
    load(body, signal, () => getSaved(`/api/season-leaderboard?season=${season}`, { signal }), rows => league(rows, season, signal), { rows: 10 });
  }
};

function league(rows, season, signal) {
  if (!rows.length) return emptyState('No players yet', 'The table fills as people confirm that they play.');
  const leader = rows[0].total_score;
  return [h('div', { class: 'table-wrap' }, h('table', { class: 'table table-league' },
    h('thead', {}, h('tr', {}, h('th', { class: 'num' }, 'Pos'), h('th', {}, 'Player'), h('th', { class: 'wide-only' }, 'Champion picks'), h('th', { class: 'num wide-only' }, 'Behind'), h('th', { class: 'num' }, 'Points'), h('th', {}, h('span', { class: 'sr-only' }, 'Rounds')))),
    h('tbody', {}, ranked(rows).map(row => {
      const id = `rounds-${row.player_id}`;
      const detail = h('tr', { id, class: 'detail-row', hidden: true }, h('td', { colspan: 6 }));
      const showRounds = () => load(detail.firstChild, signal, () => getSaved(`/api/players/${row.player_id}/scores?season=${season}`, { signal }), scores => roundList(scores, slug => openScore({ playerId: row.player_id, season, slug }, signal)), { rows: 2 });
      const toggle = h('button', { class: 'icon-btn', type: 'button', 'aria-expanded': 'false', 'aria-controls': id, 'aria-label': `Round scores for ${properName(row.name)}`,
        on: { click: () => { detail.hidden = !detail.hidden; if (!detail.hidden) showRounds(); toggle.setAttribute('aria-expanded', String(!detail.hidden)); } } }, icon('chevron', 'icon chevron'));
      return [h('tr', { class: row.player_id === state.me.id && 'is-me' },
        h('td', { class: 'num' }, h('span', { class: ['place', `place-${row.place}`] }, row.place)),
        h('td', { class: 'strong' }, properName(row.name), row.player_id === state.me.id && h('small', { class: 'you' }, 'You'), row.is_vip ? h('span', { class: 'tag tag-gold' }, 'VIP') : null),
        h('td', { class: 'wide-only muted' }, [row.season_driver, row.season_constructor].filter(Boolean).join(' / ') || 'No pick'),
        h('td', { class: 'num wide-only muted' }, row.isNew || row.total_score === leader ? '\u00b7' : leader - row.total_score),
        h('td', { class: 'num total' }, row.isNew ? 'New' : signed(row.total_score)), h('td', { class: 'num' }, toggle)), detail];
    })))), h('p', { class: 'fine' }, 'Scores are usually negative. Closest to zero, or above it, wins. With equal points, the most exact calls win.')];
}

const roundList = (scores, open) => scores.length
  ? [h('ul', { class: 'rounds' }, scores.map(s => {
    const content = [h('span', {}, s.round ? `R${s.round}` : 'Season'), h('b', {}, signed(s.score)), h('small', {}, [KINDS[s.kind] || shortRace(s.race_name), s.note].filter(Boolean).join(': '))];
    return h('li', { class: s.score > 0 ? 'up' : s.score < 0 && 'down' }, s.explained
      ? h('button', { class: 'round-btn', type: 'button', 'aria-label': `Why ${signed(s.score)} in round ${s.round}`, on: { click: () => open(s.race_slug) } }, content, h('small', { class: 'why' }, 'Why?')) : content);
  })), scores.some(s => s.exact) && h('p', { class: 'fine' }, `Exact calls: ${scores.reduce((sum, s) => sum + (s.exact || 0), 0)}. They decide a tie.`)]
  : h('p', { class: 'muted' }, 'No scored rounds yet.');

function championship(data, drivers) {
  const rows = data.standings || [];
  if (!rows.length) return emptyState('Championship table unavailable', 'Formula 1 has not published standings yet.');
  return [h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
    h('thead', {}, h('tr', {}, h('th', { class: 'num' }, 'Pos'), h('th', {}, drivers ? 'Driver' : 'Team'), drivers && h('th', { class: 'wide-only' }, 'Team'), h('th', { class: 'num' }, 'Wins'), drivers && h('th', { class: 'num' }, 'Podiums'), h('th', { class: 'num' }, 'Points'))),
    h('tbody', {}, rows.map(row => {
      const color = safeColor(teamByName(row.team)?.color || row.team_colour);
      const name = properName(row.name);
      return h('tr', {}, h('td', { class: 'num' }, h('span', { class: ['place', `place-${row.position}`] }, row.position)),
        h('td', { class: 'strong' }, h('span', { class: 'name-cell' }, teamBar(color), drivers ? driverLink(name) : row.team)),
        drivers && h('td', { class: 'wide-only muted' }, row.team), h('td', { class: 'num' }, row.wins ?? 0), drivers && h('td', { class: 'num' }, row.podiums ?? 0), h('td', { class: 'num total' }, row.points));
    })))), data.source && data.source !== 'live' && h('p', { class: 'fine' }, 'Live standings are unavailable. These figures may be out of date.')];
}
