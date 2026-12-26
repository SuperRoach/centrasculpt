import assert from "node:assert/strict";
import test from "node:test";
import { Group, PerspectiveCamera, Quaternion, Vector3 } from "three";
import { CameraBudget } from "../work/test-build/camera-budget.mjs";
import { trackingPose } from "../work/test-build/camera-perspective.mjs";
import { CameraPoseDriver, sensorOrientation } from "../work/test-build/camera-pose.mjs";
import { CameraMask } from "../work/test-build/camera-presentation.mjs";

test("adaptive sampling slows down under sustained load, recovers and respects battery saver", () => {
  const budget = new CameraBudget();
  const full = [budget.sample, budget.gestures, budget.depth];
  let now = 0;
  const tick = (elapsed) => {
    now += elapsed;
    budget.tick(now);
  };
  for (let i = 0; i < 35; i++) tick(20);
  tick(2500);
  assert.equal(budget.reduced, false);
  for (let i = 0; i < 35; i++) tick(55);
  assert.ok([budget.sample, budget.gestures, budget.depth].every((v, i) => v > full[i]));
  for (let i = 0; i < 45; i++) tick(32);
  assert.ok(budget.reduced);
  for (let i = 0; i < 45; i++) tick(16);
  assert.equal(budget.reduced, false);
  budget.saver = true;
  assert.ok(budget.reduced);
});

test("scene depth cutoff controls brush protection independently of people and tracked changes", () => {
  const mask = new CameraMask(new Group());
  const people = new Uint8Array([255, 0, 0, 0]);
  const changes = new Uint8Array([0, 255, 0, 0]);
  const depth = new Uint8Array([0, 0, 190, 25]);
  const hits = () => [0, 1, 2, 3].map((x) => mask.covers((x + 0.5) / 4, 0.5));
  mask.update(4, 1, people, changes, 1, depth, 70);
  assert.deepEqual(hits(), [true, true, true, false]);
  mask.update(4, 1, people, changes, 1, depth, 90);
  assert.deepEqual(hits(), [true, true, false, false]);
  mask.update(4, 1, undefined, undefined, 1, depth, 70);
  assert.deepEqual(hits(), [false, false, true, false]);
  mask.update(4, 1);
  assert.ok(!hits().some(Boolean));
  mask.dispose();
});

test("orientation assistance follows bounded deltas between optical frames and clears on reset", async () => {
  const fake = new EventTarget();
  fake.screen = { orientation: { angle: 0 } };
  fake.DeviceOrientationEvent = class {};
  fake.setTimeout = setTimeout;
  globalThis.window = fake;
  const camera = new PerspectiveCamera(50, 148 / 320, 0.01, 100);
  const driver = new CameraPoseDriver(camera, () => {});
  const send = (alpha) =>
    fake.dispatchEvent(
      Object.assign(new Event("deviceorientation"), { alpha, beta: 90, gamma: 0 }),
    );
  const pose = trackingPose([1, 0, 12, 0, 1, 0, 0, 0, 1], 148, 320, 1);
  try {
    await driver.toggleGyro();
    send(0);
    assert.equal(driver.gyro, "On");
    driver.observe(pose, 148, 320, 1, performance.now());
    camera.updateMatrixWorld();
    assert.ok(Math.abs(new Vector3(0, 0, -0.95).project(camera).x - 12 / 74) < 1e-6);
    send(4);
    driver.predict(performance.now(), 15);
    const angle = camera.quaternion.angleTo(new Quaternion());
    assert.ok(Math.abs(angle - (4 * Math.PI) / 180) < 1e-6);
    driver.predict(performance.now(), 25);
    assert.equal(camera.quaternion.angleTo(new Quaternion()), angle);
    driver.predict(performance.now(), 160);
    assert.ok(camera.quaternion.angleTo(new Quaternion()) < 1e-6);
    send(60);
    driver.predict(performance.now(), 20);
    assert.ok(camera.quaternion.angleTo(new Quaternion()) < 1e-6);
    driver.reset();
    assert.ok(camera.position.length() < 1e-6);
    assert.ok(
      Math.abs(sensorOrientation(0, 90, 0, 90).angleTo(new Quaternion()) - Math.PI / 2) < 1e-6,
    );
  } finally {
    driver.stopGyro();
    delete globalThis.window;
  }
});
