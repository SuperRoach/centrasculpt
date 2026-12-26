import assert from "node:assert/strict";
import test from "node:test";
import { PerspectiveCamera, Vector3 } from "three";
import {
  cameraTransform,
  focalPixels,
  inverseHomography,
  projectHomography,
  solveHomography,
} from "../work/test-build/camera-perspective.mjs";

test("planar correspondences recover the world transform of a translated, tilted Three camera", () => {
  for (const [width, height, fov, depth] of [
    [180, 320, 50, 0.95],
    [320, 180, 65, 0.22],
  ]) {
    const camera = new PerspectiveCamera(fov, width / height, 0.001, 100);
    camera.position.set(0.25 * depth, -0.18 * depth, -0.12 * depth);
    camera.lookAt(new Vector3(0.01 * depth, 0.03 * depth, -depth));
    camera.rotateZ(0.4);
    camera.updateMatrixWorld();
    const focal = focalPixels(height, fov);
    const points = [];
    for (let j = -1; j <= 1; j++)
      for (let i = -1; i <= 1; i++) {
        const x = i * 45,
          y = j * 45;
        const p = new Vector3((depth * x) / focal, (-depth * y) / focal, -depth).project(camera);
        points.push({
          x: width / 2 + x,
          y: height / 2 + y,
          u: ((1 + p.x) * width) / 2,
          v: ((1 - p.y) * height) / 2,
        });
      }
    const homography = solveHomography(points);
    const inverse = inverseHomography(homography);
    for (const { x, y, u, v } of points) {
      const point = projectHomography(inverse, u, v);
      assert(Math.hypot(point.x - x, point.y - y) < 1e-8);
    }
    const actual = cameraTransform(homography, width, height, fov, depth);
    for (const [i, value] of camera.matrixWorld.elements.entries())
      assert(Math.abs(value - actual[i]) < 1e-8);
  }
});

test("degenerate matches and nonphysical projections cannot move the camera", () => {
  const collinear = Array.from({ length: 7 }, (_, i) => ({ x: i, y: i, u: i + 5, v: i - 10 }));
  assert.equal(solveHomography(collinear), null);
  assert.equal(inverseHomography([0, 0, 1, 0, 0, 2, 0, 0, 1]), null);
  for (const matrix of [
    [1, 0, 0, 0, 1, Number.NaN, 0, 0, 1],
    [1, 0, 0, 0, -1, 0, 0, 0, 1],
    [3, 0, 0, 0, 1, 0, 0, 0, 1],
    [1, 0, 0, 0, 1, 0, 0, 0, 0],
  ])
    assert.equal(cameraTransform(matrix, 180, 320), null);
});
