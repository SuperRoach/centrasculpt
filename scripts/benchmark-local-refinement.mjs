// Unstitched negative control, followed by the editable adaptive path.
import "./compile-core.mjs";
import assert from "node:assert/strict";
import { Mesh, MeshBasicMaterial, Raycaster, Vector3 } from "three";
import { AdaptiveDetail, detailBox } from "../work/test-build/adaptive-detail.mjs";
import { newClayVolume } from "../work/test-build/clay-volume.mjs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { extractRegion } from "../work/test-build/mesh-extraction.mjs";
import { refineSparse } from "../work/test-build/resolution.mjs";
import { sculptMask } from "../work/test-build/sculpt-mask.mjs";
import { sculptPaint } from "../work/test-build/sculpt-paint.mjs";
import { SparseSDFVolume } from "../work/test-build/sparse-sdf.mjs";
import { auditDetail } from "./fixtures/adaptive-audit.mjs";
import { fillSpheres } from "./fixtures/sculpt-capacity.mjs";

const source = newClayVolume(64);
const coarse = { min: [24, 24, 40], max: [40, 40, 56] };
const fine = { min: coarse.min.map((n) => 2 * n), max: coarse.max.map((n) => 2 * n) };
const channels = (v) => [sculptMask(v), ...sculptPaint(v).channels];
for (const [i, c] of channels(source).entries()) c.write(source.index(31, 31, 48), (i + 1) / 6);
const each = (bounds, visit) => {
  for (let z = bounds.min[2]; z <= bounds.max[2]; z++)
    for (let y = bounds.min[1]; y <= bounds.max[1]; y++)
      for (let x = bounds.min[0]; x <= bounds.max[0]; x++) visit(x, y, z);
};
async function study(local, budget = 16 * 1024 ** 2, signal) {
  let bytes = 0;
  const reserve = (n) => {
    if (signal?.aborted) throw Error("Cancelled");
    bytes += n;
    if (bytes > budget) throw Error("Tile budget exceeded");
  };
  const t = performance.now();
  let v = source;
  if (local) {
    v = new SparseSDFVolume(source.resolution, source.extent);
    v.admitAllocation = reserve;
    const input = channels(source),
      output = channels(v);
    // Keep the global lattice. Copy only a two-coarse-sample halo past
    // the patch so that fine gradients see the original neighbourhood.
    each({ min: coarse.min.map((n) => n - 2), max: coarse.max.map((n) => n + 2) }, (x, y, z) => {
      const id = source.index(x, y, z);
      v.writeVoxel(id, source.readVoxel(id));
      for (let i = 0; i < input.length; i++) output[i].write(id, input[i].read(id), reserve);
    });
    v.admitAllocation = undefined;
  }
  const target = await refineSparse(v, reserve, async () => reserve(0));
  return {
    target,
    report: { local, bytes, ms: performance.now() - t, pages: target.allocatedPages },
  };
}
const full = await study(false),
  tile = await study(true);
const a = channels(full.target),
  b = channels(tile.target);
each(fine, (x, y, z) => {
  const id = tile.target.index(x, y, z);
  assert.equal(full.target.readVoxel(id), tile.target.readVoxel(id));
  if (!((x | y | z) & 1))
    assert.equal(tile.target.readVoxel(id), source.readVoxel(source.index(x / 2, y / 2, z / 2)));
  for (let i = 0; i < a.length; i++) assert.equal(a[i].read(id), b[i].read(id));
});
const before = extractRegion(tile.target, fine);
assert.deepEqual(before, extractRegion(full.target, fine));
for (const v of [tile.target, full.target])
  assert(v.brush({ x: 0, y: 0, z: 0.85 }, 0.07, "subtract", 0.025, undefined, 0.6));
