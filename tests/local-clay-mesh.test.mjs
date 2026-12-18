import assert from "node:assert/strict";
import test from "node:test";
import { newClayVolume } from "../work/test-build/clay-volume.mjs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { LOCAL_CLAY_MAX_BYTES, LocalClayMesh } from "../work/test-build/local-clay-mesh.mjs";
import { expandMeshTriples, IncrementalMesher } from "../work/test-build/mesh.mjs";
import { openSculptProject, saveSculptProject } from "../work/test-build/project.mjs";
import { SparseSDFVolume } from "../work/test-build/sparse-sdf.mjs";

const settings = {
  mode: "add",
  radius: 0.22,
  strength: 0.8,
  hardness: 0.5,
  camera: { position: [2, 2, 3], target: [0, 0, 0] },
};
function editorWith(query, archive) {
  const prior = globalThis.location;
  try {
    globalThis.location = { search: query };
    return new IndependentLayers(openSculptProject(archive));
  } finally {
    globalThis.location = prior;
  }
}
function signature(mesher) {
  return mesher.snapshotUpdates().map(({ id, geometry, mixedSigns }) => [
    id,
    mixedSigns,
    ...Object.keys(geometry.attributes)
      .sort()
      .map((key) => [key, geometry.attributes[key].array]),
  ]);
}
function live(mesher) {
  return mesher.rebuildChunks(
    Infinity,
    Infinity,
    undefined,
    undefined,
    false,
    undefined,
    false,
    true,
  );
}
function drain(editor) {
  while (editor.pendingChunks) {
    const left = editor.pendingChunks;
    editor.drainSparseMeshes(0);
    assert(editor.pendingChunks < left);
  }
  editor.updateMaskOverlays(Infinity);
}
function edit(editor, mode, x = 0.22, action = "finish") {
  editor.beginStroke(mode === "paint" ? "paint" : mode === "mask");
  for (let i = 0; i < 6; i++) {
    editor.applyStrokeLocal(
      { x: x + i * 0.009, y: 0.04 + 0.01 * i, z: 0.8 },
      0.14,
      mode,
      0.7,
      1 / 90,
      0.45,
      true,
    );
    if (i % 2 === 0) editor.active.rebuildLive(1, 0);
  }
  if (action === "cancel") editor.cancelStroke();
  else editor.finishStroke(true);
  if (action !== "pending") drain(editor);
}
for (const [span, indexed] of [
  [16, false],
  [4, false],
  [16, true],
  [4, true],
])
  test(`row reuse (${span}, indexed=${indexed}) is bounded and exact for signed and clipped halos and eviction`, () => {
    const volume = new SparseSDFVolume(65, 1, undefined, {
      dimensions: [102, 102, 77],
      latticeMin: [-17, -20, -11],
    });
    const mesher = new IncrementalMesher(volume, 16, false, indexed);
    const cache = new LocalClayMesh(span);
    mesher.localClay = cache;
    function sample(x, y, z, value) {
      const id = volume.index(x, y, z),
        old = volume.readVoxel(id);
      volume.writeVoxel(id, value);
      mesher.invalidateSample(id, old < 0 !== value < 0);
    }
    function check() {
      live(mesher);
      const exact = new IncrementalMesher(volume);
      try {
        exact.rebuildChunks();
        assert.deepEqual(expanded(mesher), expanded(exact));
        assert.equal(mesher.triangles, exact.triangles);
        assert.equal(mesher.liveMeshBytes, cache.bytes);
        assert(cache.bytes <= LOCAL_CLAY_MAX_BYTES);
      } finally {
        exact.dispose();
      }
    }
    try {
      for (let y = 8; y < 101; y += 16) for (let x = 8; x < 101; x += 16) sample(x, y, 11, -0.13);
      check();
      assert.equal(cache.size, 32);
      const full = cache.fullChunks;
      sample(8, 8, 11, -0.27);
      check();
      assert(cache.fullChunks > full);
      // Both sides of the z seam, including changes that only affect normals.
      sample(8, 8, 13, 0.01);
      sample(8, 8, 9, 0.02);
      sample(9, 8, 11, -0.08);
      check();
      assert(cache.reusedChunks > 0);
      sample(8, 8, 11, volume.defaultValue);
      sample(9, 8, 11, volume.defaultValue);
      check();
      sample(100, 99, 75, -0.1);
      check();
      sample(99, 99, 75, 0.06);
      check();
      const beforeBroad = cache.fullChunks;
      for (let z = 12; z <= 26; z += 3) for (let y = 5; y <= 19; y += 3) sample(8, y, z, -0.05);
      check();
      assert(cache.fullChunks > beforeBroad);
      mesher.invalidate();
      assert.equal(cache.bytes, 0);
      check();
    } finally {
      mesher.dispose();
    }
    assert.equal(mesher.liveMeshBytes, 0);
  });
