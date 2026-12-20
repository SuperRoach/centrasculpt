import assert from "node:assert/strict";
import test from "node:test";
import { Box3, Vector3 } from "three";
import { housingRecipe } from "../scripts/fixtures/intelligent-enclosure.mjs";
import { createHeadlessEditor } from "../scripts/headless-enclosure.mjs";
import { ExportWork } from "../work/test-build/export-mesh.mjs";
import { measureSupports } from "../work/test-build/manufacturing-support.mjs";
import { sampleGrid } from "../work/test-build/printability-analysis.mjs";
import { spatialField } from "../work/test-build/spatial-field.mjs";

const near = (measured, target, tolerance = 0.001) =>
  assert.ok(
    measured !== null && Math.abs(measured - target) <= tolerance,
    `${measured} vs ${target}`,
  );

async function setup(sample, halfBounds = [11, 7, 3]) {
  const upper = new Vector3(...halfBounds);
  const field = { sample, bounds: new Box3(upper.clone().negate(), upper), sourceStepMM: 0 };
  const grid = await sampleGrid(field, new ExportWork());
  const measure = (buildAxis = "+Y", work = new ExportWork()) =>
    measureSupports(field, grid, work, buildAxis);
  return { grid, measure };
}

const box = (x, y, z) => Math.max(Math.abs(x) - 10, Math.abs(y) - 5, Math.abs(z) - 2);
const arch = (x, y, z) => Math.max(box(x, y, z), Math.min(4 - Math.abs(x), 3 - y));

test("turning the USB enclosure lid over removes its bridge and lip overhang", async (t) => {
  const { layers, api } = createHeadlessEditor();
  t.after(() => layers.dispose());
  const result = await api.enclosure.create(housingRecipe("board").parameters, {
    expectedRevision: api.revision,
  });
  assert.ok(result.ok, JSON.stringify(result.error));
  const { lid } = result.value.partIds;
  const revision = api.revision;
  const work = new ExportWork();
  const cover = spatialField(layers, lid);
  const grid = await sampleGrid(cover, work);
  const upright = await measureSupports(cover, grid, work, "+Y");
  near(upright.maxBridgeMM, 57.4);
  near(upright.maxOverhangDeg, 90);
  const flipped = await measureSupports(cover, grid, work, "-Y");
  assert.equal(flipped.maxBridgeMM, null);
  assert.equal(flipped.maxOverhangDeg, null);
  assert.equal(api.revision, revision);
});

test("a supported arch measures the open span in mm and its inverted roof rests on the build plate", async () => {
  const { grid, measure } = await setup(arch);
  const original = grid.values.slice();
  const result = await measure();
  near(result.maxBridgeMM, 8);
  assert.ok(result.bridgeSamples > 0);
  near(result.bridgeWitnessMM[1], 3);
  assert.equal(result.maxOverhangDeg, null);
  assert.equal(result.unresolvedSamples, 0);
  assert.deepEqual(await measure(), result);
  const inverted = await measure("-Y");
  assert.equal(inverted.maxBridgeMM, null);
  assert.equal(inverted.maxOverhangDeg, null);
  assert.deepEqual(grid.values, original);
});

test("the shorter of two anchored directions governs an enclosed horizontal ceiling", async () => {
  const { measure } = await setup(
    (x, y, z) =>
      Math.max(
        Math.abs(x) - 10,
        Math.abs(y) - 5,
        Math.abs(z) - 5,
        Math.min(4 - Math.abs(x), 2 - Math.abs(z), 3 - y),
      ),
    [11, 7, 6],
  );
  const result = await measure();
  near(result.maxBridgeMM, 4);
  assert.equal(result.maxOverhangDeg, null);
});

test("a cantilever has no second anchor and remains a 90 degree overhang", async () => {
  const { measure } = await setup((x, y, z) => Math.max(box(x, y, z), Math.min(x + 4, 3 - y)));
  const report = await measure();
  near(report.maxOverhangDeg, 90);
  near(report.overhangWitnessMM[1], 3);
  assert.ok(report.overhangSamples > 0);
  assert.equal(report.maxBridgeMM, null);
  assert.equal(report.bridgeSamples, 0);
});

test("normal angles use vertical as zero for rotated X and Z build directions", async () => {
  for (const axis of ["+X", "-X", "+Z", "-Z"]) {
    const sign = axis.startsWith("+") ? 1 : -1;
    const { measure } = await setup(
      (x, y, z) => {
        const [rise, depth] = axis.endsWith("X") ? [sign * x, z] : [sign * z, x];
        return Math.max(box(y, rise, depth), y - rise * Math.tan(Math.PI / 6));
      },
      axis.endsWith("X") ? [7, 11, 3] : [3, 11, 7],
    );
    const result = await measure(axis);
    near(result.maxOverhangDeg, 30);
    assert.equal(result.maxBridgeMM, null);
  }
});

test("empty fields and plate contact have no unsupported samples, even with conservative bounds", async () => {
  for (const sample of [() => 1, box]) {
    const { measure } = await setup(sample);
    const result = await measure();
    assert.equal(result.maxOverhangDeg, null);
    assert.equal(result.maxBridgeMM, null);
    assert.equal(result.overhangWitnessMM, undefined);
    assert.equal(result.bridgeWitnessMM, undefined);
    assert.equal(result.unresolvedSamples, 0);
  }
});

test("dense stacks bound the probe count and report skipped surfaces", async () => {
  const { measure } = await setup(
    (x, y, z) =>
      Math.max(
        Math.abs(x) - 45.5,
        Math.abs(y) - 45.5,
        Math.abs(z) - 12.5,
        Math.abs(y - 2 * Math.round(y / 2)) - 0.35,
      ),
    [48.5, 48.5, 13],
  );
  const result = await measure();
  assert.ok(result.unresolvedSamples > 0);
  assert.ok(result.overhangSamples <= 32768);
  assert.equal(result.overhangSamples + result.unresolvedSamples, 44 * 91 * 25);
  near(result.maxOverhangDeg, 90);
});

test("unsupported axes, cancellation and stale geometry abort support analysis", async () => {
  const { measure } = await setup(arch);
  await assert.rejects(measure("Y"), /build axis/);
  const controller = new AbortController();
  const running = measure("+Y", new ExportWork(controller.signal));
  controller.abort();
  await assert.rejects(running, /cancelled/);
  let current = true;
  const stale = measure("+Y", new ExportWork(undefined, () => current));
  current = false;
  await assert.rejects(stale, /source changed/);
});
