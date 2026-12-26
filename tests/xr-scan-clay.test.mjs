import assert from "node:assert/strict";
import test from "node:test";
import { Euler, Matrix4, Quaternion, Vector3 } from "three";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { openSculptProject, saveSculptProject } from "../work/test-build/project.mjs";
import { validateVoxels } from "../work/test-build/project-validation.mjs";
import { SDFVolume } from "../work/test-build/sdf.mjs";
import { XRRoomScan } from "../work/test-build/xr-room-scan.mjs";
import { scanClay } from "../work/test-build/xr-scan-clay.mjs";

const plane = (z = 0) => {
  const xyz = [];
  for (let y = -6; y <= 6; y++) for (let x = -8; x <= 8; x++) xyz.push(0.04 * x, 0.04 * y, z);
  return xyz;
};

test("a planar scan makes an editable, padded shell in calibrated sculpture space", () => {
  const scan = new XRRoomScan();
  scan.update(
    {
      width: 24,
      height: 24,
      meters: () => 1,
      worldPoint(u, v, p) {
        p.set((u - 0.5) * 0.96, (v - 0.5) * 0.96, -1);
        return true;
      },
    },
    0,
  );
  const points = scan.snapshot();
  const transform = new Matrix4()
    .compose(
      new Vector3(1.3, 2.1, -0.8),
      new Quaternion().setFromEuler(new Euler(0.8, -0.1, 0.5)),
      new Vector3(0.1, 0.1, 0.1),
    )
    .invert();
  const layer = scanClay(points, transform);
  scan.dispose();
  const { volume } = layer;
  assert.ok(layer.editable);
  assert.equal(layer.name, "Room scan");
  assert.equal(volume.resolution, 64);
  assert.ok(validateVoxels(volume.values, volume.dimensions, volume.extent) > 0);
  const sample = (x, y, z) =>
    volume.sampleWorld(new Vector3(x, y, z).applyMatrix4(transform), layer.transform);
  // Also test midpoints between sparse sensor readings and both sides of the sheet.
  for (const x of [-0.4, -0.22, 0, 0.26, 0.42]) {
    assert.ok(sample(x, 0.08, -1) < 0);
    assert.ok(sample(x, 0.08, -0.91) > 0);
    assert.ok(sample(x, 0.08, -1.09) > 0);
  }
  assert.ok(sample(0.6, 0, -1) > 0);
});
test("disconnected walls stay separate and isolated readings do not distort the grid", () => {
  const points = Float32Array.of(...plane(-0.8), ...plane(-4), -23, 26, 20);
  const before = points.slice();
  const layer = scanClay(points, new Matrix4());
  assert.deepEqual(points, before);
  const { volume, transform } = layer;
  assert.equal(volume.resolution, 96);
  assert.ok(validateVoxels(volume.values, volume.dimensions, volume.extent) > 0);
  const sample = (z) => volume.sampleWorld(new Vector3(0.1, 0.1, z), transform);
  assert.ok(sample(-0.8) < 0);
  assert.ok(sample(-4) < 0);
  assert.ok(sample(-2) > 0);
  assert.ok(Math.abs(transform.position[2] + 2.4) < 1e-6);
});

test("malformed, repeated, collinear and uncalibrated scans are rejected before insertion", () => {
  const convert = (data) => scanClay(data, new Matrix4());
  for (const data of [
    [],
    new Array(90).fill(0),
    Array.from({ length: 32 }, (_, i) => [i * 0.04, 0.1, 0.2]).flat(),
  ]) {
    assert.throws(() => convert(new Float32Array(data)), /larger patch/);
  }
  for (const data of [
    [0, 1],
    new Float32Array(64001 * 3),
    [NaN, 1, 0],
    [0, 1, Infinity],
    [0, 0, -1e10],
  ]) {
    assert.throws(() => convert(new Float32Array(data)), /Invalid room scan/);
  }
  for (const matrix of [
    new Matrix4().makeScale(2, 3, 2),
    new Matrix4().makeScale(-1, 1, 1),
    new Matrix4().makeScale(0, 0, 0),
    new Matrix4().makeTranslation(0, NaN, 0),
  ]) {
    assert.throws(() => scanClay(new Float32Array(plane()), matrix), /Recenter/);
  }
});

test("scan clay inserts once, can be sculpted and survives undo, redo and save", async () => {
  const layers = new IndependentLayers(
    createBaseProject(new SDFVolume(25), {
      mode: "add",
      radius: 0.22,
      strength: 0.35,
      hardness: 0.5,
      camera: { position: [2.4, 1.7, 3.3], target: [0, 0, 0] },
    }),
  );
  const original = layers.active.layer;
  const before = original.volume.values.slice();
  try {
    const projectFromTracking = new Matrix4().compose(
      new Vector3(-1.4, 0.22, 0.67),
      new Quaternion().setFromEuler(new Euler(0.1, 0.4, -0.1)),
      new Vector3(10, 10, 10),
    );
    const source = scanClay(new Float32Array(plane(-1)), projectFromTracking);
    const layer = await layers.insertPersonalShape(source, 1, new AbortController().signal);
    assert.equal(layer.id, layers.project.activeLayerId);
    assert.ok(layers.active.triangles > 0);
    assert.equal(layers.undoCount, 1);
    layers.undo();
    assert.equal(layers.active.layer.id, original.id);
    layers.undo(true);
    assert.equal(layers.active.layer.id, layer.id);
    assert.deepEqual(layers.active.layer.transform, source.transform);
    assert.ok(layers.active.layer.volume.values.every((v, i) => v === source.volume.values[i]));
    layers.beginStroke();
    const at = new Vector3(0, 0, -0.97).applyMatrix4(projectFromTracking);
    layers.applyStroke(at, 0.8, "subtract", 1, 0.2, 0.7);
    layers.finishStroke();
    assert.ok(layer.volume.values.some((v, i) => v !== source.volume.values[i]));
    assert.deepEqual(original.volume.values, before);
    const restored = openSculptProject(saveSculptProject(layers.project)).layerStack.get(layer.id);
    assert.ok(restored.volume.values.every((v, i) => v === layer.volume.values[i]));
    assert.deepEqual(restored.transform, layer.transform);
  } finally {
    layers.dispose();
  }
});
