import { h, icon, svg } from '../dom.js';
import { getSaved, post } from '../api.js';
import { membershipChanged, leaderboardPath, profilePath, state } from '../state.js';
import { ordinal, shortRace, signed } from '../format.js';
import { busy, card, emptyState, linkButton, load, segments } from '../ui.js';
import { openDialog } from '../dialog.js';
import { openScore } from '../score.js';
import { playerBadge } from '../badge.js';
import { settings } from '../settings.js';
import { toast } from '../toast.js';
import { roundList } from './standings.js';

const TABS = [{ id: 'season', href: '#/profile', label: 'Season' }, { id: 'badges', href: '#/profile/badges', label: 'Badges' }, { id: 'settings', href: '#/profile/settings', label: 'Settings' }];
const times = n => (n === 1 ? 'once' : `${n} times`);
const percent = ({ hits, calls }) => (calls ? Math.round((hits / calls) * 100) : 0);

export default {
  title: 'Profile',
  render(root, { signal, params: [which] }) {
    const id = Number(which) || state.me.id;
    const mine = id === state.me.id;
    const again = () => { root.replaceChildren(); window.scrollTo(0, 0); this.render(root, { signal, params: [which] }); };
    const ask = player => getSaved(profilePath(player), { signal });
    if (!mine) {
      if (!state.me.member) { root.append(h('h1', { class: 'sr-only' }, 'Profile'), emptyState('Profiles are for the league', 'With an invitation you can see them.', linkButton('#/join', 'I have an invitation'))); return; }
      const body = h('div'); root.append(body);
      load(body, signal, async how => {
        const [them, me] = await Promise.all([getSaved(profilePath(id), how), state.me.playing ? getSaved(profilePath(state.me.id), how) : null]);
        return { them, me };
      }, ({ them, me }) => h('div', { class: 'profile' }, head(them), me?.races && them.races ? duel(me, them) : null, season(them, signal), badges(them)), { rows: 10, instant: true });
      return;
    }
    const tab = ['badges', 'settings'].includes(which) ? which : 'season';
    root.append(head({ ...state.me, own: true }, again), state.me.member ? segments('Profile', TABS, tab) : '');
    if (tab === 'settings' || !state.me.member) { root.append(settings()); return; }
    const body = h('div'); root.append(body);
    const loader = how => (how.saved ? getSaved(profilePath(id), how) : ask(id));
    load(body, signal, async how => {
      const me = await loader(how);
      const rows = tab === 'season' && me.playing ? await getSaved(leaderboardPath(), how).catch(() => []) : [];
      return { me, rows };
    }, ({ me, rows }) => h('div', { class: 'profile' }, tab === 'badges' ? badges(me) : [season(me, signal), rivals(rows), past(me)]), { rows: 8, instant: true });
  }
};

function head(player, again) {
  const line = player.own ? null : player.place ? `${ordinal(player.place)} of ${player.of} with ${signed(player.total)} points` : player.playing ? 'No scored race yet' : 'Not playing this season';
  return h('header', { class: 'profile-head' }, playerBadge(player, 'is-large'), h('div', { class: 'grow' }, h('h1', {}, player.name), line && h('p', { class: 'muted' }, line)),
    player.own && state.me.member && h('button', { class: 'btn btn-secondary btn-small', type: 'button', on: { click: () => edit(again) } }, 'Edit'));
}

const fact = (label, value, note) => value !== null && value !== undefined && h('div', {}, h('dt', {}, label), h('dd', {}, value, note && h('small', {}, note)));