const after = extractRegion(tile.target, fine);
assert.notDeepEqual(after.positions, before.positions);
assert.deepEqual(after, extractRegion(full.target, fine));
// A nonmatching vertex set on the X cut needs transition cells or a
// shared boundary triangulation before mixing coarse and fine chunks.
function boundary(volume, bounds, mesh) {
  const plane = volume.coordinate(bounds.min[0], 0),
    keys = new Set();
  for (let i = 0; i < mesh.positions.length; i += 3)
    if (Math.abs(mesh.positions[i] - plane) < 1e-9)
      keys.add(
        mesh.positions
          .slice(i + 1, i + 3)
          .map(Math.fround)
          .join(","),
      );
  return keys;
}
const parent = boundary(source, coarse, extractRegion(source, coarse));
const child = boundary(tile.target, fine, after);
assert(parent.size && child.size);
const extra = [...child].filter((p) => !parent.has(p)).length;
assert(extra > 0);
await assert.rejects(study(true, 1024), /budget/);
await assert.rejects(study(true, undefined, AbortSignal.abort()), /Cancelled/);
console.log(
  JSON.stringify({
    full: full.report,
    tile: tile.report,
    triangles: after.positions.length / 9,
    coarseBoundary: parent.size,
    fineBoundary: child.size,
    unstitchedUnmatched: extra,
  }),
);

// Compare actual mixed meshes and editable samples under the unchanged guards.
// The seam audit's maps live in the test harness, outside editor accounting.
const settings = {
  mode: "add",
  radius: 0.22,
  strength: 0.8,
  hardness: 0.6,
  camera: { position: [2, 2, 3], target: [0, 0, 0] },
};
const make = (v) => new IndependentLayers(createBaseProject(v, structuredClone(settings)));
const MiB = 1024 ** 2;
const uniform = make(newClayVolume(64));
const mm = uniform.display.precision.millimetresPerUnit;
const starter = uniform.sparseDiagnostics();
const t = performance.now();
await uniform.refineActive();
console.log(
  JSON.stringify({
    case: "uniform",
    starterBytes: starter.trackedBytes,
    starterTriangles: starter.publishedTriangles,
    ms: performance.now() - t,
    stepMm: uniform.active.volume.step * mm,
    tracked: uniform.sparseDiagnostics().trackedBytes,
    triangles: uniform.active.triangles,
    aggregate: uniform.sparseDiagnostics().publishedTriangles,
  }),
);
uniform.dispose();

