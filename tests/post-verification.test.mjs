import assert from "node:assert/strict";
import test from "node:test";
import { housingRecipe } from "../scripts/fixtures/intelligent-enclosure.mjs";
import { createHeadlessEditor } from "../scripts/headless-enclosure.mjs";
import { verifyPosts } from "../work/test-build/post-verification.mjs";
import { saveSculptProject } from "../work/test-build/project.mjs";

function near(value, expected, tolerance = 1e-6) {
  assert.ok(
    typeof value === "number" && Math.abs(value - expected) < tolerance,
    `${value} != ${expected}`,
  );
}
async function fixture(t, boreDiameterMm, constrained = true) {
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
  const apply = async (request) => {
    const result = await api.design(request, { expectedRevision: api.revision });
    assert.ok(result.ok, JSON.stringify(result.error));
    return result.value;
  };
  const recipe = housingRecipe(componentId);
  recipe.mounting.boreDiameterMm = boreDiameterMm;
  const made = await apply(recipe);
  const { base: baseId, lid: lidId } = made.partIds;
  if (constrained)
    await apply({
      type: "constrain-component",
      componentId,
      baseId,
      lidId,
      constraints: { centreXZ: true, gapMm: 5, minWallMm: 2.5 },
    });
  const input = { baseId, componentId, screwDiameterMM: 1.8, clearanceMM: 0.2, minPostWallMM: 1.5 };
  const ids = made.features.find((f) => f.definition.kind === "mounting").sourceIds;
  return { layers, api, input, ids };
}

test("four linked Pi 4 post profiles follow the centred board and reject narrow bores or thin walls", async (t) => {
  const { layers, input, ids } = await fixture(t, 2);
  const report = await verifyPosts(layers, input, false);
  assert.deepEqual(report, await verifyPosts(layers, input, false));
  assert.equal(report.mesh, null);
  assert.equal(report.source.pass, false);
  assert.equal(report.source.screwPass, false);
  assert.equal(report.source.wallPass, true);
  assert.equal(report.source.measuredSections, 64);
  assert.equal(report.source.expectedSections, 64);
  assert.equal(report.posts.length, 4);
  near(report.posts[0].centreMM[0], -40.55);
  near(report.posts[0].centreMM[1], -11);
  for (const [i, post] of report.posts.entries()) {
    assert.equal(post.holeIndex, i);
    assert.equal(post.sourceId, ids[2 * i]);
    near(post.source.minimumRadialClearanceMM, 0.1);
    near(post.source.minimumBoreDiameterMM, 2);
    near(post.source.minimumPostWallMM, 2);
    assert.equal(post.source.measuredSections, 16);
    assert.equal(post.mesh, null);
  }
  const thin = await verifyPosts(
    layers,
    { ...input, minPostWallMM: 2.1, screwDiameterMM: 1.4 },
    false,
  );
  assert.equal(thin.source.screwPass, true);
  assert.equal(thin.source.wallPass, false);
  assert.equal(thin.source.pass, false);
});

test("exact nominal radial clearance passes on the evaluated model and missing screw size stays unknown", async (t) => {
  const { layers, input } = await fixture(t, 2.2);
  const exact = await verifyPosts(layers, input, false);
  near(exact.source.minimumRadialClearanceMM, 0.2);
  assert.equal(exact.source.pass, true);
  const unknown = await verifyPosts(layers, { ...input, screwDiameterMM: undefined }, false);
  assert.equal(unknown.source.screwPass, null);
  assert.equal(unknown.source.pass, null);
  assert.equal(unknown.source.minimumRadialClearanceMM, null);
  assert.equal(unknown.source.wallPass, true);
});