function season(p, signal) {
  const own = p.id === state.me.id;
  const byRace = p.rounds.length > 0 && h('section', { class: 'card is-wide' }, h('h2', { class: 'card-title' }, 'Race by race'), roundList(p.rounds.map(r => ({ ...r, race_slug: r.slug, race_name: r.name })), slug => openScore({ playerId: p.id, season: p.season, slug }, signal)));
  if (!p.races) {
    return [p.playing ? emptyState(own ? 'The season has not started for you yet' : 'No results yet', own ? 'Your results, strengths and places appear here after your first scored race.' : 'Results appear here after the first scored race.', own && linkButton('#/predict', 'Your picks'))
      : emptyState(own ? 'You are not playing this season' : 'Not playing this season', own ? 'Confirm on the Predict screen that you want to play.' : null, own && linkButton('#/predict', 'Predict')), byRace];
  }
  const race = item => item && [signed(item.score), shortRace(item.name)];
  const [best, worst] = [race(p.best), race(p.worst)];
  return [
    card(own ? `${ordinal(p.place)} of ${p.of} with ${signed(p.total)} points` : 'The season so far', h('dl', { class: 'stat-grid' },
      fact('Average per race', p.average === null ? null : signed(p.average)), best && fact('Best race', ...best), p.submitted > 1 && worst && fact('Worst race', ...worst),
      fact('Exact calls', p.exact, p.calls ? `${percent({ hits: p.exact, calls: p.calls })}% of ${p.calls}` : null),
      fact('Races won', p.roundsWon), fact('Races in the lead', p.roundsLed), fact('Best place', p.bestPlace && ordinal(p.bestPlace)), p.missed > 0 && fact('Races missed', p.missed))),
    own && p.rounds.length > 1 && card('Place after each race', placesChart([{ places: p.places, kind: 'is-me' }], p.of, p.chartRounds)),
    p.groups.length > 0 && card(own ? 'What you call best' : 'Strengths', h('ul', { class: 'strengths' }, [...p.groups].sort((a, b) => percent(b) - percent(a)).map(group => h('li', {},
      h('div', {}, h('strong', {}, group.title), h('span', { class: 'muted' }, `${group.hits} of ${group.calls} exact`)), h('span', { class: 'share', vars: { '--share': `${percent(group)}%` }, 'aria-hidden': 'true' }), h('b', {}, `${percent(group)}%`)))),
      p.favourite && h('p', { class: 'fine' }, `Picked to win most often: ${p.favourite.name}, ${times(p.favourite.times)}, ${p.favourite.right === 0 ? 'never right so far' : `right ${times(p.favourite.right)}`}.`)),
    byRace
  ];
}

/** Places over the season, first place on top. */
function placesChart(lines, of, rounds = []) {
  const count = Math.max(...lines.map(line => line.places.length));
  const [width, left, right, top, height] = [350, 30, 10, 12, 130];
  const x = i => left + (count < 2 ? 0 : (i * (width - left - right)) / (count - 1));
  const last = Math.max(of, ...lines.flatMap(line => line.places.filter(Boolean)));
  const y = place => top + (last < 2 ? 0 : ((place - 1) * height) / (last - 1));
  const every = Math.ceil(count / 8);
  return svg('svg', { viewBox: `0 0 ${width} ${top + height + 30}`, class: 'places-chart', role: 'img', 'aria-label': lines.map(line => `${line.name ? `${line.name}: ` : ''}places ${line.places.map(place => place ?? 'none').join(', ')}`).join('. ') },
    [...new Set([1, Math.ceil(last / 2), last])].map(place => [svg('line', { x1: left, x2: width - right, y1: y(place), y2: y(place), class: 'grid' }), svg('text', { x: left - 8, y: y(place) + 4, class: 'axis end' }, place)]),
    Array.from({ length: count }, (_, i) => (i === count - 1 || (i % every === 0 && count - 1 - i >= every)) && svg('text', { x: x(i), y: top + height + 24, class: 'axis' }, `R${rounds[i] ?? i + 1}`)),
    lines.map(({ places, kind }) => {
      const points = places.map((place, i) => place && [x(i), y(place)]).filter(Boolean);
      return points.length > 0 && svg('g', { class: kind }, svg('path', { d: points.map(([px, py], i) => `${i ? 'L' : 'M'}${px.toFixed(1)} ${py.toFixed(1)}`).join('') }), svg('circle', { cx: points.at(-1)[0], cy: points.at(-1)[1], r: 6 }));
    }));
}

