// FILE: sw.js
// Offline cache so the app works without network once loaded.
// NOTE: We cache core app assets safely even if optional assets (like icons) are missing.

const CACHE = "accountability-cache-v3";

// Keep this list to files that always exist.
const ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./storage.js",
  "./manifest.webmanifest"
];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);

    // Cache each asset individually so one missing file doesn't break install.
    for (const url of ASSETS) {
      try { await cache.add(url); } catch { /* ignore */ }
    }

    self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  event.respondWith(
    caches.match(event.request).then(cached => cached || fetch(event.request))
  );
});
