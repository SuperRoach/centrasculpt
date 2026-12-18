// Production preview on an isolated origin. No bridge, persistent profile or headset.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { Vector3 } from "three";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { saveSculptProject } from "../work/test-build/project.mjs";
import { readGlb } from "./fixtures/export-node.mjs";
import { inspectSlot, slotFixture, verifySlotFaces } from "./fixtures/export-slot.mjs";
import "./compile-core.mjs";
import { validatePrintMesh } from "../work/test-build/stl-export.mjs";

const root = "work/phase-11-10";
const faces = process.argv.includes("--slot-faces");
const slot = faces || process.argv.includes("--slot");
const offsetMM = Number(process.env.SLOT_OFFSET_MM ?? 0);
assert(offsetMM === 0 || (faces && Math.abs(offsetMM) <= 0.28));
const out = await mkdtemp(root + (slot ? "/browser-slot-" : "/browser-"));
const native = slot ? out + "/slot.form" : root + "/electronics-enclosure.form";
if (slot) {
  const layers = await slotFixture(offsetMM);
  try {
    await writeFile(native, new Uint8Array(saveSculptProject(layers.project)));
  } finally {
    layers.dispose();
  }
}
const original = await readFile(native);
const port = Number(process.env.EXPORT_SMOKE_PORT ?? 5451);
const origin = "http://127.0.0.1:" + port;
const server = spawn(
  process.execPath,
  [
    "node_modules/vite/bin/vite.js",
    "preview",
    "--host",
    "127.0.0.1",
    "--port",
    String(port),
    "--strictPort",
  ],
  { stdio: ["ignore", "pipe", "inherit"] },
);
let browser, sampler;
const report = { out, faces, offsetMM, downloads: [], peakKiB: 0 };
try {
  await new Promise((resolve, reject) => {
    server.stdout.on("data", (data) => {
      if (String(data).includes(origin)) resolve();
    });
    server.once("exit", () => reject(new Error("Could not bind preview port.")));
    server.once("error", reject);
  });
  browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const find = (selector) => page.locator(selector);
  await page.goto(origin);
  await find("#project-file").setInputFiles(native);
  const library = page.getByRole("dialog", { name: "Project library" });
  await library.getByRole("button", { name: "Open project", exact: true }).click();
  const discard = library.getByRole("button", { name: "Discard edits & continue", exact: true });
  await Promise.race([discard.waitFor({ state: "visible" }), library.waitFor({ state: "hidden" })]);
  if (await discard.isVisible()) await discard.click();
  await library.waitFor({ state: "hidden", timeout: 120000 });
  const history = await find("#history-info").textContent();
  await find("#open-export").click();
  assert.equal(await find("#export-quality").inputValue(), "fast");
  await find("#export-format").selectOption("stl");
  await find("#export-quality").selectOption("high");
  assert(await find("#export-curved-detail").isChecked());
  await find("#export-advanced > summary").click();
  await find("#export-memory").selectOption("768");
  await find(".export-experiments > summary").click();
  const refine = find(slot ? "#export-slots" : "#export-refinement");
  const faceControl = find("#export-slot-faces");
  assert.equal(await refine.isChecked(), false);
  assert.equal(await faceControl.isChecked(), false);
  assert(await faceControl.isDisabled());
  await refine.check();
  if (faces) await faceControl.check();
  await find("#export-boolean").click();
  await find("#export-result")
    .getByText(slot ? /Local slot refinement requires/ : /Surface refinement requires/)
    .waitFor();
  await find("#export-marked-parts").click();
  await page.getByText(/Evaluating Boolean · stage/).waitFor();
  if (faces) assert(await faceControl.isDisabled());
  const cancelled = performance.now();
  await find("#cancel-export").click();
  await find("#export-result")
    .getByText("Cancelled. The model is unchanged.", { exact: true })
    .waitFor();
  report.cancelMs = performance.now() - cancelled;
  assert.equal(await find("#export-part-downloads .export-part").count(), 0);

  // Sample this Chromium instance only. Sum RSS can double count shared pages.
  const cdp = await browser.newBrowserCDPSession();
  if (process.platform === "darwin")
    sampler = setInterval(async () => {
      try {
        const { processInfo } = await cdp.send("SystemInfo.getProcessInfo");
        const pids = processInfo.map((p) => p.id).join(",");
        const rss = execFileSync("ps", ["-o", "rss=", "-p", pids], { encoding: "utf8" })
          .trim()
          .split(/\s+/)
          .map(Number);
        report.peakKiB = Math.max(
          report.peakKiB,
          rss.reduce((a, b) => a + b, 0),
        );
      } catch {
        /* Process exited mid-sample. */
      }
    }, 500);
  const start = performance.now();
  await find("#export-marked-parts").click();
  await find("#export-part-downloads .export-part")
    .nth(slot ? 0 : 3)
    .or(find("#export-result [role=alert]").first())
    .waitFor({ timeout: 300000 });
  clearInterval(sampler);
  report.prepareMs = performance.now() - start;
  assert.equal(
    await find("#export-part-downloads .export-part").count(),
    slot ? 1 : 4,
    await find("#export-result").innerText(),
  );
  if (!slot) assert.match(await find(".lid-clearance").innerText(), /0\.300 \/ 0\.300/);
  async function download(link) {
    const pending = page.waitForEvent("download");
    await link.click();
    const file = await pending;
    const path = out + "/" + file.suggestedFilename();
    await file.saveAs(path);
    return readFile(path);
  }
  for (const [i, row] of (await find("#export-part-downloads .export-part").all()).entries()) {
    const bytes = await download(row.locator(".export-part-download"));
    await row.locator("summary").click();
    const info = JSON.parse(await download(row.locator("details a")));
    assert(info.refinement.samples > 0);
    if (i < 2) {
      assert(info.accuracy.sections.length);
      assert.match(await row.innerText(), /Measured \/ intended/);
      assert.equal(info.effectiveResolutionMM.toFixed(3), slot ? "0.278" : "0.567");
      if (slot) {
        const patch = info.refinement.slots.patches[0];
        if (faces) {
          assert.equal(patch.faces.axis, 2);
          assert(patch.extraSamples + patch.faces.extraSamples <= 4096);
        } else {
          assert.equal(patch.extraSamples, 1008);
          assert(!patch.faces);
        }
      }
    }
    if (i === 0) {
      assert.match(await row.innerText(), slot ? /Local slot sampling.*0\.0348/ : /bore 1\.96/);
      if (faces) {
        assert.match(await row.innerText(), /Both wall faces sampled along Z/);
        assert.match(await row.innerText(), /99\.95% into wall V/);
        assert(
          info.accuracy.sections
            .filter((s) => s.section.label.includes("95%"))
            .every((s) => s.status === "sampled"),
        );
      } else if (slot) assert.match(await row.innerText(), /95% into wall V.*distorted/);
      await page.setViewportSize({ width: 390, height: 840 });
      await row.locator("summary").scrollIntoViewIfNeeded();
      await page.screenshot({ path: out + "/dimensions.png" });
      assert(await find("#export-dialog").evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
      await page.setViewportSize({ width: 1280, height: 900 });
    }
    const geometry = new STLLoader().parse(Uint8Array.from(bytes).buffer);
    const check = await validatePrintMesh(geometry.getAttribute("position").array);
    assert.equal(check.triangles, info.triangles);
    assert.equal(check.components, 1);
    assert.equal(
      check.boundaryEdges +
        check.nonManifoldEdges +
        check.inconsistentEdges +
        check.invertedComponents +
        check.degenerateTriangles,
      0,
    );
    report.downloads.push({
      ...(slot && {
        slot: inspectSlot(geometry.getAttribute("position").array, new Vector3(), true, offsetMM),
      }),
      triangles: check.triangles,
      dimensions: check.dimensions,
      sha: createHash("sha256").update(bytes).digest("hex"),
    });
    geometry.dispose();
  }
  if (faces) {
    await faceControl.uncheck();
    assert.equal(await find("#export-part-downloads .export-part").count(), 0);
    await faceControl.check();
  }
  await refine.uncheck();
  assert(await faceControl.isDisabled());
  assert.equal(await faceControl.isChecked(), false);
  assert.equal(await find("#export-part-downloads .export-part").count(), 0);
  assert.equal(await find(".lid-clearance").count(), 0);
  await find("#export-format").selectOption("glb");
  assert(await find("#export-refinement").isDisabled());
  if (slot) {
    await refine.check();
    if (faces) await faceControl.check();
    await find("#export-quality").selectOption("fast");
    await find("#export-selected").click();
    await find("#export-result")
      .getByText(/Local slot refinement requires/)
      .waitFor();
    await find("#export-boolean").click();
    const link = find("#export-download");
    await link.waitFor({ state: "visible", timeout: 120000 });
    await find(".prepared-export > details > summary").click();
    assert.match(await find("#export-summary").innerText(), /Local slot sampling.*0\.0348/);
    if (faces)
      assert.match(await find("#export-summary").innerText(), /Both wall faces sampled along Z/);
    const bytes = await download(link);
    const { scene } = await readGlb(Uint8Array.from(bytes).buffer);
    scene.scale.setScalar(1000);
    scene.updateMatrixWorld(true);
    const meshes = [];
    scene.traverse((obj) => {
      if (obj.isMesh) meshes.push(obj);
    });
    assert.equal(meshes.length, 1);
    const { geometry: g, matrixWorld } = meshes[0];
    assert(!g.index);
    const check = await validatePrintMesh(g.getAttribute("position").array);
    assert.equal(check.components, 1);
    assert.equal(
      check.boundaryEdges +
        check.nonManifoldEdges +
        check.inconsistentEdges +
        check.degenerateTriangles +
        check.invertedComponents,
      0,
    );
    assert.equal(g.getAttribute("color").count, check.triangles * 3);
    g.applyMatrix4(matrixWorld);
    g.computeBoundingBox();
    const dimensions = g.boundingBox.getSize(new Vector3()).toArray();
    assert(dimensions.every((v, i) => Math.abs(v - report.downloads[0].dimensions[i]) < 0.001));
    report.downloads.push({
      slot: inspectSlot(
        g.getAttribute("position").array,
        g.boundingBox.getCenter(new Vector3()),
        true,
        offsetMM,
      ),
      triangles: check.triangles,
      dimensions,
      sha: createHash("sha256").update(bytes).digest("hex"),
    });
    if (faces) for (const download of report.downloads) verifySlotFaces(download.slot);
    g.dispose();
    meshes[0].material.dispose();
    await refine.uncheck();
    assert(!(await link.isVisible()));
  }
  assert.equal(await find("#history-info").textContent(), history);
  assert.deepEqual(await readFile(native), original);
  assert.deepEqual(errors, []);
  await writeFile(out + "/browser.json", JSON.stringify(report, null, 2));
  console.log(report);
} finally {
  clearInterval(sampler);
  await browser?.close();
  server.kill();
}
