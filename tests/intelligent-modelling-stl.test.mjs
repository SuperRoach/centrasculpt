import assert from "node:assert/strict";
import test from "node:test";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { ModellingAPI } from "../work/test-build/modelling-api.mjs";
import { openSculptProject } from "../work/test-build/project.mjs";
import { close, correctionFixture, value } from "./intelligent-modelling-fixture.mjs";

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
