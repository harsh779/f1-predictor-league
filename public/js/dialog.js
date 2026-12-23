import { h, fill, icon } from './dom.js';

let count = 0;

/**
 * Native modal dialog. The browser traps focus and handles Escape; focus goes
 * back to whatever opened it. onClose always runs, so streams get closed.
 */
export function openDialog({ title, size = '', content, onClose }) {
  const opener = document.activeElement;
  const id = `dialog-title-${++count}`;
  const body = h('div', { class: 'dialog-body' });
  const heading = h('h2', { id }, title);
  const dialog = h('dialog', { class: ['dialog', size && `dialog-${size}`], 'aria-labelledby': id },
    h('div', { class: 'dialog-head' }, heading,
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', on: { click: () => dialog.close() } }, icon('close'))),
    body);
  const handle = {
    body, dialog,
    close: () => dialog.close(),
    set: (...nodes) => fill(body, ...nodes),
    setTitle: text => { heading.textContent = text; }
  };
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => {
    dialog.remove();
    onClose?.();
    if (opener?.isConnected) opener.focus({ preventScroll: true });
  });
  if (content) handle.set(typeof content === 'function' ? content(handle) : content);
  document.body.append(dialog);
  dialog.showModal();
  return handle;
}

export const closeAllDialogs = () => document.querySelectorAll('dialog[open]').forEach(d => d.close());

export function confirmDialog({ title, message, confirm = 'Continue', danger = false }) {
  return new Promise(resolve => {
    let answer = false;
    openDialog({
      title, size: 'small', onClose: () => resolve(answer),
      content: handle => [
        h('p', {}, message),
        h('div', { class: 'button-row end' },
          h('button', { class: 'btn btn-quiet', type: 'button', on: { click: handle.close } }, 'Cancel'),
          h('button', { class: ['btn', danger ? 'btn-danger' : 'btn-primary'], type: 'button',
            on: { click: () => { answer = true; handle.close(); } } }, confirm))
      ]
    });
  });
}
