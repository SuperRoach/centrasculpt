import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { chromium } from "@playwright/test";

const port = Number(process.env.STUDIO_SMOKE_PORT ?? 5217),
  origin = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, [
  "node_modules/vite/bin/vite.js",
  "preview",
  "--host",
  "127.0.0.1",
  "--port",
  String(port),
  "--strictPort",
]);
const query = new URLSearchParams();
if (process.env.RESUMABLE_LIVE_MESH === "1") query.set("resumableLiveMesh", "1");
if (process.env.FOCUS_RELEASED_BRUSH === "1") query.set("focusReleasedBrush", "1");
const studioURL = query.size ? `${origin}/?${query}` : origin;
let browser;
try {
  await mkdir("work/phase-11-6", { recursive: true });
  await new Promise((resolve, reject) => {
    server.stdout.on("data", (data) => {
      if (data.toString().includes(origin)) resolve();
    });
    server.stderr.on("data", (data) => process.stderr.write(data));
    server.on("exit", (code) => reject(new Error(`Server exited ${code}`)));
  });
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
  });
  const page = await browser.newPage({ viewport: { width: 1366, height: 850 } });
  const errors = [];
  page.on("pageerror", (e) => {
    errors.push(e.message);
    console.error(e);
  });
  page.setDefaultTimeout(10000);
  await page.goto(studioURL, { waitUntil: "domcontentloaded" });
  await page.locator("#sculpt-layout").waitFor();
  await page.screenshot({ path: "work/phase-11-6/starter.png" });
  const canvas = page.locator("#viewport > canvas").first();
  const box = await canvas.boundingBox();
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.click(x, y);
  await page.locator("#undo:enabled").waitFor();
  await page.click("#undo");
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 35, y + 15, { steps: 12 });
  await page.mouse.up();
  await page.locator("#undo:enabled").waitFor();
  await page.getByText(/Choose Subtract and drag/).waitFor();
  await page.click("#undo");
  await page.click("#redo");
  await page.click("#toggle-layers");
  assert((await canvas.boundingBox()).width > box.width);
  await page.click("#build-layout");
  assert(await page.locator(".layers-panel").isVisible());
  await page.locator(".build-shortcuts").getByText("Enclosure").click();
  await page.locator(".enclosure-panel[open]").waitFor();
  const steps = page.locator(".enclosure-guide");
  await steps.locator("summary").click();
  await steps
    .locator("p")
    .filter({ hasText: /5 of 23 free slots/ })
    .waitFor();
  assert.ok(await steps.getByText("4 · Review fit").isDisabled());
  await steps.getByText("2 · Housing").click();
  const widthField = page.locator('[data-enclosure-field="innerWidthMm"]');
  await widthField.fill("-1");
  assert.doesNotMatch(await steps.locator("p").innerText(), /free slots/);
  await widthField.fill("24");
  await page.getByRole("button", { name: "Preview changes", exact: true }).click();
  await page
    .locator(".enclosure-actions button:enabled")
    .filter({ hasText: "Create enclosure" })
    .waitFor();
  await page.locator(".enclosure-cancel").click();
  assert.ok(await steps.getByText("4 · Review fit").isDisabled());
  await steps.getByText("1 · Components").click();
  await page.locator("#component-panel[open]").waitFor();
  await steps.locator("summary").click();
  await page.locator(".build-shortcuts").getByText("Components").click();
  await page.locator("#component-panel[open]").waitFor();
  await page.click("#sculpt-layout");
  await page.click("#frame-all");
  await page.click("#more-brushes");
  assert(await page.locator("#pinch").isVisible());
  const toggle = page.locator("#toggle-mesh-details");
  const short = page.locator("#triangle-count");
  assert.match(await short.innerText(), /^\d+k tris$/);
  const width = async () => (await page.locator(".bottom-label").boundingBox()).width;
  const compactWidth = await width();
  assert(compactWidth < 150 && !(await page.locator("#mesh-info").isVisible()));
  await toggle.click();
  assert((await width()) > compactWidth);
  assert.equal(await toggle.getAttribute("aria-expanded"), "true");
  await page.locator("#rebuild-info").waitFor();
  await page.click("#refine-copy");
  await page.locator("#mesh-info").filter({ hasText: "127" }).waitFor();
  await page.click("#undo");
  await page.locator("#mesh-info").filter({ hasText: "64" }).waitFor();
  await page.click("#place-detail");
  await page.mouse.click(x, y);
  await page.waitForFunction(() =>
    Array.from(document.querySelectorAll("#layer-list input")).some((e) => e.value === "Detail"),
  );
  assert(await page.locator("#radius").evaluate((e) => Number(e.value) < 0.12));
  await page.click("#header-save");
  await page.locator("#header-save[data-state=saved]").waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("#rebuild-info").waitFor();
  assert((await width()) <= 390);
  const controls = await page.locator(".viewport-tools").boundingBox();
  assert(controls.y + controls.height < (await page.locator(".bottom-label").boundingBox()).y);
  await page.screenshot({ path: "work/phase-11-6/narrow-expanded.png" });
  await toggle.click();
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  assert(await short.isVisible());
  await page.screenshot({ path: "work/phase-11-6/narrow.png" });
  await page.close();
  // Use a fresh context so the earlier Undo and save have no guide progress.
  const guide = await browser.newPage({ viewport: { width: 1366, height: 850 } });
  guide.on("pageerror", (error) => errors.push(error.message));
  await guide.goto(studioURL, { waitUntil: "domcontentloaded" });
  await guide.locator("#sculpt-layout").waitFor();
  for (const [brush, next] of [
    ["add", "Choose Subtract"],
    ["subtract", "Choose Smooth"],
    ["smooth", "Adjust Brush Radius"],
  ]) {
    await guide.click("#" + brush);
    await guide.mouse.move(x, y);
    await guide.mouse.down();
    await guide.mouse.move(x + 47, y + 15, { steps: 12 });
    await guide.mouse.up();
    await guide.locator(".first-strokes").filter({ hasText: next }).waitFor();
  }
  await guide.locator("#radius").press("ArrowRight");
  await guide.getByText(/Right-drag to orbit around/).waitFor();
  await guide.mouse.move(x, y);
  await guide.mouse.down({ button: "right" });
  await guide.mouse.move(x + 100, y + 30, { steps: 8 });
  await guide.mouse.up({ button: "right" });
  await guide.locator(".first-strokes").filter({ hasText: "Try Undo" }).waitFor();
  await guide.click("#undo");
  await guide.locator(".first-strokes").filter({ hasText: "Save in this browser" }).waitFor();
  await guide.click("#redo");
  await guide.click("#header-save");
  await guide.locator("#header-save[data-state=saved]").waitFor();
  await guide.locator(".first-strokes").waitFor({ state: "hidden" });
  console.log("All seven guide actions completed, including orbit and save.");
  await guide.click("#build-layout");
  await guide.locator(".build-shortcuts").getByText("Enclosure").click();
  const walkthrough = guide.locator(".enclosure-guide");
  await walkthrough.locator("summary").click();
  await guide
    .locator(".enclosure-actions")
    .getByRole("button", { name: "Preview changes" })
    .click();
  await guide.locator(".enclosure-actions").getByText("Create enclosure").click();
  await walkthrough.getByText("3 · Posts and cutouts").click({ timeout: 45000 });
  await guide.getByLabel("Feature kind", { exact: true }).selectOption("mounting");
  await guide.getByLabel("Feature kind", { exact: true }).selectOption("cutout");
  await walkthrough.getByText("4 · Review fit").click();
  await guide.locator('[data-assembly-action="pick-fit"]').waitFor();
  await guide.screenshot({ path: "work/phase-11-6/enclosure.png" });
  await walkthrough.getByText("5 · Export").click();
  await guide.locator("#export-dialog[open]").waitFor();
  await guide.click("#close-export");
  console.log("Guided enclosure created and fit and export tools reached.");
  assert.deepEqual(errors, []);
  console.log("Workspace, stroke, guidance, refinement, undo and save passed.");
} finally {
  await browser?.close();
  server.kill();
}
