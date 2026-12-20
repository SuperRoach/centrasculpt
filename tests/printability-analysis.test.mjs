import assert from "node:assert/strict";
import test from "node:test";
import { housingRecipe } from "../scripts/fixtures/intelligent-enclosure.mjs";
import { createHeadlessEditor } from "../scripts/headless-enclosure.mjs";
import { newId } from "../work/test-build/layers.mjs";
import { ModellingAPI } from "../work/test-build/modelling-api.mjs";
import { inspectPrintability } from "../work/test-build/printability-analysis.mjs";
import { saveSculptProject } from "../work/test-build/project.mjs";
import { identityTransform } from "../work/test-build/transform.mjs";

const thresholds = { minWallMM: 1.25, minFeatureMM: 1.5, minClearanceMM: 1.75 };
const near = (a, b, tolerance = 0.01) =>
  assert(Math.abs(a - b) < tolerance, `${a} and ${b} differ`);
function setup(t) {
  const { layers } = createHeadlessEditor();
  t.after(() => layers.dispose());
  layers.display.precision.millimetresPerUnit = 200;
  const api = new ModellingAPI(layers, () => false);
  const box = ([w, h, d], x = 0, rotation = 0) =>
    layers.regeneratePrimitive(
      { kind: "box", width: w / 200, height: h / 200, depth: d / 200 },
      undefined,
      undefined,
      { ...identityTransform(), position: [x / 200, 0, 0], rotation: [0, 0, rotation] },
    );
  const inspect = (id, overrides = {}) =>
    inspectPrintability(layers, { id, ...thresholds, ...overrides });
  return { layers, api, box, inspect };
}

test("printability measures a rotated thin wall normal to the faces in calibrated mm and never edits", async (t) => {
  const { layers, api, box, inspect } = setup(t);
  const { id } = await box([7, 1, 5], 12, Math.PI / 6);
  const expectedRevision = api.revision;
  const before = saveSculptProject(layers.project);
  const history = layers.undoCount;
  const report = await inspect(id);
  assert.equal(report.units, "mm");
  assert.equal(report.approximate, true);
  assert.equal(report.components, 1);
  assert.equal(report.belowResolution, false);
  assert.equal(report.minimumGapMM, null);
  near(report.minimumWallMM, 1);
  assert.deepEqual(
    report.issues.map(({ kind }) => kind),
    ["thin_wall", "small_feature"],
  );
  const wall = report.issues[0].section;
  assert.equal(wall.material, "solid");
  assert.ok(wall.startMM[0] > 8 && wall.endMM[0] < 16);
  const result = await api.analyse(
    { type: "printability", id, ...thresholds },
    { expectedRevision },
  );
  assert.ok(result.ok, JSON.stringify(result.error));
  assert.deepEqual(result.value, { ...report, type: "printability" });
  assert.equal(api.revision, expectedRevision);
  assert.equal(layers.undoCount, history);
  assert.deepEqual(saveSculptProject(layers.project), before);
});

test("a Boolean void is a small feature with opposing walls, not another disconnected body", async (t) => {
  const { layers, box, inspect } = setup(t);
  const outer = await box([12, 8, 6]);
  const cavity = await box([1, 4, 4]);
  layers.setBooleanModifiers(outer.id, [
    { id: newId(), sourceId: cavity.id, operation: "difference", enabled: true },
  ]);
  layers.setAssemblyPart(outer.id, { clearanceMM: 0.5 });
  layers.reparent(cavity.id, outer.id);
  const report = await inspect(outer.id, { minWallMM: 0.75 });
  assert.equal(report.components, 1);
  near(report.minimumWallMM, 1);
  near(report.minimumFeatureMM, 1);
  near(report.minimumGapMM, 1);
  assert.deepEqual(
    report.issues.map(({ kind }) => kind),
    ["small_feature", "insufficient_clearance"],
  );
  assert.equal(report.issues[1].section.material, "void");
  const pass = await inspect(outer.id, { minFeatureMM: 0.5, minClearanceMM: 0.5, minWallMM: 0.5 });
  assert.deepEqual(pass.issues, []);
});

