import assert from "node:assert/strict";
import test from "node:test";
import { CLAY_MESH_BUDGET_MS, CLAY_MESH_CHUNKS } from "../work/test-build/clay-stroke-session.mjs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { expandMeshTriples, IncrementalMesher } from "../work/test-build/mesh.mjs";
import { extractRegion } from "../work/test-build/mesh-extraction.mjs";
import { openSculptProject, saveSculptProject } from "../work/test-build/project.mjs";
import { SparseSDFVolume } from "../work/test-build/sparse-sdf.mjs";

function setup(t, volume = new SparseSDFVolume(65, 1)) {
  const editor = new IndependentLayers(
    createBaseProject(volume, {
      mode: "add",
      radius: 0.5,
      strength: 0.8,
      hardness: 0.6,
      camera: { position: [2, 2, 3], target: [0, 0, 0] },
    }),
  );
  t.after(() => editor.dispose());
  editor.setUndoMeshCacheEnabled(true);
  return editor;
}

function dab(editor, mode, x, y, z) {
  assert(editor.applyStrokeLocal({ x, y, z }, 0.5, mode, 0.8, 1 / 90, 0.6, true));
}

function drain(editor) {
  while (editor.pendingChunks) {
    const depth = editor.pendingChunks;
    assert(editor.drainSparseMeshes());
    assert(editor.pendingChunks < depth);
  }
  assert.equal(editor.active.mesher.oldestPendingAt, undefined);
}

function queued(mesher) {
  return [...mesher.pendingRegions(Infinity)].map(({ id }) => mesher.chunkKey(id));
}

test("Clay row spans preserve per-sample queue order, partial redraws and Undo", (t) => {
  t.mock.method(performance, "now", () => 1);
  const initial = saveSculptProject(setup(t).project);
  function replay(scalar) {
    const editor = new IndependentLayers(openSculptProject(initial.slice(0))),
      { history, mesher, volume } = editor.active,
      rows = history.clayRows.bind(history),
      stamp = mesher.stampInvalidator.bind(mesher),
      states = [];
    t.after(() => editor.dispose());
    editor.setUndoMeshCacheEnabled(true);
    let visits = 0;
    if (scalar)
      history.clayRows = (invalidate) => rows((i, before, after) => invalidate(i, before, after));
    mesher.stampInvalidator = (capture) => {
      const invalidate = stamp(capture);
      return (index, flip) => {
        visits++;
        return invalidate(index, flip);
      };
    };
    for (const mode of ["add", "subtract"]) {
      editor.beginStroke();
      for (const x of [-0.15, 0.02, 0.19]) {
        dab(editor, mode, x, 0.09, 0.02);
        states.push([volume.fieldRevision, history.pendingMemoryEstimate, queued(mesher)]);
        assert(editor.active.rebuildLive(1, Infinity));
      }
      assert(editor.finishStroke(true));
      drain(editor);
      states.push(saveSculptProject(editor.project));
    }
    const during = visits;
    for (const redo of [false, true]) {
      assert(editor.undo(redo));
      drain(editor);
      states.push(saveSculptProject(editor.project));
    }
    return { states, during };
  }
  const scalar = replay(true),
    spans = replay(false);
  assert.deepEqual(spans.states, scalar.states);
  assert(spans.during > 0 && spans.during < scalar.during);
});

test("deep indexed queues use available Clay time and preserve limits and aged FIFO order", (t) => {
  let now = 1,
    tick = 0;
  t.mock.method(performance, "now", () => (now += tick));
  const editor = setup(t),
    runtime = editor.active,
    mesh = runtime.mesher;
  editor.beginStroke();
  dab(editor, "add", 0.22, 0.16, 0.19);
  const first = queued(mesh);
  assert(first.length > 8);
  assert.notEqual(first[0], "2,2,2");
  assert(runtime.rebuildLive(1, CLAY_MESH_BUDGET_MS));
  assert.deepEqual(
    queued(mesh),
    first.filter((key) => key !== "2,2,2"),
  );

  now = 51;
  dab(editor, "add", 0.25, 0.16, 0.19);
  assert.equal(mesh.oldestPendingAt, 1);
  const aged = queued(mesh);
  assert.equal(aged[0], first[0]);
  assert(runtime.rebuildClayFrame(0));
  assert.deepEqual(queued(mesh), aged.slice(1));
  // A costly first chunk still makes progress, then the time cap stops the batch.
  assert.equal(CLAY_MESH_BUDGET_MS, 3);
  tick = CLAY_MESH_BUDGET_MS;
  assert(runtime.rebuildClayFrame());
  assert.deepEqual(queued(mesh), aged.slice(2));
  tick = 0;
  const before = queued(mesh);
  assert(before.indexOf("2,2,2") > 1);
  assert(runtime.rebuildClayFrame());
  const serviced = aged.length - 2 - mesh.pendingChunks;
  assert(serviced > 2 && serviced <= CLAY_MESH_CHUNKS);
  // The first slot preserves FIFO. One nearby replacement is reserved for
  // the brush and the rest remain in FIFO order.
  assert.deepEqual(queued(mesh), before.filter((key) => key !== "2,2,2").slice(serviced - 1));
});

