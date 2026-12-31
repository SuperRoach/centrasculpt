// Run after npm run build. Generated native projects and disposable Chromium contexts only.
import "./compile-core.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { AdaptiveDetail, detailBox } from "../work/test-build/adaptive-detail.mjs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { saveSculptProject } from "../work/test-build/project.mjs";
import { sculptPaint } from "../work/test-build/sculpt-paint.mjs";
import { SparseSDFVolume } from "../work/test-build/sparse-sdf.mjs";
import { readGlb } from "./fixtures/export-node.mjs";
import { fillSpheres, fillThreeAndHalfMillion } from "./fixtures/sculpt-capacity.mjs";

// Pass --presets for the cross-preset comparison on a single generated native project.
const comparePresets = process.argv.includes("--presets");
// Fixtures have identity transforms. Expand each indexed chunk in drawing order.
// Hash all the float32 positions in model space and in the centred STL millimetre frame.
function expected(editor) {
  const [source] = editor.exportSources("selected", true);
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  for (const c of source.chunks)
    for (let i = 0; i < c.positions.length; i++) {
      lo[i % 3] = Math.min(lo[i % 3], c.positions[i]);
      hi[i % 3] = Math.max(hi[i % 3], c.positions[i]);
    }
  const colours = source.chunks.some((c) => c.colours) ? createHash("sha256") : undefined,
    glb = createHash("sha256"),
    stl = createHash("sha256");
  const centre = lo.map((v, i) => (v + hi[i]) / 2);
  const mm = editor.display.precision.millimetresPerUnit;
  for (const c of source.chunks) {
    const p = new Float32Array((c.indices?.length ?? c.positions.length / 3) * 3);
    const rgb = colours ? new Float32Array(p.length) : undefined;
    for (let i = 0; i < p.length; i += 3) {
      const offset = (c.indices?.[i / 3] ?? i / 3) * 3;
      for (let k = 0; k < 3; k++) {
        p[i + k] = c.positions[offset + k];
        if (rgb) rgb[i + k] = c.colours[offset + k];
      }
    }
    if (rgb) colours.update(rgb);
    glb.update(p);
    for (let i = 0; i < p.length; i++) p[i] = (p[i] - centre[i % 3]) * mm;
    stl.update(p);
  }
  return { glb: glb.digest("hex"), stl: stl.digest("hex"), colours: colours?.digest("hex") };
}
async function fixture(adaptive, triangles) {
  const v = new SparseSDFVolume(comparePresets ? 128 : adaptive ? 192 : 109),
    radius = 22.1976318359375;
  if (comparePresets) fillSpheres(v, 20);
  else if (adaptive) fillSpheres(v, radius);
  else if (triangles === 3_500_000) {
    fillThreeAndHalfMillion(v);
    // A painted layer forces a full GLB colour attribute. Vary the colour
    // locally to check interpolation and index expansion in the worker.
    const [red, green, , coverage] = sculptPaint(v).channels;
    const sample = v.index(1, 1, 1);
    coverage.write(sample, 1);
    red.write(sample, 0.25);
    green.write(sample, 1);
  }
  // Each isolated interior sample creates 24 triangles.
  else
    for (let i = 0; i < triangles / 24; i++)
      v.writeVoxel(
        v.index(2 * (i % 40) + 1, 2 * (Math.floor(i / 40) % 40) + 1, 2 * Math.floor(i / 1600) + 1),
        -0.1,
      );
  const e = new IndependentLayers(
    createBaseProject(v, {
      mode: "add",
      radius: 0.22,
      strength: 0.8,
      hardness: 0.6,
      camera: { position: [2, 2, 3], target: [0, 0, 0] },
    }),
  );

  try {
    if (adaptive) {
      e.growthLimits = { maxTransientBytes: 64 * 1024 ** 2 };
      const q = { x: v.coordinate(95.5), y: v.coordinate(95.5), z: v.coordinate(95.5 + radius) };
      const p = (
        await AdaptiveDetail.create(e, detailBox(v, q, 6), 4, { pause: async () => {} })
      ).attach();
      for (const dx of [-2, 2]) {
        p.begin();
        for (let i = 0; i < 3; i++)
          assert(
            p.dab(
              { ...q, x: q.x + dx * p.fine.step },
              p.fine.step * 1.7,
              "subtract",
              p.fine.step * 0.45,
            ),
          );
        p.commit();
      }
      p.dispose();
    }
    assert.equal(e.active.displayTriangles, triangles);
    return { triangles, hashes: expected(e), buffer: Buffer.from(saveSculptProject(e.project)) };
  } finally {
    e.dispose();
  }
}
async function verify(bytes, format, triangles, hashes) {
  const hash = createHash("sha256");
  if (format === "glb") {
    const { scene } = await readGlb(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    );
    const colours = hashes.colours ? createHash("sha256") : undefined;
    let count = 0;
    scene.traverse((m) => {
      if (!m.isMesh) return;
      assert(!m.geometry.index);
      count += m.geometry.attributes.position.count / 3;
      hash.update(m.geometry.attributes.position.array);
      if (colours) colours.update(m.geometry.attributes.color.array);
    });
    assert.equal(count, triangles);
    assert.equal(colours?.digest("hex"), hashes.colours);
  } else {
    assert.equal(bytes.readUInt32LE(80), triangles);
    assert.equal(bytes.length, 84 + triangles * 50);
    const batch = Buffer.alloc(4096 * 36);
    for (let start = 0; start < triangles; start += 4096) {
      const n = Math.min(4096, triangles - start);
      for (let i = 0; i < n; i++) {
        const pos = 96 + 50 * (start + i);
        bytes.copy(batch, 36 * i, pos, pos + 36);
      }
      hash.update(batch.subarray(0, n * 36));
    }
  }
  const digest = hash.digest("hex");
  assert.equal(digest, hashes[format]);
  return digest;
}
const port = process.env.EXPORT_SMOKE_PORT ?? "5433";
const url = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, [
  "node_modules/vite/bin/vite.js",
  "preview",
  "--host",
  "127.0.0.1",
  "--port",
  port,
  "--strictPort",
]);
let browser, page;
try {
  await new Promise((resolve, reject) => {
    server.stdout.on("data", (s) => {
      if (s.toString().includes(url)) resolve();
    });
    server.on("error", reject);
    server.on("exit", () => reject(Error("server unavailable")));
  });
  browser = await chromium.launch({
    channel: process.argv.includes("--full-chromium") ? "chromium" : undefined,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
  });
  for (const triangles of comparePresets ? [361_728] : [730_008, 1_498_668, 3_500_000]) {
    const adaptive = triangles === 1_498_668,
      medium = triangles === 730_008;
    const { hashes, buffer } = await fixture(adaptive, triangles);
    console.log({ triangles, nativeBytes: buffer.length, colours: hashes.colours });
    if (triangles === 3_500_000) assert(hashes.colours);
    page = await browser.newPage({ viewport: { width: 1280, height: 850 }, locale: "en-US" });
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.setDefaultTimeout(120000);
    const loc = (s) => page.locator(s);
    await page.goto(url);
    await loc("#project-file").setInputFiles({
      name: "Fast capacity.form",
      mimeType: "application/octet-stream",
      buffer,
    });
    await loc('[data-library-action="library:open"]').click();
    await loc("#project-message")
      .filter({ hasText: /^Opened / })
      .waitFor();
    const exact = async () =>
      assert(
        (await loc("#mesh-info").textContent()).includes(
          triangles.toLocaleString("en-US") + " TRIANGLES",
        ),
      );
    await exact();
    if (adaptive) {
      await page.keyboard.press("b");
      await loc("#resolution-tools > summary").click();
      await loc("#adaptive-detail").click();
      await loc("#patch-message").filter({ hasText: "Detail loaded" }).waitFor();
      await loc("#patch-close").click();
      await exact();
    }
    await loc("#open-export").click();
    await loc("#export-advanced").evaluate((el) => {
      el.open = true;
    });
    const memory = loc("#export-memory");
    const quality = loc("#export-quality");
    assert.equal(await quality.inputValue(), "high");
    await quality.selectOption("fast");
    assert.equal(await memory.inputValue(), "auto");
    assert.match(await loc("#export-quality-note").textContent(), /3,500,000.*Auto.*1024 MiB/);
    const run = () => loc("#export-selected").click();
    const link = loc("#export-download");
    const downloadBytes = async () => {
      const [download] = await Promise.all([page.waitForEvent("download"), link.click()]);
      const bytes = await readFile(await download.path());
      await download.delete();
      return bytes;
    };
    if (!comparePresets && !medium) {
      // Check the prepared input ceiling in GLB. High STL can first simplify flat regions.
      await loc("#export-format").selectOption("glb");
      const [preset, cap] = adaptive ? ["high", 1_200_000] : ["standard", 2_000_000];
      await quality.selectOption(preset);
      assert.equal(await memory.inputValue(), "auto");
      await run();
      await loc("#export-result [role=alert]")
        .filter({ hasText: `limit ${cap}` })
        .waitFor();
      assert(!(await link.getAttribute("href")));
      await quality.selectOption("fast");
    }
    // Use the same mesh for all presets. A fixed limit must survive a quality change.
    for (const preset of comparePresets ? ["standard", "high", "fast"] : ["fast"]) {
      await quality.selectOption(preset);
      const cap = { fast: "3,500,000", standard: "2,000,000", high: "1,200,000" }[preset];
      assert((await loc("#export-quality-note").textContent()).includes(cap));
      for (const format of ["stl", "glb"]) {
        await loc("#export-format").selectOption(format);
        // Each format remembers its own quality, including the default High STL.
        await quality.selectOption(preset);
        assert.equal(await memory.inputValue(), "auto");
        const expectedMiB = comparePresets
          ? { fast: 256, standard: 256, high: 384 }[preset]
          : medium
            ? 256
            : adaptive
              ? 384
              : 768;
        const low = comparePresets
          ? preset === "high"
            ? "256"
            : undefined
          : medium
            ? undefined
            : adaptive
              ? "256"
              : "384";
        if (adaptive && format === "stl") {
          await run();
          await loc("#export-result")
            .filter({ hasText: /Indexing exact STL vertices|Indexing STL continuity/ })
            .waitFor();
          await loc("#cancel-export").click();
          await loc("#export-result")
            .filter({ hasText: /cancelled by request/i })
            .waitFor();
          assert(!(await link.getAttribute("href")));
          console.log("PASS cancellation during topology validation");
        }
        await run();
        await page.waitForFunction(
          () =>
            document.querySelector("#export-download")?.getAttribute("href") ||
            document.querySelector("#export-result [role=alert]")?.textContent,
        );
        const result = await loc("#export-result").textContent();
        assert(await link.isVisible(), result);
        if (format === "stl") {
          assert.match(result, /Open edges: 0 · Non-manifold edges: 0 · Winding conflicts: 0/);
          assert.match(result, /Degenerate triangles: 0 · Inward surfaces: 0/);
        }
        const profile = JSON.parse(
          (await loc("#export-result pre:not([role])").textContent()).split("\nBlob /")[0],
        );
        assert.equal(profile.backend, "worker");
        assert.equal(profile.memoryBudgetBytes, expectedMiB * 1024 ** 2);
        assert.equal(profile.automaticMemory, true);
        assert.equal(await memory.inputValue(), "auto");
        assert(result.includes(`Auto memory ${expectedMiB} MiB`));
        assert.equal(profile.quality, preset);
        const bytes = await downloadBytes();
        const sha256 =
          preset === "fast"
            ? await verify(bytes, format, triangles, hashes)
            : createHash("sha256").update(bytes).digest("hex");
        if (preset !== "fast") {
          // A manual 768 MiB export should produce exactly the same bytes.
          await memory.selectOption("768");
          await run();
          await link.waitFor({ state: "visible" });
          assert(
            bytes.equals(await downloadBytes()),
            `${preset} ${format} output differs with Auto`,
          );
          assert((await loc("#export-summary").textContent()).includes("Memory 768 MiB"));
          await memory.selectOption("auto");
        }
        console.log({
          preset,
          format,
          triangles,
          sha256,
          automaticMiB: expectedMiB,
          bytes: bytes.length,
          encoderBytes: profile.encoderAdmissionBytes,
          ms: profile.encodingWallMs,
        });
        if (low) {
          await memory.selectOption(low);
          await quality.selectOption(preset === "fast" ? "high" : "fast");
          await quality.selectOption(preset);
          assert.equal(await memory.inputValue(), low);
          assert(!(await link.getAttribute("href")));
          await run();
          await loc("#export-result [role=alert]")
            .filter({ hasText: /Not enough memory/ })
            .waitFor();
          assert.equal(await memory.inputValue(), low);
          assert(!(await link.getAttribute("href")));
          await memory.selectOption("auto");
          console.log("PASS fixed memory refusal", format, low);
        }
      }
    }
    await loc("#close-export").click();
    await exact();
    assert.deepEqual(errors, []);
    await page.close();
    page = undefined;
  }
  console.log(
    comparePresets ? "PASS automatic memory across all presets" : "PASS Fast export capacity",
  );
} catch (err) {
  if (page)
    console.error(
      await page
        .locator("#project-message, #mesh-info, #patch-message, #export-result")
        .allTextContents()
        .catch(() => []),
    );
  throw err;
} finally {
  await browser?.close();
  server.kill();
}
