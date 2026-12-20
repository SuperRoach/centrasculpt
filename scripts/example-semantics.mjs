// Run from the repository root with node scripts/example-semantics.mjs.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { housingRecipe } from "./fixtures/intelligent-enclosure.mjs";
import { createHeadlessEditor } from "./headless-enclosure.mjs";

const { IndependentLayers } = await import("../work/test-build/independent-layers.mjs");
const { renameNative } = await import("../work/test-build/library-codec.mjs");
const { ModellingAPI } = await import("../work/test-build/modelling-api.mjs");
const { openSculptProject, saveSculptProject } = await import("../work/test-build/project.mjs");

const output = "work/phase-15/semantics";
const path = `${output}/USB-housing.form`;
const tag = { role: "opening", purpose: "Allow access to the Pi 4 USB 3 stack." };
const options = (api) => ({ expectedRevision: api.revision });
function value(result) {
  assert.ok(result.ok, JSON.stringify(result.error));
  return result.value;
}

// Follow the saved relationships by key. Names and IDs can change in a Library copy.
function inspect(bytes) {
  const layers = new IndependentLayers(openSculptProject(bytes));
  try {
    const api = new ModellingAPI(layers, () => false);
    const model = value(api.inspectSemantics(options(api)));
    const [board] = layers.display.components;
    const target = (node, kind) => {
      const link = model.relationships.find((r) => r.from === node.key && r.kind === kind);
      assert.equal(link?.status, "current");
      return model.nodes.find((n) => n.key === link.to);
    };
    const posts = model.nodes.filter((n) => n.role === "mounting_post");
    assert.deepEqual(posts.map((p) => p.holeIndex).sort(), [0, 1, 2, 3]);
    for (const post of posts) {
      const hole = target(post, "aligned_with");
      assert.equal(hole.role, "mounting_hole");
      assert.equal(hole.holeIndex, post.holeIndex);
      assert.equal(target(hole, "part_of").id, board.id);
      assert.equal(target(post, "supports").id, board.id);
      assert.equal(target(post, "attached_to").id, board.hostId);
    }
    const opening = model.nodes.find((n) => n.role === "connector_opening");
    assert.deepEqual(opening.semantics, tag);
    const usb = target(opening, "aligned_with");
    assert.equal(usb.featureId, "usb3");
    assert.equal(target(usb, "part_of").id, board.id);
    return model;
  } finally {
    layers.dispose();
  }
}

const { layers, api } = createHeadlessEditor();
try {
  const seed = layers.project.activeLayerId;
  const id = "pi4-board";
  layers.replaceComponentReferences([
    {
      id,
      preset: "pi4",
      positionMm: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: 1,
      visible: true,
      opacity: 1,
    },
  ]);
  const { partIds, features } = value(await api.design(housingRecipe(id), options(api)));
  const [cutter] = features.find((f) => f.definition.kind === "cutout").sourceIds;
  value(await api.execute({ type: "object.semantics", id: cutter, semantics: tag }, options(api)));
  layers.deleteObject(seed);
  layers.select(partIds.base);
  const { project } = layers;
  project.name = "USB housing";
  const display = layers.display.snapshot(project.id, project.layerStack.layers);
  await mkdir(output, { recursive: true });
  await writeFile(path, new Uint8Array(saveSculptProject(project, display)));
  const bytes = Uint8Array.from(await readFile(path)).buffer;
  const model = inspect(bytes);
  assert.deepEqual(model, value(api.inspectSemantics(options(api))));
  const copy = inspect(renameNative(bytes, "Independent USB housing", true));
  assert.notEqual(copy.projectId, model.projectId);
  const keys = new Set(model.nodes.map((n) => n.key));
  assert.ok(copy.nodes.every((n) => !keys.has(n.key)));
  await writeFile(`${output}/model.json`, JSON.stringify(model, null, 2));
  console.log({
    output,
    nodes: model.nodes.length,
    relationships: model.relationships.length,
    duplicateVerified: true,
  });
} finally {
  layers.dispose();
}
