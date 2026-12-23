import { h, fill, icon } from './dom.js';
import { events, getSaved, readSaved, ApiError, forgetSaved, forgetStale } from './api.js';
import { leaderboardPath, profilePath, progressPath, state, nextRace } from './state.js';
import { dateTime } from './format.js';
import { closeAllDialogs } from './dialog.js';
import { errorState } from './ui.js';
import { registerWorker } from './pwa.js';
import { syncPush } from './push.js';
import { renderAuth } from './screens/auth.js';
import home from './screens/home.js';
import predict from './screens/predict.js';
import picks from './screens/picks.js';
import live from './screens/live.js';
import standings from './screens/standings.js';
import calendar from './screens/calendar.js';
import grid from './screens/grid.js';
import rules from './screens/rules.js';
import history from './screens/history.js';
import more from './screens/more.js';
import admin from './screens/admin.js';
import profile from './screens/profile.js';
import join, { joinWith } from './screens/join.js';
import { toast } from './toast.js';
import { startTheme } from './theme.js';
import { lastResult } from './results.js';
import { playerBadge } from './badge.js';

const screens = { home, predict, picks, live, standings, calendar, grid, rules, history, more, admin, join, profile };
const LEAGUE_ONLY = ['predict', 'picks', 'history'];
const TABS = [['home', 'Home'], ['predict', 'Predict'], ['live', 'Live'], ['standings', 'Standings'], ['more', 'More']];
const TOP = [['home', 'Home'], ['predict', 'Predict'], ['picks', 'Picks'], ['live', 'Live'], ['standings', 'Standings'], ['calendar', 'Calendar'], ['more', 'More']];
const WATCH_TABS = [['home', 'Home'], ['live', 'Live'], ['standings', 'Standings'], ['calendar', 'Calendar'], ['more', 'More']];
const PARENT = { profile: 'more', join: 'more', grid: 'more', rules: 'more', history: 'more', admin: 'more' };
const mobileParent = id => (id === 'picks' ? 'predict' : id === 'calendar' && state.me.member ? 'more' : PARENT[id] || id);

startTheme();
const main = document.getElementById('main');
let leave = null;
const query = new URLSearchParams(location.search);
let loginError = query.get('error');
// Signing in leaves this page and comes back, so the invitation is kept for this tab.
try { if (query.get('invite')) sessionStorage.setItem('invite', query.get('invite')); } catch { /* storage is off */ }
if (location.search) window.history.replaceState(null, '', location.pathname + location.hash);

function drawNav() {
  const link = ([id, label], withIcon) => h('a', { href: `#/${id}`, data: { nav: id } }, withIcon && icon(id), h('span', {}, label));
  fill(document.getElementById('topnav'), (state.me.member ? TOP : WATCH_TABS).map(item => link(item, false)));
  fill(document.getElementById('tabbar'), (state.me.member ? TABS : WATCH_TABS).map(item => link(item, true)));
}

function markNav(id) {
  const mark = (host, current) => host.querySelectorAll('a').forEach(a =>
    a.dataset.nav === current ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  mark(document.getElementById('topnav'), PARENT[id] || id);
  mark(document.getElementById('tabbar'), mobileParent(id));
}

function show(signedIn) {
  document.getElementById('topbar').hidden = !signedIn;
  document.getElementById('tabbar').hidden = !signedIn;
}

/** A part of the address. A link can arrive damaged, for example cut off by another app. */
const readable = part => { try { return decodeURIComponent(part); } catch { return ''; } };

let settling;
function route({ keepPosition = false } = {}) {
  if (!state.me) return;
  forgetStale();
  const [id, ...params] = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  const name = !screens[id] || (id === 'admin' && !state.me.isAdmin) ? 'home' : LEAGUE_ONLY.includes(id) && !state.me.member ? 'join' : id;
  const screen = screens[name];
  leave?.abort();
  leave = new AbortController();
  closeAllDialogs();
  const root = h('div', { class: ['screen', `screen-${name}`] });
  // Drawn again in place: the page keeps its height meanwhile, so what somebody is reading does not move.
  clearTimeout(settling);
  main.style.minHeight = keepPosition ? `${main.offsetHeight}px` : '';
  if (keepPosition) settling = setTimeout(() => { main.style.minHeight = ''; }, 3000);
  fill(main, root);
  markNav(name);
  document.title = `${screen.title} | F1 ${state.config.season} Strategy League`;
  if (!keepPosition) window.scrollTo(0, 0);
  screen.render(root, { signal: leave.signal, params: params.map(readable) });
}

function signedOut() {
  leave?.abort();
  closeAllDialogs();
  forgetSaved();
  state.me = null;
  show(false);
  renderAuth(main, loginError);
  nextRace().catch(() => {}); // the colours of the race
  loginError = null;
}

events.addEventListener('membership', frame);
events.addEventListener('signed-out', () => { if (state.me) signedOut(); });
events.addEventListener('connection', ({ detail }) => {
  const banner = document.getElementById('offline-banner');
  banner.hidden = detail.ok;
  banner.textContent = detail.ok ? '' : `${navigator.onLine ? 'The server did not answer.' : 'You are offline.'} Showing information from ${dateTime(detail.since)}.`;
});
window.addEventListener('online', () => route({ keepPosition: true }));
// Without a listener an iPhone does not show that a button is pressed.
document.addEventListener('touchstart', () => {}, { passive: true });
// An app that was in the background may show an old race or lock time.
let hiddenAt = null;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hiddenAt = Date.now(); return; }
  if (hiddenAt && Date.now() - hiddenAt > 60_000 && state.me) resume();
  hiddenAt = null;
});
// An installed app can stay open for weeks, so it also asks for a new version and the current entry list.
function resume() {
  if (!document.querySelector('dialog[open]')) route({ keepPosition: true });
  checkAccount();
}