function badges(p) {
  const earned = p.badges.filter(badge => badge.count);
  const open = p.badges.filter(badge => !badge.count);
  const own = p.id === state.me.id;
  const item = badge => h('li', { class: badge.count ? 'is-earned' : null }, h('span', { class: 'badge-sign', 'aria-hidden': 'true' }, badge.count ? (badge.count > 1 ? `${badge.count}\u00d7` : icon('check')) : icon('lock')),
    h('div', {}, h('strong', {}, badge.title, badge.count > 1 && h('span', { class: 'sr-only' }, `, ${badge.count} times`)), h('small', {}, badge.how),
      badge.count ? h('small', { class: 'muted' }, `${badge.count > 1 ? 'First: ' : ''}${shortRace(badge.first.name)}`)
        : badge.goal > 1 && own && h('small', { class: 'muted' }, `${badge.now} of ${badge.goal} so far`)));
  return [h('section', { class: 'card is-wide' }, h('h2', { class: 'card-title' }, earned.length ? `${earned.length} of ${p.badges.length} badges` : 'No badges yet'), earned.length > 0 && h('ul', { class: 'badges' }, earned.map(item)),
    !earned.length && h('p', { class: 'muted' }, own ? 'The first one comes with your first scored race.' : 'They come with the first scored races.')),
  open.length > 0 && own && h('section', { class: 'card is-wide' }, h('h2', { class: 'card-title' }, earned.length ? 'Still to win' : 'What there is to win'), h('ul', { class: 'badges' }, open.map(item)))];
}

/** You against one other player, over the races both have a score for. */
function duel(me, them) {
  const races = p => p.rounds.filter(r => ['prediction', 'imported', 'no_submission'].includes(r.kind));
  const theirs = new Map(races(them).map(r => [r.slug, r.score]));
  const both = races(me).filter(r => theirs.has(r.slug)).map(r => [r.score, theirs.get(r.slug)]);
  if (!both.length) return null;
  const won = both.filter(([a, b]) => a > b).length; const lost = both.filter(([a, b]) => a < b).length; const even = both.length - won - lost;
  const title = both.length === 1 ? (won ? `You beat ${them.name} in your first race together` : lost ? `${them.name} beat you in your first race together` : `Level with ${them.name} after one race`)
    : won === lost ? `Level with ${them.name}, ${won} races each` : won > lost ? `You beat ${them.name} in ${won} of ${both.length} races` : `${them.name} beat you in ${lost} of ${both.length} races`;
  const rows = [['Points', me.total, them.total, signed], ['Average', me.average, them.average, signed], ['Best race', me.best?.score, them.best?.score, signed], ['Exact calls', me.exact, them.exact, String], ['Races won', me.roundsWon, them.roundsWon, String], ['Badges', me.badges.filter(b => b.count).length, them.badges.filter(b => b.count).length, String]]
    .filter(([, a, b]) => a !== null && a !== undefined && b !== null && b !== undefined);
  return h('section', { class: 'card duel' }, h('h2', { class: 'card-title' }, title),
    h('div', { class: 'duel-bar', role: 'img', 'aria-label': `You ${won}, ${them.name} ${lost}${even ? `, level ${even}` : ''}` }, [[won, 'mine'], [even, 'even'], [lost, 'theirs']].filter(([n]) => n).map(([n, kind]) => h('span', { class: kind, vars: { '--share': n } }, n))),
    h('div', { class: 'duel-body' }, h('div', { class: 'table-wrap' }, h('table', { class: 'table table-duel' }, h('thead', {}, h('tr', {}, h('th', {}, h('span', { class: 'sr-only' }, 'What')), h('th', { class: 'num' }, 'You'), h('th', { class: 'num' }, them.name))),
      h('tbody', {}, rows.map(([label, a, b, show]) => h('tr', {}, h('th', { scope: 'row' }, label), h('td', { class: ['num', a > b && 'is-better'] }, show(a)), h('td', { class: ['num', b > a && 'is-better'] }, show(b))))))),
    me.rounds.length > 1 && h('div', {}, h('h3', {}, 'Place after each race'), placesChart([{ name: them.name, places: them.places, kind: 'other' }, { name: 'You', places: me.places, kind: 'is-me' }], Math.max(me.of, them.of), me.chartRounds),
      h('p', { class: 'fine duel-key' }, h('span', { class: 'mine' }, 'You'), h('span', { class: 'theirs' }, them.name)))));
}

