import assert from "node:assert/strict";
import test from "node:test";
import { housingRecipe } from "../scripts/fixtures/intelligent-enclosure.mjs";
import { RecoveryBrowserWorker } from "../scripts/fixtures/node-recovery-worker.mjs";
import { createHeadlessEditor } from "../scripts/headless-enclosure.mjs";
import { SdfLayer } from "../work/test-build/layers.mjs";
import { importNative, renameNative } from "../work/test-build/library-codec.mjs";
import {
  isCanonicalProjectVersion,
  openSculptProject,
  SEMANTIC_PROJECT_VERSION,
  saveSculptProject,
} from "../work/test-build/project.mjs";
import { encodeManualProject } from "../work/test-build/project-snapshot.mjs";
import { hydrateProject, projectTransfer } from "../work/test-build/project-transfer.mjs";
import { encodeRecovery } from "../work/test-build/recovery-client.mjs";
import { semanticIntentSchema } from "../work/test-build/semantic-intent.mjs";

const tag = { role: "support", purpose: "Keep the PCB 5 mm above the floor" };
const version = (data) => new DataView(data).getUint32(8, true);
function fixture(t) {
  const { layers, api } = createHeadlessEditor();
  t.after(() => layers.dispose());
  const { project } = layers;
  const display = () => layers.display.snapshot(project.id, project.layerStack.layers);
  return { layers, api, project, display, save: () => saveSculptProject(project, display()) };
}

test("semantic intent accepts only a role and trimmed purpose, with independent metadata copies", (t) => {
  const { layers } = fixture(t);
  for (const role of [
    "structure",
    "support",
    "fastener",
    "opening",
    "connector",
    "clearance",
    "detail",
    "other",
  ]) {
    const purpose = "x".repeat(240);
    assert.deepEqual(semanticIntentSchema.parse({ role, purpose: `  ${purpose}  ` }), {
      role,
      purpose,
    });
  }
  const input = { ...tag };
  const layer = new SdfLayer(layers.active.volume, { semantics: input });
  input.purpose = "Changed input";
  assert.deepEqual(layer.semantics, tag);
  const metadata = layer.metadata();
  metadata.semantics.role = "other";
  assert.deepEqual(layer.semantics, tag);
});

test("v31 round trips sparse layers and independent duplicates, then returns to the previous format", async (t) => {
  const { layers, save } = fixture(t);
  assert.equal(SEMANTIC_PROJECT_VERSION, 31);
  assert.ok(isCanonicalProjectVersion(31));
  assert.equal(version(save()), 24);
  const sparse = layers.create(64, false, "sparse");
  const untagged = save();
  assert.equal(version(untagged), 25);
  sparse.semantics = { ...tag };
  const data = save();
  assert.equal(version(data), 31);
  const reopened = openSculptProject(data);
  assert.deepEqual(reopened.layerStack.get(sparse.id).semantics, tag);
  assert.deepEqual(saveSculptProject(reopened), data);
  sparse.semantics = undefined;
  assert.deepEqual(save(), untagged);
  sparse.semantics = { ...tag };
  for (const duplicate of [layers.duplicate(sparse.id), await layers.duplicateAsync(sparse.id)]) {
    assert.deepEqual(duplicate.semantics, tag);
    assert.notEqual(duplicate.semantics, sparse.semantics);
    duplicate.semantics.purpose = "Independent description";
    assert.deepEqual(sparse.semantics, tag);
  }
});

