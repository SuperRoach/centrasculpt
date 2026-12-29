import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";

import "./compile-core.mjs";

const { MAX_PROJECT_LAYERS, openSculptProject } = await import("../work/test-build/project.mjs");

// The user hits the surface of the parent button, even with pointer-transparent artwork.
async function centre(locator) {
  const box = await locator.boundingBox();
  assert(box?.width && box.height, "Expected a visible target");
  return [box.x + box.width / 2, box.y + box.height / 2];
}

async function checkFluidControls(page) {
  const toggles = page.locator("[data-wheel] .wheel-toggle");
  assert.equal(await toggles.count(), 2);
  let right = 0;
  for (const toggle of await toggles.all()) {
    const bounds = await toggle.boundingBox();
    assert(bounds.width >= 44 && bounds.height >= 44 && bounds.x >= right);
    right = bounds.x + bounds.width;
    assert(
      await toggle.evaluate((button) => {
        const symbol = button.querySelector(".fluid-symbol").getBoundingClientRect();
        const caption = button.querySelector(".wheel-caption").getBoundingClientRect();
        const x = symbol.x + symbol.width / 2;
        const ys = [
          symbol.y + symbol.height / 2,
          (symbol.bottom + caption.top) / 2,
          caption.y + caption.height / 2,
        ];
        return (
          caption.height > 0 && ys.every((y) => button.contains(document.elementFromPoint(x, y)))
        );
      }),
      "Icon, join and caption must hit the same button",
    );
  }
  const camera = await page.locator(".camera-bar").boundingBox();
  const layers = await page.locator("#toggle-layers").boundingBox();
  assert(camera.x + camera.width <= layers.x, "Camera bar overlaps Layers");
}

async function checkCaptionMotion(page, reducedMotion) {
  await page.evaluate(async (reduced) => {
    await document.fonts.ready;
    // Seek and finish the width effect within one task so frame rate cannot affect the test.
    function choose(trigger, option, interrupt = false) {
      const button = document.querySelector(trigger);
      const caption = button.querySelector(".fluid-caption");
      const width = () => caption.getBoundingClientRect().width;
      const before = width();
      button.click();
      document.querySelector(option).click();
      const motion = caption
        .getAnimations()
        .find((a) => a.effect.getKeyframes().some((frame) => "width" in frame));
      let middle;
      if (motion) {
        if (Math.abs(width() - before) > 1) throw new Error(`${option} jumped at selection`);
        motion.currentTime = motion.effect.getTiming().duration / 3;
        middle = width();
        if (interrupt) return;
        motion.finish();
      }
      const after = width();
      const natural = caption.cloneNode(true);
      natural.style.cssText = "position:absolute;width:max-content;visibility:hidden";
      button.append(natural);
      const expected = natural.getBoundingClientRect().width;
      natural.remove();
      if (before === after || Math.abs(after - expected) > 1)
        throw new Error(
          `${option} did not settle at its natural width (${before} → ${after}, expected ${expected})`,
        );
      if (
        reduced ? motion : !(middle > Math.min(before, after) && middle < Math.max(before, after))
      )
        throw new Error(
          `${option} width motion (reduced=${reduced}): ${before} → ${middle} → ${after}`,
        );
    }
    choose("#camera-options", '[data-angle="Top"]');
    choose("#camera-options", '[data-angle="Perspective"]');
    if (!reduced) {
      // Reverse direction while the label is still shrinking.
      choose("#camera-options", '[data-angle="Top"]', true);
      choose("#camera-options", '[data-angle="Perspective"]');
    }
    choose('[data-wheel="workspace"] .wheel-toggle', '[data-wheel-option="subtract"]');
    choose('[data-wheel="workspace"] .wheel-toggle', '[data-wheel-option="add"]');
  }, reducedMotion);
}

