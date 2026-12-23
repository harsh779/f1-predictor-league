import { h, icon } from './dom.js';
import { forgetSaved, post } from './api.js';
import { state } from './state.js';
import { card } from './ui.js';
import { disablePush, pushCard } from './push.js';
import { toast } from './toast.js';
import { appearance, setAppearance } from './theme.js';

const appearanceCard = () => h('fieldset', { class: 'card appearance' }, h('legend', {}, 'Appearance'),
  h('div', { class: 'choices' }, [['auto', 'Automatic'], ['light', 'Light'], ['dark', 'Dark']].map(([id, label]) =>
    h('label', {}, h('input', { type: 'radio', name: 'appearance', value: id, checked: appearance() === id, on: { change: () => setAppearance(id) } }), label))),
  h('p', { class: 'fine' }, 'Automatic is dark when this device is.'));

async function signOut() {
  await disablePush().catch(() => {}); // the next person on this device must not get them
  try { await post('/auth/logout'); } catch (error) { toast(error.message, { kind: 'error' }); return; }
  forgetSaved({ drafts: true });
  location.replace('/');
}

/** What belongs to the person and to this device. */
export const settings = () => h('div', { class: 'stack' }, appearanceCard(), state.me.member && pushCard(),
  card('This device', h('p', { class: 'muted' }, 'Signing out removes your account and everything saved from this device. Submitted picks stay.'),
    h('div', { class: 'button-row' }, h('button', { class: 'btn btn-secondary', type: 'button', on: { click: signOut } }, icon('signout'), 'Sign out'))));
