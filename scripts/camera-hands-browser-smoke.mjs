import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { preview } from "vite";

// The optional local fixture is MediaPipe's woman_hands.jpg. CI can exercise
// real model initialization, blank input and the privacy guard without it.
const fixture = process.argv[2] || "work/camera-ai-test-hands.jpg";
let photo;
try {
  photo = `data:image/jpeg;base64,${await readFile(fixture, "base64")}`;
} catch (error) {
  if (process.argv[2] || error.code !== "ENOENT") throw error;
}
const bundles = (await readdir("dist/assets")).filter((name) =>
  /^camera-hands-worker-.*\.js$/.test(name),
);
assert.equal(bundles.length, 1, "Expected one bundled hand tracker");
const host = "127.0.0.1";
const port = 5380;
const origin = `http://${host}:${port}/`;
const server = await preview({ preview: { host, port, strictPort: true } });
let browser;
try {
  browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
  const context = await browser.newContext({ serviceWorkers: "block" });
  const blocked = [];
  const assets = new Set();
  await context.route("**/*", (route) => {
    const request = route.request();
    if (!request.url().startsWith(origin) || request.method() !== "GET") {
      blocked.push(`${request.method()} ${request.url()}`);
      return route.abort();
    }
    assets.add(request.url().slice(origin.length));
    return route.continue();
  });
  const page = await context.newPage();
  await page.route(`${origin}about.html`, (route) =>
    route.fulfill({
      contentType: "text/html",
      body: '<!doctype html><link rel="icon" href="data:,">',
    }),
  );
  await page.goto(`${origin}about.html`);
  const started = page.waitForEvent("worker", { timeout: 10000 });
  await page.evaluate((name) => {
    window.tracking = new Worker(`/assets/${name}`, { type: "module" });
  }, bundles[0]);
  const worker = await started;
  await worker.evaluate(() => {
    const repeat = self.setInterval.bind(self);
    self.setInterval = (fn, delay, ...args) => {
      if (delay === 60000) self.flushMetrics = () => fn(...args);
      return repeat(fn, delay, ...args);
    };
  });
  const results = await page.evaluate(async (photo) => {
    const worker = window.tracking;
    const request = (message, transfer = []) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Error(`Timeout on ${message.type}`)), 30000);
        worker.onerror = (event) => reject(Error(event.message));
        worker.onmessage = ({ data }) => {
          clearTimeout(timer);
          if (data.type === "error") reject(Error(data.message));
          else resolve(data);
        };
        worker.postMessage(message, transfer);
      });
    const ready = await request({ type: "init", base: `${location.origin}/camera-ai` });
    if (ready.type !== "ready") throw Error("Hand tracking did not initialize");
    const canvas = document.createElement("canvas");
    canvas.width = 214;
    canvas.height = 320;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const frame = async () => {
      const time = performance.now();
      const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const reply = await request({ type: "frame", image, time }, [image.data.buffer]);
      if (reply.type !== "hands" || reply.time !== time || reply.hands.length > 2)
        throw Error("Invalid result from hand tracker");
      return reply.hands;
    };
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const blank = await frame();
    if (!photo) return { blank };
    const image = new Image();
    image.src = photo;
    await image.decode();
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const hands = await frame();
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    return { blank, hands, cleared: await frame() };
  }, photo);
  // Prompt MediaPipe to flush its metrics now. Wait for the original worker
  // fetch promise so attempted transmissions can't outlive the assertions.
  await worker.evaluate(async () => {
    const pending = [];
    const fetch = self.fetch.bind(self);
    self.fetch = (...args) => {
      const request = fetch(...args);
      pending.push(request);
      return request;
    };
    self.flushMetrics?.();
    await Promise.allSettled(pending);
  });
  assert.deepEqual(results.blank, []);
  if (photo) {
    assert.ok(results.hands.length, "No hands detected in the fixture");
    for (const { x, y, gap } of results.hands) {
      assert.ok(x >= 0 && x <= 1 && y >= 0 && y <= 1 && gap >= 0 && Number.isFinite(gap));
    }
    if (!process.argv[2]) {
      assert.ok(
        results.hands.some((h) => h.x > 0.5 && h.y < 0.56),
        "Missing upper hand",
      );
      assert.ok(
        results.hands.some((h) => h.x < 0.4 && h.y > 0.58),
        "Missing lower hand",
      );
    }
    assert.deepEqual(results.cleared, []);
  }
  for (const file of [
    "hand_landmarker.task",
    "vision_wasm_module_internal.wasm",
    "vision_wasm_module_internal.js",
  ])
    assert.ok(assets.has(`camera-ai/${file}`), `Missing local request for ${file}`);
  assert.deepEqual(blocked, [], "Hand tracker attempted external traffic or a non-GET request");
  console.log(
    "Local hand tracking passed",
    photo ? `${results.hands.length} hands` : "blank frame",
  );
} finally {
  await browser?.close();
  await server.close();
}
