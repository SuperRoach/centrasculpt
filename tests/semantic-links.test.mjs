import assert from "node:assert/strict";
import test from "node:test";
import { housingRecipe } from "../scripts/fixtures/intelligent-enclosure.mjs";
import { createHeadlessEditor } from "../scripts/headless-enclosure.mjs";
import { componentOpening } from "../work/test-build/component-openings.mjs";
import { componentHoles, functionalFeatures } from "../work/test-build/component-references.mjs";
import { DEFAULT_ENCLOSURE } from "../work/test-build/enclosure-recipe.mjs";
import { featureLinkState } from "../work/test-build/semantic-links.mjs";

async function fixture(t, customise = () => {}) {
  const { layers, api } = createHeadlessEditor();
  t.after(() => layers.dispose());
  layers.replaceComponentReferences([
    {
      id: "board",
      preset: "pi4",
      visible: true,
      positionMm: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: 1,
      opacity: 1,
    },
  ]);
  const recipe = housingRecipe("board");
  customise(recipe);
  const result = await api.design(recipe, { expectedRevision: api.revision });
  assert.ok(result.ok, JSON.stringify(result.error));
  const { base, lid } = result.value.partIds;
  const [posts, port] = result.value.features;
  const state = (feature) => featureLinkState(layers, base, feature);
  const board = layers.display.components[0];
  return { layers, api, base, lid, posts, port, board, state };
}

test("a detached semantic report tracks board movement independently of saved source geometry", async (t) => {
  const { layers, api, posts, port, board, state } = await fixture(t);
  const revision = api.revision;
  for (const feature of [posts, port]) {
    const original = state(feature);
    assert.deepEqual(original, {
      status: "current",
      reasons: [],
      sources: feature.sourceIds.map((id) => ({ id, current: true, reasons: [] })),
    });
    original.sources[0].reasons.push("caller edit");
    assert.deepEqual(state(feature).sources[0].reasons, []);
  }
  assert.equal(api.revision, revision);
  layers.replaceComponentReferences([{ ...board, positionMm: [1, 0, -1] }]);
  for (const feature of [posts, port]) {
    const report = state(feature);
    assert.equal(report.status, "stale");
    assert.ok(report.sources.every((s) => s.current));
    assert.match(report.reasons.join(" "), /placement|pose/);
  }
  layers.undo();
  assert.equal(state(posts).status, "current");
  layers.undo(true);
  assert.equal(state(posts).status, "stale");
});

test("changes to the actual PCB hole pattern and a detached board invalidate support", async (t) => {
  const { layers, posts, port, board, state } = await fixture(t);
  const holes = structuredClone(componentHoles(board));
  const pcb = { ...board, preset: "pcb", dimensions: [85, 1.6, 56], holes };
  layers.replaceComponentReferences([pcb]);
  assert.equal(state(posts).status, "current");
  assert.equal(state(port).status, "missing");
  assert.match(state(port).reasons.join(" "), /connector feature/);
  holes[0].x += 1;
  layers.replaceComponentReferences([pcb]);
  assert.equal(state(posts).status, "stale");
  assert.match(state(posts).reasons.join(" "), /hole positions/);
  layers.replaceComponentReferences([{ ...pcb, holes: holes.slice(1) }]);
  assert.match(state(posts).reasons.join(" "), /hole count/);
  layers.replaceComponentReferences([{ ...board, hostId: undefined, gapMm: undefined }]);
  assert.match(state(posts).reasons.join(" "), /detached/);
});

test("manual opening edits retain their reason when the board later moves or disappears", async (t) => {
  const { layers, api, base, lid, port, board, state } = await fixture(t);
  const [id] = port.sourceIds;
  layers.select(id);
  const source = layers.project.layerStack.get(id).primitive;
  await layers.resizePrimitiveFromGizmo(id, { ...source, width: source.width + 0.01 });
  const edited = api.enclosure.features(base, lid)[1];
  assert.equal(state(edited).status, "manual");
  assert.equal(state(edited).sources[0].current, true);
  layers.replaceComponentReferences([{ ...board, gapMm: 6 }]);
  assert.equal(state(edited).status, "stale");
  assert.match(state(edited).reasons.join(" "), /manually edited/);
  layers.replaceComponentReferences([]);
  const orphan = state(edited);
  assert.equal(orphan.status, "missing");
  assert.match(orphan.reasons.join(" "), /manually edited/);
  assert.match(orphan.reasons.join(" "), /component is missing/);
});

