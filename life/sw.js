// Life app service worker. Three jobs:
//  1. Make the app installable and open fast: the app's own files (FILES) are
//     precached per VERSION and served cache-first, so opening the app costs no
//     network round trips for code. A release reaches phones by bumping VERSION:
//     the browser sees the changed sw.js, the new worker precaches every file
//     fresh, takes over, and pwa.js reloads the page once (all files from one
//     version, never a mix). A script's fetch with `cache: 'reload'` (Settings →
//     "Get the latest version") goes to the network and refreshes the cache.
//  2. Read-only offline data: Supabase reads (GET /rest/v1 and the get_day_bundle
//     RPC) are network-first too, and the last answer is kept so screens still show
//     your data with no signal. Writes are never cached or queued: offline they
//     fail and the app says so. Auth and Edge Function calls are never touched.
//     Cached data is wiped on sign-out (main.js posts 'clear-data').
//  3. Show push notifications from the life-push Edge Function.
// Bump VERSION to clear old caches after adding or removing shell files.
const VERSION = 'v51';
const SHELL = `life-shell-${VERSION}`;
const DATA = 'life-data';
const FILES = [
  './', 'index.html', 'manifest.webmanifest', 'css/style.css',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
  'js/main.js', 'js/start.js', 'js/auth.js', 'js/config.js', 'js/supabaseClient.js', 'js/store.js', 'js/ui.js', 'js/lib.js', 'js/theme.js', 'js/pwa.js', 'js/away.js', 'js/playbookContent.js',
  'js/fit/analysis.js', 'js/fit/day.js', 'js/fit/daySwap.js', 'js/fit/db.js', 'js/fit/feed.js', 'js/fit/garmin.js', 'js/fit/nutrition.js', 'js/fit/posters.js', 'js/fit/sessionChoices.js',
  'js/fit/state.js', 'js/fit/supabaseClient.js', 'js/fit/utils.js', 'js/fit/week.js', 'js/fit/weekLists.js',
  'js/views/career.js', 'js/views/events.js', 'js/views/goals.js', 'js/views/health.js', 'js/views/journal.js', 'js/views/lists.js', 'js/views/playbook.js', 'js/views/quit.js', 'js/streaks.js', 'js/views/niggles.js', 'js/verdict.js', 'js/lock.js', 'js/trip.js', 'js/tripmatch.js', 'js/niggle.js', 'js/training.js', 'js/backup.js', 'js/readiness.js', 'js/insights.js', 'js/wrappedStats.js', 'js/loadspike.js', 'js/insightsStats.js', 'js/progressPics.js', 'js/checkinText.js', 'js/goalactions.js', 'js/quitReasons.js', 'js/races.js', 'js/books.js', 'js/runmatch.js', 'js/sessions.js', 'js/pay.js', 'js/taskday.js', 'js/views/pastday.js', 'js/history.js', 'js/views/history.js', 'js/nutplan.js', 'js/views/diet.js', 'js/views/mealprep.js', 'js/ufc.js', 'js/goalmath.js', 'js/views/booksTab.js', 'js/money.js', 'js/views/money.js', 'js/views/wrapped.js',
  'js/views/review.js', 'js/views/settings.js', 'js/views/shared.js', 'js/views/tasks.js', 'js/views/today.js', 'js/views/week.js'
];
// Pinned (an exact version never changes, so it is safe to serve cache-first). Keep in step with index.html.
const CDN = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.2';
const FONTS = 'life-fonts';

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(SHELL);
    await Promise.all(FILES.map((f) => c.add(new Request(f, { cache: 'no-cache' })).catch(() => {})));
    await c.add(CDN).catch(() => {});
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('life-shell-') && k !== SHELL).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (e) => {
  if (e.data === 'clear-data') e.waitUntil(caches.delete(DATA));
});

async function networkFirst(req, cacheName, key = req){
  const cache = await caches.open(cacheName);
  try {
    // Supabase reads only (the app's own files are cache-first, see cacheFirst).
    const res = await fetch(req);
    if (res.ok) await cache.put(key, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(key, { ignoreVary: true });
    if (hit) {
      // Tell the page this came from the offline copy.
      const h = new Headers(hit.headers); h.set('x-life-offline', '1');
      return new Response(await hit.blob(), { status: hit.status, statusText: hit.statusText, headers: h });
    }
    throw err;
  }
}

// Cache first: the precached copy for this VERSION, else the network (and keep it). A script's own
// fetch(url, { cache: 'reload' }) (destination '', i.e. refreshApp in pwa.js) skips the cache; a browser
// reload or pull-to-refresh (which marks every request 'reload') still opens from the cache.
const forced = (req) => req.cache === 'reload' && req.destination === '';
async function cacheFirst(req, cacheName, key = req){
  const cache = await caches.open(cacheName);
  if (!forced(req)) {
    const hit = await cache.match(key, { ignoreSearch: false });
    if (hit) return hit;
  }
  const res = await fetch(forced(req) || req.mode === 'no-cors' ? req : new Request(req, { cache: 'no-cache' }));
  if (res.ok || res.type === 'opaque') await cache.put(key, res.clone()); // opaque: the Google Fonts stylesheet (no-cors)
  return res;
}

self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url);
  if (url.origin === self.location.origin) {
    if (req.method !== 'GET' || !url.pathname.startsWith(new URL(self.registration.scope).pathname) || url.pathname.endsWith('/sw.js')) return;
    if (req.mode === 'navigate') {
      // The page itself: the cached index.html (same version as the cached modules), so the app opens with no signal
      // and no wait. A newer release arrives as a new worker (see the top of this file).
      e.respondWith((async () => {
        const c = await caches.open(SHELL);
        const page = await c.match('index.html') || await c.match('./');
        if (page) return page;
        return fetch(req);
      })());
      return;
    }
    e.respondWith(cacheFirst(req, SHELL, url.pathname === new URL(self.registration.scope).pathname ? './' : req).catch(async (err) => {
      const hit = await caches.match(req, { ignoreVary: true }); if (hit) return hit; throw err;
    }));
    return;
  }
  if (req.url.startsWith(CDN)) { e.respondWith(cacheFirst(req, SHELL)); return; }
  // Web fonts: the stylesheet and font files never change for a given URL, so keep them and don't wait on Google each open.
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') { e.respondWith(cacheFirst(req, FONTS).catch(() => fetch(req))); return; }
  if (url.hostname.endsWith('.supabase.co') && url.pathname.startsWith('/rest/v1/')) {
    // The Giving up and Money tables are deliberately never kept in the offline cache: nothing about them is stored on the device.
    if (/\/rest\/v1\/(quit(s|_slips|_cravings|_reasons)|money_(pots|deposits|payments))$/.test(url.pathname)) return;
    if (req.method === 'GET') { e.respondWith(networkFirst(req, DATA, req.url)); return; }
    if (req.method === 'POST' && url.pathname.endsWith('/rpc/get_day_bundle')) {
      e.respondWith((async () => {
        const body = await req.clone().text();
        return networkFirst(req, DATA, `${req.url}?__body=${encodeURIComponent(body)}`);
      })());
    }
  }
});

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Life', {
    body: d.body || '', tag: d.tag || 'life', icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', data: { url: d.url || '#/today' }
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const target = new URL((e.notification.data && e.notification.data.url) || '#/today', self.registration.scope).href;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const win = wins.find((w) => w.url.startsWith(self.registration.scope));
    if (win) { await win.focus(); return win.navigate ? win.navigate(target) : null; }
    return self.clients.openWindow(target);
  })());
});
