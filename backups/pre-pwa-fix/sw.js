// Service worker minimale per installabilita PWA FICUP Fanta Futsal.
// Non memorizza in cache pagine HTML, script, API, dati Firestore, Auth o informazioni private.
const STATIC_ICON_CACHE = 'ficup-icons-v2';
const IMMUTABLE_ICONS = [
  '/assets/pwa-192x192.png',
  '/assets/pwa-512x512.png',
  '/assets/pwa-maskable-512x512.png',
  '/assets/apple-touch-icon.png',
  '/ficup-logo.jpg',
  '/assets/aistudio/1797760533503_4d40e506.jpg',
  '/assets/aistudio/1797690580483_bf52ca7a.jpg'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(STATIC_ICON_CACHE)
      .then(cache => cache.addAll(IMMUTABLE_ICONS))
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

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Cache solo per le icone statiche immutabili dell'app.
  // Tutte le pagine, JS, CSS e richieste di dati passano sempre dalla rete.
  if (IMMUTABLE_ICONS.includes(url.pathname)) {
    event.respondWith(
      caches.open(STATIC_ICON_CACHE).then(async cache => {
        const cached = await cache.match(request);
        if (cached) return cached;
        try {
          const response = await fetch(request);
          if (response.ok) cache.put(request, response.clone());
          return response;
        } catch {
          return new Response('', {status: 503, statusText: 'Offline'});
        }
      })
    );
  }
});
