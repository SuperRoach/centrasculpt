import assert from "node:assert/strict";
import test from "node:test";
import { housingRecipe } from "../scripts/fixtures/intelligent-enclosure.mjs";
import { createHeadlessEditor } from "../scripts/headless-enclosure.mjs";
import { measureManufacturingFit } from "../work/test-build/manufacturing-fit.mjs";
import { saveSculptProject } from "../work/test-build/project.mjs";
import { identityTransform } from "../work/test-build/transform.mjs";

const near = (actual, expected, tolerance = 1e-6) =>
  assert.ok(
    typeof actual === "number" && Math.abs(actual - expected) <= tolerance,
    `${actual} != ${expected}`,
  );

async function housing(t) {
  const { layers, api } = createHeadlessEditor();
  t.after(() => layers.dispose());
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
  const made = await api.design(housingRecipe("pcb"), { expectedRevision: api.revision });
  assert.ok(made.ok, JSON.stringify(made.error));
  const { base: id, lid: otherId } = made.value.partIds;
  const input = { id, otherId, screwDiameterMM: 1.8 };
  return { layers, input, sourceIds: made.value.features[0].sourceIds, api };
}

test("manufacturing evidence separates lid seating from clearance and measures four linked PCB bores without edits", async (t) => {
  const { layers, input, sourceIds, api } = await housing(t);
  const snapshot = () =>
    saveSculptProject(
      layers.project,
      layers.display.snapshot(layers.project.id, layers.project.layerStack.layers),
    );
  const before = snapshot(),
    revision = api.revision,
    count = layers.undoCount;
  const result = await measureManufacturingFit(layers, input);
  assert.deepEqual(result, await measureManufacturingFit(layers, input));
  const { holes, fit } = result;
  assert.equal(fit.kind, "lid");
  assert.equal(fit.intentionalContact, true);
  assert.equal(fit.sampledPenetration, false);
  assert.ok(fit.uncertaintyMM > 0 && fit.uncertaintyMM < 0.001);
  near(fit.minimumClearanceMM, 0.3, fit.uncertaintyMM);
  assert.equal(holes.length, 4);
  for (const [i, hole] of holes.entries()) {
    assert.equal(hole.componentId, "pcb");
    assert.equal(hole.sourceId, sourceIds[i * 2]);
    assert.equal(hole.holeIndex, i);
    assert.equal(hole.complete, true);
    assert.ok(hole.centreMM.every(Number.isFinite));
    near(hole.diameterMM, 2);
    near(hole.wallMM, 2);
    near(hole.radialClearanceMM, 0.1);
  }
  const withoutScrew = await measureManufacturingFit(layers, { id: input.id });
  assert.equal(withoutScrew.fit, undefined);
  assert.equal(withoutScrew.holes[0].radialClearanceMM, null);
  near(withoutScrew.holes[0].diameterMM, 2);
  const reverse = await measureManufacturingFit(layers, { id: input.otherId, otherId: input.id });
  assert.deepEqual(reverse.fit, fit);
  assert.deepEqual(reverse.holes, []);
  assert.equal(api.revision, revision);
  assert.equal(layers.undoCount, count);
  assert.deepEqual(snapshot(), before);
});

test("an added plug blocks the evaluated bore even when the mounting link is current", async (t) => {
  const { layers, input } = await housing(t);
  const { holes } = await measureManufacturingFit(layers, input);
  const mm = layers.display.precision.millimetresPerUnit;
  const plug = await layers.regeneratePrimitive(
    { kind: "cylinder", diameter: 2.4 / mm, height: 6 / mm },
    undefined,
    undefined,
    { ...identityTransform(), position: holes[0].centreMM.map((v) => v / mm) },
  );
  layers.reparent(plug.id, input.id);
  const result = await measureManufacturingFit(layers, input);
  assert.equal(result.holes[0].complete, false);
  assert.equal(result.holes[0].diameterMM, null);
  assert.equal(result.holes[0].radialClearanceMM, null);
  assert.deepEqual(result.holes.slice(1), holes.slice(1));
});

test("stale, missing or disabled mounting patterns cannot supply nominal bore dimensions", async (t) => {
  const { layers, input, sourceIds } = await housing(t);
  const measure = () => measureManufacturingFit(layers, input);
  const [board] = layers.display.components;
  layers.replaceComponentReferences([{ ...board, gapMm: board.gapMm + 1 }]);
  const stale = await measure();
  assert.deepEqual(stale.holes, []);
  assert.match(stale.warnings.join(" "), /stale/);
  layers.replaceComponentReferences([]);
  const absent = await measure();
  assert.deepEqual(absent.holes, []);
  assert.match(absent.warnings.join(" "), /missing/);
  layers.replaceComponentReferences([board]);
  const post = layers.project.layerStack.get(sourceIds[0]);
  layers.setBooleanModifiers(post.id, [{ ...post.booleanModifiers[0], enabled: false }]);
  const disabled = await measure();
  assert.deepEqual(disabled.holes, []);
  assert.match(disabled.warnings.join(" "), /disabled/);
  layers.undo();
  assert.equal((await measure()).holes.length, 4);
});

