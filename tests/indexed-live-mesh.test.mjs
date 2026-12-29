import assert from "node:assert/strict";
import test from "node:test";
import { Ray, Vector3 } from "three";
import { exportAdmission, optimiseExportMesh } from "../work/test-build/export-mesh.mjs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { expandMeshTriples, IncrementalMesher } from "../work/test-build/mesh.mjs";
import { RadialMoveField } from "../work/test-build/move-field.mjs";
import { openSculptProject, saveSculptProject } from "../work/test-build/project.mjs";
import { SDFVolume } from "../work/test-build/sdf.mjs";
import { SparseSDFVolume } from "../work/test-build/sparse-sdf.mjs";
import { raycastSurface } from "../work/test-build/surface-snapping.mjs";

const settings = {
  mode: "add",
  radius: 0.22,
  strength: 0.8,
  hardness: 0.6,
  camera: { position: [2, 2, 3], target: [0, 0, 0] },
};
const center = new Vector3(0, 0, 0.52);
function snapshot(mesher) {
  return mesher
    .snapshotUpdates()
    .filter(({ geometry }) => geometry.attributes.position.count)
    .map(({ id, geometry }) => [
      mesher.chunkKey(id),
      ["position", "normal", "color"].map((name) => {
        const attribute = geometry.getAttribute(name);
        const data = attribute && expandMeshTriples(geometry, attribute.array);
        return data && Buffer.from(data.buffer, data.byteOffset, data.byteLength);
      }),
    ]);
}
function drain(editor) {
  for (let left = editor.pendingChunks; left; left = editor.pendingChunks) {
    editor.drainSparseMeshes();
    assert(editor.pendingChunks < left);
  }
  editor.updateMaskOverlays(Infinity);
}
function edit(editor, mode, cancel = false) {
  editor.beginStroke(mode === "paint" ? "paint" : mode === "mask");
  editor.applyStrokeLocal(center, 0.16, mode, 0.8, 1 / 30, 0.6, true);
  if (cancel) editor.cancelStroke();
  else editor.finishStroke();
  drain(editor);
}
async function move(editor, cancelled = false) {
  const owner = {};
  const controller = new AbortController();
  const field = new RadialMoveField();
  field.capture(center, 0.35, 2, 1);
  field.setDisplacement(new Vector3(0.08, 0.015, 0.05));
  editor.beginPreview(owner);
  try {
    return await editor.commitMove(owner, field, controller.signal, () => {
      if (cancelled) controller.abort();
    });
  } finally {
    editor.endPreview(owner);
  }
}
function pick(editor) {
  const group = editor.active.surface.group;
  group.updateWorldMatrix(true, true);
  const ray = new Ray(new Vector3(0.031, 0.027, 1.4), new Vector3(0, 0, -1));
  const chunks = [];
  editor.active.surface.spatial.ray(ray, chunks);
  const hit = raycastSurface(
    ray,
    chunks.map((mesh) => ({ id: mesh.name, mesh, kind: "sculpt" })),
  );
  assert(hit);
  return [hit.point.toArray(), hit.normal.toArray(), hit.faceIndex];
}

for (const Volume of [SparseSDFVolume, SDFVolume]) {
  test(`indexed ${Volume.name} publishes exact expanded triangles through Clay, paint, Undo and Move`, async () => {
    const volume = new Volume(33, 1);
    if (volume instanceof SDFVolume) volume.values.fill(4);
    volume.brush(new Vector3(0, 0, 0), 0.57, "add", 1, undefined, 0.6, true);
    const file = saveSculptProject(createBaseProject(volume, settings));
    const priorLocation = globalThis.location;
    globalThis.location = { search: "?indexedLiveMesh=0" };
    const base = new IndependentLayers(openSculptProject(file));
    globalThis.location = { search: "" };
    const indexed = new IndependentLayers(openSculptProject(file));
    const editors = [base, indexed];
    try {
      for (const editor of editors) editor.setUndoMeshCacheEnabled(true);
      function compare() {
        assert.deepEqual(
          new Uint8Array(saveSculptProject(indexed.project)),
          new Uint8Array(saveSculptProject(base.project)),
        );
        assert.equal(indexed.active.triangles, base.active.triangles);
        assert.deepEqual(snapshot(indexed.active.mesher), snapshot(base.active.mesher));
        assert(indexed.active.mesher.snapshotUpdates().some(({ geometry }) => geometry.index));
        assert(indexed.active.mesher.ownedGeometryBytes < base.active.mesher.ownedGeometryBytes);
      }
      compare();
      assert.deepEqual(pick(indexed), pick(base));
      for (const editor of editors) edit(editor, "add");
      assert(indexed.undoMeshCacheBytes > 0);
      assert(indexed.undoMeshCacheBytes < base.undoMeshCacheBytes);
      compare();
      for (const redo of [false, true]) {
        for (const editor of editors) {
          assert(editor.undo(redo));
          drain(editor);
        }
        compare();
      }
      for (const editor of editors) edit(editor, "subtract", true);
      compare();
      for (const mode of ["paint", "mask"]) for (const editor of editors) edit(editor, mode);
      compare();

      const [soup, shared] = editors.map((editor) => editor.exportSources()[0]);
      assert(shared.chunks.some((chunk) => chunk.indices && chunk.colours));
      for (const format of ["glb", "stl"]) {
        const indexedCost = exportAdmission([shared], "fast", undefined, format);
        const expandedCost = exportAdmission([soup], "fast", undefined, format);
        assert.equal(indexedCost.corners, expandedCost.corners);
        assert(indexedCost.estimatedBytes < expandedCost.estimatedBytes);
      }
      assert.throws(() => exportAdmission([shared], "fast", 4096), /Not enough memory/);
      for (const quality of ["fast", "standard", "high"])
        assert.deepEqual(
          await optimiseExportMesh(shared, quality),
          await optimiseExportMesh(soup, quality),
        );

      await assert.rejects(move(indexed, true), /cancel/i);
      assert.equal(indexed.pendingChunks, 0);
      compare();
      for (const editor of editors) assert(await move(editor));
      compare();
      for (const redo of [false, true]) {
        for (const editor of editors) {
          assert(editor.undo(redo));
          drain(editor);
        }
        compare();
      }
    } finally {
      for (const editor of editors) editor.dispose();
      if (priorLocation === undefined) delete globalThis.location;
      else globalThis.location = priorLocation;
    }
  });
}

