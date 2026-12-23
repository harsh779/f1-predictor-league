// The version comes from the server (/api/config) through the registration URL,
// so there is one version source. A new version installs beside the old one and
// waits until the player accepts the update.
const VERSION = new URL(self.location.href).searchParams.get('v') || 'dev';
const CACHE = `league-shell-${VERSION}`;
const SHELL = [
  '/index.html', '/privacy.html', '/manifest.json',
  '/css/base.css', '/css/components.css', '/css/screens.css',
  '/fonts/bricolage-latin.woff2', '/fonts/bricolage-latin-ext.woff2',
  '/icons/icon.svg', '/icons/icon-192.png', '/icons/icon-512.png',
  '/icons/icon-maskable-512.png', '/icons/apple-touch-180.png', '/icons/badge-96.png',
  '/js/mode.js', '/js/app.js', '/js/api.js', '/js/dom.js', '/js/theme.js', '/js/badge.js', '/js/settings.js', '/js/unsent.js', '/js/progress.js', '/js/share.js', '/js/state.js', '/js/format.js',
  '/js/toast.js', '/js/dialog.js', '/js/ui.js', '/js/pwa.js',
  '/js/push.js', '/js/score.js', '/js/driver.js', '/js/picker.js', '/js/telemetry.js', '/js/results.js',
  '/js/screens/home.js', '/js/screens/predict.js', '/js/screens/picks.js',
  '/js/screens/live.js', '/js/screens/standings.js', '/js/screens/calendar.js',
  '/js/screens/grid.js', '/js/screens/rules.js', '/js/screens/history.js',
  '/js/screens/more.js', '/js/screens/profile.js', '/js/screens/join.js', '/js/screens/admin.js', '/js/screens/auth.js'
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache =>
    cache.addAll(SHELL.map(url => new Request(url, { cache: 'reload' })))));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => name !== CACHE).map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', event => {
  if (event.data === 'activate-update') self.skipWaiting();
});

self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/auth/')) return;

  const key = request.mode === 'navigate' && url.pathname !== '/privacy.html' ? '/index.html' : url.pathname;
  event.respondWith((async () => {
    const cached = await (await caches.open(CACHE)).match(key);
    return cached || fetch(request);
  })());
});

// Every message must show a notification: Safari stops sending to apps that stay silent.
self.addEventListener('push', event => {
  let message = {};
  try { message = event.data.json(); } catch { /* shown with the text below */ }
  event.waitUntil(self.registration.showNotification(message.title || 'F1 Strategy League', {
    body: message.body || 'Open the app for news about your league.',
    icon: '/icons/icon-192.png', badge: '/icons/badge-96.png', // Android draws the badge in the status bar, in one colour
    tag: message.tag, renotify: Boolean(message.tag), data: { url: message.url || '/' }
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || '/', self.location.origin);
  if (url.origin !== self.location.origin) return;
  event.waitUntil((async () => {
    const [open] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (!open) return self.clients.openWindow(url.href);
    await open.focus();
    open.postMessage({ open: url.hash });
  })());
});
