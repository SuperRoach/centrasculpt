import assert from "node:assert/strict";
import test from "node:test";
import { capabilityRegistry, isWrite, validateCall } from "../scripts/agent-schemas.mjs";
import { housingRecipe } from "../scripts/fixtures/intelligent-enclosure.mjs";
import { createHeadlessEditor } from "../scripts/headless-enclosure.mjs";
import { AgentProposals, agentExecutor } from "../work/test-build/agent-access.mjs";
import { inspectComponents } from "../work/test-build/agent-components.mjs";
import { rankCorrections } from "../work/test-build/design-corrections.mjs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { ModellingAPI } from "../work/test-build/modelling-api.mjs";
import { openSculptProject, saveSculptProject } from "../work/test-build/project.mjs";

function setup(t, extra = {}) {
  const { layers, api } = createHeadlessEditor();
  t.after(() => layers.dispose());
  const board = {
    id: "board",
    preset: "pi4",
    positionMm: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: 1,
    visible: true,
    opacity: 1,
    ...extra,
  };
  layers.replaceComponentReferences([board]);
  const opts = (options) => ({ expectedRevision: api.revision, ...options });
  const snapshot = () =>
    saveSculptProject(
      layers.project,
      layers.display.snapshot(layers.project.id, layers.project.layerStack.layers),
    );
  const grants = { editing: true, review: true };
  const proposals = new AgentProposals();
  const execute = agentExecutor(
    layers,
    () => grants.editing,
    () => false,
    () => {},
    proposals,
    undefined,
    () => grants.review,
  );
  const call = (name, args) =>
    execute(
      { ...validateCall({ name, args }), id: "test", deadline: Date.now() + 30000 },
      new AbortController().signal,
    );
  return {
    layers,
    api,
    opts,
    board,
    recipe: housingRecipe(board.id),
    snapshot,
    grants,
    proposals,
    call,
  };
}
function value(result) {
  assert.equal(result.ok, true, JSON.stringify(result.error));
  return result.value;
}
function close(a, b, epsilon = 1e-6) {
  assert.ok(Math.abs(a - b) < epsilon, `${a} does not match ${b}`);
}

test("housing preview and apply agree on the PCB, posts, bores and USB cutout as one reversible build", async (t) => {
  const { api, layers, opts, board, recipe, snapshot } = setup(t);
  const rev = api.revision,
    before = snapshot(),
    count = layers.undoCount;
  const preview = value(await api.design(recipe, opts({ dryRun: true })));
  assert.equal(preview.dryRun, true);
  assert.equal(preview.changes.created.length, 14);
  assert.deepEqual(preview.changes.modified, [board.id]);
  close(preview.component.envelope.baseClearanceMm.wall, 1.5);
  close(preview.component.envelope.baseClearanceMm.floor, 5.5);
  assert.deepEqual(preview.component.warnings, []);
  assert.equal(preview.features[0].definition.association.partId, preview.partIds.base);
  assert.equal(preview.features[1].definition.association.partId, preview.partIds.base);
  assert.equal(api.revision, rev);
  assert.equal(layers.undoCount, count);
  assert.deepEqual(snapshot(), before);
  const made = value(await api.design(recipe, opts()));
  assert.deepEqual(made.component, preview.component);
  const { base, lid } = made.partIds;
  const [posts, usb] = made.features;
  assert.equal(posts.sourceIds.length, 8);
  assert.deepEqual(posts.definition.centresMm, [
    [-39, -24.5],
    [-39, 24.5],
    [19, -24.5],
    [19, 24.5],
  ]);
  assert.equal(posts.definition.heightMm, 5.5);
  assert.equal(usb.definition.anchor, "enclosure.base.wall.right");
  close(usb.definition.uMm, -0.66);
  close(usb.definition.vMm, 14.5);
  close(usb.definition.widthMm, 15.22);
  close(usb.definition.heightMm, 17.4);
  close(made.component.connectors[0].depthToWallMm, 4.5);
  assert.equal(layers.display.components[0].hostId, base);
  assert.equal(layers.undoCount, count + 1);
  for (const f of made.features) {
    assert.equal(f.definition.association.partId, base);
    for (const id of f.sourceIds) assert.ok(layers.project.layerStack.get(id).primitive);
  }
  assert.deepEqual(api.enclosure.inspect(base, lid).features, made.features);
  const native = snapshot();
  layers.undo();
  assert.equal(layers.project.layerStack.layers.length, 1);
  assert.deepEqual(layers.display.components, [board]);
  layers.undo(true);
  assert.deepEqual(api.enclosure.inspect(base, lid).features, made.features);
  assert.equal(layers.display.components[0].hostId, base);
  const reopened = new IndependentLayers(openSculptProject(native));
  t.after(() => reopened.dispose());
  const links = inspectComponents(reopened);
  assert.equal(links.mountings[0].stale, false);
  assert.equal(links.openings[0].stale, false);
  assert.equal(links.openings[0].attachmentId, usb.sourceIds[0]);
  assert.deepEqual(new ModellingAPI(reopened).enclosure.inspect(base, lid).features, made.features);
});

