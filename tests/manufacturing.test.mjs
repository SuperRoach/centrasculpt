import assert from "node:assert/strict";
import test from "node:test";
import { capabilityRegistry, isWrite, validateCall } from "../scripts/agent-schemas.mjs";
import { housingRecipe } from "../scripts/fixtures/intelligent-enclosure.mjs";
import { createHeadlessEditor } from "../scripts/headless-enclosure.mjs";
import { agentExecutor } from "../work/test-build/agent-access.mjs";
import {
  manufacturingPresets,
  manufacturingProfileSchema,
} from "../work/test-build/manufacturing.mjs";
import { ModellingAPI } from "../work/test-build/modelling-api.mjs";
import { saveSculptProject } from "../work/test-build/project.mjs";

const { fdm, resin } = manufacturingPresets;
const tool = capabilityRegistry.intelligentModelling.manufacturing.inspect;
const near = (a, b) =>
  assert.ok(typeof a === "number" && Math.abs(a - b) < 1e-5, `${a} differs from ${b}`);
const check = (r, kind) => r.checks.find((c) => c.kind === kind);
function value(result) {
  assert.ok(result.ok, JSON.stringify(result.error));
  return result.value;
}
function setup(t) {
  const { api, layers } = createHeadlessEditor();
  t.after(() => layers.dispose());
  const readOnly = new ModellingAPI(layers, () => false);
  const snapshot = () =>
    saveSculptProject(
      layers.project,
      layers.display.snapshot(layers.project.id, layers.project.layerStack.layers),
    );
  const inspect = (input, options) =>
    readOnly.analyse(
      { type: "manufacturing", ...input },
      { expectedRevision: api.revision, ...options },
    );
  return { api, layers, snapshot, inspect };
}
async function fixture(t) {
  const harness = setup(t);
  const { api, layers } = harness;
  layers.replaceComponentReferences([
    {
      id: "pcb",
      preset: "pi4",
      visible: true,
      scale: 1,
      opacity: 1,
      positionMm: [0, 0, 0],
      rotation: [0, 0, 0],
    },
  ]);
  const housing = value(await api.design(housingRecipe("pcb"), { expectedRevision: api.revision }));
  const { base: id, lid: otherId } = housing.partIds;
  return { ...harness, input: { id, otherId, screwDiameterMM: 1.8, profiles: ["fdm", "resin"] } };
}

test("one USB housing, two profiles and four posts give reproducible, explained differences without edits", async (t) => {
  const { api, layers, input, inspect, snapshot } = await fixture(t);
  const before = snapshot(),
    revision = api.revision,
    history = layers.undoCount;
  const report = value(await inspect(input));
  assert.equal(report.type, "manufacturing");
  assert.equal(report.units, "mm");
  assert.equal(report.approximate, true);
  assert.equal(report.supports.buildAxis, "+Y");
  assert.equal(report.fit.intentionalContact, true);
  assert.equal(report.holes.length, 4);
  near(report.fit.minimumClearanceMM, 0.3);
  near(report.supports.maxBridgeMM, 15.22);
  near(report.solid.widthMM, 2);
  const [a, b] = report.results;
  assert.equal(check(a, "fit").status, "issue");
  assert.equal(check(b, "fit").status, "ok");
  assert.equal(check(a, "bridge").status, "ok");
  assert.equal(check(b, "bridge").status, "issue");
  assert.equal(check(a, "overhang").status, "unknown");
  assert.deepEqual(check(a, "bridge").witnessMM, report.supports.bridgeWitnessMM);
  for (const [i, hole] of report.holes.entries()) {
    assert.equal(hole.holeIndex, i);
    assert.equal(a.holes[i].sourceId, hole.sourceId);
    near(hole.diameterMM, 2);
    near(a.holes[i].predictedDiameterMM, 1.8);
    near(a.holes[i].predictedRadialClearanceMM, 0);
    near(b.holes[i].predictedRadialClearanceMM, 0.1);
    near(a.holes[i].minimumModelDiameterMM, 2.7);
    near(b.holes[i].minimumModelDiameterMM, 1.96);
  }
  assert.equal(report.differences.filter((d) => d.kind === "screw_fit").length, 4);
  assert.match(
    report.differences.find((d) => d.kind === "bridge").message,
    /15\.22 mm.*20 mm.*15\.22 mm.*5 mm/,
  );
  const reverse = value(await inspect({ ...input, profiles: ["resin", "fdm"] }));
  assert.deepEqual(reverse.results, [b, a]);
  const single = value(await inspect({ ...input, profiles: ["fdm"] }));
  assert.deepEqual(single.results, [a]);
  assert.deepEqual(single.differences, []);
  assert.deepEqual(report, value(await inspect(input)));
  assert.equal(layers.undoCount, history);
  assert.equal(api.revision, revision);
  assert.deepEqual(snapshot(), before);
});

