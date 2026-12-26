import assert from "node:assert/strict";
import test from "node:test";
import { PerspectiveCamera, Vector3 } from "three";
import { FrameDepth } from "../work/test-build/xr-depth-sample.mjs";
import { depthSurface } from "../work/test-build/xr-depth-surface.mjs";

const up = new Vector3(0, 1, 0);
const wall = new Vector3(0, 0, 1);

// Simulate nearest-neighbour depth from a plane at the specified axial range.
function fixture({
  tilt = 0,
  roll = 0,
  normal = wall,
  pixels = 96,
  range = 0.85,
  quantise = false,
  change = (depth) => depth,
} = {}) {
  const camera = new PerspectiveCamera(64, 0.6, 0.04, 12);
  camera.position.set(-1.8, 1.3, 3.1);
  camera.rotation.set(-tilt, 0, roll);
  camera.updateMatrixWorld();
  const viewer = camera.position;
  const view = {
    transform: { matrix: camera.matrixWorld.toArray() },
    projectionMatrix: camera.projectionMatrix.toArray(),
  };
  const ray = (u, v) =>
    new Vector3(
      (2 * u - 1) / view.projectionMatrix[0],
      (1 - 2 * v) / view.projectionMatrix[5],
      -1,
    ).applyQuaternion(camera.quaternion);
  const expected = ray(0.5, 0.5).multiplyScalar(range);
  const offset = normal.dot(expected);
  expected.add(viewer);
  let reads = 0;
  const centre = (v) => (Math.floor(v * pixels) + 0.5) / pixels;
  const map = new FrameDepth();
  assert.ok(
    map.start(view, pixels, pixels, (u, v) => {
      reads++;
      const dir = quantise ? ray(centre(u), centre(v)) : ray(u, v);
      const d = offset / normal.dot(dir);
      return change(quantise ? Math.round(100 * d) / 100 : d, u, v);
    }),
  );
  return { map, viewer, expected, reads: () => reads };
}

test("tilted phone finds the tabletop with coarse quantised depth and at most 25 samples", () => {
  for (const pixels of [24, 32, 48, 160]) {
    const { map, viewer, expected, reads } = fixture({
      tilt: Math.PI / 4,
      roll: 0.24,
      normal: up,
      quantise: true,
      pixels,
    });
    const pose = depthSurface(map, viewer, "horizontal");
    assert.equal(pose?.kind, "horizontal", String(pixels));
    assert.ok(pose.point.distanceTo(expected) < 0.04);
    assert.ok(up.clone().applyQuaternion(pose.rotation).dot(up) > 0.97);
    assert.equal(reads(), 25);
    assert.equal(depthSurface(map, viewer, "wall"), null);
    assert.equal(depthSurface(map, viewer, "auto").kind, "horizontal");
  }
});

test("wall faces the viewer, respecting manual mode and isolated holes", () => {
  const { map, viewer, expected } = fixture({ change: (d, u, v) => (u < 0.5 && v < 0.45 ? 0 : d) });
  const pose = depthSurface(map, viewer, "wall");
  assert.equal(pose?.kind, "wall");
  assert.ok(pose.point.distanceTo(expected) < 1e-6);
  assert.ok(up.clone().applyQuaternion(pose.rotation).distanceTo(wall) < 1e-6);
  assert.equal(depthSurface(map, viewer, "horizontal"), null);
  map.clear();
  assert.equal(depthSurface(map, viewer), null);
});

test("rejects steps, corners, outliers, missing centre and insufficient coverage", () => {
  for (const change of [
    (d, u) => (u > 0.5 ? d + 0.16 : d),
    (d, u) => d / (1 + Math.abs(u - 0.5) * 1.9),
    (d, u, v) => (u === 0.5 && v === 0.5 ? d - 0.2 : d),
    (d, u, v) => (u === 0.5 && v === 0.5 ? 0 : d),
    (d, u) => (u > 0.55 ? 0 : d),
    () => NaN,
  ]) {
    const { map, viewer } = fixture({ change });
    assert.equal(depthSurface(map, viewer), null);
  }
});

test("tiny maps, unsafe distances, ceilings and oblique surfaces never imply a target", () => {
  for (const options of [
    { pixels: 4 },
    { range: 0.05 },
    { range: 8 },
    { tilt: -Math.PI / 2, normal: up },
    { tilt: Math.PI / 4, normal: new Vector3(0, 1, 1).normalize() },
    { tilt: 0.24, normal: up },
  ]) {
    const { map, viewer } = fixture(options);
    assert.equal(depthSurface(map, viewer), null);
  }
});
