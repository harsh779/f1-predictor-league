import { toast } from './toast.js';

let installPrompt = null;
window.addEventListener('beforeinstallprompt', event => { event.preventDefault(); installPrompt = event; });

export const isInstalled = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;

export async function install() {
  if (installPrompt) {
    installPrompt.prompt();
    await installPrompt.userChoice;
    installPrompt = null;
  } else if (/iphone|ipad|ipod/i.test(navigator.userAgent)) {
    toast('In Safari, open the page menu or Share, tap "View More" if you see it, then "Add to Home Screen".', { seconds: 9 });
  } else {
    toast('Open your browser menu and choose "Install app" or "Add to Home screen".');
  }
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
