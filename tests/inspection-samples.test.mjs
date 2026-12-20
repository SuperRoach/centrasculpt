import assert from "node:assert/strict";
import test from "node:test";
import { housingRecipe } from "../scripts/fixtures/intelligent-enclosure.mjs";
import { createHeadlessEditor } from "../scripts/headless-enclosure.mjs";
import { inspectSamples } from "../work/test-build/inspection-samples.mjs";
import { newId } from "../work/test-build/layers.mjs";
import { ModellingAPI } from "../work/test-build/modelling-api.mjs";
import { saveSculptProject } from "../work/test-build/project.mjs";
import { identityTransform } from "../work/test-build/transform.mjs";

const near = (a, b, tolerance = 0.001) =>
  assert(Math.abs(a - b) < tolerance, `${a} and ${b} differ`);
const request = (id, patch) => ({
  type: "visual",
  mode: "thickness",
  thresholdMM: 1.25,
  id,
  ...patch,
});

function setup(t) {
  const { layers, api } = createHeadlessEditor();
  t.after(() => layers.dispose());
  layers.display.precision.millimetresPerUnit = 200;
  const box = ([w, h, d], x = 0, rotation = 0) =>
    layers.regeneratePrimitive(
      { kind: "box", width: w / 200, height: h / 200, depth: d / 200 },
      undefined,
      undefined,
      { ...identityTransform(), position: [x / 200, 0, 0], rotation: [0, 0, rotation] },
    );
  const inspect = (id, patch) => inspectSamples(layers, request(id, patch));
  return { layers, api, box, inspect };
}

test("visual thickness returns deterministic calibrated witnesses on rotated surfaces in read-only mode", async (t) => {
  const { layers, box, inspect } = setup(t);
  const { id } = await box([7, 1, 5], 12, Math.PI / 6);
  const api = new ModellingAPI(layers, () => false);
  const before = saveSculptProject(layers.project);
  const count = layers.undoCount,
    expectedRevision = api.revision;
  const report = await inspect(id);
  const result = await api.analyse(request(id), { expectedRevision });
  assert.ok(result.ok, JSON.stringify(result.error));
  assert.deepEqual(result.value, report);
  assert.equal(report.type, "visual");
  assert.equal(report.units, "mm");
  assert.equal(report.approximate, true);
  assert.equal(report.samples.length, 1280);
  assert.ok(Buffer.byteLength(JSON.stringify(result)) < 524288);
  near(report.minimumMM, 1);
  assert.ok(report.belowCount > 0);
  assert.equal(report.belowCount, report.samples.filter((s) => s.status === "below").length);
  assert.ok(report.samples.some((s) => s.status === "ok"));
  for (const sample of report.samples.filter((s) => s.status === "below")) {
    near(sample.valueMM, 1);
    assert.ok(sample.pointMM[0] > 8 && sample.pointMM[0] < 16);
    near(Math.abs(sample.normal[0]), 0.5);
    near(Math.abs(sample.normal[1]), Math.sqrt(3) / 2);
    for (const [i, p] of sample.pointMM.entries()) near(p - sample.oppositeMM[i], sample.normal[i]);
  }
  assert.equal(api.revision, expectedRevision);
  assert.equal(layers.undoCount, count);
  assert.deepEqual(saveSculptProject(layers.project), before);
});

test("clearance maps distinguish a measured gap, touching, penetration and a fully enclosed object", async (t) => {
  const { box, inspect } = setup(t);
  const { id } = await box([4, 6, 3]);
  const clearance = (otherId, thresholdMM = 1.25) =>
    inspect(id, { mode: "clearance", otherId, thresholdMM });
  const gap = await box([4, 6, 3], 5);
  const report = await clearance(gap.id);
  near(report.minimumMM, 1);
  assert.equal(report.collisionCount, 0);
  assert.ok(
    report.samples.some(
      (s) =>
        s.status === "below" &&
        Math.abs(s.pointMM[0] - 2) < 1e-6 &&
        Math.abs(s.oppositeMM[0] - 3) < 1e-6,
    ),
  );
  assert.ok(report.samples.some((s) => s.status === "ok"));
  assert.equal((await clearance(gap.id, 1)).belowCount, 0);
  const contact = await clearance((await box([4, 6, 3], 4)).id);
  near(contact.minimumMM, 0);
  assert.equal(contact.collisionCount, 0);
  assert.ok(contact.belowCount > 0);
  const overlap = await clearance((await box([4, 6, 3], 3)).id, 0);
  assert.equal(overlap.minimumMM, 0);
  assert.ok(overlap.collisionCount > 0);
  assert.equal(overlap.belowCount, 0);
  const nested = await clearance((await box([1, 1, 1])).id);
  assert.ok(nested.collisionCount > 0);
  for (const sample of nested.samples.filter((s) => s.status === "collision")) {
    assert.ok(sample.pointMM.every((v) => Math.abs(v) < 0.5));
    assert.equal(sample.valueMM, 0);
  }
});

