import assert from "node:assert/strict";
import test from "node:test";
import { BoxGeometry, Mesh, Vector3 } from "three";
import { BrowserWorker } from "../scripts/fixtures/node-browser-worker.mjs";
import { newClayVolume } from "../work/test-build/clay-volume.mjs";
import {
  MoveWork,
  movePlan,
  reconstructMove,
} from "../work/test-build/deformation-reconstruction.mjs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { RadialMoveField } from "../work/test-build/move-field.mjs";
import { reconstructMoveAsync } from "../work/test-build/move-worker-client.mjs";
import { openSculptProject, saveSculptProject } from "../work/test-build/project.mjs";
import { sculptMask } from "../work/test-build/sculpt-mask.mjs";
import { sculptPaint } from "../work/test-build/sculpt-paint.mjs";
import {
  compactIndexBudget,
  TriangleDistanceIndex,
} from "../work/test-build/triangle-distance-index.mjs";

const settings = {
  mode: "add",
  radius: 0.22,
  strength: 0.8,
  hardness: 0.6,
  camera: { position: [2, 2, 3], target: [0, 0, 0] },
};
const noop = () => {};
const work = (compact = true) =>
  new MoveWork(new AbortController().signal, () => true, false, compact);
function field() {
  const f = new RadialMoveField();
  f.capture(new Vector3(0.56, 0, 0.64), 0.17, 2, 1);
  f.setDisplacement(new Vector3(0.02, 0.015, 0.06));
  return f;
}
function flags(t) {
  const worker = globalThis.Worker,
    location = globalThis.location;
  globalThis.Worker = BrowserWorker;
  globalThis.location = { search: "?fastMove=1&compactMove=1&indexedLiveMesh=1" };
  t.after(() => {
    globalThis.Worker = worker;
    globalThis.location = location;
  });
}

test("compact storage includes radix buffers, padded hierarchy, sort and patch headroom", async (t) => {
  flags(t);
  const count = 65;
  const index = await TriangleDistanceIndex.build(
    new Float32Array(9 * count),
    new Uint8Array(count),
    async () => {},
    true,
  );
  assert.equal(index.bytes, count * 49 + 16 * 48);
  assert.equal(compactIndexBudget(count), index.bytes + count * (4 + 8) + 8 * 1024 ** 2);
  const volume = newClayVolume(24),
    mesh = new Mesh(new BoxGeometry()),
    f = field();
  t.after(() => mesh.geometry.dispose());
  const plan = movePlan([mesh], volume, f, true);
  assert(plan.total > 0);
  assert.equal(plan.bytes, compactIndexBudget(12) + 24 * plan.total);
  globalThis.Worker = class {
    constructor() {
      assert.fail("Snapshot must not be allocated");
    }
  };
  const local = work();
  await reconstructMoveAsync([mesh], volume, f, local, plan.bytes, noop);
  assert.equal(local.backend, "cooperative");
  assert.equal(local.workerInputBytes, 0);
  await assert.rejects(
    reconstructMoveAsync([mesh], volume, f, work(), plan.bytes - 1, noop),
    /memory/,
  );
});

test("a duplicate hit retries with reset winding and all three ambiguous rays refuse", async () => {
  const face = [1, -2, -2, 1, 2, -2, 1, 0, 2];
  const box = new BoxGeometry(2, 2, 2).toNonIndexed();
  const corners = box.attributes.position.array;
  for (const compact of [false, true]) {
    const make = (p) =>
      TriangleDistanceIndex.build(
        Float32Array.from(p),
        new Uint8Array(p.length / 9),
        async () => {},
        compact,
      );
    const retried = await make([...face, ...face]);
    assert.equal(retried.signedDistance(new Vector3(), 1e-7), 1);
    assert.equal(retried.signedDistance(new Vector3(1, 0, 0), 1e-7), 0);
    const duplicates = await make([...corners, ...corners]);
    assert.throws(() => duplicates.signedDistance(new Vector3(), 1e-7), /ambiguous/);
    assert.equal(duplicates.signedDistance(new Vector3(3, 3, 3), 1e-7), Math.sqrt(12));
  }
  box.dispose();
});

