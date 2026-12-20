import assert from "node:assert/strict";
import test from "node:test";
import { createHeadlessEditor } from "../scripts/headless-enclosure.mjs";
import { DEFAULT_ENCLOSURE } from "../work/test-build/enclosure-recipe.mjs";
import { ModellingAPI } from "../work/test-build/modelling-api.mjs";
import { saveSculptProject } from "../work/test-build/project.mjs";
import { inspectSpatial } from "../work/test-build/spatial-analysis.mjs";
import { spatialField } from "../work/test-build/spatial-field.mjs";
import { identityTransform } from "../work/test-build/transform.mjs";

const near = (v, expected, tolerance = 1e-5) =>
  assert.ok(Math.abs(v - expected) < tolerance, `${v} != ${expected}`);
function setup(t) {
  const scene = createHeadlessEditor();
  t.after(() => scene.layers.dispose());
  return scene;
}
const box = { kind: "box", width: 0.2, height: 0.2, depth: 0.2 };
async function cube(layers, x = 0, y = 0) {
  return (
    await layers.regeneratePrimitive(box, undefined, undefined, {
      ...identityTransform(),
      position: [x, y, 0],
    })
  ).id;
}

test("calibrated separation, clearance and contact are distinct from interior overlap", async (t) => {
  const { layers } = setup(t);
  layers.display.precision.millimetresPerUnit = 200;
  const id = await cube(layers),
    otherId = await cube(layers, 0.215);
  layers.setAssemblyPart(id, { clearanceMM: 3 });
  const request = { type: "spatial.pair", id, otherId };
  const check = (extra) => inspectSpatial(layers, { ...request, ...extra });
  const gap = await check();
  near(gap.minimumSeparationMM, 3);
  near(gap.closestPointsMM[0][0], 20);
  near(gap.closestPointsMM[1][0], 23);
  assert.equal(gap.nominalClearanceMM, 3);
  assert.equal(gap.clearanceViolation, false);
  assert.equal(gap.relation, "separated");
  assert.equal((await check({ clearanceMM: 4 })).clearanceViolation, true);
  assert.deepEqual(gap, await check());
  layers.select(otherId);
  layers.setActiveTransform({ ...identityTransform(), position: [0.2, 0, 0] });
  const contact = await check({ clearanceMM: 0 });
  assert.equal(contact.relation, "touching");
  assert.equal(contact.sampledOverlap, false);
  assert.equal(contact.minimumSeparationMM, 0);
  assert.equal(contact.clearanceViolation, false);
  for (const x of [0.1999, 0.1, 0]) {
    layers.setActiveTransform({ ...identityTransform(), position: [x, 0, 0] });
    const collision = await check({ clearanceMM: 0.01 });
    assert.equal(collision.relation, "intersecting");
    assert.equal(collision.minimumSeparationMM, 0);
    assert.equal(collision.sampledOverlap, true);
    assert.equal(collision.clearanceViolation, true);
    assert.equal(collision.belowResolution, true);
    assert.ok(collision.collisionRegionsMM.length > 0 && collision.collisionRegionsMM.length <= 32);
    for (const object of [id, otherId]) {
      const field = spatialField(layers, object);
      assert.ok(collision.collisionRegionsMM.every((p) => field.sample(...p) < 0));
    }
  }
});

test("curved tangency between unequal spheres resolves between lattice samples", async (t) => {
  const { layers } = setup(t);
  const { id } = await layers.regeneratePrimitive({ kind: "sphere", diameter: 0.2 });
  const { id: otherId } = await layers.regeneratePrimitive({ kind: "sphere", diameter: 0.1 });
  const angle = 0.73;
  for (const [gap, relation] of [
    [0.1, "separated"],
    [0, "touching"],
    [-0.01, "intersecting"],
  ]) {
    const distance = (15 + gap) / 100;
    layers.setActiveTransform({
      ...identityTransform(),
      position: [Math.sin(angle) * distance, Math.cos(angle) * distance, 0],
    });
    const result = await inspectSpatial(layers, { type: "spatial.pair", id, otherId });
    assert.equal(result.relation, relation);
    near(result.minimumSeparationMM, Math.max(0, gap));
  }
});

test("diagonal separation uses Euclidean witnesses and empty fields have unknown fit", async (t) => {
  const { layers } = setup(t);
  const empty = layers.active.layer.id;
  const id = await cube(layers),
    otherId = await cube(layers, 0.23, 0.24);
  const request = { type: "spatial.pair", id, otherId };
  const report = await inspectSpatial(layers, request);
  near(report.minimumSeparationMM, 5);
  const unknown = await inspectSpatial(layers, { ...request, otherId: empty });
  assert.equal(unknown.minimumSeparationMM, null);
  assert.equal(unknown.clearanceViolation, null);
  assert.equal(unknown.relation, "unknown");
});

