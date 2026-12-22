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
    toast('In Safari, tap Share, then "Add to Home Screen".');
  } else {
    toast('Open your browser menu and choose "Install app" or "Add to Home screen".');
  }
}

export async function registerWorker(version) {
  if (!('serviceWorker' in navigator)) return;
  const hadController = Boolean(navigator.serviceWorker.controller);
  let accepted = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (accepted) location.reload(); });

  const offer = worker => {
    if (!hadController) return;
    toast('A new version is ready.', {
      sticky: true,
      action: { label: 'Update', run: () => { accepted = true; worker.postMessage('activate-update'); } }
    });
  };
  try {
    const registration = await navigator.serviceWorker.register(`/sw.js?v=${encodeURIComponent(version)}`);
    if (registration.waiting) offer(registration.waiting);
    registration.addEventListener('updatefound', () => {
      const worker = registration.installing;
      worker?.addEventListener('statechange', () => { if (worker.state === 'installed' && registration.waiting) offer(worker); });
    });
  } catch (error) {
    console.warn('Offline support is unavailable:', error.message);
  }
}
