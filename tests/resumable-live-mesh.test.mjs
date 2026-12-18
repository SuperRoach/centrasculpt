import assert from "node:assert/strict";
import test from "node:test";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { IncrementalMesher } from "../work/test-build/mesh.mjs";
import { openSculptProject, saveSculptProject } from "../work/test-build/project.mjs";
import { SparseSDFVolume } from "../work/test-build/sparse-sdf.mjs";

test("zero-budget slabs preserve complete ordered geometry and discard overlapping edits", () => {
  const volume = new SparseSDFVolume(33, 0.016);
  const dab = (x, z, mode) => volume.brush({ x, y: 0, z }, 0.009, mode, 0.8, undefined, 0.6, true);
  dab(-0.004, 0, "add");
  const mesher = new IncrementalMesher(volume);
  mesher.rebuildChunks();
  const old = mesher.snapshotUpdates().map(({ geometry }) => geometry);
  try {
    dab(0.004, 0, "add");
    mesher.invalidate();
    const slice = () => mesher.rebuildChunks(1, 0, undefined, undefined, false, undefined, true);
    assert.equal(slice().updates.length, 0);
    assert(mesher.liveMeshBytes > 0);
    for (const { geometry } of mesher.snapshotUpdates()) assert(old.includes(geometry));
    dab(0, 0.004, "subtract");
    mesher.invalidate();
    assert.equal(mesher.liveMeshBytes, 0);
    for (let frames = 0; mesher.pendingChunks; frames++) {
      assert(frames < 1000);
      slice();
    }
    const expected = new IncrementalMesher(volume);
    try {
      expected.rebuildChunks();
      const signature = (source) =>
        source
          .snapshotUpdates()
          .map(({ id, geometry }) => [
            source.chunkKey(id),
            geometry.attributes.position.array,
            geometry.attributes.normal.array,
          ]);
      assert.deepEqual(signature(mesher), signature(expected));
    } finally {
      expected.dispose();
    }
    assert.equal(mesher.liveMeshBytes, 0);
  } finally {
    mesher.dispose();
  }
});

test("released growth in a transformed group, cancelled overlap and Undo preserve sparse archive and surface", () => {
  const prior = globalThis.location;
  const seed = new SparseSDFVolume(65, 0.032);
  seed.brush({ x: 0, y: 0, z: 0 }, 0.015, "add", 0.8, undefined, 0.6, true);
  const fixture = new IndependentLayers(
    createBaseProject(seed, {
      mode: "add",
      radius: 0.22,
      strength: 0.8,
      hardness: 0.6,
      camera: { position: [2, 2, 3], target: [0, 0, 0] },
    }),
  );
  const layerId = fixture.active.layer.id;
  const group = fixture.createGroup("Transformed working area");
  fixture.reparent(layerId, group);
  fixture.selectGroup(group);
  fixture.setActiveTransform({
    position: [0.12, -0.2, 0.4],
    rotation: [0.2, -0.4, 0.1],
    scale: [1.5, 1.5, 1.5],
  });
  fixture.select(layerId);
  const archive = saveSculptProject(fixture.project);
  fixture.dispose();
  const make = (enabled) => {
    globalThis.location = { search: enabled ? "?resumableLiveMesh=1" : "?indexedLiveMesh=0" };
    return new IndependentLayers(openSculptProject(archive));
  };
  const baseline = make(false),
    candidate = make(true);
  function stroke(editor, x, mode, action = "finishStroke") {
    editor.beginStroke(mode === "paint" ? "paint" : mode === "mask");
    editor.applyStrokeLocal({ x, y: 0, z: 0 }, 0.009, mode, 0.8, 1 / 30, 0.6, true);
    editor.active.rebuildLive(1, 0);
    editor[action]();
  }
  function verify() {
    for (const editor of [baseline, candidate]) {
      for (let frames = 0; editor.pendingChunks; frames++) {
        assert(frames < 3000);
        editor.drainSparseMeshes(0);
      }
    }
    assert.deepEqual(saveSculptProject(candidate.project), saveSculptProject(baseline.project));
    const snapshot = (editor) =>
      editor.active.mesher
        .snapshotUpdates()
        .map(({ id, geometry }) => [
          editor.active.mesher.chunkKey(id),
          Object.fromEntries(
            Object.entries(geometry.attributes).map(([name, attribute]) => [name, attribute.array]),
          ),
        ]);
    assert.deepEqual(snapshot(candidate), snapshot(baseline));
    for (const editor of [baseline, candidate])
      editor.active.surface.group.updateWorldMatrix(true, false);
    assert.deepEqual(
      candidate.active.surface.group.matrixWorld.elements,
      baseline.active.surface.group.matrixWorld.elements,
    );
  }
  try {
    for (const editor of [baseline, candidate]) {
      stroke(editor, -0.013, "add");
      stroke(editor, -0.014, "subtract", "cancelStroke");
      stroke(editor, -0.075, "add");
    }
    verify();
    for (const mode of ["paint", "mask"]) {
      for (const editor of [baseline, candidate]) stroke(editor, -0.075, mode);
      verify();
    }
    for (const editor of [baseline, candidate]) assert(editor.undo());
    verify();
    for (const editor of [baseline, candidate]) assert(editor.undo(true));
    verify();
  } finally {
    baseline.dispose();
    candidate.dispose();
    globalThis.location = prior;
  }
});

