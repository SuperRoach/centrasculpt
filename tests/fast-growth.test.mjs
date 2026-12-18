import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { newClayVolume } from "../work/test-build/clay-volume.mjs";
import { SculptHistory } from "../work/test-build/history.mjs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { openSculptProject, saveSculptProject } from "../work/test-build/project.mjs";
import { growMaskSnapshot, SculptMask } from "../work/test-build/sculpt-mask.mjs";
import { SparseSDFVolume } from "../work/test-build/sparse-sdf.mjs";

test("sparse growth remaps packed mask rows exactly across signed axes, partial pages and inversion", () => {
  const v = new SparseSDFVolume(33);
  const mask = new SculptMask(v);
  mask.uniform(1);
  for (let i = 0; i < 33 ** 3; i += 13) mask.write(i, (i % 11) / 11);
  mask.invert();
  const snapshot = mask.snapshot();
  const next = v.copyForGrowth({ latticeMin: [-5, -17, -2], dimensions: [51, 53, 42] });
  const expected = new SculptMask(next);
  let standard = 0,
    fast = 0;
  expected.restore(snapshot, (b) => {
    standard += b;
  });
  const result = growMaskSnapshot(snapshot, next, (b) => {
    fast += b;
  });
  assert.equal(standard, fast);
  assert.deepEqual(result, expected.snapshot());
  assert.throws(
    () =>
      growMaskSnapshot(snapshot, next, () => {
        throw Error("budget");
      }),
    /budget/,
  );
  assert.deepEqual(mask.snapshot(), snapshot);
});

test("deferred sparse indices preserve pending, past, future, boundary validation and stale preparation", () => {
  let v = new SparseSDFVolume(17);
  const history = new SculptHistory(v);
  const write = (x, y, z, value) => {
    const local = [x, y, z].map((n, a) => n - v.latticeMin[a]);
    const id = v.index(...local);
    history.record(id, v.readVoxel(id), value);
    v.writeVoxel(id, value);
  };
  const grow = (min, dims) => {
    const next = v.copyForGrowth({ latticeMin: min, dimensions: dims });
    history.prepareVolumeRebind(next, true)();
    next.finishGrowth();
    v = next;
  };
  history.begin();
  write(3, 4, 5, -1);
  history.commit();
  history.begin();
  write(16, 8, 4, 2);
  history.commit();
  history.undo();
  history.begin();
  write(4, 6, 7, -2);
  grow([-9, -7, 0], [26, 31, 17]);
  grow([-9, -12, -3], [26, 36, 24]);
  assert.throws(
    () =>
      history.assertSparseGrowthBoundary(v, { latticeMin: v.latticeMin, dimensions: [29, 36, 24] }),
    /history/,
  );
  const staged = history.prepareVolumeRebind(
    v.copyForGrowth({ latticeMin: v.latticeMin, dimensions: [26, 36, 30] }),
    true,
  );
  write(4, 6, 7, -3);
  assert.throws(staged, /stale/i);
  history.cancel();
  assert.equal(v.readSample(13, 18, 10), v.defaultValue);
  assert(history.redo());
  assert.equal(v.readSample(25, 20, 7), 2);
  assert(history.undo());
  assert(history.undo());
  assert.equal(v.readSample(12, 16, 8), v.defaultValue);
  assert(history.redo());
  assert.equal(v.readSample(12, 16, 8), -1);
  // A later Move can grow again while prior actions still use original strides.
  const next = v.copyForGrowth({ latticeMin: [-14, -13, -8], dimensions: [33, 42, 32] });
  const id = next.index(20, 18, 14);
  const action = history.prepareMoveReplacement(next, {
    indices: Uint32Array.of(id),
    before: Float32Array.of(next.defaultValue),
    after: Float32Array.of(-2),
    bounds: { min: [20, 18, 14], max: [20, 18, 14] },
  });
  next.writeVoxel(id, -2);
  action.publish();
  next.finishGrowth();
  assert(history.undo());
  assert(history.undo());
  assert.equal(next.readSample(17, 17, 13), next.defaultValue);
  assert(history.redo());
  assert(history.redo());
  assert.equal(next.readSample(17, 17, 13), -1);
  assert.equal(next.readVoxel(id), -2);
});

test("six-face sparse expansion, cancellation, paint and mask history agree with the standard editor", () => {
  const settings = {
    mode: "add",
    radius: 0.22,
    strength: 0.8,
    hardness: 0.6,
    camera: { position: [2, 2, 3], target: [0, 0, 0] },
  };
  const archive = saveSculptProject(createBaseProject(newClayVolume(33), settings));
  const prior = globalThis.location;
  const run = (fast) => {
    globalThis.location = {
      search: "?indexedLiveMesh=1&localClayMesh=1&fastGrowth=" + Number(fast),
    };
    const layers = new IndependentLayers(openSculptProject(archive));
    const states = [];
    const check = () => {
      while (layers.pendingChunks) layers.drainSparseMeshes();
      const hash = createHash("sha256").update(new Uint8Array(saveSculptProject(layers.project)));
      for (const { geometry: g } of layers.active.mesher.snapshotUpdates()) {
        hash.update(g.attributes.position.array).update(g.attributes.normal.array);
        if (g.index) hash.update(g.index.array);
      }
      states.push(hash.digest("hex"));
    };
    const dab = (x, y, z, mode = "add") =>
      layers.applyStrokeLocal({ x, y, z }, 0.27, mode, 0.8, 1 / 60, 0.6, true);
    try {
      layers.setUndoMeshCacheEnabled(true);
      for (const mode of ["add", "paint", "mask"]) {
        layers.beginStroke(mode === "paint" ? "paint" : mode === "mask");
        assert(dab(0.05, 0, 0.83, mode));
        layers.finishStroke();
        check();
      }
      for (const axis of [0, 1, 2])
        for (const sign of [-1, 1]) {
          const p = [0, 0, 0];
          p[axis] = sign * 1.67;
          layers.beginStroke();
          assert(dab(...p));
          layers.cancelStroke();
          check();
          layers.beginStroke();
          assert(dab(...p));
          layers.finishStroke();
          check();
        }
      assert.equal(layers.active.expansions, 6);
      assert.equal(layers.undoCount, 9);
      for (const redo of [false, true])
        for (let i = 0; i < 9; i++) {
          assert(layers.undo(redo));
          check();
        }
      return states;
    } finally {
      layers.dispose();
    }
  };
  try {
    assert.deepEqual(run(true), run(false));
  } finally {
    globalThis.location = prior;
  }
});