test("adjacent stamp invalidations match individual signed, clipped halo visits", (t) => {
  const volume = new SparseSDFVolume(33, 1, undefined, {
    latticeMin: [-22, -2, -3],
    dimensions: [55, 35, 36],
  });
  const index = (x, y) => volume.index(x + 22, y + 2, 11);
  for (const x of [-19, -8, 8, 24]) volume.writeVoxel(index(x, 8), -0.1);
  const cached = new IncrementalMesher(volume),
    direct = new IncrementalMesher(volume);
  t.after(() => {
    direct.dispose();
    cached.dispose();
  });
  function rebuild() {
    direct.rebuildChunks();
    cached.rebuildChunks();
  }
  rebuild();
  const invalidate = cached.stampInvalidator();
  function visit(x, y, signChanged) {
    const sample = index(x, y);
    direct.invalidateSample(sample, signChanged);
    invalidate(sample, signChanged);
    assert.deepEqual(queued(cached), queued(direct), `sample ${x},${y} signChanged=${signChanged}`);
  }
  // Empty rows still need the first sign-changing sample in the same X span.
  visit(-11, 23, false);
  assert.equal(cached.pendingChunks, 0);
  visit(-10, 23, true);
  assert.equal(cached.pendingChunks, 1);
  rebuild();
  for (let x = -22; x <= 32; x++) {
    visit(x, 8, false);
    // Invalidate again in the same two-chunk halo after interim publication.
    if (x === -17 || x === -1 || x === 16) rebuild();
  }
  visit(-22, 9, false); // Adjacent linear index, different row and opposite end of the X range.
  visit(32, 23, true);
  visit(31, 23, false);
  visit(30, 23, true);
});

test("sparse scratch extraction matches direct reads at exact zeros and clipped signed seams", () => {
  const volume = new SparseSDFVolume(33, 1, undefined, {
    latticeMin: [-19, -8, -8],
    dimensions: [52, 41, 41],
  });
  for (const [x, y, z] of [
    [5, 16, 16],
    [43, 34, 32],
  ]) {
    const point = {
      x: volume.coordinate(x),
      y: volume.coordinate(y, 1),
      z: volume.coordinate(z, 2),
    };
    assert(volume.brush(point, 7 * volume.step, "add", 1, undefined, 0.6, true));
    assert.equal(volume.readSample(x + (x < 10 ? 7 : -7), y, z), 0);
  }
  const scratch = new Float32Array(21 ** 3);
  for (const bounds of [
    { min: [0, 8, 8], max: [3, 24, 24] },
    { min: [3, 8, 8], max: [19, 24, 24] },
    { min: [35, 24, 24], max: [51, 40, 40] },
  ]) {
    for (const indexed of [false, true]) {
      const direct = extractRegion(volume, bounds, undefined, indexed);
      assert(direct.positions.length > 0);
      if (indexed) assert(direct.indices.length > 0);
      assert.deepEqual(extractRegion(volume, bounds, scratch, indexed), direct);
    }
  }
});

test("the last cell of a 16-cell row retains the zero-tolerance surface", () => {
  const volume = new SparseSDFVolume(33, 1.6, undefined, {
    latticeMin: [-17, -2, -2],
    dimensions: [50, 35, 35],
  });
  const bounds = { min: [0, 0, 0], max: [16, 2, 2] };
  // Every sample is negative, but the final column rounds to the zero surface.
  // These normals also use one-sided differences and a non-binary sample spacing.
  const tolerance = volume.step * Number.EPSILON * 32;
  for (let z = 0; z <= 2; z++)
    for (let y = 0; y <= 2; y++)
      for (let x = 0; x <= 16; x++)
        volume.writeVoxel(volume.index(x, y, z), x === 16 ? -tolerance / 2 : -volume.step);
  const direct = extractRegion(volume, bounds, undefined, true);
  assert(direct.indices.length > 0);
  assert.deepEqual(extractRegion(volume, bounds, new Float32Array(21 ** 3), true), direct);
});