test("paired section samples separate both solids and their intersection within primary bounds", async (t) => {
  const { box, inspect } = setup(t);
  const { id } = await box([8, 8, 4], 0, Math.PI / 4);
  const other = await box([4, 10, 5], 3);
  const report = await inspect(id, {
    mode: "section",
    axis: "z",
    position: 0.75,
    otherId: other.id,
  });
  assert.deepEqual(report.plane, { axis: "z", coordinateMM: 1 });
  near(report.spacingMM, (8 * Math.sqrt(2)) / 44);
  assert.equal(report.minimumMM, null);
  assert.ok(report.samples.length <= 44 ** 2);
  assert.ok(Buffer.byteLength(JSON.stringify(report)) < 524288);
  assert.deepEqual(
    new Set(report.samples.map((s) => s.status)),
    new Set(["solid", "other", "collision"]),
  );
  assert.equal(
    report.collisionCount,
    report.samples.filter((s) => s.status === "collision").length,
  );
  for (const {
    pointMM: [x, y, z],
    normal,
    valueMM,
    status,
  } of report.samples) {
    assert.equal(z, 1);
    assert.deepEqual(normal, [0, 0, 1]);
    assert.equal(valueMM, null);
    const primary = Math.abs(x) + Math.abs(y) < 4 * Math.sqrt(2) - 1e-7;
    const secondary = x > 1 && x < 5 && Math.abs(y) < 5;
    assert.equal(primary, status !== "other");
    assert.equal(secondary, status !== "solid");
  }
});

test("Pi 4 USB enclosure section leaves the cavity open and measures opposite shell faces without editing", async (t) => {
  const { layers, api, inspect } = setup(t);
  layers.replaceComponentReferences([
    {
      id: "board",
      preset: "pi4",
      visible: true,
      scale: 1,
      opacity: 1,
      positionMm: [0, 0, 0],
      rotation: [0, 0, 0],
    },
  ]);
  const made = await api.design(housingRecipe("board"), { expectedRevision: api.revision });
  assert.ok(made.ok, JSON.stringify(made.error));
  const { base } = made.value.partIds;
  const snapshot = () =>
    saveSculptProject(
      layers.project,
      layers.display.snapshot(layers.project.id, layers.project.layerStack.layers),
    );
  const before = snapshot(),
    revision = api.revision,
    count = layers.undoCount;
  const section = await inspect(base, { mode: "section" });
  assert.equal(section.plane.axis, "y");
  assert.equal(section.position, 0.5);
  assert.ok(section.samples.length > 0);
  const { min, max } = section.boundsMM;
  near(section.plane.coordinateMM, (min[1] + max[1]) / 2);
  for (const {
    pointMM: [x, y, z],
  } of section.samples) {
    near(y, section.plane.coordinateMM);
    assert.ok(Math.abs(x - (min[0] + max[0]) / 2) > 45 || Math.abs(z - (min[2] + max[2]) / 2) > 27);
  }
  // The USB opening interrupts the right side, leaving the opposite wall intact.
  const side = section.samples.filter(({ pointMM: [, , z] }) => Math.abs(z) < 6);
  assert.ok(side.length > 0);
  assert.ok(side.every(({ pointMM: [x] }) => x < -50));
  const walls = await inspect(base, { thresholdMM: 3.25 });
  near(walls.minimumMM, 2); // 6 mm mounting posts around 2 mm bores
  assert.ok(walls.samples.some((s) => s.status === "below" && Math.abs(s.valueMM - 3) < 0.001));
  assert.ok(walls.samples.some((s) => s.status === "ok"));
  assert.equal(api.revision, revision);
  assert.equal(layers.undoCount, count);
  assert.deepEqual(snapshot(), before);
});

