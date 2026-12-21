// Generated into public/sw.js by scripts/make-sw.mjs after `next build`.
const CACHE = __VERSION__;
const PRECACHE = __PRECACHE__;

self.addEventListener("install", (event) => {
  // No skipWaiting here: a new version only takes over when the person
  // presses Reload (see the SKIP_WAITING message below).
  event.waitUntil(
    caches
      .open(CACHE)
      // "reload" skips the browser's HTTP cache so we store fresh copies.
      .then((cache) =>
        cache.addAll(PRECACHE.map((url) => new Request(url, { cache: "reload" }))),
      ),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names
            .filter((n) => n.startsWith("app-") && n !== CACHE)
            .map((n) => caches.delete(n)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    // Every page is the same single-page app, so any URL (query or #sync=
    // hash included) opens the cached "/".
    event.respondWith(
      caches
        .match("/", { ignoreSearch: true })
        .then((hit) => hit || fetch(request)),
    );
    return;
  }

  event.respondWith(caches.match(request).then((hit) => hit || fetch(request)));
});
