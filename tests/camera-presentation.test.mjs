import assert from "node:assert/strict";
import test from "node:test";
import { Group, PerspectiveCamera, Raycaster, Vector2, Vector3 } from "three";
import { PersonMask } from "../work/test-build/camera-person-mask.mjs";
import { CameraMask, cameraCrop, followPatch } from "../work/test-build/camera-presentation.mjs";

test("people masks preserve soft edges and reject small false positives on patterned surfaces", () => {
  const filter = new PersonMask();
  const values = new Float32Array(10000);
  for (let y = 20; y < 40; y++) values.fill(0.95, 100 * y + 10, 100 * y + 30);
  values[2009] = 0.4;
  values.fill(1, 48, 100);
  values.fill(1, 100, 145);
  const mask = filter.extract(values, 100, 100);
  assert.equal(mask[2010], 242);
  assert.equal(mask[2009], 102);
  assert.equal(mask[50], 0);
  assert.equal(mask[140], 0);
  assert.ok(!filter.extract(values.fill(0), 100, 100).some(Boolean));
});

test("camera analysis samples exactly the visible centre crop in either orientation", () => {
  for (const [vw, vh, w, h] of [
    [1920, 1080, 390, 844],
    [720, 1280, 844, 390],
    [1280, 720, 980, 520],
  ]) {
    const crop = cameraCrop(vw, vh, w, h);
    assert.ok(Math.abs(crop.w / crop.h - w / h) < 1e-8);
    assert.equal(crop.x + crop.w / 2, vw / 2);
    assert.equal(crop.y + crop.h / 2, vh / 2);
    assert.equal(Math.max(crop.width, crop.height), 320);
    assert.equal((crop.width % 2) + (crop.height % 2), 0);
    assert.ok(crop.x === 0 || crop.y === 0);
  }
});

test("following an image patch keeps the off-centre touch ray aligned after zoom and roll", () => {
  const camera = new PerspectiveCamera(50, 150 / 320, 0.01, 100);
  const initial = camera.projectionMatrix.clone();
  const point = new Vector3(0.045, 0.035, -0.95);
  const before = point.clone().project(camera);
  const pose = { x: 102, y: 144, scale: 1.4, angle: 0.32 };
  followPatch(camera, pose, 150, 320);
  camera.updateMatrixWorld();
  const after = point.clone().project(camera);
  const dx = before.x * 75,
    dy = -before.y * 160;
  const c = pose.scale * Math.cos(pose.angle),
    s = pose.scale * Math.sin(pose.angle);
  assert.ok(Math.abs((after.x + 1) * 75 - (pose.x + c * dx - s * dy)) < 1e-6);
  assert.ok(Math.abs((1 - after.y) * 160 - (pose.y + s * dx + c * dy)) < 1e-6);
  const ray = new Raycaster();
  ray.setFromCamera(new Vector2(after.x, after.y), camera);
  assert.ok(ray.ray.distanceToPoint(point) < 1e-6);
  followPatch(camera, null, 0, 0);
  camera.updateMatrixWorld();
  assert.ok(camera.projectionMatrix.equals(initial));
  assert.ok(before.distanceTo(point.clone().project(camera)) < 1e-6);
});

test("foreground and people masks protect the same pixels as the filtered shader and clear on loss", () => {
  const group = new Group();
  const mask = new CameraMask(group);
  const people = new Uint8Array([255, 0, 0, 0]);
  mask.update(2, 2, people, new Uint8Array([0, 0, 0, 255]));
  assert.ok(mask.covers(0.25, 0.25));
  assert.ok(mask.covers(0.75, 0.75));
  assert.ok(!mask.covers(0.25, 0.75));
  assert.ok(mask.covers(0.49, 0.25) && !mask.covers(0.51, 0.25));
  mask.update(2, 2, people);
  assert.ok(!mask.covers(0.75, 0.75));
  mask.update(2, 2);
  assert.ok(!mask.covers(0.25, 0.25));
  assert.ok(!group.children[0].visible);
  mask.update(3, 1, new Uint8Array([0, 255, 0]));
  assert.ok(mask.covers(0.5, 0.5));
  assert.ok(!mask.covers(-0.1, 0.5));
  mask.dispose();
  assert.equal(group.children.length, 0);
});
