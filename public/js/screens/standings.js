import { h, icon, svg } from '../dom.js';
import { getSaved } from '../api.js';
import { leaderboardPath, progressPath, safeColor, state, teamByName } from '../state.js';
import { plural, properName, shortRace, signed } from '../format.js';
import { band, busy, emptyState, load, movement, pageHead, segments, teamBar } from '../ui.js';
import { latestRound, seasonStory } from '../progress.js';
import { shareResult } from '../share.js';
import { playerLink } from '../badge.js';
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
    if (tab !== 'league') return load(body, signal, ask => getSaved(`/api/standings/${tab}`, ask), data => championship(data, tab === 'drivers'), { rows: 10, instant: true });
    const choice = seasons => {
      if (signal.aborted || seasons.length < 2 || head.querySelector('select')) return;
      head.querySelector('.page-head').append(h('label', { class: 'select-label' }, 'Season ',
        h('select', { on: { change: e => { location.hash = `#/standings/season/${e.target.value}`; } } }, seasons.map(s => h('option', { value: s.season, selected: s.season === season }, s.season)))));
    };
    getSaved('/api/seasons', { saved: true }).then(choice).catch(() => {}).then(() => getSaved('/api/seasons', { signal })).then(choice).catch(() => {});
    load(body, signal, async ask => {
      // The chart, the arrows and the result card are extras: the table never waits for a problem with them.
      const extra = path => getSaved(path, ask).catch(error => { if (ask.saved) throw error; return null; });
      const [rows, progress, races] = await Promise.all([getSaved(leaderboardPath(season), ask), extra(progressPath(season)), season === state.config.season ? extra('/api/calendar') : null]);
      return { rows, progress, races };
    }, data => league(data, season, signal), { rows: 10, instant: true });
  }
};

const CHART_PLAYERS = 10;
/** Who passed whom: a line per player. In a large league the first ten and you, placed among each other. */
function seasonChart(rows, progress) {
  const small = seasonStory(progress, rows);
  if (small.rounds.length < 2) return null;
  const shown = rows.filter((row, i) => i < CHART_PLAYERS || row.player_id === state.me.id);
  const { rounds, lines } = shown.length < rows.length ? seasonStory(progress, shown) : small;
  const step = 226 / (rounds.length - 1); const gap = 34;
  const x = i => 12 + i * step; const y = order => 16 + (order - 1) * gap;
  const bottom = y(lines.length) + 38;
  const every = Math.ceil(rounds.length / 8);
  const line = ({ id, name, orders }) => {
    const points = orders.map((order, i) => order && [x(i), y(order)]).filter(Boolean);
    const d = points.map(([px, py], i) => (i ? `C${px - step / 2} ${points[i - 1][1]} ${px - step / 2} ${py} ${px} ${py}` : `M${px} ${py}`)).join('');
    const [ex, ey] = points.at(-1);
    const label = name;
    return svg('g', { class: id === state.me.id ? 'is-me' : 'other' }, svg('path', { d }), svg('circle', { cx: ex, cy: ey, r: 7 }),
      svg('text', { x: ex + 14, y: ey + 5 }, label.length > 12 ? `${label.slice(0, 11)}\u2026` : label));
  };
  const me = lines.find(l => l.id === state.me.id);
  const [first, second] = rows;
  const lead = first.total_score - (second?.total_score ?? 0);
  return h('section', { class: 'card season-story' }, h('h2', { class: 'card-title' }, lead > 0 ? `${first.name} leads by ${plural(lead, 'point')}` : 'Level at the top'),
    svg('svg', { viewBox: `0 0 350 ${bottom}`, class: 'season-chart', role: 'img', 'aria-label': `Places after each of ${rounds.length} rounds. The table below has the same players in the same order.` },
      rounds.map((round, i) => (i === rounds.length - 1 || (i % every === 0 && rounds.length - 1 - i >= every)) && svg('text', { x: x(i), y: bottom - 6, class: 'axis' }, `R${round.round ?? i + 1}`)),
      lines.filter(l => l !== me).map(line), me && line(me)),
    h('p', { class: 'fine' }, shown.length < rows.length ? 'Places after each round, among the first ten and you.' : 'Places after each round.'));
}

