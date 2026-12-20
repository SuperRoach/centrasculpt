import assert from "node:assert/strict";
import test from "node:test";
import { BoxGeometry, Euler, Quaternion, SphereGeometry, Vector3 } from "three";
import { analysePrintFaces } from "../work/test-build/print-orientation.mjs";

// Keep the optional facet normals zero. Bed placement uses actual coordinates.
function stl(positions) {
  const data = new ArrayBuffer(84 + (50 * positions.length) / 9);
  const view = new DataView(data);
  view.setUint32(80, positions.length / 9, true);
  for (let t = 0; t < positions.length / 9; t++)
    for (let k = 0; k < 9; k++) view.setFloat32(96 + 50 * t + k * 4, positions[9 * t + k], true);
  return data;
}
const mesh = (geometry) => stl(geometry.toNonIndexed().getAttribute("position").array);
const near = (actual, expected, epsilon = 1e-4) =>
  assert(Math.abs(actual - expected) < epsilon, `${actual} vs ${expected}`);
const tilt = new Quaternion().setFromEuler(new Euler(0.41, -0.22, 0.63));
function tray(rotation = new Quaternion()) {
  const ring = (x, y, z) => [
    [-x, y, -z],
    [x, y, -z],
    [x, y, z],
    [-x, y, z],
  ];
  const bottom = ring(20, -6, 15),
    top = ring(20, 6, 15),
    rim = ring(18, 6, 13),
    floor = ring(18, -4, 13);
  const coords = [];
  const quad = (a, b, c, d) => {
    for (const v of [a, b, c, a, c, d])
      coords.push(...new Vector3(...v).applyQuaternion(rotation).toArray());
  };
  quad(...bottom);
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    quad(bottom[i], top[i], top[j], bottom[j]);
    quad(top[i], rim[i], rim[j], top[j]);
    quad(rim[i], floor[i], floor[j], rim[j]);
  }
  quad(...floor.reverse());
  return stl(coords);
}

test("hollow enclosure rests on its floor and a lip-down lid flips onto its exterior", () => {
  for (const sign of [-1, 1]) {
    const data = tray(
      new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), sign === 1 ? Math.PI : 0),
    );
    const before = data.slice(0);
    const faces = analysePrintFaces(data, [0, sign, 0]);
    assert.equal(faces.length, 6);
    assert.deepEqual(faces[0], { normal: [0, sign, 0], area: 1200, review: false });
    // The interior floor faces up but is ten mm below the top of the rim.
    const rim = faces.find((f) => f.normal[1] === -sign);
    near(rim.area, 1200 - 36 * 26);
    assert.deepEqual(data, before);
  }
});

test("rotated asymmetric tray finds the supporting plane in model space", () => {
  const expected = new Vector3(0, -1, 0).applyQuaternion(tilt);
  const faces = analysePrintFaces(tray(tilt));
  assert.equal(faces.length, 6);
  near(expected.dot(new Vector3(...faces[0].normal)), 1, 1e-10);
  near(faces[0].area, 1200, 0.001);
  near(faces.at(-1).area, 264, 0.001);
  for (const face of faces) near(Math.hypot(...face.normal), 1);
});

test("rotated CAD axes return precise alternate bed directions for every side", () => {
  const down = new Vector3(0, -1, 0).applyQuaternion(tilt);
  const right = new Vector3(1, 0, 0).applyQuaternion(tilt);
  const faces = analysePrintFaces(tray(tilt), down.toArray(), right.toArray());
  assert.equal(faces.length, 6);
  for (const [axis, area] of [
    [right, 360],
    [right.clone().cross(down), 480],
  ]) {
    for (const sign of [-1, 1]) {
      const side = faces.find((f) => sign * axis.dot(new Vector3(...f.normal)) > 1 - 1e-12);
      near(side.area, area, 0.001);
    }
  }
});

test("highly subdivided rotated plate ranks by area regardless of triangle count", () => {
  const data = mesh(new BoxGeometry(80, 3, 42, 120, 2, 80).applyQuaternion(tilt));
  const normal = new Vector3(0, 1, 0).applyQuaternion(tilt);
  const [best] = analysePrintFaces(data, normal.toArray());
  near(new Vector3(...best.normal).dot(normal), 1, 1e-7);
  near(best.area, 80 * 42, 0.01);
  const [automatic] = analysePrintFaces(data);
  near(new Vector3(...automatic.normal).dot(normal), -1, 1e-7);
  near(automatic.area, 80 * 42, 0.01);
});

test("a tiny raised feature disqualifies a recessed panel in the preferred direction", () => {
  const body = new BoxGeometry(40, 4, 30).toNonIndexed();
  const boss = new BoxGeometry(1, 0.04, 1).translate(0, 2, 0).toNonIndexed();
  const data = stl([...body.attributes.position.array, ...boss.attributes.position.array]);
  const faces = analysePrintFaces(data, [0, 1, 0]);
  assert.deepEqual(faces[0].normal, [0, -1, 0]);
  const tip = faces.find((f) => f.normal[1] === 1);
  near(tip.area, 1);
  assert(tip.review);
});

test("enclosure axis breaks close ties but yields to significantly wider support", () => {
  const tall = mesh(new BoxGeometry(40, 31, 30));
  assert.equal(Math.abs(analysePrintFaces(tall)[0].normal[2]), 1);
  assert.deepEqual(analysePrintFaces(tall, [0, -1, 0])[0].normal, [0, -1, 0]);
  assert.deepEqual(analysePrintFaces(tall, [0, 1, 0])[0].normal, [0, 1, 0]);
  const wide = mesh(new BoxGeometry(40, 5, 30));
  assert.equal(Math.abs(analysePrintFaces(wide, [0, 0, 1])[0].normal[1]), 1);
});

test("rounded clay keeps a conservative down direction and flags a contact review", () => {
  const data = mesh(new SphereGeometry(25, 60, 40));
  const faces = analysePrintFaces(data);
  assert.deepEqual(faces[0], { normal: [0, -1, 0], area: 0, review: true });
  assert(faces.length <= 6);
  assert.deepEqual(analysePrintFaces(data), faces);
  assert.deepEqual(analysePrintFaces(data, [0, 1, 0])[0].normal, [0, 1, 0]);
});

test("invalid length, coordinates, surface and direction reject without partial output", () => {
  const data = tray();
  assert.throws(() => analysePrintFaces(data.slice(0, -1)), /STL/);
  assert.throws(() => analysePrintFaces(stl(Array(9).fill(0))), /surface/);
  assert.throws(() => analysePrintFaces(data, [0, 0, 0]), /direction/);
  new DataView(data).setFloat32(96, NaN, true);
  assert.throws(() => analysePrintFaces(data), /coordinates/);
});
