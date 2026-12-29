import assert from "node:assert/strict";
import test from "node:test";
import { forceCloseDatabase, indexedDB } from "fake-indexeddb";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { createBaseProject, SdfLayer } from "../work/test-build/layers.mjs";
import { renameNative } from "../work/test-build/library-codec.mjs";
import { evaluatePrimitive } from "../work/test-build/parametric-primitive.mjs";
import { openSculptProject, saveSculptProject } from "../work/test-build/project.mjs";
import { ProjectBrowser } from "../work/test-build/project-browser.mjs";
import { NativeRecordCache } from "../work/test-build/project-encoder.mjs";
import { ProjectLibrary } from "../work/test-build/project-library.mjs";
import { openMeshPlan, rebuildProjectMeshes } from "../work/test-build/project-staging.mjs";
import { validateSparseVoxels, validateVoxels } from "../work/test-build/project-validation.mjs";
import { IndexedRecoveryStore } from "../work/test-build/recovery-store.mjs";
import { createReference } from "../work/test-build/reference-images.mjs";
import { sculptMask } from "../work/test-build/sculpt-mask.mjs";
import { sculptPaint } from "../work/test-build/sculpt-paint.mjs";
import { SDFVolume } from "../work/test-build/sdf.mjs";
import { SparseSDFVolume } from "../work/test-build/sparse-sdf.mjs";

