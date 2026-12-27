// Run npm run build first. Synthetic native input and disposable browser profiles only.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import "./compile-core.mjs";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { saveSculptProject } from "../work/test-build/project.mjs";
import { SDFVolume } from "../work/test-build/sdf.mjs";
import { validatePrintMesh } from "../work/test-build/stl-export.mjs";

const folder = process.env.EXPORT_SMOKE_REPORT ?? "work/export-controls";
const port = process.env.EXPORT_SMOKE_PORT ?? "5250";
const url = `http://127.0.0.1:${port}`;
await mkdir(folder, { recursive: true });
const output = await mkdtemp(folder + "/run-");
const volume = new SDFVolume(65, 1.6, false);
for (let z = 0; z < 65; z++)
  for (let y = 0; y < 65; y++)
    for (let x = 0; x < 65; x++) {
      const py = volume.coordinate(y);
      volume.values[volume.index(x, y, z)] =
        Math.hypot(volume.coordinate(x) + 0.15 * Math.sin(py * 4), py, volume.coordinate(z)) - 0.85;
    }
const native = new Uint8Array(
  saveSculptProject(
    createBaseProject(volume, {
      mode: "add",
      radius: 0.22,
      hardness: 0.5,
      strength: 0.35,
      camera: { position: [2, 2, 3], target: [0, 0, 0] },
    }),
  ),
);
const file = `${output}/curved.form`;
await writeFile(file, native);
await chmod(file, 0o444);
const server = spawn(
  process.execPath,
  [
    "node_modules/vite/bin/vite.js",
    "preview",
    "--host",
    "127.0.0.1",
    "--port",
    port,
    "--strictPort",
  ],
  { stdio: "ignore" },
);
let browser, page;
async function openExport(p) {
  await p.locator("#open-export").click();
  assert.equal(await p.locator("#export-format").inputValue(), "stl");
  assert.equal(await p.locator("#export-quality").inputValue(), "high");
  await p.locator("#export-advanced > summary").click();
  assert.equal(await p.locator("#export-curved").isVisible(), false);
  await p.locator(".export-experiments > summary").click();
}
async function prepare(p, button, name) {
  await p.locator(button).click();
  await p.waitForFunction(
    () =>
      document.querySelector("#export-download")?.getAttribute("href") ||
      document.querySelector("#export-result [role=alert]")?.textContent?.includes("Export failed"),
    undefined,
    { timeout: 180000 },
  );
  assert.equal(
    await p.locator("#export-download").isVisible(),
    true,
    await p.locator("#export-result").textContent(),
  );
  const pending = p.waitForEvent("download");
  await p.locator("#export-download").click();
  const download = await pending,
    path = `${output}/${name}`;
  await download.saveAs(path);
  return readFile(path);
}
try {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(url)).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE });
  page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
  await page.goto(url);
  const history = await page.locator("#history-info").textContent();
  assert.equal(
    await page.locator("#open-export").getAttribute("aria-label"),
    "Open export settings and choose an export preset",
  );
  assert.equal(await page.locator("#open-export").getAttribute("aria-controls"), "export-dialog");
  await openExport(page);
  assert.equal(await page.locator("#export-dialog .export-basics #export-quality").count(), 1);
  assert.equal(await page.locator("#export-format option:checked").textContent(), "STL");
  assert.match(await page.locator("#export-format").getAttribute("title"), /millimetres/);
  assert.match(await page.locator("#export-quality-note").textContent(), /simplify flat regions/);
  assert.equal(
    await page.locator("#export-quality").getAttribute("aria-describedby"),
    "export-quality-note",
  );
  assert.equal(await page.locator("#export-actual-size").isChecked(), true);
  assert.equal(await page.locator("#export-curved").isChecked(), false);
  await page.locator("#export-actual-size").uncheck();
  assert.equal(await page.locator("#export-sizing").inputValue(), "target");
  assert.equal(await page.locator("#print-size").isVisible(), true);
  await page.locator("#print-size").fill("200");
  assert(await page.locator("#export-curved-detail").isChecked());
  await page.locator("#export-curved-detail").uncheck();
  await page.locator("#export-curved").check();
  assert.equal(await page.locator("#export-curved-detail").isChecked(), false);
  assert.equal(await page.locator("#export-curved-value").textContent(), "0.05 mm");
  await page.screenshot({ path: `${output}/desktop-controls.png` });
  const rejected = await prepare(page, "#export", "fallback.stl");
  assert.match(await page.locator("#export-summary").textContent(), /Curved reduction: ✕ /);
  await page.screenshot({ path: `${output}/fallback.png` });
  await page.locator("#export-curved").uncheck();
  assert.equal(await page.locator("#export-download").isVisible(), false);
  const exact = await prepare(page, "#export", "exact.stl");
  assert.deepEqual(rejected, exact);
  await page.getByRole("button", { name: "Use selected physical size" }).click();
  assert.equal(await page.locator("#export-download").isVisible(), false);
  assert.match(
    await page.locator('#export-result [role="status"]').textContent(),
    /physical longest dimension copied/,
  );
  assert(Number(await page.locator("#print-size").inputValue()) > 0);
  await page.locator("#print-size").fill("200");
  assert.equal(await page.locator("#history-info").textContent(), history);
  await page.locator("#export-format").selectOption("glb");
  assert.equal(await page.locator('#export-result [role="status"]').textContent(), "");
  assert.equal(await page.locator("#export-curved").isDisabled(), true);
  assert.equal(await page.locator("#export-curved-detail").isDisabled(), true);
  assert.equal(await page.locator("#export-curved").isChecked(), false);
  const glb = await prepare(page, "#export", "sized.glb");
  assert.equal(glb.readUInt32LE(0), 0x46546c67);
  await page.locator("#export-format").selectOption("stl");
  await page.locator("#export-actual-size").check();
  assert.equal(await page.locator("#export-curved-detail").isChecked(), false);
  await page.reload();
  await openExport(page);
  assert.equal(await page.locator("#export-curved-detail").isChecked(), false);
  await page.locator("#export-curved-detail").check();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("#export-dialog").evaluate((el) => {
    el.scrollTop = 0;
  });
  const bounds = await page.locator("#export-dialog").boundingBox();
  assert(bounds.width <= 390 && bounds.x >= 0);
  const overflow = await page
    .locator("#export-dialog")
    .evaluate((el) => el.scrollWidth > el.clientWidth + 1);
  assert.equal(overflow, false);
  await page.screenshot({ path: `${output}/mobile-controls.png` });
  await page.close();
  const context = await browser.newContext({ viewport: { width: 1440, height: 1100 } });
  page = await context.newPage();
  await page.goto(url);
  await page.locator("#project-file").setInputFiles(file);
  await page.locator('[data-library-action="library:open"]').click({ timeout: 30000 });
  await page
    .locator("#project-message")
    .filter({ hasText: /^Opened / })
    .waitFor();
  const curvedHistory = await page.locator("#history-info").textContent();
  await page.locator("#open-export").click();
  const detail = page.getByRole("switch", { name: "Reduce curved surfaces", exact: true });
  assert.equal(await page.locator("#export-quality").inputValue(), "high");
  assert.equal(await page.locator("#export-curved-detail").isVisible(), false);
  assert.equal(await page.locator("#export-advanced").evaluate((el) => el.open), false);
  const start = performance.now();
  const local = await prepare(page, "#export-boolean", "detail.stl");
  const detailMs = performance.now() - start;
  assert.match(await page.locator("#export-summary").textContent(), /Local depth checks passed/);
  assert.equal(local.readUInt32LE(80), 32802);
  await page.locator("#export-advanced > summary").click();
  assert(await detail.isChecked());
  assert.equal(await page.locator("#export-curved-value").innerText(), "0.025 mm");
  assert.equal(await page.locator(".export-experiments").evaluate((el) => el.open), false);
  await page.screenshot({ path: `${output}/local.png` });
  await detail.uncheck();
  assert.equal(await page.locator("#export-download").isVisible(), false);
  assert.equal(await page.locator("#export-curved").isChecked(), false);
  const normal = await prepare(page, "#export-boolean", "normal.stl");
  assert.equal(normal.readUInt32LE(80), 34028);
  assert.doesNotMatch(
    await page.locator("#export-summary").textContent(),
    /Local depth|Curved reduction/,
  );
  await page.locator("#export-quality").selectOption("standard");
  assert.equal(await page.locator("#export-curved-detail").isVisible(), false);
  assert.equal(await page.locator("#export-download").isVisible(), false);
  await page.locator("#export-quality").selectOption("high");
  assert.equal(await detail.isChecked(), false);
  await page.locator("#close-export").click();
  await page.locator("#open-export").click();
  assert.equal(await detail.isChecked(), false);
  await page.locator(".export-experiments > summary").click();
  await page.locator("#export-curved").check();
  const accepted = await prepare(page, "#export-boolean", "reduced.stl");
  assert.match(await page.locator("#export-summary").textContent(), /✓ Curved reduction applied:/);
  const count = accepted.readUInt32LE(80),
    p = new Float32Array(count * 9);
  for (let i = 0; i < p.length; i++)
    p[i] = accepted.readFloatLE(96 + Math.floor(i / 9) * 50 + (i % 9) * 4);
  const report = await validatePrintMesh(p);
  assert.deepEqual(report.blocking, []);
  assert.equal(report.boundaryEdges, 0);
  assert.equal(count, 33686);
  assert.equal(await page.locator("#history-info").textContent(), curvedHistory);
  assert.deepEqual(await readFile(file), Buffer.from(native));
  await page.screenshot({ path: `${output}/applied.png` });
  await detail.check();
  assert.equal(await page.locator("#export-curved").isChecked(), false);
  assert.equal(await page.locator("#export-curved").isDisabled(), true);
  assert.equal(await page.locator("#export-download").isVisible(), false);
  assert.equal(await page.locator("#export-curved-value").textContent(), "0.025 mm");
  await page.locator("#export-curved-tolerance").press("ArrowLeft");
  assert.equal(await page.locator("#export-curved-value").textContent(), "0.01 mm");
  await detail.uncheck();
  await page.locator("#export-curved").check();
  assert.equal(await page.locator("#export-curved-value").textContent(), "0.05 mm");
  await detail.check();
  assert.equal(await page.locator("#export-curved-value").textContent(), "0.01 mm");
  await page.locator("#export-curved-tolerance").press("ArrowRight");
  await page.locator("#export-format").selectOption("glb");
  assert.equal(await page.locator("#export-quality").inputValue(), "fast");
  assert.equal(await page.locator("#export-curved-detail").isVisible(), false);
  await page.locator("#export-format").selectOption("stl");
  assert.equal(await page.locator("#export-quality").inputValue(), "high");
  assert(await detail.isChecked());
  assert.equal(await page.locator("#export-curved-value").textContent(), "0.025 mm");
  assert.deepEqual(await prepare(page, "#export-boolean", "restored.stl"), local);
  assert.equal(await page.locator("#history-info").textContent(), curvedHistory);
  assert.deepEqual(await readFile(file), Buffer.from(native));
  await writeFile(
    `${output}/verification.json`,
    JSON.stringify(
      {
        fallbackByteExact: true,
        appliedTriangles: count,
        detailTriangles: local.readUInt32LE(80),
        normalTriangles: normal.readUInt32LE(80),
        detailMs,
        report,
        historyPreserved: true,
        mobileNoOverflow: true,
      },
      null,
      2,
    ),
  );
  console.log(
    `PASS: desktop/mobile controls, actual/target toggle, STL/GLB, ✓ applied / ✕ byte-exact fallback, original history; ${output}`,
  );
} catch (error) {
  if (page) {
    await page.screenshot({ path: `${output}/failure.png` }).catch(() => {});
    console.error(
      await page
        .locator("body")
        .textContent()
        .catch(() => "Unavailable"),
    );
  }
  throw error;
} finally {
  await browser?.close();
  server.kill("SIGTERM");
}
