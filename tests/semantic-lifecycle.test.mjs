import assert from "node:assert/strict";
import test from "node:test";
import { housingRecipe } from "../scripts/fixtures/intelligent-enclosure.mjs";
import { RecoveryBrowserWorker } from "../scripts/fixtures/node-recovery-worker.mjs";
import { createHeadlessEditor } from "../scripts/headless-enclosure.mjs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { renameNative } from "../work/test-build/library-codec.mjs";
import { ModellingAPI } from "../work/test-build/modelling-api.mjs";
import { openSculptProject, saveSculptProject } from "../work/test-build/project.mjs";
import { encodeRecovery } from "../work/test-build/recovery-client.mjs";

const postTag = { role: "support", purpose: "Support the board beside the USB connector" };
const openingTag = { role: "opening", purpose: "Provide clearance for the USB 3 plug" };
const options = (api) => ({ expectedRevision: api.revision });
function value(result) {
  assert.ok(result.ok, JSON.stringify(result.error));
  return result.value;
}
async function command(api, request) {
  return value(await api.execute(request, options(api)));
}
const annotate = (api, id, semantics) => command(api, { type: "object.semantics", id, semantics });
function scene(t, layers, api) {
  t.after(() => layers.dispose());
  const { project } = layers;
  const display = () => layers.display.snapshot(project.id, project.layerStack.layers);
  return { layers, api, display, save: () => saveSculptProject(project, display()) };
}
function open(t, data) {
  const layers = new IndependentLayers(openSculptProject(data));
  return scene(t, layers, new ModellingAPI(layers, () => false));
}
async function fixture(t, constrained = true) {
  const { api, layers } = createHeadlessEditor();
  const editor = scene(t, layers, api);
  const componentId = "board";
  layers.replaceComponentReferences([
    {
      id: componentId,
      preset: "pi4",
      positionMm: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: 1,
      visible: true,
      opacity: 1,
    },
  ]);
  const recipe = housingRecipe(componentId);
  const built = value(await api.design(recipe, options(api)));
  const { base: baseId, lid: lidId } = built.partIds;
  const lock = {
    type: "constrain-component",
    baseId,
    lidId,
    componentId,
    constraints: { centreXZ: true, gapMm: 5, minWallMm: 2.5 },
  };
  if (constrained) value(await api.design(lock, options(api)));
  const [mount, cutout] = built.features;
  const postId = mount.sourceIds[0],
    openingId = cutout.sourceIds[0];
  await annotate(api, postId, postTag);
  return { ...editor, recipe, lock, postId, openingId };
}

// Resolve graph endpoints using their returned keys. Derive the expected
// identities independently from the actual board and its editable attachments.
function inspect({ api, layers }) {
  const revision = api.revision;
  const graph = value(api.inspectSemantics(options(api)));
  assert.equal(api.revision, revision);
  const { nodes, relationships } = graph;
  const byKey = new Map(nodes.map((node) => [node.key, node]));
  assert.equal(byKey.size, nodes.length);
  for (const { from, to } of relationships) {
    assert.ok(byKey.has(from));
    assert.ok(byKey.has(to));
  }
  function one(matches) {
    assert.equal(matches.length, 1, JSON.stringify(matches));
    return matches[0];
  }
  const node = (role, id) => one(nodes.filter((n) => n.role === role && n.id === id));
  const current = (from, kind, to) => {
    const edge = one(
      relationships.filter(
        (r) => r.from === from.key && r.kind === kind && (!to || r.to === to.key),
      ),
    );
    assert.equal(edge.status, "current");
    return byKey.get(edge.to);
  };
  const [board] = layers.display.components;
  const owner = layers.project.layerStack.get(board.hostId);
  const base = node("enclosure_base", owner.id);
  const pcb = node("pcb", board.id);
  current(pcb, "attached_to", base);
  const {
    features: [mount, opening],
    constraints,
  } = owner.assemblyPart.enclosure;
  if (constraints) {
    current(pcb, "controlled_by", base);
    assert.deepEqual(pcb.constraints, constraints);
    assert.equal(
      relationships.some(
        (e) => e.kind === "aligned_with" && e.from === pcb.key && e.to === base.key,
      ),
      constraints.centreXZ,
    );
  }
  const holes = nodes.filter((n) => n.role === "mounting_hole" && n.componentId === board.id);
  assert.equal(holes.length, 4);
  const identities = [base, pcb];
  for (let i = 0; i < 4; i++) {
    const post = node("mounting_post", mount.sourceIds[2 * i]);
    const bore = node("mounting_bore", mount.sourceIds[2 * i + 1]);
    const hole = one(holes.filter((n) => n.holeIndex === i));
    current(hole, "part_of", pcb);
    current(post, "aligned_with", hole);
    current(bore, "aligned_with", hole);
    current(post, "supports", pcb);
    current(post, "attached_to", base);
    current(bore, "cuts", post);
    if (i === 0) {
      assert.deepEqual(post.semantics, postTag);
      assert.equal(post.purpose, postTag.purpose);
      assert.equal(post.holeIndex, 0);
    }
    identities.push(post, bore, hole);
  }
  const cutout = node("connector_opening", opening.sourceIds[0]);
  const connector = current(cutout, "aligned_with");
  assert.equal(connector.role, "connector");
  assert.equal(connector.componentId, board.id);
  assert.equal(connector.featureId, "usb3");
  current(connector, "part_of", pcb);
  current(cutout, "attached_to", base);
  current(cutout, "cuts", base);
  identities.push(cutout, connector);
  return { graph, keys: identities.map((n) => n.key), base, cutout, connector, current };
}

