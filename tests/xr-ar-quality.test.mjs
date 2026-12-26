import assert from "node:assert/strict";
import test from "node:test";
import { ARFrameQuality } from "../work/test-build/xr-ar-quality.mjs";

test("AR quality ignores isolated stalls, backs off under load, then waits for a stable recovery", () => {
  const quality = new ARFrameQuality();
  let time = 0;
  const frames = (n, ms, rate) => {
    for (let i = 0; i < n; i++) {
      time += ms;
      quality.frame(time, rate);
    }
  };
  frames(60, 17);
  frames(1, 95);
  frames(60, 17);
  assert.equal(quality.reduced, false);
  frames(70, 33);
  assert.equal(quality.reduced, true);
  frames(120, 17);
  assert.equal(quality.reduced, true);
  quality.pause();
  frames(70, 17);
  assert.equal(quality.reduced, true);
  frames(120, 17);
  assert.equal(quality.reduced, false);
  frames(70, 33);
  assert.equal(quality.reduced, true);
  quality.reset();
  assert.equal(quality.reduced, false);
});

test("30 Hz camera sessions, hidden time and wrong timestamps are not missed frames", () => {
  const quality = new ARFrameQuality();
  for (let i = 0; i < 120; i++) quality.frame(i * 33, 30);
  for (const t of [NaN, 1, 0, 2000, 3000]) quality.frame(t);
  assert.equal(quality.reduced, false);
});
