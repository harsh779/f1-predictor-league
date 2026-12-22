import { h, icon } from './dom.js';
import { openDialog } from './dialog.js';
import { toast } from './toast.js';

let installPrompt = null;
window.addEventListener('beforeinstallprompt', event => { event.preventDefault(); installPrompt = event; });

export const isInstalled = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;

// An iPad says it is a Mac, but no Mac has a touch screen.
export const isApple = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (/mac/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
/** Browsers inside other apps, such as Instagram. Google refuses to sign anybody in there. */
export const isInsideApp = () => /; wv\)|instagram|fban|fbav|line\//i.test(navigator.userAgent);

/** The taps that lead to the home screen in this browser. Each one is [picture, text, hint]. */
function installSteps() {
  const agent = navigator.userAgent;
  const last = ['addhome', 'Add to Home Screen, then Add'];
  if (isApple()) {
    if (/crios|fxios|edgios/i.test(agent)) return [['share', 'Share, beside the address'], ['viewmore', 'View More, if you see it'], last];
    if (!/iphone|ipod/i.test(agent)) return [['share', 'Share, at the top right'], ['viewmore', 'View More, if you see it'], last];
    const version = Number(agent.match(/version\/(\d+)/i)?.[1]);
    const hidden = 'You only see a small address at the bottom? Tap it once, then the button appears.';
    if (version >= 27) return [['pagemenu', 'The lines beside the address, at the bottom', hidden], ['share', 'Share'], ['viewmore', 'View More'], last];
    if (version === 26) return [['dots', 'The dots beside the address, at the bottom', hidden], ['share', 'Share'], ['viewmore', 'View More'], last];
    return [['share', 'Share, at the bottom', 'You do not see it? Scroll up a little.'], ['addhome', 'Scroll down to Add to Home Screen, then Add']];
  }
  if (/firefox|samsungbrowser/i.test(agent)) return [['pagemenu', 'The menu of your browser'], ['addhome', 'Install, or Add to Home screen']];
  return [[/android/i.test(agent) ? 'dotsup' : 'install', /android/i.test(agent) ? 'The dots at the top right' : 'The install picture in the address bar, or the browser menu'], ['addhome', 'Install app, or Add to Home screen']];
}

/** Apple lets no website install itself, so the guide shows its buttons. It stays at the top, where Apple's menus do not cover it. */
function openInstallGuide() {
  openDialog({
    title: 'Install in a few taps', size: 'guide',
    content: [
      h('ol', { class: 'guide' }, installSteps().map(([picture, text, hint]) => h('li', {}, h('span', { class: 'guide-icon' }, icon(picture)),
        h('div', {}, h('strong', {}, text), hint && h('p', { class: 'fine' }, hint))))),
      h('p', { class: 'fine' }, 'Then open the new icon on your home screen and sign in once more.')
    ]
  });
}

/** One tap where the browser allows it, as on Android. Otherwise the guide. */
export async function install() {
  if (!installPrompt) return openInstallGuide();
  const prompt = installPrompt;
  installPrompt = null; // it can be used once
  prompt.prompt();
  await prompt.userChoice;
}

let accepted = false;
let offered = null;
let closeOffer = null;

function offer(worker) {
  if (worker === offered) return;
  offered = worker;
  closeOffer?.(); // an even newer version replaces the one offered before
  closeOffer = toast('A new version is ready.', {
    sticky: true,
    action: { label: 'Update', run: () => { accepted = true; worker.postMessage('activate-update'); } }
  });
}

/* Called at the start and when the app returns from the background. The same version changes nothing. */
export async function registerWorker(version) {
  if (!('serviceWorker' in navigator)) return;
  const hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.oncontrollerchange = () => { if (accepted) location.reload(); };
  try {
    const registration = await navigator.serviceWorker.register(`/sw.js?v=${encodeURIComponent(version)}`);
    if (!hadController) return;
    if (registration.waiting) offer(registration.waiting);
    const watch = worker => worker?.addEventListener('statechange', () => { if (worker.state === 'installed' && registration.waiting) offer(worker); });
    watch(registration.installing);
    registration.onupdatefound = () => watch(registration.installing);
  } catch (error) {
    console.warn('Offline support is unavailable:', error.message);
  }
}
