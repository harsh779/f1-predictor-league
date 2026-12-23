import { h, fill } from '../dom.js';
import { post } from '../api.js';
import { busy } from '../ui.js';
import { isInsideApp } from '../pwa.js';
import { state } from '../state.js';

const MESSAGES = {
  invite_wrong: 'That invitation does not work any more. Ask the league for the current one.',
  invite_full: 'Everybody this invitation was for has joined already. Ask the league for a new one. You can also sign in to just watch.',
  watchers_full: 'There is no room for more people who only watch right now. With an invitation to the league you can always come in.',
  name_pending: 'A player with your name already exists. An administrator has been asked to confirm it is you. Try again once they approve.',
  name_taken: 'That name belongs to another player. Please contact your league administrator.',
  oauth_failed: 'Google sign-in did not complete. Please try again.'
};

export function renderAuth(main, error) {
  const about = (title, text) => h('li', {}, h('h2', {}, title), h('p', { class: 'muted' }, text));
  let invite = '';
  try { invite = sessionStorage.getItem('invite') || ''; } catch { /* storage is off */ }
  const codeProblem = error === 'invite_wrong' || error === 'invite_full';
  if (codeProblem) invite = '';
  const start = code => { location.href = `/auth/google${code ? `?invite=${encodeURIComponent(code)}` : ''}`; };
  // Without a code nobody joins, also not with an invitation remembered from before.
  const forget = () => { try { sessionStorage.removeItem('invite'); } catch { /* storage is off */ } };
  const google = (label, code, kind = 'google') => h('a', { class: `btn btn-${kind}`, href: `/auth/google${code ? `?invite=${encodeURIComponent(code)}` : ''}`, on: { click: code ? () => {} : forget } }, label);

  // The code has its own button, and is checked before leaving for Google.
  const problem = h('p', { class: 'field-error', id: 'code-error', role: 'alert', hidden: !codeProblem }, MESSAGES[codeProblem ? error : 'invite_wrong']);
  const field = h('input', { name: 'invite', id: 'invite-code', required: true, maxlength: 20, autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', enterkeyhint: 'go',
    'aria-describedby': 'code-error', on: { input: () => { problem.hidden = true; } } });
  const joinForm = h('form', { class: 'auth-join', on: { submit: event => {
    event.preventDefault();
    const code = field.value.trim();
    busy(joinForm.querySelector('button'), async () => {
      try {
        await post('/api/invite/check', { code });
        try { sessionStorage.setItem('invite', code); } catch { /* storage is off */ }
        start(code);
      } catch (failure) {
        problem.textContent = failure.code === 'INVITE_WRONG' ? 'That code does not work. Check it, or ask the league for the current one.' : failure.message;
        problem.hidden = false;
        field.focus();
      }
    });
  } } }, h('h2', {}, 'Got an invitation?'), h('label', { class: 'form-field' }, h('span', {}, 'Invitation code'), field), problem,
  h('button', { class: 'btn btn-primary' }, 'Join the league'), h('p', { class: 'fine' }, 'Next you sign in with Google. You need the code only once.'));

  document.title = 'F1 Strategy League';
  fill(main, h('div', { class: 'auth' },
    h('h1', {}, h('span', { class: 'brand-mark' }, 'F1'), ' Strategy League'),
    h('p', { class: 'muted' }, 'A free prediction game for friends. Call every Grand Prix of the season before it starts, and see who knows Formula 1 best.'),
    error && !codeProblem && h('p', { class: 'notice notice-error', role: 'alert' }, MESSAGES[error] || MESSAGES.oauth_failed),
    isInsideApp() && h('p', { class: 'notice' }, `Google does not allow signing in inside this app. Open this page in ${/android/i.test(navigator.userAgent) ? 'Chrome' : 'Safari'} instead.`),
    invite ? [h('p', { class: 'notice' }, 'You are invited to play in the league.'), google('Join with Google', invite, 'primary'), google('Sign in without joining', '', 'quiet')]
      : [h('div', { class: 'auth-choice' }, google('Sign in with Google'), h('p', { class: 'fine' }, 'If you are in the league already, or just want to watch live timing.')), joinForm],
    state.config.devLogin && h('a', { class: 'btn btn-quiet', href: '/auth/local-dev' }, 'Local test sign-in'),
    h('ul', { class: 'auth-about' },
      about('Predict', 'Pick the podium, the midfield battles and the backmarkers for every race weekend.'),
      about('Score', 'An exact call earns the most points, and every place you miss by costs you.'),
      about('Follow', 'Watch live timing during sessions and climb the league table after each race.')),
    h('p', { class: 'fine' }, 'Everyone can sign in and watch. Playing is by invitation.'),
    h('p', { class: 'fine' }, 'Google sign-in gives the app your name and email address, only to recognise you. ', h('a', { href: '/privacy.html' }, 'Privacy policy')),
    h('p', { class: 'fine' }, 'An unofficial fan project, not associated with Formula 1.')));
}
