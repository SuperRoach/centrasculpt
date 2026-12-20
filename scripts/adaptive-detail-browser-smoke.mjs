// Run against a production build in a disposable, headset-free Chromium profile.
import "./compile-core.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { openSculptProject } from "../work/test-build/project.mjs";
import { readGlb } from "./fixtures/export-node.mjs";

const port = 5436,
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
let page, browser;
try {
  await new Promise((resolve, reject) => {
    server.stdout.on("data", (data) => {
      if (data.toString().includes(origin)) resolve();
    });
    server.stderr.on("data", (data) => process.stderr.write(data));
    server.on("error", reject);
    server.on("exit", (code) => reject(Error(`Preview exited ${code}`)));
  });
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
  });
  page = await browser.newPage({ viewport: { width: 1280, height: 850 } });
  page.setDefaultTimeout(30000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", async (d) => {
    if (d.type() === "beforeunload") return d.accept();
    errors.push(d.message());
    await d.dismiss();
  });
  const loc = (s) => page.locator(s);
  const download = async (action) => {
    const [d] = await Promise.all([page.waitForEvent("download"), action()]);
    return readFile(await d.path());
  };
  const project = () =>
    download(async () => {
      await loc("#project-menu-toggle").click();
      await loc("#project-menu")
        .getByRole("button", { name: "Download .form", exact: true })
        .click();
    });
  await page.goto(`${origin}/?adaptiveDetail=0`);
  await loc("#resolution-tools > summary").click();
  await loc("#refine-copy").waitFor({ state: "attached" });
  assert(await loc("#adaptive-detail").isHidden());
  await page.goto(origin);
  const before = await project();
  await page.keyboard.press("b");
  await loc("#resolution-tools > summary").click();
  const button = loc("#adaptive-detail"),
    canvas = loc("#viewport > canvas");
  const mainCanvas = await canvas.elementHandle();
  await button.click();
  assert.equal(await loc("#local-detail canvas, dialog#local-detail").count(), 0);
  assert(await canvas.evaluate((node, orig) => node === orig, mainCanvas));
  await loc("#patch-factor").selectOption("16");
  await canvas.click();
  const status = loc("#local-detail strong");
  await status.filter({ hasText: "page limit" }).waitFor();
  await loc("#patch-width").selectOption("8");
  await canvas.click();
  await loc("#patch-save").waitFor();
  const stats = loc("#patch-stats");
  const original = await stats.textContent();
  assert.match(original, /16×/);
  await loc("#patch-mode").selectOption("subtract");
  await canvas.hover();
  await page.mouse.down();
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await status.filter({ hasText: "Stroke cancelled" }).waitFor();
  assert(await loc("#patch-undo").isDisabled());
  assert.equal(await stats.textContent(), original);
  await canvas.click();
  await loc("#patch-undo").click();
  await status.filter({ hasText: "Original clay restored" }).waitFor();
  await loc("#patch-redo").click();
  await status.filter({ hasText: "Detail updated in project" }).waitFor();
  const edited = await stats.textContent();
  // No Done, Save or Download before the reload. Exercise the actual
  // production worker and IndexedDB while the brush is active.
  await loc("#patch-recovery").filter({ hasText: "Saved " }).waitFor({ timeout: 45000 });
  console.log("PASS: autosaved with main brush active", edited);
  if (process.env.PATCH_SCREENSHOT)
    await loc("#viewport").screenshot({ path: "work/phase-11-9/patch.png" });
  await page.reload();
  const recovery = loc("#recovery-available");
  await recovery.waitFor();
  if (!(await recovery.evaluate((d) => d.open))) await recovery.locator("summary").click();
  await loc("#restore-recovery").click();
  await loc("#confirm-recovery").click();
  const message = loc("#project-message");
  await message.filter({ hasText: "Recovery restored." }).waitFor();
  const recovered = await project();
  const detail = (bytes) => {
    assert.equal(bytes.readUInt32LE(8), 27);
    const layer = openSculptProject(Uint8Array.from(bytes).buffer).activeLayer;
    assert(layer.adaptive?.words.length);
    assert.equal(layer.adaptive.factor, 16);
    return layer.adaptive;
  };
  const expected = detail(recovered);
  const triLabel = edited.match(/([\d,]+) triangles/)[1];
  const triangles = Number(triLabel.replaceAll(",", ""));
  await loc("#mesh-info")
    .filter({ hasText: triLabel + " TRIANGLES" })
    .waitFor({ state: "attached" });
  assert.equal(await loc("#local-detail").count(), 0);
  if (process.env.PATCH_SCREENSHOT)
    await loc("#viewport").screenshot({ path: "work/phase-11-9/reopened.png" });
  console.log("PASS: restored to main viewport before reactivating brush", triangles);
  await loc("#open-export").click();
  await loc("#export-advanced").evaluate((el) => {
    el.open = true;
  });
  for (const format of ["glb", "stl"]) {
    await loc("#export-format").selectOption(format);
    await loc("#export-quality").selectOption("fast");
    assert.equal(await loc("#export-memory").inputValue(), "auto");
    await loc(format === "stl" ? "#export-selected" : "#export").click();
    await page.waitForFunction(
      () =>
        document.querySelector("#export-download")?.getAttribute("href") ||
        document.querySelector("#export-result [role=alert]")?.textContent,
      undefined,
      { timeout: 120000 },
    );
    assert(await loc("#export-download").isVisible(), await loc("#export-result").textContent());
    assert.match(await loc("#export-summary").textContent(), /Auto memory 256 MiB/);
    const bytes = await download(() => loc("#export-download").click());
    if (format === "glb") {
      const { scene } = await readGlb(Uint8Array.from(bytes).buffer);
      let count = 0;
      scene.traverse((m) => {
        if (m.isMesh)
          count += (m.geometry.index?.count ?? m.geometry.attributes.position.count) / 3;
      });
      assert.equal(count, triangles);
    } else {
      assert.equal(bytes.length, 84 + bytes.readUInt32LE(80) * 50);
      assert.equal(bytes.readUInt32LE(80), triangles);
      assert.match(
        await loc("#export-result").textContent(),
        /Open edges: 0 · Non-manifold edges: 0 · Winding conflicts: 0/,
      );
    }
    console.log(
      "PASS: main viewport export",
      format,
      bytes.byteLength,
      format === "stl" ? bytes.readUInt32LE(80) : triangles,
    );
  }
  await loc("#close-export").click();
  await page.keyboard.press("b");
  await loc("#resolution-tools > summary").click();
  await button.filter({ hasText: "Edit local" }).click();
  await status.filter({ hasText: "Detail loaded" }).waitFor();
  assert.equal((await stats.textContent()).split(" triangles")[0], edited.split(" triangles")[0]);
  assert(await loc("#patch-undo").isDisabled());
  const native = await download(() => loc("#patch-save").click());
  assert.deepEqual(detail(native), expected);
  console.log("PASS: restored fine samples, regenerated mesh and native download");
  await loc("#project-menu-toggle").click();
  await loc("#project-menu").getByRole("button", { name: "Save in Browser", exact: true }).click();
  await message.filter({ hasText: "Saved in this browser." }).waitFor();
  // Opting out of new patches must leave existing work editable.
  await page.goto(`${origin}/?adaptiveDetail=0`);
  await loc("#project-file").setInputFiles({
    name: "Local detail.form",
    mimeType: "application/octet-stream",
    buffer: native,
  });
  await loc('[data-library-action="library:open"]').click();
  await message.filter({ hasText: /^Opened / }).waitFor();
  assert.deepEqual(detail(await project()), expected);
  await page.keyboard.press("b");
  await loc("#resolution-tools > summary").click();
  await button.filter({ hasText: "Edit local" }).click();
  await status.filter({ hasText: "Detail loaded" }).waitFor();
  // Changing keyboard focus from palette to canvas must not cancel input.
  await loc("#patch-radius").focus();
  await canvas.click();
  await status.filter({ hasText: "Stroke added" }).waitFor();
  await loc("#patch-close").click();
  const revised = detail(await project());
  assert.notDeepEqual(revised.words, expected.words);
  assert.deepEqual(errors, []);
  console.log({
    original,
    edited,
    parentBytes: before.length,
    nativeBytes: native.length,
    changes: expected.words.length / 2,
    errors,
  });
} catch (error) {
  if (page) {
    console.error(
      await page
        .locator("#local-detail, #project-message, #viewport-toast,#export-result,#mesh-info")
        .allTextContents(),
    );
    if (process.env.PATCH_SCREENSHOT)
      await page.screenshot({ path: "work/phase-11-9/patch-error.png" });
  }
  throw error;
} finally {
  await browser?.close();
  server.kill();
}
