import assert from "node:assert/strict";
import test from "node:test";
import { Color } from "three";
import { readGlb } from "../scripts/fixtures/export-node.mjs";
import { ExportBrowserWorker } from "../scripts/fixtures/node-export-worker.mjs";
import { exportGlbAsync } from "../work/test-build/export-client.mjs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { paintColours } from "../work/test-build/paint-surface.mjs";
import { openSculptProject, saveSculptProject } from "../work/test-build/project.mjs";
import { SDFVolume } from "../work/test-build/sdf.mjs";

function savedLayers() {
  const editor = new IndependentLayers(
    createBaseProject(new SDFVolume(25), {
      mode: "add",
      radius: 0.25,
      strength: 1,
      hardness: 0.3,
      camera: { position: [2, 2, 3], target: [0, 0, 0] },
    }),
  );
  try {
    const skin = editor.active.layer.id,
      hair = editor.duplicate(skin).id,
      iris = editor.duplicate(skin).id,
      hidden = editor.duplicate(skin).id;
    editor.rename(skin, "Skin");
    editor.rename(hair, "Hair");
    editor.rename(iris, "Iris");
    editor.setLayerColour(skin, "#e5ab87");
    editor.setLayerColour(hair, "#46283b");
    editor.setLayerColour(iris, "#195669");
    editor.setFlag(hidden, "visible", false);
    editor.select(iris);
    editor.paintColour = "#48d0ae";
    editor.beginStroke("paint");
    editor.applyStrokeLocal({ x: 0, y: 0, z: 0.8 }, 0.3, "paint", 0.6, 0.05, 0.3);
    editor.finishStroke();
    editor.display.mode = "clay";
    editor.syncPresentation();
    const project = editor.project;
    const data = saveSculptProject(
      project,
      editor.display.snapshot(project.id, project.layerStack.layers),
    );
    return { data, skin, hair, iris };
  } finally {
    editor.dispose();
  }
}

async function exportedMeshes(editor, quality, scope) {
  const result = await exportGlbAsync(editor.exportSources(scope), quality);
  assert.equal(result.backend, "worker");
  const { scene } = await readGlb(result.data);
  const meshes = new Map();
  scene.traverse((node) => {
    if (node.isMesh) meshes.set(node.userData.layerId, node);
  });
  return meshes;
}

function checkSolid(mesh, name, colour) {
  assert.equal(mesh.name, name);
  assert.equal(mesh.geometry.getAttribute("color"), undefined);
  assert.equal(mesh.material.color.getHexString(), colour);
}

for (const quality of ["fast", "standard", "high"]) {
  test(`${quality} GLB preserves saved layer colours and paint in Clay view`, async (t) => {
    const { data, skin, hair, iris } = savedLayers();
    const editor = new IndependentLayers(openSculptProject(data));
    const worker = globalThis.Worker;
    globalThis.Worker = ExportBrowserWorker;
    t.after(() => {
      globalThis.Worker = worker;
      editor.dispose();
    });
    assert.equal(editor.display.mode, "clay");
    const visible = await exportedMeshes(editor, quality, "visible");
    assert.deepEqual(new Set(visible.keys()), new Set([skin, hair, iris]));
    checkSolid(visible.get(skin), "Skin", "e5ab87");
    checkSolid(visible.get(hair), "Hair", "46283b");

    const painted = visible.get(iris);
    assert.equal(painted.name, "Iris");
    assert.equal(painted.material.color.getHex(), 0xffffff);
    const colours = painted.geometry.getAttribute("color");
    const base = new Color("#195669");
    const volume = editor.project.layerStack.get(iris).volume;
    assert.deepEqual(colours.array, paintColours(painted.geometry, volume, base));
    const reds = new Set();
    for (let i = 0; i < colours.count; i++) reds.add(colours.getX(i));
    assert(reds.has(Math.fround(base.r)), "unpainted vertices retain the iris base");
    assert(reds.size > 1, "the paint stroke affects exported vertices");

    editor.select(hair);
    const [withColour] = editor.exportSources("selected");
    const [geometryOnly] = editor.exportSources("selected", false);
    assert.equal(withColour.current(), true);
    assert.equal(geometryOnly.current(), true);
    editor.setLayerColour(hair, "#983622");
    assert.equal(withColour.current(), false);
    assert.equal(geometryOnly.current(), true);
    editor.display.mode = "layer-colours";
    editor.syncPresentation();
    const selected = await exportedMeshes(editor, quality, "selected");
    assert.deepEqual([...selected.keys()], [hair]);
    checkSolid(selected.get(hair), "Hair", "983622");
  });
}
