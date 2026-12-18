import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import { chromium } from "@playwright/test";

import "./compile-core.mjs";

const { openSculptProject } = await import("../work/test-build/project.mjs");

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
if (process.env.DEFER_HIDDEN_MESHES === "1") query.set("deferHiddenMeshes", "1");
const studioURL = query.size ? `${origin}/?${query}` : origin;
let browser;
try {
  await mkdir("work/phase-11-1", { recursive: true });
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
  console.log("Chromium", browser.version(), studioURL);
  const page = await browser.newPage({ viewport: { width: 1366, height: 850 } });
  const errors = [];
  page.on("pageerror", (e) => {
    errors.push(e.message);
    console.error(e);
  });
  page.setDefaultTimeout(45000);
  await page.goto(studioURL, { waitUntil: "domcontentloaded" });
  await page.locator("#sculpt-layout").waitFor();
  await page.screenshot({ path: "work/phase-11-1/starter.png" });
  const canvas = page.locator("#viewport > canvas").first();
  const box = await canvas.boundingBox();
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  const tips = page.locator(".first-strokes");
  await tips.evaluate((card) => {
    const animate = card.animate.bind(card);
    card.animate = (...args) => {
      const animation = animate(...args);
      animation.pause();
      animation.currentTime = 340;
      return animation;
    };
  });
  await page.mouse.click(box.x + 8, y);
  assert.equal(await tips.evaluate((card) => card.getAnimations().length), 0);
  assert.equal(await page.textContent("#history-info"), "0 undo · 0 redo");
  await page.locator(".first-strokes").filter({ hasText: "two eyes" }).waitFor();
  await page.mouse.move(x, y);
  await page.mouse.click(x, y);
  await page.locator("#undo:enabled").waitFor();
  assert.equal(await page.textContent("#history-info"), "1 undo · 0 redo");
  await tips.evaluate((card) => {
    const [animation] = card.getAnimations();
    if (!animation || !getComputedStyle(card).backgroundImage.includes("gradient"))
      throw new Error("Missing step reward");
    const before = card.getBoundingClientRect().toJSON();
    animation.finish();
    if (JSON.stringify(before) !== JSON.stringify(card.getBoundingClientRect().toJSON()))
      throw new Error("Step reward moved the guide");
    delete card.animate;
  });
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
  await steps.locator(":scope > summary").click();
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
  await steps.locator(":scope > summary").click();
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
  await page.screenshot({ path: "work/phase-11-1/narrow-expanded.png" });
  await toggle.click();
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  assert(await short.isVisible());
  await page.screenshot({ path: "work/phase-11-1/narrow.png" });
  await page.close();
  const touch = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    reducedMotion: "reduce",
  });
  touch.on("pageerror", (e) => errors.push(e.message));
  await touch.goto(studioURL);
  await touch.locator("#frame-all").waitFor();
  const surface = touch.locator("#viewport > canvas").first();
  const area = await surface.boundingBox();
  await touch.touchscreen.tap(area.x + area.width / 2, area.y + area.height / 2);
  await touch.locator("#undo:enabled").waitFor();
  assert.equal(await touch.textContent("#history-info"), "1 undo · 0 redo");
  assert.equal(
    await touch.locator(".first-strokes").evaluate((card) => card.getAnimations().length),
    0,
  );
  await touch.tap("#flip-view");
  assert.equal(await touch.textContent("#history-info"), "1 undo · 0 redo");
  await touch.tap("#undo");
  await touch.locator("#redo:enabled").waitFor();
  const dismiss = touch.getByRole("button", { name: "Dismiss sculpting tips" });
  await dismiss.press("Enter");
  assert(await touch.locator("#sculpt-layout:focus").count());
  await touch.reload();
  await touch.locator("#frame-all").waitFor();
  assert(await dismiss.isHidden());
  await touch.locator("#project-menu-toggle").press("Enter");
  await touch.locator("#replay-guide").press("Enter");
  await dismiss.waitFor();
  assert.equal(await touch.locator("#workspace-help").getAttribute("href"), "/read-the-docs/");
  assert.equal(
    await touch.locator(".brand-pulse").evaluate((e) => getComputedStyle(e).animationName),
    "none",
  );
  await touch.tap("#toggle-mesh-details");
  for (const [width, height] of [
    [390, 844],
    [320, 640],
    [800, 500],
    [1280, 720],
  ]) {
    await touch.setViewportSize({ width, height });
    await touch.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
    );
    const bounds = await surface.boundingBox();
    const tools = await touch.locator(".viewport-tools").boundingBox();
    const stats = await touch.locator(".bottom-label").boundingBox();
    const save = await touch.locator("#header-save").boundingBox();
    assert(save.x + save.width <= width && save.height >= 44);
    assert.equal(await touch.evaluate(() => document.documentElement.scrollWidth), width);
    assert(tools.y + tools.height < stats.y);
    assert(
      await surface.evaluate((e) => {
        const r = e.getBoundingClientRect();
        return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === e;
      }),
    );
    if (width === 800) assert(bounds.width > 500);
    await touch.screenshot({ path: `work/phase-11-1/touch-${width}.png` });
  }
  if (!(await touch.locator(".layers-panel").isVisible())) await touch.click("#toggle-layers");
  for (const [control, message] of [
    [".layer-visibility", "Hidden"],
    [".layer-lock", "Locked"],
  ]) {
    await touch.click(control);
    await touch.locator(".first-strokes").filter({ hasText: message }).waitFor();
    await touch.click(control);
    await touch.locator(".first-strokes").filter({ hasText: "two eyes" }).waitFor();
  }
  await touch.click("#new-layer");
  await touch.locator(".first-strokes").filter({ hasText: "Empty clay" }).waitFor();
  await touch.click("#guide-sphere");
  assert.equal(
    await touch.getByRole("combobox", { name: "Start with", exact: true }).inputValue(),
    "sphere",
  );
  await touch.close();
  // The CSS viewport and device pixels of 1440 × 900 at 150% desktop zoom.
  const zoom = await browser.newPage({
    viewport: { width: 960, height: 600 },
    deviceScaleFactor: 1.5,
  });
  zoom.on("pageerror", (e) => errors.push(e.message));
  await zoom.goto(studioURL);
  await zoom.click("#toggle-mesh-details");
  assert((await zoom.locator("#viewport").boundingBox()).width > 700);
  assert((await zoom.locator("#subtract").boundingBox()).y < 555);
  await zoom.screenshot({ path: "work/phase-11-1/zoom-equivalent.png" });
  const [help] = await Promise.all([zoom.waitForEvent("popup"), zoom.click("#workspace-help")]);
  await help.waitForLoadState("domcontentloaded");
  assert.match(help.url(), /read-the-docs/);
  assert(await help.locator("h1").count());
  await help.close();
  await zoom.close();
  console.log("Touch, replay, narrow canvas, empty clay and sphere route passed.");
  // Use a fresh context so the earlier Undo and save have no guide progress.
  const guide = await browser.newPage({ viewport: { width: 1366, height: 850 } });
  guide.on("pageerror", (error) => errors.push(error.message));
  await guide.goto(studioURL, { waitUntil: "domcontentloaded" });
  await guide.locator("#sculpt-layout").waitFor();
  const downloadField = async (guide) => {
    await guide.click("#project-menu-toggle");
    const [download] = await Promise.all([
      guide.waitForEvent("download"),
      guide.click('[data-project-menu="download-current"]'),
    ]);
    const bytes = await readFile(await download.path());
    const volume = openSculptProject(Uint8Array.from(bytes).buffer).activeLayer.volume;
    return Float32Array.from({ length: volume.dimensions.reduce((a, b) => a * b) }, (_, i) =>
      volume.readVoxel(i),
    );
  };
  const initial = await downloadField(guide);
  // Inject movement and release within one task on a real captured pointer.
  // Undo before a frame can drain the mesh. A second pointer must not commit.
  await guide.locator("#radius").press("End");
  const guideCanvas = guide.locator("#viewport > canvas").first();
  await guideCanvas.evaluate((canvas) => {
    canvas.addEventListener(
      "pointerdown",
      (e) => {
        const send = (type, dx, dy, id = e.pointerId) =>
          canvas.dispatchEvent(
            new PointerEvent(type, {
              pointerId: id,
              clientX: e.clientX + dx,
              clientY: e.clientY + dy,
              buttons: type === "pointerup" ? 0 : 1,
              isPrimary: id === e.pointerId,
              pointerType: "mouse",
              bubbles: true,
            }),
          );
        // Simulate the long frame that used to roll back the first mark.
        // Advance only this disposable page's clock, without stalling the CPU.
        const now = performance.now.bind(performance);
        performance.now = () => now() + 200;
        send("pointermove", 75, 25);
        send("pointerup", 0, 0, e.pointerId + 1);
        canvas.dataset.afterSecondary = document.getElementById("history-info").textContent;
        send("pointermove", -80, -35);
        send("pointerup", 40, -80);
        const undo = document.getElementById("undo");
        canvas.dataset.queued = undo.title;
        undo.click();
      },
      { once: true },
    );
  });
  await guide.mouse.click(x, y);
  assert.equal(await guideCanvas.getAttribute("data-after-secondary"), "0 undo · 0 redo");
  assert.match(await guideCanvas.getAttribute("data-queued"), /during reconstruction/);
  assert.equal(await guide.textContent("#history-info"), "0 undo · 1 redo");
  await guide.locator("#header-save:enabled").waitFor();
  const restored = await downloadField(guide);
  await guide.locator("#redo:enabled").waitFor();
  assert.equal(restored.length, initial.length);
  assert.equal(
    restored.findIndex((v, i) => v !== initial[i]),
    -1,
  );
  console.log("Immediate Undo with pending reconstruction restored every sample.");
  await guide.close();
  const facePage = await browser.newPage({ viewport: { width: 1366, height: 850 } });
  facePage.on("pageerror", (error) => errors.push(error.message));
  await facePage.goto(studioURL);
  await facePage.locator("#frame-all").waitFor();
  for (const dx of [-75, 75]) {
    await facePage.mouse.move(x + dx, y - 67);
    await facePage.mouse.down();
    await facePage.evaluate(
      () =>
        new Promise((resolve) => {
          let frames = 0;
          const start = performance.now();
          function tick() {
            if (++frames >= 22 && performance.now() - start > 1150) resolve();
            else requestAnimationFrame(tick);
          }
          tick();
        }),
    );
    await facePage.mouse.up();
  }
  assert.equal(await facePage.textContent("#history-info"), "2 undo · 0 redo");
  await facePage.locator(".first-strokes").filter({ hasText: "Choose Subtract" }).waitFor();
  await facePage.click("#subtract");
  await facePage.mouse.move(x - 90, y + 32);
  await facePage.mouse.down();
  for (const [dx, dy] of [
    [-42, 63],
    [0, 70],
    [42, 63],
    [90, 32],
    [36, 62],
    [90, 32],
  ])
    await facePage.mouse.move(x + dx, y + dy, { steps: 5 });
  await facePage.mouse.up();
  assert.equal(await facePage.textContent("#history-info"), "3 undo · 0 redo");
  await facePage.locator(".first-strokes").filter({ hasText: "Choose Smooth" }).waitFor();
  await facePage.mouse.move(box.x + 4, y);
  await facePage.locator("#header-save:enabled").waitFor();
  await facePage.screenshot({ path: "work/phase-11-1/face.png" });
  await facePage.click("#smooth");
  await facePage.mouse.move(x, y + 70);
  await facePage.mouse.down();
  await facePage.mouse.move(x + 47, y + 58, { steps: 8 });
  await facePage.mouse.up();
  await facePage.locator(".first-strokes").filter({ hasText: "Adjust Brush Radius" }).waitFor();
  await facePage.locator("#radius").press("ArrowRight");
  await facePage.getByText(/Right-drag to orbit around/).waitFor();
  await facePage.mouse.move(x, y);
  await facePage.mouse.down({ button: "right" });
  await facePage.mouse.move(x + box.height / 2, y, { steps: 14 });
  await facePage.mouse.up({ button: "right" });
  await facePage.locator(".first-strokes").filter({ hasText: "Try Undo" }).waitFor();
  await facePage.screenshot({ path: "work/phase-11-1/back.png" });
  await facePage.click("#flip-view");
  await facePage.click("#frame-all");
  await facePage.click("#undo");
  await facePage.locator(".first-strokes").filter({ hasText: "Save in this browser" }).waitFor();
  const face = await downloadField(facePage);
  await facePage.locator("#undo:enabled").waitFor();
  assert.equal(face.length, initial.length);
  assert(
    face.some((v, i) => v < initial[i]),
    "missing raised clay",
  );
  assert(
    face.some((v, i) => v > initial[i]),
    "missing smile cut",
  );
  await facePage.click("#header-save");
  await facePage.locator("#header-save[data-state=saved]").waitFor();
  await facePage.locator("#undo:enabled").waitFor();
  await facePage.locator(".first-strokes").filter({ hasText: "Open from Library" }).waitFor();
  await facePage.reload();
  await facePage.click("#project-menu-toggle");
  await facePage.click('[data-project-menu="library"]');
  const openSaved = facePage.locator('[data-library-action^="library:open:"]').first();
  const guideState = () => facePage.evaluate(() => localStorage.getItem("centra.guide.v1.desktop"));
  const pending = await guideState();
  assert.match(pending, /entry:/);
  const failedOpen = facePage.locator(".library-status.error");
  if (query.has("deferHiddenMeshes")) {
    // Catch even a fast starter project before the modal can publish the candidate.
    await facePage.evaluate(() => {
      const observer = new MutationObserver(() => {
        const cancel = document.querySelector(".opening-project .opening-cancel");
        if (!cancel) return;
        observer.disconnect();
        cancel.click();
      });
      observer.observe(document.body, { childList: true, subtree: true });
    });
    await openSaved.click();
    await failedOpen.filter({ hasText: /cancel|abort/i }).waitFor();
    assert.equal(await guideState(), pending);
    console.log("Cancelled staged open kept the matching guide entry pending.");
  }
  // Damage one read of the matching entry in this disposable context only.
  // The next open must still read the untouched payload from IndexedDB.
  await facePage.evaluate(() => {
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (key) {
      const request = get.call(this, key);
      if (this.name === "payloads") {
        IDBObjectStore.prototype.get = get;
        request.addEventListener("success", () => new Uint8Array(request.result).fill(0, 0, 16));
      }
      return request;
    };
  });
  await openSaved.click();
  await failedOpen
    .filter({
      hasText:
        /invalid|header|format|project file|signature|native|unsupported|not a Centra Sculpt project/i,
    })
    .waitFor();
  assert.equal(await guideState(), pending);
  console.log("Failed project validation kept the matching guide entry pending.");
  await openSaved.click();
  await facePage
    .locator("#project-message")
    .filter({ hasText: /Opened/ })
    .waitFor({ state: "attached" });
  await facePage.locator(".first-strokes").waitFor({ state: "hidden" });
  assert.equal(await facePage.textContent("#history-info"), "0 undo · 0 redo");
  assert(JSON.parse(await guideState()).includes("reopen"));
  const reopened = await downloadField(facePage);
  assert.equal(reopened.length, face.length);
  assert.equal(
    reopened.findIndex((v, i) => v !== face[i]),
    -1,
  );
  console.log("All eight tips passed. Reopened field matches", face.length, "samples.");
  await facePage.click("#build-layout");
  await facePage.locator(".build-shortcuts").getByText("Enclosure").click();
  const walkthrough = facePage.locator(".enclosure-guide");
  await walkthrough.locator(":scope > summary").click();
  await facePage
    .locator(".enclosure-actions")
    .getByRole("button", { name: "Preview changes" })
    .click();
  await facePage.locator(".enclosure-actions").getByText("Create enclosure").click();
  await walkthrough.getByText("3 · Posts and cutouts").click({ timeout: 120000 });
  await facePage.getByLabel("Feature kind", { exact: true }).selectOption("mounting");
  await facePage.getByLabel("Feature kind", { exact: true }).selectOption("cutout");
  await walkthrough.getByText("4 · Review fit").click();
  await facePage.locator('[data-assembly-action="pick-fit"]').waitFor();
  await facePage.screenshot({ path: "work/phase-11-1/enclosure.png" });
  await walkthrough.getByText("5 · Export").click();
  await facePage.locator("#export-dialog[open]").waitFor();
  await facePage.click("#close-export");
  console.log("Guided enclosure created and fit and export tools reached.");
  assert.deepEqual(errors, []);
  console.log("Workspace, stroke, guidance, refinement, undo and save passed.");
} finally {
  await browser?.close();
  server.kill();
}
