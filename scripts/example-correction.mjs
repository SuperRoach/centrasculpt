// Run from the repository root with node scripts/example-correction.mjs.
// The explicit choice below applies only to this newly created Pi 4 example.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { housingRecipe } from "./fixtures/intelligent-enclosure.mjs";
import { createHeadlessEditor } from "./headless-enclosure.mjs";

const { exportPartSTL } = await import("../work/test-build/assembly-tools.mjs");
const { IndependentLayers } = await import("../work/test-build/independent-layers.mjs");
const { ModellingAPI } = await import("../work/test-build/modelling-api.mjs");
const { saveSculptProject, openSculptProject } = await import("../work/test-build/project.mjs");

async function value(request) {
  const result = await request;
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

const output = "work/phase-15/corrected";
const componentId = "pi4-board";
const housing = housingRecipe(componentId);
const { layers, api } = createHeadlessEditor();
const snapshot = () =>
  saveSculptProject(
    layers.project,
    layers.display.snapshot(layers.project.id, layers.project.layerStack.layers),
  );

try {
  const seed = layers.project.activeLayerId;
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
  const { partIds } = await value(api.design(housing, { expectedRevision: api.revision }));
  const { base: baseId, lid: lidId } = partIds;
  const lock = {
    type: "constrain-component",
    componentId,
    baseId,
    lidId,
    constraints: { centreXZ: true, gapMm: 5, minWallMm: 2.5 },
  };
  const built = await value(api.design(lock, { expectedRevision: api.revision }));
  layers.deleteObject(seed);
  layers.select(baseId);
  layers.project.name = "Corrected USB housing";
  const input = {
    baseId,
    lidId,
    componentId,
    featureId: "usb3",
    minWallMM: lock.constraints.minWallMm,
    minPostWallMM: 1.5,
    screwDiameterMM: 1.8,
    clearanceMM: 0.2,
  };
  const original = snapshot();
  const count = layers.undoCount;
  const expectedRevision = api.revision;
  const inspected = await value(api.inspectDesign(input, { expectedRevision }));
  const issue = inspected.issues.find((item) => item.kind === "undersized_bore");
  assert.equal(issue?.measuredMM, 2);
  assert.equal(issue.requiredMM, 2.2);
  const { candidates, rejected } = await value(api.suggestCorrections(input, { expectedRevision }));
  const options = { expectedRevision, crossCheckSTL: true };
  const candidateFor = (diameter) => {
    const candidate = candidates.find(
      (c) =>
        c.resolved.includes(issue.id) &&
        Math.abs(c.dimensionalChangeMM + issue.measuredMM - diameter) < 1e-6,
    );
    assert.ok(candidate, `Missing ${diameter} mm candidate`);
    return candidate.recipe;
  };
  const recipe = candidateFor(2.4);
  const before = await value(api.verifyCorrection(recipe, options));
  assert.equal(before.posts.source.screwPass, false);
  assert.equal(before.posts.mesh.screwPass, false);
  const trials = [];
  for (const diameterMM of [2.2, 2.3, 2.4]) {
    const { correction, verification } = await value(
      api.previewCorrection(candidateFor(diameterMM), options),
    );
    const { source, mesh } = verification.posts;
    assert.equal(source.pass, true);
    assert.ok(Math.abs(source.minimumBoreDiameterMM - diameterMM) < 1e-6);
    assert.equal(mesh.measuredSections, 64);
    assert.equal(mesh.screwPass, diameterMM === 2.4);
    assert.equal(verification.status, diameterMM === 2.4 ? "verified" : "mesh_mismatch");
    trials.push({ diameterMM, correction, verification });
  }
  assert.equal(api.revision, expectedRevision);
  assert.equal(layers.undoCount, count);
  assert.deepEqual(snapshot(), original);

  // Approve exactly the inspected 2.4 mm variant on this fixture, only after
  // every sampled post passes both shank clearance and remaining wall checks.
  const selected = trials.find((t) => t.diameterMM === 2.4);
  assert.deepEqual(selected.correction.recipe, recipe);
  assert.equal(selected.verification.posts.posts.length, 4);
  assert.ok(selected.verification.posts.posts.every((p) => p.source.pass && p.mesh.pass));
  const applied = await value(api.applyCorrection(recipe, { expectedRevision }));
  assert.equal(applied.verification.status, "verified");
  assert.equal(layers.undoCount, count + 1);
  const inspect = () => api.enclosure.inspect(baseId, lidId);
  const corrected = inspect();
  const bore = () =>
    inspect().features.find((f) => f.definition.kind === "mounting").definition.boreDiameterMm;
  const history = [bore()];
  layers.undo();
  assert.equal(layers.undoCount, count);
  assert.deepEqual(inspect().features, built.features);
  history.push(bore());
  layers.undo(true);
  assert.equal(layers.undoCount, count + 1);
  assert.deepEqual(inspect().features, corrected.features);
  history.push(bore());
  assert.deepEqual(history, [2.4, 2, 2.4]);

  const archive = snapshot();
  const reopened = new IndependentLayers(openSculptProject(archive));
  try {
    const read = new ModellingAPI(reopened, () => false);
    const state = read.enclosure.inspect(baseId, lidId);
    assert.deepEqual(state.features, corrected.features);
    assert.deepEqual(state.constraints, corrected.constraints);
    const verified = await value(
      read.verifyCorrection(recipe, { expectedRevision: read.revision, crossCheckSTL: true }),
    );
    assert.equal(verified.status, "verified");
    assert.deepEqual(verified.posts, selected.verification.posts);
    await mkdir(output, { recursive: true });
    const files = [];
    for (const [role, id] of Object.entries(partIds)) {
      const { data, report } = await exportPartSTL(reopened, id, undefined, "fast");
      assert.deepEqual(report.blocking, []);
      assert.equal(report.components, 1);
      assert.equal(report.boundaryEdges, 0);
      if (role === "base") assert.equal(report.triangles, verified.posts.triangles);
      const file = `${role}.stl`;
      await writeFile(`${output}/${file}`, new Uint8Array(data));
      files.push({
        file,
        bytes: data.byteLength,
        triangles: report.triangles,
        dimensionsMM: report.dimensions,
        stepMM: report.effectiveResolutionMM,
        warnings: report.warnings,
      });
    }
    await writeFile(`${output}/USB-housing.form`, new Uint8Array(archive));
    const evidence = {
      housing,
      lock,
      solved: built.constraintReport,
      input,
      inspected,
      before,
      candidates,
      rejected,
      trials,
      approved: recipe,
      applied: applied.verification,
      boreAfterApplyUndoRedoMM: history,
      verified,
      files,
    };
    await writeFile(`${output}/evidence.json`, JSON.stringify(evidence, null, 2));
    console.table(
      [{ diameterMM: 2, verification: before }, ...trials].map(({ diameterMM, verification }) => ({
        diameterMM,
        modelRadialMM: verification.posts.source.minimumRadialClearanceMM,
        meshRadialMM: verification.posts.mesh.minimumRadialClearanceMM,
        meshWallMM: verification.posts.mesh.minimumPostWallMM,
        status: verification.status,
      })),
    );
    console.log({ output, boreAfterApplyUndoRedoMM: history, reopened: verified.status });
  } finally {
    reopened.dispose();
  }
} finally {
  layers.dispose();
}
