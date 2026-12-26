import assert from "node:assert/strict";
import test from "node:test";
import { CameraForeground } from "../work/test-build/camera-foreground.mjs";
import {
  inverseHomography,
  projectHomography,
  trackingPose,
} from "../work/test-build/camera-perspective.mjs";

const width = 148,
  height = 320;
const initial = { x: width / 2, y: height / 2, scale: 1, angle: 0 };
const moved = { x: 88, y: 142, scale: 0.92, angle: 0.14 };

// Evaluate the same textured plane at two camera poses. Outside the original
// frame we reveal new high-contrast content that must not cause occlusion.
function frame(pose, light = 0) {
  const data = new Uint8ClampedArray(width * height * 4);
  const a = Math.cos(pose.angle) / pose.scale,
    b = Math.sin(pose.angle) / pose.scale;
  const inverse = pose.homography && inverseHomography(pose.homography);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const transformed = inverse && projectHomography(inverse, x + 0.5, y + 0.5);
      const u = transformed?.x ?? (x + 0.5 - pose.x) * a + (y + 0.5 - pose.y) * b + width / 2;
      const v = transformed?.y ?? (y + 0.5 - pose.y) * a - (x + 0.5 - pose.x) * b + height / 2;
      const outside = u < 0 || v < 0 || u >= width || v >= height;
      const edge = (Math.floor(u / 19) + Math.floor(v / 17)) % 2;
      const value = outside
        ? 255
        : 94 + 18 * Math.sin(u * 0.27) + 15 * Math.cos(v * 0.21) + edge * 45;
      const i = 4 * (y * width + x);
      data[i] = value + light;
      data[i + 1] = value + light * 0.8;
      data[i + 2] = value + light * 0.7;
      data[i + 3] = 255;
    }
  return { width, height, data };
}

function fill(image, x0, y0, w, h, rgb) {
  for (let y = y0; y < y0 + h; y++)
    for (let x = x0; x < x0 + w; x++) image.data.set(rgb, 4 * (y * width + x));
}

test("compensates camera motion, subpixel error and exposure without masking borders", () => {
  const f = new CameraForeground();
  const start = frame(initial);
  assert(!f.update(start, initial).some(Boolean));
  start.data.fill(0);
  const mask = f.update(frame(moved, 22), {
    ...moved,
    x: moved.x + 0.7,
    y: moved.y - 0.6,
    angle: moved.angle + 0.002,
  });
  assert.equal(mask.length, width * height);
  assert(mask.filter((value) => value >= 128).length < width * height * 0.003);
  assert.equal(mask[(height / 2) * width + 4], 0);
});

test("a perspective change alone leaves the mask clear while new objects still occlude", () => {
  const f = new CameraForeground();
  f.update(frame(initial), initial);
  const pose = trackingPose([0.91, 0.08, 10, 0.15, 1, -5, 0.0015, -0.0003, 1], width, height, 1);
  const scene = frame(pose, 10);
  assert(!f.update(scene, pose).some(Boolean));
  fill(scene, 58, 105, 30, 50, [234, 51, 62]);
  assert.equal(f.update(scene, pose)[130 * width + 75], 255);
  assert(!f.update(scene, { ...pose, homography: new Array(9).fill(0) }).some(Boolean));
});

test("a passing object masks only its current position and clearing or resetting removes it", () => {
  const f = new CameraForeground();
  f.update(frame(initial), initial);
  const scene = frame(moved, 12);
  fill(scene, 62, 90, 48, 85, [221, 101, 35]);
  fill(scene, 44, 206, 4, 4, [0, 0, 0]);
  const mask = f.update(scene, moved);
  assert(mask[130 * width + 86] > 200);
  assert.equal(mask[208 * width + 46], 0);
  assert(mask.filter((value) => value > 150).length > 48 * 85 * 0.75);
  assert(mask.filter(Boolean).length < 48 * 85 * 1.2);
  assert(!f.update(frame(moved), moved).some(Boolean));
  f.reset();
  assert(!f.update(scene, initial).some(Boolean));
  assert(!f.update(scene, initial).some(Boolean));
});

test("uncertain poses and broad scene changes suppress the mask", () => {
  const f = new CameraForeground();
  f.update(frame(initial), initial);
  const scene = frame(initial);
  fill(scene, 0, 0, width, height, [255, 255, 255]);
  assert(!f.update(scene, initial).some(Boolean));
  assert(!f.update(scene, { ...moved, x: 500 }).some(Boolean));
  assert(!f.update(scene, { ...moved, scale: 0 }).some(Boolean));
  const rotated = f.update(
    { width: height, height: width, data: scene.data },
    { x: height / 2, y: width / 2, scale: 1, angle: 0 },
  );
  assert(!rotated.some(Boolean));
});

test("grayscale frames handle dark objects entering a bright surface", () => {
  const f = new CameraForeground();
  const image = { width, height, data: new Uint8ClampedArray(width * height).fill(180) };
  f.update(image, initial);
  for (let y = 35; y < 80; y++) image.data.fill(15, y * width + 38, y * width + 73);
  const mask = f.update(image, initial);
  assert.equal(mask[50 * width + 56], 255);
  assert.equal(mask[50 * width + 90], 0);
});

test("a saved grayscale reference does not mask the original colours on relock", () => {
  const foreground = new CameraForeground();
  const image = frame(initial);
  fill(image, 54, 100, 40, 75, [237, 40, 88]);
  const gray = Uint8ClampedArray.from({ length: width * height }, (_, i) => {
    const p = i * 4;
    return (77 * image.data[p] + 150 * image.data[p + 1] + 29 * image.data[p + 2]) >> 8;
  });
  foreground.update({ width, height, data: gray }, initial);
  assert(!foreground.update(image, initial).some(Boolean));
  fill(image, 54, 100, 40, 75, [240, 245, 250]);
  assert.equal(foreground.update(image, initial)[125 * width + 74], 255);
});