test("native reopen, worker recovery and Library duplication resolve a tagged PCB post against each project's graph", async (t) => {
  const editor = await fixture(t);
  const { layers, display, save } = editor;
  const original = inspect(editor);
  const archive = save();
  assert.equal(new DataView(archive).getUint32(8, true), 31);
  const prior = globalThis.Worker;
  globalThis.Worker = RecoveryBrowserWorker;
  t.after(() => {
    globalThis.Worker = prior;
  });
  const recovery = await encodeRecovery(
    layers,
    layers.project.settings,
    display(),
    undefined,
    new AbortController().signal,
    () => true,
  );
  for (const bytes of [archive, recovery.data]) {
    const restored = inspect(open(t, bytes));
    assert.deepEqual(restored.keys, original.keys);
    assert.deepEqual(restored.graph.relationships, original.graph.relationships);
  }
  const copy = inspect(open(t, renameNative(archive, "Independent housing", true)));
  for (const key of original.keys) assert.ok(!copy.keys.includes(key));
  assert.equal(copy.graph.relationships.length, original.graph.relationships.length);
});

test("constrained resize and board refit retain semantic identities through Undo and Redo", async (t) => {
  const editor = await fixture(t);
  const { layers, api, lock, recipe, postId } = editor;
  const { baseId, lidId } = lock;
  const original = inspect(editor);
  const count = layers.undoCount;
  const read = () => api.enclosure.inspect(baseId, lidId).features;
  const first = read();
  const larger = {
    ...recipe.parameters,
    innerWidthMm: 106,
    innerHeightMm: 35,
    floorThicknessMm: 4,
    wallThicknessMm: 3.5,
  };
  const resized = value(await api.enclosure.update(baseId, lidId, larger, options(api)));
  assert.equal(resized.features[1].definition.association.pose.wallThickness, 3.5);
  assert.deepEqual(inspect(editor).keys, original.keys);
  const refit = value(
    await api.design(
      {
        ...lock,
        constraints: { ...lock.constraints, centreXZ: false, gapMm: 6 },
        positionXZMm: [1, 0],
        rotationYDegrees: 180,
      },
      options(api),
    ),
  );
  assert.equal(refit.features[0].definition.heightMm, 6);
  assert.notDeepEqual(refit.features[0].definition.centresMm, first[0].definition.centresMm);
  assert.equal(refit.features[1].definition.anchor, "enclosure.base.wall.left");
  assert.deepEqual(inspect(editor).keys, original.keys);
  assert.equal(layers.undoCount, count + 2);
  for (const [redo, features] of [
    [false, resized.features],
    [false, first],
    [true, resized.features],
    [true, refit.features],
  ]) {
    layers.undo(redo);
    assert.deepEqual(read(), features);
    assert.deepEqual(inspect(editor).keys, original.keys);
    assert.deepEqual(layers.project.layerStack.get(postId).semantics, postTag);
  }
});

test("duplicating an annotated cutter keeps the attachment and drops the original connector association", async (t) => {
  const editor = await fixture(t, false);
  const {
    api,
    layers,
    openingId,
    lock: { baseId, lidId },
  } = editor;
  await annotate(api, openingId, openingTag);
  const before = inspect(editor);
  const { id } = await command(api, { type: "object.duplicate", id: openingId });
  assert.notEqual(id, openingId);
  const validate = (scene) => {
    const { graph, current, base, cutout } = inspect(scene);
    const copy = graph.nodes.find((n) => n.id === id);
    assert.ok(copy);
    assert.equal(copy.role, "opening");
    assert.equal(copy.status, "unlinked");
    assert.equal(copy.componentId, undefined);
    assert.deepEqual(copy.semantics, openingTag);
    assert.deepEqual(cutout.semantics, openingTag);
    current(copy, "attached_to", base);
    current(copy, "cuts", base);
    assert.ok(!graph.relationships.some((r) => r.kind === "aligned_with" && r.from === copy.key));
    const attachment = scene.api.enclosure
      .features(baseId, lidId)
      .find((f) => f.sourceIds.includes(id));
    assert.ok(attachment);
    assert.equal(attachment.definition.association, undefined);
  };
  validate(editor);
  layers.undo();
  assert.deepEqual(inspect(editor).graph, before.graph);
  layers.undo(true);
  validate(editor);
  validate(open(t, editor.save()));
  await annotate(api, id, null);
  const { graph, cutout } = inspect(editor);
  assert.equal(graph.nodes.find((n) => n.id === id).semantics, undefined);
  assert.deepEqual(cutout.semantics, openingTag);
});