async function checkBoxDimensions(page, hideFirst) {
  await page.goto(studioURL);
  await page.locator("#header-save:enabled").waitFor();
  await page.click("#project-menu-toggle");
  await page.click("#new-project");
  await page.locator('[data-library-action="project-name"]').fill("Holder");
  await page.getByLabel("Start with", { exact: true }).selectOption("empty");
  await page.locator(".library-name-form").getByLabel("Resolution").selectOption("64");
  await page.getByRole("button", { name: "Create Project", exact: true }).click();
  await page.locator("#project-message").filter({ hasText: "New project" }).waitFor({
    state: "attached",
  });
  await page.click("#build-layout");
  const hide = page.getByRole("button", { name: "Hide Base", exact: true });
  if (hideFirst) await hide.click();
  const panel = page.locator("#sidebar-tools > .primitive-panel");
  const summary = panel.locator(":scope > summary");
  await summary.click();
  await panel.getByRole("button", { name: "Create new" }).click();
  await panel.getByRole("button", { name: "Box", exact: true }).click();
  if (!hideFirst) await hide.click();
  for (const [name, value] of [
    ["height", "20"],
    ["depth", "40"],
    ["width", "90"],
  ]) {
    const field = panel.getByLabel(name + " (mm)", { exact: true });
    await field.fill(value, { timeout: 5000 });
    await field.press("Tab");
  }
  await summary.click();
  await summary.click();
  await panel.getByRole("button", { name: "Create Box" }).click();
  await panel
    .locator(".primitive-bounds")
    .filter({ hasText: "90.00 × 20.00 × 40.00 mm" })
    .waitFor();
  await page.getByRole("button", { name: "Show Base", exact: true }).waitFor();
  console.log("Holder dimensions passed with Base hidden", hideFirst ? "before" : "after", "Box.");
}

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
  const visibleTools = () =>
    page
      .locator(".tool-panel:visible > summary > .tool-label")
      .evaluateAll((labels) => labels.map((label) => label.firstChild.textContent));
  const sculptTools = [
    "Sculpt Brush",
    "Tool settings",
    "Resolution & detail",
    "Sculpt overlay",
    "Shape stamps",
  ];
  assert.deepEqual(await visibleTools(), sculptTools);
  assert.equal(await page.locator("header .workspace-history #undo").count(), 1);
  await checkFluidControls(page);
  await checkCaptionMotion(page, false);
  const caption = page.locator('[data-wheel="workspace"] .wheel-toggle .wheel-caption');
  assert.equal(await caption.textContent(), "Add");
  await page.mouse.click(...(await centre(caption)));
  assert(await page.locator("#workspace-wheel-menu .wheel-option:focus").count());
  await page.keyboard.press("Escape");
  assert(await page.locator("#workspace-wheel-menu").isHidden());
  assert(await page.locator('[data-wheel="workspace"] .wheel-toggle:focus').count());
  await page.keyboard.press("Enter");
  await page.click('[data-wheel-option="subtract"]');
  assert.equal(await page.getAttribute("#subtract", "aria-pressed"), "true");
  assert.equal(await caption.textContent(), "Subtract");
  await page.click("#active-tool");
  assert(await page.locator("#viewport-brush-settings .tool-radius:focus").count());
  assert(await page.locator("#viewport-brush-settings .paint-picker-label").isHidden());
  await page.keyboard.press("Escape");
  assert(await page.locator("#active-tool:focus").count());
  await page.click('[data-wheel="workspace"] .wheel-toggle');
  await page.click('[data-wheel-option="add"]');
  assert.equal(await page.getAttribute("#add", "aria-pressed"), "true");
  const cameraMenu = page.locator("#camera-options");
  const cameraCaption = cameraMenu.locator(".fluid-caption");
  assert.equal((await cameraCaption.textContent()).trim(), "Perspective");
  await page.mouse.click(...(await centre(cameraCaption)));
  assert(await page.locator("#view-options").isVisible());
  await page.keyboard.press("Escape");
  assert(await page.locator("#camera-options:focus").count());
  const flip = page.locator("#flip-view");
  await cameraMenu.press("Enter");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  assert.match(await cameraMenu.getAttribute("aria-label"), /Top$/);
  assert(await page.locator("#camera-options:focus").count());
  await flip.click();
  assert.match(await cameraMenu.getAttribute("aria-label"), /Bottom$/);
  assert.equal((await cameraCaption.textContent()).trim(), "Bottom");
  assert.equal(await flip.getAttribute("aria-label"), "Flip back");
  await flip.click();
  assert.match(await cameraMenu.getAttribute("aria-label"), /Top$/);
  await cameraMenu.click();
  await page.click('[data-angle="Perspective"]');
  await cameraMenu.click();
  await page.click('.shading-options [data-render-style="matte"]');
  assert.equal(
    await page.getAttribute('#render-style [data-render-style="matte"]', "aria-pressed"),
    "true",
  );
  await cameraMenu.click();
  await page.click('.shading-options [data-render-style="normal"]');
  await page.click("#fit-options");
  await page.keyboard.press("Escape");
  assert(await page.locator("#framing-options").isHidden());
  assert(await page.locator("#fit-options:focus").count());
  assert.equal(await page.textContent("#history-info"), "0 undo · 0 redo");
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
  await expect(tips).toContainText("One eye down");
  await page.mouse.click(x - 86, y);
  await page.locator("#undo:enabled").waitFor();
  await page.getByText(/Choose Subtract and drag/).waitFor();
  await page.click("#undo");
  await page.click("#redo");
  await page.click("#toggle-layers");
  // The renderer follows layout changes on the next ResizeObserver callback.
  const canvasWidth = async () => (await canvas.boundingBox()).width;
  await expect.poll(canvasWidth).toBeLessThan(box.width);
  const dock = await page.locator(".layers-dock").boundingBox();
  assert((await page.locator("#surface-view-label").boundingBox()).y >= dock.y + dock.height);
  await page.locator('[data-surface-view="boolean"]').click({ trial: true });
  await page.click("#toggle-layers");
  await expect.poll(canvasWidth).toBe(box.width);
  await page.click("#subtract");
  assert.equal(await caption.textContent(), "Subtract");
  await checkFluidControls(page);
  await page.click("#sculpt-brush > summary");
  await page.locator("#brush-readout").filter({ hasText: "Subtract · 44 mm · 35%" }).waitFor();
  const currentTip = await tips.textContent();
  const currentHistory = await page.textContent("#history-info");
  for (const tab of ["Build", "Settings"]) {
    await page.locator(".workspace-tabs").getByRole("button", { name: tab, exact: true }).click();
    await page.locator("#active-tool").filter({ hasText: "Brush paused" }).waitFor();
    const area = await canvas.boundingBox();
    await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2);
    await page.mouse.down();
    await page.mouse.move(area.x + area.width / 2 + 30, area.y + area.height / 2, { steps: 4 });
    await page.mouse.up();
    assert.equal(await page.textContent("#history-info"), currentHistory);
    assert.equal(await tips.textContent(), currentTip);
    assert.equal(await page.locator('.transform-modes [aria-pressed="true"]').count(), 0);
  }
  await page.click("#sculpt-layout");
  assert.equal(await page.getAttribute("#subtract", "aria-pressed"), "true");
  await expect.poll(canvasWidth).toBe(box.width);
  await page.click("#tool-settings > summary");
  await page.fill("#diameter-mm", "40");
  await page.locator("#diameter-mm").press("Tab");
  assert.equal(Number(await page.inputValue("#radius")), 0.2);
  await page.locator("#radius-value").filter({ hasText: "40 mm" }).waitFor();
  await page.locator("#hardness").press("PageUp");
  assert.equal(await page.textContent("#hardness-value"), "10%");
  await page.click("#tool-settings > summary");
  await page.click("#more-brushes");
  await page.click("#pinch");
  await page.click("#studio-layout");
  await page.keyboard.press("b");
  assert.equal(await page.getAttribute("#pinch", "aria-pressed"), "true");
  await page.click("#add");
  await page.click("#more-brushes");
  await page.click("#build-layout");
  assert(await page.locator(".layers-panel").isVisible());
  assert.deepEqual(await visibleTools(), [
    "Primitives",
    "Enclosure",
    "3D Components",
    "Assembly",
    "Measure & precision",
    "References",
  ]);
  assert(await tips.isHidden());
  assert(await page.locator("#sculpt-brush").isHidden());
  await page.screenshot({ path: "work/phase-11-1/build.png" });
  await page.locator(".enclosure-panel > summary").click();
  await page.locator(".enclosure-panel[open]").waitFor();
  const steps = page.locator(".enclosure-guide");
  await steps.locator(":scope > summary").click();
  await steps
    .locator("p")
    .filter({ hasText: `5 of ${MAX_PROJECT_LAYERS - 1} free slots` })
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
  const componentHeader = page.locator("#component-panel > summary");
  await componentHeader.press("Space");
  assert.equal(await page.locator("#component-panel[open]").count(), 0);
  await componentHeader.press("Enter");
  await page.locator("#component-panel[open]").waitFor();
  await page.click("#studio-layout");
  assert.deepEqual(await visibleTools(), [
    "Background",
    "Lighting",
    "Controls & shortcuts",
    "Sculpt sounds",
    "Controller tips",
    "What's New",
    "XR & diagnostics",
  ]);
  assert(await page.locator("#sidebar-tools").isHidden());
  await page.screenshot({ path: "work/phase-11-1/studio.png" });
  await page.locator("#whats-new > summary").press("Enter");
  await page.locator(".whats-new-history").waitFor();
  await page.click("#build-layout");
  await page.locator("#sidebar-tools > .primitive-panel > summary").press("Enter");
  await page.locator("#active-tool").filter({ hasText: "Box preview" }).waitFor();
  await page
    .locator("main > aside")
    .first()
    .evaluate((side) => {
      side.scrollTop = side.scrollHeight;
    });
  const tabs = await page.locator(".workspace-tabs").boundingBox();
  assert(tabs.y >= (await page.locator("#app > header").boundingBox()).height);
  await page.keyboard.press("b");
  assert.equal(await page.getAttribute("#sculpt-layout", "aria-pressed"), "true");
  assert.deepEqual(await visibleTools(), sculptTools);
  assert.equal(await page.locator("#sidebar-tools > .primitive-panel[open]").count(), 0);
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
  await page.click("#resolution-tools > summary");
  await page.click("#refine-copy");
  await page.locator("#mesh-info").filter({ hasText: "127" }).waitFor();
  await page.click("#refine-copy");
  await page.locator("#mesh-info").filter({ hasText: "253" }).waitFor();
  assert(await page.locator("#refine-copy").isHidden());
  await page.click("#undo");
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
  const layerCaption = touch.locator('[data-wheel="layer"] .wheel-toggle .wheel-caption');
  await touch.touchscreen.tap(...(await centre(layerCaption)));
  assert(await touch.locator("#layer-wheel-menu").isVisible());
  await touch.keyboard.press("Escape");
  assert(await touch.locator('[data-wheel="layer"] .wheel-toggle:focus').count());
  await touch.tap("#camera-options");
  assert(await touch.locator("#view-options").isVisible());
  await touch.keyboard.press("Escape");
  assert.equal(await touch.textContent("#history-info"), "0 undo · 0 redo");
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
  assert.equal(await touch.getAttribute("#flip-view", "aria-label"), "Flip back");
  await touch.tap("#toggle-layers");
  assert(await touch.locator("#close-layers:focus").count());
  await touch.tap("#close-layers");
  assert(await touch.locator("#toggle-layers:focus").count());
  assert(await touch.locator(".layers-panel").isHidden());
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
  await touch.locator("#project-more summary").press("Enter");
  await touch.locator("#replay-guide").press("Enter");
  await dismiss.waitFor();
  assert.equal(await touch.locator("#workspace-help").getAttribute("href"), "/read-the-docs/");
  assert.equal(
    await touch
      .locator("#project-menu-toggle .pliant-merge")
      .evaluate((e) => getComputedStyle(e).animationName),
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
    await checkFluidControls(touch);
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
    for (const id of ["build", "studio", "sculpt"]) {
      await touch.click("#" + id + "-layout");
      assert(
        await touch
          .locator("main > aside")
          .first()
          .evaluate((e) => e.scrollWidth <= e.clientWidth),
      );
      assert(
        await touch
          .locator(".tool-panel:visible > summary")
          .evaluateAll(
            (nodes) =>
              nodes.length > 0 &&
              nodes.every(
                (node) =>
                  node.querySelector("svg[aria-hidden=true]") &&
                  node.offsetHeight >= 44 &&
                  node.scrollWidth <= node.clientWidth,
              ),
          ),
      );
    }
    await touch.screenshot({ path: `work/phase-11-1/touch-${width}.png` });
  }
  await checkCaptionMotion(touch, true);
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
  for (const hideFirst of [true, false]) {
    const holder = await browser.newPage({ viewport: { width: 1366, height: 850 } });
    holder.on("pageerror", (e) => errors.push(e.message));
    await checkBoxDimensions(holder, hideFirst);
    await holder.close();
  }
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
  await facePage.locator(".first-strokes").filter({ hasText: "Adjust Brush size" }).waitFor();
  // Start each alternative from the same saved tip, before the sidebar completes it.
  const storageState = await facePage.context().storageState();
  for (const [canvasSlider, drag] of [
    [true, false],
    [true, true],
    [false, true],
  ]) {
    const trial = await browser.newPage({ storageState, viewport: { width: 1366, height: 850 } });
    trial.on("pageerror", (error) => errors.push(error.message));
    await trial.goto(studioURL);
    const tip = trial.locator(".first-strokes");
    await tip.filter({ hasText: "Adjust Brush size" }).waitFor();
    if (canvasSlider) await trial.click("#active-tool");
    assert.match(await tip.innerText(), /4 \/ 8/);
    const strength = trial.locator(
      canvasSlider ? "#viewport-brush-settings .tool-strength" : "#strength",
    );
    const size = trial.locator(canvasSlider ? "#viewport-brush-settings .tool-radius" : "#radius");
    const original = await size.inputValue();
    await strength.press("ArrowLeft");
    assert.match(await tip.innerText(), /4 \/ 8/);
    assert.equal(await size.inputValue(), original);
    if (drag) {
      const [cx, cy] = await centre(size);
      await trial.mouse.move(cx, cy);
      await trial.mouse.down();
      await trial.mouse.move(cx - 32, cy, { steps: 5 });
      await trial.mouse.up();
    } else {
      await size.press("ArrowLeft");
    }
    assert.notEqual(await size.inputValue(), original);
    assert.match(await tip.innerText(), /5 \/ 8/);
    assert.match(await tip.innerText(), /Right-drag to orbit/);
    await trial.close();
  }
  await facePage.locator("#radius").press("ArrowRight");
  await facePage.getByText(/Right-drag to orbit around/).waitFor();
  console.log("Both brush size sliders advanced the guide by keyboard and pointer.");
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
        /invalid|header|format|project file|signature|native|unsupported|not a Pliant project/i,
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
  await facePage.locator(".enclosure-panel > summary").click();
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
