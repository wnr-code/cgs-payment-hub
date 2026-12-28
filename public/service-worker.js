const CACHE_NAME = 'cgs-payment-hub-static-v4';
const SHELL_URLS = [
  '/',
  '/cgs_payment_hub.html',
  '/asset-manifest.json',
  '/manifest.webmanifest',
  '/icon.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/zevo-mark.svg',
  '/zevo-mark.png',
  '/zevo-wordmark.svg',
  '/zevo-wordmark.png',
  '/zevo-wordmark-dark.png',
  '/zevo-social-card.png',
];

function addBuildAsset(files, path) {
  if (typeof path !== 'string' || !/^assets\/[A-Za-z0-9._-]+$/.test(path) || path.includes('..')) return;
  files.add(`/${path}`);
}

async function addDashboardAssets(cache) {
  const response = await fetch('/asset-manifest.json', { cache: 'no-store' });
  if (!response.ok) throw new Error('Dashboard asset manifest is unavailable.');
  const manifest = await response.json();
  const visited = new Set();
  const files = new Set();

  function collect(entryName) {
    if (visited.has(entryName)) return;
    visited.add(entryName);
    const entry = manifest[entryName];
    if (!entry || typeof entry !== 'object') return;
    addBuildAsset(files, entry.file);
    for (const path of entry.css ?? []) addBuildAsset(files, path);
    for (const path of entry.assets ?? []) addBuildAsset(files, path);
    for (const imported of entry.imports ?? []) {
      if (typeof imported === 'string') collect(imported);
    }
  }

  if (!manifest['cgs_payment_hub.html']) {
    throw new Error('Dashboard entry is missing from the asset manifest.');
  }
  collect('cgs_payment_hub.html');
  await cache.addAll([...files]);
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(SHELL_URLS);
    await addDashboardAssets(cache);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((key) => key.startsWith('cgs-payment-hub-static-') && key !== CACHE_NAME)
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Payment data and tokenized checkout must always be live; never serve or
  // store stale API, admin, health, or checkout responses from this cache.
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/checkout/') ||
      url.pathname === '/healthz' || url.pathname === '/.well-known/assetlinks.json') return;

  if (url.pathname === '/' || url.pathname === '/cgs_payment_hub.html') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response.ok && response.headers.get('content-type')?.includes('text/html')) {
          const cache = await caches.open(CACHE_NAME);
          await cache.put(request, response.clone());
          await cache.put('/cgs_payment_hub.html', response.clone());
        }
        return response;
      } catch {
        return (await caches.match(request)) || (await caches.match('/cgs_payment_hub.html')) || Response.error();
      }
    })());
    return;
  }

  if (url.pathname.startsWith('/assets/') ||
      ['/asset-manifest.json', '/manifest.webmanifest', '/icon.svg', '/icon-192.png', '/icon-512.png', '/zevo-mark.svg', '/zevo-mark.png', '/zevo-primary.svg', '/zevo-wordmark.svg', '/zevo-wordmark-wide.svg', '/zevo-wordmark.png', '/zevo-wordmark-dark.png', '/zevo-social-card.png'].includes(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(request);
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok) await cache.put(request, response.clone());
      return response;
    })());
  }
});
