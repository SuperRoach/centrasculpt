import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { Ray, Vector3 } from "three";
import { RecoveryBrowserWorker } from "../scripts/fixtures/node-recovery-worker.mjs";
import { newClayVolume } from "../work/test-build/clay-volume.mjs";
import { SculptHistory } from "../work/test-build/history.mjs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { PackedSdfPage } from "../work/test-build/packed-sdf-page.mjs";
import { paintColours } from "../work/test-build/paint-surface.mjs";
import {
  MAX_PROJECT_TRIANGLES,
  openSculptProject,
  saveSculptProject,
} from "../work/test-build/project.mjs";
import { encodeRecovery } from "../work/test-build/recovery-client.mjs";
import { sculptPaint } from "../work/test-build/sculpt-paint.mjs";
import { SparseSDFVolume } from "../work/test-build/sparse-sdf.mjs";
import { SparseStrokeHistory } from "../work/test-build/sparse-stroke-history.mjs";

const settings = {
  mode: "add",
  radius: 0.22,
  strength: 0.8,
  hardness: 0.6,
  camera: { position: [2, 2, 3], target: [0, 0, 0] },
};
function setup(t, v = newClayVolume(64)) {
  const e = new IndependentLayers(createBaseProject(v, structuredClone(settings)));
  t.after(() => e.dispose());
  e.setUndoMeshCacheEnabled(true);
  return e;
}
function drain(e) {
  while (e.pendingChunks) e.drainSparseMeshes();
  e.updateMaskOverlays(Infinity);
}
function digest(e) {
  const hash = createHash("sha256");
  for (const { geometry: g } of e.active.mesher.snapshotUpdates()) {
    hash.update(g.attributes.position.array).update(g.attributes.normal.array);
    if (g.index) hash.update(g.index.array);
  }
  return hash.digest("hex");
}
const dab = (e, point = { x: 0, y: 0, z: 0.85 }, radius = 0.12, mode = "subtract") =>
  e.applyStrokeLocal(point, radius, mode, 0.8, 1 / 60, 0.6, true);

test("sparse history retries a refused page and clips cached spans to lattice rows", () => {
  const v = new SparseSDFVolume(33, 1, undefined, {
    dimensions: [37, 33, 33],
    latticeMin: [-3, 0, 0],
  });
  const h = new SparseStrokeHistory(v);
  const end = v.index(36, 0, 0);
  assert.equal(h.probe(end), false);
  assert.throws(() => h.reserve(1, 0), /memory safety limit/);
  assert.equal(h.bytes, 0);
  assert.equal(h.probe(end), false);
  h.reserve(1, Infinity);
  const onePage = h.bytes;
  assert(onePage > 12);
  h.record(end, 1, 2, onePage);
  assert.equal(h.probe(end + 1), false);
  assert.throws(() => h.reserve(1, onePage + 12), /memory safety limit/);
  h.record(end + 1, 3, 4, Infinity);
  assert.equal(h.bytes, onePage * 2);
  const edits = [];
  h.forEach((...values) => {
    edits.push(values);
  });
  assert.deepEqual(edits, [
    [end, 1, 2, 36, 0, 0],
    [end + 1, 3, 4, 0, 1, 0],
  ]);
});

test("rebinding a stroke after left growth invalidates its local sample address", () => {
  const v = new SparseSDFVolume(33);
  const h = new SparseStrokeHistory(v);
  h.record(3, 1, 2, Infinity);
  assert(h.probe(3));
  const expanded = v.copyForGrowth({ latticeMin: [-8, 0, 0], dimensions: [41, 33, 33] });
  expanded.finishGrowth();
  h.bind(expanded);
  assert.equal(h.probe(3), false);
  assert(h.probe(11));
  h.record(11, 2, 3, Infinity);
  const edit = h.compact();
  assert.deepEqual([...edit.indices], [11]);
  assert.deepEqual([...edit.before], [1]);
  assert.deepEqual([...edit.after], [3]);
});

