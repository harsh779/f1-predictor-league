// The version comes from the server (/api/config) through the registration URL,
// so there is one version source. A new version installs beside the old one and
// waits until the player accepts the update.
const VERSION = new URL(self.location.href).searchParams.get('v') || 'dev';
const CACHE = `league-shell-${VERSION}`;
const SHELL = [
  '/index.html', '/privacy.html', '/manifest.json',
  '/css/base.css', '/css/components.css', '/css/screens.css',
  '/icons/icon.svg', '/icons/icon-192.png', '/icons/icon-512.png',
  '/icons/icon-maskable-512.png', '/icons/apple-touch-180.png',
  '/js/app.js', '/js/api.js', '/js/dom.js', '/js/state.js', '/js/format.js',
  '/js/toast.js', '/js/dialog.js', '/js/ui.js', '/js/pwa.js',
  '/js/driver.js', '/js/picker.js', '/js/telemetry.js', '/js/results.js',
  '/js/screens/home.js', '/js/screens/predict.js', '/js/screens/picks.js',
  '/js/screens/live.js', '/js/screens/standings.js', '/js/screens/calendar.js',
  '/js/screens/grid.js', '/js/screens/rules.js', '/js/screens/history.js',
  '/js/screens/more.js', '/js/screens/admin.js', '/js/screens/auth.js'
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
