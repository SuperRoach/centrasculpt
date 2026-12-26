import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";

const source = await readFile(new URL("../scripts/offline-worker.js", import.meta.url), "utf8");
const base = "https://example.test/sculpt/";
const prefix = `centra-sculpt:${base}:`;
const script = (id) => `assets/editor-${id}.js`;
const html = (id) => `<script type="module" crossorigin src="/sculpt/${script(id)}"></script>`;
const page = (id) => new Response(html(id), { headers: { "Content-Type": "text/html" } });
const bundle = (id) =>
  new Response(id, { headers: { "Content-Type": "text/javascript; charset=utf-8" } });

function worker() {
  const events = {};
  const messages = [];
  const stores = new Map([["unrelated", new Map()]]);
  const caches = {
    keys: async () => [...stores.keys()],
    delete: async (key) => stores.delete(key),
    match: async (url, { cacheName }) => stores.get(cacheName)?.get(url)?.clone(),
    open: async (cacheName) => {
      if (!stores.has(cacheName)) stores.set(cacheName, new Map());
      return {
        match: (url) => caches.match(url, { cacheName }),
        addAll: async (requests) => {
          for (const request of requests) {
            const response = await state.fetch(request.url, request);
            if (!response.ok) throw Error("Incomplete download");
            stores.get(cacheName).set(request.url, response);
          }
        },
      };
    },
  };
  const state = {
    caches,
    stores,
    messages,
    fetch: async (url) => (url.endsWith(".html") ? page("current1") : bundle("current1")),
    self: {
      registration: { scope: base },
      addEventListener: (type, listener) => {
        events[type] = listener;
      },
      skipWaiting: () => {
        state.skipped = true;
      },
      clients: {
        claim: () => {
          state.claimed = true;
        },
        matchAll: () => [{ postMessage: (message) => messages.push(message) }],
      },
    },
    version: "current1",
    files: ["index.html", script("current1")],
    optional: [],
    URL,
    Request,
    AbortController,
    setTimeout,
    clearTimeout,
    fire(type, request) {
      let result;
      const receive = (value) => {
        result = value;
      };
      events[type]({ request, waitUntil: receive, respondWith: receive });
      return result;
    },
    async load(path, mode = "navigate") {
      const response = await state.fire("fetch", {
        url: base + path,
        headers: new Headers(),
        method: "GET",
        mode,
      });
      return response?.text();
    },
  };
  runInNewContext(source, state);
  return state;
}

test("installs activate automatically, keep the last build's lazy chunks and notify open editors", async () => {
  const w = worker();
  w.stores.set(`${prefix}retired`, new Map());
  const lazy = "assets/mesh-worker-abcdefgh.js";
  w.stores.set(`${prefix}prior`, new Map([[base + lazy, bundle("old lazy worker")]]));
  await w.fire("install");
  assert.equal(w.skipped, true);
  await w.fire("activate");
  assert.equal(w.claimed, true);
  assert.deepEqual(await w.caches.keys(), ["unrelated", `${prefix}prior`, `${prefix}current1`]);
  assert.equal(w.messages[0].editor, base + script("current1"));
  w.fetch = async () => {
    throw Error("offline");
  };
  assert.equal(await w.load(lazy, "cors"), "old lazy worker");
  assert.equal(await w.load("project.form"), undefined);
});

test("partial or inconsistent installs never replace the previous offline release", async () => {
  for (const response of [page("older123"), new Response(null, { status: 503 })]) {
    const w = worker();
    w.stores.set(`${prefix}prior`, new Map());
    w.fetch = async () => response;
    await assert.rejects(w.fire("install"));
    assert.ok(!w.skipped);
    assert.deepEqual(await w.caches.keys(), ["unrelated", `${prefix}prior`]);
  }
});

test("online launches check only the entry unless the editor changed, including on a subpath", async () => {
  const w = worker();
  await w.fire("install");
  const requests = [];
  let latest = "current1";
  w.fetch = async (url, options) => {
    requests.push([url, options.cache]);
    return url.endsWith("index.html") ? page(latest) : bundle(latest);
  };
  assert.equal(await w.load("?open=form"), html("current1"));
  assert.deepEqual(requests, [[`${base}index.html`, "reload"]]);
  latest = "future12";
  assert.equal(await w.load("index?v=test"), html(latest));
  assert.deepEqual(requests.at(-1), [base + script(latest), undefined]);
  w.fetch = async () => {
    throw Error("offline");
  };
  for (const path of ["", "index?v=test", "index.html?action=new"])
    assert.equal(await w.load(path), html("current1"));
});

test("stale CDN, captive portal, missing script and slow connection all keep a usable editor", async () => {
  const w = worker();
  const old = script("previous");
  w.stores.set(`${prefix}previous`, new Map([[base + old, bundle("previous")]]));
  await w.fire("install");
  w.fetch = async (url) => (url.endsWith("index.html") ? page("previous") : bundle("previous"));
  assert.equal(await w.load(""), html("current1"));
  w.fetch = async () => new Response("login", { headers: { "Content-Type": "text/html" } });
  assert.equal(await w.load(""), html("current1"));
  for (const failed of [new Response(null, { status: 404 }), page("future12"), bundle("")]) {
    w.fetch = async (url) => (url.endsWith("index.html") ? page("future12") : failed);
    assert.equal(await w.load(""), html("current1"));
  }
  w.setTimeout = (abort) => setTimeout(abort, 1);
  w.fetch = (_url, { signal }) =>
    new Promise((_resolve, reject) => signal.addEventListener("abort", reject));
  assert.equal(await w.load(""), html("current1"));
});