test("mirrored strokes, overlays, cancellation, cached Undo and growth retain the complete source and mesh", () => {
  const archive = saveSculptProject(createBaseProject(newClayVolume(64), settings));
  // This case compares the raw, unshared attribute buffers. Indexed row
  // reuse can lay out the same triangle corners in a different vertex order.
  const base = editorWith("?indexedLiveMesh=0", archive),
    local = editorWith("?indexedLiveMesh=0&localClayMesh=1", archive);
  const editors = [base, local];
  const compare = () => {
    assert.deepEqual(
      new Uint8Array(saveSculptProject(base.project)),
      new Uint8Array(saveSculptProject(local.project)),
    );
    assert.deepEqual(signature(base.active.mesher), signature(local.active.mesher));
    assert.deepEqual(local.exportSources()[0].chunks, base.exportSources()[0].chunks);
  };
  try {
    for (const editor of editors) {
      editor.setUndoMeshCacheEnabled(true);
      editor.symmetry.enabled = true;
      edit(editor, "add");
    }
    compare();
    assert(!base.active.mesher.localClay);
    assert(local.active.mesher.localClay.reusedChunks > 0);
    assert.equal(local.trackedBytes - base.trackedBytes, local.active.mesher.localClay.bytes);
    for (const redo of [false, true]) {
      for (const editor of editors) {
        assert(editor.undo(redo));
        drain(editor);
      }
      assert.equal(local.active.mesher.liveMeshBytes, 0);
      compare();
    }
    for (const mode of ["paint", "mask", "smooth"]) {
      for (const editor of editors) edit(editor, mode);
      compare();
    }
    for (const editor of editors) {
      edit(editor, "subtract", 0.19, "pending");
      assert(editor.pendingChunks > 0);
      assert.throws(() => editor.exportSources(), /Wait for committed/);
      assert.throws(() => editor.exportGroup(), /Wait for committed/);
      edit(editor, "add", 0.21, "cancel");
    }
    compare();
    assert.equal(local.active.mesher.liveMeshBytes, 0);
    for (const editor of editors) {
      edit(editor, "add", -1.75);
      assert(editor.active.volume.latticeMin[0] < 0);
      edit(editor, "subtract", -1.77);
    }
    compare();
    const original = local.active;
    local.create(64, true, "sparse");
    assert.equal(original.mesher.liveMeshBytes, 0);
    local.select(original.layer.id);
    edit(local, "smooth");
    const reopened = editorWith("?indexedLiveMesh=0", saveSculptProject(local.project));
    try {
      drain(reopened);
      assert.deepEqual(signature(reopened.active.mesher), signature(local.active.mesher));
    } finally {
      reopened.dispose();
    }
  } finally {
    for (const editor of editors) editor.dispose();
  }
});
function expanded(mesher) {
  return mesher
    .snapshotUpdates()
    .map(({ id, geometry, mixedSigns }) => [
      id,
      mixedSigns,
      ...["position", "normal"].map((name) =>
        expandMeshTriples(geometry, geometry.attributes[name].array),
      ),
    ]);
}
test("mirrored Flatten, Inflate and Scrape can alternate with Clay across indexed and short runs", () => {
  const archive = saveSculptProject(createBaseProject(newClayVolume(64), settings));
  const editors = [
    "",
    "?localClayMesh=1&indexedLiveMesh=0",
    "?localClayMesh=2&indexedLiveMesh=0",
    "?localClayMesh=1&indexedLiveMesh=1",
    "?localClayMesh=2&indexedLiveMesh=1",
  ].map((q) => editorWith(q, archive));
  try {
    const compare = () => {
      const expected = expanded(editors[0].active.mesher);
      const bytes = new Uint8Array(saveSculptProject(editors[0].project));
      for (const editor of editors.slice(1)) {
        assert.deepEqual(expanded(editor.active.mesher), expected);
        assert.deepEqual(new Uint8Array(saveSculptProject(editor.project)), bytes);
      }
    };
    for (const mode of ["add", "flatten", "inflate", "scrape", "subtract", "smooth"]) {
      for (const editor of editors) {
        editor.symmetry.enabled = true;
        const n = editor.undoCount;
        const prior = editor.active.mesher.localClay?.reusedChunks ?? 0;
        edit(editor, mode);
        assert.equal(editor.undoCount, n + 1, mode);
        if (editor !== editors[0])
          assert(editor.active.mesher.localClay.reusedChunks > prior, mode);
      }
      compare();
    }
    for (const editor of editors.slice(3))
      assert(editor.active.mesher.snapshotUpdates().some(({ geometry }) => !!geometry.index));
    for (const redo of [false, true]) {
      for (const editor of editors) {
        assert(editor.undo(redo));
        drain(editor);
      }
      compare();
    }
  } finally {
    for (const editor of editors) editor.dispose();
  }
});
test("local row caching stays off for dense, competing experiments and tight memory budgets", () => {
  for (const flag of [
    "dense",
    "resumableLiveMesh",
    "backgroundLiveMesh",
    "contiguousMeshCells",
    "tight",
  ]) {
    const data = saveSculptProject(
      createBaseProject(newClayVolume(33, false, flag === "dense" ? "dense" : "sparse"), settings),
    );
    const editor = editorWith("?localClayMesh=1&" + flag + "=1", data);
    try {
      if (flag === "tight") editor.growthLimits = { maxTransientBytes: editor.trackedBytes + 2048 };
      editor.beginStroke();
      assert.equal(editor.active.mesher.localClay, undefined);
      editor.cancelStroke();
    } finally {
      editor.dispose();
    }
  }
});
