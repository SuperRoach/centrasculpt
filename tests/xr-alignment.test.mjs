import assert from "node:assert/strict";
import test from "node:test";
import { Quaternion, Vector3 } from "three";
import {
  alignPlacement,
  encodeAlignment,
  savedAlignment,
  storeAlignment,
  validPin,
} from "../work/test-build/xr-alignment.mjs";

const yaw = (angle) => new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), angle);
const pose = (x, y, z, rotation = yaw(0)) => ({ point: new Vector3(x, y, z), rotation });
const wall = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 2);
const pin = { project: "sample", foot: [-2, 3, 1], scale: 0.1, actual: true };

test("two physical marks recover position and heading after a change in XR origin on tables and walls", () => {
  for (const normal of [wall, yaw(0.4)]) {
    const placed = pose(0.1, 0.3, -1.2, normal.clone().multiply(yaw(1.1)));
    const first = pose(-0.25, 0, -1, normal);
    const second = pose(0.25, 0, -1, normal);
    const record = encodeAlignment(placed, first, second, pin);
    const visit = (p) => ({
      point: p.point
        .clone()
        .applyQuaternion(yaw(-1.3))
        .add(new Vector3(2.4, 0.6, -0.7)),
      rotation: yaw(-1.3).multiply(p.rotation),
    });
    const actual = alignPlacement(record, visit(first), visit(second));
    assert.ok(actual.point.distanceTo(visit(placed).point) < 1e-9);
    assert.ok(actual.rotation.angleTo(visit(placed).rotation) < 1e-6);
    assert.deepEqual(record.pin, pin);
    assert.equal(record.wall, normal === wall);
    assert.deepEqual(first.point.toArray(), [-0.25, 0, -1]);
  }
});

test("misaligned, too-close and mismatched pairs are refused without resizing clay", () => {
  const origin = pose(0, 0, 0);
  const record = encodeAlignment(origin, origin, pose(0.4, 0, 0));
  for (const mark of [pose(0.1, 0, 0), pose(11, 0, 0), pose(0.4, 0.09, 0), pose(0.4, 0, 0, wall)]) {
    assert.throws(() => encodeAlignment(origin, origin, mark), /marks/);
  }
  assert.throws(() => alignPlacement(record, origin, pose(0.6, 0, 0)), /match/);
  assert.throws(() => alignPlacement(record, pose(0, 0, 0, wall), pose(0.4, 0, 0, wall)), /match/);
  assert.deepEqual(alignPlacement(record, origin, pose(0.41, 0, 0)).point.toArray(), [0, 0, 0]);
  assert.equal(record.span, 0.4);
});

test("a slide stays relative to the anchor independently of the two-mark offset", () => {
  const first = pose(0, 0, 0);
  const second = pose(0.5, 0, 0);
  const surface = pose(1, 0, -2);
  const moved = { ...pin, offset: [-0.3, 0.16] };
  const saved = encodeAlignment(surface, first, second, moved);
  moved.offset.fill(0);
  assert.deepEqual(saved.pin.offset, [-0.3, 0.16]);
  assert.deepEqual(saved.offset, [1, 0, -2]);
  const restored = alignPlacement(saved, first, pose(0, 0, -0.5));
  assert.ok(restored.point.distanceTo(new Vector3(-2, 0, -1)) < 1e-9);
  assert.deepEqual(saved.pin.offset, [-0.3, 0.16]);
  assert.ok(validPin({ ...pin, offset: [18, 24] }));
  assert.throws(() => encodeAlignment(surface, first, second, { ...pin, offset: [25, 25] }));
});

test("manual storage retains just the two-mark relation and model pin, survives malformed data, and can be cleared", (t) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  let contents;
  const storage = {
    getItem: () => contents,
    setItem: (_, value) => {
      contents = value;
    },
    removeItem: () => {
      contents = undefined;
    },
  };
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
  const record = encodeAlignment(pose(2, 1, -1), pose(2, 1, 0), pose(2.5, 1, 0), pin);
  storeAlignment(record);
  assert.deepEqual(savedAlignment(), record);
  assert.equal(savedAlignment().pin.offset, undefined);
  assert.deepEqual(Object.keys(savedAlignment()).sort(), [
    "offset",
    "pin",
    "rotation",
    "span",
    "wall",
  ]);
  const tilted = { ...pin, foot: [...pin.foot], rotation: wall.toArray(), offset: [0.1, -0.3] };
  const rotated = encodeAlignment(pose(2, 1, -1), pose(2, 1, 0), pose(2.5, 1, 0), tilted);
  tilted.foot[0] = 4;
  tilted.rotation.fill(0);
  storeAlignment(rotated);
  const saved = savedAlignment();
  assert.deepEqual(saved.pin, { ...pin, rotation: wall.toArray(), offset: [0.1, -0.3] });
  // Only the surface follows the new reference space. The tilt stays local.
  const surface = alignPlacement(saved, pose(0, 0, 0), pose(0, 0, -0.5));
  assert.ok(surface.rotation.angleTo(yaw(Math.PI / 2)) < 1e-6);
  assert.deepEqual(saved.pin.rotation, wall.toArray());
  storeAlignment();
  assert.equal(savedAlignment(), undefined);
  for (const bad of [
    { scale: -2 },
    { actual: "true" },
    { foot: [1, 2, null] },
    { project: "" },
    { rotation: null },
    { rotation: [0, 0, 1] },
    { rotation: [0, 0, 0, NaN] },
    { rotation: [0, 0, 1, 1] },
    { offset: null },
    { offset: [1] },
    { offset: [1, 0, 2] },
    { offset: [0, "0"] },
    { offset: [Infinity, 0] },
    { offset: [0, NaN] },
    { offset: [25, -25] },
  ]) {
    assert.equal(validPin({ ...pin, ...bad }), false);
    contents = JSON.stringify({ ...record, pin: { ...pin, ...bad } });
    assert.equal(savedAlignment(), undefined);
  }
  contents = "{bad data";
  assert.equal(savedAlignment(), undefined);
  storage.setItem = () => {
    throw Error("denied");
  };
  assert.throws(() => storeAlignment(record), /storage/);
});
