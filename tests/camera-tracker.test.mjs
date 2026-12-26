import assert from "node:assert/strict";
import test from "node:test";
import {
  cameraTransform,
  focalPixels,
  projectHomography,
} from "../work/test-build/camera-perspective.mjs";
import { CameraTracker } from "../work/test-build/camera-tracker.mjs";

function surface(seed, width = 180, height = 320) {
  const noise = new Uint8ClampedArray(width * height);
  for (let i = 0; i < noise.length; i++) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    noise[i] = seed >>> 24;
  }
  const data = noise.slice();
  for (let i = width + 1; i < data.length - width - 1; i++)
    data[i] =
      (noise[i] * 2 + noise[i - 1] + noise[i + 1] + noise[i - width] + noise[i + width]) / 6;
  return { width, height, data };
}

// Inverse-map the known pose at pixel centres, with bilinear interpolation.
function view({ width, height, data }, dx, dy, scale = 1, angle = 0, rgba = false, tilt = 0) {
  const output = new Uint8ClampedArray(data.length * (rgba ? 4 : 1));
  const c = Math.cos(angle) / scale,
    s = Math.sin(angle) / scale,
    cos = Math.cos(tilt),
    slope = Math.sin(tilt) / focalPixels(height);
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++) {
      const x = i + 0.5 - width / 2 - dx,
        y = j + 0.5 - height / 2 - dy;
      const tx = c * x + s * y,
        u0 = tx / (cos - tx * slope);
      const u = u0 + width / 2 - 0.5,
        v = (c * y - s * x) * (1 + u0 * slope) + height / 2 - 0.5;
      const ix = Math.floor(u),
        iy = Math.floor(v);
      if (ix < 0 || iy < 0 || ix + 1 >= width || iy + 1 >= height) continue;
      const rx = u - ix,
        ry = v - iy,
        k = ix + iy * width;
      const value =
        (data[k] * (1 - rx) + data[k + 1] * rx) * (1 - ry) +
        (data[k + width] * (1 - rx) + data[k + width + 1] * rx) * ry;
      const n = i + j * width;
      if (rgba) {
        output[4 * n] = value * 0.8 + 38;
        output[4 * n + 1] = value * 0.85 + 20;
        output[4 * n + 2] = value * 0.9 + 12;
        output[4 * n + 3] = 255;
      } else output[n] = value;
    }
  return { width, height, data: output };
}

function verify(found, frame, dx = 0, dy = 0, scale = 1, angle = 0) {
  const info = JSON.stringify({ found, dx, dy, scale, angle });
  assert(found, info);
  assert(Math.hypot(found.x - frame.width / 2 - dx, found.y - frame.height / 2 - dy) < 0.8, info);
  assert(Math.abs(found.scale - scale) < 0.018, info);
  assert(Math.abs(found.angle - angle) < 0.018, info);
}

test("camera tracks a moving textured patch through scale, clockwise roll and exposure changes", () => {
  const tracker = new CameraTracker();
  const source = surface(985);
  const initial = view(source, 0, 0, 1, 0, true);
  verify(tracker.update(initial), source);
  initial.data.fill(0); // A caller can reuse its ImageData buffer.
  for (let i = 1; i <= 12; i++) {
    const motion = [2.73 * i, -4.35 * i, 1 + 0.024 * i, 0.036 * i];
    verify(tracker.update(view(source, ...motion, i % 2 === 0)), source, ...motion);
  }
});

test("matched features recover a tilted surface and preserve the original anchor", () => {
  const tracker = new CameraTracker();
  const source = surface(839);
  const { width, height } = source;
  const initial = tracker.update(source);
  assert.equal(initial.confidence, 1);
  for (let n = 1; n <= 12; n++) {
    const tilt = n * 0.045;
    const pose = tracker.update(view(source, 0, 0, 1, 0, false, tilt));
    assert(pose && pose.confidence > 0.55 && pose.confidence <= 1);
    assert(cameraTransform(pose.homography, width, height));
    for (const x of [-50, 50])
      for (const y of [-50, 50]) {
        const p = projectHomography(pose.homography, x + width / 2, y + height / 2);
        const z = 1 + (x * Math.sin(tilt)) / focalPixels(height);
        assert(
          Math.hypot(p.x - width / 2 - (x * Math.cos(tilt)) / z, p.y - height / 2 - y / z) < 1,
          JSON.stringify({ tilt, pose }),
        );
      }
  }
  assert.equal(tracker.update(surface(14897)), null);
  verify(tracker.update(source), source);
});

test("a moving foreground covering part of the patch leaves the background anchor intact", () => {
  const tracker = new CameraTracker();
  const source = surface(120, 320, 180);
  tracker.update(source);
  const motion = [-13, 8, 0.95, -0.07];
  const frame = view(source, ...motion);
  const foreground = view(source, 5, -3);
  for (let row = 0; row < frame.height; row++) {
    const start = row * frame.width;
    frame.data.set(foreground.data.subarray(start, start + 120), start);
  }
  verify(tracker.update(frame), source, ...motion);
});

test("insufficient texture, occlusion and unrelated scenes report loss until relock or reset", () => {
  const tracker = new CameraTracker();
  const source = surface(31);
  const blank = { ...source, data: new Uint8ClampedArray(source.data.length).fill(130) };
  assert.equal(tracker.update(blank), null);
  const edge = { ...blank, data: blank.data.slice() };
  edge.data.fill(0, edge.data.length / 2);
  assert.equal(tracker.update(edge), null);
  verify(tracker.update(source), source);
  verify(tracker.update(view(source, 12, 14)), source, 12, 14);
  assert.equal(tracker.update(blank), null);
  const other = surface(6059);
  for (let i = 0; i < 3; i++) assert.equal(tracker.update(other), null);
  verify(tracker.update(view(source, -8, 2)), source, -8, 2);
  tracker.reset();
  verify(tracker.update(other), other);
  const landscape = surface(949, 319, 177);
  verify(tracker.update(landscape), landscape);
  verify(tracker.update(view(landscape, -10, 7)), landscape, -10, 7);
});

test("returning to the same camera pose does not accumulate drift", () => {
  const tracker = new CameraTracker();
  const source = surface(112);
  tracker.update(source);
  for (let i = 1; i <= 32; i++) {
    const f = Math.sin((i * Math.PI) / 16);
    const motion = [f * 29, -f * 11, 1 - f * 0.18, f * 0.17];
    verify(tracker.update(view(source, ...motion)), source, ...motion);
  }
  verify(tracker.update(source), source);
});

test("nearby repeating corners follow a small pan without jumping to a neighbouring tile", () => {
  const tracker = new CameraTracker();
  const source = surface(2);
  for (let i = 0; i < source.data.length; i++) {
    const x = Math.floor((i % source.width) / 16);
    const y = Math.floor(i / source.width / 16);
    source.data[i] = (x + y) % 2 ? 255 : 0;
  }
  verify(tracker.update(source), source);
  for (const [dx, dy] of [
    [2, 2],
    [4, 1],
    [7, 9],
    [10, 4],
  ]) {
    verify(tracker.update(view(source, dx, dy)), source, dx, dy);
  }
});
