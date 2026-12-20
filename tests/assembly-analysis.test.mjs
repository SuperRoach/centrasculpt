import assert from "node:assert/strict";
import test from "node:test";
import { isWrite, validateCall } from "../scripts/agent-schemas.mjs";
import { housingRecipe } from "../scripts/fixtures/intelligent-enclosure.mjs";
import { createHeadlessEditor } from "../scripts/headless-enclosure.mjs";
import { agentExecutor } from "../work/test-build/agent-access.mjs";
import { analyseAssembly, assemblySchema } from "../work/test-build/assembly-analysis.mjs";
import { saveSculptProject } from "../work/test-build/project.mjs";

async function fixture(t, sliding = false, measurements = {}) {
  const { layers, api } = createHeadlessEditor();
  t.after(() => layers.dispose());
  layers.replaceComponentReferences([
    {
      id: "pi4",
      preset: "pi4",
      visible: true,
      positionMm: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: 1,
      opacity: 1,
    },
  ]);
  const recipe = housingRecipe("pi4");
  Object.assign(recipe.openings[0].measurements, measurements);
  if (sliding) {
    recipe.parameters.cornerRadiusMm = 0;
    recipe.parameters.lid.type = "slide-on";
  }
  const shell = await api.design(recipe, { expectedRevision: api.revision });
  assert.ok(shell.ok, JSON.stringify(shell.error));
  const { base, lid } = shell.value.partIds;
  const request = {
    type: "assembly",
    baseId: base,
    lidId: lid,
    componentId: "pi4",
    featureId: "usb3",
    clearanceMM: 0.05,
    screwDiameterMM: 1.8,
    screwdriverDiameterMM: 4,
    plugDepthMM: 5,
    plugWidthMM: 10,
    plugHeightMM: 8,
    cableDiameterMM: 4,
  };
  const inspect = (extra = {}, signal) => analyseAssembly(layers, { ...request, ...extra }, signal);
  const update = (patch) =>
    layers.replaceComponentReferences([{ ...layers.display.components[0], ...patch }]);
  return { layers, api, request, inspect, update };
}
const find = (report, kind) => report.checks.find((c) => c.kind === kind);
const snapshot = (layers) =>
  saveSculptProject(
    layers.project,
    layers.display.snapshot(layers.project.id, layers.project.layerStack.layers),
  );

test("Pi 4 access reports reversible motion, linked holes, USB plug and cable at one revision", async (t) => {
  const { layers, api, inspect, request } = await fixture(t);
  const expected = api.revision,
    before = snapshot(layers),
    undo = layers.undoCount;
  const report = await inspect();
  assert.equal(report.units, "mm");
  assert.equal(report.approximate, true);
  for (const kind of [
    "pcb_insertion",
    "pcb_removal",
    "lid_opening",
    "lid_closing",
    "component_keepout",
    "plug_insertion",
    "cable_clearance",
  ]) {
    const check = find(report, kind);
    assert.equal(check.status, "clear", JSON.stringify(check));
    assert.ok(check.samples > 0 && check.effectiveResolutionMM > 0);
    assert.ok(check.witnessMM.every(Number.isFinite));
  }
  for (const kind of ["screw_insertion", "screwdriver_access"]) {
    const checks = report.checks.filter((c) => c.kind === kind);
    assert.deepEqual(
      checks.map((c) => c.holeIndex),
      [0, 1, 2, 3],
    );
    for (const check of checks) assert.equal(check.status, "clear", JSON.stringify(check));
  }
  for (const [a, b] of [
    ["pcb_insertion", "pcb_removal"],
    ["lid_opening", "lid_closing"],
  ]) {
    const forward = find(report, a),
      reverse = find(report, b);
    assert.equal(forward.travelMM, reverse.travelMM);
    assert.equal(forward.minimumSampledClearanceMM, reverse.minimumSampledClearanceMM);
    assert.ok(forward.direction.every((n, i) => n === -reverse.direction[i]));
  }
  assert.equal(report.belowResolution, true);
  const run = agentExecutor(
    layers,
    () => false,
    () => false,
    () => {},
  );
  const name = "inspect_assembly_access";
  assert.equal(isWrite(name), false);
  const { type, ...fields } = request;
  const call = validateCall({ name, args: { ...fields, expectedRevision: expected } });
  const response = await run(
    { ...call, id: "motion", deadline: Date.now() + 30000 },
    new AbortController().signal,
  );
  assert.ok(response.ok, JSON.stringify(response.error));
  assert.equal(response.value.type, type);
  assert.deepEqual(response.value, report);
  assert.equal(api.revision, expected);
  assert.equal(layers.undoCount, undo);
  assert.deepEqual(snapshot(layers), before);
});