test("missing hosts and broken or incomplete plans remain inspectable", async (t) => {
  const { layers, posts, port, state } = await fixture(t);
  assert.equal(featureLinkState(layers, "absent", posts).status, "missing");
  const foreign = structuredClone(port);
  foreign.definition.association.partId = "absent";
  assert.match(state(foreign).reasons.join(" "), /host is missing/);
  const unlinked = structuredClone(posts);
  delete unlinked.definition.association;
  assert.equal(state(unlinked).status, "unlinked");
  const missing = structuredClone(posts);
  missing.sourceIds[5] = "absent";
  const report = state(missing);
  assert.equal(report.status, "missing");
  assert.deepEqual(
    report.sources.filter((s) => !s.current).map((s) => s.id),
    ["absent"],
  );
  missing.sourceIds.length = 1;
  assert.equal(state(missing).status, "missing");
  const invalid = structuredClone(posts);
  invalid.definition.heightMm = 100;
  assert.equal(state(invalid).status, "stale");
  assert.ok(state(invalid).sources.every((s) => !s.current));
});

test("the exact nested bore, detached post and altered cutter are identified by source ID", async (t) => {
  const { layers, posts, port, state } = await fixture(t);
  const [post, bore] = posts.sourceIds;
  const stack = layers.project.layerStack;
  layers.setBooleanModifiers(
    post,
    stack.get(post).booleanModifiers.map((m) => ({ ...m, enabled: false })),
  );
  const disabled = state(posts);
  assert.equal(disabled.status, "stale");
  assert.deepEqual(
    disabled.sources.filter((s) => !s.current).map((s) => s.id),
    [bore],
  );
  assert.match(disabled.sources[1].reasons.join(" "), /disabled/);
  layers.undo();
  // Keep both operands in the printable part while breaking the direct base link.
  layers.reparent(post, posts.sourceIds[2]);
  assert.match(state(posts).sources[0].reasons.join(" "), /detached/);
  layers.undo();
  assert.equal(state(posts).status, "current");
  const [id] = port.sourceIds;
  layers.select(id);
  const pose = structuredClone(stack.get(id).transform);
  pose.position[1] += 1 / layers.display.precision.millimetresPerUnit;
  layers.setActiveTransform(pose);
  assert.match(state(port).sources[0].reasons.join(" "), /pose changed/);
  layers.undo();
  const source = stack.get(id).primitive;
  await layers.regeneratePrimitive({ ...source, width: source.width * 0.85 }, id);
  assert.match(state(port).sources[0].reasons.join(" "), /dimensions changed/);
});

test("a user-measured connector with a custom ID requires no preset entry", async (t) => {
  const { state, port } = await fixture(t, (recipe) => {
    recipe.openings[0] = {
      featureId: "custom",
      facing: "+X",
      measurements: { ...recipe.openings[0].measurements, x: 45, z: 2, width: 10, height: 8 },
    };
  });
  assert.equal(state(port).status, "current");
});

async function switchFixture(t, captured) {
  const { layers, api } = createHeadlessEditor();
  t.after(() => layers.dispose());
  const options = () => ({ expectedRevision: api.revision });
  const p = { ...DEFAULT_ENCLOSURE, innerHeightMm: 24 };
  const { base, lid } = (await api.enclosure.create(p, options())).value.partIds;
  const record = {
    id: "switch",
    preset: "tactile",
    hostId: base,
    visible: true,
    scale: 1,
    opacity: 1,
    positionMm: [0, 0, p.innerDepthMm / 2 - 7.5],
    rotation: [90, 0, 0],
  };
  layers.replaceComponentReferences([record]);
  const stack = layers.project.layerStack;
  const { opening, plunger } = componentOpening(
    record,
    stack.get(base),
    functionalFeatures("tactile")[0],
    {
      centre: [0, 4.5, 0],
      shape: "round",
      width: 3.3,
      horizontal: 0.35,
      travel: 0.5,
      usableDepth: 1,
      plunger: {
        diameter: 8,
        height: 2,
        shaft: 4,
        length: 3.5 + p.wallThicknessMm,
        ...(captured && { retainer: { diameter: 8, thickness: 3 } }),
      },
    },
  );
  const created = await api.enclosure.setFeature(base, lid, opening, options(), undefined, plunger);
  assert.ok(created.ok, JSON.stringify(created.error));
  const [feature] = api.enclosure.features(base, lid);
  const ids = feature.definition.association.printableIds;
  const inspect = (item = feature) => featureLinkState(layers, base, item);
  const graph = () => api.inspectSemantics(options()).value;
  return { layers, record, stack, ids, feature, inspect, base, lid, graph };
}