test("mount-component adds measured generic connectors and updates linked features without replacing sources", async (t) => {
  const { api, layers, opts, recipe } = setup(t, {
    preset: "pcb",
    dimensions: [44, 1.6, 30],
    rotation: [0, 90, 0],
    holes: [
      { x: -17, z: -10, diameter: 3 },
      { x: 17, z: 10, diameter: 3 },
    ],
  });
  const { base, lid } = value(
    await api.design({ ...recipe, openings: [], mounting: undefined }, opts()),
  ).partIds;
  const mount = {
    type: "mount-component",
    baseId: base,
    lidId: lid,
    componentId: recipe.componentId,
    mounting: recipe.mounting,
    openings: [
      {
        featureId: "USB-C",
        facing: "+Z",
        measurements: {
          x: 4,
          y: 3,
          z: 16,
          shape: "rectangle",
          width: 9,
          height: 3.2,
          horizontal: 0.5,
          vertical: 0.5,
          cable: 0.2,
        },
      },
    ],
  };
  const result = value(await api.design(mount, opts()));
  const [posts, usb] = result.features;
  close(posts.definition.centresMm[0][0], -10);
  close(posts.definition.centresMm[0][1], 17);
  assert.equal(usb.definition.anchor, "enclosure.base.wall.right");
  close(usb.definition.uMm, 4);
  assert.equal(usb.definition.association.featureId, "USB-C");
  layers.replaceComponentReferences([
    { ...layers.display.components[0], positionMm: [1, 0, 2], gapMm: 6 },
  ]);
  assert.equal(inspectComponents(layers).openings[0].stale, true);
  const count = layers.undoCount;
  mount.mounting.boreDiameterMm = 2.2;
  const draft = value(await api.design(mount, opts({ dryRun: true })));
  assert.equal(layers.undoCount, count);
  const changed = value(await api.design(mount, opts()));
  assert.deepEqual(draft.features, changed.features);
  assert.deepEqual(
    changed.features.map((f) => f.sourceIds),
    result.features.map((f) => f.sourceIds),
  );
  assert.equal(changed.features[0].definition.heightMm, 6);
  assert.equal(changed.features[0].definition.boreDiameterMm, 2.2);
  close(changed.features[1].definition.uMm, 2);
  assert.equal(inspectComponents(layers).mountings[0].stale, false);
  assert.equal(inspectComponents(layers).openings[0].stale, false);
  assert.equal(layers.undoCount, count + 1);
  layers.undo();
  assert.deepEqual(api.enclosure.inspect(base, lid).features, result.features);
  layers.undo(true);
  assert.deepEqual(api.enclosure.inspect(base, lid).features, changed.features);
  // The desktop can create several measured openings with the same feature ID.
  const extra = structuredClone(changed.features[1].definition);
  extra.name = "Second USB-C";
  extra.uMm += 18;
  extra.association.measurements.centre[0] += 18;
  value(await api.enclosure.setFeature(base, lid, extra, opts()));
  const graph = value(api.inspectSemantics(opts()));
  const ports = graph.nodes.filter((n) => n.kind === "connector" && n.featureId === "USB-C");
  assert.equal(ports.length, 2);
  assert.notEqual(ports[0].key, ports[1].key);
  for (const port of ports) {
    const opening = graph.nodes.find((n) => n.id === port.attachmentId);
    assert.ok(
      graph.relationships.some(
        (e) => e.kind === "aligned_with" && e.from === opening.key && e.to === port.key,
      ),
    );
  }
});

test("invalid design, stale admission, revoked permission and cancellation preserve the board, scene and redo", async (t) => {
  const { api, layers, opts, recipe, board, snapshot } = setup(t);
  for (let i = 0; i < 100; i++)
    layers.replaceComponentReferences([{ ...board, positionMm: [i + 1, 0, 0] }]);
  layers.replaceComponentReferences([board]);
  layers.replaceComponentReferences([{ ...board, gapMm: undefined, positionMm: [2, 0, 0] }]);
  layers.undo();
  const revision = api.revision,
    count = layers.undoCount,
    before = snapshot();
  const denied = new ModellingAPI(layers, () => false);
  assert.equal((await denied.design(recipe, opts())).error.code, "permission_denied");
  assert.equal(
    (await api.design(recipe, opts({ expectedRevision: "stale" }))).error.code,
    "revision_conflict",
  );
  for (const patch of [
    { gapMm: -1 },
    { openings: [...recipe.openings, ...recipe.openings] },
    { mounting: { outerDiameterMm: 4, boreDiameterMm: 4 } },
    { openings: [{ featureId: "missing", measurements: recipe.openings[0].measurements }] },
  ]) {
    assert.equal((await api.design({ ...recipe, ...patch }, opts())).error.code, "invalid_input");
  }
  const controller = new AbortController();
  const cancelled = await api.design(
    recipe,
    opts({
      signal: controller.signal,
      onProgress: (done, total) => {
        if (done === total) controller.abort();
      },
    }),
  );
  assert.equal(cancelled.error.code, "cancelled");
  assert.equal(layers.undoCount, count);
  assert.equal(api.revision, revision);
  assert.deepEqual(snapshot(), before);
  layers.undo(true);
  assert.equal(layers.display.components[0].positionMm[0], 2);
});

