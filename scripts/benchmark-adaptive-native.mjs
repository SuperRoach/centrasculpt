// Run sequentially with --expose-gc. Generated, disposable inputs only.
import "./compile-core.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { AdaptiveDetail, detailBox } from "../work/test-build/adaptive-detail.mjs";
import { newClayVolume } from "../work/test-build/clay-volume.mjs";
import { ExportBudget } from "../work/test-build/export-budget.mjs";
import { exportAdmission } from "../work/test-build/export-mesh.mjs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { openSculptProject, saveSculptProject } from "../work/test-build/project.mjs";
import { encodeManualProject, RecoveryMemoryError } from "../work/test-build/project-snapshot.mjs";
import { rebuildProjectMeshes } from "../work/test-build/project-staging.mjs";
import { encodeRecovery } from "../work/test-build/recovery-client.mjs";
import { SparseSDFVolume } from "../work/test-build/sparse-sdf.mjs";
import { RecoveryBrowserWorker } from "./fixtures/node-recovery-worker.mjs";
import { fillSpheres } from "./fixtures/sculpt-capacity.mjs";

const settings = {
  mode: "add",
  radius: 0.22,
  strength: 0.8,
  hardness: 0.6,
  camera: { position: [2, 2, 3], target: [0, 0, 0] },
};
const pause = async () => {};
globalThis.Worker = RecoveryBrowserWorker;
function hash(p) {
  const h = createHash("sha256");
  for (const { geometry: g } of p.parts)
    if (g) {
      for (const a of Object.values(g.attributes)) h.update(a.array);
      if (g.index) h.update(g.index.array);
    }
  return h.digest("hex");
}
async function run(width, factor, budget, radius) {
  const limit = budget * 1024 ** 2;
  const v = radius ? new SparseSDFVolume(192) : newClayVolume(64);
  if (radius) fillSpheres(v, radius);
  const e = new IndependentLayers(createBaseProject(v, structuredClone(settings)));
  e.growthLimits = { maxTransientBytes: limit };
  const sourceBytes = e.trackedBytes,
    base = saveSculptProject(e.project).byteLength;
  const point = radius
    ? { x: v.coordinate(95.5), y: v.coordinate(95.5), z: v.coordinate(95.5 + radius) }
    : { x: 0, y: 0, z: 0.85 };
  const box = detailBox(v, point, width);
  const p = (await AdaptiveDetail.create(e, box, factor, { pause })).attach();
  const releaseMs = [];
  for (const dx of [-2, 2]) {
    p.begin();
    for (let i = 0; i < 3; i++)
      assert(
        p.dab(
          { ...point, x: point.x + dx * p.fine.step },
          1.7 * p.fine.step,
          "subtract",
          0.45 * p.fine.step,
        ),
      );
    const start = performance.now();
    assert(p.commit());
    releaseMs.push(performance.now() - start);
  }
  const expected = hash(p);
  const active = e.trackedBytes;
  const result = {
    width,
    factor,
    budget,
    base,
    sourceBytes,
    baseTriangles: e.active.triangles,
    combined: p.triangles,
    active,
    projectedPeak: Math.max(p.peak, p.transferPeak),
    priorCompanion: 96 + 4 * (width * factor + 1) ** 3,
    overrides: e.active.layer.adaptive.words.length / 2,
    releaseMs,
  };
  assert(result.projectedPeak <= limit);
  async function recover() {
    const tracked = e.trackedBytes;
    try {
      const record = await encodeRecovery(
        e,
        settings,
        undefined,
        undefined,
        new AbortController().signal,
        () => true,
      );
      assert(tracked + record.temporaryBytes <= limit);
      assert.deepEqual(record.data, saveSculptProject(e.project));
      return {
        estimate: tracked + record.temporaryBytes,
        copyMs: record.copyMs,
        encodeMs: record.milliseconds,
      };
    } catch (error) {
      if (!(error instanceof RecoveryMemoryError)) throw error;
      return "pressure";
    } finally {
      assert.equal(e.backgroundBytes, 0);
    }
  }
  result.openRecovery = await recover();
  p.dispose();
  result.closed = e.trackedBytes;
  result.displayBytes = e.active.adaptiveSurface.ownedBytes;
  assert.equal(hash(e.active.adaptiveSurface), expected);
  assert(result.closed <= limit);
  const sources = e.exportSources("selected", false);
  for (const format of ["glb", "stl"]) {
    const memory = new ExportBudget("fast", "auto");
    const available = memory.encoderBytes(sources, format, () => result.closed);
    const admission = exportAdmission(sources, "fast", available, format);
    result[format === "glb" ? "autoGLBMiB" : "autoSTLMiB"] = memory.limit / 1024 ** 2;
    assert.equal(admission.corners, 3 * result.combined);
    result[format === "glb" ? "fastExportMiB" : "fastSTLMiB"] =
      (admission.estimatedBytes + result.closed) / 1024 ** 2;
  }
  result.closedRecovery = await recover();
  if (budget === 256 || !radius) assert.notEqual(result.closedRecovery, "pressure");
  const start = performance.now();
  const data = encodeManualProject(e, settings, undefined, undefined);
  result.bytes = data.byteLength;
  result.manualMs = performance.now() - start;
  result.added = data.byteLength - base;
  e.dispose();
  const now = performance.now();
  const opened = openSculptProject(data);
  result.decodeMs = performance.now() - now;
  const r = new IndependentLayers(opened, undefined, true);
  r.growthLimits = { maxTransientBytes: limit };
  const reloadStart = performance.now();
  result.reopenPeak = 0;
  await rebuildProjectMeshes(
    r,
    () => assert(r.trackedBytes <= limit),
    undefined,
    (peak) => {
      assert(peak <= limit);
      result.reopenPeak = Math.max(result.reopenPeak, peak);
    },
  );
  result.reopenMs = performance.now() - reloadStart;
  assert.equal(hash(r.active.adaptiveSurface), expected);
  assert.equal(r.active.displayTriangles, result.combined);
  const d = opened.activeLayer.adaptive;
  const restored = (await AdaptiveDetail.create(r, d.box, d.factor, { pause })).attach();
  result.resumePeak = Math.max(restored.peak, restored.transferPeak);
  assert(result.resumePeak <= limit);
  assert.equal(hash(restored), expected);
  assert.deepEqual(saveSculptProject(opened), data);
  restored.dispose();
  r.dispose();
  console.log(JSON.stringify(result));
}
for (const args of [
  [8, 16, 64],
  [10, 16, 64],
  [20, 8, 64],
  [24, 4, 64, 19],
  [6, 4, 64, 22.1976318359375],
  [6, 4, 256, 22.1976318359375],
]) {
  global.gc?.();
  await run(...args);
}
