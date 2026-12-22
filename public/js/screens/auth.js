import { h, fill } from '../dom.js';
import { state } from '../state.js';

const MESSAGES = {
  name_pending: 'A player with your name already exists. An administrator has been asked to confirm it is you. Try again once they approve.',
  name_taken: 'That name belongs to another player. Please contact your league administrator.',
  oauth_failed: 'Google sign-in did not complete. Please try again.'
};

export function renderAuth(main, error) {
  const rules = state.config.rules;
  document.title = `Sign in | F1 ${state.config.season} Strategy League`;
  fill(main, h('div', { class: 'auth' },
    h('p', { class: 'brand brand-large' }, h('span', { class: 'brand-mark' }, 'F1'), ` ${state.config.season} League`),
    h('h1', {}, 'Call the race before it starts'),
    h('p', { class: 'muted' }, `Pick the podium, the midfield battles and the backmarkers. An exact call earns ${rules.exact} points, and every place you miss by costs you.`),
    error && h('p', { class: 'notice notice-error', role: 'alert' }, MESSAGES[error] || MESSAGES.oauth_failed),
    h('a', { class: 'btn btn-google', href: '/auth/google' }, 'Sign in with Google'),
    state.config.devLogin && h('a', { class: 'btn btn-quiet', href: '/auth/local-dev' }, 'Local test sign-in'),
    h('p', { class: 'fine' }, h('a', { href: '/privacy.html' }, 'Privacy'))));
}