test("lid penetration overrides an adequate side gap and missing stations leave clearance unresolved", async (t) => {
  const { layers, input } = await housing(t);
  const id = input.otherId;
  layers.select(id);
  const pose = structuredClone(layers.project.layerStack.get(id).transform);
  const move = async (x, y) => {
    const next = structuredClone(pose);
    next.position[0] += x / layers.display.precision.millimetresPerUnit;
    next.position[1] += y / layers.display.precision.millimetresPerUnit;
    layers.setActiveTransform(next);
    return (await measureManufacturingFit(layers, { id, otherId: input.id })).fit;
  };
  const sunk = await move(0, -0.005);
  assert.equal(sunk.sampledPenetration, true);
  assert.equal(sunk.intentionalContact, false);
  near(sunk.minimumClearanceMM, -0.005, sunk.uncertaintyMM);
  const offset = await move(0.4, 0);
  assert.equal(offset.sampledPenetration, true);
  near(offset.minimumClearanceMM, -0.1, offset.uncertaintyMM);
  const missing = await move(0, 20);
  assert.equal(missing.minimumClearanceMM, null);
  assert.equal(missing.uncertaintyMM, null);
  assert.equal(missing.sampledPenetration, null);
});

test("slide-on rails are explicitly unresolved rather than treated as friction-fit sides", async (t) => {
  const { layers, api } = createHeadlessEditor();
  t.after(() => layers.dispose());
  const { parameters } = housingRecipe("pcb");
  parameters.lid.type = "slide-on";
  parameters.lid.lipDepthMm = 7;
  parameters.cornerRadiusMm = 0;
  const made = await api.enclosure.create(parameters, { expectedRevision: api.revision });
  assert.ok(made.ok, JSON.stringify(made.error));
  const { base: id, lid: otherId } = made.value.partIds;
  const { fit, warnings } = await measureManufacturingFit(layers, { id, otherId });
  assert.equal(fit.kind, "lid");
  assert.equal(fit.minimumClearanceMM, null);
  assert.equal(fit.sampledPenetration, null);
  assert.match(warnings.join(" "), /friction-fit/);
});

test("ordinary pairs report calibrated separation, intersection and unknown empty material", async (t) => {
  const { layers } = createHeadlessEditor();
  t.after(() => layers.dispose());
  const empty = layers.active.layer.id;
  layers.display.precision.millimetresPerUnit = 200;
  const cube = { kind: "box", width: 0.2, height: 0.2, depth: 0.2 };
  const { id } = await layers.regeneratePrimitive(cube);
  const { id: otherId } = await layers.regeneratePrimitive(cube);
  layers.select(otherId);
  layers.setActiveTransform({ ...identityTransform(), position: [0.215, 0, 0] });
  const gap = await measureManufacturingFit(layers, { id, otherId });
  assert.equal(gap.fit.kind, "pair");
  near(gap.fit.minimumClearanceMM, 3);
  assert.ok(gap.fit.uncertaintyMM > 0);
  assert.equal(gap.fit.sampledPenetration, false);
  layers.setActiveTransform(identityTransform());
  const overlap = await measureManufacturingFit(layers, { id, otherId });
  assert.equal(overlap.fit.minimumClearanceMM, 0);
  assert.equal(overlap.fit.sampledPenetration, true);
  const unknown = await measureManufacturingFit(layers, { id, otherId: empty });
  assert.equal(unknown.fit.minimumClearanceMM, null);
  assert.equal(unknown.fit.sampledPenetration, null);
  await assert.rejects(measureManufacturingFit(layers, { id, otherId: id }), /independent/);
});

test("fit sampling observes cancellation, host revocation and edits during inspection", async (t) => {
  const { layers, input } = await housing(t);
  await assert.rejects(measureManufacturingFit(layers, input, AbortSignal.abort()), /cancelled/);
  await assert.rejects(
    measureManufacturingFit(layers, input, undefined, () => {
      throw new Error("expired");
    }),
    /expired/,
  );
  const controller = new AbortController();
  const cancelled = measureManufacturingFit(layers, { id: input.id }, controller.signal);
  controller.abort();
  await assert.rejects(cancelled, /cancelled/);
  const changed = measureManufacturingFit(layers, input);
  layers.renameNode(input.id, "New base");
  await assert.rejects(changed, /changed/);
});
