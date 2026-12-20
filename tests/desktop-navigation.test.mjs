import assert from "node:assert/strict";
import test from "node:test";
import { PerspectiveCamera, Vector3 } from "three";
import { flipDesktopView, setDesktopView } from "../work/test-build/desktop-navigation.mjs";

test("Flip preserves height and framing around an off-centre target and reverses exactly", () => {
  const camera = new PerspectiveCamera();
  const target = new Vector3(5, -8, 2);
  const start = new Vector3(3, -5, 7);
  camera.position.copy(start);
  assert.equal(flipDesktopView(camera, target, "Perspective"), "Perspective");
  assert.deepEqual(camera.position.toArray(), [7, -5, -3]);
  assert.deepEqual(camera.up.toArray(), [0, 1, 0]);
  assert.equal(camera.position.distanceTo(target), start.distanceTo(target));
  flipDesktopView(camera, target, "Perspective");
  assert.deepEqual(camera.position.toArray(), start.toArray());
  assert.deepEqual(target.toArray(), [5, -8, 2]);
});

test("Top and Bottom flip vertically even when the target is below the origin", () => {
  const camera = new PerspectiveCamera();
  const target = new Vector3(5, -8, 2);
  camera.position.set(8, -8, 2);
  setDesktopView(camera, target, "Top");
  assert.deepEqual(camera.position.toArray(), [5, -5, 2]);
  assert.equal(flipDesktopView(camera, target, "Top"), "Bottom");
  assert.deepEqual(camera.position.toArray(), [5, -11, 2]);
  assert.deepEqual(camera.up.toArray(), [0, 0, 1]);
  assert.equal(flipDesktopView(camera, target, "Bottom"), "Top");
  assert.deepEqual(camera.position.toArray(), [5, -5, 2]);
  assert.deepEqual(camera.up.toArray(), [0, 0, -1]);
  setDesktopView(camera, target, "Side");
  assert.equal(flipDesktopView(camera, target, "Side"), "Side");
  assert.deepEqual(camera.position.toArray(), [2, -8, 2]);
  assert.deepEqual(camera.up.toArray(), [0, 1, 0]);
});