test("approved MCP design applies the retained preview once and exposes deterministic read-only spatial and print measurements", async (t) => {
  const { api, layers, opts, recipe, call, grants, proposals } = setup(t);
  const revision = api.revision,
    count = layers.undoCount;
  const proposal = opts({
    title: "House the PCB",
    description: "Mount the Pi and cut a USB opening",
    recipe,
  });
  grants.editing = false;
  assert.equal((await call("propose_modelling", proposal)).error.code, "permission_denied");
  grants.editing = true;
  assert.equal((await call("apply_design_recipe", opts({ recipe }))).error.code, "review_required");
  const staged = value(await call("propose_modelling", proposal));
  assert.equal(staged.state, "awaiting approval");
  assert.equal(staged.preview.value.component.connectors[0].wall, "enclosure.base.wall.right");
  const args = { proposalId: staged.id };
  staged.recipe.gapMm = 50;
  assert.equal((await call("apply_approved_proposal", args)).error.code, "permission_denied");
  assert.equal(api.revision, revision);
  assert.equal(layers.undoCount, count);
  assert.equal(proposals.approve(layers, revision), true);
  const receipt = await call("apply_approved_proposal", args);
  const { base, lid } = value(receipt).partIds;
  assert.equal(layers.display.components[0].gapMm, 5.5);
  assert.deepEqual(await call("apply_approved_proposal", args), receipt);
  assert.equal(layers.undoCount, count + 1);
  grants.editing = false;
  const readRevision = api.revision;
  const readOnly = new ModellingAPI(layers, () => false);
  const request = {
    type: "spatial.surface",
    id: base,
    originMM: [0, -50, 0],
    direction: [0, 1, 0],
    alignTo: [0, -1, 0],
  };
  const floor = value(await call("inspect_spatial", opts({ request })));
  close(floor.wallThicknessMM, 3);
  close(floor.alignmentDegrees, 0);
  assert.deepEqual(floor, value(await readOnly.analyse(request, opts())));
  const pair = value(
    await call(
      "inspect_spatial",
      opts({ request: { type: "spatial.pair", id: base, otherId: lid, clearanceMM: 0.3 } }),
    ),
  );
  assert.equal(pair.relation, "touching");
  assert.equal(pair.sampledOverlap, false);
  assert.equal(pair.belowResolution, true);
  const visual = capabilityRegistry.intelligentModelling.visual;
  assert.equal(visual, "inspect_visual");
  assert.equal(isWrite(visual), false);
  const map = { id: base, mode: "thickness", thresholdMM: 2.5 };
  const samples = value(await call(visual, opts(map)));
  assert.deepEqual(samples, value(await readOnly.analyse({ ...map, type: "visual" }, opts())));
  assert(samples.samples.some((sample) => sample.status === "below"));
  assert(Buffer.byteLength(JSON.stringify(samples)) < 524288);
  for (const extra of [{ position: -1 }, { thresholdMM: -1 }, { mode: "apply" }, { edit: true }])
    assert.throws(() => validateCall({ name: visual, args: opts({ ...map, ...extra }) }));
  assert.equal(
    (await call(visual, { ...map, expectedRevision: revision })).error.code,
    "revision_conflict",
  );
  const report = value(
    await call(
      "inspect_printability",
      opts({ id: base, otherId: lid, minWallMM: 3.5, minFeatureMM: 4, minClearanceMM: 0.3 }),
    ),
  );
  assert.equal(report.components, 1);
  // The floor is 3 mm, but each 6 mm post has a 2 mm bore.
  close(
    report.minimumWallMM,
    (recipe.mounting.outerDiameterMm - recipe.mounting.boreDiameterMm) / 2,
    0.001,
  );
  assert.deepEqual(report.fit, pair);
  for (const kind of ["thin_wall", "small_feature", "insufficient_clearance"])
    assert.ok(
      report.issues.some((i) => i.kind === kind),
      kind,
    );
  assert.equal(
    (await call("inspect_spatial", { request, expectedRevision: revision })).error.code,
    "revision_conflict",
  );
  assert.equal(api.revision, readRevision);
  assert.equal(layers.undoCount, count + 1);
  grants.editing = true;
  value(await call("undo", opts()));
  assert.equal(layers.display.components[0].hostId, undefined);
  assert.equal(layers.project.layerStack.layers.length, 1);
});

test("MCP placement respects review, preview, exact revision and transaction replay", async (t) => {
  const { api, layers, opts, call, proposals, grants, recipe } = setup(t);
  const request = { type: "centre", componentId: "board" };
  const plan = () =>
    call(
      "propose_modelling",
      opts({
        title: "Centre",
        description: "Centre the PCB",
        recipe: { type: "placement", request },
      }),
    );
  const count = layers.undoCount;
  const preview = value(await call("apply_placement", opts({ request, dryRun: true })));
  assert.equal(layers.undoCount, count);
  assert.equal((await call("apply_placement", opts({ request }))).error.code, "review_required");
  const first = value(await plan());
  const apply = (p) => call("apply_approved_proposal", { proposalId: p.id });
  assert.equal(proposals.approve(layers, api.revision), true);
  layers.replaceComponentReferences([{ ...layers.display.components[0], opacity: 0.75 }]);
  assert.equal((await apply(first)).error.code, "revision_conflict");
  const second = value(await plan());
  assert.equal(proposals.approve(layers, api.revision), true);
  const moved = value(await apply(second));
  assert.deepEqual(moved.placement, preview.placement);
  assert.deepEqual(moved.inspection, []);
  grants.review = false;
  const args = opts({ recipe, transactionId: "direct-design" });
  const receipt = await call("apply_design_recipe", args);
  assert.equal(value(receipt).component.id, "board");
  assert.deepEqual(await call("apply_design_recipe", args), receipt);
  const retry = opts({
    request: { type: "align", componentId: "board", axis: "x", anchor: "centre", offsetMm: 1 },
    transactionId: "align",
  });
  const aligned = await call("apply_placement", retry);
  close(value(aligned).placement.moves[0].after.centreMm[0], 1);
  assert.deepEqual(await call("apply_placement", retry), aligned);
  assert.equal(layers.undoCount, count + 4);
});

test("MCP registry publishes bounded read and write contracts", () => {
  const tools = capabilityRegistry.intelligentModelling;
  for (const name of [tools.spatial, tools.printability]) assert.equal(isWrite(name), false);
  for (const name of [tools.placement, tools.design, tools.proposal])
    assert.equal(isWrite(name), true);
  const bad = (name, args) =>
    assert.throws(() => validateCall({ name, args: { ...args, expectedRevision: "current" } }));
  bad(tools.spatial, {
    request: { type: "spatial.surface", id: "part", originMM: [0, 0, 0], direction: [0, 0, 0] },
  });
  bad(tools.printability, { id: "part", minWallMM: 0, minFeatureMM: 1, minClearanceMM: 1 });
  bad(tools.placement, {
    request: { type: "distribute", ids: ["x", "y"], kind: "object", axis: "y", intervalMm: -1 },
  });
  bad(tools.design, { recipe: housingRecipe("board"), waitForApply: false });
  bad(tools.proposal, {
    recipe: housingRecipe("board"),
    title: "Plan",
    description: "Build",
    approved: true,
  });
});

test("housing previews expose negative margins and respect the full rail clearance on a slide-on lid", async (t) => {
  const { api, opts, recipe } = setup(t);
  const revision = api.revision;
  const narrow = value(
    await api.design(
      {
        ...recipe,
        parameters: { ...recipe.parameters, innerWidthMm: 50 },
        mounting: undefined,
        openings: [],
      },
      opts({ dryRun: true }),
    ),
  );
  assert.ok(narrow.component.envelope.baseClearanceMm.wall < 0);
  assert.match(narrow.component.warnings.join(), /crosses/);
  recipe.parameters.cornerRadiusMm = 0;
  recipe.parameters.lid.type = "slide-on";
  recipe.openings[0].measurements.y = 11.5;
  const blocked = await api.design(recipe, opts({ dryRun: true }));
  assert.match(blocked.error.message, /lid seating/);
  recipe.parameters.lid.lipDepthMm = 7;
  recipe.openings[0].measurements.y = 9;
  value(await api.design(recipe, opts({ dryRun: true })));
  assert.equal(api.revision, revision);
  value(await api.design(recipe, opts()));
  const roles = value(api.inspectSemantics(opts())).nodes.map((n) => n.role);
  for (const role of ["pull_tab", "finger_recess", "rail_slot"]) assert.ok(roles.includes(role));
  assert.ok(!roles.includes("lid_lip") && !roles.includes("lip_cavity"));
});

