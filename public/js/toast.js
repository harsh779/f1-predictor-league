import { h } from './dom.js';

export function toast(message, { kind = 'info', action = null, sticky = false } = {}) {
  const host = document.getElementById('toasts');
  const item = h('div', { class: ['toast', `toast-${kind}`] }, h('span', {}, message));
  const close = () => item.remove();
  if (action) item.append(h('button', { class: 'toast-action', type: 'button', on: { click: () => { close(); action.run(); } } }, action.label));
  host.append(item);
  if (!sticky) setTimeout(close, kind === 'error' ? 7000 : 4500);
  return close;
}
