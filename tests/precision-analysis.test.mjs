import assert from "node:assert/strict";
import test from "node:test";
import { housingRecipe } from "../scripts/fixtures/intelligent-enclosure.mjs";
import { createHeadlessEditor } from "../scripts/headless-enclosure.mjs";
import { ModellingAPI } from "../work/test-build/modelling-api.mjs";
import { analysePrecision } from "../work/test-build/precision-analysis.mjs";
import { saveSculptProject } from "../work/test-build/project.mjs";

const near = (v, expected, tolerance = 1e-5) =>
  assert.ok(typeof v === "number" && Math.abs(v - expected) <= tolerance, `${v} != ${expected}`);
async function housing(t) {
  const { layers, api } = createHeadlessEditor();
  t.after(() => layers.dispose());
  layers.replaceComponentReferences([
    {
      id: "pcb",
      preset: "pi4",
      visible: true,
      positionMm: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: 1,
      opacity: 1,
    },
  ]);
  const made = await api.design(housingRecipe("pcb"), { expectedRevision: api.revision });
  assert.ok(made.ok, JSON.stringify(made.error));
  const { base: id, lid: otherId } = made.value.partIds;
  const pair = { type: "spatial.precision", id, otherId, scope: { kind: "lid" } };
  return { layers, api, pair, features: made.value.features };
}

test("Pi 4 lip and seat refinement agrees with both final encoded STLs and preserves history", async (t) => {
  const { layers, pair } = await housing(t);
  const readOnly = new ModellingAPI(layers, () => false);
  const expectedRevision = readOnly.revision;
  const before = saveSculptProject(layers.project);
  const count = layers.undoCount;
  const result = await readOnly.analyse({ ...pair, crossCheckSTL: true }, { expectedRevision });
  assert.ok(result.ok, JSON.stringify(result.error));
  const report = result.value;
  assert.equal(report.type, "spatial.precision");
  assert.equal(report.status, "measured");
  assert.equal(report.confidence, "high");
  assert.equal(report.clearanceViolation, false);
  assert.equal(report.intentionalContact, true);
  near(report.requestedClearanceMM, 0.3);
  near(report.minimumClearanceMM, 0.3, report.uncertaintyMM);
  assert.ok(report.uncertaintyMM > 0 && report.uncertaintyMM < 0.001);
  assert.deepEqual(
    report.crossCheckSTL.map((m) => m.id),
    [pair.id, pair.otherId],
  );
  assert.ok(report.crossCheckSTL.every((m) => m.triangles > 0 && m.stepMM > 0.3));
  assert.equal(report.measurements.filter((r) => r.kind === "seat").length, 4);
  assert.equal(report.measurements.filter((r) => r.kind === "clearance").length, 12);
  for (const r of report.measurements) {
    const expected = r.kind === "seat" ? 0 : 0.3;
    near(r.valueMM, expected, r.uncertaintyMM);
    near(r.meshMM, expected, 0.001);
    assert.ok(r.meshErrorMM < 0.001 && r.refinements > 0 && r.samples <= 4096);
  }
  assert.equal(readOnly.revision, expectedRevision);
  assert.equal(layers.undoCount, count);
  assert.deepEqual(saveSculptProject(layers.project), before);
});

test("coarse STL bore diameters that exceed tolerance lower measurement confidence", async (t) => {
  const {
    layers,
    pair: { type, id },
    features,
  } = await housing(t);
  const report = await analysePrecision(layers, {
    type,
    id,
    scope: { kind: "feature", sourceId: features[0].sourceIds[0] },
    toleranceMM: 0.001,
    crossCheckSTL: true,
  });
  assert.equal(report.status, "mesh_mismatch");
  assert.equal(report.confidence, "low");
  for (const r of report.measurements) {
    near(r.valueMM, 2);
    assert.ok(r.meshMM > 0 && r.meshMM < 2 - report.toleranceMM);
    near(r.meshErrorMM, 2 - r.meshMM);
    assert.ok(r.meshBoundaryErrorMM > report.toleranceMM);
  }
});