test("indexed meshing preserves zero intersections, winding and seams across dirty chunks", () => {
  const volume = new SDFVolume(33, 1, false);
  for (let z = 0; z < 33; z++)
    for (let y = 0; y < 33; y++)
      for (let x = 0; x < 33; x++)
        volume.values[volume.index(x, y, z)] = (x - y + z - 16) * volume.step;
  const base = new IncrementalMesher(volume);
  const indexed = new IncrementalMesher(volume, 16, false, true);
  const rebuild = () => {
    while (base.pendingChunks) base.rebuildChunks(2);
    while (indexed.pendingChunks) indexed.rebuildChunks(2);
    assert.equal(indexed.triangles, base.triangles);
    assert.deepEqual(snapshot(indexed), snapshot(base));
  };
  try {
    rebuild();
    const before = new Map(indexed.snapshotUpdates().map(({ id, geometry }) => [id, geometry]));
    volume.values[volume.index(24, 24, 24)] = -volume.step * 0.5;
    for (const mesher of [base, indexed])
      mesher.invalidate({ min: [24, 24, 24], max: [24, 24, 24] });
    const dirty = indexed.pendingChunks;
    assert(dirty > 0 && dirty < before.size);
    rebuild();
    assert.equal(
      indexed.snapshotUpdates().filter(({ id, geometry }) => before.get(id) !== geometry).length,
      dirty,
    );
  } finally {
    base.dispose();
    indexed.dispose();
  }
});

test("predictive slices preserve dirty order and always service the first chunk", (t) => {
  const volume = new SDFVolume(33, 1);
  const mesher = new IncrementalMesher(volume);
  const baseline = new IncrementalMesher(volume);
  let now = 0;
  t.mock.method(performance, "now", () => (now += 0.2));
  try {
    const order = baseline.rebuildChunks().updates.map(({ id }) => id);
    const first = mesher.rebuildChunks(12, 1, undefined, undefined, true);
    assert.equal(first.updates.length, 1);
    const slices = [...first.updates];
    while (mesher.pendingChunks) {
      const batch = mesher.rebuildChunks(12, 0, undefined, undefined, true);
      assert.equal(batch.updates.length, 1);
      slices.push(...batch.updates);
    }
    assert.deepEqual(
      slices.map(({ id }) => id),
      order,
    );
    assert.equal(mesher.triangles, baseline.triangles);
    assert.deepEqual(snapshot(mesher), snapshot(baseline));
  } finally {
    mesher.dispose();
    baseline.dispose();
  }
});

test("published chunk bounds match Three for indexed, expanded and cleared surfaces", () => {
  for (const indexed of [false, true]) {
    const volume = new SparseSDFVolume(33, 1);
    volume.brush(new Vector3(-0.25, 0.125, 0), 0.51, "add", 1, undefined, 0.6, true);
    const mesh = new IncrementalMesher(volume, 16, false, indexed);
    try {
      const check = () => {
        const { updates } = mesh.rebuildChunks();
        for (const { geometry } of updates) {
          const box = geometry.boundingBox.clone();
          const sphere = geometry.boundingSphere.clone();
          geometry.computeBoundingBox();
          geometry.computeBoundingSphere();
          assert.deepEqual(box, geometry.boundingBox);
          assert.deepEqual(sphere, geometry.boundingSphere);
        }
        return updates.some((x) => x.geometry.attributes.position.count > 0);
      };
      assert(check());
      volume.brush(new Vector3(), 2, "subtract", 1, undefined, 0.6, true);
      mesh.invalidate();
      assert.equal(check(), false);
    } finally {
      mesh.dispose();
    }
  }
});
