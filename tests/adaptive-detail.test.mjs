import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { Mesh, MeshBasicMaterial, Raycaster, Vector3 } from "three";
import { auditDetail } from "../scripts/fixtures/adaptive-audit.mjs";
import { AdaptiveDetail, detailBox } from "../work/test-build/adaptive-detail.mjs";
import { openDetail, saveDetail } from "../work/test-build/adaptive-file.mjs";
import { newClayVolume } from "../work/test-build/clay-volume.mjs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { extractRegion } from "../work/test-build/mesh-extraction.mjs";
import {
  MAX_PROJECT_TRIANGLES,
  openSculptProject,
  saveSculptProject,
} from "../work/test-build/project.mjs";
import { refineSparse } from "../work/test-build/resolution.mjs";
import { sculptMask } from "../work/test-build/sculpt-mask.mjs";
import { sculptPaint } from "../work/test-build/sculpt-paint.mjs";

const settings = {
  mode: "add",
  radius: 0.22,
  strength: 0.8,
  hardness: 0.6,
  camera: { position: [2, 2, 3], target: [0, 0, 0] },
};
const box = { min: [24, 24, 40], max: [40, 40, 56] };
const pause = async () => {};
function setup(t, v = newClayVolume(64)) {
  const e = new IndependentLayers(createBaseProject(v, structuredClone(settings)));
  t.after(() => e.dispose());
  return e;
}
function watertight(patch) {
  const report = auditDetail(patch.parts);
  assert.equal(report.triangles, patch.triangles);
  assert(report.inner > 0 && report.outer > 0);
  assert.deepEqual(report.errors, {
    open: 0,
    nonmanifold: 0,
    winding: 0,
    collapsed: 0,
    normalConflicts: 0,
    paintConflicts: 0,
  });
}
function hash(patch) {
  const h = createHash("sha256");
  for (const { geometry: g } of patch.parts)
    if (g) {
      for (const attr of Object.values(g.attributes)) h.update(attr.array);
      if (g.index) h.update(g.index.array);
    }
  return h.digest("hex");
}

test("2× detail retains the full midpoint lattice and stitches both interfaces before and after an edge stroke", async (t) => {
  const e = setup(t),
    v = e.active.volume;
  const sample = v.index(31, 31, 48);
  sculptMask(v).write(sample, 0.75);
  sculptPaint(v).channels[0].write(sample, 0.5);
  sculptPaint(v).channels[3].write(sample, 0.7);
  e.updateMaskOverlays(Infinity);
  const before = saveSculptProject(e.project);
  const full = await refineSparse(v, () => {}, pause);
  const p = await AdaptiveDetail.create(e, box, 2, { pause });
  assert(e.modellingBusy);
  assert.throws(() => e.beginStroke(), /modelling/);
  const fine = p.fine;
  for (let z = 80; z <= 112; z++)
    for (let y = 48; y <= 80; y++)
      for (let x = 48; x <= 80; x++) {
        assert.equal(fine.readSample(x, y, z), full.readSample(x, y, z));
        assert.equal(
          sculptMask(fine).read(fine.index(x, y, z)),
          sculptMask(full).read(full.index(x, y, z)),
        );
      }
  assert.deepEqual(extractRegion(fine, p.inner), extractRegion(full, p.inner));
  watertight(p);
  // Untouched fine vertices must shade like the smooth parent surface.
  for (const { kind, geometry: g } of p.parts) {
    if (!g || kind !== "fine") continue;
    const { position, normal } = g.attributes;
    for (let i = 0; i < position.count; i += 13) {
      const expected = v.normalAt([position.getX(i), position.getY(i), position.getZ(i)]);
      for (let a = 0; a < 3; a++) assert(Math.abs(expected[a] - normal.array[i * 3 + a]) < 1e-5);
    }
  }
  const original = hash(p);
  const point = { x: v.coordinate(24), y: 0, z: 0.76 };
  p.begin();
  assert(p.dab(point, 0.09, "subtract", 0.012));
  assert(p.commit());
  const edited = hash(p);
  assert.notEqual(edited, original);
  watertight(p);
  assert(p.undo());
  assert.equal(hash(p), original);
  p.begin();
  p.dab(point, 0.09, "add", 0.012);
  p.cancel();
  assert.equal(hash(p), original);
  assert(p.undo(true));
  assert.equal(hash(p), edited);
  p.dispose();
  assert(!e.modellingBusy);
  assert.deepEqual(saveSculptProject(e.project), before);
});