const settings = {
  mode: "add",
  radius: 0.22,
  strength: 0.35,
  hardness: 0.6,
  camera: { position: [2.4, 1.7, 3.3], target: [0, 0, 0] },
};
function compare(project, cache, hits) {
  const full = saveSculptProject(project);
  const result = saveSculptProject(project, undefined, undefined, cache);
  assert.deepEqual(new Uint8Array(result), new Uint8Array(full));
  assert.equal(cache.hits, hits);
  const loaded = openSculptProject(result);
  assert.deepEqual(new Uint8Array(saveSculptProject(loaded)), new Uint8Array(full));
  return result;
}
test("exact records survive real Undo, redo, branching edits, masks, paint, transforms, references, version and Save As", () => {
  const project = createBaseProject(new SDFVolume(25), settings);
  const editor = new IndependentLayers(project);
  const layer = project.activeLayer;
  const cache = new NativeRecordCache();
  try {
    const first = compare(project, cache, 0);
    new Uint8Array(first).fill(0);
    compare(project, cache, 1);
    const dab = (x) => {
      editor.beginStroke();
      for (let i = 0; i < 3; i++)
        editor.applyStroke({ x, y: 0, z: 0.85 }, 0.3, "add", 0.5, 1 / 60, 0.6);
      editor.finishStroke();
    };
    dab(0);
    const edited = compare(project, cache, 0);
    assert(editor.undo());
    compare(project, cache, 0);
    assert(editor.undo(true));
    assert.deepEqual(compare(project, cache, 0), edited);
    assert(editor.undo());
    dab(0.15);
    assert.equal(editor.redoCount, 0);
    assert.notDeepEqual(compare(project, cache, 0), edited);
    layer.transform.position[0] = 0.2;
    sculptMask(layer.volume).write(10, 0.5);
    const paint = sculptPaint(layer.volume);
    paint.channels[0].write(12, 0.5);
    paint.channels[3].write(12, 1);
    const png = Uint8Array.from(
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVQIHWP4z8Dwn4GBgQEADfkB/VCm7xQAAAAASUVORK5CYII=",
        "base64",
      ),
    );
    editor.display.references = [createReference(png, "Image", "image-id")];
    editor.display.setColour(project.id, layer.id, "#123456");
    project.displayPreferences = editor.display.snapshot(project.id, [layer]);
    compare(project, cache, 1);
    project.displayPreferences.references[0].bytes[45] ^= 1;
    const copy = openSculptProject(renameNative(compare(project, cache, 1), "Save As", true));
    assert.notEqual(project.id, copy.id);
    compare(copy, cache, 0);
    compare(project, cache, 0);
    const sparse = new SparseSDFVolume(17, 1);
    sparse.writeVoxel(320, -0);
    project.layerStack.insert(new SdfLayer(sparse, { order: 1 }));
    compare(project, cache, 0);
    compare(project, cache, 2);
    sparse.writeVoxel(320, 0);
    compare(project, cache, 1);
    sparse.writeVoxel(320, NaN);
    assert.throws(() => saveSculptProject(project, undefined, undefined, cache), /non-finite/);
  } finally {
    editor.dispose();
  }
});
test("cache admission, eviction, and primitive dependencies cannot bypass source validation", () => {
  const primitive = { kind: "box", width: 0.5, height: 0.4, depth: 0.5, cornerRadius: 0.02 };
  const run = evaluatePrimitive(primitive, 33, 63 ** 3);
  let step = run.next();
  while (!step.done) step = run.next();
  const project = createBaseProject(step.value, settings),
    layer = project.activeLayer;
  layer.primitive = primitive;
  const cache = new NativeRecordCache(150000);
  compare(project, cache, 0);
  compare(project, cache, 1);
  layer.primitive.width = 0.4;
  assert.throws(() => saveSculptProject(project, undefined, undefined, cache), /match/);
  layer.primitive.width = 0.5;
  layer.volume.values[100] += 0.01;
  assert.throws(() => saveSculptProject(project, undefined, undefined, cache), /match/);
  const large = createBaseProject(new SDFVolume(45), settings);
  compare(large, cache, 0);
  assert.equal(cache.bytes, 0);
  compare(large, cache, 0);
  compare(projectFromDisk(), cache, 0);
  assert(cache.bytes <= 150000);
});
function projectFromDisk() {
  return openSculptProject(saveSculptProject(createBaseProject(new SDFVolume(17), settings)));
}
test("sparse admission has the dense tetrahedron count at every sign combination and page seam", () => {
  const v = new SparseSDFVolume(11, 1),
    dense = new Float32Array(11 ** 3).fill(v.defaultValue);
  for (let mask = 0; mask < 256; mask++) {
    for (let i = 0; i < 8; i++) {
      const at = 7 + 11 * (7 + 11 * 7) + (i & 1) + 11 * ((i >> 1) & 1) + 121 * (i >> 2);
      dense[at] = mask & (1 << i) ? -1 : 1;
      v.writeVoxel(at, dense[at]);
    }
    assert.equal(validateSparseVoxels(v), validateVoxels(dense, 11, 1));
  }
});
test("dependency staging covers nested operands, printable children, hidden ancestors and cancellation", async () => {
  const p = createBaseProject(new SDFVolume(17), settings),
    s = p.layerStack,
    root = p.activeLayer;
  const add = () => {
    const l = new SdfLayer(new SDFVolume(17), { order: s.layers.length, visible: false });
    s.insert(l);
    return l;
  };
  const operand = add(),
    nested = add(),
    parent = add(),
    member = add(),
    hidden = add();
  s.select(root.id);
  root.assemblyPart = { clearanceMM: 0.1 };
  s.hierarchy.reparent(member.id, root.id);
  s.hierarchy.reparent(nested.id, parent.id);
  const edge = (id, source) => [
    { id, sourceId: source.id, enabled: true, operation: "difference" },
  ];
  root.booleanModifiers = edge("outer", operand);
  operand.booleanModifiers = edge("inner", nested);
  const { required, hidden: later } = openMeshPlan(p);
  assert.deepEqual(later, [hidden]);
  assert.equal(required.length, 5);
  const candidate = new IndependentLayers(p, undefined, true);
  try {
    await rebuildProjectMeshes(candidate, () => {}, required);
    assert(!candidate.recoveryReady);
    assert(candidate.runtime(hidden.id).mesher.pendingChunks);
    await assert.rejects(
      rebuildProjectMeshes(
        candidate,
        () => {
          throw Error("stale");
        },
        later,
      ),
      /stale/,
    );
    assert(candidate.runtime(hidden.id).mesher.pendingChunks);
    await rebuildProjectMeshes(candidate, () => {}, later);
    assert(candidate.recoveryReady);
  } finally {
    candidate.dispose();
  }
});
test("rapid saves, interrupted replacement, stale thumbnail and forced database disconnect retain committed bytes", async () => {
  const db = new ProjectLibrary(indexedDB, crypto.randomUUID()),
    recovery = new IndexedRecoveryStore(indexedDB, crypto.randomUUID());
  const data = saveSculptProject(projectFromDisk());
  let signal = new AbortController();
  const browser = new ProjectBrowser(db, {
    key: () => "a",
    ready: () => true,
    changed() {},
    saveSignal: () => signal.signal,
    encode: async () => data,
  });
  try {
    const save = () => browser.activate("library:save");
    await Promise.all([save(), save()]);
    const old = browser.current;
    assert.equal(old.revision, 1);
    await save();
    assert.equal(browser.current.revision, 2);
    assert.equal(await db.attachThumbnail(old, "data:image/png;base64,AAAA"), false);
    const pending = save();
    signal.abort();
    await pending;
    assert(browser.error);
    signal = new AbortController();
    await recovery.write(
      { id: "last", format: 1, bytes: data.byteLength, createdAt: 1 },
      data,
      signal.signal,
    );
    for (const conn of [await db.open(), await recovery.open()]) {
      const closed = new Promise((resolve) =>
        conn.addEventListener("close", resolve, { once: true }),
      );
      forceCloseDatabase(conn);
      await closed;
    }
    const saved = await db.read(old.id);
    assert.equal(saved.record.revision, 2);
    assert.equal(saved.record.thumbnail, undefined);
    assert.deepEqual((await recovery.read("last")).data, data);
    assert.deepEqual(saved.data, renameNative(data, browser.name));
  } finally {
    db.close();
    recovery.close();
  }
});

