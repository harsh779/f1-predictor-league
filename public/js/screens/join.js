import { h } from '../dom.js';
import { post } from '../api.js';
import { membershipChanged, state } from '../state.js';
import { busy, card, linkButton, pageHead } from '../ui.js';
import { toast } from '../toast.js';

export async function joinWith(code) {
  await post('/api/join', { code });
  await membershipChanged();
  toast('Welcome to the league.', { kind: 'success' });
}

export default {
  title: 'Join the league',
  render(root) {
    if (state.me.member) { root.append(pageHead('Join the league', 'You are in the league already.', linkButton('#/predict', 'Your picks'))); return; }
    const input = h('input', { name: 'code', required: true, maxlength: 20, autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false' });
    root.append(pageHead('Join the league', 'Watching is open to everyone. The league is by invitation.'),
      card('Your invitation', h('p', { class: 'muted' }, 'With the code from the league you see the table and everyone\u2019s picks after the lock, and you can play.'),
        h('form', { class: 'form', on: { submit: event => {
          event.preventDefault();
          busy(event.submitter, async () => {
            try { await joinWith(input.value.trim()); location.hash = '#/predict'; } catch (error) { toast(error.message, { kind: 'error' }); }
          });
        } } }, h('label', { class: 'form-field' }, h('span', {}, 'Invitation code'), input), h('div', { class: 'button-row' }, h('button', { class: 'btn btn-primary' }, 'Join the league')))));
  }
};
