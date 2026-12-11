// Cache app shell + pustaka supaya boleh guna tanpa internet. Model disimpan berasingan (Cache API dalam worker).
const V = 'pemisah-app-v52';
const SHELL = ['./', 'index.html', 'app.js', 'audio-utils.js', 'tone.js', 'tone-dsp.js', 'mg50.js', 'patchview.js', 'worker.js', 'manifest.webmanifest', 'fonts/outfit-latin-600-normal.woff2', 'fonts/outfit-latin-700-normal.woff2', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png',
  'lib/lame.min.js', 'lib/ort.webgpu.min.mjs', 'lib/demucs/processor.js', 'lib/demucs/fft.js', 'lib/demucs/constants.js'];
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(SHELL))); });
self.addEventListener('message', e => { if (e.data === 'skip') self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('pemisah-app-') && k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  const heavy = u.pathname.includes('/lib/') || u.pathname.includes('/icons/');
  e.respondWith(caches.open(V).then(async c => {
    if (heavy) { // pustaka besar: cache dulu
      const hit = await c.match(e.request);
      if (hit) return hit;
      const r = await fetch(e.request); if (r.ok) c.put(e.request, r.clone()); return r;
    }
    // kod app: rangkaian dulu supaya sentiasa versi terbaru; cache sebagai sandaran luar talian
    try { const r = await fetch(e.request, { cache: 'no-cache' }); if (r.ok) c.put(e.request, r.clone()); return r; }
    catch (err) { const hit = await c.match(e.request); if (hit) return hit; throw err; }
  }));
});
