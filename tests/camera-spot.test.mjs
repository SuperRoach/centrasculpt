import assert from "node:assert/strict";
import test from "node:test";
import { PerspectiveCamera, Scene } from "three";
import { forgetSpot, readSpot, saveSpot } from "../work/test-build/camera-spot.mjs";
import { CameraTracker } from "../work/test-build/camera-tracker.mjs";
import { XRSceneRig } from "../work/test-build/xr-scene.mjs";

function fixture(t) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const records = new Map();
  const storage = {
    getItem: (key) => records.get(key) ?? null,
    setItem: (key, value) => records.set(key, value),
    removeItem: (key) => records.delete(key),
  };
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
  const rig = new XRSceneRig(new Scene(), new PerspectiveCamera());
  rig.enter([], "passthrough");
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else Reflect.deleteProperty(globalThis, "localStorage");
    rig.dispose();
  });
  const width = 150,
    height = 320;
  const data = new Uint8ClampedArray(width * height * 4);
  let seed = 1085;
  for (let i = 0; i < data.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    data[i] = seed >>> 24;
  }
  return { storage, records, rig, frame: { width, height, data } };
}

test("local spot keeps a compact grayscale reference that re-locks to the saved scene", (t) => {
  const { rig, records, frame } = fixture(t);
  assert.equal(readSpot(), null);
  saveSpot(frame, rig);
  assert.equal(records.size, 1);
  const spot = readSpot();
  const { image } = spot;
  assert.equal(image.data.length, frame.width * frame.height);
  assert([...records.values()][0].length < image.data.length * 1.35);
  for (let i = 0; i < image.data.length; i += 791)
    assert.equal(
      image.data[i],
      (77 * frame.data[4 * i] + 150 * frame.data[4 * i + 1] + 29 * frame.data[4 * i + 2]) >> 8,
    );
  const tracker = new CameraTracker();
  assert(tracker.update(image));
  assert.equal(tracker.update({ ...frame, data: new Uint8ClampedArray(frame.data.length) }), null);
  const found = tracker.update(frame);
  assert(found && found.confidence > 0.9 && Math.abs(found.scale - 1) < 0.01);
  saveSpot(image, rig);
  assert.equal(records.size, 1);
  assert.deepEqual(readSpot().image, image);
  forgetSpot();
  assert.equal(readSpot(), null);
  assert.equal(records.size, 0);
});

test("applying a spot preserves the visual centre and scale across different models", (t) => {
  const { rig, frame } = fixture(t);
  const root = rig.workspaceRoot;
  root.rotation.set(0.4, 0.2, 0.3);
  root.scale.setScalar(rig.presentationScale * 1.9);
  rig.turntable.centre.set(0.12, -0.15, 0.05);
  const centre = root.localToWorld(rig.turntable.centre.clone());
  const rotation = root.quaternion.clone();
  saveSpot(frame, rig);
  root.position.set(0, 0, 0);
  root.scale.setScalar(1);
  root.rotation.set(0, 0, 0);
  rig.presentationScale *= 0.2;
  rig.turntable.centre.set(3, 2, 5);
  const model = rig.sculptureRoot.matrix.clone();
  readSpot().apply(rig);
  assert(Math.abs(root.scale.x - 1.9 * rig.presentationScale) < 1e-8);
  assert(root.localToWorld(rig.turntable.centre.clone()).distanceTo(centre) < 1e-8);
  assert(root.quaternion.angleTo(rotation) < 1e-7);
  assert(rig.sculptureRoot.matrix.equals(model));
});

test("corrupt records, oversized references and invalid presentation data are rejected", (t) => {
  const { rig, records, frame } = fixture(t);
  saveSpot(frame, rig);
  const [[key, value]] = records;
  const record = JSON.parse(value);
  for (const patch of [
    { width: 321 },
    { height: 0 },
    { rotation: [0, 0, 0, 0] },
    { scale: -1 },
    { centre: [null, 2, 3] },
    { pixels: "x".repeat(140000) },
    { pixels: "!".repeat(record.pixels.length) },
  ]) {
    records.set(key, JSON.stringify({ ...record, ...patch }));
    assert.equal(readSpot(), null);
  }
  records.set(key, "{");
  assert.equal(readSpot(), null);
  assert.throws(() => saveSpot({ ...frame, width: 1234 }, rig), /reference/);
  rig.workspaceRoot.scale.x = Number.NaN;
  assert.throws(() => saveSpot(frame, rig), /Recenter/);
});

test("failed writes leave the previous spot intact and blocked storage fails explicitly", (t) => {
  const { rig, storage, frame } = fixture(t);
  saveSpot(frame, rig);
  const saved = readSpot();
  storage.setItem = () => {
    throw new Error("quota");
  };
  frame.data.fill(0);
  assert.throws(() => saveSpot(frame, rig), /storage/);
  assert.deepEqual(readSpot().image, saved.image);
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    get() {
      throw new Error("blocked");
    },
  });
  assert.equal(readSpot(), null);
  assert.throws(() => saveSpot(frame, rig), /storage/);
  assert.throws(() => forgetSpot(), /storage/);
});