test("measured fit responds to side interference, seat penetration and lost mating evidence", async (t) => {
  const { layers, pair } = await housing(t);
  const pose = structuredClone(layers.project.layerStack.get(pair.otherId).transform);
  const check = async (x, y) => {
    layers.select(pair.otherId);
    const moved = structuredClone(pose);
    moved.position[0] += x / 100;
    moved.position[1] += y / 100;
    layers.setActiveTransform(moved);
    return analysePrecision(layers, pair);
  };
  const narrow = await check(0.1, 0);
  near(narrow.minimumClearanceMM, 0.2);
  assert.equal(narrow.clearanceViolation, true);
  assert.equal(narrow.sampledPenetration, false);
  const pushed = await check(0.4, 0);
  near(pushed.minimumClearanceMM, -0.1, pushed.uncertaintyMM);
  assert.equal(pushed.status, "violation");
  assert.equal(pushed.clearanceViolation, true);
  assert.equal(pushed.sampledPenetration, true);
  assert.equal(pushed.intentionalContact, true);
  const sunk = await check(0, -0.005);
  assert.equal(sunk.status, "violation");
  assert.equal(sunk.intentionalContact, false);
  const lifted = await check(0, 0.2);
  assert.equal(lifted.intentionalContact, false);
  assert.equal(lifted.clearanceViolation, false);
  const missing = await check(0, 20);
  assert.equal(missing.status, "insufficient_evidence");
  assert.equal(missing.confidence, "insufficient");
  assert.equal(missing.minimumClearanceMM, null);
  assert.equal(missing.clearanceViolation, null);
  assert.equal(missing.sampledPenetration, null);
});

test("individual face, region, post bores and USB opening resolve on the evaluated base", async (t) => {
  const {
    layers,
    pair: { type, id },
    features,
  } = await housing(t);
  const read = (scope, toleranceMM) => analysePrecision(layers, { type, id, scope, toleranceMM });
  const face = { kind: "face", face: "-Y" };
  const floor = await read(face);
  near(floor.measurements[0].valueMM, 3);
  assert.deepEqual(floor, await read(face));
  const precise = await read(face, 0.001);
  assert.ok(precise.uncertaintyMM < floor.uncertaintyMM);
  assert.ok(precise.measurements[0].refinements > floor.measurements[0].refinements);
  const region = { kind: "region", centreMM: [0, -15, 0], normal: [0, -1, 0], radiusMM: 5 };
  const patch = await read(region);
  assert.equal(patch.measurements.length, 5);
  for (const r of patch.measurements) near(r.valueMM, 3);
  const cavity = await read({ ...region, centreMM: [0, 0, 0] });
  assert.equal(cavity.status, "insufficient_evidence");
  const bore = await read({ kind: "feature", sourceId: features[0].sourceIds[0] });
  for (const r of bore.measurements) near(r.valueMM, 2);
  const usb = await read({ kind: "feature", sourceId: features[1].sourceIds[0] });
  near(usb.measurements[0].valueMM, 15.22);
  near(usb.measurements[1].valueMM, 17.4);
  const throughUsb = await read({ kind: "face", face: "+X" });
  assert.equal(throughUsb.measurements[0].valueMM, null);
});

test("station coordinates track scene recalibration after construction", async (t) => {
  const { layers, pair } = await housing(t);
  layers.display.precision.millimetresPerUnit *= 2;
  const report = await analysePrecision(layers, { ...pair, clearanceMM: 0.6 });
  near(report.minimumClearanceMM, 0.6);
  assert.equal(report.clearanceViolation, false);
  assert.equal(report.intentionalContact, true);
});

test("local refinement does not imply accuracy beyond sparse field spacing", async (t) => {
  const { layers } = createHeadlessEditor();
  t.after(() => layers.dispose());
  const { id, volume } = layers.create(64, false, "sparse");
  const report = await analysePrecision(layers, {
    type: "spatial.precision",
    id,
    scope: { kind: "face", face: "+Z" },
  });
  assert.equal(report.status, "insufficient_evidence");
  assert.equal(report.confidence, "low");
  assert.ok(report.uncertaintyMM >= volume.step * 100);
  near(report.measurements[0].valueMM, 170, 0.5);
  assert.equal(volume.getDenseView(), undefined);
});

test("invalid, incompatible, stale and cancelled precision probes fail closed", async (t) => {
  const { api, layers, pair } = await housing(t);
  const expectedRevision = api.revision;
  const run = (options = {}, signal) =>
    api.analyse({ ...pair, ...options }, { expectedRevision, signal });
  for (const invalid of [
    { otherId: pair.id },
    { otherId: undefined },
    { toleranceMM: 0 },
    { clearanceMM: -1 },
    { otherId: undefined, scope: { kind: "feature", sourceId: "missing" } },
    {
      otherId: undefined,
      scope: { kind: "region", centreMM: [0, 0, 0], normal: [0, 0, 0], radiusMM: 1 },
    },
    { scope: { kind: "face", face: "-Y" } },
  ])
    assert.equal((await run(invalid)).error.code, "invalid_input");
  const controller = new AbortController();
  const pending = run({}, controller.signal);
  controller.abort();
  assert.equal((await pending).error.code, "cancelled");
  const changed = run();
  layers.renameNode(pair.id, "Changed during read");
  assert.equal((await changed).error.code, "revision_conflict");
});