test("calibration uses signed diameter offsets and independent coupon failure makes predicted fits unknown", async (t) => {
  const { input, inspect } = await fixture(t);
  // Synthetic readings exercise the calculation only.
  const first = {
    ...fdm,
    process: "other",
    name: "Test A",
    minClearanceMM: 0.04,
    coupon: { nominalDiameterMM: 2, measuredDiameterMM: 1.9 },
    validationCoupon: { nominalDiameterMM: 3, measuredDiameterMM: 2.87, toleranceMM: 0.03 },
  };
  const second = {
    ...first,
    name: "Test B",
    coupon: { nominalDiameterMM: 3, measuredDiameterMM: 3.1 },
  };
  const [a, b] = value(await inspect({ ...input, profiles: [first, second] })).results;
  near(a.effectiveHoleCompensationMM, 0.1);
  near(a.holes[0].predictedRadialClearanceMM, 0.05);
  near(check(a, "coupon").measured, 0.03);
  assert.equal(check(a, "coupon").status, "ok");
  assert.equal(check(a, "screw_fit").status, "ok");
  near(b.effectiveHoleCompensationMM, -0.1);
  near(b.holes[0].predictedRadialClearanceMM, 0.15);
  assert.equal(check(b, "coupon").status, "issue");
  assert.equal(check(b, "hole").status, "unknown");
  assert.equal(check(b, "screw_fit").status, "unknown");
  assert.match(check(b, "screw_fit").message, /exceeds tolerance/);
  assert.equal(check(b, "post_wall").status, "ok");
  assert.equal(fdm.holeCompensationMM, 0.2);
});

test("custom process thresholds identify small walls, voids and features while equality is accepted", async (t) => {
  const { input, inspect } = await fixture(t);
  const custom = {
    ...resin,
    process: "other",
    name: "Fine",
    minFeatureMM: 2,
    minWallMM: 2,
    minClearanceMM: 2,
    maxBridgeMM: 15.22,
  };
  const stricter = {
    ...custom,
    name: "Coarse",
    minFeatureMM: 2.5,
    minWallMM: 2.5,
    minClearanceMM: 2.5,
    maxBridgeMM: 0,
  };
  const report = value(await inspect({ id: input.id, profiles: [custom, stricter] }));
  for (const kind of ["gap", "feature", "wall", "post_wall", "bridge", "hole"]) {
    assert.equal(check(report.results[0], kind).status, "ok", kind);
    assert.equal(check(report.results[1], kind).status, "issue", kind);
  }
  assert.equal(report.fit, undefined);
  assert.equal(check(report.results[0], "screw_fit"), undefined);
  assert.equal(report.results[0].holes[0].predictedRadialClearanceMM, null);
});

test("build direction and overhang limits change the lid findings without rotating it", async (t) => {
  const { input, inspect, snapshot } = await fixture(t);
  const before = snapshot();
  const request = { id: input.otherId, profiles: [{ ...fdm, maxOverhangDeg: 90 }, resin] };
  const upright = value(await inspect(request)),
    flipped = value(await inspect({ ...request, buildAxis: "-Y" }));
  near(upright.supports.maxOverhangDeg, 90);
  assert.equal(check(upright.results[0], "overhang").status, "ok");
  assert.equal(check(upright.results[1], "overhang").status, "issue");
  assert.equal(flipped.supports.maxOverhangDeg, null);
  assert.equal(flipped.supports.maxBridgeMM, null);
  assert.deepEqual(snapshot(), before);
});

