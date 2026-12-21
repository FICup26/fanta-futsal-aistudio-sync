// Service worker minimale per installabilita PWA FICUP Fanta Futsal.
// Non memorizza in cache pagine HTML, script, API, dati Firestore, Auth o informazioni private.
const STATIC_ICON_CACHE = 'ficup-icons-v3';
const MANIFEST_PATH = '/manifest.webmanifest';
const IMMUTABLE_ICONS = [
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/pwa-maskable-512x512.png',
  '/apple-touch-icon.png',
  '/ficup-logo.jpg',
  '/public/assets/aistudio/1797760533503_4d40e506.jpg',
  '/public/assets/aistudio/1797690580483_bf52ca7a.jpg'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(STATIC_ICON_CACHE)
      .then(cache => Promise.allSettled(IMMUTABLE_ICONS.map(url => cache.add(url))))
      .catch(() => {})
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(key => key !== STATIC_ICON_CACHE).map(key => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

async function networkFirstWithCache(request) {
  const cache = await caches.open(STATIC_ICON_CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) {
      cache.put(request, response.clone()).catch(() => {});
    }
    return response;
  } catch {
    const cached = await cache.match(request);
    if (cached) return cached;
    return new Response('', {status: 503, statusText: 'Offline'});
  }
}

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Network-first solo per manifest e icone statiche dell'app:
  // aggiorna subito le nuove icone senza trattenere gli utenti su versioni vecchie.
  // Tutte le pagine HTML, JS, CSS, Auth, Firestore e API passano sempre dalla rete.
  if (url.pathname === MANIFEST_PATH || IMMUTABLE_ICONS.includes(url.pathname)) {
    event.respondWith(networkFirstWithCache(request));
  }
});
