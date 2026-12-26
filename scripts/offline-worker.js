// The build prepends the release identifier and exact list of static files.
const base = self.registration.scope;
const prefix = "centra-sculpt:" + base + ":";
const cacheName = prefix + version;
const assets = new Set(files.map((file) => new URL(file, base).href));
const onDemand = new Set(optional.map((file) => new URL(file, base).href));

self.addEventListener("install", (event) => {
  // One atomic batch. A failed update leaves the previous app usable.
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await cache.addAll([...assets].map((url) => new Request(url, { cache: "reload" })));
  })());
});

// Let the old worker finish serving open projects before changing versions.
// Never force a page reload or delete caches owned by another app or scope.
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(prefix) && key !== cacheName) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || request.headers.has("range")) return;
  const url = new URL(request.url);
  url.search = url.hash = "";
  if (url.href === base || url.href === base + "read-the-docs/") url.pathname += "index.html";
  if (url.href === base + "about" || url.href === base + "about/" || url.href === base + "about/index.html") {
    url.href = base + "about.html";
  }
  if (!assets.has(url.href) && !onDemand.has(url.href)) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    const hit = await cache.match(url.href);
    if (hit) return hit;
    const response = await fetch(request);
    if (onDemand.has(url.href) && response.ok && !response.redirected && response.type === "basic" &&
      !response.headers.get("content-type")?.includes("text/html")) {
      // Storage pressure should never prevent a live camera session.
      await cache.put(url.href, response.clone()).catch(() => {});
    }
    return response;
  })());
});
