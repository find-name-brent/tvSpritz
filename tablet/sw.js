/* Keeps the whole reader on the tablet. build-tablet.js fills in the two constants.
 * An update downloads in the background and is used the next time the app is opened. */
const VERSION = '__VERSION__';
const FILES = '__FILES__';
const PREFIX = 'tvspritz-'; // other sites on the same address may have caches too

self.addEventListener('install', (e) => e.waitUntil(
  caches.open(PREFIX + VERSION).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))));
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith(PREFIX) && k !== PREFIX + VERSION) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return;
  e.respondWith((async () => {
    const c = await caches.open(PREFIX + VERSION);
    return (await c.match(e.request.mode === 'navigate' ? './' : e.request, { ignoreSearch: true })) || fetch(e.request);
  })());
});
