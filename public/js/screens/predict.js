import { h, fill, icon } from '../dom.js';
import { getWithAge, post, readSaved, remember } from '../api.js';
import { askForPicks, driverByName, membershipChanged, myPicks, nextRace, state, teamByName } from '../state.js';
import { clockKnown, dateTime, notBefore, now, shortRace, time } from '../format.js';
import { countdownView, emptyState, linkButton, load, pageHead, segments, teamBar, busy } from '../ui.js';
import { openPicker } from '../picker.js';
import { unsentChanges } from '../unsent.js';
import { toast } from '../toast.js';
import { missedRoundText } from './rules.js';
import { card } from '../ui.js';

const GROUPS = [
  { title: 'Podium', group: 'driver', fields: [['p1', 'Winner', 'P1'], ['p2', 'Second', 'P2'], ['p3', 'Third', 'P3']] },
  { title: 'Points cut-off', group: 'driver', fields: [['p10', 'Last points place', 'P10'], ['p11', 'Just misses out', 'P11']] },
  { title: 'Back of the field', group: 'driver', fields: [['p21', 'Second to last', 'P21'], ['p22', 'Last', 'P22']] },
  { title: 'Constructors', group: 'team', fields: [['c1', 'First team', 'C1'], ['c2', 'Second team', 'C2'], ['c5', 'Fifth team', 'C5'], ['c6', 'Sixth team', 'C6'], ['c11', 'Last team', 'C11']] },
  { title: 'Wildcards', group: 'wildcard', fields: [['w_race_loser', 'Loses most places in the race', 'Race'], ['w_sprint_gainer', 'Gains most places in the Sprint', 'Sprint', true], ['w_sprint_loser', 'Loses most places in the Sprint', 'Sprint', true]] }
];
export const PICK_GROUPS = GROUPS;
const inPlay = (group, hasSprint) => group.fields.filter(field => hasSprint || !field[3]);
export const requiredFields = hasSprint => GROUPS.flatMap(g => inPlay(g, hasSprint).map(f => f[0]));
export const filledCount = (picks, hasSprint) => requiredFields(hasSprint).filter(id => picks?.[id]).length;
export const predictTabs = current => segments('Picks', [
  { id: 'predict', href: '#/predict', label: 'Your picks' }, { id: 'picks', href: '#/picks', label: 'Everyone\u2019s picks' }], current);

const only = (source, ids) => Object.fromEntries(ids.map(id => [id, source?.[id] || '']));
const same = (a, b, ids) => ids.every(id => (a?.[id] || '') === (b?.[id] || ''));

