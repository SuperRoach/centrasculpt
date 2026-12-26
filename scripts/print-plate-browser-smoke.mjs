// Build first. This test creates its own parametric project and uses only an
// isolated Chromium profile. No slicer, printer or personal file is involved.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { preview } from "vite";
import { createHeadlessEditor } from "./headless-enclosure.mjs";

const { DEFAULT_ENCLOSURE } = await import("../work/test-build/enclosure-recipe.mjs");
const { saveSculptProject } = await import("../work/test-build/project.mjs");

async function fixture() {
  const { layers, api } = createHeadlessEditor();
  try {
    const result = await api.enclosure.create(
      {
        ...DEFAULT_ENCLOSURE,
        name: "Controls",
        innerWidthMm: 36,
        innerDepthMm: 24,
        innerHeightMm: 10,
        wallThicknessMm: 2,
        floorThicknessMm: 2,
        cornerRadiusMm: 0,
        lid: { ...DEFAULT_ENCLOSURE.lid, clearanceMm: 0.3, thicknessMm: 2, lipDepthMm: 3 },
      },
      { expectedRevision: api.revision },
    );
    assert(result.ok, JSON.stringify(result));
    return Buffer.from(saveSculptProject(layers.project));
  } finally {
    layers.dispose();
  }
}

// Parse the actual package independently of the packing and orientation code.
// 3MF applies a row-vector transform in build space with +Z above the bed.
function inspectModel(xml) {
  const dom = new DOMParser().parseFromString(xml, "application/xml");
  if (dom.querySelector("parsererror") || dom.documentElement.getAttribute("unit") !== "millimeter")
    throw Error("Expected a millimetre 3MF Core model.");
  const objects = [...dom.querySelectorAll("resources > object")];
  const items = [...dom.querySelectorAll("build > item")];
  if (objects.length !== 2 || items.length !== 2)
    throw Error("Expected two separate printable objects.");
  return items.map((item) => {
    const object = objects.find((o) => o.id === item.getAttribute("objectid"));
    const m = item.getAttribute("transform").trim().split(/\s+/).map(Number);
    if (m.length !== 12 || !m.every(Number.isFinite)) throw Error("Invalid build transform.");
    const min = [Infinity, Infinity, Infinity],
      max = [-Infinity, -Infinity, -Infinity];
    const positions = [...object.querySelectorAll("mesh > vertices > vertex")].map((vertex) => {
      const [x, y, z] = ["x", "y", "z"].map((axis) => Number(vertex.getAttribute(axis)));
      return min.map((_, i) => {
        const value = x * m[i] + y * m[i + 3] + z * m[i + 6] + m[i + 9];
        min[i] = Math.min(min[i], value);
        max[i] = Math.max(max[i], value);
        return value;
      });
    });
    let contact = 0;
    for (const face of object.querySelectorAll("mesh > triangles > triangle")) {
      const [a, b, c] = ["v1", "v2", "v3"].map(
        (attr) => positions[Number(face.getAttribute(attr))],
      );
      if (Math.max(a[2], b[2], c[2]) < 0.002)
        contact += Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;
    }
    const determinant =
      m[0] * (m[4] * m[8] - m[5] * m[7]) -
      m[1] * (m[3] * m[8] - m[5] * m[6]) +
      m[2] * (m[3] * m[7] - m[4] * m[6]);
    return { name: object.getAttribute("name"), min, max, contact, upZ: m[5], determinant };
  });
}

async function download(link) {
  const [file] = await Promise.all([link.page().waitForEvent("download"), link.click()]);
  return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) };
}

async function verifyPlate(page, uprightLid = false) {
  const bed = await page
    .locator("#print-plate input")
    .evaluateAll((inputs) => inputs.map((input) => input.valueAsNumber));
  const { name, bytes } = await download(page.locator("#plate-download"));
  assert.match(name, /\.3mf$/i);
  const files = unzipSync(bytes);
  const model = files["3D/3dmodel.model"];
  assert(model);
  const parts = await page.evaluate(inspectModel, strFromU8(model));
  assert.deepEqual(parts.map((part) => part.name).sort(), ["Controls Base", "Controls Lid"]);
  for (const { name, min, max, upZ, contact, determinant } of parts) {
    const lid = name === "Controls Lid";
    assert(Math.abs(determinant - 1) < 1e-5, "Rotation must preserve scale and winding");
    assert(
      Math.abs(upZ - (lid && !uprightLid ? -1 : 1)) < 1e-5,
      `Unexpected orientation for ${name}`,
    );
    assert(Math.abs(min[2]) < 0.001, "A part is floating or below the plate");
    assert(Math.abs(max[2] - (lid ? 5 : 12)) < 0.01, `Unexpected printed height for ${name}`);
    const [width, depth] = [max[0] - min[0], max[1] - min[1]].sort((a, b) => b - a);
    assert(
      Math.abs(width - 40) < 0.01 && Math.abs(depth - 28) < 0.01,
      `Wrong footprint for ${name}`,
    );
    for (const axis of [0, 1])
      assert(min[axis] >= 4.999 && max[axis] <= bed[axis] - 4.999, "Outside margin");
    // The automatic orientation should seat the entire outside face on
    // the bed. An upright lid instead rests on the narrow friction lip.
    const fraction = contact / (width * depth);
    if (lid && uprightLid) assert(fraction > 0 && fraction < 0.4, "Lid should rest on its lip");
    else assert(fraction > 0.8, `Missing broad contact face for ${name}`);
  }
  const [a, b] = parts;
  assert(
    [0, 1].some((k) => Math.max(a.min[k] - b.max[k], b.min[k] - a.max[k]) >= 5.999),
    "Missing part clearance",
  );
  if (!uprightLid) {
    await mkdir("work/pwa", { recursive: true });
    await writeFile("work/pwa/enclosure-plate.3mf", bytes);
    await page.setViewportSize({ width: 1366, height: 1400 });
    await page.locator("#print-plate").screenshot({ path: "work/pwa/plate.png" });
    await page.setViewportSize({ width: 1366, height: 900 });
  }
  return parts.findIndex((part) => part.name === "Controls Lid");
}

