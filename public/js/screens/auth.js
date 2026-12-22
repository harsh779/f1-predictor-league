import { h, fill } from '../dom.js';
import { isInsideApp } from '../pwa.js';
import { state } from '../state.js';

const MESSAGES = {
  invite_wrong: 'That invitation does not work any more. Ask the league for the current one, or leave the field empty to just watch.',
  watchers_full: 'There is no room for more people who only watch right now. With an invitation to the league you can always come in.',
  name_pending: 'A player with your name already exists. An administrator has been asked to confirm it is you. Try again once they approve.',
  name_taken: 'That name belongs to another player. Please contact your league administrator.',
  oauth_failed: 'Google sign-in did not complete. Please try again.'
};

export function renderAuth(main, error) {
  const rules = state.config.rules;
  const about = (title, text) => h('li', {}, h('h2', {}, title), h('p', { class: 'muted' }, text));
  let invite = '';
  try { invite = sessionStorage.getItem('invite') || ''; } catch { /* storage is off */ }
  if (error === 'invite_wrong') invite = '';
  const signIn = h('a', { class: 'btn btn-google' }, 'Sign in with Google');
  const use = code => {
    signIn.href = `/auth/google${code ? `?invite=${encodeURIComponent(code)}` : ''}`;
    try { sessionStorage.setItem('invite', code); } catch { /* storage is off */ }
  };
  use(invite);
  const codeField = h('label', { class: 'form-field' }, h('span', {}, 'Invitation code'), h('input', {
    name: 'invite', value: invite, maxlength: 20, autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', on: { input: e => use(e.currentTarget.value.trim()) }
  }), h('small', { class: 'muted' }, 'Only to join the league. Without it you can watch.'));
  document.title = 'F1 Strategy League';
  fill(main, h('div', { class: 'auth' },
    h('h1', {}, h('span', { class: 'brand-mark' }, 'F1'), ' Strategy League'),
    h('p', { class: 'muted' }, `A free prediction game for friends. Call every Grand Prix of ${state.config.season} before it starts, and see who knows Formula 1 best.`),
    h('p', { class: 'muted' }, 'Everyone can sign in and watch live timing. Playing is by invitation.'),
    error && h('p', { class: 'notice notice-error', role: 'alert' }, MESSAGES[error] || MESSAGES.oauth_failed),
    isInsideApp() && h('p', { class: 'notice' }, `Google does not allow signing in inside this app. Open this page in ${/android/i.test(navigator.userAgent) ? 'Chrome' : 'Safari'} instead.`),
    invite && !error && h('p', { class: 'notice' }, 'You have an invitation. Sign in to join the league.'),
    /^(invite|watchers)/.test(error || '') ? codeField : null,
    signIn,
    !/^(invite|watchers)/.test(error || '') && !invite && h('details', {}, h('summary', {}, 'I have an invitation code'), codeField),
    state.config.devLogin && h('a', { class: 'btn btn-quiet', href: '/auth/local-dev' }, 'Local test sign-in'),
    h('ul', { class: 'auth-about' },
      about('Predict', 'Pick the podium, the midfield battles and the backmarkers for every race weekend.'),
      about('Score', `An exact call earns ${rules.exact} points, and every place you miss by costs you.`),
      about('Follow', 'Watch live timing during sessions and climb the league table after each race.')),
    h('p', { class: 'fine' }, 'Google sign-in gives the app your name and email address, only to recognise you. ', h('a', { href: '/privacy.html' }, 'Privacy policy')),
    h('p', { class: 'fine' }, 'An unofficial fan project, not associated with Formula 1.')));
}