export default {
  title: 'Your picks',
  render(root, { signal }) {
    const champions = h('div');
    const body = h('div', { class: 'pick-body' });
    root.append(predictTabs('predict'), body, champions);
    if (!state.me.playing) {
      const start = () => { root.replaceChildren(); this.render(root, { signal }); };
      load(body, signal, () => nextRace(signal), race => (race.status === 'season_complete' ? view({ race }) : playCard(race, start)), { rows: 5 });
      return;
    }
    // The form opens with what this device has. Until the server has answered it neither saves nor submits.
    let form = null; let shown = null;
    const draw = (data, waiting = false) => {
      form = null; shown = data;
      return view(data, signal, reload, made => { form = made; }, waiting);
    };
    let copy = false; // whether the answer being drawn is only this device's
    const reload = ({ instant = false } = {}) => load(body, signal, async ask => {
      copy = Boolean(ask.saved);
      const picks = askForPicks(signal, ask);
      const race = await nextRace(signal, ask);
      if (race.status === 'season_complete') return { race };
      const data = { race, ...await myPicks(race, signal, picks) };
      if (ask.saved && data.unknown) throw new Error('The saved picks are for another race.');
      if (!ask.saved && data.stale) askAgain();
      return data;
    }, data => draw(data, copy || Boolean(data.stale)), { rows: 8, instant, refresh: data => {
      if (form && data.race.slug === shown.race.slug && data.race.status === 'open' && data.race.hasSprint === shown.race.hasSprint) form.refresh(data);
      else if (JSON.stringify(data) !== JSON.stringify(shown)) fill(body, draw(data, Boolean(data.stale)));
    } });
    // The server could not say what it has. The form keeps waiting, and asks until it can.
    const askAgain = () => {
      const timer = setTimeout(async () => {
        try {
          const picks = askForPicks(signal);
          const race = await nextRace(signal);
          const data = race.status === 'season_complete' ? { race } : { race, ...await myPicks(race, signal, picks) };
          if (data.stale) askAgain();
          else if (form && race.slug === shown.race.slug && race.status === 'open' && race.hasSprint === shown.race.hasSprint) form.refresh(data);
          else if (!signal.aborted) fill(body, draw(data));
        } catch { if (!signal.aborted) askAgain(); }
      }, 5000);
      signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
    };
    reload({ instant: true });
    // While still open, the season picks come first so they are not missed. Their place is known before anything is drawn.
    const settle = data => { if (data.seasonLocked) root.append(champions); else if (body.previousSibling !== champions) root.insertBefore(champions, body); };
    settle(readSaved('/api/season-picks')?.data || {});
    let champion = null; let championCopy = false;
    load(champions, signal, async ask => {
      const [{ data, isStale }] = await Promise.all([getWithAge('/api/season-picks', ask), ask.saved ? null : nextRace(signal).catch(() => null)]);
      championCopy = isStale || !clockKnown();
      if (championCopy && !ask.saved) championsAgain();
      return data;
    }, data => { settle(data); champion = championCard(data, championCopy); return champion.el; }, { rows: 3, instant: true, refresh: data => { settle(data); if (!championCopy) champion.refresh(data); } });
    const championsAgain = () => {
      const timer = setTimeout(async () => {
        const [{ data, isStale }] = await Promise.all([getWithAge('/api/season-picks', { signal }).catch(() => ({ isStale: true })), nextRace(signal).catch(() => null)]);
        if (signal.aborted) return;
        if (isStale || !clockKnown()) championsAgain(); else { settle(data); champion.refresh(data); }
      }, 5000);
      signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
    };
  }
};

/** Asked once per season. Without a yes nobody is in the table, gets penalties or owes anything. */
function playCard(race, start) {
  const { rules } = state.config;
  return [pageHead(`Play the ${race.season} season?`, 'You can also just follow the league, for as long as you like.'),
    card('What playing means', h('ul', { class: 'rules' }, [
      'Every race counts from now on, until the end of the season.', missedRoundText(rules),
      `After the first scored round, a new player starts ${Math.abs(rules.newJoinerPenalty)} points below the last place.`,
      state.me.prizeText, 'You cannot leave on your own during the season. Ask the league administrator.'
    ].filter(Boolean).map(line => h('li', {}, line))),
    h('div', { class: 'button-row' },
      h('button', { class: 'btn btn-primary', type: 'button', on: { click: event => busy(event.currentTarget, async () => {
        try { await post('/api/play'); await membershipChanged(); toast('You are playing. Good luck.', { kind: 'success' }); start(); } catch (error) { toast(error.message, { kind: 'error' }); }
      }) } }, 'Yes, I want to play'),
      linkButton('#/standings', 'Just follow the league', 'secondary')))];
}

function view({ race, submitted, draft, unknown }, signal, reload, ready, waiting) {
  if (race.status === 'season_complete') return emptyState(`The ${race.season} season is complete`, 'Picks open again when the next season starts.', linkButton('#/standings', 'Final standings'));
  if (race.status === 'locked') return lockedView(race, submitted, unknown);
  return formView(race, { submitted, draft, unknown }, signal, reload, ready, waiting);
}

function lockedView(race, submitted, unknown) {
  return [
    pageHead(shortRace(race.name), `Round ${race.round}. Picks locked ${dateTime(race.lockTime)}.`, linkButton('#/picks', 'See everyone\u2019s picks')),
    submitted ? h('div', { class: 'pick-groups' }, GROUPS.map(g => h('section', { class: ['card', g.fields.length > 4 && 'card-wide'] }, h('h2', { class: 'card-title' }, g.title),
      h('dl', { class: 'pick-list' }, inPlay(g, race.hasSprint).map(([id, label, code]) => h('div', {},
        h('dt', {}, h('span', { class: 'code' }, code), label), h('dd', {}, submitted[id] || 'No pick')))))))
      : unknown ? emptyState('We could not check your picks', 'The server did not answer. Your submitted picks are safe there. Reload when you are online.')
      : emptyState('You did not submit picks for this round', missedRoundText(state.config.rules))
  ];
}