test("oversized shanks, drivers, plugs and cable diameters hit the model", async (t) => {
  const { inspect } = await fixture(t);
  const report = await inspect({
    screwDiameterMM: 3,
    screwdriverDiameterMM: 30,
    plugWidthMM: 24,
    cableDiameterMM: 22,
  });
  for (const kind of [
    "screw_insertion",
    "screwdriver_access",
    "plug_insertion",
    "cable_clearance",
  ]) {
    const check = find(report, kind);
    assert.equal(check.status, "blocked", JSON.stringify(check));
    assert.ok(check.minimumFieldMM < 0 && check.minimumSampledClearanceMM === 0);
  }
  const small = await inspect({ clearanceMM: 0.2 });
  assert.equal(find(small, "screw_insertion").status, "insufficient_clearance");
});

test("declared volumes reaching the closed lid and neighboring components block the assembly", async (t) => {
  const { layers, inspect, update, request } = await fixture(t);
  update({
    envelopes: [
      {
        name: "Tall heatsink",
        shape: "box",
        centerMm: [0, 25, 0],
        rotation: [0, 0, 0],
        widthMm: 10,
        heightMm: 12,
        depthMm: 10,
      },
    ],
  });
  const report = await inspect();
  for (const kind of ["lid_opening", "lid_closing", "component_keepout"]) {
    const result = find(report, kind);
    assert.equal(result.status, "blocked", JSON.stringify(result));
    assert.equal(result.envelope, "Tall heatsink");
  }
  update({ envelopes: [] });
  layers.replaceComponentReferences([
    ...layers.display.components,
    {
      id: "overhead",
      preset: "pcb",
      hostId: request.baseId,
      visible: true,
      scale: 1,
      opacity: 1,
      positionMm: [0, 7, 0],
      rotation: [0, 0, 0],
      dimensions: [15, 3, 15],
    },
  ]);
  const blocked = await inspect();
  assert.equal(find(blocked, "component_keepout").status, "clear");
  for (const kind of ["pcb_insertion", "pcb_removal"]) {
    const result = find(blocked, kind);
    assert.equal(result.status, "blocked");
    assert.equal(result.obstacleId, "overhead");
  }
});

test("slide-on lids move toward the front and stale or missing links remain unknown", async (t) => {
  const { inspect, update } = await fixture(t, true);
  const report = await inspect({ screwDiameterMM: undefined, plugDepthMM: undefined });
  assert.equal(find(report, "lid_opening").direction[2], 1);
  assert.equal(find(report, "lid_closing").direction[2], -1);
  for (const kind of ["screw_insertion", "plug_insertion", "cable_clearance"])
    assert.equal(find(report, kind).status, "unknown");
  update({ positionMm: [1, 0, 0] });
  const stale = await inspect();
  for (const kind of [
    "screw_insertion",
    "screwdriver_access",
    "plug_insertion",
    "cable_clearance",
  ]) {
    const check = find(stale, kind);
    assert.equal(check.status, "unknown");
    assert.equal(check.minimumSampledClearanceMM, null);
  }
});

test("invalid dimensions, mismatched parts, abort and mid-inspection edits reject the report", async (t) => {
  const { inspect, request, layers } = await fixture(t);
  for (const patch of [
    { cableDiameterMM: 0 },
    { clearanceMM: Infinity },
    { plugWidthMM: "1" },
    { unexpected: true },
  ])
    assert.equal(assemblySchema.safeParse({ ...request, ...patch }).success, false);
  await assert.rejects(inspect({ lidId: request.baseId }), /matching/);
  const controller = new AbortController();
  const cancelled = inspect({}, controller.signal);
  controller.abort();
  await assert.rejects(cancelled, /cancelled/);
  const pending = inspect();
  layers.renameNode(request.baseId, "Updated");
  await assert.rejects(pending, /changed/);
});

test("a wide opening still rejects plugs and cables hitting a neighbouring Pi housing", async (t) => {
  const { inspect, request } = await fixture(t, false, {
    x: 43.5,
    y: 8,
    horizontal: 5,
    vertical: 3.1,
  });
  const report = await inspect({ plugWidthMM: 24, plugDepthMM: 0.5, cableDiameterMM: 22 });
  for (const kind of ["plug_insertion", "cable_clearance"]) {
    const result = find(report, kind);
    assert.equal(result.status, "blocked", JSON.stringify(result));
    assert.equal(result.obstacleId, request.componentId);
    assert.equal(result.envelope, "Housing 1");
    assert.match(result.notes.join(), /Permitted contact with Housing 2/);
  }
});
