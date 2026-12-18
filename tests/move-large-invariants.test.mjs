import assert from "node:assert/strict";
import test from "node:test";
import { Vector3 } from "three";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { meshCornerCount } from "../work/test-build/mesh.mjs";
import { MoveMeshPreview } from "../work/test-build/move-mesh-preview.mjs";
import { openSculptProject, saveSculptProject } from "../work/test-build/project.mjs";
import { SDFVolume } from "../work/test-build/sdf.mjs";

const settings = {
  mode: "add",
  radius: 0.22,
  strength: 0.35,
  hardness: 0.5,
  camera: { position: [2, 2, 3], target: [0, 0, 0] },
};
for (const indexed of [false, true])
  test(`million-corner SDF remains exact through Move, save/load, history, GLB export and expanded local preview (indexed=${indexed})`, async (t) => {
    const previous = globalThis.location;
    globalThis.location = { search: indexed ? "" : "?indexedLiveMesh=0" };
    t.after(() => {
      if (previous === undefined) delete globalThis.location;
      else globalThis.location = previous;
    });
    await verifyLargeMove(indexed);
  });

async function verifyLargeMove(indexed) {
  const v = new SDFVolume(192);
  for (let i = 0; i < v.values.length; i++) v.values[i] -= 0.1;
  const l = new IndependentLayers(createBaseProject(v, settings)),
    preview = new MoveMeshPreview();
  let exported, loaded;
  try {
    const surface = l.active.surface,
      total = surface.group.children.reduce(
        (sum, m) => sum + m.geometry.attributes.position.count,
        0,
      );
    const corners = surface.group.children.reduce((sum, m) => sum + meshCornerCount(m.geometry), 0);
    assert(corners > 1e6);
    if (indexed) assert(total < corners);
    else assert.equal(total, corners);
    const positions = surface.group.children.map((m) => m.geometry.attributes.position),
      normals = surface.group.children.map((m) => m.geometry.attributes.normal),
      materials = surface.group.children.map((m) => m.material),
      before = saveSculptProject(l.project);
    preview.begin(surface.group, new Vector3(0, 0, 0.95), 0.25, 2, 1, Infinity, surface.spatial);
    assert(preview.candidateVertices < total / 5);
    for (let i = 0; i < 100; i++) preview.update(new Vector3(0.03 * Math.sin(i), 0, 0.02));
    preview.restore();
    assert.deepEqual(saveSculptProject(l.project), before);
    assert.equal(l.undoCount, 0);
    surface.group.children.forEach((m, i) => {
      assert.equal(m.geometry.attributes.position, positions[i]);
      assert.equal(m.geometry.attributes.normal, normals[i]);
      assert.equal(m.material, materials[i]);
    });
    // Whole-sculpture stress coverage also has no count gate. Infinity isolates the
    // semantic assertion from scheduling noise; default time budgets are benchmarked separately.
    preview.begin(surface.group, new Vector3(), 2, 2, 1, Infinity, surface.spatial);
    assert.equal(preview.affectedVertices, total);
    preview.update(new Vector3(0.02, 0, 0));
    exported = l.exportGroup();
    assert.equal(exported.children[0].geometry.attributes.position.count, corners);
    preview.cancel();
    const reader = globalThis.FileReader;
    globalThis.FileReader = class {
      readAsArrayBuffer(blob) {
        blob.arrayBuffer().then((b) => {
          this.result = b;
          this.onloadend?.();
        });
      }
    };
    try {
      const glb = await new GLTFExporter().parseAsync(exported, { binary: true }),
        view = new DataView(glb),
        json = JSON.parse(
          new TextDecoder().decode(new Uint8Array(glb, 20, view.getUint32(12, true))),
        );
      assert.equal(view.getUint32(0, true), 0x46546c67);
      assert.equal(json.accessors[json.meshes[0].primitives[0].attributes.POSITION].count, corners);
    } finally {
      globalThis.FileReader = reader;
    }
    loaded = new IndependentLayers(openSculptProject(before));
    assert.deepEqual(loaded.active.volume.values, v.values);
    assert.equal(
      loaded.active.surface.group.children.reduce(
        (n, m) => n + m.geometry.attributes.position.count,
        0,
      ),
      total,
    );
    l.beginStroke();
    l.applyStrokeLocal({ x: 0, y: 0, z: 0.95 }, 0.16, "subtract", 0.35, 1 / 90, 0.5, true);
    l.finishStroke();
    const edited = saveSculptProject(l.project);
    assert.notDeepEqual(edited, before);
    l.undo();
    assert.deepEqual(saveSculptProject(l.project), before);
    l.undo(true);
    assert.deepEqual(saveSculptProject(l.project), edited);
    l.beginStroke();
    l.applyStrokeLocal({ x: 1.75, y: 0, z: 0 }, 0.14, "add", 0.35, 1 / 90, 0.5, true);
    l.finishStroke();
    assert(l.active.expansions > 0);
    const expanded = saveSculptProject(l.project),
      dims = l.active.volume.dimensions;
    preview.begin(surface.group, new Vector3(1.75, 0, 0.08), 0.2, 2, 1, Infinity, surface.spatial);
    preview.update(new Vector3(0.04, 0, 0));
    preview.cancel();
    assert.deepEqual(l.active.volume.dimensions, dims);
    assert.deepEqual(saveSculptProject(l.project), expanded);
    assert.deepEqual(
      openSculptProject(expanded).layerStack.layers[0].volume.values,
      l.active.volume.values,
    );
  } finally {
    preview.dispose();
    loaded?.dispose();
    exported?.traverse((o) => o.geometry?.dispose());
    l.dispose();
  }
}
