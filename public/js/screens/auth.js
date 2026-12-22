import { h, fill } from '../dom.js';
import { state } from '../state.js';

const MESSAGES = {
  name_pending: 'A player with your name already exists. An administrator has been asked to confirm it is you. Try again once they approve.',
  name_taken: 'That name belongs to another player. Please contact your league administrator.',
  oauth_failed: 'Google sign-in did not complete. Please try again.'
};

export function renderAuth(main, error) {
  const rules = state.config.rules;
  const about = (title, text) => h('li', {}, h('h2', {}, title), h('p', { class: 'muted' }, text));
  document.title = 'F1 Strategy League';
  fill(main, h('div', { class: 'auth' },
    h('h1', {}, h('span', { class: 'brand-mark' }, 'F1'), ' Strategy League'),
    h('p', { class: 'muted' }, `A free prediction game for friends. Call every Grand Prix of ${state.config.season} before it starts, and see who knows Formula 1 best.`),
    error && h('p', { class: 'notice notice-error', role: 'alert' }, MESSAGES[error] || MESSAGES.oauth_failed),
    h('a', { class: 'btn btn-google', href: '/auth/google' }, 'Sign in with Google'),
    state.config.devLogin && h('a', { class: 'btn btn-quiet', href: '/auth/local-dev' }, 'Local test sign-in'),
    h('ul', { class: 'auth-about' },
      about('Predict', 'Pick the podium, the midfield battles and the backmarkers for every race weekend.'),
      about('Score', `An exact call earns ${rules.exact} points, and every place you miss by costs you.`),
      about('Follow', 'Watch live timing during sessions and climb the league table after each race.')),
    h('p', { class: 'fine' }, 'Google sign-in gives the app your name and email address, only to recognise you. ', h('a', { href: '/privacy.html' }, 'Privacy policy')),
    h('p', { class: 'fine' }, 'An unofficial fan project, not associated with Formula 1.')));
}