/** Asks for the entry list, a new version and the membership. What is on the screen is only drawn again when they changed. */
async function checkAccount() {
  const matters = () => JSON.stringify([{ ...state.config, version: null }, state.me]);
  const before = matters();
  try {
    const [, me] = await Promise.all([readConfig(), getSaved('/api/me')]);
    if (!state.me) return; // signed out meanwhile
    state.me = me;
    if (matters() === before) return;
    frame();
    if (!document.querySelector('dialog[open]')) route({ keepPosition: true });
  } catch { /* The screens report a connection problem themselves. */ }
}
window.addEventListener('hashchange', () => { route(); main.focus({ preventScroll: true }); });

async function readConfig() {
  state.config = await getSaved('/api/config');
  registerWorker(state.config.version);
}

async function start() {
  if (startFromSaved()) return;
  // Asked together. Without a configuration nothing can be drawn, not even the login screen.
  const me = getSaved('/api/me');
  me.catch(() => {});
  try {
    await readConfig();
  } catch (error) {
    fill(main, errorState(error, start));
    return;
  }
  try {
    state.me = await me;
  } catch (error) {
    // Only a real "not signed in" answer shows the login screen.
    if (error instanceof ApiError && error.status === 401) signedOut();
    else fill(main, errorState(error, start));
    return;
  }
  await useInvitation();
  open();
}

function open() {
  frame();
  show(true);
  route();
  nextRace().catch(() => {}); // the colours of the race, also on screens that do not ask for it
  syncPush().catch(() => {});
  setTimeout(getReady, 1500);
}

/** Fetches what the other tabs show and this device never had, one after the other, so that the first visit does not wait either. */
async function getReady() {
  if (navigator.connection?.saveData) return;
  const { member, playing } = state.me || {};
  const paths = ['/api/calendar', '/api/live/results', ...(member ? [leaderboardPath(), progressPath(), '/api/seasons', profilePath(state.me.id)] : []), ...(playing ? ['/api/season-picks'] : [])];
  for (const path of paths) {
    if (!state.me) return;
    if (!readSaved(path)) await getSaved(path).catch(() => {});
  }
  const sessions = readSaved('/api/live/results')?.data;
  if (state.me && !(await lastResult(sessions, undefined, true)).data) await lastResult(sessions);
}

/** The parts around the screens. */
function frame() {
  document.getElementById('brand-name').textContent = `${state.config.season} League`;
  fill(document.getElementById('account'), playerBadge(state.me), h('span', {}, state.me.name));
  drawNav();
}

/**
 * Somebody who used the app before sees it at once. The server is asked at the same time, and what
 * changed is drawn again. Who is not signed in any more gets the login screen (the signed-out event).
 */
function startFromSaved() {
  const [config, me] = ['/api/config', '/api/me'].map(path => readSaved(path)?.data);
  if (!config || !me || loginError || invited()) return false;
  Object.assign(state, { config, me });
  open();
  checkAccount();
  return true;
}
const invited = () => { try { return Boolean(sessionStorage.getItem('invite')); } catch { return false; } };

/** Somebody who only watched and then opened the invitation link. */
async function useInvitation() {
  let code = null;
  try { code = sessionStorage.getItem('invite'); sessionStorage.removeItem('invite'); } catch { /* storage is off */ }
  if (!code || state.me.member) return;
  try { await joinWith(code); } catch (error) { toast(error.message, { kind: 'error' }); }
}

// A tapped notification opens its screen in the app that is already open.
navigator.serviceWorker?.addEventListener('message', ({ data }) => { if (/^#\/[\w/-]*$/.test(data?.open || '')) location.hash = data.open; });

start();