test("six patch faces, edges and corners share oriented edges and normals on an exact-zero sphere", async (t) => {
  const source = newClayVolume(65);
  const e = setup(t, source);
  for (let axis = 0; axis < 3; axis++)
    for (const sign of [-1, 1]) {
      const centre = [0, 0, 0];
      centre[axis] = sign * 0.85;
      const [x, y, z] = centre;
      const region = detailBox(source, { x, y, z }, 10);
      const p = await AdaptiveDetail.create(e, region, axis === 2 ? 4 : 2, { pause });
      watertight(p);
      const q = [...centre];
      const b = (axis + 1) % 3,
        c = (axis + 2) % 3;
      q[b] = source.coordinate(region.min[b]);
      q[c] = source.coordinate(region.max[c]);
      q[axis] = sign * Math.sqrt(0.85 ** 2 - q[b] ** 2 - q[c] ** 2);
      p.begin();
      assert(p.dab({ x: q[0], y: q[1], z: q[2] }, 0.08, "subtract", 0.01));
      p.commit();
      watertight(p);
      p.dispose();
    }
});

test("signed sparse growth, masks and edited picking remain exact across patch save and reopen", async (t) => {
  const v = newClayVolume(64).copyForGrowth({
    latticeMin: [-8, -16, -8],
    dimensions: [80, 96, 80],
  });
  v.finishGrowth();
  const e = setup(t, v),
    region = detailBox(v, { x: 0, y: 0, z: 0.85 }, 8);
  const point = { x: 0, y: 0, z: 0.85 };
  sculptMask(v).uniform(1);
  const protectedPatch = await AdaptiveDetail.create(e, region, 4, { pause });
  protectedPatch.begin();
  assert.equal(protectedPatch.dab(point, 0.055, "subtract", 0.006), false);
  assert.equal(protectedPatch.commit(), false);
  protectedPatch.dispose();
  sculptMask(v).uniform(0);
  const native = saveSculptProject(e.project);
  const p = await AdaptiveDetail.create(e, region, 4, { pause });
  const ray = new Raycaster(new Vector3(0, 0, 2), new Vector3(0, 0, -1));
  const mat = new MeshBasicMaterial();
  const hit = () =>
    ray.intersectObjects(p.parts.filter((s) => s.geometry).map((s) => new Mesh(s.geometry, mat)))[0]
      .point.z;
  const z = hit();
  p.begin();
  assert(p.dab(point, 0.05, "subtract", 0.006));
  p.commit();
  assert(hit() < z);
  mat.dispose();
  const expected = hash(p),
    data = await saveDetail(p);
  p.dispose();
  const r = new IndependentLayers(openSculptProject(native));
  t.after(() => r.dispose());
  const opened = await openDetail(r, new Blob([data]));
  assert.equal(hash(opened), expected);
  watertight(opened);
  opened.dispose();
  new Uint8Array(data)[100] ^= 1;
  await assert.rejects(openDetail(r, new Blob([data])), /damaged/);
  new Uint8Array(data)[100] ^= 1;
  sculptMask(r.active.volume).uniform(1);
  await assert.rejects(openDetail(r, new Blob([data])), /matching/);
  assert(!r.modellingBusy);
  assert.deepEqual(saveSculptProject(e.project), native);
});

test("16× edits at a split edge remain closed and survive smoothing, cancellation and constrained transfer", async (t) => {
  const e = setup(t),
    v = e.active.volume;
  e.growthLimits = { maxTransientBytes: 64 * 1024 ** 2 };
  const region = detailBox(v, { x: 0, y: 0, z: 0.85 }, 4);
  const x = v.coordinate(region.min[0]),
    y = v.coordinate(region.max[1]);
  const point = { x, y, z: Math.sqrt(0.85 ** 2 - x ** 2 - y ** 2) };
  const p = await AdaptiveDetail.create(e, region, 16, { pause });
  const initial = hash(p);
  const halo = p.fine.readSample(region.min[0] * 16 - 1, region.max[1] * 16, 16 * 48);
  p.begin();
  for (let i = 0; i < 3; i++) assert(p.dab(point, 4 * p.fine.step, "subtract", p.fine.step * 0.5));
  assert(p.commit());
  assert.equal(p.fine.readSample(region.min[0] * 16 - 1, region.max[1] * 16, 16 * 48), halo);
  watertight(p);
  const edited = hash(p);
  p.begin();
  assert(p.dab(point, 3 * p.fine.step, "smooth", 0.5));
  watertight(p);
  p.cancel();
  assert.equal(hash(p), edited);
  const data = await saveDetail(p);
  assert(p.undo());
  assert.equal(hash(p), initial);
  assert(p.peak <= 64 * 1024 ** 2);
  p.dispose();
  e.growthLimits = { maxTransientBytes: e.trackedBytes + data.byteLength };
  await assert.rejects(openDetail(e, new Blob([data])), /insufficient memory/);
  assert(!e.modellingBusy);
  e.growthLimits = { maxTransientBytes: 64 * 1024 ** 2 };
  const reopened = await openDetail(e, new Blob([data]));
  assert.equal(hash(reopened), edited);
  reopened.dispose();
});

