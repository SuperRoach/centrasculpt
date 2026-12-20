import assert from "node:assert/strict";
import test from "node:test";
import { housingRecipe } from "../scripts/fixtures/intelligent-enclosure.mjs";
import { createHeadlessEditor } from "../scripts/headless-enclosure.mjs";
import { designInspectionSchema, inspectDesignIssues } from "../work/test-build/design-issues.mjs";
import { saveSculptProject } from "../work/test-build/project.mjs";

async function fixture(t, amend = () => {}) {
  const { layers, api } = createHeadlessEditor();
  t.after(() => layers.dispose());
  const componentId = "board";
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
  const recipe = housingRecipe(componentId);
  amend(recipe.parameters);
  const result = await api.design(recipe, { expectedRevision: api.revision });
  assert.ok(result.ok, JSON.stringify(result.error));
  const { base: baseId, lid: lidId } = result.value.partIds;
  const [posts, port] = result.value.features;
  const input = {
    baseId,
    lidId,
    componentId,
    featureId: "usb3",
    screwDiameterMM: 1.8,
    clearanceMM: 0.2,
    minPostWallMM: 1,
    minWallMM: 2.5,
  };
  const inspect = (overrides = {}, signal) =>
    inspectDesignIssues(layers, { ...input, ...overrides }, signal);
  return { input, layers, api, posts, port, inspect };
}
const near = (value, target) =>
  assert.ok(Math.abs(value - target) < 0.001, `${value} vs ${target}`);
const find = (report, kind) => report.issues.find((issue) => issue.kind === kind);
const save = (layers) =>
  saveSculptProject(
    layers.project,
    layers.display.snapshot(layers.project.id, layers.project.layerStack.layers),
  );

test("centred constrained Pi 4 reports one bore issue for all four holes without mutating the assembly", async (t) => {
  const { layers, api, input, inspect, posts } = await fixture(t);
  const { baseId, lidId, componentId } = input;
  const locked = await api.design(
    {
      type: "constrain-component",
      baseId,
      lidId,
      componentId,
      constraints: { centreXZ: true, gapMm: 5, minWallMm: 2.5 },
    },
    { expectedRevision: api.revision },
  );
  assert.ok(locked.ok, JSON.stringify(locked.error));
  const before = save(layers),
    revision = api.revision,
    undo = layers.undoCount;
  const report = await inspect();
  assert.deepEqual(report, await inspect());
  assert.equal(report.units, "mm");
  assert.equal(report.revision, revision);
  assert.equal(report.minimumPostWallMM, 2);
  assert.equal(report.nominalWallMM, 3);
  assert.equal(report.issues.length, 1);
  const [bore] = report.issues;
  assert.equal(bore.id, `undersized_bore:${posts.sourceIds[0]}`);
  assert.equal(bore.measuredMM, 2);
  near(bore.requiredMM, 2.2);
  assert.equal(bore.confidence, "high");
  assert.deepEqual((await inspect({ clearanceMM: 0.1 })).issues, []);
  assert.equal(api.revision, revision);
  assert.equal(layers.undoCount, undo);
  assert.deepEqual(save(layers), before);
});

test("the PCB hole, post bore, post wall, nominal enclosure wall and local lid section are distinct findings", async (t) => {
  const { inspect, input } = await fixture(t, (p) => {
    p.wallThicknessMm = 2;
    p.lid.thicknessMm = 2;
  });
  const report = await inspect({ screwDiameterMM: 2.4, minPostWallMM: 2.2 });
  assert.equal(find(report, "thin_wall").measuredMM, 2);
  assert.equal(find(report, "thin_post_wall").measuredMM, 2);
  const hole = find(report, "pcb_hole_clearance");
  assert.equal(hole.measuredMM, 2.7);
  near(hole.requiredMM, 2.8);
  assert.equal(find(report, "undersized_bore").measuredMM, 2);
  const local = find(report, "local_thinning");
  assert.equal(local.targetId, input.lidId);
  assert.equal(local.confidence, "low");
  near(local.measuredMM, 2);
  assert.equal(report.issues.length, 5);
});

test("moved board reports stale links with stable IDs, missing headroom and lateral wall fit", async (t) => {
  const { inspect, layers, posts, port } = await fixture(t);
  layers.replaceComponentReferences([
    { ...layers.display.components[0], gapMm: 9, positionMm: [5, 0, 0] },
  ]);
  const report = await inspect({ screwDiameterMM: undefined });
  assert.equal(find(report, "stale_posts").attachmentId, posts.sourceIds[0]);
  const opening = find(report, "stale_opening");
  assert.equal(opening.attachmentId, port.sourceIds[0]);
  assert.equal(opening.featureId, "usb3");
  near(find(report, "board_fit").measuredMM, -0.6);
  near(find(report, "insufficient_height").requiredMM, 30.8);
  near(report.marginsMM.floor, 9);
  near(report.board.maxMM[0], 50.6);
  assert.equal(find(report, "undersized_bore"), undefined);
});

test("sampled component keep-outs identify the other reference and the conflict in world mm", async (t) => {
  const { inspect, layers, input } = await fixture(t);
  layers.replaceComponentReferences([
    ...layers.display.components,
    {
      id: "neighbour",
      preset: "pcb",
      hostId: input.baseId,
      dimensions: [10, 2, 10],
      positionMm: [0, 4, 0],
      rotation: [0, 0, 0],
      scale: 1,
      visible: true,
      opacity: 1,
      envelopes: [
        {
          name: "Connector pins",
          shape: "box",
          widthMm: 8,
          heightMm: 2,
          depthMm: 8,
          centerMm: [0, -11.2, 0],
          rotation: [0, 0, 0],
        },
      ],
    },
  ]);
  const report = await inspect();
  const collision = find(report, "component_collision");
  assert.equal(collision.obstacleId, "neighbour");
  assert.ok(collision.measuredMM < 0);
  assert.equal(collision.confidence, "low");
  assert.ok(collision.witnessMM.every(Number.isFinite));
  near(report.others[0].minMM[1], -8.2);
});

