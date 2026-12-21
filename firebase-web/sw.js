/* Service Worker v4 - Enfermeira SMS PWA
 * - App shell offline-first com update controlado (toast, sem interromper simulado)
 * - Cache de MP3 com suporte completo a HTTP Range (206 Partial Content) para iOS/Android
 * - Nunca intercepta chamadas cross-origin da API
 */

const CACHE_SHELL = 'enf-pwa-shell-v18';
const CACHE_MEDIA = 'enf-pwa-media-v3';
const EXPECTED_CACHES = new Set([CACHE_SHELL, CACHE_MEDIA]);

const SHELL_ASSETS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/css/tokens.css',
  '/css/layout.css',
  '/css/components.css',
  '/js/api.js',
  '/js/store.js',
  '/js/pwa.js',
  '/js/audio.js',
  '/js/vendor/jspdf.umd.min.js',
  '/js/study.js',
  '/js/reports.js',
  '/js/admin.js',
  '/css/study.css',
  '/js/app.js',
  '/assets/icons/favicon-32.png',
  '/assets/icons/apple-touch-icon.png',
  '/assets/icons/icon-192.webp',
  '/assets/icons/icon-512.webp',
  '/assets/icons/icon-maskable-512.webp'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_SHELL).then((cache) => cache.addAll(SHELL_ASSETS))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => !EXPECTED_CACHES.has(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

async function handleRangeRequest(request, cachedResponse) {
  const rangeHeader = request.headers.get('range');
  if (!rangeHeader) return cachedResponse;

  const buf = await cachedResponse.arrayBuffer();
  const total = buf.byteLength;
  const match = /bytes=(\d+)-(\d*)/.exec(rangeHeader);
  if (!match) {
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${total}` } });
  }
  const start = Number(match[1]);
  const end = match[2] ? Math.min(Number(match[2]), total - 1) : total - 1;
  if (start >= total || start > end) {
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${total}` } });
  }

  const sliced = buf.slice(start, end + 1);
  return new Response(sliced, {
    status: 206,
    statusText: 'Partial Content',
    headers: {
      'Content-Type': cachedResponse.headers.get('Content-Type') || 'audio/mpeg',
      'Content-Range': `bytes ${start}-${end}/${total}`,
      'Content-Length': String(sliced.byteLength),
      'Accept-Ranges': 'bytes'
    }
  });
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Audio MP3: cache-first + full Range 206 support so offline seek works on iOS/Android
  if (url.pathname.endsWith('.mp3')) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_MEDIA);
      const cacheKey = new Request(url.href);
      let cached = await cache.match(cacheKey);
      if (!cached) {
        try {
          const fullRes = await fetch(cacheKey);
          if (fullRes && fullRes.status === 200) {
            await cache.put(cacheKey, fullRes.clone());
            cached = fullRes;
          } else {
            return fullRes;
          }
        } catch (err) {
          return new Response('Offline', { status: 503 });
        }
      }
      return handleRangeRequest(req, cached);
    })());
    return;
  }

  // PDFs and static images: cache-first
  if (/\.(?:pdf|png|svg|ico|webp)$/i.test(url.pathname)) {
    event.respondWith(
      caches.open(CACHE_MEDIA).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res && res.status === 200) cache.put(req, res.clone());
        return res;
      })
    );
    return;
  }

  // App Shell (HTML/CSS/JS/manifest): network-first with fast cache fallback
  if (req.mode === 'navigate' || /\.(?:html|css|js|json)$/i.test(url.pathname)) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            const key = req.mode === 'navigate' ? '/index.html' : req;
            caches.open(CACHE_SHELL).then((c) => c.put(key, copy));
          }
          return res;
        })
        .catch(() => caches.match(req.mode === 'navigate' ? '/index.html' : req)
          .then((hit) => hit || caches.match('/index.html')))
    );
  }
});
