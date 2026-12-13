import assert from "node:assert/strict";
import test from "node:test";
import { createHeadlessEditor } from "../scripts/headless-enclosure.mjs";
import { fineBrushMinimum } from "../work/test-build/brush-settings.mjs";
import { SculptGuide } from "../work/test-build/sculpt-guide.mjs";

test("guide tracks unique actions in any order and supports dismissal and replay", () => {
  const g = new SculptGuide(false);
  g.reset();
  g.mark("undo");
  g.mark("undo");
  g.mark("paint");
  assert.equal(g.count, 1);
  assert.equal(g.action, "add");
  g.mark("add");
  assert.equal(g.action, "subtract");
  g.reset(true);
  assert.equal(g.text, "");
  g.reset();
  assert.equal(g.count, 0);
  const xr = new SculptGuide(true);
  xr.reset();
  assert.match(xr.text, /Tool trigger/);
});
test("fine working radius follows the actual spacing and keeps safe endpoints", () => {
  assert.equal(fineBrushMinimum(1), 0.12);
  assert.equal(fineBrushMinimum(0.02), 0.04);
  assert.equal(fineBrushMinimum(0.001), 0.005);
  assert.equal(fineBrushMinimum(NaN), 0.12);
});
test("scene summary exposes capacity and active grid without editing", () => {
  const { layers, api } = createHeadlessEditor();
  try {
    const revision = api.revision;
    const result = api.query({ type: "scene.summary" });
    assert(result.ok);
    const { activeGrid, capacity, reconstruction } = result.value;
    assert.equal(activeGrid.layerId, layers.active.layer.id);
    assert.equal(capacity.layers, 1);
    assert(capacity.trackedBytes > 0);
    assert.equal(
      activeGrid.spacingMM[0],
      layers.active.volume.step * result.value.millimetresPerModelUnit,
    );
    assert.equal(reconstruction.pendingChunks, layers.pendingChunks);
    assert.equal(api.revision, revision);
    assert.equal(layers.undoCount, 0);
  } finally {
    layers.dispose();
  }
});