test("a keep-out under the PCB intersects a host post despite sufficient nominal margins", async (t) => {
  const { inspect, layers, input, posts } = await fixture(t);
  const board = layers.display.components[0];
  const [x, z] = posts.definition.centresMm[0];
  layers.replaceComponentReferences([
    {
      ...board,
      envelopes: [
        {
          name: "Underboard keep-out",
          shape: "box",
          centerMm: [x - board.positionMm[0], -2, z - board.positionMm[2]],
          widthMm: 5,
          heightMm: 3,
          depthMm: 5,
          rotation: [0, 0, 0],
        },
      ],
    },
  ]);
  const report = await inspect({ screwDiameterMM: 1.5 });
  assert.ok(Object.values(report.marginsMM).every((gap) => gap >= input.clearanceMM));
  const obstruction = find(report, "obstructed_access");
  assert.ok(obstruction, JSON.stringify(report.issues));
  assert.equal(obstruction.obstacleId, input.baseId);
  assert.ok(obstruction.measuredMM < 0);
});

test("moving a post, bore and cutter through their editable source poses detects detached material and stale links", async (t) => {
  const { inspect, layers, posts, port } = await fixture(t);
  for (const id of [...posts.sourceIds.slice(0, 2), port.sourceIds[0]]) {
    layers.select(id);
    const pose = structuredClone(layers.project.layerStack.get(id).transform);
    pose.position[1] += 3 / layers.display.precision.millimetresPerUnit;
    layers.setActiveTransform(pose);
  }
  const report = await inspect();
  assert.deepEqual(report.components, { base: 2, lid: 1 });
  const issue = find(report, "disconnected_geometry");
  assert.equal(issue.confidence, "low");
  assert.ok(issue.effectiveResolutionMM > 0 && issue.witnessMM.every(Number.isFinite));
  assert.ok(find(report, "stale_posts"));
  assert.ok(find(report, "stale_opening"));
  for (let i = 0; i < 3; i++) layers.undo();
  const restored = await inspect();
  assert.deepEqual(restored.components, { base: 1, lid: 1 });
  assert.deepEqual(
    restored.issues.map((i) => i.kind),
    ["undersized_bore"],
  );
});

test("inactive USB and bore cutters invalidate their links even when the poses match", async (t) => {
  const { inspect, layers, posts, port, input } = await fixture(t);
  const disable = (targetId, sourceId) => {
    const target = layers.project.layerStack.get(targetId);
    layers.setBooleanModifiers(
      targetId,
      target.booleanModifiers.map((m) => (m.sourceId === sourceId ? { ...m, enabled: false } : m)),
    );
  };
  disable(input.baseId, port.sourceIds[0]);
  disable(posts.sourceIds[0], posts.sourceIds[1]);
  const report = await inspect({ screwDiameterMM: 1.5 });
  assert.equal(find(report, "stale_opening").attachmentId, port.sourceIds[0]);
  assert.equal(find(report, "stale_posts").attachmentId, posts.sourceIds[0]);
  layers.undo();
  layers.undo();
  assert.deepEqual((await inspect({ screwDiameterMM: 1.5 })).issues, []);
});

test("raw profile changes are checked against the generated opening and post dimensions", async (t) => {
  const { inspect, layers, posts, port } = await fixture(t);
  const update = async (id, changes) => {
    layers.select(id);
    const source = layers.project.layerStack.get(id).primitive;
    await layers.regeneratePrimitive({ ...source, ...changes(source) }, id);
  };
  const bore = posts.sourceIds[1];
  await update(bore, ({ diameter }) => ({ topDiameter: diameter, bottomDiameter: diameter }));
  assert.equal(find(await inspect(), "stale_posts"), undefined);
  await update(bore, ({ diameter }) => ({ topDiameter: diameter * 0.8 }));
  await update(port.sourceIds[0], ({ width }) => ({ width: width * 0.8 }));
  const report = await inspect();
  assert.equal(find(report, "stale_posts").attachmentId, posts.sourceIds[0]);
  assert.equal(find(report, "stale_opening").attachmentId, port.sourceIds[0]);
});

test("a post wall below the enclosure threshold cannot hide a thin floor", async (t) => {
  const { inspect, input } = await fixture(t, (p) => {
    p.floorThicknessMm = 2.1;
  });
  const report = await inspect({ screwDiameterMM: 1.5 });
  assert.equal(report.issues.length, 1);
  const floor = find(report, "local_thinning");
  assert.equal(floor.targetId, input.baseId);
  near(floor.measuredMM, 2.1);
  assert.equal(floor.requiredMM, 2.5);
});

test("inspection rejects bad thresholds, cancellation, changed revisions and mismatched components", async (t) => {
  const { layers, input, inspect } = await fixture(t);
  for (const patch of [
    { minWallMM: 0 },
    { minPostWallMM: 1001 },
    { clearanceMM: -0.1 },
    { screwDiameterMM: NaN },
    { other: true },
  ])
    assert.equal(designInspectionSchema.safeParse({ ...input, ...patch }).success, false);
  await assert.rejects(inspect({ componentId: "absent" }), /visible component/);
  const controller = new AbortController();
  const pending = inspect({}, controller.signal);
  controller.abort();
  await assert.rejects(pending, /cancelled/);
  const stale = inspect();
  layers.renameNode(input.baseId, "New name");
  await assert.rejects(stale, /changed/);
});
