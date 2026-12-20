import assert from "node:assert/strict";
import test from "node:test";
import { housingRecipe } from "../scripts/fixtures/intelligent-enclosure.mjs";
import { RecoveryBrowserWorker } from "../scripts/fixtures/node-recovery-worker.mjs";
import { createHeadlessEditor } from "../scripts/headless-enclosure.mjs";
import { importNative, renameNative } from "../work/test-build/library-codec.mjs";
import {
  CONSTRAINT_PROJECT_VERSION,
  isCanonicalProjectVersion,
  openSculptProject,
  saveSculptProject,
} from "../work/test-build/project.mjs";
import { encodeManualProject } from "../work/test-build/project-snapshot.mjs";
import { hydrateProject, projectTransfer } from "../work/test-build/project-transfer.mjs";
import { encodeRecovery } from "../work/test-build/recovery-client.mjs";

const version = (data) => new DataView(data).getUint32(8, true);
const rules = { componentId: "board", centreXZ: false, gapMm: 5.5, minWallMm: 2 };
async function fixture(t) {
  const { api, layers } = createHeadlessEditor();
  t.after(() => layers.dispose());
  layers.replaceComponentReferences([
    {
      id: rules.componentId,
      preset: "pi4",
      positionMm: [0, 0, 0],
      rotation: [0, 0, 0],
      visible: true,
      scale: 1,
      opacity: 1,
    },
  ]);
  const result = await api.design(housingRecipe(rules.componentId), {
    expectedRevision: api.revision,
  });
  assert(result.ok, JSON.stringify(result.error));
  const { base, lid } = result.value.partIds;
  const { project } = layers;
  const original = project.layerStack.get(base).assemblyPart;
  const set = (constraints) =>
    layers.setAssemblyPart(base, {
      ...original,
      enclosure: { ...original.enclosure, constraints },
    });
  const display = () => layers.display.snapshot(project.id, project.layerStack.layers);
  const save = () => saveSculptProject(project, display());
  return { api, layers, project, base, lid, display, set, save };
}

test("only constrained enclosures select v30, including alongside v29 surface overlays", async (t) => {
  const { api, layers, base, set, save } = await fixture(t);
  const linked = save();
  assert.equal(version(linked), 28);
  assert.deepEqual(saveSculptProject(openSculptProject(linked)), linked);
  const { ids } = layers.sculptRegions(
    base,
    [
      {
        name: "Side detail",
        operation: "union",
        sizeMm: 10,
        resolution: 64,
        point: [-0.53, 0, 0],
        normal: [-1, 0, 0],
      },
    ],
    { expectedRevision: api.revision },
  );
  const overlay = save();
  assert.equal(version(overlay), 29);
  assert.deepEqual(saveSculptProject(openSculptProject(overlay)), overlay);
  set(rules);
  const constrained = save();
  assert.equal(version(constrained), 30);
  assert.equal(CONSTRAINT_PROJECT_VERSION, 30);
  assert(isCanonicalProjectVersion(30));
  const opened = openSculptProject(constrained);
  assert.deepEqual(opened.layerStack.get(base).assemblyPart.enclosure.constraints, rules);
  assert.deepEqual(opened.layerStack.get(ids[0]).detail.normal, [-1, 0, 0]);
  assert.deepEqual(saveSculptProject(opened), constrained);
  set(undefined);
  assert.deepEqual(save(), overlay);
});

test("Library import and duplication remap the board, constraint, post and USB associations together", async (t) => {
  const { base, set, save } = await fixture(t);
  set(rules);
  const data = save();
  const imported = importNative(data, "Imported");
  assert.equal(imported.record.version, 30);
  assert.equal(imported.record.sourceVersion, 30);
  for (const copy of [imported.data, renameNative(data, "Duplicate", true)]) {
    const reopened = openSculptProject(copy);
    const [board] = reopened.displayPreferences.components;
    assert.notEqual(board.id, rules.componentId);
    assert.notEqual(board.hostId, base);
    const { constraints, features } = reopened.layerStack.get(board.hostId).assemblyPart.enclosure;
    assert.deepEqual(constraints, { ...rules, componentId: board.id });
    assert.equal(features.length, 2);
    for (const { definition } of features) {
      assert.equal(definition.association.componentId, board.id);
      assert.equal(definition.association.partId, board.hostId);
    }
  }
});

test("worker recovery, manual fallback and Library transfer retain the same constrained archive", async (t) => {
  const { layers, project, set, save, display } = await fixture(t);
  set(rules);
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
  const snapshot = structuredClone(projectTransfer(openSculptProject(data), true));
  assert.deepEqual(saveSculptProject(hydrateProject(snapshot)), data);
});

function amend(data, change) {
  const size = new DataView(data).getUint32(12, true);
  const metadata = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 16, size)));
  const part = (role) =>
    metadata.layers.find((l) => l.assemblyPart?.enclosure?.role === role).assemblyPart.enclosure;
  change(part("base"), part("lid"), metadata.displayPreferences.components[0]);
  const json = new TextEncoder().encode(JSON.stringify(metadata));
  const bytes = new Uint8Array(data.byteLength - size + json.length);
  bytes.set(new Uint8Array(data, 0, 16));
  new DataView(bytes.buffer).setUint32(12, json.length, true);
  bytes.set(json, 16);
  bytes.set(new Uint8Array(data, 16 + size), 16 + json.length);
  return bytes.buffer;
}

test("the native boundary rejects invalid rules, dangling hosts and disguised archive versions", async (t) => {
  const { project, set, save, display, lid } = await fixture(t);
  set(rules);
  const data = save();
  for (const old of [28, 29]) {
    const copy = data.slice(0);
    new DataView(copy).setUint32(8, old, true);
    assert.throws(() => openSculptProject(copy), /version 30/);
  }
  for (const change of [
    (base) => {
      delete base.constraints;
    },
    (base) => {
      base.constraints.centreXZ = "true";
    },
    (base) => {
      base.constraints.gapMm = -1;
    },
    (base) => {
      base.constraints.gapMm = 9;
    },
    (base) => {
      base.constraints.minWallMm = 4;
    },
    (base) => {
      base.constraints.componentId = "missing";
    },
    (base, lid) => {
      lid.constraints = base.constraints;
    },
    (_base, _lid, board) => {
      board.hostId = lid;
    },
  ]) {
    let completed = 0;
    assert.throws(() => openSculptProject(amend(data, change), () => completed++));
    assert.equal(completed, 0);
  }
  assert.throws(
    () => saveSculptProject(project, { ...display(), components: [] }),
    /attached component/,
  );
  assert.throws(
    () =>
      saveSculptProject(project, {
        ...display(),
        components: [{ ...display().components[0], hostId: lid }],
      }),
    /attached component/,
  );
  assert.deepEqual(save(), data);
});