test("a removed enclosure host cannot be replaced by an ordinary layer with the same ID", (t) => {
  const { layers, api, board, opts } = setup(t);
  layers.replaceComponentReferences([{ ...board, hostId: layers.project.activeLayerId }]);
  const graph = value(api.inspectSemantics(opts({ focus: { kind: "component", id: board.id } })));
  assert.equal(graph.nodes[0].status, "missing");
  assert.match(graph.warnings[0], /missing host/);
  assert.ok(!graph.relationships.some((r) => r.kind === "attached_to"));
});

async function constrainedFixture(t) {
  const fixture = setup(t);
  const { api, recipe, opts } = fixture;
  const built = value(await api.design(recipe, opts()));
  const { base, lid } = built.partIds;
  const lock = {
    type: "constrain-component",
    componentId: recipe.componentId,
    baseId: base,
    lidId: lid,
    constraints: { centreXZ: true, gapMm: 5, minWallMm: 2.5 },
  };
  return { ...fixture, built, base, lid, lock };
}

test("semantic inspection is read-only, revision-bound and scoped to a post and its direct neighbours", async (t) => {
  const { layers, api, opts, built, base, lock, snapshot } = await constrainedFixture(t);
  value(await api.design(lock, opts()));
  const read = new ModellingAPI(layers, () => false);
  const before = snapshot(),
    count = layers.undoCount,
    revision = api.revision;
  const [id, bore] = built.features[0].sourceIds;
  const focus = { kind: "layer", id };
  const report = () => value(read.inspectSemantics(opts({ focus })));
  const graph = report();
  const [post] = graph.nodes;
  assert.equal(post.id, id);
  assert.equal(post.editability.via, "constraints");
  assert.deepEqual(graph.nodes.map((n) => n.role).sort(), [
    "enclosure_base",
    "mounting_bore",
    "mounting_hole",
    "mounting_post",
    "pcb",
  ]);
  assert.ok(graph.nodes.some((n) => n.id === base));
  assert.ok(graph.nodes.some((n) => n.id === bore));
  const keys = new Set(graph.nodes.map((n) => n.key));
  assert.ok(graph.relationships.every((e) => keys.has(e.from) && keys.has(e.to)));
  assert.deepEqual(report(), graph);
  post.status = "stale";
  graph.nodes.find((n) => n.kind === "component").constraints.gapMm = 25;
  assert.equal(report().nodes[0].status, "current");
  assert.equal(report().nodes.find((n) => n.kind === "component").constraints.gapMm, 5);
  for (const [args, code] of [
    [{ expectedRevision: "old" }, "revision_conflict"],
    [{ focus: { kind: "layer", id: "unknown" } }, "not_found"],
    [{ focus: { ...focus, role: "support" } }, "invalid_input"],
    [{ focus: { kind: "hole", id } }, "invalid_input"],
    [{ signal: AbortSignal.abort() }, "cancelled"],
  ])
    assert.equal(read.inspectSemantics(opts(args)).error.code, code);
  assert.equal(api.revision, revision);
  assert.equal(layers.undoCount, count);
  assert.deepEqual(snapshot(), before);
});

test("semantic links report drift, absent targets and disabled Booleans without inventing alignments", async (t) => {
  const { layers, api, opts, built } = await constrainedFixture(t);
  const [post, bore] = built.features[0].sourceIds;
  const focus = { kind: "layer", id: post };
  const inspect = () => value(api.inspectSemantics(opts({ focus })));
  const [board] = layers.display.components;
  layers.replaceComponentReferences([{ ...board, positionMm: [1, 0, 0] }]);
  const moved = inspect();
  assert.equal(moved.nodes[0].status, "stale");
  assert.equal(moved.relationships.find((e) => e.kind === "supports").status, "stale");
  assert.ok(moved.warnings.length);
  layers.replaceComponentReferences([]);
  const missing = inspect();
  assert.equal(missing.nodes[0].status, "missing");
  assert.ok(missing.nodes.some((n) => n.role === "missing" && !n.editability.editable));
  assert.ok(!missing.relationships.some((e) => e.kind === "aligned_with"));
  layers.replaceComponentReferences([board]);
  const modifiers = api
    .objectMetadata(post)
    .booleanModifiers.map((m) => (m.sourceId === bore ? { ...m, enabled: false } : m));
  value(await api.execute({ type: "boolean.update", id: post, modifiers }, opts()));
  assert.equal(inspect().relationships.find((e) => e.kind === "cuts").status, "disabled");
  assert.equal(inspect().nodes[0].status, "stale");
  layers.undo();
  assert.equal(inspect().nodes[0].status, "current");
});

test("semantic annotations cannot add relationships, bypass locks, or survive failed batches", async (t) => {
  const { api, layers, opts, snapshot } = setup(t);
  const id = layers.project.activeLayerId;
  const tag = {
    type: "object.semantics",
    id,
    semantics: { role: "support", purpose: "  Cable rest  " },
  };
  const inspect = (focus = { kind: "layer", id }) => value(api.inspectSemantics(opts({ focus })));
  const before = snapshot();
  const result = await api.batch(
    [
      { command: tag },
      { command: { ...tag, semantics: { ...tag.semantics, componentId: "board" } } },
    ],
    opts(),
  );
  assert.equal(result.ok, false);
  assert.deepEqual(snapshot(), before);
  const group = value(await api.execute({ type: "group.create", name: "Frame" }, opts())).id;
  value(await api.execute({ type: "object.parent", id, parentId: group }, opts()));
  const start = inspect();
  value(await api.execute(tag, opts()));
  const count = layers.undoCount;
  value(await api.execute(tag, opts()));
  assert.equal(layers.undoCount, count);
  assert.deepEqual(inspect().relationships, start.relationships);
  assert.equal(inspect().nodes[0].role, start.nodes[0].role);
  assert.equal(inspect().nodes[0].purpose, "Cable rest");
  assert.equal(inspect({ kind: "group", id: group }).nodes[1].id, id);
  assert.equal((await api.execute({ ...tag, id: group }, opts())).error.code, "unsupported");
  const clear = { ...tag, semantics: null };
  value(await api.execute({ type: "object.flag", id: group, flag: "locked", value: true }, opts()));
  assert.ok(inspect().nodes.every((n) => !n.editability.editable));
  assert.equal((await api.execute(clear, opts())).error.code, "permission_denied");
  layers.undo();
  value(await api.execute(clear, opts()));
  assert.deepEqual(inspect(), start);
  layers.undo();
  assert.equal(inspect().nodes[0].semantics.role, "support");
});

