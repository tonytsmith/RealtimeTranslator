// Retire the previous cache-first worker so installed copies load current
// translator pages and never replay cached login or health responses.
self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    await caches.delete("translator-cache-v1");
    await self.clients.claim();
    await self.registration.unregister();
  })());
});
