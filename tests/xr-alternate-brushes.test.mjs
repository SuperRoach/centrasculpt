import assert from "node:assert/strict";
import test from "node:test";
import {
  fixture,
  pose,
  press,
  release,
  start,
} from "../scripts/fixtures/move-precision-fixture.mjs";
import { RecoveryBrowserWorker } from "../scripts/fixtures/node-recovery-worker.mjs";
import { openSculptProject } from "../work/test-build/project.mjs";
import { encodeManualProject } from "../work/test-build/project-snapshot.mjs";
import { encodeRecovery } from "../work/test-build/recovery-client.mjs";
import {
  defaultToolPreferences,
  validateToolPreferences,
} from "../work/test-build/tool-preferences.mjs";
import { XRAlternateTool } from "../work/test-build/xr-alternate-tool.mjs";
import { toolBadge } from "../work/test-build/xr-tool-badge.mjs";

function setup(t) {
  const f = fixture(),
    alternate = new XRAlternateTool(f.tools),
    support = { ...structuredClone(f.s), connectionId: 2, role: "support" },
    step = () => alternate.update(support, f.s, true, f.move.active);
  t.after(() => {
    f.move.cancel();
    alternate.cancel();
    f.dispose();
  });
  step();
  return {
    ...f,
    alternate,
    support,
    step,
    hold() {
      press(support);
      step();
      support.buttons.trigger.justPressed = false;
    },
    release() {
      release(support);
      step();
    },
  };
}

test("only sculpting brushes can be assigned, and a mode change never edits or replaces an assignment", (t) => {
  const f = setup(t),
    { tools } = f;
  tools.select("clay");
  assert(tools.toggleBrushMode());
  assert.equal(tools.port.settings().mode, "subtract");
  for (const tool of ["smooth", "flatten", "inflate", "paint"]) {
    assert(tools.assignAlternate(tool));
    assert(tools.isAlternate(tool));
    assert.equal(tools.active, "clay");
    f.hold();
    assert(f.alternate.active);
    assert.equal(tools.active, tool);
    assert.equal(tools.archiveSettings.mode, "subtract");
    assert(!tools.assignAlternate("clay"));
    assert(!tools.toggleBrushMode());
    f.release();
    assert.equal(tools.port.settings().mode, "subtract");
  }
  for (const id of ["mask", "tube", "stamp", "transform", "cut", "edit-spline", "options"]) {
    assert(!tools.assignAlternate(id));
    assert(tools.isAlternate("paint"));
  }
  tools.select("paint");
  assert(tools.toggleBrushMode());
  assert.equal(tools.port.settings().mode, "paint-erase");
  assert(tools.assignAlternate("clay"));
  f.hold();
  assert.equal(tools.active, "clay");
  f.release();
  assert.equal(tools.port.settings().mode, "paint-erase");
  f.l.beginStroke();
  assert(!tools.toggleBrushMode());
  assert(!tools.assignAlternate("paint"));
  f.l.cancelStroke();
  tools.select("smooth");
  assert(!tools.toggleBrushMode());
  assert.equal(f.l.undoCount, 0);
});

test("Off, identical operations and unsupported primary tools never activate a hold", (t) => {
  const f = setup(t),
    { tools } = f;
  for (const id of ["clay", "paint", "smooth", "move", "mask", "tube", "stamp", "transform"]) {
    tools.select(id);
    if (!tools.assignAlternate(id)) tools.assignAlternate("paint");
    const primary = tools.active;
    f.hold();
    assert(!f.alternate.active);
    assert(!toolBadge(tools).alternate);
    assert.equal(tools.active, primary);
    f.release();
  }
  tools.select("smooth");
  for (const id of ["off", "opposite"]) {
    tools.alternateTool = id;
    f.hold();
    assert(!f.alternate.active);
    f.release();
  }
});

test("the badge follows the applied operation, and changing controllers disarms a held alternate", (t) => {
  const f = setup(t),
    { tools } = f;
  tools.select("clay");
  tools.toggleBrushMode();
  tools.assignAlternate("smooth");
  const clay = { icon: "clay", symbol: "−", alternate: false };
  assert.deepEqual(toolBadge(tools), clay);
  press(f.s);
  f.hold();
  assert.deepEqual(toolBadge(tools), clay);
  release(f.s);
  f.step();
  assert.deepEqual(toolBadge(tools), { icon: "smooth", symbol: "", alternate: true });
  f.s.connectionId++;
  f.step();
  assert.deepEqual(toolBadge(tools), clay);
  f.hold();
  assert.deepEqual(toolBadge(tools), clay);
  f.release();
  f.hold();
  assert(f.alternate.active);
});

test("Pinch from Clay preserves the last Move choice and detail-size settings, even on cancellation", (t) => {
  const f = setup(t),
    { tools } = f;
  tools.selectMoveVariant("scrape");
  tools.select("clay");
  tools.port.setSettings({ ...tools.port.settings(), mode: "subtract", radius: 0.015 });
  Object.assign(tools.move, { radius: 0.025, falloff: 3.5, precision: true });
  assert(tools.assignAlternate("move", "pinch"));
  const prefs = tools.snapshotPreferences(),
    original = { ...tools.move };
  f.hold();
  assert.equal(tools.active, "pinch");
  Object.assign(tools.move, { radius: 0.35, falloff: 1, precision: false });
  tools.path.axis = "x";
  assert.deepEqual(tools.snapshotPreferences(), prefs);
  assert.equal(tools.archiveSettings.radius, 0.12);
  f.alternate.cancel();
  assert.equal(tools.active, "clay");
  assert.equal(tools.port.settings().radius, 0.015);
  assert.equal(tools.port.settings().mode, "subtract");
  assert.deepEqual(tools.move, original);
  assert.equal(tools.path.axis, "free");
  tools.selectMoveGroup();
  assert.equal(tools.active, "scrape");
});