test("MCP can inspect without edit access and can only apply the exact reviewed annotation once", async (t) => {
  const { api, layers, opts, lock, built, call, grants, proposals, snapshot } =
    await constrainedFixture(t);
  value(await api.design(lock, opts()));
  const { inspect, annotate, version } = capabilityRegistry.intelligentModelling.semantics;
  assert.equal(version, 1);
  assert.equal(isWrite(inspect), false);
  assert.equal(isWrite(annotate), true);
  const id = built.features[0].sourceIds[0],
    focus = { kind: "layer", id };
  const semantics = { role: "support", purpose: "Support the USB end of the board" };
  const read = async () => value(await call(inspect, opts({ focus })));
  grants.editing = false;
  const original = await read();
  assert.deepEqual(original, value(api.inspectSemantics(opts({ focus }))));
  const write = () => call(annotate, opts({ id, semantics }));
  assert.equal((await write()).error.code, "permission_denied");
  for (const invalid of [
    { ...semantics, role: "pcb" },
    { ...semantics, hostId: id },
    { ...semantics, purpose: " " },
    { ...semantics, purpose: "a".repeat(241) },
  ])
    assert.throws(() => validateCall({ name: annotate, args: opts({ id, semantics: invalid }) }));
  grants.editing = true;
  assert.equal((await write()).error.code, "review_required");
  const before = snapshot(),
    count = layers.undoCount;
  const staged = value(
    await call(
      "propose_changes",
      opts({
        title: "Describe this post",
        description: "Add a support annotation",
        steps: [{ command: { type: "object.semantics", id, semantics } }],
      }),
    ),
  );
  assert.deepEqual(staged.preview.value.changes.modified, [id]);
  assert.deepEqual(snapshot(), before);
  const apply = () => call("apply_approved_proposal", { proposalId: staged.id });
  assert.equal((await apply()).error.code, "permission_denied");
  assert.ok(proposals.approve(layers, api.revision));
  const applied = await apply();
  value(applied);
  assert.deepEqual(await apply(), applied);
  assert.equal(layers.undoCount, count + 1);
  const graph = await read();
  assert.deepEqual(graph.nodes[0].semantics, semantics);
  assert.equal(graph.nodes[0].role, "mounting_post");
  assert.deepEqual(graph.relationships, original.relationships);
  layers.undo();
  assert.deepEqual(await read(), original);
});

test("constraint preview and one Undo cover envelope centre, gap, mounting centres and USB wall projection", async (t) => {
  const { api, layers, opts, lock, base, lid, built, snapshot } = await constrainedFixture(t);
  const before = snapshot(),
    revision = api.revision,
    count = layers.undoCount;
  const preview = value(await api.design(lock, opts({ dryRun: true })));
  assert.deepEqual(snapshot(), before);
  assert.equal(api.revision, revision);
  assert.equal(layers.undoCount, count);
  assert.equal(preview.constraintReport.refitted.length, 2);
  assert.ok(preview.changes.modified.includes("board"));
  const applied = value(await api.design(lock, opts()));
  assert.deepEqual(applied.constraintReport, preview.constraintReport);
  assert.deepEqual(applied.features, preview.features);
  assert.equal(layers.undoCount, count + 1);
  const [board] = layers.display.components;
  close(board.positionMm[0], -1.55, 1e-5);
  close(board.positionMm[2], -1.25, 1e-5);
  close(board.gapMm, 5);
  assert.deepEqual(
    applied.features.map((f) => f.sourceIds),
    built.features.map((f) => f.sourceIds),
  );
  const [posts, usb] = applied.features;
  close(posts.definition.heightMm, 5);
  close(posts.definition.centresMm[0][0], -40.55, 1e-5);
  close(usb.definition.vMm, 14);
  assert.notEqual(usb.definition.uMm, built.features[1].definition.uMm);
  const state = api.enclosure.inspect(base, lid);
  assert.deepEqual(state.constraints, { ...lock.constraints, componentId: board.id });
  assert.ok(applied.changes.modified.includes(base));
  assert.equal(inspectComponents(layers).openings[0].stale, false);
  layers.undo();
  assert.equal(api.enclosure.inspect(base, lid).constraints, undefined);
  assert.deepEqual(api.enclosure.inspect(base, lid).features, built.features);
  assert.equal(layers.display.components[0].gapMm, 5.5);
  layers.undo(true);
  assert.deepEqual(api.enclosure.inspect(base, lid).features, applied.features);
  assert.deepEqual(layers.display.components[0], board);
});

