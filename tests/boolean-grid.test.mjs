import assert from "node:assert/strict";
import test from "node:test";
import { ShaderLib } from "three";
import { BooleanGrid } from "../work/test-build/boolean-grid.mjs";

function gridFixture(t) {
  const grid = new BooleanGrid();
  t.after(() => grid.dispose());
  const shader = { ...ShaderLib.basic, uniforms: {} };
  grid.material.onBeforeCompile(shader);
  assert.match(shader.vertexShader, /gridPoint = position.xz/);
  assert.match(shader.fragmentShader, /length\(gridPoint\)/);
  return (preview, time, reduced = false) => {
    grid.sync(preview, time, reduced);
    const { x, y, z } = shader.uniforms.gridPulse.value;
    return { glow: x, radius: y, wave: z };
  };
}

test("Boolean grid pulses during draft and refinement, then sweeps out and settles", (t) => {
  const frame = gridFixture(t);
  const preview = { pending: true, busy: true };
  const start = frame(preview, 0);
  assert.ok(start.glow > 0);
  assert.notEqual(start.glow, frame(preview, 300).glow);
  assert.equal(start.wave, 0);
  Object.assign(preview, { stats: {}, draftReady: true, busy: false });
  assert.ok(frame(preview, 400).wave > 0);
  preview.busy = true;
  assert.ok(frame(preview, 600).radius > 0);
  assert.ok(frame(preview, 1800).glow > 0);
  assert.equal(frame(preview, 1800).wave, 0);
  Object.assign(preview, { pending: false, busy: false, draftReady: false });
  const ready = frame(preview, 1900);
  const later = frame(preview, 2250);
  assert.ok(ready.glow > later.glow);
  assert.ok(later.radius > ready.radius && later.wave > 0 && later.wave < ready.wave);
  assert.equal(frame(preview, 3300).wave, 0);
  assert.equal(frame(preview, 3300).glow, 0);
});

test("fast refinement continues the draft wave without a second flash", (t) => {
  const frame = gridFixture(t);
  const preview = { pending: true };
  frame(preview, 0);
  Object.assign(preview, { stats: {}, draftReady: true });
  frame(preview, 100);
  const draft = frame(preview, 240);
  Object.assign(preview, { pending: false, draftReady: false });
  assert.ok(frame(preview, 250).radius > draft.radius);
});

test("dragging during refinement cancels the draft wave and keeps the pulse", (t) => {
  const frame = gridFixture(t);
  const preview = { pending: true };
  frame(preview, 0);
  Object.assign(preview, { stats: {}, draftReady: true });
  assert.ok(frame(preview, 100).wave > 0);
  Object.assign(preview, { interactionActive: true, draftReady: false });
  const drag = frame(preview, 200);
  assert.equal(drag.wave, 0);
  assert.ok(drag.glow > 0);
  Object.assign(preview, { interactionActive: false, pending: false });
  assert.ok(frame(preview, 300).wave > 0);
});

test("interaction never celebrates intermediate builds or stale results", (t) => {
  const frame = gridFixture(t);
  const preview = { interactionActive: true, stats: {} };
  assert.ok(frame(preview, 0).glow > 0);
  assert.equal(frame(preview, 500).wave, 0);
  preview.interactionActive = false;
  preview.busy = true;
  frame(preview, 600);
  preview.busy = false;
  assert.ok(frame(preview, 700).wave > 0);
  assert.equal(frame(undefined, 800).wave, 0);
  assert.equal(frame(preview, 900).wave, 0);
  preview.pending = true;
  frame(preview, 1000);
  assert.equal(frame({ stats: {} }, 1100).wave, 0);
  frame(preview, 1200);
  preview.failed = true;
  const failed = frame(preview, 1300);
  assert.equal(failed.glow, 0);
  assert.equal(failed.wave, 0);
});

test("reduced motion keeps a steady tint and skips the completion wave", (t) => {
  const frame = gridFixture(t);
  const preview = { pending: true, stats: {} };
  const steady = frame(preview, 0, true);
  assert.ok(steady.glow > 0);
  assert.deepEqual(frame(preview, 450, true), steady);
  preview.pending = false;
  assert.equal(frame(preview, 650, true).glow, 0);
  assert.equal(frame(preview, 700).wave, 0);
});