test("sparse open history survives signed growth and packs only profitable row runs", () => {
  let v = new SparseSDFVolume(33);
  const h = new SculptHistory(v),
    changes = [];
  const write = (x, y, z, value) => {
    const id = v.index(...[x, y, z].map((n, a) => n - v.latticeMin[a]));
    h.record(id, v.readVoxel(id), value);
    v.writeVoxel(id, value);
  };
  const grow = (min, dimensions, defer) => {
    const next = v.copyForGrowth({ latticeMin: min, dimensions });
    h.prepareVolumeRebind(next, defer)();
    next.finishGrowth();
    v = next;
  };
  h.begin();
  for (let i = 1; i <= 29; i++) write(i, 3, 4, -1);
  grow([-11, -17, -9], [50, 56, 46], true);
  for (let i = -8; i <= 29; i++) {
    const value = i === 3 ? -0 : Math.fround(i / 31);
    write(i, 3, 4, value);
    changes.push([i, 3, 4, value]);
  }
  h.commit();
  assert.equal(h.nextUndo.changedVoxels, changes.length);
  assert(h.memoryBytes < changes.length * 12);
  const bytes = h.memoryBytes;
  grow([-16, -25, -12], [64, 66, 60], false);
  const verify = (before) => {
    for (const [x, y, z, value] of changes)
      assert.equal(v.readSample(x + 16, y + 25, z + 12), before ? v.defaultValue : value);
  };
  verify(false);
  h.undo();
  verify(true);
  h.redo();
  verify(false);
  h.begin();
  write(1, 2, 3, -1);
  write(7, 2, 3, 1);
  h.commit();
  assert.equal(h.memoryBytes, bytes + 24);
  h.undo();
  h.begin();
  write(3, 3, 4, 0);
  h.cancel();
  verify(false);
  assert(h.canRedo);
  h.discardRedo();
  assert.equal(h.memoryBytes, bytes);
});

test("the last aligned sparse block fits without spare padding and keeps the complete brush halo", (t) => {
  const v = new SparseSDFVolume(65, 0.032, undefined, {
    dimensions: [1137, 65, 65],
    latticeMin: [0, 0, 0],
  });
  const e = setup(t, v),
    point = { x: v.coordinate(1143), y: 0, z: 0 };
  e.beginStroke();
  assert(dab(e, point, 0.003, "add"));
  e.finishStroke();
  drain(e);
  const grown = e.active.volume;
  assert.deepEqual(grown.dimensions, [1153, 65, 65]);
  assert.equal(grown.step, v.step);
  assert.match(e.sparseDiagnostics().capacityDetail, /0 samples left along X/);
  const data = saveSculptProject(e.project);
  assert.deepEqual(saveSculptProject(openSculptProject(data)), data);
  assert(e.undo());
  drain(e);
  e.beginStroke();
  assert.throws(() => dab(e, { ...point, x: point.x + 0.03 }, 0.003, "add"), /logical lattice/);
  e.cancelStroke();
  drain(e);
  assert(e.undo(true));
  drain(e);
  assert.deepEqual(saveSculptProject(e.project), data);
});

test("growth validation checks every signed partial face including packed positive distances", () => {
  const latticeMin = [-5, -7, -9],
    dimensions = [27, 31, 33],
    layout = { latticeMin, dimensions };
  for (let a = 0; a < 3; a++)
    for (const high of [true, false]) {
      const v = new SparseSDFVolume(17, 1.6, undefined, layout);
      const p = [7, 10, 9];
      p[a] = high ? dimensions[a] - 1 : 0;
      v.writeVoxel(v.index(...p), 1.5);
      const next = structuredClone(layout);
      if (!high) next.latticeMin[a] -= 16;
      next.dimensions[a] += 16;
      const pages = new Map(
        [...v.residentPages()].map(([id, page]) => [id, PackedSdfPage.encode(page)]),
      );
      const packed = new SparseSDFVolume(17, 1.6, undefined, layout, {
        pages,
        defaultValue: v.defaultValue,
      });
      for (const source of [packed, v])
        assert.throws(() => source.assertGrowthBoundary(next), /default distance/);
      v.writeVoxel(v.index(...p), v.defaultValue);
      v.assertGrowthBoundary(next);
    }
});

test("first dirty sparse mesh survives repeated publication and cached Undo restores picking", (t) => {
  const e = setup(t),
    rt = e.active,
    before = digest(e),
    spatial = rt.surface.spatial;
  const ray = new Ray(new Vector3(0.04, 0.03, 2), new Vector3(0, 0, -1));
  const check = () => {
    const hits = [];
    spatial.ray(ray, hits);
    assert.deepEqual(
      new Set(hits),
      new Set(rt.surface.group.children.filter((m) => ray.intersectsBox(m.geometry.boundingBox))),
    );
  };
  check();
  e.beginStroke();
  assert.equal(e.undoMeshCacheBytes, 0);
  for (let i = 0; i < 5; i++) {
    assert(dab(e, { x: 0.02 * i, y: 0, z: 0.85 }));
    rt.rebuildLive(2);
    check();
  }
  e.finishStroke(true);
  drain(e);
  const after = digest(e);
  assert.notEqual(before, after);
  assert(e.undoMeshCacheBytes > 0 && e.undoMeshCacheBytes < rt.mesher.ownedGeometryBytes);
  assert(e.undo());
  drain(e);
  check();
  assert.equal(digest(e), before);
  assert.equal(e.undoMeshCacheBytes, 0);
  assert(e.undo(true));
  drain(e);
  check();
  assert.equal(digest(e), after);
});