test("saved constraints drive ordinary enclosure resizes after reopening, preserve IDs and reject thin walls or pinched cavities", async (t) => {
  const { api, opts, lock, base, lid, recipe, snapshot } = await constrainedFixture(t);
  const applied = value(await api.design(lock, opts()));
  const bytes = snapshot();
  assert.equal(new DataView(bytes).getUint32(8, true), 30);
  const reopened = new IndependentLayers(openSculptProject(bytes));
  t.after(() => reopened.dispose());
  const live = new ModellingAPI(reopened);
  const update = (patch, options) =>
    live.enclosure.update(
      base,
      lid,
      { ...recipe.parameters, ...patch },
      { expectedRevision: live.revision, ...options },
    );
  const count = reopened.undoCount,
    revision = live.revision;
  for (const patch of [{ wallThicknessMm: 2 }, { innerHeightMm: 24 }, { innerWidthMm: 75 }]) {
    const bad = await update(patch);
    assert.equal(bad.error.code, "invalid_input");
    assert.equal(live.revision, revision);
    assert.equal(reopened.undoCount, count);
  }
  const larger = {
    innerWidthMm: 106,
    innerHeightMm: 35,
    floorThicknessMm: 4,
    wallThicknessMm: 3.5,
  };
  const preview = value(await update(larger, { dryRun: true }));
  assert.equal(live.revision, revision);
  const resized = value(await update(larger));
  assert.deepEqual(resized.constraintReport, preview.constraintReport);
  assert.equal(reopened.undoCount, count + 1);
  assert.deepEqual(
    resized.features.map((f) => f.sourceIds),
    applied.features.map((f) => f.sourceIds),
  );
  close(resized.constraintReport.envelope.baseClearanceMm.floor, 5);
  close(resized.features[1].definition.association.pose.wallThickness, 3.5);
  assert.equal(inspectComponents(reopened).mountings[0].stale, false);
  assert.equal(inspectComponents(reopened).openings[0].stale, false);
  const actual = value(
    await live.analyse(
      {
        type: "spatial.precision",
        id: base,
        scope: { kind: "feature", sourceId: resized.features[1].sourceIds[0] },
      },
      { expectedRevision: live.revision },
    ),
  );
  close(actual.measurements[0].valueMM, 15.22, 0.01);
  close(actual.measurements[1].valueMM, 17.4, 0.01);
  reopened.undo();
  assert.deepEqual(live.enclosure.inspect(base, lid).features, applied.features);
});

test("change gap, turn and offset the board with its links or explicitly release constraints for manual edits", async (t) => {
  const { api, layers, opts, lock, base, lid } = await constrainedFixture(t);
  value(await api.design(lock, opts()));
  const prior = layers.display.components[0];
  const move = { type: "align", componentId: "board", axis: "x", anchor: "centre", offsetMm: 1 };
  for (const dryRun of [true, false])
    assert.equal((await api.place(move, opts({ dryRun }))).error.code, "invalid_input");
  assert.throws(() => layers.replaceComponentReferences([]), /constraints/);
  assert.throws(() => layers.replaceComponentReferences([{ ...prior, gapMm: 9 }]), /constraints/);
  layers.replaceComponentReferences([{ ...prior, opacity: 0.5 }]);
  const changed = value(
    await api.design(
      {
        ...lock,
        constraints: { ...lock.constraints, centreXZ: false, gapMm: 6 },
        positionXZMm: [1, 0],
        rotationYDegrees: 180,
      },
      opts(),
    ),
  );
  const [posts, usb] = changed.features;
  assert.equal(usb.definition.anchor, "enclosure.base.wall.left");
  close(posts.definition.centresMm[0][0], 40);
  close(posts.definition.heightMm, 6);
  close(usb.definition.vMm, 15);
  assert.equal(inspectComponents(layers).openings[0].stale, false);
  const released = value(await api.design({ ...lock, constraints: null }, opts()));
  assert.ok(released.changes.modified.includes(base));
  assert.equal(released.constraintReport, null);
  assert.deepEqual(released.features, changed.features);
  assert.equal(api.enclosure.inspect(base, lid).constraints, undefined);
  value(await api.place(move, opts()));
  assert.equal(inspectComponents(layers).openings[0].stale, true);
});

test("conflicting constraints, revoked edits, cancellation and invalid associations roll back the whole update", async (t) => {
  const { api, layers, opts, lock, base, lid, snapshot } = await constrainedFixture(t);
  const revision = api.revision,
    before = snapshot(),
    count = layers.undoCount;
  for (const patch of [
    { positionXZMm: [1, 2] },
    { rotationYDegrees: 45 },
    { constraints: { ...lock.constraints, minWallMm: 4 } },
    { constraints: { ...lock.constraints, gapMm: 0 } },
    { constraints: { ...lock.constraints, gapMm: Number.NaN } },
    { constraints: null },
    { componentId: "missing" },
    { lidId: base },
    { baseId: lid },
  ])
    assert.equal((await api.design({ ...lock, ...patch }, opts())).error.code, "invalid_input");
  const c = new AbortController();
  const stopped = await api.design(
    lock,
    opts({
      signal: c.signal,
      onProgress: (done, total) => {
        if (done === total) c.abort();
      },
    }),
  );
  assert.equal(stopped.error.code, "cancelled");
  let editing = true;
  const denied = await new ModellingAPI(layers, () => editing).design(
    lock,
    opts({
      onProgress: (done, total) => {
        if (done === total) editing = false;
      },
    }),
  );
  assert.equal(denied.error.code, "permission_denied");
  assert.equal(layers.undoCount, count);
  assert.equal(api.revision, revision);
  assert.deepEqual(snapshot(), before);
});

test("MCP reviews exact constraints, replays one receipt and exposes read-only precision and assembly tools", async (t) => {
  const { api, layers, opts, lock, base, lid, call, proposals, grants } =
    await constrainedFixture(t);
  const count = layers.undoCount;
  assert.equal(
    (await call("apply_design_recipe", opts({ recipe: lock }))).error.code,
    "review_required",
  );
  const plan = value(
    await call(
      "propose_modelling",
      opts({
        title: "Set constraints",
        description: "Centre the board and refit posts and USB",
        recipe: lock,
      }),
    ),
  );
  assert.equal(plan.preview.value.constraintReport.constraints.gapMm, 5);
  assert.equal(layers.undoCount, count);
  assert.equal(proposals.approve(layers, api.revision), true);
  const approve = () => call("apply_approved_proposal", { proposalId: plan.id });
  const result = await approve();
  assert.deepEqual(value(result).constraintReport, plan.preview.value.constraintReport);
  assert.deepEqual(await approve(), result);
  assert.equal(layers.undoCount, count + 1);
  grants.editing = false;
  const revision = api.revision;
  const precise = value(
    await call(
      "inspect_spatial",
      opts({
        request: {
          type: "spatial.precision",
          id: base,
          otherId: lid,
          scope: { kind: "lid" },
          clearanceMM: 0.3,
        },
      }),
    ),
  );
  close(precise.minimumClearanceMM, 0.3, 0.01);
  assert.equal(precise.intentionalContact, true);
  const name = capabilityRegistry.intelligentModelling.assemblyAccess;
  assert.equal(isWrite(name), false);
  const fields = {
    baseId: base,
    lidId: lid,
    componentId: "board",
    featureId: "usb3",
    screwDiameterMM: 1.8,
    screwdriverDiameterMM: 4,
    plugDepthMM: 20,
    cableDiameterMM: 4,
  };
  const assembly = value(await call(name, opts(fields)));
  assert.ok(assembly.checks.some((c) => c.kind === "pcb_insertion" && c.samples > 0));
  assert.ok(assembly.checks.some((c) => c.kind === "plug_insertion" && c.samples > 0));
  assert.throws(() => validateCall({ name, args: opts({ ...fields, screwDiameterMM: -1 }) }));
  assert.equal(api.revision, revision);
  assert.equal(layers.undoCount, count + 1);
});