test("an adequate STL diameter can still fail radial clearance on the board's actual hole axis", async (t) => {
  const { layers, api, input } = await fixture(t, 2.3);
  const snapshot = () =>
    saveSculptProject(
      layers.project,
      layers.display.snapshot(layers.project.id, layers.project.layerStack.layers),
    );
  const before = snapshot();
  const count = layers.undoCount,
    revision = api.revision;
  const report = await verifyPosts(layers, input, true);
  assert.equal(report.source.pass, true);
  near(report.source.minimumRadialClearanceMM, 0.25);
  assert.ok(report.mesh, report.warnings.join(" "));
  assert.equal(report.mesh.measuredSections, 64);
  assert.equal(report.mesh.pass, false);
  assert.equal(report.mesh.screwPass, false);
  assert.equal(report.mesh.wallPass, true);
  assert.ok(report.mesh.minimumBoreDiameterMM > 2.2);
  assert.ok(report.mesh.minimumRadialClearanceMM < 0.2);
  assert.ok(report.posts.some((p) => p.mesh.screwPass === false));
  assert.ok(report.triangles > 0 && report.meshStepMM > 0);
  assert.equal(layers.undoCount, count);
  assert.equal(api.revision, revision);
  assert.deepEqual(snapshot(), before);
});

test("2.4 mm bore clears a 1.8 mm shank in all four sampled STL posts with the requested wall", async (t) => {
  const { layers, input } = await fixture(t, 2.4);
  const report = await verifyPosts(layers, input, true);
  assert.equal(report.source.pass, true);
  assert.equal(report.mesh?.pass, true, report.warnings.join(" "));
  near(report.mesh.minimumRadialClearanceMM, 0.238, 0.002);
  near(report.mesh.minimumPostWallMM, 1.792, 0.002);
  for (const post of report.posts) {
    assert.equal(post.mesh.measuredSections, 16);
    assert.equal(post.mesh.pass, true);
    assert.ok(post.mesh.minimumRadialClearanceMM >= input.clearanceMM);
    assert.ok(post.mesh.minimumPostWallMM >= input.minPostWallMM);
  }
});

test("a displaced live bore cutter changes the measured shank clearance and both post walls", async (t) => {
  const { layers, input, ids } = await fixture(t, 2.4, false);
  const [post, cutter] = ids;
  layers.select(cutter);
  const moved = structuredClone(layers.project.layerStack.get(cutter).transform);
  moved.position[0] += 0.0015;
  layers.setActiveTransform(moved);
  const report = await verifyPosts(layers, input, false);
  assert.equal(report.source.pass, false);
  assert.equal(report.posts[0].source.screwPass, false);
  assert.ok(report.posts.slice(1).every((p) => p.source.pass));
  near(report.source.minimumRadialClearanceMM, 0.15);
  near(report.source.minimumPostWallMM, 1.65);
  assert.ok(report.source.minimumBoreDiameterMM > 2.2);
  const modifiers = structuredClone(layers.project.layerStack.get(post).booleanModifiers);
  modifiers[0].enabled = false;
  layers.setBooleanModifiers(post, modifiers);
  const missing = await verifyPosts(layers, input, false);
  assert.equal(missing.source.pass, null);
  assert.equal(missing.source.measuredSections, 48);
  assert.equal(missing.posts[0].source.minimumBoreDiameterMM, null);
});

test("stale links, invalid numbers, cancellation and revision changes cannot produce a pass", async (t) => {
  const { layers, input } = await fixture(t, 2.4, false);
  await assert.rejects(verifyPosts(layers, { ...input, clearanceMM: NaN }, false));
  await assert.rejects(verifyPosts(layers, { ...input, screwDiameterMM: 0 }, false));
  const controller = new AbortController();
  const pending = verifyPosts(layers, input, true, controller.signal);
  controller.abort();
  await assert.rejects(pending, /cancelled/);
  const changed = verifyPosts(layers, input, false);
  layers.renameNode(input.baseId, "Changed during post verification");
  await assert.rejects(changed, /changed/);
  const [prior] = layers.display.components;
  layers.replaceComponentReferences([{ ...prior, gapMm: prior.gapMm + 1 }]);
  const stale = await verifyPosts(layers, input, true);
  assert.equal(stale.source.pass, null);
  assert.equal(stale.source.measuredSections, 0);
  assert.equal(stale.mesh, null);
  assert.match(stale.warnings[0], /refit/);
});
