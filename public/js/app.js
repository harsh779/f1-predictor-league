import { h, fill, icon } from './dom.js';
import { events, getSaved, ApiError, forgetSaved, forgetStale } from './api.js';
import { state } from './state.js';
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

const screens = { home, predict, picks, live, standings, calendar, grid, rules, history, more, admin };
const TABS = [['home', 'Home'], ['predict', 'Predict'], ['live', 'Live'], ['standings', 'Standings'], ['more', 'More']];
const TOP = [['home', 'Home'], ['predict', 'Predict'], ['picks', 'Picks'], ['live', 'Live'], ['standings', 'Standings'], ['calendar', 'Calendar'], ['more', 'More']];
const PARENT = { grid: 'more', rules: 'more', history: 'more', admin: 'more' };
const MOBILE_PARENT = { ...PARENT, picks: 'predict', calendar: 'more' };

const main = document.getElementById('main');
let leave = null;
const query = new URLSearchParams(location.search);
let loginError = query.get('error');
// Signing in leaves this page and comes back, so the invitation is kept for this tab.
try { if (query.get('invite')) sessionStorage.setItem('invite', query.get('invite')); } catch { /* storage is off */ }
if (location.search) window.history.replaceState(null, '', location.pathname + location.hash);

function drawNav() {
  const link = ([id, label], withIcon) => h('a', { href: `#/${id}`, data: { nav: id } }, withIcon && icon(id), h('span', {}, label));
  fill(document.getElementById('topnav'), TOP.map(item => link(item, false)));
  fill(document.getElementById('tabbar'), TABS.map(item => link(item, true)));
}

function markNav(id) {
  const mark = (host, current) => host.querySelectorAll('a').forEach(a =>
    a.dataset.nav === current ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  mark(document.getElementById('topnav'), PARENT[id] || id);
  mark(document.getElementById('tabbar'), MOBILE_PARENT[id] || id);
}

function show(signedIn) {
  document.getElementById('topbar').hidden = !signedIn;
  document.getElementById('tabbar').hidden = !signedIn;
}

function route({ keepPosition = false } = {}) {
  if (!state.me) return;
  forgetStale();
  const position = window.scrollY;
  const [id, ...params] = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  const name = screens[id] && (id !== 'admin' || state.me.isAdmin) ? id : 'home';
  const screen = screens[name];
  leave?.abort();
  leave = new AbortController();
  closeAllDialogs();
  const root = h('div', { class: ['screen', `screen-${name}`] });
  fill(main, root);
  markNav(name);
  document.title = `${screen.title} | F1 ${state.config.season} Strategy League`;
  window.scrollTo(0, 0);
  screen.render(root, { signal: leave.signal, params: params.map(decodeURIComponent) });
  if (keepPosition) setTimeout(() => window.scrollTo(0, position), 600);
}

function signedOut() {
  leave?.abort();
  closeAllDialogs();
  forgetSaved();
  state.me = null;
  show(false);
  renderAuth(main, loginError);
  loginError = null;
}

events.addEventListener('signed-out', () => { if (state.me) signedOut(); });
events.addEventListener('connection', ({ detail }) => {
  const banner = document.getElementById('offline-banner');
  banner.hidden = detail.ok;
  banner.textContent = detail.ok ? '' : `${navigator.onLine ? 'The server did not answer.' : 'You are offline.'} Showing information from ${dateTime(detail.since)}.`;
});
window.addEventListener('online', () => route());
// An app that was in the background may show an old race or lock time.
let hiddenAt = null;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hiddenAt = Date.now(); return; }
  if (hiddenAt && Date.now() - hiddenAt > 60_000 && state.me) resume();
  hiddenAt = null;
});
// An installed app can stay open for weeks, so it also asks for a new version and the current entry list.
async function resume() {
  try {
    await readConfig();
  } catch { /* The screens report a connection problem themselves. */ }
  if (state.me && !document.querySelector('dialog[open]')) route({ keepPosition: true });
}
window.addEventListener('hashchange', () => { route(); main.focus({ preventScroll: true }); });

async function readConfig() {
  state.config = await getSaved('/api/config');
  document.getElementById('brand-name').textContent = `${state.config.season} League`;
  registerWorker(state.config.version);
}

async function start() {
  try {
    await readConfig();
  } catch (error) {
    fill(main, errorState(error, start));
    return;
  }
  try {
    state.me = await getSaved('/api/me');
  } catch (error) {
    // Only a real "not signed in" answer shows the login screen.
    if (error instanceof ApiError && error.status === 401) signedOut();
    else fill(main, errorState(error, start));
    return;
  }
  document.getElementById('account').textContent = state.me.name;
  drawNav();
  show(true);
  route();
  syncPush().catch(() => {});
}

// A tapped notification opens its screen in the app that is already open.
navigator.serviceWorker?.addEventListener('message', ({ data }) => { if (/^#\/[\w/-]*$/.test(data?.open || '')) location.hash = data.open; });

start();
