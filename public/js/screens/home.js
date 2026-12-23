import { h } from '../dom.js';
import { getSaved } from '../api.js';
import { askForPicks, leaderboardPath, myPicks, nextRace, progressPath, state } from '../state.js';
import { dateRange, dateTime, plural, sessionList, shortDate, shortRace, signed, zone } from '../format.js';
import { band, card, countdownView, emptyState, linkButton, load, movement, shared } from '../ui.js';
import { seasonStory } from '../progress.js';
import { playerLink } from '../badge.js';
import { pushOffer } from '../push.js';
import { filledCount, requiredFields } from './predict.js';

export default {
  title: 'Home',
  render(root, { signal }) {
    const hero = h('section', { class: 'hero' });
    const board = h('div'); const weekend = h('div'); const weather = h('div'); const news = h('div');
    const redraw = () => this.render(Object.assign(root, { textContent: '' }), { signal });
    const columns = h('div', { class: 'columns' },
      h('div', { class: 'stack home-weekend' }, card('Track and weather', weather), card('Weekend schedule', weekend)),
      h('div', { class: 'stack' }, card('Paddock news', news)));
    root.append(hero, columns, state.me.member ? card('League leaders', board) : card('The league', h('p', { class: 'muted' }, 'Friends predict every race here and compete in a table. It is by invitation.'), h('div', { class: 'button-row' }, linkButton('#/join', 'I have an invitation', 'secondary'))));

    if (state.me.playing) pushOffer().then(offer => { if (offer && !signal.aborted) hero.after(offer); }, () => {});

    const [freshRace, freshLeaders] = [shared(() => nextRace(signal)), shared(() => getSaved(leaderboardPath(), { signal }))];
    const race = ask => (ask.saved ? nextRace(signal, ask) : freshRace());
    const leaders = ask => (ask.saved ? getSaved(leaderboardPath(), ask) : freshLeaders());
    const complete = r => r.status === 'season_complete';

    load(hero, signal, async ask => {
      const picks = state.me.playing ? askForPicks(signal, ask) : null;
      const r = await race(ask);
      const [rows, seasons, saved] = await Promise.all([
        complete(r) && state.me.member ? leaders(ask) : null,
        complete(r) && state.me.member ? getSaved('/api/seasons', ask) : null,
        r.status === 'open' && state.me.member ? myPicks(r, signal, picks || undefined) : null
      ]);
      if (ask.saved && saved?.unknown) throw new Error('The saved picks are for another race.');
      return { r, rows, closed: seasons?.find(x => x.season === r.season)?.status === 'closed', mine: saved };
    }, ({ r, rows, closed, mine }) => complete(r) ? seasonHero(r, rows || [], closed) : state.me.member ? raceHero(r, mine || {}, signal, redraw) : watcherHero(r, signal, redraw), { rows: 5, instant: true });

    // Between seasons there is no weekend to show, so its column is left out.
    const fit = r => { columns.classList.toggle('single', complete(r)); };
    race({ saved: true }).then(fit, () => {});
    race({}).then(fit, () => { columns.classList.add('single'); });
    load(weather, signal, async ask => {
      const r = await race(ask);
      return { r, w: complete(r) ? null : await getSaved('/api/live/weather', ask).catch(() => null) };
    }, trackCard, { instant: true });
    load(weekend, signal, race, schedule, { rows: 5, instant: true });
    load(news, signal, ask => getSaved('/api/paddock-news', ask), newsList, { instant: true });
    if (state.me.member) load(board, signal, async ask => {
      const [rows, progress] = await Promise.all([leaders(ask), getSaved(progressPath(), ask).catch(() => null)]);
      return { rows, story: seasonStory(progress, rows) };
    }, leaderList, { rows: 5, instant: true });
  }
};

const raceTitle = r => band(r.countryCode,
  h('p', {}, `Round ${r.round} of ${r.totalRounds}`, r.hasSprint && ', Sprint weekend'),
  h('h1', { class: 'hero-title' }, shortRace(r.name)),
  h('p', {}, [dateRange(r.sessions), r.circuit].filter(Boolean).join(', ')));

/** For people who only watch: the next session instead of picks. */
const watcherHero = (r, signal, redraw) => [raceTitle(r), h('div', { class: 'hero-action' },
  r.nextSession ? [h('p', { class: 'label' }, `${r.nextSession.label} starts in`), countdownView(r.nextSession.time, signal, redraw), h('p', { class: 'fine' }, `${dateTime(r.nextSession.time)} ${zone(r.nextSession.time)}`)]
    : h('p', {}, 'The race weekend is over.'),
  linkButton('#/live', 'Live timing'))];

function raceHero(r, { submitted, draft, unknown } = {}, signal, redraw) {
  const open = r.status === 'open';
  const fields = requiredFields(r.hasSprint);
  const done = filledCount(draft, r.hasSprint);
  return [
    raceTitle(r),
    h('div', { class: 'hero-action' },
      open ? [
        h('p', { class: 'label' }, 'Picks lock in'),
        countdownView(r.lockTime, signal, redraw),
        h('p', { class: 'fine' }, `${dateTime(r.lockTime)} ${zone(r.lockTime)}`),
        linkButton('#/predict', submitted ? 'Review your picks' : unknown ? 'Open your picks' : done ? 'Finish your picks' : 'Make your picks'),
        h('p', { class: ['pick-status', submitted && 'ok'] }, submitted ? 'Your picks are in. You can change them until the lock.'
          : unknown ? 'We could not check your picks. Reload when you are online.'
          : done ? `${done} of ${fields.length} chosen, not submitted yet.` : 'You have not picked yet.')
      ] : [
        h('p', { class: 'label' }, 'Picks are locked'),
        r.nextSession ? h('p', {}, h('strong', {}, r.nextSession.label), ` starts ${dateTime(r.nextSession.time)}`) : h('p', {}, 'The race weekend is over. Scores follow once results are final.'),
        h('div', { class: 'button-row' }, linkButton('#/picks', 'See everyone\u2019s picks'), linkButton('#/live', 'Live timing', 'secondary'))
      ])
  ];
}