const rivals = rows => {
  const others = rows.filter(row => row.player_id !== state.me.id);
  return others.length > 0 && card('Compare with', h('ul', { class: 'rivals' }, others.slice(0, 12).map(row => h('li', {}, h('a', { href: `#/profile/${row.player_id}` }, playerBadge(row), h('span', {}, row.name))))),
    others.length > 12 && h('a', { class: 'more-link', href: '#/standings' }, 'Everybody else is in the standings'));
};

const past = p => p.seasons.length > 0 && card('Earlier seasons', h('ul', { class: 'schedule' }, p.seasons.map(s => h('li', {}, h('a', { href: `#/standings/season/${s.season}` }, s.season), h('span', {}, `${ordinal(s.place)} of ${s.of}, ${signed(s.total)} points`)))));

/** Name, colour and number. The sign on top shows the result while choosing. */
function edit(again) {
  const { me, config } = state;
  const chosen = { name: me.name, color: me.color, number: me.number };
  const preview = h('div', { class: 'edit-preview' });
  const show = () => preview.replaceChildren(playerBadge(chosen, 'is-large'), h('strong', {}, chosen.name || '\u00a0'));
  const problem = h('p', { class: 'field-error', role: 'alert', hidden: true });
  const name = h('input', { value: me.name, maxlength: 80, required: true, autocomplete: 'off', 'aria-describedby': 'name-hint', on: { input: () => { chosen.name = name.value.trim(); show(); } } });
  const number = h('input', { value: me.number || '', inputmode: 'numeric', pattern: '[1-9][0-9]?', maxlength: 2, autocomplete: 'off', on: { input: () => { chosen.number = Number(number.value) || null; show(); } } });
  const colours = [null, ...config.playerColors || []];
  const form = h('form', { class: 'form', on: { submit: event => {
    event.preventDefault();
    busy(form.querySelector('[type=submit]'), async () => {
      try {
        await post('/api/profile', chosen);
        await membershipChanged();
        dialog.close(); toast('Your profile is saved.', { kind: 'success' }); again();
      } catch (error) { problem.textContent = error.message; problem.hidden = false; }
    });
  } } }, preview,
  h('label', { class: 'form-field' }, h('span', {}, 'Name'), name), h('p', { class: 'fine', id: 'name-hint' }, 'The league sees this name in the table, with your picks and in Discord.'),
  h('label', { class: 'form-field' }, h('span', {}, 'Number, 1 to 99'), number),
  h('fieldset', { class: 'swatches' }, h('legend', {}, 'Colour'), colours.map((color, i) => h('label', { class: 'swatch', vars: color ? { '--badge': color } : {} }, h('input', { type: 'radio', name: 'color', value: color || '', checked: (me.color || null) === color, 'aria-label': color ? `Colour ${i}` : 'No colour', on: { change: () => { chosen.color = color; show(); } } })))),
  h('div', { class: 'dialog-actions' }, problem, h('button', { class: 'btn btn-primary', type: 'submit' }, 'Save')));
  show();
  const dialog = openDialog({ title: 'Your profile', size: 'small', content: form });
}
