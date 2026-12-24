// Приложение открывается без сети; просмотренные плитки карты тоже остаются.
const APP = 'map2-app-11', TILES = 'map2-tiles', MAX_TILES = 3000;
const FILES = ['./', 'index.html', 'style.css', 'core.js', 'app.js', 'vendor/leaflet.js', 'vendor/leaflet.css', 'vendor/geomagnetism.js', 'vendor/offline-map.js', 'manifest.webmanifest', 'icons/192.png', 'icons/512.png', 'icons/maskable.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(APP).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('map2-app-') && k !== APP).map(k => caches.delete(k)))).then(() => self.clients.claim())));
let puts = 0;
async function trim(c) { const k = await c.keys(); await Promise.all(k.slice(0, Math.max(0, k.length - MAX_TILES)).map(x => c.delete(x))); }
async function tile(req) {
  const c = await caches.open(TILES), hit = await c.match(req.url);
  const age = hit ? Date.now() - Number(hit.headers.get('x-saved')) : Infinity;
  if (hit && age < 30 * 864e5) return hit;
  try {
    const r = await fetch(req);
    if (r.ok) {
      const copy = new Response(await r.clone().blob(), { headers: { 'content-type': r.headers.get('content-type') || 'image/png', 'x-saved': String(Date.now()) } });
      await c.put(req.url, copy).catch(() => {});
      if (++puts % 100 === 0) trim(c);
    }
    return r;
  } catch (err) { if (hit) return hit; throw err; }
}
async function app(req) { // сначала сеть, чтобы обновления приходили сразу
  const c = await caches.open(APP);
  try {
    const r = await fetch(req.url, { cache: 'no-cache', signal: AbortSignal.timeout(4000) }) /* мимо кэша браузера: GitHub держит файлы 10 минут */;
    if (r.ok) c.put(req, r.clone());
    return r;
  } catch (err) { return await c.match(req, { ignoreSearch: true }) || (req.mode === 'navigate' && await c.match('./')) || Response.error(); }
}
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (/\/(dem|map)\/ua/.test(u.pathname)) return; // карту и высоты хранит само приложение
  if (u.origin === location.origin) e.respondWith(app(e.request));
  else if (['tile.openstreetmap.org', 'server.arcgisonline.com'].includes(u.hostname) && e.request.mode === 'cors') e.respondWith(tile(e.request));
});
