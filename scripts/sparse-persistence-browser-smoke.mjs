// Run after npm run build. Uses a disposable Chromium profile and local preview.
import "./compile-core.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { openSculptProject, saveSculptProject } from "../work/test-build/project.mjs";
import { SDFVolume } from "../work/test-build/sdf.mjs";
import { SparseSDFVolume } from "../work/test-build/sparse-sdf.mjs";

const workingAreaWarning = process.env.WORKING_AREA_WARNING === "1";
const source = new IndependentLayers(
  createBaseProject(new SparseSDFVolume(65, 0.032), {
    mode: "add",
    radius: 0.22,
    strength: 0.8,
    hardness: 0.6,
    camera: { position: [2.4, 1.7, 3.3], target: [0, 0, 0] },
  }),
);
let data, expected;
try {
  source.project.name = "Signed sparse fixture";
  for (const x of workingAreaWarning ? [-0.5, 0.5] : [-0.45, 0.45]) {
    source.beginStroke();
    source.applyStrokeLocal({ x, y: 0, z: 0 }, 0.006, "add", 0.8, 1 / 60, 0.6, true);
    source.finishStroke();
  }
  expected = source.active.volume;
  data = saveSculptProject(source.project);
} finally {
  source.dispose();
}

const port = Number(process.env.SPARSE_PERSISTENCE_SMOKE_PORT ?? 5203);
const origin = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, [
  "node_modules/vite/bin/vite.js",
  "preview",
  "--host",
  "127.0.0.1",
  "--port",
  String(port),
  "--strictPort",
]);
let browser;
try {
  await new Promise((resolve, reject) => {
    server.stdout.on("data", (data) => {
      if (data.toString().includes(origin)) resolve();
    });
    server.stderr.on("data", (data) => process.stderr.write(data));
    server.on("error", reject);
    server.on("exit", (code) => reject(new Error(`Preview exited (${code})`)));
  });
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = [];
  page.on("dialog", (dialog) => void dialog.accept());
  page.on("pageerror", (error) => errors.push(error.message));
  const background = process.env.BACKGROUND_LIVE_MESH === "1";
  const query = new URLSearchParams();
  if (process.env.RESUMABLE_LIVE_MESH === "1") query.set("resumableLiveMesh", "1");
  if (process.env.FOCUS_RELEASED_BRUSH === "1") query.set("focusReleasedBrush", "1");
  for (const [name, value] of [
    ["indexedLiveMesh", process.env.INDEXED_LIVE_MESH],
    ["fastGrowth", process.env.FAST_GROWTH],
  ])
    if (value === "0" || value === "1") query.set(name, value);
  if (process.env.CONTIGUOUS_MESH_CELLS === "1") query.set("contiguousMeshCells", "1");
  if (background) {
    query.set("backgroundLiveMesh", "1");
    await page.addInitScript(() => {
      window.liveMeshReplies = 0;
      const BrowserWorker = window.Worker;
      window.Worker = class extends BrowserWorker {
        constructor(url, options) {
          super(url, options);
          if (String(url).includes("live-mesh-worker"))
            this.addEventListener("message", () => window.liveMeshReplies++);
        }
      };
    });
  }
  await page.goto(`${origin}/?${query}`);
  await page.click("#toggle-mesh-details");
  const mesh = page.locator("#mesh-info"),
    message = page.locator("#project-message");
  const menuAction = async (name) => {
    await page.locator("#project-menu-toggle").click();
    await page.locator("#project-menu").getByRole("button", { name, exact: true }).click();
  };
  const downloadNative = async () => {
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      menuAction("Download .form"),
    ]);
    return readFile(await download.path());
  };
  const assertBackend = async (version, Backend) => {
    const bytes = await downloadNative();
    assert.equal(bytes.readUInt32LE(8), version);
    const project = openSculptProject(Uint8Array.from(bytes).buffer);
    assert(project.activeLayer.volume instanceof Backend);
    return project;
  };
  await mesh.filter({ hasText: "Sparse" }).waitFor();
  assert((await assertBackend(25, SparseSDFVolume)).activeLayer.volume.readVoxel(0) > 0);
  await page.locator("#open-export").click();
  await page.locator("#export-format").selectOption("glb");
  await page.locator("#export-selected").click();
  const exportButton = page.locator("#export-download");
  await exportButton.waitFor();
  const [glb] = await Promise.all([page.waitForEvent("download"), exportButton.click()]);
  const glbBytes = await readFile(await glb.path());
  assert.equal(glbBytes.readUInt32LE(0), 0x46546c67);
  assert.equal(glbBytes.readUInt32LE(8), glbBytes.byteLength);
  await page.locator("#close-export").click();
  if (background) {
    const before = await downloadNative();
    await page.setViewportSize({ width: 1024, height: 640 });
    await page.keyboard.press("Escape");
    // At this viewport the layer tools can be hidden. Use the brush workspace shortcut.
    await page.keyboard.press("b");
    await page.locator("#add").click();
    await page.locator("#fit-options").click();
    await page.locator("#frame-selected").click();
    const canvas = page.locator("#viewport canvas").first();
    await canvas.scrollIntoViewIfNeeded();
    const rect = await canvas.boundingBox();
    assert(rect);
    const x = rect.x + rect.width / 2,
      y = rect.y + rect.height / 2;
    // Keep each dab short enough for the editor's input-gap budget under
    // headless software rendering.
    for (let attempt = 0; attempt < 4; attempt++) {
      await page.mouse.move(x + attempt * 3, y);
      await page.mouse.down();
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
      await page.mouse.up();
      if (
        await page
          .waitForFunction(() => window.liveMeshReplies > 0, undefined, { timeout: 1200 })
          .catch(() => false)
      )
        break;
    }
    assert(
      await page.evaluate(() => window.liveMeshReplies > 0),
      await page.locator("#status").textContent(),
    );
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator("#rebuild-info").filter({ hasText: "queue 0 /" }).waitFor();
    assert.notDeepEqual(await downloadNative(), before);
    console.log("PASS: production live mesh worker on a desktop Clay stroke");
  }
  const create = async (name, choice) => {
    await menuAction("New Project");
    await page.locator('[data-library-action="project-name"]').fill(name);
    const contents = page.getByRole("combobox", { name: "Start with", exact: true });
    assert.equal(await contents.inputValue(), "sphere");
    if (choice) await contents.selectOption(choice);
    await page.getByRole("button", { name: "Create Project", exact: true }).click();
    const discard = page.locator('[data-library-action="library:discard-replace"]');
    const library = page.getByRole("dialog", { name: "Project library", exact: true });
    await Promise.race([discard.waitFor(), library.waitFor({ state: "hidden" })]);
    if (await discard.isVisible()) await discard.click();
    await library.waitFor({ state: "hidden" });
    await message.filter({ hasText: "New project · save to keep it" }).waitFor();
  };
  await create("Default sparse starter");
  assert.equal((await assertBackend(25, SparseSDFVolume)).name, "Default sparse starter");
  await create("Explicit dense", "dense-empty");
  const dense = await assertBackend(24, SDFVolume);
  assert.equal(dense.name, "Explicit dense");
  assert(dense.activeLayer.volume.values.every((value) => value > 0));
  await page.locator("#new-layer-contents").selectOption("dense-sphere");
  await page.locator("#new-layer").click();
  await message.filter({ hasText: "Independent layer created." }).waitFor();
  await assertBackend(24, SDFVolume);
  await page.locator("#new-layer-contents").selectOption("empty");
  await page.reload();
  const legacy = saveSculptProject(createBaseProject(new SDFVolume(64), dense.settings));
  await page.locator("#project-file").setInputFiles({
    name: "Dense compatibility fixture.form",
    mimeType: "application/octet-stream",
    buffer: Buffer.from(legacy),
  });
  await page.locator('[data-library-action="library:open"]').click();
  await message.filter({ hasText: /^Opened / }).waitFor();
  await assertBackend(24, SDFVolume);
  console.log(
    "PASS: fresh sparse starter and New Project, explicit dense creation and dense native reopen",
  );
  await page.reload();
  await page.locator("#project-file").setInputFiles({
    name: "Signed sparse fixture.form",
    mimeType: "application/octet-stream",
    buffer: Buffer.from(data),
  });
  await page.locator('[data-library-action="library:open"]').click();
  await message.filter({ hasText: /^Opened / }).waitFor();
  await page.click("#toggle-mesh-details");
  await page
    .locator("#rebuild-info")
    .filter({ hasText: `Sparse · ${expected.allocatedPages} pages` })
    .waitFor();
  if (workingAreaWarning) {
    const warning = page.locator("#working-area-warning");
    await warning
      .filter({ hasText: /Sparse axis limit approaching.*Place detail sphere/ })
      .waitFor();
    assert(await warning.isVisible());
    console.log("PASS: visible early axis-capacity warning");
  }
  console.log("PASS: production Library import and sparse worker reopen");

  const verifyDownload = async () => {
    const bytes = await downloadNative();
    assert.equal(bytes.readUInt32LE(8), 25);
    const project = openSculptProject(Uint8Array.from(bytes).buffer);
    const reopened = project.layerStack.layers.find(
      ({ volume }) =>
        volume instanceof SparseSDFVolume && volume.allocatedPages === expected.allocatedPages,
    ).volume;
    assert.deepEqual(reopened.latticeMin, expected.latticeMin);
    assert.deepEqual(reopened.dimensions, expected.dimensions);
    assert.deepEqual(new Map(reopened.residentPages()), new Map(expected.residentPages()));
    return project;
  };
  const imported = await verifyDownload();
  assert.equal(await page.locator("#new-layer-contents").inputValue(), "empty");
  await page.locator("#new-layer").click();
  await page.locator("#rebuild-info").filter({ hasText: "Sparse · 0 pages" }).waitFor();
  if (workingAreaWarning) await page.locator("#working-area-warning").waitFor({ state: "hidden" });
  await menuAction("Save in Browser");
  await message.filter({ hasText: "Saved in this browser." }).waitFor();
  await page.locator("#recovery-available").waitFor({ timeout: 25000 });
  await page.reload();
  const recovery = page.locator("#recovery-available");
  await recovery.waitFor();
  if (!(await recovery.evaluate((details) => details.open)))
    await recovery.locator("summary").click();
  await page.locator("#restore-recovery").click();
  await page.locator("#confirm-recovery").click();
  await message.filter({ hasText: "Recovery restored." }).waitFor();
  const recovered = await verifyDownload();
  assert.equal(recovered.id, imported.id);
  assert.equal(recovered.layerStack.layers.length, 2);
  assert.deepEqual(errors, []);
  console.log(
    "PASS: v25 Library save, portable download, autosave worker and recovery after reload",
  );
} finally {
  await browser?.close();
  server.kill();
}
