import { h, fill } from './dom.js';
import { get, post } from './api.js';
import { install, isInstalled, isApple } from './pwa.js';
import { busy, card } from './ui.js';
import { toast } from './toast.js';

const TOLD = 'league:notifications-told';
const DISMISSED = 'league:notifications-dismissed';
const capable = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const toBytes = key => Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(key.length / 4) * 4, '=')), c => c.charCodeAt(0));
const current = async () => (capable() ? (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription() : null);

/** on, off, blocked (refused in the browser), install (iPhone without the installed app) or unsupported. */
export async function pushState() {
  if (!capable()) return isApple() && !isInstalled() ? 'install' : 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  return Notification.permission === 'granted' && await current() ? 'on' : 'off';
}

/** Must start from a tap: browsers ignore the question otherwise. */
async function enable() {
  if (await Notification.requestPermission() !== 'granted') return false;
  const { key } = await get('/api/push/key');
  const registration = await navigator.serviceWorker.ready;
  const options = { userVisibleOnly: true, applicationServerKey: toBytes(key) };
  // An old subscription made with another key is refused, so it is replaced.
  const subscription = await registration.pushManager.subscribe(options).catch(async error => {
    const old = await registration.pushManager.getSubscription();
    if (!old) throw error;
    await old.unsubscribe();
    return registration.pushManager.subscribe(options);
  });
  await post('/api/push/subscribe', { subscription: subscription.toJSON() });
  return true;
}

export async function disablePush() {
  const subscription = await current();
  if (!subscription) return;
  await post('/api/push/unsubscribe', { endpoint: subscription.endpoint }).catch(() => {});
  await subscription.unsubscribe();
}

/** Browsers can change the address of a device, so it is sent again once a day. */
export async function syncPush() {
  const subscription = capable() && Notification.permission === 'granted' && await current();
  const today = `${subscription?.endpoint} ${new Date().toDateString()}`;
  if (!subscription || localStorage.getItem(TOLD) === today) return;
  await post('/api/push/subscribe', { subscription: subscription.toJSON() });
  localStorage.setItem(TOLD, today);
}

const button = (label, run, kind = 'secondary') => h('button', { class: `btn btn-${kind}`, type: 'button', on: { click: e => busy(e.currentTarget, async () => {
  try { await run(); } catch (error) { toast(error.message || 'That did not work. Please try again.', { kind: 'error' }); }
}) } }, label);

async function turnOn(after) {
  if (await enable()) toast('Notifications are on.', { kind: 'success' });
  else toast('Notifications stay off, because the browser did not allow them.');
  await after();
}

const HELP = {
  on: 'You get a reminder on this device one day and one hour before picks lock, unless you have submitted, and your score after each race.',
  off: 'Get a reminder one day and one hour before picks lock, only while you have not submitted, and your score after each race.',
  install: 'On iPhone and iPad, notifications work only in the installed app. Add it to your home screen, open it from there and come back to this page.',
  unsupported: 'This browser cannot show notifications. On Android use Chrome, Samsung Internet or Firefox.'
};
const blockedHelp = () => (isApple() ? 'Notifications are blocked. Open Settings, Notifications, F1 Strategy, and allow them.'
  : /android/i.test(navigator.userAgent) ? 'Notifications are blocked. Tap the icon beside the address, then Permissions, and allow notifications. In the installed app: hold its icon, App info, Notifications.'
  : 'Notifications are blocked. Click the icon beside the address and allow notifications for this site.');

export function pushCard() {
  const body = h('div');
  const draw = async () => {
    const now = await pushState();
    fill(body, h('p', { class: 'muted' }, HELP[now] || blockedHelp()), h('div', { class: 'button-row' },
      now === 'off' && button('Turn on notifications', () => turnOn(draw), 'primary'),
      now === 'install' && button('How to install', install, 'primary'),
      now === 'on' && [
        button('Send a test', async () => { const { message } = await post('/api/push/test', { endpoint: (await current())?.endpoint }); toast(message, { kind: 'success' }); }),
        button('Turn off', async () => { await disablePush(); toast('Notifications are off on this device.'); await draw(); }, 'quiet')
      ]));
  };
  draw();
  return card('Notifications', body);
}

/** One quiet offer on Home, until it is answered. */
export async function pushOffer() {
  if (localStorage.getItem(DISMISSED)) return null;
  const now = await pushState();
  if (!['off', 'install'].includes(now)) return null;
  const close = () => { localStorage.setItem(DISMISSED, '1'); offer.remove(); };
  const offer = h('section', { class: 'offer', 'aria-label': 'Notifications' },
    h('p', {}, h('strong', {}, 'Never miss a lock. '), now === 'install' ? 'Install the app to get reminders on this iPhone or iPad.' : 'Get a reminder before picks lock, and your score after each race.'),
    h('div', { class: 'button-row' }, now === 'install' ? button('How to install', install) : button('Turn on', () => turnOn(async () => offer.remove())), button('Not now', close, 'quiet')));
  return offer;
}
