import { h, fill, icon } from './dom.js';
import { countdown } from './format.js';
import { bandColours, edge, emblem } from './theme.js';

export const skeleton = (rows = 4) => h('div', { class: 'skeleton', role: 'status', 'aria-label': 'Loading' },
  Array.from({ length: rows }, () => h('span', {})));

export const emptyState = (title, text, action) => h('div', { class: 'state' },
  h('p', { class: 'state-title' }, title), text && h('p', {}, text), action);

export function errorState(error, retry) {
  return h('div', { class: 'state state-error', role: 'alert' },
    h('p', { class: 'state-title' }, error?.offline ? 'No connection' : 'This did not load'),
    h('p', {}, error?.message || 'Please try again.'),
    retry && h('button', { class: 'btn btn-secondary', type: 'button', on: { click: retry } }, 'Try again'));
}

/** Loads data into an element: skeleton, then content, or an error with a retry button. */
export async function load(el, signal, loader, render, { rows = 4 } = {}) {
  fill(el, skeleton(rows));
  try {
    const data = await loader();
    if (!signal.aborted) fill(el, await render(data));
  } catch (error) {
    if (signal.aborted) return;
    if (!('status' in error)) console.error(error);
    fill(el, errorState(error, () => load(el, signal, loader, render, { rows })));
  }
}

/** Shares one request between several cards, but forgets a failure so retry asks again. */
export function shared(request) {
  let pending = null;
  return () => {
    pending ||= request().catch(error => { pending = null; throw error; });
    return pending;
  };
}

export const card = (title, ...children) => h('section', { class: 'card' },
  title && h('h2', { class: 'card-title' }, title), children);

export const pageHead = (title, subtitle, aside) => h('div', { class: 'page-head' },
  h('div', {}, h('h1', {}, title), subtitle && h('p', { class: 'muted' }, subtitle)), aside);

/** The coloured head of a race, cut like its flag. */
export const band = (code, ...children) => [h('div', { class: 'band', vars: bandColours(code) }, emblem(code), children), edge(code)];

/** Places won or lost in the last round. */
export const movement = places => places !== 0 && h('span', { class: ['moved', places > 0 ? 'is-up' : 'is-down'] },
  h('span', { 'aria-hidden': 'true' }, places > 0 ? '\u25b2' : '\u25bc', Math.abs(places)), h('span', { class: 'sr-only' }, `${places > 0 ? 'up' : 'down'} ${Math.abs(places)}`));

export function segments(label, items, current) {
  return h('nav', { class: 'segments', 'aria-label': label }, items.map(item =>
    h('a', { href: item.href, 'aria-current': item.id === current ? 'page' : null }, item.label)));
}

export function flag(race, size = '') {
  const code = String(race?.countryCode || '').toLowerCase();
  if (!/^[a-z]{2}$/.test(code)) return null;
  return h('img', { class: ['flag', size], src: `https://flagcdn.com/w80/${code}.png`, alt: '', loading: 'lazy',
    on: { error: event => event.target.remove() } });
}

export const teamBar = color => h('span', { class: 'team-bar', vars: { '--team': color }, 'aria-hidden': 'true' });

export const tyre = compound => {
  const name = String(compound || '').toUpperCase();
  if (!name) return h('span', { class: 'muted' }, '\u00b7');
  return h('span', { class: ['tyre', `tyre-${name.toLowerCase().replace(/[^a-z]/g, '')}`], title: name, role: 'img', 'aria-label': `${name.toLowerCase()} tyre` }, name[0]);
};

// How often each lock was reached without the server agreeing yet.
const reached = { target: null, times: 0 };
function waitAfter(target) {
  if (reached.target !== target) Object.assign(reached, { target, times: 0 });
  reached.times += 1;
  return Math.min(60_000, 1000 * 3 ** (reached.times - 1));
}

export function countdownView(target, signal, onDone) {
  const el = h('div', { class: 'countdown', role: 'timer' });
  const cells = countdown(target).map(part => h('b', {}, part.value));
  countdown(target).forEach((part, i) => el.append(h('span', {}, cells[i], h('small', {}, part.label))));
  let retry;
  const timer = setInterval(() => {
    const parts = countdown(target);
    parts.forEach((part, i) => { cells[i].textContent = part.value; });
    if (parts.every(part => part.value === 0)) { clearInterval(timer); if (onDone) retry = setTimeout(onDone, waitAfter(target)); }
  }, 1000);
  signal.addEventListener('abort', () => { clearInterval(timer); clearTimeout(retry); });
  return el;
}

export const linkButton = (href, label, kind = 'primary') => h('a', { class: ['btn', `btn-${kind}`], href }, label);
export const chevron = () => icon('chevron', 'icon chevron');

/** Runs an action with the button disabled so it cannot be sent twice. */
export async function busy(button, run) {
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  try { return await run(); } finally { button.disabled = false; button.removeAttribute('aria-busy'); }
}