test("native primitive staging retains exact render and export attributes without duplicate voxel meshes", async () => {
  const primitive = { kind: "box", width: 0.5, height: 0.4, depth: 0.5, cornerRadius: 0.02 };
  const run = evaluatePrimitive(primitive, 63, 63 ** 3);
  let step = run.next();
  while (!step.done) step = run.next();
  const p = createBaseProject(step.value, settings);
  p.activeLayer.primitive = primitive;
  const bytes = saveSculptProject(p);
  const ordinary = new IndependentLayers(openSculptProject(bytes));
  const staged = new IndependentLayers(openSculptProject(bytes), undefined, true);
  try {
    await rebuildProjectMeshes(staged, () => {});
    assert(staged.recoveryReady);
    assert.equal(staged.active.mesher.ownedGeometryBytes, 0);
    assert.equal(ordinary.active.mesher.ownedGeometryBytes, 0);
    assert.equal(staged.trackedBytes, ordinary.trackedBytes);
    // A native primitive can still yield its sole display mesh to the export encoder.
    const restore = staged.beginExportDisplayLease();
    staged.reclaimExportDisplayBytes(1);
    assert.equal(staged.active.triangles, 0);
    assert(staged.trackedBytes < ordinary.trackedBytes);
    await restore();
    assert.equal(staged.trackedBytes, ordinary.trackedBytes);
    assert.equal(staged.active.mesher.ownedGeometryBytes, 0);
    // Force a full remesh for the comparison. Only untouched queues may skip extraction.
    ordinary.active.mesher.invalidate();
    ordinary.active.rebuild();
    assert(ordinary.active.mesher.ownedGeometryBytes > 0);
    assert(staged.trackedBytes < ordinary.trackedBytes);
    assert.equal(staged.active.triangles, ordinary.active.triangles);
    for (const key of ["position", "normal"]) {
      const attr = (r) => r.active.surface.group.children[0].geometry.getAttribute(key).array;
      assert.deepEqual(attr(staged), attr(ordinary));
    }
    assert.deepEqual(
      staged.active.exportUpdates()[0].geometry.attributes.position.array,
      ordinary.active.exportUpdates()[0].geometry.attributes.position.array,
    );
    assert.deepEqual(saveSculptProject(staged.project), bytes);
    staged.active.mesher.invalidate();
    assert(!staged.active.restorePrimitiveSurface());
    assert(staged.active.mesher.pendingChunks > 0);
  } finally {
    ordinary.dispose();
    staged.dispose();
  }
});
