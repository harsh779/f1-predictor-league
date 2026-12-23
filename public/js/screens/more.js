import { h, icon } from '../dom.js';
import { forgetSaved, post } from '../api.js';
import { state } from '../state.js';
import { pageHead, chevron } from '../ui.js';
import { install, isInstalled } from '../pwa.js';
import { disablePush, pushCard } from '../push.js';
import { toast } from '../toast.js';
import { appearance, setAppearance } from '../theme.js';

const LINKS = [['picks', 'Everyone\u2019s picks', 'Compare picks after the lock'], ['calendar', 'Calendar', 'Every round and session time'], ['grid', 'Grid', 'Teams and drivers'], ['rules', 'Rules', 'Scoring and deadlines'], ['history', 'Seasons', 'Past winners and tables']];

const appearanceCard = () => h('fieldset', { class: 'card appearance' }, h('legend', {}, 'Appearance'),
  h('div', { class: 'choices' }, [['auto', 'Automatic'], ['light', 'Light'], ['dark', 'Dark']].map(([id, label]) =>
    h('label', {}, h('input', { type: 'radio', name: 'appearance', value: id, checked: appearance() === id, on: { change: () => setAppearance(id) } }), label))),
  h('p', { class: 'fine' }, 'Automatic is dark when this device is.'));

export default {
  title: 'More',
  render(root) {
    const row = (name, title, text, props) => h('li', {}, h(props.href ? 'a' : 'button', { class: 'menu-row', type: props.href ? null : 'button', ...props },
      icon(name), h('span', { class: 'grow' }, h('strong', {}, title), h('small', { class: 'muted' }, text)), chevron()));
    const signOut = async () => {
      await disablePush().catch(() => {}); // the next person on this device must not get them
      try { await post('/auth/logout'); } catch (error) { return toast(error.message, { kind: 'error' }); }
      forgetSaved({ drafts: true });
      location.replace('/');
    };
    root.append(pageHead('More', `Signed in as ${state.me.name}`), appearanceCard(), h('ul', { class: 'menu card' },
      !state.me.member && row('predict', 'Join the league', 'With an invitation you can play', { href: '#/join' }),
      LINKS.filter(([id]) => state.me.member || !['picks', 'history'].includes(id)).map(([id, title, text]) => row(id, title, text, { href: `#/${id}` })),
      state.me.isAdmin && row('admin', 'Administration', 'Scoring, results, players and backups', { href: '#/admin' }),
      !isInstalled() && row('install', 'Install the app', 'Add it to your home screen', { on: { click: install } }),
      row('signout', 'Sign out', 'Remove this account from this device', { on: { click: signOut } })),
      state.me.member ? pushCard() : '',
      h('p', { class: 'fine' }, `Version ${state.config.version}. An unofficial fan project, not associated with Formula 1. `, h('a', { href: '/privacy.html' }, 'Privacy')));
  }
};
