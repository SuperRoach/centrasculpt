import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { preview } from "vite";
import { cameraFiles } from "./camera-ai-vite.mjs";

// After a production build, run with an optional path to a portrait JPEG.
const fixture = process.argv[2] || "work/camera-ai-test-portrait.jpg";
let portrait;
try {
  portrait = `data:image/jpeg;base64,${await readFile(fixture, "base64")}`;
} catch (error) {
  if (process.argv[2] || error.code !== "ENOENT") throw error;
}
const files = await readdir("dist/assets");
const host = "127.0.0.1";
const port = 5377;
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
  for (const kind of ["people", "depth"]) {
    const bundles = files.filter(
      (name) => name.startsWith(`camera-${kind}-worker-`) && name.endsWith(".js"),
    );
    assert.equal(bundles.length, 1, `Expected one built ${kind} worker in dist/assets`);
    assets.clear();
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
      window.cameraWorker = new Worker(`/assets/${name}`, { type: "module" });
    }, bundles[0]);
    const worker = await started;
    // Exercise MediaPipe's periodic metrics flush before the smoke test ends.
    // Keep the worker's actual fetch restrictions and model implementation intact.
    await worker.evaluate(() => {
      const repeat = self.setInterval.bind(self);
      self.setInterval = (fn, delay, ...args) => {
        if (delay === 60000) self.flushMetrics = () => fn(...args);
        return repeat(fn, delay, ...args);
      };
    });
    const results = await page.evaluate(
      async ({ portrait, kind }) => {
        const worker = window.cameraWorker;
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
        if (ready.type !== "ready") throw Error("Camera worker did not initialize");
        const canvas = document.createElement("canvas");
        const size = 256;
        canvas.width = canvas.height = size;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        const frame = async () => {
          const time = performance.now();
          const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const reply = await request({ type: "frame", image, time }, [image.data.buffer]);
          const { width, height, confidence } = reply;
          if (
            reply.type !== "mask" ||
            reply.time !== time ||
            width !== canvas.width ||
            height !== canvas.height ||
            !(confidence instanceof Uint8Array) ||
            confidence.length !== width * height
          )
            throw Error("Invalid camera mask or frame timestamp");
          return {
            foreground: confidence.filter((value) => value >= 128).length / confidence.length,
            mean: confidence.reduce((sum, value) => sum + value, 0) / (255 * confidence.length),
            centre: confidence[Math.floor(height / 2) * width + Math.floor(width / 2)],
            topCorners: (confidence[0] + confidence[width - 1]) / 2,
          };
        };
        ctx.fillRect(0, 0, size, size);
        const blank = await frame();
        if (!portrait) {
          if (kind === "depth") {
            // A flat input is rejected before inference. Exercise the graph in
            // CI even when there is no optional portrait on disk.
            ctx.fillStyle = "#fff";
            ctx.fillRect(size / 4, size / 4, size / 2, size / 2);
            await frame();
          }
          return { blank };
        }
        const image = new Image();
        image.src = portrait;
        await image.decode();
        const side = Math.min(image.width, image.height);
        ctx.drawImage(
          image,
          (image.width - side) / 2,
          (image.height - side) / 2,
          side,
          side,
          0,
          0,
          size,
          size,
        );
        const person = await frame();
        const phones = [];
        for (const [w, h] of [
          [148, 320],
          [320, 148],
        ]) {
          canvas.width = w;
          canvas.height = h;
          const scale = Math.max(w / image.width, h / image.height);
          ctx.drawImage(
            image,
            (w - scale * image.width) / 2,
            (h - scale * image.height) / 2,
            scale * image.width,
            scale * image.height,
          );
          phones.push(await frame());
        }
        return { blank, person, phones };
      },
      { portrait, kind },
    );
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
    console.log(`Camera ${kind} coverage and confidence`, results);
    assert.ok(
      results.blank.foreground < 0.02 && results.blank.mean < 0.1,
      "Blank frame detected foreground",
    );
    if (portrait) {
      assert.ok(results.person.foreground > 0.05, "Portrait lacked a confident foreground");
      assert.ok(
        results.person.mean > results.blank.mean + 0.05,
        "Portrait matched the blank frame",
      );
      for (const sample of results.phones)
        assert.ok(sample.foreground > 0.05, "Foreground missing after phone rotation");
      if (kind === "depth" && !process.argv[2]) {
        assert.ok(
          results.person.centre > results.person.topCorners + 30,
          "Portrait subject must be closer than the background",
        );
      }
    } else
      console.log(
        "Skipped optional portrait. Pass its path as the first argument to test both frames.",
      );
    const expected = kind === "people" ? /selfie_segmenter|vision_wasm/ : /depth-v2|ort-wasm/;
    assert.equal(
      [...assets].filter((path) => path.includes("ort-wasm-")).length,
      kind === "depth" ? 1 : 0,
    );
    for (const file of cameraFiles)
      assert.equal(
        assets.has(file),
        expected.test(file),
        `Unexpected camera asset set for ${file}`,
      );
    assert.deepEqual(blocked, [], "Camera worker attempted external traffic or a non-GET request");
    await page.close();
  }
} finally {
  await browser?.close();
  await server.close();
}
