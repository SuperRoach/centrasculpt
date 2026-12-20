import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { DEFAULT_ENCLOSURE } from "../work/test-build/enclosure-recipe.mjs";
import {
  MAX_PROJECT_LAYERS,
  openSculptProject,
  saveSculptProject,
} from "../work/test-build/project.mjs";
import { createHeadlessEditor } from "./headless-enclosure.mjs";

const port = 5295,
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
let browser;
try {
  await mkdir("work/phase-11-5", { recursive: true });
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
  page.setDefaultTimeout(45000);
  await page.goto(origin, { waitUntil: "domcontentloaded" });
  await page.locator("#sculpt-layout").waitFor();
  const { layers, api } = createHeadlessEditor();
  const result = await api.enclosure.create(DEFAULT_ENCLOSURE, { expectedRevision: api.revision });
  assert.ok(result.ok);
  while (layers.project.layerStack.layers.length < MAX_PROJECT_LAYERS - 1)
    layers.create(64, true, "sparse");
  layers.select(result.value.partIds.base);
  layers.project.settings.camera = { position: [0, 0, 1.2], target: [0, 0, 0] };
  const data = Buffer.from(saveSculptProject(layers.project));
  layers.dispose();
  await page
    .locator("#project-file")
    .setInputFiles({ name: "detail.form", mimeType: "application/octet-stream", buffer: data });
  const library = page.getByRole("dialog", { name: "Project library" });
  await library.getByRole("button", { name: "Open project", exact: true }).click();
  await library.waitFor({ state: "hidden" });
  await page.click("#sculpt-regions summary");
  await page.selectOption("#region-face", "+Z");
  const [hostId] = await page.selectOption("#region-host", { label: "Enclosure Base" });
  await page.click("#preview-region");
  assert.match(
    await page.textContent("#sculpt-regions p"),
    /1\/8 regions after creation · 1\/25 modelling slots free/,
  );
  await page.click("#cancel-region");
  await page.click("#preview-region");
  await page.click("#apply-region");
  await page.locator("#detail-spacing").filter({ hasText: "Add raises" }).waitFor();
  assert.equal(await page.locator("#new-layer").isEnabled(), true);
  await page.click("#tool-settings > summary");
  await page.fill("#diameter-mm", "2");
  await page.locator("#diameter-mm").press("Tab");
  assert.equal(Number(await page.inputValue("#radius")), 0.01);
  const box = await page.locator("#viewport > canvas").first().boundingBox();
  await page.locator("#triangle-count").filter({ hasText: /[1-9]/ }).waitFor();
  await page.screenshot({ path: "work/phase-11-5/region.png" });
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const inspection = page.locator(".detail-inspection");
  await page.click("#inspect-region");
  await inspection.getByText("Build inspection").click();
  await inspection.getByText("Cancel inspection").click();
  await inspection.waitFor({ state: "detached" });
  await page.click("#inspect-region");
  await inspection.getByText("Build inspection").click();
  await inspection.getByText(/Local result/).waitFor();
  console.log(await inspection.innerText());
  await page.screenshot({ path: "work/phase-11-5/local.png" });
  await inspection.getByText("Back to sculpt").click();
  await inspection.waitFor({ state: "detached" });
  const button = (name) => page.getByRole("button", { name, exact: true });
  await button("Centra Sculpt project menu").click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    button("Download .form").click(),
  ]);
  const bytes = await readFile(await download.path());
  const reopened = openSculptProject(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  );
  const layer = reopened.layerStack.active;
  assert.equal(layer.detail.hostId, hostId);
  assert.ok(layer.volume.hasInterior(), "The first tap should add clay");
  assert.deepEqual(errors, []);
  console.log(
    browser.version(),
    layer.name,
    layer.volume.allocatedPages,
    "pages",
    bytes.length,
    "bytes",
  );
} finally {
  await browser?.close();
  server.kill();
}
