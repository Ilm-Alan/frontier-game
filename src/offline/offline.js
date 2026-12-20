// Only public game files. Session and API responses never enter a cache.
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === '/' || url.pathname === '/assets/manifest.json') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response.ok) return response;
        return await caches.match(url.pathname, { cacheName: 'frontier-shell' }) ?? response;
      } catch (error) {
        const saved = await caches.match(url.pathname, { cacheName: 'frontier-shell' });
        if (saved) return saved;
        throw error;
      }
    })());
  } else if (url.pathname.startsWith('/assets/') || /^\/main\.[a-f0-9]{8}\.(js|css)$/.test(url.pathname)) {
    const cacheName = url.pathname.startsWith('/assets/') ? 'frontier-assets' : 'frontier-shell';
    event.respondWith(caches.match(request, { cacheName }).then(saved => saved ?? fetch(request)));
  }
});