function resultCard(rows, progress, races, season) {
  const latest = latestRound(progress, state.me.id);
  if (!latest) return null;
  const mine = ranked(rows).find(row => row.player_id === state.me.id);
  const code = races?.find(race => race.slug === latest.slug)?.countryCode;
  return h('section', { class: 'result-card' },
    band(code, h('h2', {}, `Your ${shortRace(latest.name)}`), h('p', { class: 'result-score' }, signed(latest.score), h('span', {}, Math.abs(latest.score) === 1 ? ' point' : ' points'))),
    h('div', { class: 'result-foot' }, h('p', {}, `${plural(latest.exact, 'exact call')}. Place ${mine.place} in the league.`),
      h('button', { class: 'btn btn-primary', type: 'button', on: { click: event => busy(event.currentTarget, () =>
        shareResult({ race: latest.name, code, score: latest.score, exact: latest.exact, place: mine.place, total: mine.total_score, season })) } }, icon('share'), 'Share result')));
}

function league({ rows, progress, races }, season, signal) {
  if (!rows.length) return emptyState('No players yet', 'The table fills as people confirm that they play.');
  const leader = rows[0].total_score;
  const { moved } = seasonStory(progress, rows);
  return h('div', { class: 'league' }, seasonChart(rows, progress), resultCard(rows, progress, races, season), h('div', { class: 'league-table' }, h('div', { class: 'table-wrap' }, h('table', { class: 'table table-league' },
    h('thead', {}, h('tr', {}, h('th', { class: 'num' }, 'Pos'), h('th', {}, 'Player'), h('th', { class: 'wide-only' }, 'Champion picks'), h('th', { class: 'num wide-only' }, 'Behind'), h('th', { class: 'num' }, 'Points'), h('th', {}, h('span', { class: 'sr-only' }, 'Rounds')))),
    h('tbody', {}, ranked(rows).map(row => {
      const id = `rounds-${row.player_id}`;
      const detail = h('tr', { id, class: 'detail-row', hidden: true }, h('td', { colspan: 6 }));
      const showRounds = () => load(detail.firstChild, signal, ask => getSaved(`/api/players/${row.player_id}/scores?season=${season}`, ask), scores => roundList(scores, slug => openScore({ playerId: row.player_id, season, slug }, signal)), { rows: 2, instant: true });
      const toggle = h('button', { class: 'icon-btn', type: 'button', 'aria-expanded': 'false', 'aria-controls': id, 'aria-label': `Round scores for ${row.name}`,
        on: { click: () => { detail.hidden = !detail.hidden; if (!detail.hidden) showRounds(); toggle.setAttribute('aria-expanded', String(!detail.hidden)); } } }, icon('chevron', 'icon chevron'));
      return [h('tr', { class: row.player_id === state.me.id && 'is-me' },
        h('td', { class: 'num' }, h('span', { class: ['place', `place-${row.place}`] }, row.place)),
        h('td', { class: 'strong' }, playerLink(row, season === state.config.season), row.player_id === state.me.id && h('small', { class: 'you' }, 'You'), row.is_vip ? h('span', { class: 'tag tag-gold' }, 'VIP') : null, movement(moved(row.player_id))),
        h('td', { class: 'wide-only muted' }, [row.season_driver, row.season_constructor].filter(Boolean).join(' / ') || 'No pick'),
        h('td', { class: 'num wide-only muted' }, row.isNew || row.total_score === leader ? '\u00b7' : leader - row.total_score),
        h('td', { class: 'num total' }, row.isNew ? 'New' : signed(row.total_score)), h('td', { class: 'num' }, toggle)), detail];
    })))), h('p', { class: 'fine' }, 'Scores are usually negative. Closest to zero, or above it, wins. With equal points, the most exact calls win.')));
}

export const roundList = (scores, open) => scores.length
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