test("a hidden switch retains its measured printable pair and reports a displaced or resized shaft", async (t) => {
  const { layers, record, stack, ids, inspect } = await switchFixture(t, false);
  assert.equal(ids.length, 2);
  layers.replaceComponentReferences([{ ...record, visible: false }]);
  assert.equal(inspect().status, "current");
  assert.deepEqual(inspect().printableIds, ids);
  const shaft = stack.get(ids[1]);
  layers.select(shaft.id);
  const pose = structuredClone(shaft.transform);
  pose.position[0] += 0.01;
  layers.setActiveTransform(pose);
  assert.equal(inspect().status, "stale");
  assert.match(inspect().reasons.join(" "), /shaft pose changed/);
  layers.undo();
  await layers.regeneratePrimitive({ ...shaft.primitive, diameter: 0.05 }, shaft.id);
  assert.match(inspect().reasons.join(" "), /shaft dimensions changed/);
  layers.undo();
  assert.equal(inspect().status, "current");
});

test("the captive switch validates both Boolean pairs and withholds malformed or unrelated IDs", async (t) => {
  const { layers, stack, ids, feature, inspect, base, lid, graph } = await switchFixture(t, true);
  assert.equal(ids.length, 4);
  assert.equal(inspect().status, "current");
  assert.deepEqual(inspect().printableIds, ids);
  function checkActuator(status) {
    const { nodes, relationships } = graph();
    const cap = nodes.find((n) => n.id === ids[0]);
    const button = nodes.find((n) => n.role === "button");
    assert.equal(cap.role, "button_plunger");
    assert.equal(cap.status, status);
    assert.ok(
      relationships.some(
        (r) =>
          r.kind === "actuates" && r.from === cap.key && r.to === button.key && r.status === status,
      ),
    );
  }
  checkActuator("current");
  for (const id of [ids[0], ids[2]]) {
    const [modifier] = stack.get(id).booleanModifiers;
    layers.setBooleanModifiers(id, [{ ...modifier, enabled: false }]);
    assert.equal(inspect().status, "stale");
    assert.match(inspect().reasons.join(" "), /disabled/);
    checkActuator("stale");
    layers.undo();
    layers.setBooleanModifiers(id, [{ ...modifier, operation: "intersect" }]);
    assert.equal(inspect().status, "stale");
    assert.equal(inspect().printableIds, undefined);
    layers.undo();
  }
  for (const refs of [
    ids.slice(0, 2),
    [...ids.slice(0, 3), ids[0]],
    [base, lid, ...ids.slice(2)],
    [...ids.slice(0, 3), "gone"],
  ]) {
    const broken = structuredClone(feature);
    broken.definition.association.printableIds = refs;
    const report = inspect(broken);
    assert.notEqual(report.status, "current");
    assert.equal(report.printableIds, undefined);
  }
  // A corrupt saved association must not overwrite the enclosure's own roles.
  stack.get(base).assemblyPart.enclosure.features[0].definition.association.printableIds = [
    base,
    lid,
    ...ids.slice(2),
  ];
  const { nodes, relationships } = graph();
  assert.equal(nodes.find((n) => n.id === base).role, "enclosure_base");
  assert.equal(nodes.find((n) => n.id === lid).role, "enclosure_lid");
  assert.ok(!relationships.some((r) => r.kind === "actuates"));
});