// While the backlog drains, only queued chunks are allowed to show stale triangles.
// Use the unindexed extractor to compare the exact draw order across shared edges.
function checkPublished({ mesher, surface, volume, triangles }) {
  const pending = new Set([...mesher.pendingRegions(Infinity)].map(({ id }) => id));
  assert.equal(pending.size, mesher.pendingChunks);
  const fresh = new IncrementalMesher(volume);
  try {
    fresh.rebuildChunks();
    const current = (source) => source.snapshotUpdates().filter(({ id }) => !pending.has(id));
    const active = current(mesher),
      expected = current(fresh);
    assert(active.some(({ geometry }) => geometry.index));
    assert.deepEqual(
      active.map(({ id }) => id),
      expected.map(({ id }) => id),
    );
    for (const [i, { id, geometry, mixedSigns }] of active.entries()) {
      assert.equal(mixedSigns, expected[i].mixedSigns);
      const visible = geometry.attributes.position.count > 0;
      assert.equal(surface.chunkMesh(id)?.geometry, visible ? geometry : undefined);
      for (const name of ["position", "normal"]) {
        const values = expandMeshTriples(geometry, geometry.attributes[name].array);
        const reference = expected[i].geometry.attributes[name].array;
        const bytes = (a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength);
        assert(bytes(values).equals(bytes(reference)), `${name} in chunk ${mesher.chunkKey(id)}`);
      }
    }
    if (!pending.size) {
      assert.equal(triangles, fresh.triangles);
      assert.equal(
        surface.group.children.length,
        active.filter(({ geometry }) => geometry.attributes.position.count).length,
      );
    }
  } finally {
    fresh.dispose();
  }
}

test("broad indexed Clay publishes exact seams through rapid overlapping Add and Subtract", (t) => {
  let now = 1;
  t.mock.method(performance, "now", () => now);
  const editor = setup(t),
    runtime = editor.active;
  // The three central chunk boundaries meet at the origin.
  editor.beginStroke();
  for (const offset of [-0.15, 0, 0.15]) {
    dab(editor, "add", offset, offset / 2, offset / 3);
    assert(editor.pendingChunks >= 8);
    assert.equal(editor.drainSparseMeshes(), false);
    assert(runtime.rebuildLive(2, 3));
    now += 11;
  }
  assert(editor.finishStroke(true));
  assert.equal(runtime.brushMeshFocus, undefined);
  assert(editor.drainSparseMeshes(0));
  assert(editor.pendingChunks > 0);
  checkPublished(runtime);
  // Re-enter before the first release has drained. Pending chunks cannot be
  // captured as if they were a complete mesh for the second stroke's Undo.
  editor.beginStroke();
  for (const x of [0.17, 0.03, -0.12]) {
    dab(editor, "subtract", x, -0.08, 0.17);
    assert(runtime.rebuildLive(2, 3));
    now += 11;
  }
  assert(editor.finishStroke(true));
  assert.equal(editor.undoMeshCacheBytes, 0);
  assert(editor.pendingChunks > 0);
  drain(editor);
  checkPublished(runtime);
  assert(editor.undo());
  drain(editor);
  checkPublished(runtime);
});

test("Redo supersedes unfinished cached Undo after a partial broad release", (t) => {
  const volume = new SparseSDFVolume(65, 1);
  volume.brush({ x: 0, y: 0, z: 0 }, 0.56, "add", 1, undefined, 0.6, true);
  const editor = setup(t, volume),
    runtime = editor.active,
    save = () => saveSculptProject(editor.project),
    initial = save();
  editor.beginStroke();
  dab(editor, "subtract", -0.08, 0.06, 0.2);
  assert(runtime.rebuildLive(1, 0));
  dab(editor, "subtract", 0.12, 0.02, 0.18);
  assert(editor.finishStroke(true));
  const carved = save();
  assert(editor.undoMeshCacheBytes > 0);
  assert(editor.drainSparseMeshes(0));
  assert(editor.pendingChunks > 0);

  assert(editor.undo());
  assert.deepEqual(save(), initial);
  assert(runtime.mesher.undoRestoreBytes > 0);
  assert(editor.pendingChunks > 0);
  assert(editor.undo(true));
  assert.equal(runtime.mesher.undoRestoreBytes, 0);
  drain(editor);
  assert.deepEqual(save(), carved);
  checkPublished(runtime);
});

test("overlapping halos capture each original once and requeue rebuilt chunks", (t) => {
  const editor = setup(t),
    { mesher, volume } = editor.active;
  const captured = new Set(),
    calls = [];
  const invalidate = mesher.stampInvalidator((id) => {
    calls.push(id);
    captured.add(id);
  }, captured);
  invalidate(volume.index(16, 16, 16), true);
  const first = queued(mesher);
  assert.equal(first.length, 8);
  invalidate(volume.index(18, 18, 18), true);
  assert.equal(calls.length, first.length);
  assert.deepEqual(queued(mesher), first);
  mesher.rebuildChunks();
  invalidate(volume.index(18, 18, 18), true);
  assert.equal(mesher.pendingChunks, 1);
});