test("USB opening and PCB post bores change the measured enclosure surface without changing history", async (t) => {
  const { layers, api } = setup(t);
  const result = await api.enclosure.createWithFeatures(
    DEFAULT_ENCLOSURE,
    [
      {
        kind: "cutout",
        name: "USB",
        anchor: "enclosure.base.wall.front",
        shape: "rectangle",
        uMm: 0,
        vMm: 5.5,
        widthMm: 8,
        heightMm: 3,
        insetMm: 0,
      },
      {
        kind: "mounting",
        name: "PCB",
        anchor: "enclosure.base.floor",
        centresMm: [
          [-5, -4],
          [5, 4],
        ],
        outerDiameterMm: 3,
        boreDiameterMm: 1.5,
        heightMm: 4,
        floorOffsetMm: 0,
      },
    ],
    { expectedRevision: api.revision },
  );
  assert.ok(result.ok, JSON.stringify(result.error));
  const { base: id } = result.value.partIds;
  const before = saveSculptProject(layers.project);
  const readOnly = new ModellingAPI(layers, () => false);
  const revision = api.revision,
    count = layers.undoCount;
  const probe = async (originMM, direction, alignTo) => {
    const answer = await readOnly.analyse(
      { type: "spatial.surface", id, originMM, direction, alignTo },
      { expectedRevision: revision },
    );
    assert.ok(answer.ok, JSON.stringify(answer.error));
    return answer.value;
  };
  const front = await probe([8, 0, 50], [0, 0, -2], [0, 0, 1]);
  near(front.pointMM[2], 13);
  near(front.oppositePointMM[2], 10);
  near(front.normal[2], 1);
  near(front.wallThicknessMM, 3);
  near(front.alignmentDegrees, 0);
  const throughUsb = await probe([0, 0, 50], [0, 0, -1], [0, 1, 0]);
  near(throughUsb.pointMM[2], -10);
  near(throughUsb.alignmentDegrees, 90);
  near(throughUsb.wallThicknessMM, 3);
  const post = await probe([6, 20, 4], [0, -1, 0], [0, -1, 0]);
  near(post.pointMM[1], -1.5);
  near(post.alignmentDegrees, 180);
  const bore = await probe([5, 20, 4], [0, -1, 0]);
  assert.ok(bore.pointMM[1] < post.pointMM[1] - 3.9);
  assert.equal(bore.alignmentDegrees, null);
  assert.equal(api.revision, revision);
  assert.equal(layers.undoCount, count);
  assert.deepEqual(saveSculptProject(layers.project), before);
});

test("oblique rays measure along the inward world normal of a rotated, scaled solid", async (t) => {
  const { layers } = setup(t);
  const id = await cube(layers);
  layers.setActiveTransform({
    rotation: [0, 0, Math.PI / 4],
    position: [0.3, 0, 0],
    scale: [1.5, 1.5, 1.5],
  });
  const hit = await inspectSpatial(layers, {
    type: "spatial.surface",
    id,
    originMM: [30, 50, 0],
    direction: [0.25, -1, 0],
    alignTo: [1, 0, 0],
  });
  near(hit.normal[0], Math.SQRT1_2);
  near(hit.normal[1], Math.SQRT1_2);
  near(hit.wallThicknessMM, 30);
  near(hit.alignmentDegrees, 45);
});

test("sparse fields are inspected in place and preserve native sampling uncertainty", async (t) => {
  const { layers } = setup(t);
  const { id, volume } = layers.create(64, false, "sparse");
  const pages = structuredClone(new Map(volume.residentPages()));
  const hit = await inspectSpatial(layers, {
    type: "spatial.surface",
    id,
    originMM: [0, 0, 200],
    direction: [0, 0, -1],
  });
  near(hit.effectiveResolutionMM, volume.step * 100);
  near(hit.wallThicknessMM, 170, 0.5);
  near(hit.normal[2], 1);
  const otherId = await cube(layers, 1);
  const gap = await inspectSpatial(layers, { type: "spatial.pair", id, otherId });
  near(gap.minimumSeparationMM, 5, 0.5);
  assert.equal(gap.relation, "separated");
  assert.equal(volume.getDenseView(), undefined);
  assert.deepEqual(new Map(volume.residentPages()), pages);
});

test("invalid rays, missing objects, stale and interrupted checks fail closed", async (t) => {
  const { layers, api } = setup(t);
  const id = await cube(layers),
    otherId = await cube(layers, 0.5);
  const surface = { type: "spatial.surface", id, originMM: [100, 0, 0], direction: [-1, 0, 0] };
  const pair = { type: "spatial.pair", id, otherId };
  const expectedRevision = api.revision;
  const run = (request, options = {}) => api.analyse(request, { expectedRevision, ...options });
  for (const invalid of [
    { ...surface, direction: [0, 0, 0] },
    { ...surface, alignTo: [0, 0, 0] },
    { ...surface, originMM: [0, 0, 0] },
    { ...surface, direction: [1, 0, 0] },
    { ...surface, originMM: [NaN, 1, 2] },
    { ...pair, clearanceMM: -1 },
    { ...pair, clearanceMM: Infinity },
    { ...pair, otherId: id },
  ])
    assert.equal((await run(invalid)).error.code, "invalid_input");
  assert.equal((await run({ ...pair, id: "missing" })).error.code, "not_found");
  assert.equal((await run(pair, { expectedRevision: "stale" })).error.code, "revision_conflict");
  const cancelled = new AbortController();
  const pending = run(pair, { signal: cancelled.signal });
  cancelled.abort();
  assert.equal((await pending).error.code, "cancelled");
  const changed = run(pair);
  layers.renameNode(id, "Changed during read");
  assert.equal((await changed).error.code, "revision_conflict");
  layers.reparent(otherId, id);
  await assert.rejects(inspectSpatial(layers, pair), /independent/);
});