test("optional Undo acceleration yields to a real dab under a constrained budget", (t) => {
  const e = setup(t),
    rt = e.active;
  const original = saveSculptProject(e.project);
  e.beginStroke();
  assert(dab(e));
  assert(e.undoMeshCacheBytes > 0);
  e.growthLimits.maxTransientBytes = e.trackedBytes + rt.history.pendingMemoryEstimate + 1;
  assert(dab(e, { x: 0.36, y: 0, z: 0.76 }, 0.23));
  assert.equal(e.undoMeshCacheBytes, 0);
  assert(e.sparseDiagnostics().trackedBytes <= e.growthLimits.maxTransientBytes);
  e.cancelStroke();
  drain(e);
  assert.deepEqual(saveSculptProject(e.project), original);
});

test("sparse growth can use the memory of the retiring Undo cache", (t) => {
  const e = setup(t),
    r = e.active,
    v = r.volume;
  e.beginStroke();
  assert(dab(e, { x: 0, y: 0, z: 0.85 }, 0.27));
  e.breakStrokePath();
  const cache = e.undoMeshCacheBytes;
  assert(cache > 1024);
  const cap =
    e.trackedBytes -
    cache +
    e.composite.trackedBytes +
    r.history.pendingMemoryEstimate +
    v.pageMemoryBytes +
    r.mesher.allocatedChunks * 512 +
    1024;
  e.growthLimits.maxTransientBytes = cap;
  assert(dab(e, { x: v.extent + 0.08, y: 0, z: 0 }, 0.09, "add"));
  assert.equal(e.undoMeshCacheBytes, 0);
  assert(r.volume.dimensions[0] > v.dimensions[0]);
  assert(e.sparseDiagnostics().trackedBytes <= cap);
  e.cancelStroke();
  drain(e);
  assert.equal(r.history.pendingMemoryEstimate, 0);
  assert.equal(r.history.undoCount, 0);
});

test("memory pressure refuses an entire follow-up dab, preserving cancellation, redo and recovery", async (t) => {
  const e = setup(t),
    rt = e.active;
  const original = saveSculptProject(e.project);
  e.beginStroke();
  assert(dab(e));
  e.finishStroke();
  drain(e);
  const edited = saveSculptProject(e.project);
  assert(e.undo());
  drain(e);
  e.beginStroke();
  assert(dab(e));
  const partial = saveSculptProject(e.project),
    queued = e.pendingChunks;
  e.growthLimits.maxTransientBytes =
    e.trackedBytes - e.undoMeshCacheBytes + rt.history.pendingMemoryEstimate + 1;
  assert.throws(() => dab(e, { x: 0.36, y: 0, z: 0.76 }, 0.23), /memory/);
  assert.equal(e.pendingChunks, queued);
  assert.deepEqual(saveSculptProject(e.project), partial);
  e.cancelStroke();
  drain(e);
  assert.deepEqual(saveSculptProject(e.project), original);
  assert.equal(rt.history.pendingMemoryEstimate, 0);
  assert.equal(e.undoMeshCacheBytes, 0);
  assert(e.undo(true));
  drain(e);
  e.growthLimits = { maxTransientBytes: 64 * 1024 ** 2 };
  const worker = globalThis.Worker;
  globalThis.Worker = RecoveryBrowserWorker;
  t.after(() => {
    globalThis.Worker = worker;
  });
  const recovered = await encodeRecovery(
    e,
    e.project.settings,
    undefined,
    undefined,
    new AbortController().signal,
    () => true,
  );
  assert.deepEqual(recovered.data, edited);
  assert.deepEqual(saveSculptProject(openSculptProject(recovered.data)), edited);
  assert.equal(e.backgroundBytes, 0);
});