function probe(p, point) {
  const h = p.fine.step;
  const ray = new Raycaster(new Vector3(0, 0, 2), new Vector3(0, 0, -1)),
    mat = new MeshBasicMaterial();
  const heights = () => {
    const meshes = p.parts.filter((s) => s.geometry).map((s) => new Mesh(s.geometry, mat));
    return [-2, 0, 2].map((offset) => {
      ray.ray.origin.set(point.x + offset * h, point.y, point.z + 2 * p.source.step);
      return ray.intersectObjects(meshes, false)[0].point.z;
    });
  };
  const z = heights();
  const marks = [-2, 2].map((offset, i) => ({ x: point.x + offset * h, y: point.y, z: z[2 * i] }));
  const times = [];
  for (const mark of marks) {
    p.begin();
    for (let i = 0; i < 3; i++) {
      const start = performance.now();
      assert(p.dab(mark, 1.7 * h, "subtract", 0.45 * h));
      times.push(performance.now() - start);
    }
    p.commit();
  }
  const result = heights();
  const depthMm = z.map((n, i) => (n - result[i]) * mm);
  assert(depthMm[0] > 0 && depthMm[2] > 0 && depthMm[1] === 0, JSON.stringify(depthMm));
  assert(p.undo());
  assert.deepEqual(heights().slice(1), z.slice(1));
  assert(p.undo(true));
  assert.deepEqual(heights(), result);
  mat.dispose();
  times.sort((a, b) => a - b);
  return {
    separationMm: 4 * h * mm,
    depthMm,
    medianDabMs: (times[2] + times[3]) / 2,
    maxDabMs: times[5],
    marks,
    radius: 1.7 * h,
    amount: 0.45 * h,
  };
}
async function compare({ marks, radius, amount }) {
  const base = newClayVolume(64);
  const twice = await refineSparse(
    base,
    () => {},
    async () => {},
  );
  const changes = [];
  for (const v of [base, twice]) {
    const ids = new Set();
    for (const point of marks)
      for (let i = 0; i < 3; i++)
        v.brush(point, radius, "subtract", amount, (id) => ids.add(id), 0.6);
    changes.push(ids.size);
  }
  return changes;
}
async function run(label, volume, point, cases) {
  const editor = make(volume),
    stats = editor.sparseDiagnostics();
  console.log(
    JSON.stringify({
      case: label,
      source: stats.trackedBytes,
      triangles: stats.publishedTriangles,
      stepMm: volume.step * mm,
    }),
  );
  for (const [width, factor, budget, expected] of cases) {
    global.gc?.();
    editor.growthLimits = { maxTransientBytes: budget * MiB };
    const box = detailBox(volume, point, width);
    const result = { case: label, width, factor, budget };
    let patch;
    const t = performance.now();
    try {
      patch = await AdaptiveDetail.create(editor, box, factor, { pause: async () => {} });
      const buildMs = performance.now() - t;
      const { marks, radius, amount, ...features } = probe(patch, point);
      // The repeated 192³ fixture contains 27 disconnected, identical spheres.
      // Audit the entire edited component and account for all 26 untouched copies.
      const single = label === "starter";
      const audited = single
        ? patch.parts
        : patch.parts.filter(({ geometry }) => {
            if (!geometry) return false;
            const p = geometry.attributes.position.array;
            return [0, 1, 2].every(
              (a) => p[a] > volume.coordinate(63.5) && p[a] < volume.coordinate(127.5),
            );
          });
      const audit = auditDetail(audited);
      assert.equal(
        audit.triangles,
        patch.triangles - (single ? 0 : (stats.publishedTriangles / 27) * 26),
      );
      assert(
        audit.inner && audit.outer && Object.values(audit.errors).every((v) => v === 0),
        JSON.stringify(audit),
      );
      const controls = label === "starter" ? await compare({ marks, radius, amount }) : undefined;
      if (controls && factor >= 8) assert.deepEqual(controls, [0, 0]);
      assert(!expected, "Unexpected admission");
      assert(Math.max(patch.peak, patch.transferPeak) <= budget * MiB);
      console.log(
        JSON.stringify({
          ...result,
          stepMm: patch.fine.step * mm,
          widthMm: width * volume.step * mm,
          buildMs,
          field: patch.fine.pageMemoryBytes,
          fieldBudget: patch.fieldAllowance,
          geometry: patch.geometryBytes,
          history: patch.history.memoryBytes,
          tracked: patch.reservedBytes,
          peak: patch.peak,
          transferPeak: patch.transferPeak,
          triangles: patch.triangles,
          ...features,
          controlChangedSamples: controls,
          audit,
        }),
      );
    } catch (error) {
      if (!expected || !error.message.includes(expected)) throw error;
      console.log(JSON.stringify({ ...result, rejected: error.message }));
    } finally {
      patch?.dispose();
    }
    assert(!editor.modellingBusy);
    assert.equal(editor.sparseDiagnostics().publishedTriangles, stats.publishedTriangles);
    assert.equal(editor.sparseDiagnostics().trackedBytes, stats.trackedBytes);
  }
  editor.dispose();
}
await run("starter", newClayVolume(64), { x: 0, y: 0, z: 0.85 }, [
  [16, 2, 64],
  [16, 4, 64],
  [16, 8, 64],
  [8, 16, 64],
  [10, 16, 64],
  [20, 8, 64],
  [16, 16, 256, "page limit"],
  [8, 16, 256],
  [32, 4, 256],
]);
for (const radius of [19, 22.1976318359375]) {
  const v = new SparseSDFVolume(192);
  fillSpheres(v, radius);
  const point = { x: v.coordinate(95.5), y: v.coordinate(95.5), z: v.coordinate(95.5 + radius) };
  await run(
    `sphere${radius}`,
    v,
    point,
    radius === 19
      ? [
          [16, 2, 64],
          [16, 4, 64],
          [24, 4, 64],
          [32, 4, 64, "memory budget"],
          [32, 4, 256],
          [16, 8, 256, "axis limit"],
        ]
      : [
          [8, 2, 64],
          [6, 4, 64],
          [8, 2, 256],
          [16, 4, 256, "triangle limit"],
        ],
  );
}