const base = process.env.CENTRA_PAGES_BASE || "/";
const server = await preview({
  base,
  build: { outDir: process.env.PWA_OUT_DIR || "dist" },
  preview: { host: "127.0.0.1", port: 5343, strictPort: true },
});
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE });
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`http://127.0.0.1:5343${base}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(
    () => document.querySelector("#offline-status")?.textContent === "Ready offline",
  );
  await context.setOffline(true);
  const navigation = await page.reload({ waitUntil: "domcontentloaded" });
  assert(navigation.fromServiceWorker());
  await page.waitForSelector("#project-menu-toggle");
  await page.evaluate(
    (encoded) => {
      const transfer = new DataTransfer();
      transfer.items.add(
        new File([Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))], "Controls.form"),
      );
      document.body.dispatchEvent(
        new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }),
      );
    },
    (await fixture()).toString("base64"),
  );
  await page.waitForFunction(() => document.title === "Controls.form — Pliant");
  const history = await page.textContent("#history-info");
  const snapshot = async () => {
    await page.click("#project-menu-toggle");
    return (await download(page.locator('[data-project-menu="download-current"]'))).bytes;
  };
  const before = await snapshot();
  await page.click("#open-export");
  await page.selectOption("#export-quality", "high");
  await page.selectOption("#export-format", "3mf");
  await page.click("#export");
  const ready = async (previous = null) => {
    try {
      await page.waitForFunction(
        (old) => {
          const url = document.querySelector("#plate-download")?.getAttribute("href");
          return url && url !== old;
        },
        previous,
        { timeout: 180000 },
      );
    } catch (error) {
      console.error(await page.locator("#export-dialog").textContent(), errors);
      throw error;
    }
  };
  await ready();
  const options = page.locator("#plate-orientations select");
  assert.deepEqual(await options.evaluateAll((controls) => controls.map((c) => c.value)), [
    "auto",
    "auto",
  ]);
  assert(await page.locator("#print-plate canvas").isVisible());
  assert.match(await page.textContent("#plate-status"), /2 separate parts/);
  const lidIndex = await verifyPlate(page);
  assert.match(
    await options.nth(lidIndex).locator("option:checked").textContent(),
    /lid exterior down/i,
  );
  assert.match(
    await options
      .nth(1 - lidIndex)
      .locator("option:checked")
      .textContent(),
    /base upright/i,
  );
  const profiles = page.locator("#manufacturing-profiles");
  const checks = page.locator(".plate-check");
  const target = profiles.getByLabel("Object or part");
  const buildAxis = profiles.getByLabel("Build direction");
  const report = profiles.getByRole("region", { name: "Manufacturing results" });
  await checks.nth(lidIndex).click();
  await profiles.getByRole("status").filter({ hasText: "3MF build direction -Y" }).waitFor();
  assert.equal(await target.locator("option:checked").textContent(), "Controls Lid");
  assert.equal(await buildAxis.inputValue(), "-Y");
  assert.equal(await report.textContent(), "");
  await profiles.getByRole("button", { name: "Inspect model" }).click();
  await profiles
    .getByRole("status")
    .filter({ hasText: "Sampled at 1:1" })
    .waitFor({ timeout: 120000 });
  assert((await report.textContent()).length > 0);
  const old = await page.getAttribute("#plate-download", "href");
  await options.nth(lidIndex).selectOption("upright");
  assert.equal(await report.textContent(), "");
  assert.equal(await buildAxis.inputValue(), "+Y");
  await profiles.getByRole("status").filter({ hasText: "orientation changed" }).waitFor();
  await ready(old);
  await page
    .locator(".plate-part")
    .nth(lidIndex)
    .getByText(/out of date/)
    .waitFor();
  await checks.nth(1 - lidIndex).click();
  assert.equal(await target.locator("option:checked").textContent(), "Controls Base");
  assert.equal(await buildAxis.inputValue(), "+Y");
  assert.equal(await report.textContent(), "");
  await verifyPlate(page, true);
  for (const field of ["#plate-width", "#plate-depth"]) {
    await page.fill(field, "50");
    await page.locator(field).blur();
  }
  await page.waitForFunction(
    () =>
      !document.querySelector("#plate-download[href]") &&
      /fit|too small|larger/i.test(document.querySelector("#plate-status")?.textContent ?? ""),
  );
  // A narrow bed now just fits two quarter-turned parts. Changes made
  // during the failed layout must still be reflected in the download.
  await page.fill("#plate-width", "80");
  await ready();
  await verifyPlate(page, true);
  await page.selectOption("#export-format", "stl");
  assert.equal(await page.locator("#plate-download[href]").count(), 0);
  await page.click("#close-export");
  assert.equal(await page.textContent("#history-info"), history);
  assert.deepEqual(await snapshot(), before, "Export must preserve the editable native project");
  assert.deepEqual(errors, []);
  console.log(
    "Offline enclosure plate, upright base, flipped lid, manual override, bed limits and native preservation passed.",
  );
} finally {
  await browser?.close();
  await server.close();
}