test("compact sparse mirrored pulls preserve painted and masked data, history and worker parity", async (t) => {
  flags(t);
  const v = newClayVolume(48),
    id = v.index(32, 24, 33);
  sculptMask(v).write(id, 0.5);
  sculptMask(v).write(id + 1, 1);
  sculptPaint(v).channels[0].write(id, 0.25);
  sculptPaint(v).channels[3].write(id, 0.75);
  const archive = saveSculptProject(createBaseProject(v, settings));
  const editor = new IndependentLayers(openSculptProject(archive));
  t.after(() => editor.dispose());
  const f = field(),
    owner = {};
  Object.assign(editor.symmetry, { enabled: true, axis: "x", offset: 0 });
  f.setMirror(editor.symmetry);
  const source = editor.active.volume,
    group = editor.active.surface.group;
  const expected = await reconstructMove(group, source, f, work(false), 64e6, noop);
  assert(expected.patch.indices.length);
  for (const useWorker of [false, true]) {
    globalThis.Worker = useWorker ? BrowserWorker : undefined;
    const w = work();
    const actual = await reconstructMoveAsync(group, source, f, w, 64e6, noop);
    assert.equal(w.backend, useWorker ? "worker" : "cooperative");
    assert(w.compact);
    assert.deepEqual(actual.patch, expected.patch);
    assert.equal(actual.indexBytes - expected.indexBytes, editor.active.triangles * 8);
    if (useWorker)
      assert(w.workerInputBytes < source.pageMemoryBytes + editor.active.triangles * 36);
    const ctrl = new AbortController();
    editor.beginPreview(owner);
    try {
      await assert.rejects(
        editor.commitMove(owner, f, ctrl.signal, (p) => {
          if (p.stage === "indexing") ctrl.abort();
        }),
        /cancelled/,
      );
    } finally {
      editor.endPreview(owner);
    }
    assert.equal(editor.active.volume, source);
    assert.equal(editor.undoCount, 0);
    assert.deepEqual(saveSculptProject(editor.project), archive);
  }
  editor.beginPreview(owner);
  try {
    assert(await editor.commitMove(owner, f, new AbortController().signal));
  } finally {
    editor.endPreview(owner);
  }
  assert.equal(editor.lastMoveStats.backend, "worker");
  assert.equal(editor.lastMoveStats.compact, true);
  const after = saveSculptProject(editor.project);
  assert.notDeepEqual(after, archive);
  assert.deepEqual(saveSculptProject(openSculptProject(after)), after);
  for (const redo of [false, true]) {
    assert(editor.undo(redo));
    while (editor.pendingChunks) editor.drainSparseMeshes();
    // Undo can keep formerly implicit pages resident for allocation-free Redo.
    const expectedVolume = openSculptProject(redo ? after : archive).activeLayer.volume;
    for (const volume of [
      editor.active.volume,
      openSculptProject(saveSculptProject(editor.project)).activeLayer.volume,
    ]) {
      const region = { min: [0, 0, 0], max: volume.dimensions.map((n) => n - 1) };
      assert.deepEqual(volume.dimensions, expectedVolume.dimensions);
      assert.deepEqual(volume.latticeMin, expectedVolume.latticeMin);
      assert.deepEqual(volume.readRegion(region).values, expectedVolume.readRegion(region).values);
      const channels = (v) =>
        [sculptMask(v), ...sculptPaint(v).channels].map((c) => [c.defaultValue, ...c.entries()]);
      assert.deepEqual(channels(volume), channels(expectedVolume));
    }
    if (redo) assert.deepEqual(saveSculptProject(editor.project), after);
  }
});