test("screening separates an external clearance violation from disconnected geometry inside a Boolean union", async (t) => {
  const { layers, box, inspect } = setup(t);
  const left = await box([4, 6, 3]);
  const right = await box([4, 6, 3], 5);
  const pair = await inspect(left.id, { otherId: right.id });
  assert.equal(pair.fit.relation, "separated");
  near(pair.fit.minimumSeparationMM, 1);
  assert.equal(pair.components, 1);
  assert.equal(pair.minimumGapMM, null);
  assert.equal(pair.issues[0].kind, "insufficient_clearance");
  assert.equal(pair.issues[0].otherId, right.id);
  assert.match(pair.warnings.join(), /clearance to the other object/);
  layers.setBooleanModifiers(left.id, [
    { id: newId(), sourceId: right.id, operation: "union", enabled: true },
  ]);
  const report = await inspect(left.id);
  assert.equal(report.components, 2);
  near(report.minimumGapMM, 1);
  const disconnected = report.issues.find(({ kind }) => kind === "disconnected_geometry");
  assert.equal(disconnected.components, 2);
  assert.equal(disconnected.firstSamplesMM.length, 2);
  assert.ok(
    report.issues.some(
      (issue) => issue.kind === "insufficient_clearance" && issue.section.material === "void",
    ),
  );
});

test("sparse analysis reports two clay islands and the voxel limit without allocating pages", async (t) => {
  const { layers, inspect } = setup(t);
  const sparse = layers.create(64, true, "sparse");
  for (const x of [-0.65, 0.65]) {
    layers.beginStroke();
    assert(layers.applyStrokeLocal({ x, y: 0, z: 0 }, 0.35, "add", 0.8, 1 / 60, 0.6, true));
    layers.finishStroke();
    while (layers.pendingChunks) layers.drainSparseMeshes();
  }
  const bytes = sparse.volume.residentBytes;
  const report = await inspect(sparse.id);
  assert.equal(report.components, 2);
  assert.ok(report.gridSamples <= 99 ** 3);
  assert.ok(report.effectiveResolutionMM > report.gridSpacingMM);
  near(report.effectiveResolutionMM, sparse.volume.step * 200);
  assert.equal(report.belowResolution, true);
  assert.match(report.warnings.join(), /below the effective/);
  assert.equal(sparse.volume.residentBytes, bytes);
  assert.equal(sparse.volume.getDenseView(), undefined);
});

test("empty samples remain unknown and invalid thresholds are refused", async (t) => {
  const { layers, inspect } = setup(t);
  const id = layers.project.activeLayerId;
  const report = await inspect(id);
  assert.equal(report.components, 0);
  assert.equal(report.minimumWallMM, null);
  assert.equal(report.minimumGapMM, null);
  assert.equal(report.minimumFeatureMM, null);
  assert.match(report.warnings.join(), /unknown/);
  for (const patch of [
    { minWallMM: 0 },
    { minWallMM: NaN },
    { minFeatureMM: Infinity },
    { minFeatureMM: "2" },
    { minClearanceMM: 1001 },
  ])
    await assert.rejects(inspect(id, patch), /positive thresholds/);
  await assert.rejects(inspect(id, { otherId: id }), /different/);
});

test("in-flight cancellation and changes during printability inspection never return a stale report", async (t) => {
  const { layers, api, box } = setup(t);
  const { id } = await box([10, 10, 10]);
  const request = { type: "printability", id, ...thresholds };
  const controller = new AbortController();
  const expectedRevision = api.revision;
  const aborted = api.analyse(request, { expectedRevision, signal: controller.signal });
  controller.abort();
  assert.equal((await aborted).error.code, "cancelled");
  assert.equal(api.revision, expectedRevision);
  const stale = api.analyse(request, { expectedRevision });
  layers.renameNode(id, "Changed");
  assert.equal((await stale).error.code, "revision_conflict");
});

test("rounded enclosure walls and bored mounting posts are measured without grazing-edge warnings", async (t) => {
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
  const shell = await api.design(housingRecipe("pi4"), { expectedRevision: api.revision });
  assert.ok(shell.ok, JSON.stringify(shell.error));
  const { base, lid } = shell.value.partIds;
  const lidReport = await inspectPrintability(layers, {
    id: lid,
    minWallMM: 3,
    minFeatureMM: 3,
    minClearanceMM: 0.5,
  });
  near(lidReport.minimumWallMM, 3);
  assert.deepEqual(lidReport.issues, []);
  const report = await inspectPrintability(layers, {
    id: base,
    minWallMM: 2.5,
    minFeatureMM: 2.5,
    minClearanceMM: 2.5,
  });
  assert.equal(report.components, 1);
  near(report.minimumWallMM, 2);
  near(report.minimumGapMM, 2);
  assert.deepEqual(
    report.issues.map(({ kind }) => kind),
    ["thin_wall", "small_feature", "insufficient_clearance"],
  );
});