test("working area reports approaching logical and memory limits without changing spacing", () => {
  const volume = new SparseSDFVolume(65, 0.032);
  const editor = new IndependentLayers(
    createBaseProject(volume, {
      mode: "add",
      radius: 0.22,
      strength: 0.8,
      hardness: 0.6,
      camera: { position: [2, 2, 3], target: [0, 0, 0] },
    }),
  );
  try {
    const before = saveSculptProject(editor.project);
    const spacing = volume.step;
    editor.growthLimits = { maxAxisSamples: 70 };
    const axis = editor.sparseDiagnostics();
    assert.equal(axis.remainingAxisSamples, 5);
    assert.match(axis.capacityWarning, /axis/);
    assert.match(axis.capacityAdvice, /layer/);
    editor.growthLimits = { maxSamples: 65 ** 3 + 100 };
    const logical = editor.sparseDiagnostics();
    assert.equal(logical.remainingLogicalSamples, 100);
    assert.match(logical.capacityWarning, /logical/i);
    editor.growthLimits = { maxTransientBytes: editor.trackedBytes + 10 };
    const memory = editor.sparseDiagnostics();
    assert(memory.remainingBytes <= 10);
    assert.match(memory.capacityWarning, /memory/);
    assert.match(memory.capacityAdvice, /Undo/);
    assert.equal(editor.active.volume.step, spacing);
    assert.deepEqual(saveSculptProject(editor.project), before);
  } finally {
    editor.dispose();
  }
});

test("release focus is session-only, applies to one slice and cannot leak into subsequent Undo", () => {
  const prior = globalThis.location;
  globalThis.location = { search: "?focusReleasedBrush=1" };
  const editor = new IndependentLayers(
    createBaseProject(new SparseSDFVolume(65, 0.032), {
      mode: "add",
      radius: 0.22,
      strength: 0.8,
      hardness: 0.6,
      camera: { position: [2, 2, 3], target: [0, 0, 0] },
    }),
  );
  const runtime = editor.active;
  const original = runtime.rebuildLive.bind(runtime);
  let focus;
  runtime.rebuildLive = (...args) => {
    focus = runtime.brushMeshFocus;
    return original(...args);
  };
  try {
    editor.beginStroke();
    const point = { x: -0.004, y: 0, z: 0 };
    editor.applyStrokeLocal(point, 0.008, "add", 0.8, 1 / 30, 0.6, true);
    editor.finishStroke();
    assert.deepEqual(focus, [point]);
    assert.equal(runtime.brushMeshFocus, undefined);
    while (editor.pendingChunks) editor.drainSparseMeshes();
    assert(editor.undo());
    while (editor.pendingChunks) editor.drainSparseMeshes();
    assert.equal(runtime.brushMeshFocus, undefined);
    assert.equal(runtime.triangles, 0);
  } finally {
    editor.dispose();
    globalThis.location = prior;
  }
});

test("repeatedly invalidated aged partial head completes synchronously", (t) => {
  let now = 1;
  t.mock.method(performance, "now", () => now);
  const volume = new SparseSDFVolume(33, 0.016);
  volume.brush({ x: -0.008, y: -0.008, z: -0.008 }, 0.003, "add", 1, undefined, 0.6, true);
  const mesh = new IncrementalMesher(volume);
  const sample = volume.index(8, 8, 8);
  const slice = () => mesh.rebuildChunks(1, 0, undefined, undefined, false, undefined, true);
  try {
    mesh.rebuildChunks();
    const existing = mesh.snapshotUpdates()[0].geometry;
    volume.writeVoxel(sample, volume.readVoxel(sample) - 0.001);
    mesh.invalidateSample(sample, false);
    assert.equal(mesh.oldestPendingAt, 1);
    assert.equal(slice().updates.length, 0);
    assert(mesh.liveMeshBytes > 0);
    assert.equal(mesh.snapshotUpdates()[0].geometry, existing);
    now = 60;
    volume.writeVoxel(sample, volume.readVoxel(sample) - 0.001);
    mesh.invalidateSample(sample, false);
    assert.equal(mesh.oldestPendingAt, 1);
    assert.equal(mesh.liveMeshBytes, 0);
    const update = slice();
    assert.equal(update.updates.length, 1);
    assert.equal(mesh.pendingChunks, 0);
    assert.notEqual(mesh.snapshotUpdates()[0].geometry, existing);
    const expected = new IncrementalMesher(volume);
    try {
      expected.rebuildChunks();
      for (const attr of ["position", "normal"])
        assert.deepEqual(
          mesh.snapshotUpdates()[0].geometry.attributes[attr].array,
          expected.snapshotUpdates()[0].geometry.attributes[attr].array,
        );
    } finally {
      expected.dispose();
    }
  } finally {
    mesh.dispose();
  }
});

test("retiring a project mesher releases its unfinished region and prevents late publication", () => {
  const volume = new SparseSDFVolume(33, 0.016);
  volume.brush({ x: 0, y: 0, z: 0 }, 0.008, "add", 1, undefined, 0.6, true);
  const mesher = new IncrementalMesher(volume);
  assert.equal(
    mesher.rebuildChunks(1, 0, undefined, undefined, false, undefined, true).updates.length,
    0,
  );
  assert(mesher.liveMeshBytes > 0);
  mesher.dispose();
  assert.equal(mesher.liveMeshBytes, 0);
  assert.equal(mesher.pendingChunks, 0);
  assert.throws(() => mesher.rebuildChunks(), /disposed/);
});