for (const variant of [
  "free",
  "non-elastic",
  "elastic",
  "rotate",
  "twist",
  "pinch",
  "crease",
  "scrape",
])
  test(`the Move shortcut remembers ${variant} independently of the primary and restores exact values`, (t) => {
    const f = setup(t),
      { tools } = f;
    const angular = variant === "rotate" || variant === "twist";
    const choice = angular ? "rotate-twist" : variant;
    tools.selectMoveVariant(choice);
    if (angular) tools.move.interaction = variant;
    assert(tools.assignAlternate("move"));
    assert(tools.isAlternate("move", choice));
    f.hold();
    assert(!f.alternate.active);
    f.release();

    if (angular) tools.move.interaction = variant === "rotate" ? "twist" : "rotate";
    else tools.selectMoveVariant(choice === "elastic" ? "free" : "elastic");
    Object.assign(tools.move, { radius: 0.012, falloff: 3.7, precision: true });
    const primary = tools.lastMoveVariant,
      original = { ...tools.move };
    f.hold();
    assert(f.alternate.active);
    assert.equal(tools.lastMoveVariant, choice);
    if (angular) assert.equal(tools.move.interaction, variant);
    Object.assign(tools.move, { radius: 0.4, falloff: 1.2, precision: false });
    f.release();
    assert(!f.alternate.active);
    assert.equal(tools.lastMoveVariant, primary);
    assert.deepEqual(tools.move, original);
  });

test("releasing a temporary Free Move during reconstruction keeps the operation through its single commit", async (t) => {
  const f = setup(t),
    { tools } = f;
  tools.selectMoveVariant("elastic");
  tools.assignAlternate("move", "free");
  Object.assign(tools.move, { falloff: 2.6, precision: true });
  const original = { ...tools.move };
  f.hold();
  start(f);
  assert.equal(f.move.capture.interaction, "free");
  const hand = pose(0.14, 0, 1.6);
  f.move.update(f.s, pose(), 32, true, hand);
  release(f.s);
  f.move.update(f.s, pose(), 48, true, hand);
  assert(f.l.deforming);
  f.release();
  assert(f.alternate.active);
  assert.deepEqual(toolBadge(tools), { icon: "move", symbol: "F", alternate: true });
  assert.equal(tools.lastMoveVariant, "free");
  assert(!tools.assignAlternate("paint"));
  for (let i = 0; f.move.active && i < 2000; i++)
    await new Promise((resolve) => setTimeout(resolve, 1));
  f.step();
  assert(!f.alternate.active);
  assert.deepEqual(toolBadge(tools), { icon: "move", symbol: "E", alternate: false });
  assert.deepEqual(tools.move, original);
  assert.equal(f.l.undoCount, 1);
  assert.equal(f.l.active.history.nextUndo.kind, "move");
  f.l.undo();
  assert.equal(f.l.undoCount, 0);
});

test("project and recovery snapshots retain the primary and assigned brush during a hold", async (t) => {
  const f = setup(t),
    { tools } = f;
  const originalWorker = globalThis.Worker;
  globalThis.Worker = RecoveryBrowserWorker;
  t.after(() => {
    globalThis.Worker = originalWorker;
  });
  const legacy = defaultToolPreferences();
  legacy.alternateTool = "clay";
  assert.equal(validateToolPreferences(legacy).alternateTool, "opposite");
  assert.throws(() => validateToolPreferences({ ...legacy, alternateTool: "stamp" }));
  tools.selectMoveVariant("elastic");
  tools.select("paint");
  tools.toggleBrushMode();
  for (const id of [
    "opposite",
    "off",
    "smooth",
    "clay-brush",
    "flatten",
    "inflate",
    "paint",
    "free",
    "non-elastic",
    "elastic",
    "twist",
    "rotate",
    "pinch",
    "crease",
    "scrape",
  ]) {
    tools.restorePreferences({ ...tools.snapshotPreferences(), alternateTool: id });
    const before = tools.snapshotPreferences();
    f.hold();
    const settings = tools.archiveSettings,
      prefs = tools.snapshotPreferences();
    assert.deepEqual(prefs, before);
    const data = encodeManualProject(f.l, settings, undefined, prefs);
    const recovery = await encodeRecovery(
      f.l,
      settings,
      undefined,
      prefs,
      new AbortController().signal,
      () => true,
    );
    f.release();
    for (const bytes of [data, recovery.data]) {
      const restored = openSculptProject(bytes);
      assert.equal(restored.settings.mode, "paint-erase");
      tools.restorePreferences(restored.toolPreferences);
      assert.equal(tools.alternateTool, id);
      assert.equal(tools.lastMoveVariant, "elastic");
    }
  }
});
