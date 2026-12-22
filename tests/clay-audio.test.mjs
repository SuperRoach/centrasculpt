import assert from "node:assert/strict";
import test from "node:test";
import { bindXRSound, brushRate } from "../work/test-build/clay-audio.mjs";

test("Visible XR sessions retry audio on entry, controller input and focus recovery", () => {
  const xr = new EventTarget();
  const session = new EventTarget();
  xr.getSession = () => session;
  session.visibilityState = "visible";
  let retries = 0;
  bindXRSound(xr, () => retries++);
  xr.dispatchEvent(new Event("sessionstart"));
  assert.equal(retries, 1);
  session.dispatchEvent(new Event("selectstart"));
  session.dispatchEvent(new Event("squeezestart"));
  assert.equal(retries, 3);
  session.visibilityState = "visible-blurred";
  session.dispatchEvent(new Event("visibilitychange"));
  session.dispatchEvent(new Event("selectstart"));
  assert.equal(retries, 3);
  session.visibilityState = "visible";
  session.dispatchEvent(new Event("visibilitychange"));
  assert.equal(retries, 4);
  xr.dispatchEvent(new Event("sessionend"));
  session.dispatchEvent(new Event("selectstart"));
  assert.equal(retries, 4);
});

test("Clay pitch follows radius through fine and standard sizes, with reversible direction", () => {
  const sizes = [0.005, 0.02, 0.06, 0.12, 0.22, 0.44, 0.5];
  const rates = sizes.map((r) => brushRate(r, "higher"));
  assert.equal(brushRate(0.22, "higher"), 1);
  assert.equal(brushRate(0.44, "higher"), 2 ** (4 / 12));
  for (const [i, r] of sizes.entries()) {
    if (i) assert(rates[i] > rates[i - 1]);
    assert(Math.abs(rates[i] * brushRate(r, "lower") - 1) < 1e-9);
    assert.equal(brushRate(r, "fixed"), 1);
  }
  for (const r of [NaN, Infinity, 0, -1]) assert.equal(brushRate(r, "higher"), 1);
});