test("unpainted sparse chunks share only CPU colours and detach before a local repaint", (t) => {
  const e = setup(t),
    r = e.active,
    v = r.volume;
  const stroke = (x) => {
    e.beginStroke("paint");
    assert(dab(e, { x, y: 0, z: 0.8 }, 0.19, "paint"));
    e.finishStroke();
    drain(e);
  };
  stroke(0.13);
  const group = r.surface.group;
  const count = () =>
    group.children.reduce((sum, m) => sum + m.geometry.attributes.color.array.byteLength, 0);
  assert(e.resourceStats().paintAttributeBytes < count());
  const ref = () => {
    for (const { geometry: g } of group.children)
      assert.deepEqual(g.attributes.color.array, paintColours(g, v, r.paintSurface.base));
  };
  ref();
  const attrs = group.children.map((m) => m.geometry.attributes.color);
  const shared = attrs.find((attr) =>
    attrs.some((other) => other !== attr && other.array.buffer === attr.array.buffer),
  );
  assert(shared);
  const target = group.children.find((m) => m.geometry.attributes.color === shared).geometry
    .attributes.position;
  const indices = [0, 1, 2].map((a) =>
    Math.round((target.getComponent(0, a) - v.bounds.min[a]) / v.step),
  );
  const id = v.index(...indices);
  const paint = sculptPaint(v);
  paint.channels[0].write(id, 1);
  paint.channels[3].write(id, 1);
  const old = shared.array.buffer;
  drain(e);
  ref();
  assert.notEqual(shared.array.buffer, old);
  r.paintSurface.base.set("#54ae71");
  drain(e);
  ref();
  assert(e.resourceStats().paintAttributeBytes < count());
  const initial = r.mesher.ownedGeometryBytes;
  for (let pass = 0; pass < 3; pass++) {
    r.mesher.invalidate();
    r.rebuild(Infinity, Infinity);
    drain(e);
    assert.equal(r.mesher.ownedGeometryBytes, initial);
    ref();
  }
});

test("released sparse queues use available Clay time only when the batch can finish", (t) => {
  let now = 5;
  t.mock.method(performance, "now", () => now);
  const e = setup(t),
    r = e.active,
    v = r.volume,
    m = r.mesher,
    budget = t.mock.method(r, "rebuild", () => true);
  const check = (headroom, chunks, ms) => {
    assert(e.drainSparseMeshes(headroom));
    assert.deepEqual(budget.mock.calls.at(-1).arguments.slice(0, 2), [chunks, ms]);
    assert.equal(m.oldestPendingAt, 5);
  };
  m.invalidateSample(v.index(16, 16, 8), true);
  assert.equal(m.pendingChunks, 4);
  check(8, 4, 3);
  check(1.5, 4, 1.5);
  check(-1, 4, 0);
  now = 20;
  m.invalidateSample(v.index(16, 16, 8), true);
  check(3, 4, 3);
  m.invalidateSample(v.index(48, 16, 8), true);
  assert.equal(m.pendingChunks, 8);
  check(8, 6, 2);
  now = 21;
  // After the fresh slice the indexed tail can finish in one callback.
  check(8, 8, 8);
  check(5.5, 8, 5.5);
  check(10, 8, 8);
  check(-1, 8, 0);
  budget.mock.restore();
  assert(e.drainSparseMeshes(0));
  assert.equal(m.pendingChunks, 7);
  drain(e);
  assert.equal(m.oldestPendingAt, undefined);
});

test("project warning includes hidden layer meshes, yields to pressure and never changes admission", (t) => {
  const e = setup(t),
    first = e.active;
  e.create(64, false, "sparse");
  first.layer.visible = false;
  // A warning starts only at 85% across all layers, including hidden meshes.
  const threshold = MAX_PROJECT_TRIANGLES * 0.85;
  first.triangles = threshold - e.active.triangles - 1;
  assert.equal(e.sparseDiagnostics().capacityWarning, undefined);
  first.triangles++;
  const warning = e.sparseDiagnostics();
  assert.match(warning.capacityWarning, /triangle/);
  assert.equal(warning.remainingTriangles, MAX_PROJECT_TRIANGLES - threshold);
  assert(warning.capacityDetail.includes(MAX_PROJECT_TRIANGLES.toLocaleString()));
  assert.match(warning.capacityAdvice, /project/);
  assert.equal(warning.publishedTriangles, first.triangles + e.active.triangles);
  assert.match(warning.capacityDetail, /hidden/);
  e.growthLimits.maxTransientBytes = e.trackedBytes + 1024;
  assert.match(e.sparseDiagnostics().capacityWarning, /memory/);
});