test("sparse sculpting stays independent and inspection never allocates a dense copy or a history entry", async (t) => {
  const { layers, inspect, api } = setup(t);
  const sparse = layers.create(64, true, "sparse");
  for (const x of [-0.65, 0.65]) {
    layers.beginStroke();
    assert.ok(layers.applyStrokeLocal({ x, y: 0, z: 0 }, 0.35, "add", 0.8, 1 / 60, 0.6, true));
    layers.finishStroke();
    while (layers.pendingChunks) layers.drainSparseMeshes();
  }
  const revision = api.revision,
    bytes = sparse.volume.residentBytes,
    count = layers.undoCount;
  const report = value(await inspect({ id: sparse.id, profiles: ["fdm"] }));
  assert.equal(report.components, 2);
  assert.equal(check(report.results[0], "components").status, "issue");
  assert.equal(report.results[0].belowResolution, true);
  assert.ok(report.gridSamples <= 99 ** 3);
  assert.equal(sparse.volume.residentBytes, bytes);
  assert.equal(sparse.volume.getDenseView(), undefined);
  assert.equal(api.revision, revision);
  assert.equal(layers.undoCount, count);
  layers.undo();
  while (layers.pendingChunks) layers.drainSparseMeshes();
  assert.equal(value(await inspect({ id: sparse.id, profiles: ["resin"] })).components, 1);
});

test("empty evidence, uncertainty and missing screw geometry never count as passing", async (t) => {
  const { layers, inspect } = setup(t);
  const empty = value(
    await inspect({ id: layers.project.activeLayerId, profiles: ["fdm"], screwDiameterMM: 2 }),
  );
  assert.ok(empty.results[0].checks.every((c) => c.status === "unknown"));
  const housing = await fixture(t);
  const fitted = value(
    await housing.inspect({ ...housing.input, profiles: [{ ...fdm, minClearanceMM: 0.3 }] }),
  );
  assert.equal(check(fitted.results[0], "fit").status, "unknown");
});

test("cancelled, stale and invalid requests fail closed", async (t) => {
  const { input, inspect, api, layers } = await fixture(t);
  const revision = api.revision;
  assert.equal((await inspect(input, { expectedRevision: "old" })).error.code, "revision_conflict");
  assert.equal((await inspect({ ...input, id: "unknown" })).error.code, "not_found");
  assert.equal((await inspect({ ...input, otherId: input.id })).error.code, "invalid_input");
  const controller = new AbortController();
  const cancelled = await inspect(input, {
    signal: controller.signal,
    onStageProgress: () => controller.abort(),
  });
  assert.equal(cancelled.error.code, "cancelled");
  assert.equal(api.revision, revision);
  const stale = await inspect(input, {
    onStageProgress: () => layers.renameNode(input.id, "Edited while inspecting"),
  });
  assert.equal(stale.error.code, "revision_conflict");
});

test("MCP accepts the same strict profile inputs and needs only read access", async (t) => {
  const { input, layers, api, inspect } = await fixture(t);
  const expectedRevision = api.revision;
  const request = {
    ...input,
    profiles: [
      "fdm",
      { ...resin, process: "other", coupon: { nominalDiameterMM: 3, measuredDiameterMM: 2.93 } },
    ],
  };
  assert.equal(isWrite(tool), false);
  const job = (query) => validateCall({ name: tool, args: { expectedRevision, ...query } });
  const fail = () => assert.fail("No scene write or activity receipt expected");
  const executor = agentExecutor(
    layers,
    () => false,
    () => false,
    fail,
    undefined,
    fail,
    () => true,
  );
  const response = await executor(
    { ...job(request), id: "read", deadline: Date.now() + 30000 },
    new AbortController().signal,
  );
  assert.deepEqual(value(response), value(await inspect(request)));
  assert.equal(api.revision, expectedRevision);
  for (const bad of [
    { profiles: [] },
    { profiles: ["resin", "fdm", "fdm"] },
    { profiles: ["unknown"] },
    { buildAxis: "xyz" },
    { screwDiameterMM: 0 },
    { apply: true },
    ...[
      { minWallMM: 0 },
      { minClearanceMM: 1001 },
      { minFeatureMM: "3" },
      { maxBridgeMM: -1 },
      { maxOverhangDeg: 91 },
      { holeCompensationMM: Infinity },
      { coupon: { nominalDiameterMM: 2 } },
      { coupon: { nominalDiameterMM: 2, measuredDiameterMM: 13 } },
      { validationCoupon: { nominalDiameterMM: 3, measuredDiameterMM: 2.9, toleranceMM: 0 } },
      { process: "magic" },
      { name: " " },
      { execute: true },
    ].map((patch) => ({ profiles: [{ ...fdm, ...patch }] })),
  ]) {
    const query = { ...input, ...bad };
    assert.throws(() => job(query));
    assert.equal((await inspect(query)).error.code, "invalid_input");
  }
  assert.deepEqual(manufacturingProfileSchema.parse(JSON.parse(JSON.stringify(fdm))), fdm);
});
