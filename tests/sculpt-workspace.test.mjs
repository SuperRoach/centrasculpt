import assert from "node:assert/strict";
import test from "node:test";
import { createHeadlessEditor } from "../scripts/headless-enclosure.mjs";
import { fineBrushMinimum } from "../work/test-build/brush-settings.mjs";
import { ClayPathControls } from "../work/test-build/clay-path.mjs";
import { ClayStrokeSession } from "../work/test-build/clay-stroke-session.mjs";
import {
  headsetGuide,
  SculptGuide,
  sculptTarget,
  selectionAdvice,
} from "../work/test-build/sculpt-guide.mjs";
import { XRControllerRoles } from "../work/test-build/xr-controller-roles.mjs";
import { XRWorldMenu } from "../work/test-build/xr-world-menu.mjs";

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

test("tips follow the actual selection, including parent flags, without changing history", () => {
  const { layers } = createHeadlessEditor();
  try {
    const guide = new SculptGuide(false);
    guide.reset();
    assert.equal(sculptTarget(layers), "empty");
    const sphere = layers.create();
    assert.equal(sculptTarget(layers), "clay");
    const group = layers.createGroup();
    assert.equal(sculptTarget(layers), "assembly");
    layers.reparent(sphere.id, group);
    layers.select(sphere.id);
    for (const [flag, value, expected] of [
      ["visible", false, "hidden"],
      ["locked", true, "locked"],
    ]) {
      layers.setNodeFlag(group, flag, value);
      const undo = layers.undoCount;
      assert.equal(sculptTarget(layers), expected);
      assert.match(guide.prompt(sculptTarget(layers)), /Layers/);
      assert.equal(layers.undoCount, undo);
      assert.equal(guide.count, 0);
      layers.setNodeFlag(group, flag, !value);
    }
    sphere.primitive = { kind: "box", width: 1, height: 1, depth: 1 };
    assert.equal(sculptTarget(layers), "analytic");
    assert.throws(() => layers.beginStroke(), /parametric/);
    sphere.primitive = undefined;
    assert.equal(guide.count, 0);
    guide.reset(true);
    assert.equal(guide.prompt("analytic"), "");
  } finally {
    layers.dispose();
  }
});
test("a detail region can receive its first stroke on its host", () => {
  const { layers } = createHeadlessEditor();
  try {
    const guide = new SculptGuide(false);
    guide.reset();
    layers.active.layer.detail = { hostId: "host" };
    assert.equal(sculptTarget(layers), "raise");
    layers.active.layer.operation = "difference";
    assert.equal(sculptTarget(layers), "recess");
    assert.equal(selectionAdvice("recess"), "");
    assert.match(guide.prompt("recess"), /Add carves/);
  } finally {
    layers.dispose();
  }
});
test("no-op and cancelled clay do not advance. A real stroke undoes with reconstruction queued", () => {
  const { layers } = createHeadlessEditor();
  try {
    layers.create(64, true, "sparse");
    const session = new ClayStrokeSession(() => layers);
    const guide = new SculptGuide(false);
    guide.reset();
    session.onCommit = (mode) => guide.mark(mode);
    const begin = () =>
      session.begin(
        { ...layers.project.settings, mode: "add", radius: 0.44 },
        new ClayPathControls(),
        0,
        true,
      );
    begin();
    session.pauseSurface(10);
    session.end();
    begin();
    session.sample({ x: 0, y: 0, z: 0 }, 11);
    session.cancel();
    assert.equal(guide.count, 0);
    const before = layers.undoCount;
    begin();
    for (const [i, x] of [-0.5, 0, 0.5, 0, -0.5].entries())
      session.sample({ x, y: 0, z: 0 }, 11 * (i + 1));
    session.end();
    assert.equal(guide.count, 1);
    assert.equal(layers.undoCount, before + 1);
    assert(layers.pendingChunks > 0);
    assert(layers.undo());
    while (layers.pendingChunks) layers.drainSparseMeshes();
    assert.equal(layers.active.triangles, 0);
    assert.equal(layers.undoCount, before);
  } finally {
    layers.dispose();
  }
});
test("reopen requires the saved entry, including out-of-order saves", () => {
  const guide = new SculptGuide(false);
  guide.reset();
  guide.saved("first");
  guide.saved("replacement");
  guide.opened("first");
  assert.equal(guide.count, 1);
  guide.opened("replacement");
  assert.equal(guide.count, 2);
  assert.equal(guide.action, "add");
  guide.reset(true);
  guide.saved("new");
  assert.equal(guide.text, "");
});
test("headset preferences dismiss and replay tips independently for either Tool hand", () => {
  const { layers } = createHeadlessEditor();
  try {
    const menu = new XRWorldMenu({ port: { layers: () => layers }, busy: false });
    menu.section = "preferences";
    for (const hand of ["left", "right"]) {
      const roles = new XRControllerRoles();
      roles.setDominant(hand);
      headsetGuide.reset();
      assert.match(headsetGuide.text, /Tool trigger/);
      assert.equal(roles.bindingsFor(hand).trigger, "sculpt-stamp-apply");
      headsetGuide.mark("add");
      assert.match(headsetGuide.prompt("clay", true), /Support/);
      assert.equal(roles.bindingsFor(roles.support).trigger, "hold-alternate-tool");
      assert.match(headsetGuide.prompt("assembly", true), /Layers/);
      assert(menu.activate("world-sculpt-tips"));
      assert.equal(headsetGuide.prompt("empty"), "");
      assert.match(
        menu.content().buttons.find((b) => b.id === "world-sculpt-tips").label,
        /Replay/,
      );
      assert(menu.activate("world-sculpt-tips"));
      assert.equal(headsetGuide.count, 0);
    }
  } finally {
    layers.dispose();
  }
});
