// =====================================================================
//  Service worker: makes the app work offline and receives files that
//  are shared to it from other Android apps ("Teilen" -> "STL Viewer").
// =====================================================================

// Bump this whenever app files change, so phones fetch the new version.
const VERSION = 'stlviewer-v3';
const APP_FILES = ['./', './index.html', './app.js', './manifest.webmanifest',
                   './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png',
                   // OpenCascade for STEP/IGES (7.6 MB, cached once so it also works offline)
                   './vendor/occt/occt-import-js.js', './vendor/occt/occt-import-js-worker.js', './vendor/occt/occt-import-js.wasm'];

// Install: put all app files into the cache
self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(APP_FILES)).then(() => self.skipWaiting()));
});

// Activate: delete caches of older versions (but keep the share inbox)
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== VERSION && k !== 'stlviewer-shared').map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);

  // --- Share target: Android posts the shared file here ---
  if (e.request.method === 'POST' && url.pathname.endsWith('/share-target')) {
    e.respondWith((async () => {
      const form = await e.request.formData();
      const file = form.get('file');
      if (file) {
        const inbox = await caches.open('stlviewer-shared');
        await inbox.put('shared-file', new Response(file, {
          headers: { 'X-File-Name': encodeURIComponent(file.name || 'geteilt.stl') },
        }));
      }
      // 303 = "see other": the browser follows with a normal GET
      return Response.redirect(new URL('./?shared=1', self.registration.scope).href, 303);
    })());
    return;
  }

  // --- Everything else: cache first, network as fallback ---
  if (e.request.method !== 'GET') return;
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then(hit => hit || fetch(e.request))
  );
});