test("painted hollow with a partial overlay and coincident Float32 intersections has continuous shading", async (t) => {
  const v = newClayVolume(64, true);
  // The indented rim grazes a lattice vertex at 8× and produces edges
  // shorter than one Float32 interval before the render buffers are built.
  const field = (x, y, z) =>
    Math.max(
      Math.min(Math.hypot(x + 0.1, y, z) - 0.82, Math.hypot(x - 0.48, y + 0.13, z - 0.22) - 0.52),
      0.295 - Math.hypot(x - 0.19, y + 0.04, z - 0.71),
    ) +
    0.018 * Math.cos(7 * x) * Math.sin(11 * y);
  for (let k = 0; k < 64; k++)
    for (let j = 0; j < 64; j++)
      for (let i = 0; i < 64; i++) {
        const x = v.coordinate(i),
          y = v.coordinate(j),
          z = v.coordinate(k),
          value = field(x, y, z);
        if (value > 0.23) continue;
        const id = v.index(i, j, k);
        v.writeVoxel(id, value);
        if (Math.abs(value) < 0.1 && z > 0.45) {
          sculptPaint(v).channels[0].write(id, 0.2 + x * 0.06);
          sculptPaint(v).channels[3].write(id, 0.55);
        }
      }
  const e = setup(t, v);
  e.updateMaskOverlays(0);
  const original = saveSculptProject(e.project);
  const region = detailBox(v, { x: 0.19, y: 0, z: 0.69 }, 12);
  const p = await AdaptiveDetail.create(e, region, 8, { pause });
  watertight(p);
  for (const y of [-0.1, 0.11]) {
    const x = v.coordinate(region.min[0]);
    let z = 1;
    while (field(x, y, z) > 0 && z > 0.45) z -= 0.0005;
    p.begin();
    for (let i = 0; i < 4; i++)
      assert(p.dab({ x, y, z }, 3.25 * p.fine.step, y < 0 ? "add" : "subtract", p.fine.step * 0.3));
    assert(p.commit());
  }
  watertight(p);
  const edited = hash(p);
  assert(p.undo());
  assert(p.undo(true));
  assert.equal(hash(p), edited);
  p.dispose();
  assert.deepEqual(saveSculptProject(e.project), original);
});

test("preflight, cancellation, mesh limits and atomic stroke failure leave parent and redo intact", async (t) => {
  const e = setup(t);
  const native = saveSculptProject(e.project);
  e.growthLimits = { maxTransientBytes: 1024 };
  await assert.rejects(AdaptiveDetail.create(e, box, 2), /memory budget/);
  e.growthLimits = { maxTransientBytes: 64 * 1024 ** 2 };
  await assert.rejects(AdaptiveDetail.create(e, box, 16), /page limit/);
  await assert.rejects(AdaptiveDetail.create(e, box, 3), /interior/);
  await assert.rejects(AdaptiveDetail.create(e, box, 8, { signal: AbortSignal.abort() }), /abort/i);
  const c = new AbortController();
  await assert.rejects(
    AdaptiveDetail.create(e, box, 8, { signal: c.signal, pause: async () => c.abort() }),
    /abort/i,
  );
  assert(!e.modellingBusy);
  const other = e.sparseDiagnostics().publishedTriangles;
  const mock = t.mock.method(e, "sparseDiagnostics", () => ({
    trackedBytes: e.trackedBytes,
    publishedTriangles: MAX_PROJECT_TRIANGLES + other,
  }));
  await assert.rejects(AdaptiveDetail.create(e, box, 2, { pause }), /triangle limit/);
  mock.mock.restore();
  const p = await AdaptiveDetail.create(e, box, 4, { pause });
  const point = { x: 0, y: 0, z: 0.85 };
  p.begin();
  p.dab(point, 0.05, "subtract", 0.005);
  p.commit();
  assert(p.undo());
  const before = hash(p);
  p.begin();
  p.dab(point, 0.05, "add", 0.005);
  const limit = p.limit;
  p.limit = p.reservedBytes + 1;
  assert.throws(() => p.dab(point, 0.15, "subtract", 0.005), /memory/);
  p.limit = limit;
  assert.equal(hash(p), before);
  assert(!p.history.active);
  assert(p.undo(true));
  p.dispose();
  assert.deepEqual(saveSculptProject(e.project), native);
});
