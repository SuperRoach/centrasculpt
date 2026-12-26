import assert from "node:assert/strict";
import test from "node:test";
import { CameraMarker, MARKER_MM, markerSvg } from "../work/test-build/camera-marker.mjs";
import { projectHomography, solveHomography } from "../work/test-build/camera-perspective.mjs";

// Rasterise the actual printable pattern through a known perspective warp.
const svg = markerSvg();
const cells = new Set(
  Array.from(
    svg.matchAll(/<rect x="(\d+)" y="(\d+)" width="10" height="10"/g),
    ([, x, y]) => Number(x) / 10 + Number(y),
  ),
);
const square = [
  [46, 120],
  [126, 120],
  [126, 200],
  [46, 200],
];
function print(corners, pattern = cells, rgba = false) {
  const width = 180,
    height = 320;
  const map = solveHomography(
    corners.map(([x, y], index) => ({
      x,
      y,
      u: index === 1 || index === 2 ? 90 : 10,
      v: index > 1 ? 90 : 10,
    })),
  );
  const data = new Uint8ClampedArray(width * height * (rgba ? 4 : 1));
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const { x: u, y: v } = projectHomography(map, x + 0.5, y + 0.5);
      const white =
        u < 10 ||
        v < 10 ||
        u >= 90 ||
        v >= 90 ||
        pattern.has(Math.floor(u / 10) + 10 * Math.floor(v / 10));
      const value = (white ? 205 : 18) + y / 14 + ((x * y) % 7);
      if (rgba) data.set([value, value + 1, value - 2, 255], 4 * (y * width + x));
      else data[y * width + x] = value;
    }
  return { width, height, data };
}

test("a locally printable 80 mm square calibrates one reference pixel per millimetre", () => {
  assert.equal(MARKER_MM, 80);
  assert.match(svg, /width="100mm" height="113mm" viewBox="0 0 100 113"/);
  assert.match(svg, /width="80" height="80"/);
  const marker = new CameraMarker();
  const found = marker.update(print(square));
  assert(found && found.confidence > 0.95);
  assert(Math.hypot(found.x - 86, found.y - 160) < 0.1);
  assert(Math.abs(found.scale - 1) < 0.003);
  assert(Math.abs(found.angle) < 0.003);
});

test("printed corner identities survive tilt, rotation, loss and a fresh view", () => {
  const marker = new CameraMarker();
  const corners = [
    [43, 65],
    [155, 108],
    [120, 175],
    [22, 161],
  ];
  for (let turn = 0; turn < 4; turn++) {
    const rotated = corners.map((_, i) => corners[(i + turn) % 4]);
    const found = marker.update(print(rotated, cells, true));
    assert(found && found.confidence > 0.8);
    for (let k = 0; k < 4; k++) {
      const p = found.corners[k];
      assert(Math.hypot(p.x - rotated[k][0], p.y - rotated[k][1]) < 1.25);
      const q = projectHomography(
        found.homography,
        k === 1 || k === 2 ? 130 : 50,
        k > 1 ? 200 : 120,
      );
      assert(Math.hypot(p.x - q.x, p.y - q.y) < 1e-5);
    }
    assert.equal(marker.update(print(rotated, new Set())), null);
  }
});

test("unrelated black squares, wrong codes, clipped and mirrored prints fail closed", () => {
  const marker = new CameraMarker();
  const other = new Set([22, 33, 44, 55, 66, 77, 27, 36, 45, 54, 63, 72]);
  assert.equal(marker.update(print(square, new Set())), null);
  assert.equal(marker.update(print(square, other)), null);
  assert.equal(marker.update(print(square.map(([x, y]) => [x - 60, y]))), null);
  assert.equal(marker.update(print([...square].reverse())), null);
  const blank = print(square);
  blank.data.fill(189);
  assert.equal(marker.update(blank), null);
});

test("steep foreshortening can make the nearest edge longer than a diagonal", () => {
  const marker = new CameraMarker();
  const corners = [
    [58, 102],
    [105, 121],
    [105, 199],
    [58, 218],
  ];
  const found = marker.update(print(corners));
  assert(found);
  for (const [i, p] of found.corners.entries()) {
    assert(Math.hypot(p.x - corners[i][0], p.y - corners[i][1]) < 1.25);
  }
});
