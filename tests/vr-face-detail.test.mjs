import assert from "node:assert/strict";
import test from "node:test";
import { fixture, pose, release, start } from "../scripts/fixtures/move-precision-fixture.mjs";
import { fineBrushMinimum } from "../work/test-build/brush-settings.mjs";
import { newClayVolume } from "../work/test-build/clay-volume.mjs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { XRBrushSizing } from "../work/test-build/xr-brush-sizing.mjs";

test("refining a 64³ head unlocks small, independently adjustable Move and Clay radii", async () => {
  const f = fixture();
  const l = new IndependentLayers(createBaseProject(newClayVolume(64), f.l.project.settings));
  f.l.dispose();
  f.replace(l);
  f.tools.port.minimumRadius = () =>
    fineBrushMinimum(l.active.volume.step * l.active.layer.transform.scale[0]);
  const original = l.active.layer.id;
  try {
    assert.equal(f.tools.minimumRadius, 0.12);
    const refined = await l.refineActive();
    const afterRefine = l.undoCount;
    assert.equal(l.active.volume.resolution, 127);
    assert.equal(f.tools.minimumRadius, l.active.volume.step * 2);
    assert(f.tools.setBrushRadius(0.065));
    f.tools.adjust("move-radius", 1);
    assert.equal(f.tools.brushRadius, 0.07);
    assert.equal(f.tools.snapshotPreferences().move.radius, 0.12);
    assert.equal(f.tools.move.radius, 0.07);
    start(f, pose(0.15));
    assert.equal(f.move.capture.radius, 0.07);
    assert(f.move.liveSizing.setMoveRadius(0.001));
    assert.equal(f.move.preview.field.radius, l.active.volume.step * 2);
    f.move.cancel();
    release(f.s);
    assert.equal(l.undoCount, afterRefine);
    l.select(original);
    assert.equal(f.tools.brushRadius, 0.12);
    l.select(refined.id);
    assert.equal(f.tools.brushRadius, l.active.volume.step * 2);
    for (const tool of ["move", "clay", "smooth"]) {
      f.tools.select(tool);
      f.tools.setBrushRadius(0.065);
      const sizing = new XRBrushSizing(f.tools);
      f.s.stick.y = 0;
      sizing.update(f.s, [f.s], 0, true, false);
      f.s.stick.y = -0.54;
      assert(sizing.update(f.s, [f.s], 50, true, false));
      assert(
        f.tools.brushRadius > 0.065 && f.tools.brushRadius < 0.065 * Math.exp(0.5 * 0.9 * 0.05),
      );
      assert.match(sizing.feedback, /Fine/);
      f.tools.setBrushRadius(0.065);
      f.s.stick.y = -1;
      sizing.update(f.s, [f.s], 100, true, false);
      assert(Math.abs(f.tools.brushRadius - 0.065 * Math.exp(0.9 * 0.05)) < 1e-10);
    }
    f.tools.select("move");
    assert.equal(f.tools.move.radius, f.tools.brushRadius);
  } finally {
    f.dispose();
  }
});
