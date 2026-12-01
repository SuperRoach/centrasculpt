import assert from "node:assert/strict";
import test from "node:test";
import { Raycaster, Vector3 } from "three";
import { newClayVolume } from "../work/test-build/clay-volume.mjs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { openSculptProject, saveSculptProject } from "../work/test-build/project.mjs";
import { sculptMask } from "../work/test-build/sculpt-mask.mjs";
import { SparseSDFVolume } from "../work/test-build/sparse-sdf.mjs";

const settings = {
  mode: "add",
  radius: 0.22,
  strength: 0.35,
  hardness: 0,
  camera: { position: [2, 2, 3], target: [0, 0, 0] },
};

function drain(editor) {
  editor.active.rebuildLive(Infinity, Infinity);
  assert.equal(editor.pendingChunks, 0);
}

function hit(editor, y = 0, z = 0) {
  const ray = new Raycaster(new Vector3(4, y, z), new Vector3(-1, 0, 0));
  const point = ray.intersectObject(editor.active.surface.group, true)[0]?.point;
  assert(point, "expected a live Clay surface");
  return point;
}

function hold(editor, count = 40) {
  editor.beginStroke();
  for (let i = 0; i < count; i++) {
    editor.applyStrokeLocal(hit(editor), settings.radius, "add", settings.strength, 1 / 60, 0);
    drain(editor);
  }
}

function makeEditor(sparse) {
  return new IndependentLayers(
    createBaseProject(newClayVolume(64, false, sparse ? undefined : "dense"), settings),
  );
}

test("surface-following Clay Add grows the sparse starter like dense Clay", () => {
  const dense = makeEditor(false),
    sparse = makeEditor(true);
  try {
    assert(sparse.active.volume instanceof SparseSDFVolume);
    const initialPages = sparse.active.volume.allocatedPages;
    for (const editor of [dense, sparse])
      for (let i = 0; i < 12; i++) {
        hold(editor);
        editor.finishStroke();
      }
    const denseTip = hit(dense).x,
      sparseTip = hit(sparse).x;
    assert(sparseTip > 1.14, `sparse tip ${sparseTip}, dense tip ${denseTip}`);
    assert(
      Math.abs(sparseTip - denseTip) < 0.045,
      `sparse tip ${sparseTip}, dense tip ${denseTip}`,
    );
    for (const y of [-0.1, 0.1]) {
      const drop = sparseTip - hit(sparse, y).x,
        denseDrop = denseTip - hit(dense, y).x;
      assert(
        drop > 0.015 && Math.abs(drop - denseDrop) < 0.035,
        `cap profile: ${drop} vs ${denseDrop}`,
      );
    }
    const beforeUndo = new Uint8Array(saveSculptProject(sparse.project));
    sparse.undo();
    drain(sparse);
    assert(hit(sparse).x < sparseTip);
    sparse.undo(true);
    drain(sparse);
    assert.deepEqual(new Uint8Array(saveSculptProject(sparse.project)), beforeUndo);
    assert.equal(new DataView(beforeUndo.buffer).getUint32(8, true), 25);
    const reopened = new IndependentLayers(openSculptProject(beforeUndo.buffer));
    try {
      assert.equal(hit(reopened).x, sparseTip);
      const oldFace = reopened.active.volume.bounds.max[0];
      for (let i = 0; i < 30 && hit(reopened).x < oldFace + 0.04; i++) {
        hold(reopened);
        reopened.finishStroke();
      }
      assert(hit(reopened).x > oldFace + 0.04, `tip ${hit(reopened).x}, old face ${oldFace}`);
      assert(reopened.active.volume.bounds.max[0] > oldFace);
      assert(reopened.active.volume.allocatedPages < initialPages + 32);
      assert(reopened.active.volume.residentBytes < dense.active.volume.values.byteLength);
    } finally {
      reopened.dispose();
    }
  } finally {
    sparse.dispose();
    dense.dispose();
  }
});

test("reopened v25 exterior distances from earlier dabs extend locally and replay exactly", () => {
  const old = newClayVolume(64);
  assert(old instanceof SparseSDFVolume);
  const legacyRim = old.index(52, 31, 31),
    protectedRim = old.index(52, 32, 32),
    untouched = old.index(52, 38, 31);
  // Old surface dabs subtracted from the implicit value, leaving large
  // positive distances in resident samples that no longer equal the default.
  for (const index of [legacyRim, protectedRim, untouched]) old.writeVoxel(index, 5.8);
  sculptMask(old).write(protectedRim, 1);
  const saved = saveSculptProject(createBaseProject(old, settings));
  assert.equal(new DataView(saved).getUint32(8, true), 25);
  const editor = new IndependentLayers(openSculptProject(saved));
  try {
    const volume = editor.active.volume,
      before = volume.readVoxel(legacyRim);
    hold(editor, 1);
    const after = volume.readVoxel(legacyRim);
    assert(after > 0 && after < 0.3);
    assert.equal(volume.readVoxel(protectedRim), before);
    assert.equal(volume.readVoxel(untouched), before);
    editor.cancelStroke();
    drain(editor);
    assert.equal(volume.readVoxel(legacyRim), before);
    assert.equal(editor.undoCount, 0);
    hold(editor, 1);
    editor.finishStroke();
    editor.undo();
    drain(editor);
    assert.equal(volume.readVoxel(legacyRim), before);
    editor.undo(true);
    drain(editor);
    assert.equal(volume.readVoxel(legacyRim), after);
  } finally {
    editor.dispose();
  }
});