test("v31 annotations survive Library duplication and import alongside remapped v30 board constraints", async (t) => {
  const { layers, api, project, save } = fixture(t);
  const componentId = "support";
  layers.replaceComponentReferences([
    {
      id: componentId,
      preset: "pi4",
      visible: true,
      positionMm: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: 1,
      opacity: 1,
    },
  ]);
  const design = async (recipe) => {
    const result = await api.design(recipe, { expectedRevision: api.revision });
    assert.ok(result.ok, JSON.stringify(result.error));
    return result.value;
  };
  const {
    partIds: { base: baseId, lid: lidId },
  } = await design(housingRecipe(componentId));
  const built = await design({
    type: "constrain-component",
    baseId,
    lidId,
    componentId,
    constraints: { centreXZ: true, gapMm: 5, minWallMm: 2.5 },
  });
  const constrained = save();
  assert.equal(version(constrained), 30);
  const [post, opening] = built.features.map((f) => project.layerStack.get(f.sourceIds[0]));
  post.semantics = { ...tag };
  opening.semantics = { role: "opening", purpose: "USB 3 connector access" };
  const data = save();
  assert.equal(version(data), 31);
  const imported = importNative(data, "Imported");
  assert.equal(imported.record.version, 31);
  assert.equal(imported.record.sourceVersion, 31);
  for (const copy of [imported.data, renameNative(data, "Copy", true)]) {
    const duplicate = openSculptProject(copy);
    const [board] = duplicate.displayPreferences.components;
    assert.notEqual(board.id, componentId);
    const { constraints, features } = duplicate.layerStack.get(board.hostId).assemblyPart.enclosure;
    assert.equal(constraints.componentId, board.id);
    for (const [i, source] of [post, opening].entries()) {
      const feature = features[i];
      assert.equal(feature.definition.association.componentId, board.id);
      assert.notEqual(feature.sourceIds[0], source.id);
      assert.deepEqual(duplicate.layerStack.get(feature.sourceIds[0]).semantics, source.semantics);
    }
  }
  post.semantics = undefined;
  assert.equal(version(save()), 31);
  opening.semantics = undefined;
  assert.deepEqual(save(), constrained);
});

test("worker recovery, manual save and snapshot hydration preserve exactly the same semantic archive", async (t) => {
  const { layers, project, save, display } = fixture(t);
  const layer = layers.active.layer;
  layer.semantics = { ...tag };
  const data = save();
  const prior = globalThis.Worker;
  globalThis.Worker = RecoveryBrowserWorker;
  t.after(() => {
    globalThis.Worker = prior;
  });
  const recovery = await encodeRecovery(
    layers,
    project.settings,
    display(),
    undefined,
    new AbortController().signal,
    () => true,
  );
  assert.deepEqual(recovery.data, data);
  assert.deepEqual(encodeManualProject(layers, project.settings, display(), undefined), data);
  const snapshot = projectTransfer(openSculptProject(data), true);
  const copy = hydrateProject(structuredClone(snapshot));
  assert.deepEqual(saveSculptProject(copy), data);
  snapshot.layers[0].metadata.semantics.purpose = "Edited snapshot";
  assert.deepEqual(copy.activeLayer.semantics, tag);
});

function editArchive(data, change) {
  const size = new DataView(data).getUint32(12, true);
  const metadata = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 16, size)));
  change(metadata.layers.at(-1));
  const json = new TextEncoder().encode(JSON.stringify(metadata));
  const bytes = new Uint8Array(data.byteLength - size + json.length);
  bytes.set(new Uint8Array(data, 0, 16));
  new DataView(bytes.buffer).setUint32(12, json.length, true);
  bytes.set(json, 16);
  bytes.set(new Uint8Array(data, 16 + size), 16 + json.length);
  return bytes.buffer;
}

test("invalid or disguised layer semantics fail before any source field is reconstructed", (t) => {
  const { layers, save } = fixture(t);
  const last = layers.create(64, false, "sparse");
  last.semantics = { ...tag };
  const data = save();
  const reject = (archive, expected) => {
    let completed = 0;
    assert.throws(() => openSculptProject(archive, () => completed++), expected);
    assert.equal(completed, 0);
  };
  for (const older of [24, 25, 29, 30]) {
    const fake = data.slice(0);
    new DataView(fake).setUint32(8, older, true);
    reject(fake, /version 31/);
  }
  reject(
    editArchive(data, (l) => {
      delete l.semantics;
    }),
    /version 31/,
  );
  const invalid = [
    null,
    {},
    { ...tag, role: "assembly" },
    { ...tag, sourceId: "another-layer" },
    ...[
      42,
      "",
      "  ",
      "x".repeat(241),
      "\tpurpose",
      "line\nbreak",
      "end\r",
      "x\u0000x",
      "\u007f",
      "\u0085",
    ].map((purpose) => ({ ...tag, purpose })),
  ];
  for (const bad of invalid) {
    assert.equal(semanticIntentSchema.safeParse(bad).success, false);
    reject(
      editArchive(data, (l) => {
        l.semantics = bad;
      }),
    );
    last.semantics = bad;
    assert.throws(save);
  }
});