function formView(race, answer, signal, reload, ready, waiting) {
  const ids = requiredFields(race.hasSprint);
  // Only changes are kept and sent, never a whole set of picks: another device may have made newer ones meanwhile.
  const unsent = unsentChanges(`league:unsent:${state.me.id}:${race.season}:${race.slug}`);
  /** The newest work the server knows, with the changes of this device on top. */
  const newest = ({ submitted, draft }) => {
    const newerDraft = draft?.saved_at && (!submitted?.submitted_at || draft.saved_at >= submitted.submitted_at) && (!submitted || submitted.submitted_at);
    return only(unsent.over(only((newerDraft ? draft : null) || submitted || draft, ids)), ids);
  };
  const picks = newest(answer);
  let sent = answer.submitted ? only(answer.submitted, ids) : null;
  let timer = null;

  const groups = h('div', { class: 'pick-groups' });
  const progressText = h('strong');
  const progress = h('progress', { max: ids.length, 'aria-label': 'Picks chosen' });
  const status = h('span', { class: 'save-state', role: 'status' });
  const submit = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Submit picks');
  const say = (text, kind = '') => { status.textContent = text; status.className = `save-state ${kind}`; };

  // Requests do not wait for each other: a slow draft must never hold a submission until after the lock. The server
  // puts them in order by the moments they carry. Here only the answer to the newest request may change the screen.
  let turn = 0;
  let chosenSince = null; // while a submission is on its way: what was chosen after the button was pressed
  const saveDraft = async keepalive => {
    clearTimeout(timer); timer = null;
    const mine = ++turn;
    say('Saving draft');
    try {
      const changes = unsent.toSend();
      if (!Object.keys(changes).length) { say('Draft saved', 'ok'); return; }
      const answer = await post('/api/draft-picks', { changes, race_slug: race.slug }, { keepalive });
      notBefore(answer.saved_at);
      unsent.arrived(changes);
      if (mine !== turn) return;
      const newestPicks = only(answer.picks, ids);
      if (answer.draft) remember('/api/draft-picks', { season: race.season, race_slug: race.slug, ...newestPicks, saved_at: answer.saved_at });
      // Another device may have changed other picks meanwhile.
      const together = only(unsent.over(newestPicks), ids);
      if (!same(together, picks, ids)) { Object.assign(picks, together); draw(); }
      if (unsent.any()) return; // a newer change is already on its way
      say(`Draft saved ${time(new Date())}`, 'ok');
    } catch (error) {
      if (error.status === 403 || error.code === 'RACE_CHANGED') return signal.aborted ? undefined : reload();
      if (mine === turn) say(error.offline ? 'Saved on this device. It will sync when you are back online.' : 'Saved on this device only', 'warn');
    }
  };
  const send = () => {
    clearTimeout(timer);
    say('Saving draft');
    timer = setTimeout(() => saveDraft(), 300); // several quick choices make one request
  };
  const choose = (id, name) => {
    unsent.set(id, name);
    picks[id] = name;
    if (chosenSince) chosenSince[id] = name;
    if (!waiting) send(); else say('Saved on this device. It will sync when the server answers.', 'warn');
    draw();
  };

  const field = ([id, label, code], type) => {
    const value = picks[id];
    const color = value && (type === 'team' ? teamByName(value)?.color : driverByName(value)?.color);
    const taken = new Map();
    if (type !== 'wildcard' || state.config.rules.uniqueWildcards) {
      GROUPS.filter(g => g.group === type).flatMap(g => inPlay(g, race.hasSprint)).forEach(f => { if (f[0] !== id && picks[f[0]]) taken.set(picks[f[0]], f[2]); });
    }
    return h('div', { class: 'field' },
      h('span', { class: 'field-label', id: `label-${id}` }, h('span', { class: 'code' }, code), label),
      h('button', { class: ['pick', value && 'is-set'], type: 'button', id: `pick-${id}`, 'aria-haspopup': 'dialog', 'aria-labelledby': `label-${id} value-${id}`,
        on: { click: () => openPicker({ title: label, type, value, taken, onPick: name => { choose(id, name); document.getElementById(`pick-${id}`)?.focus({ preventScroll: true }); } }) } },
      color && teamBar(color), h('span', { id: `value-${id}` }, value || 'Choose'), icon(value ? 'check' : 'plus')));
  };

  const draw = () => {
    fill(groups, GROUPS.map(g => h('section', { class: ['card', g.fields.length > 4 && 'card-wide'] }, h('h2', { class: 'card-title' }, g.title), inPlay(g, race.hasSprint).map(f => field(f, g.group)))));
    summary();
  };
  const summary = () => {
    const done = filledCount(picks, race.hasSprint);
    progressText.textContent = `${done} of ${ids.length} chosen`;
    progress.value = done;
    const upToDate = sent && same(sent, picks, ids);
    submit.disabled = Boolean(waiting || upToDate || chosenSince);
    submit.textContent = chosenSince ? 'Submitting' : upToDate ? 'Submitted' : sent ? 'Submit changes' : 'Submit picks';
  };

  const form = h('form', { class: 'pick-form', on: { submit: async event => {
    event.preventDefault();
    const missing = ids.find(id => !picks[id]);
    if (missing) {
      toast('Choose every pick before you submit.', { kind: 'error' });
      document.getElementById(`pick-${missing}`)?.focus();
      return;
    }
    clearTimeout(timer); timer = null;
    await busy(submit, async () => {
      try {
        // Exactly what is on the screen now. Picks can still be changed while the request is on its way.
        chosenSince = {};
        summary();
        turn += 1;
        const sending = { ...picks };
        const included = unsent.toSend();
        const answer = await post('/predict', { ...sending, race_slug: race.slug, chosen_at: now() });
        turn += 1;
        notBefore(answer.submitted_at);
        sent = sending;
        unsent.arrived(included);
        remember('/api/my-prediction', { ...sent, season: race.season, race_slug: race.slug, submitted_at: answer.submitted_at });
        // The draft with a later choice may have been answered already, and may be missing in this answer.
        Object.assign(picks, only(unsent.over({ ...only(answer.picks, ids), ...chosenSince }), ids));
        chosenSince = null;
        if (same(sent, picks, ids)) {
          say(`Submitted ${time(new Date())}`, 'ok');
          toast('Your picks are in. You can change them until the lock.', { kind: 'success' });
        } else {
          // Chosen after the button was pressed, here or on another device. It is a draft now.
          if (unsent.any()) send(); else say(`Draft saved ${time(new Date())}`, 'ok');
          draw();
          toast('Your picks are in, without the change made after you pressed Submit. Submit again to include it.', { kind: 'error' });
        }
      } catch (error) {
        chosenSince = null;
        toast(error.message, { kind: 'error' });
        say('Not submitted', 'warn');
        // OVERTAKEN: another device was later. What was chosen here and never arrived is laid over its picks again.
        if (error.status === 403 || ['RACE_CHANGED', 'OVERTAKEN'].includes(error.code)) reload(); else if (unsent.any()) send();
      }
    });
    draw();
  } } }, groups, h('div', { class: 'submit-bar' }, h('div', { class: 'submit-info' }, h('div', {}, progressText, ' ', status), progress), submit));

  const flush = () => { if (timer) saveDraft(true); };
  window.addEventListener('pagehide', flush, { signal });
  signal.addEventListener('abort', flush);
  const heading = ({ name, round, lockTime }) => pageHead(shortRace(name), `Round ${round}. Locks ${dateTime(lockTime)}.`, countdownView(lockTime, signal, reload));
  let head = heading(race);
  const describe = ({ draft, unknown }) => {
    if (sent && same(sent, picks, ids)) say('Your submitted picks', 'ok');
    else if (sent) say('You have changes you have not submitted', 'warn');
    else if (unknown) say('We could not check whether you already submitted', 'warn');
    else if (draft) say('Draft restored, not submitted', 'ok');
    else say('Your choices are saved as a draft');
  };
  describe(answer);
  // Changes from before that never reached the server.
  if (!waiting && unsent.any()) send();
  draw();
  ready({
    /** The server's answer, with what was chosen meanwhile on top. */
    refresh(fresh) {
      if (fresh.stale) { if (unsent.any()) say('Saved on this device. It will sync when the server answers.', 'warn'); else say('The server does not answer. You can choose already.', 'warn'); return; }
      const before = { ...picks };
      waiting = false;
      if (fresh.race.lockTime !== race.lockTime) { const moved = heading(fresh.race); head.replaceWith(moved); head = moved; }
      sent = fresh.submitted ? only(fresh.submitted, ids) : null;
      Object.assign(picks, newest(fresh));
      describe(fresh);
      if (unsent.any()) send();
      if (same(before, picks, ids)) summary(); else draw();
    }
  });

  return [head, form];
}

