// The build prepends the release identifier and exact list of static files.
const base = self.registration.scope;
const prefix = "centra-sculpt:" + base + ":";
const cacheName = prefix + version;
const assets = new Set(files.map((file) => new URL(file, base).href));
const onDemand = new Set(optional.map((file) => new URL(file, base).href));
const entry = base + "index.html";
const editor = files.find((file) => /^assets\/editor-[\w-]+\.js$/.test(file));

async function editorScript(response) {
  if (!response?.ok || response.redirected ||
      !response.headers.get("content-type")?.includes("text/html")) return;
  const src = (await response.text()).match(/<script\b[^>]*\bsrc="([^"]*\/assets\/editor-[\w-]+\.js)"/)?.[1];
  if (src) return new URL(src, base).href;
}

function isScript(response) {
  return response?.ok && !response.redirected &&
    /^(application|text)\/(java|ecma)script\b/i.test(response.headers.get("content-type"));
}

async function previousCaches() {
  // Cache names are ordered by creation. An update may be installing in a
  // newer cache while this worker is serving a launch.
  const keys = (await caches.keys()).filter((key) => key.startsWith(prefix));
  return keys.slice(0, Math.max(0, keys.indexOf(cacheName)));
}

async function previousAsset(url) {
  const prior = (await previousCaches()).at(-1);
  return prior && caches.match(url, { cacheName: prior });
}

self.addEventListener("install", (event) => {
  // An incomplete rollout must never displace a working offline release.
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    try {
      await cache.addAll([...assets].map((url) => new Request(url, { cache: "reload" })));
      if (!editor || await editorScript(await cache.match(entry)) !== base + editor ||
          !isScript(await cache.match(base + editor)))
        throw new Error("The editor and offline release do not match.");
    } catch (error) {
      await caches.delete(cacheName);
      throw error;
    }
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    // Existing tabs may still start a lazy worker from the previous build.
    // Keep one release for those hashed requests, without reloading any tab.
    for (const key of (await previousCaches()).slice(0, -1)) await caches.delete(key);
    await self.clients.claim();
    for (const client of await self.clients.matchAll({ type: "window" }))
      client.postMessage({ type: "pliant-installed", editor: base + editor });
  })());
});

// Refresh only the small entry document on launch. Keep URL parameters used
// by file handlers and shortcuts out of cache storage and network checks.
async function launch() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const page = await fetch(entry, { cache: "reload", signal: controller.signal });
    const script = await editorScript(page.clone());
    if (script === base + editor) return page;
    // A CDN edge can lag behind the installed release, or serve the new
    // document before its bundle is available. Only fetch a changed bundle,
    // letting the browser reuse its full download from the normal HTTP cache.
    if (script?.startsWith(base + "assets/editor-") && !(await previousAsset(script))) {
      const bundle = await fetch(script, { signal: controller.signal });
      if (isScript(bundle) && (await bundle.arrayBuffer()).byteLength) return page;
    }
  } catch {
    // Offline, slow network, or a captive portal. Use the complete local build.
  } finally {
    clearTimeout(timer);
  }
  return (await caches.open(cacheName)).match(entry);
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || request.headers.has("range")) return;
  const url = new URL(request.url);
  url.search = url.hash = "";
  if (url.href === base || url.href === base + "index") url.href = entry;
  if (url.href === entry && request.mode === "navigate") {
    event.respondWith(launch());
    return;
  }
  if (url.href === base + "connect/" || url.href === base + "connect") url.href = base + "connect/index.html";
  if (url.href === base + "read-the-docs/") url.pathname += "index.html";
  if (url.href === base + "about" || url.href === base + "about/" || url.href === base + "about/index.html") {
    url.href = base + "about.html";
  }
  if (!assets.has(url.href) && !onDemand.has(url.href)) {
    if (url.href.startsWith(base + "assets/") && /-[\w-]{8}\.\w+$/.test(url.pathname)) {
      event.respondWith((async () => {
        return await previousAsset(url.href) || fetch(request);
      })());
    }
    return;
  }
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