test("empty and unresolved geometry remain unknown, sparse sampling retains the voxel floor without allocating pages", async (t) => {
  const { layers, box, inspect } = setup(t);
  const empty = layers.project.activeLayerId;
  const report = await inspect(empty);
  assert.equal(report.minimumMM, null);
  assert.deepEqual(report.samples, []);
  assert.match(report.warnings.join(), /unknown/);
  const { id } = await box([4, 6, 3]);
  const gap = await inspect(id, { mode: "clearance", otherId: empty });
  assert.equal(gap.minimumMM, null);
  assert.equal(gap.unknownCount, gap.samples.length);
  assert.ok(gap.unknownCount > 0);
  const outer = await box([4, 6, 3], 8);
  const cutter = await box([4, 6, 3], 8);
  layers.setBooleanModifiers(outer.id, [
    { id: newId(), sourceId: cutter.id, operation: "difference", enabled: true },
  ]);
  const cancelledSolid = await inspect(id, { mode: "clearance", otherId: outer.id });
  assert.equal(cancelledSolid.minimumMM, null);
  assert.equal(cancelledSolid.unknownCount, cancelledSolid.samples.length);
  // Adding a separate solid makes the pair search possible, but its closest
  // projection still lands on the absent face. Only real surfaces qualify.
  const island = await box([4, 6, 3], 16);
  layers.setBooleanModifiers(outer.id, [
    { id: newId(), sourceId: cutter.id, operation: "difference", enabled: true },
    { id: newId(), sourceId: island.id, operation: "union", enabled: true },
  ]);
  const remaining = await inspect(outer.id, { mode: "clearance", otherId: id });
  near(remaining.minimumMM, 12);
  const api = new ModellingAPI(layers);
  const pair = await api.analyse(
    { type: "spatial.pair", id, otherId: outer.id },
    { expectedRevision: api.revision },
  );
  assert(pair.ok);
  near(pair.value.minimumSeparationMM, 12);
  const sparse = layers.create(64, true, "sparse");
  layers.beginStroke();
  assert(layers.applyStrokeLocal({ x: 0, y: 0, z: 0 }, 0.35, "add", 0.8, 1 / 60, 0.6, true));
  layers.finishStroke();
  while (layers.pendingChunks) layers.drainSparseMeshes();
  const bytes = sparse.volume.residentBytes;
  const clay = await inspect(sparse.id);
  assert.ok(clay.samples.some((s) => s.valueMM > 0));
  near(clay.effectiveResolutionMM, sparse.volume.step * 200);
  assert.match(clay.warnings.join(), /below the effective/);
  assert.equal(sparse.volume.residentBytes, bytes);
  assert.equal(sparse.volume.getDenseView(), undefined);
});

test("visual inspections reject invalid requests, hidden geometry and stale or cancelled work", async (t) => {
  const { layers, api, box, inspect } = setup(t);
  const { id } = await box([10, 10, 10]);
  for (const patch of [
    { mode: "distance" },
    { thresholdMM: NaN },
    { thresholdMM: -1 },
    { thresholdMM: 1001 },
    { mode: "clearance" },
    { mode: "clearance", otherId: id },
    { otherId: id },
    { axis: "z" },
    { mode: "section", position: 1.1 },
    { mode: "section", axis: "w" },
    { mode: "section", otherId: id },
    { apply: true },
  ])
    await assert.rejects(inspect(id, patch));
  const controller = new AbortController();
  const expectedRevision = api.revision;
  const aborted = api.analyse(request(id), {
    expectedRevision,
    signal: controller.signal,
    onStageProgress: () => controller.abort(),
  });
  assert.equal((await aborted).error.code, "cancelled");
  assert.equal(api.revision, expectedRevision);
  const stale = inspect(id, { mode: "section" });
  layers.setFlag(id, "visible", false);
  await assert.rejects(stale, /source changed/);
  await assert.rejects(inspect(id), /Show/);
  const other = await box([5, 5, 5]);
  await assert.rejects(inspect(other.id, { mode: "clearance", otherId: id }), /Show/);
});