test("raw source edits cannot silently break persistent board, wall or mounting constraints", async (t) => {
  const { api, layers, opts, lock, base, lid } = await constrainedFixture(t);
  const built = value(await api.design(lock, opts()));
  const { ids } = api.enclosure.inspect(base, lid);
  const transform = { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };
  const [post, port] = built.features.map((f) => f.sourceIds[0]);
  for (const id of [post, port, ids.cavity]) {
    layers.select(id);
    const selectedRevision = api.revision;
    const command = { type: "object.transform", id, unit: "mm", transform };
    assert.equal((await api.execute(command, opts())).error.code, "invalid_input");
    assert.equal(
      (await api.batch([{ command }], opts({ dryRun: true }))).error.code,
      "invalid_input",
    );
    assert.throws(() => layers.beginTransform(), /constraints/);
    assert.equal(api.revision, selectedRevision);
  }
  const revision = api.revision;
  assert.equal(
    (await api.execute({ type: "part.remove", partId: base }, opts())).error.code,
    "invalid_input",
  );
  assert.equal(
    (
      await api.execute(
        {
          type: "primitive.update",
          id: base,
          unit: "mm",
          source: { kind: "box", width: 70, height: 16, depth: 70 },
        },
        opts(),
      )
    ).error.code,
    "invalid_input",
  );
  assert.equal(api.revision, revision);
  const resized = value(
    await api.design(
      {
        ...lock,
        parameters: { ...built.plan.parameters, innerDepthMm: 70 },
        constraints: { ...lock.constraints, gapMm: 6 },
      },
      opts(),
    ),
  );
  assert.equal(resized.constraintReport.envelope.baseClearanceMm.floor, 6);
  assert.equal(resized.features[0].definition.heightMm, 6);
  assert.equal(inspectComponents(layers).openings[0].stale, false);
});

async function correctionFixture(t) {
  const fixture = await constrainedFixture(t);
  const { api, opts, lock, base, lid } = fixture;
  value(await api.design(lock, opts()));
  const input = {
    baseId: base,
    lidId: lid,
    componentId: "board",
    featureId: "usb3",
    screwDiameterMM: 1.8,
    clearanceMM: 0.2,
    minPostWallMM: 1.5,
    minWallMM: 2.5,
  };
  return { ...fixture, input };
}

test("correction ranking compares new issues, resolved issues, confidence, intent and size before the stable key", () => {
  const plan = (candidateId, changes = {}) => ({
    recipe: { candidateId },
    introduced: [],
    resolved: ["bore"],
    confidence: "high",
    intentChanges: 1,
    dimensionalChangeMM: 0.2,
    ...changes,
  });
  const choices = [
    plan("new", { introduced: ["wall"] }),
    plan("large", { dimensionalChangeMM: 2 }),
    plan("uncertain", { confidence: "low" }),
    plan("manual", { intentChanges: 2 }),
    plan("b"),
    plan("a"),
    plan("two", { resolved: ["bore", "wall"] }),
  ];
  const expected = ["two", "a", "b", "large", "manual", "uncertain", "new"];
  for (const list of [choices, choices.slice().reverse()]) {
    assert.deepEqual(
      list.sort(rankCorrections).map((c) => c.recipe.candidateId),
      expected,
    );
  }
});

test("corrections require an exact preview, preserve the constraint and all source links, and reopen with verified STL sections", async (t) => {
  const { api, layers, input, opts, snapshot, base, lid } = await correctionFixture(t);
  const original = snapshot(),
    start = opts(),
    count = layers.undoCount;
  const before = api.enclosure.inspect(base, lid);
  const { candidates, rejected } = value(await api.suggestCorrections(input, start));
  assert.deepEqual(rejected, []);
  assert.deepEqual(
    candidates.map((c) => c.dimensionalChangeMM),
    [0.2, 0.3, 0.4],
  );
  for (const c of candidates) {
    assert.equal(c.resolved.length, 1);
    assert.deepEqual(c.remaining, []);
    assert.ok(c.minimumPostWallMM >= input.minPostWallMM);
  }
  const { recipe } = candidates[2];
  assert.match((await api.applyCorrection(recipe, start)).error.message, /Preview/);
  assert.equal(
    (await api.previewCorrection({ ...recipe, candidateId: "mount:made-up:3:4" }, start)).error
      .code,
    "invalid_input",
  );
  const nominal = candidates[0].recipe;
  value(await api.previewCorrection(nominal, start));
  const failed = value(await api.previewCorrection(nominal, opts({ crossCheckSTL: true })));
  assert.equal(failed.verification.status, "mesh_mismatch");
  assert.equal(failed.verification.posts.mesh.screwPass, false);
  assert.match((await api.applyCorrection(nominal, start)).error.message, /Preview/);
  const preview = value(await api.previewCorrection(recipe, opts({ crossCheckSTL: true })));
  assert.equal(preview.verification.status, "verified");
  assert.equal(preview.verification.posts.mesh.measuredSections, 64);
  assert.equal(preview.verification.posts.mesh.pass, true);
  const screwPaths = preview.verification.access.filter((c) => c.kind === "screw_insertion");
  assert.equal(screwPaths.length, 4);
  for (const path of screwPaths) {
    assert.equal(path.status, "clear");
    close(path.minimumSampledClearanceMM, 0.3);
  }
  const changed = { ...recipe, input: { ...input, clearanceMM: 0.3 } };
  assert.match((await api.applyCorrection(changed, start)).error.message, /Preview/);
  assert.equal(api.revision, start.expectedRevision);
  assert.equal(layers.undoCount, count);
  assert.deepEqual(snapshot(), original);
  const applied = value(await api.applyCorrection(recipe, start));
  assert.deepEqual(applied.correction, preview.correction);
  assert.equal(layers.undoCount, count + 1);
  assert.equal((await api.applyCorrection(recipe, start)).error.code, "revision_conflict");
  const after = api.enclosure.inspect(base, lid);
  assert.deepEqual(after.constraints, before.constraints);
  assert.deepEqual(after.features[1], before.features[1]);
  assert.deepEqual(after.features[0].sourceIds, before.features[0].sourceIds);
  assert.equal(after.features[0].definition.boreDiameterMm, 2.4);
  layers.undo();
  assert.deepEqual(api.enclosure.inspect(base, lid).features, before.features);
  layers.undo(true);
  assert.deepEqual(api.enclosure.inspect(base, lid).features, after.features);
  const reopened = new IndependentLayers(openSculptProject(snapshot()));
  t.after(() => reopened.dispose());
  const read = new ModellingAPI(reopened, () => false);
  const options = { expectedRevision: read.revision, crossCheckSTL: true };
  const verified = value(await read.verifyCorrection(recipe, options));
  assert.equal(verified.status, "verified");
  assert.deepEqual(verified.posts.mesh, preview.verification.posts.mesh);
  const unknown = value(
    await read.verifyCorrection(
      { ...recipe, input: { ...input, featureId: "missing" } },
      { expectedRevision: read.revision },
    ),
  );
  assert.equal(unknown.status, "insufficient_evidence");
  assert.equal(unknown.coverage.requestedOpening, false);
});

