import assert from "node:assert/strict";
import test from "node:test";
import { BoxGeometry, Euler, Quaternion, Vector3 } from "three";
import { analysePrintFaces } from "../work/test-build/print-orientation.mjs";
import {
  chosenFace,
  GAP,
  layoutPlate,
  MARGIN,
  plateBuildAxis,
} from "../work/test-build/print-plate.mjs";

function box(width, height, depth, rotation = new Quaternion()) {
  const mesh = new BoxGeometry(width, height, depth).toNonIndexed().applyQuaternion(rotation);
  const pos = mesh.getAttribute("position");
  const data = new ArrayBuffer(84 + (50 * pos.count) / 3);
  const view = new DataView(data);
  view.setUint32(80, pos.count / 3, true);
  for (let i = 0; i < pos.array.length; i++)
    view.setFloat32(96 + 50 * Math.floor(i / 9) + 4 * (i % 9), pos.array[i], true);
  return {
    data,
    name: "Part",
    up: new Vector3(0, 1, 0).applyQuaternion(rotation).toArray(),
    right: new Vector3(1, 0, 0).applyQuaternion(rotation).toArray(),
  };
}
const down = [0, -1, 0];
const near = (a, b, eps = 1e-4) => assert(Math.abs(a - b) < eps, a + " vs " + b);

test("placement of rotated box preserves size, handedness and physical contact at bed Z=0", () => {
  const part = box(34, 7, 26, new Quaternion().setFromEuler(new Euler(0.3, -0.57, 1.7)));
  const before = part.data.slice();
  const faces = analysePrintFaces(part.data, part.up, part.right);
  const normal = chosenFace(part, faces, "auto");
  const [placed] = layoutPlate([part], [normal], { width: 100, depth: 100 });
  near(placed.contact, 34 * 26, 0.01);
  near(placed.width, 34);
  near(placed.depth, 26);
  near(placed.height, 7);
  assert(!placed.review);
  assert(placed.footprint.every((v) => v === 2));
  const m = placed.transform;
  const rows = [0, 3, 6].map((i) => new Vector3().fromArray(m, i));
  near(rows[0].clone().cross(rows[1]).dot(rows[2]), 1);
  const world = new Vector3();
  const view = new DataView(part.data);
  let lowest = Infinity;
  for (let i = 96; i < view.byteLength; i += 50) {
    world.fromArray(m, 9);
    rows.forEach((row, k) => {
      world.addScaledVector(row, view.getFloat32(i + k * 4, true));
    });
    lowest = Math.min(lowest, world.z);
    assert(world.x >= MARGIN && world.x <= 100 - MARGIN);
    assert(world.y >= MARGIN && world.y <= 100 - MARGIN);
  }
  near(lowest, 0);
  assert.deepEqual(part.data, before);
});

test("mixed parts fit by turning around Z, with margins, no overlap, and no rescaling", () => {
  const parts = [box(68, 9, 14), box(18, 4, 15), box(23, 11, 19), box(21, 10, 13)];
  const bed = { width: 56, depth: 92 };
  const normals = parts.map(() => down);
  const result = layoutPlate(parts, normals, bed);
  assert.equal(result[0].depth, 68);
  for (const [i, p] of result.entries()) {
    assert(p.x >= MARGIN && p.y >= MARGIN);
    assert(p.x + p.width <= bed.width - MARGIN && p.y + p.depth <= bed.depth - MARGIN);
    for (const q of result.slice(i + 1))
      assert(
        p.x + p.width + GAP <= q.x ||
          q.x + q.width + GAP <= p.x ||
          p.y + p.depth + GAP <= q.y ||
          q.y + q.depth + GAP <= p.y,
      );
  }
  assert.deepEqual(layoutPlate(parts, normals, bed), result);
  assert.throws(() => layoutPlate(parts, normals, { width: 52, depth: 50 }), /do not fit/);
  assert.throws(() => layoutPlate(parts, normals, { width: NaN, depth: 256 }), /dimensions/);
});

test("manual bed-face overrides change only the output pose", () => {
  const part = box(30, 4, 22);
  const faces = analysePrintFaces(part.data, part.up, part.right);
  const select = (choice) => chosenFace(part, faces, choice);
  near(select("inverted")[1], 1);
  near(select("upright")[1], -1);
  near(select("reverse")[1], -select("auto")[1]);
  assert.equal(select("2"), faces[2].normal);
  assert.throws(() => select("999"), /valid bed face/);
  const [side] = layoutPlate([part], [[1, 0, 0]], { width: 100, depth: 100 });
  near(side.height, 30);
  near(side.contact, 4 * 22);
});

test("manufacturing checks point away from the bed on each sculpture axis", () => {
  for (const [index, letter] of ["X", "Y", "Z"].entries()) {
    const positive = [0, 0, 0];
    positive[index] = 1;
    assert.equal(plateBuildAxis(positive), `-${letter}`);
    assert.equal(plateBuildAxis(positive.map((v) => -v)), `+${letter}`);
  }
  for (const normal of [
    [0, 0, 0],
    [NaN, 1, 0],
    [0.0001, 0.999999995, 0],
    [0.6, 0.8, 0],
  ])
    assert.equal(plateBuildAxis(normal), undefined);
});

test("rotated parts use the final sculpture-space face, independent of bed packing", () => {
  for (const [angle, axis, reversed] of [
    [Math.PI / 2, "+Z", "-Z"],
    [Math.PI, "-Y", "+Y"],
    [Math.PI / 8, undefined, undefined],
  ]) {
    const part = box(68, 9, 14, new Quaternion().setFromEuler(new Euler(angle, 0, 0)));
    const faces = analysePrintFaces(
      part.data,
      part.up.map((v) => -v),
      part.right,
    );
    for (const choice of ["auto", "upright", "inverted", "reverse"]) {
      const normal = chosenFace(part, faces, choice);
      const [p] = layoutPlate([part], [normal], { width: 42, depth: 92 });
      const expected = ["auto", "upright"].includes(choice) ? axis : reversed;
      assert.equal(plateBuildAxis(p.normal), expected);
      // The third column of the 3MF transform is the final +Z build direction.
      if (expected) near(p.transform[expected[1] === "Y" ? 5 : 8], expected[0] === "+" ? 1 : -1);
    }
  }
});