// The league is only decided once the season is closed, because the champion
// bonuses are added then and can change the order.
function seasonHero(r, rows = [], closed) {
  const table = ranked(rows);
  const names = place => new Intl.ListFormat('en').format(table.filter(x => x.place === place).map(x => x.name));
  const first = names(1);
  const shared = table.filter(x => x.place === 1).length > 1;
  const title = !first ? 'That is the season done'
    : closed ? `${first} ${shared ? 'share the title' : 'wins the league'}` : `${first} ${shared ? 'lead' : 'leads'} after the final race`;
  return [
    band(r.countryCode,
      h('p', {}, closed ? `${r.season} season complete` : `${r.season} racing complete`),
      h('h1', { class: 'hero-title is-long' }, title),
      first && h('p', {}, `${signed(table[0].total_score)} points after ${plural(r.totalRounds, 'round')}.`,
        names(2) && ` Second place: ${names(2)}.`)),
    h('div', { class: 'hero-action' }, !closed && h('p', { class: 'notice' }, 'Champion bonuses have not been added yet, so the final order can still change.'), linkButton('#/standings', closed ? 'Final standings' : 'Standings'), state.me.member && linkButton('#/history', 'Past seasons', 'secondary'))
  ];
}

export function ranked(rows) {
  let place = 0;
  // Who has no scored race yet stands below the others, without a place.
  const isNew = row => row.races === 0 && rows[0].races > 0;
  return rows.map((row, i) => { if (!i || row.total_score !== rows[i - 1].total_score || row.exact !== rows[i - 1].exact) place = i + 1; return isNew(row) ? { ...row, place: '\u00b7', isNew: true } : { ...row, place }; });
}

function leaderList({ rows, story }) {
  if (!rows.length) return emptyState('No scores yet', 'The table starts after the first scored round.');
  const all = ranked(rows);
  const top = all.slice(0, 5);
  const mine = all.find(r => r.player_id === state.me.id);
  if (mine && !top.includes(mine)) top.push(mine);
  return [h('ol', { class: 'leaders' }, top.map(r => h('li', { class: r === mine && 'is-me' },
    h('span', { class: ['place', `place-${r.place}`] }, r.place), h('span', { class: 'grow' }, playerLink(r), r === mine && h('small', {}, ' You')), movement(story.moved(r.player_id)),
    h('b', { class: 'num' }, r.isNew ? 'New' : signed(r.total_score))))), h('a', { class: 'more-link', href: '#/standings' }, 'Full standings')];
}

function schedule(r) {
  const sessions = sessionList(r.sessions);
  if (!sessions.length) return emptyState('Schedule to be confirmed');
  return h('ul', { class: 'schedule' }, sessions.map(s => {
    const next = r.nextSession?.key === s.key;
    return h('li', { class: next ? 'is-next' : new Date(s.time) < new Date() && 'is-past' },
      h('span', {}, s.label, next && h('span', { class: 'tag tag-red' }, 'Next')), h('time', { datetime: s.time }, dateTime(s.time)));
  }));
}

// A forecast has no track temperature, so that figure is left out.
function weatherFacts(w) {
  const degrees = value => (value == null ? null : `${Math.round(value)}\u00b0C`);
  return [['Air', degrees(w.airTemp)], ['Track', degrees(w.trackTemp)], ['Rain', w.raining == null ? null : w.raining ? 'Yes' : 'No'],
    ['Humidity', w.humidity == null ? null : `${Math.round(w.humidity)}%`], ['Wind', w.windKmh == null ? null : `${Math.round(w.windKmh)} km/h`]];
}

function trackCard({ r, w }) {
  const t = r.trackDetails;
  const facts = [
    ...(w ? weatherFacts(w) : []),
    ...(t ? [['Length', t.length], ['Laps', t.laps], ['Corners', t.corners], ['Lap record', t.record]] : [])
  ].filter(([, v]) => v != null && v !== '');
  if (!facts.length) return emptyState('No track data', 'Track facts and weather are not available for this race.');
  return [h('dl', { class: 'stat-grid' }, facts.map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, v)))),
    w && h('p', { class: 'fine weather-note' }, w.source === 'live' ? `Measured at the track ${dateTime(w.observedAt)}.` : 'Weather is a forecast for the circuit.')];
}

function newsList(payload) {
  const items = (payload.items || []).filter(i => /^https?:\/\//.test(i.link || '')).slice(0, 4);
  if (!items.length) return emptyState('No news right now');
  return h('ul', { class: 'news' }, items.map(i => h('li', {},
    /^https:\/\//.test(i.thumbnail || '') && h('img', { src: i.thumbnail, alt: '', loading: 'lazy', on: { error: e => e.target.remove() } }),
    h('div', {}, h('a', { href: i.link, target: '_blank', rel: 'noopener noreferrer' }, i.title), h('small', { class: 'muted' }, shortDate(i.pubDate))))));
}
