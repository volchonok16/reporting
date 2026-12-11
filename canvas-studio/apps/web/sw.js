// Service worker: the editor starts without a network. The build puts its
// version and the list of its files in place of the two markers below. The
// page itself is asked from the network first (a new deploy shows at once)
// and taken from here when there is none; the other files are fixed per
// build, so they come from here. The API is never touched: files and their
// changes without a network are handled by the editor (offline.ts).

const VERSION = '__VERSION__';
const FILES = '__FILES__';
const CACHE = `cs-${VERSION}`;
const CACHE_MANIFEST = '/__cs-build-assets';
const assets = new Map(FILES.map(([path, digest, optional]) => [path, { digest, optional }]));
const buildUrl = (version, path) => path === '/' ? path : `/b/${version}${path}`;
/** The server has a newer build than this worker keeps: files go to the network. */
let newerBuild = false;

/**
 * A file from the network that does not hang (BUG-130): no answer begun in 8 s — once more
 * on a fresh connection, 15 s; a stuck connection kept the start on its skeleton for good.
 */
async function fetchAnswered(request) {
  for (const wait of [8000, 15000]) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), wait);
    try {
      return await fetch(request, { signal: ctl.signal });
    } catch {
      // the next try, or the kept copy
    } finally {
      clearTimeout(timer);
    }
  }
  throw new TypeError('no answer');
}

async function installBuild() {
  const cache = await caches.open(CACHE);
  const previous = [];
  for (const name of await caches.keys()) {
    const version = /^cs-([a-f0-9]{12})$/.exec(name)?.[1];
    if (!version || version === VERSION) continue;
    const oldCache = await caches.open(name);
    const manifest = await oldCache.match(CACHE_MANIFEST);
    if (manifest) {
      const entries = await manifest.json().catch(() => null);
      if (Array.isArray(entries)) previous.push({ version, cache: oldCache, assets: new Map(entries) });
    }
  }
  let next = 0;
  const workers = Array.from({ length: Math.min(FILES.length, 16) }, async () => {
    while (next < FILES.length) {
      const [path, digest, optional] = FILES[next++];
      const url = buildUrl(VERSION, path);
      let response;
      for (const old of previous) {
        if (!digest || old.assets.get(path) !== digest) continue;
        const hit = await old.cache.match(buildUrl(old.version, path));
        if (!hit) continue;
        // Reset the response URL so relative module imports resolve in this build.
        response = new Response(hit.body, { headers: hit.headers });
        break;
      }
      if (!response) {
        if (optional) continue;
        // The page may already have fetched this immutable URL before the worker installed.
        response = await fetchAnswered(new Request(url, { cache: digest ? 'default' : 'reload' }));
        if (!response.ok) throw new Error(url);
      }
      await cache.put(url, response);
    }
  });
  const results = await Promise.allSettled(workers);
  for (const result of results) if (result.status === 'rejected') throw result.reason;
  await cache.put(CACHE_MANIFEST, new Response(JSON.stringify(FILES)));
  await self.skipWaiting();
}

self.addEventListener('install', (event) => {
  event.waitUntil(installBuild());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('cs-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== location.origin || url.pathname.startsWith('/api/') || url.pathname === '/html-sandbox') return;
  if (request.mode === 'navigate') {
    // The page: from the network when there is one, else the kept copy (?file=… opens the same page).
    event.respondWith(
      fetch(request)
        .then(async (response) => {
          // A page of another build (a deploy since this worker came): its scripts come from the
          // network until the new worker takes over — else the page would still run the old code.
          // Known before the page is handed over: its scripts are asked for right after.
          if (response.ok && (response.headers.get('Content-Type') ?? '').startsWith('text/html')) {
            const html = await response.clone().text().catch(() => '');
            const build = /<meta name="cs-build" content="([^"]+)"/.exec(html)?.[1];
            if (build && build !== VERSION) {
              newerBuild = true;
              // The new worker is on its way: check for it now rather than at the next visit.
              self.registration.update().catch(() => undefined);
            }
          }
          return response;
        })
        .catch(() => caches.match('/', { cacheName: CACHE }).then((r) => r || Response.error())),
    );
    return;
  }
  if (newerBuild) {
    event.respondWith(
      fetchAnswered(request)
        .then(async (response) => response.ok ? response : (await caches.match(request, { cacheName: CACHE, ignoreSearch: true })) || response)
        .catch(() => caches.match(request, { cacheName: CACHE, ignoreSearch: true }).then((r) => r || Response.error())),
    );
    return;
  }
  // Some images and fonts are referenced by root-relative URLs in editor code.
  const buildPrefix = `/b/${VERSION}`;
  const versioned = url.pathname.startsWith(`${buildPrefix}/`);
  const path = versioned ? url.pathname.slice(buildPrefix.length) : url.pathname;
  const asset = assets.get(path);
  const cacheKey = asset?.digest ? buildUrl(VERSION, path) : request;
  event.respondWith((async () => {
    const hit = await caches.match(cacheKey, { cacheName: CACHE, ignoreSearch: true });
    if (hit) return hit;
    if (!asset?.optional || request.headers.has('Range')) return fetchAnswered(request);
    const response = await fetchAnswered(new Request(new URL(cacheKey, url)));
    if (response.ok) {
      const copy = response.clone();
      event.waitUntil(caches.open(CACHE).then((cache) => cache.put(cacheKey, copy)).catch(() => undefined));
    }
    return response;
  })());
});
