// Preserve the previous dist in work/ first. Pass its path here after the current build.
// Compare identical real pointer drags, in alternating order, with all inspection controls closed.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { preview } from "vite";

const baseline = process.argv[2];
assert(
  baseline && existsSync(join(baseline, "index.html")),
  "Pass a saved production build as the baseline.",
);
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  args: ["--enable-unsafe-swiftshader"],
});
async function sample(outDir) {
  const server = await preview({
    configFile: false,
    build: { outDir },
    preview: { host: "127.0.0.1", port: 5276, strictPort: true },
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1024 } });
  const requests = [];
  page.on("request", (r) => {
    if (/\/assets\/(visual-inspection|inspection-(ui|overlay|samples))-/.test(r.url()))
      requests.push(r.url());
  });
  try {
    await page.goto("http://127.0.0.1:5276/");
    await page.locator("#add.active").waitFor();
    await page.locator("#subtract").click();
    const canvas = page.locator("#viewport > canvas").first();
    await canvas.evaluate((el) => {
      window.intervals = [];
      window.latencies = [];
      let held = false;
      el.addEventListener(
        "pointerdown",
        (e) => {
          held = true;
          const start = e.timeStamp;
          let last;
          const frame = (now) => {
            if (!held) return;
            if (last === undefined) window.latencies.push(performance.now() - start);
            else window.intervals.push(now - last);
            last = now;
            requestAnimationFrame(frame);
          };
          requestAnimationFrame(frame);
        },
        true,
      );
      window.addEventListener(
        "pointerup",
        () => {
          held = false;
        },
        true,
      );
    });
    const box = await canvas.boundingBox();
    const x = box.x + box.width / 2,
      y = box.y + box.height / 2;
    const history = page.locator("#history-info");
    for (let i = 0; i <= 6; i++) {
      await page.mouse.move(x - 38, y - 12);
      await page.mouse.down();
      await page.mouse.move(x + 38, y + 12, { steps: 28 });
      await page.mouse.up();
      await history.filter({ hasText: "1 undo · 0 redo" }).waitFor({ state: "attached" });
      await page.locator("#undo").click();
      await history.filter({ hasText: "0 undo · 1 redo" }).waitFor({ state: "attached" });
      if (i === 0)
        await page.evaluate(() => {
          window.intervals = [];
          window.latencies = [];
        });
    }
    assert.deepEqual(requests, []);
    const data = await page.evaluate(() => ({
      frames: window.intervals,
      downToFrame: window.latencies,
    }));
    assert.equal(data.downToFrame.length, 6);
    return data;
  } finally {
    await page.context().close();
    await server.close();
  }
}
function summary(values) {
  const sorted = values.toSorted((a, b) => a - b);
  const p = (f) => +sorted[Math.floor((sorted.length - 1) * f)].toFixed(2);
  return { count: sorted.length, medianMS: p(0.5), p95MS: p(0.95) };
}
try {
  const runs = { previous: [], current: [] };
  for (const version of ["previous", "current", "current", "previous"]) {
    const data = await sample(version === "previous" ? baseline : "dist");
    runs[version].push(data);
    console.log(version, summary(data.frames), summary(data.downToFrame));
  }
  for (const [name, data] of Object.entries(runs))
    console.log(name, {
      frameInterval: summary(data.flatMap((s) => s.frames)),
      pointerDownToNextFrame: summary(data.flatMap((s) => s.downToFrame)),
    });
} finally {
  await browser.close();
}