test("a failed final check, cancellation and revoked correction permission roll back before commit and retain Redo", async (t) => {
  const { api, layers, opts, input, base, lid, snapshot } = await correctionFixture(t);
  const { recipe } = value(await api.suggestCorrections(input, opts())).candidates[0];
  value(await api.previewCorrection(recipe, opts()));
  value(await api.applyCorrection(recipe, opts()));
  layers.undo();
  const revision = api.revision,
    count = layers.undoCount,
    bytes = snapshot();
  value(await api.previewCorrection(recipe, opts()));
  const failed = await api.applyCorrection(recipe, opts({ crossCheckSTL: true }));
  assert.match(failed.error.message, /STL post check/);
  const stop = new AbortController();
  const aborted = await api.applyCorrection(
    recipe,
    opts({ signal: stop.signal, validateDraft: async () => stop.abort() }),
  );
  assert.equal(aborted.error.code, "cancelled");
  let allowed = true;
  const gated = new ModellingAPI(layers, () => allowed);
  const denied = await gated.applyCorrection(
    recipe,
    opts({
      validateDraft: async () => {
        allowed = false;
      },
    }),
  );
  assert.equal(denied.error.code, "permission_denied");
  assert.equal(api.revision, revision);
  assert.equal(layers.undoCount, count);
  assert.deepEqual(snapshot(), bytes);
  layers.undo(true);
  assert.equal(api.enclosure.inspect(base, lid).features[0].definition.boreDiameterMm, 2.2);
});

test("MCP corrections require editing to stage and separate approval to commit, with read-only issue and verification reports", async (t) => {
  const { api, layers, call, grants, proposals, opts, input } = await correctionFixture(t);
  const start = opts({ input }),
    count = layers.undoCount;
  const tools = capabilityRegistry.intelligentModelling;
  assert.equal(isWrite(tools.issues), false);
  assert.equal(isWrite(tools.corrections.verify), false);
  assert.equal(isWrite(tools.corrections.preview), true);
  assert.equal(isWrite(tools.corrections.suggest), true);
  grants.editing = false;
  const issues = value(await call("inspect_design_issues", start)).issues;
  assert.equal(issues[0].kind, "undersized_bore");
  assert.equal((await call("suggest_corrections", start)).error.code, "permission_denied");
  grants.editing = true;
  const { candidates } = value(await call("suggest_corrections", start));
  const { recipe } = candidates[2];
  assert.throws(() => validateCall({ name: "apply_design_recipe", args: opts({ recipe }) }));
  assert.throws(() =>
    validateCall({ name: "preview_correction", args: opts({ recipe: { ...recipe, edits: [] } }) }),
  );
  const preview = value(await call("preview_correction", opts({ recipe })));
  assert.deepEqual(preview.correction.resolved, [issues[0].id]);
  assert.equal(preview.verification.status, "verified");
  const proposal = value(
    await call(
      "propose_modelling",
      opts({ recipe, title: "Post clearance", description: "Enlarge linked bores to 2.4 mm" }),
    ),
  );
  assert.deepEqual(proposal.preview.value.correction, preview.correction);
  const apply = () => call("apply_approved_proposal", { proposalId: proposal.id });
  assert.equal((await apply()).error.code, "permission_denied");
  assert.equal(api.revision, start.expectedRevision);
  assert.equal(layers.undoCount, count);
  assert.equal(proposals.approve(layers, api.revision), true);
  const receipt = await apply();
  assert.deepEqual(value(receipt).correction, preview.correction);
  assert.deepEqual(await apply(), receipt);
  assert.equal(layers.undoCount, count + 1);
  grants.editing = false;
  assert.equal(
    (await call("preview_correction", opts({ recipe }))).error.code,
    "permission_denied",
  );
  assert.equal(value(await call("verify_correction", opts({ recipe }))).status, "verified");
  const background = opts({ recipe, transactionId: "post-check", waitForApply: false });
  assert.equal(value(await call("verify_correction", background)).status, "applying");
  let receiptStatus;
  const deadline = Date.now() + 30000;
  do {
    await new Promise((resolve) => setTimeout(resolve, 20));
    receiptStatus = value(
      await call("get_transaction", { transactionId: background.transactionId }),
    );
  } while (receiptStatus.status === "applying" && Date.now() < deadline);
  assert.equal(receiptStatus.status, "previewed");
  assert.equal(value(receiptStatus.result).status, "verified");
  assert.deepEqual(await call("verify_correction", background), receiptStatus.result);
  layers.undo();
  const undone = value(await call("verify_correction", opts({ recipe })));
  assert.equal(undone.status, "remaining_issues");
  assert.deepEqual(undone.issues, issues);
});
