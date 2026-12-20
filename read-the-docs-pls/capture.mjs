// Capture the production editor through its normal UI. Never reuse a browser profile.
import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { preview } from "vite";
import { lessons } from "./capture-tutorials.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const assets = new URL("screenshots/", import.meta.url);
const manifest = new URL("manifest.json", assets);
const viewport = { width: 1366, height: 850 };
const scale = 2;
const sliceOnly = process.argv[2] === "--check-slices";
const tasks = sliceOnly ? ["holder", "label"] : process.argv.slice(2);
if (sliceOnly) {
  assert.equal(process.platform, "darwin", "The slicer check uses Bambu Studio on macOS");
  assert.equal(process.argv.length, 3, "Run --check-slices on its own");
}
if (!tasks.length) tasks.push(...Object.keys(lessons));
for (const task of tasks) assert(Object.hasOwn(lessons, task), "Unknown lesson " + task);
const override = process.env.CENTRA_CAPTURE_URL;
if (override) assert.match(override, /^http:\/\/127\.0\.0\.1:\d+\/$/);
const server = override ? null : await preview({
  root, configFile: false, logLevel: "error",
  preview: { host: "127.0.0.1", port: 0, open: false },
});
const url = override || "http://127.0.0.1:" + server.httpServer.address().port + "/";
let browser;
try {
  browser = await chromium.launch({
    // Use the full browser for hardware-accelerated WebGL on macOS.
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ||
      (process.platform === "darwin" ? chromium.executablePath() : undefined),
    args: process.platform === "darwin" ? ["--enable-gpu"] : [],
  });
  for (const task of tasks) {
    const context = await browser.newContext({ viewport, deviceScaleFactor: scale, reducedMotion: "reduce" });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.setDefaultTimeout(90000);
    const records = [];
    try {
      await page.goto(url, { waitUntil: "domcontentloaded" });
      await page.locator("#sculpt-layout").waitFor();
      await page.locator("#header-save:enabled").waitFor();
      await page.evaluate(() => document.fonts.ready);
      const build = await page.locator('script[type="module"][src]').first().getAttribute("src");
      if (sliceOnly) {
        const { checkSlice } = await import("./check-slices.mjs");
        const skip = async () => {};
        const stl = await lessons[task](page, { controls: skip, model: skip });
        assert.deepEqual(errors, []);
        await checkSlice(task, stl);
        continue;
      }
      const review = root + "work/guide-review/";
      await mkdir(review, { recursive: true });
      async function capture(name, caption, kind, clip) {
        await page.mouse.move(4, 4);
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const png = await page.screenshot({ clip, animations: "disabled", scale: "device" });
        const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
        assert.equal(width, clip.width * scale, name);
        assert.equal(height, clip.height * scale, name);
        await writeFile(review + name + ".png", png);
        console.log(task, name, width, height);
        records.push({ png, record: {
          name, caption, kind, width, height, task, viewport, clip, scale,
          build, url, captured: new Date().toISOString(),
        } });
        await writeFile(review + task + "-shots.json", JSON.stringify(records.map(r => r.record), null, 2));
      }
      async function controls(name, caption, ...targets) {
        await page.locator("input:focus, select:focus").evaluateAll(nodes => nodes.forEach(el => el.blur()));
        const elements = targets.map(t => typeof t === "string" ? page.locator(t) : t);
        for (const el of elements) await el.scrollIntoViewIfNeeded();
        const rects = await Promise.all(elements.map(async el => {
          await el.waitFor();
          assert.equal(await el.evaluate(node => {
            const r = node.getBoundingClientRect();
            // The round canvas buttons and their joined labels have transparent corners.
            if (node.matches(".wheel-toggle, .wheel-menu, #viewport-brush-settings, #active-tool"))
              return node.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
            return [6, r.width - 6].every(dx => [6, r.height - 6].every(dy =>
              node.contains(document.elementFromPoint(r.left + dx, r.top + dy))));
          }), true, name + " is obscured");
          const rect = await el.boundingBox();
          // Extra info fills the entire dialog row. Keep just its label and the downloads above.
          if (await el.evaluate(node => node.matches(".export-part > details > summary"))) {
            rect.width = await el.evaluate(node => {
              const range = document.createRange();
              range.selectNodeContents(node);
              return range.getBoundingClientRect().right - node.getBoundingClientRect().left;
            });
          }
          return rect;
        }));
        const x = Math.max(0, Math.floor(Math.min(...rects.map(r => r.x))) - 10);
        const y = Math.max(0, Math.floor(Math.min(...rects.map(r => r.y))) - 10);
        const right = Math.ceil(Math.max(...rects.map(r => r.x + r.width))) + 10;
        const bottom = Math.ceil(Math.max(...rects.map(r => r.y + r.height))) + 10;
        await capture(name, caption, "controls", {
          x, y, width: Math.min(viewport.width, right) - x, height: Math.min(viewport.height, bottom) - y,
        });
      }
      async function model(name, caption, width, height, dx = 0, dy = 0) {
        const box = await page.locator("#viewport canvas").first().boundingBox();
        assert(width <= box.width && height <= box.height);
        await capture(name, caption, "model", {
          x: Math.round(box.x + (box.width - width) / 2 + dx),
          y: Math.round(box.y + (box.height - height) / 2 + dy), width, height,
        });
      }
      const overview = () => capture("workspace", "The starter sphere with Sculpt, Build and Settings on the left.", "overview", { x: 0, y: 0, ...viewport });
      await lessons[task](page, { overview, controls, model });
      assert.deepEqual(errors, []);
      // Keep the previous screenshots intact if a lesson fails halfway through.
      const previous = JSON.parse(await readFile(manifest, "utf8"));
      const names = new Set(records.map(r => r.record.name));
      assert.equal(names.size, records.length);
      const updated = previous.filter(r => !names.has(r.name) && r.task !== task);
      for (const { png, record } of records) {
        await writeFile(new URL(record.name + ".png", assets), png);
        updated.push(record);
      }
      updated.sort((a, b) => a.name.localeCompare(b.name));
      await writeFile(manifest, JSON.stringify(updated, null, 2) + "\n");
      console.log("PASS", task);
    } catch (error) {
      const dir = root + "work/guide-review/";
      await mkdir(dir, { recursive: true });
      await page.screenshot({ path: dir + task + "-error.png", scale: "css" });
      console.log(await page.locator("#project-message, #status, .primitive-status, .enclosure-status").allTextContents(), errors);
      throw error;
    } finally {
      await context.close();
    }
  }
} finally {
  await browser?.close();
  await server?.close();
}