function championCard(data, waiting) {
  const { rules, season } = state.config;
  const ids = ['season_driver', 'season_constructor'];
  let saved = only(data, ids);
  const unsent = unsentChanges(`league:unsent-champions:${state.me.id}:${season}`);
  const newest = answer => { if (answer.seasonLocked) unsent.clear(); return only(unsent.over(only(answer, ids)), ids); };
  const picks = newest(data);
  let problem = null;
  let saving = false;
  const complete = () => Boolean(picks.season_driver && picks.season_constructor);
  const el = h('section', { class: 'card card-champions' });
  const isSaved = () => same(saved, picks, ids);

  const statusLine = () => {
    if (data.seasonLocked || (isSaved() && !picks.season_driver)) return null;
    if (isSaved()) return h('p', { class: 'save-state ok', role: 'status' }, 'Saved. You can change them until the lock.');
    if (saving || (waiting && complete())) return h('p', { class: 'save-state', role: 'status' }, 'Saving');
    if (problem) return h('div', { class: 'button-row', role: 'alert' }, h('span', { class: 'save-state warn' }, `Not saved. ${problem}`), h('button', { class: 'btn btn-secondary', type: 'button', on: { click: save } }, 'Try again'));
    return h('p', { class: 'save-state warn', role: 'status' }, 'Not saved yet. Choose both champions.');
  };
  const draw = () => {
    const row = (id, label, type, points) => h('div', { class: 'field' },
      h('span', { class: 'field-label', id: `label-${id}` }, h('span', { class: 'code' }, `+${points}`), label),
      data.seasonLocked ? h('p', { class: 'pick is-set is-locked' }, h('span', {}, saved[id] || 'No pick'), icon('lock'))
        : h('button', { class: ['pick', picks[id] && 'is-set'], type: 'button', id: `pick-${id}`, 'aria-haspopup': 'dialog', 'aria-labelledby': `label-${id} value-${id}`,
          on: { click: () => openPicker({ title: label, type, value: picks[id], onPick: name => { unsent.set(id, name); picks[id] = name; problem = null; draw(); if (complete()) save(); } }) } },
        h('span', { id: `value-${id}` }, picks[id] || 'Choose'), picks[id] && picks[id] === saved[id] ? icon('check') : !picks[id] && icon('plus')));
    fill(el, h('h2', { class: 'card-title' }, `${season} world champions`),
      h('p', { class: 'muted' }, data.seasonLocked ? 'Locked for the season.' : data.seasonLockTime ? `Two picks for the whole season. They lock ${dateTime(data.seasonLockTime)}.` : 'Two picks for the whole season. The lock time is not confirmed yet.'),
      h('div', { class: 'field-pair' }, row('season_driver', 'Drivers\u2019 champion', 'driver', rules.driverChampion), row('season_constructor', 'Constructors\u2019 champion', 'team', rules.constructorChampion)),
      statusLine());
  };
  async function save() {
    if (saving || waiting) return;
    saving = true;
    problem = null;
    const sending = { ...picks };
    draw();
    try {
      // After a problem everything shown is sent again, as one choice made now.
      const changes = unsent.any() ? unsent.toSend() : Object.fromEntries(ids.map(id => [id, { value: sending[id] }]));
      const answer = await post('/api/season-picks', { changes });
      saved = only({ ...sending, ...answer }, ids);
      unsent.arrived(changes);
      Object.assign(picks, only(unsent.over(saved), ids));
      remember('/api/season-picks', { ...data, ...saved });
    } catch (error) {
      problem = error.message;
    }
    saving = false;
    draw();
    if (!problem && !isSaved() && complete()) save();
  }
  draw();
  if (!waiting && !isSaved() && complete() && !data.seasonLocked) save();
  return {
    el,
    refresh(fresh) {
      const before = JSON.stringify([data, picks]);
      waiting = false;
      data = fresh;
      saved = only(fresh, ids);
      Object.assign(picks, newest(fresh));
      if (!fresh.seasonLocked && !isSaved() && complete()) save();
      else if (JSON.stringify([data, picks]) !== before) draw();
    }
  };
}
