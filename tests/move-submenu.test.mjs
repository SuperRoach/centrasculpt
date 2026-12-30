import assert from "node:assert/strict";
import test from "node:test";
import { Group, Matrix4, PerspectiveCamera, Scene } from "three";
import { RecoveryBrowserWorker } from "../scripts/fixtures/node-recovery-worker.mjs";
import {
  EDITOR_TOOLS,
  EditorToolState,
  MOVE_VARIANT_LABELS,
  VR_WHEEL_TOOLS,
} from "../work/test-build/editor-tool-state.mjs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { openSculptProject, saveSculptProject } from "../work/test-build/project.mjs";
import { encodeRecovery } from "../work/test-build/recovery-client.mjs";
import { SDFVolume } from "../work/test-build/sdf.mjs";
import { ShapePreviewModel } from "../work/test-build/shape-preview.mjs";
import {
  defaultToolPreferences,
  MOVE_VARIANTS,
  validateToolPreferences,
} from "../work/test-build/tool-preferences.mjs";
import { XRAlternateTool } from "../work/test-build/xr-alternate-tool.mjs";
import { XRClayStroke } from "../work/test-build/xr-clay-stroke.mjs";
import { XRMenuModel } from "../work/test-build/xr-menu-model.mjs";
import { XRSceneRig } from "../work/test-build/xr-scene.mjs";

const settings = {
  mode: "add",
  radius: 0.22,
  strength: 0.35,
  hardness: 0.1,
  camera: { position: [2, 2, 3], target: [0, 0, 0] },
};
function fixture() {
  const l = new IndependentLayers(createBaseProject(new SDFVolume(33), settings)),
    shape = new ShapePreviewModel(l.project.activeLayerId);
  let state = { ...settings },
    mode = "sculpt",
    busy = false;
  const tools = new EditorToolState({
    layers: () => l,
    shape,
    settings: () => state,
    setSettings: (v) => (state = v),
    mode: () => mode,
    selectTool: (t) => {
      shape.setEnabled(t === "stamp", l.project.layerStack);
      mode = t === "transform" ? "translate" : "sculpt";
      if (t === "clay" || t === "smooth")
        state = { ...state, mode: t === "clay" ? "add" : "smooth" };
    },
    selectTransform: (m) => (mode = m),
    busy: () => busy,
    changed() {},
  });
  return {
    l,
    tools,
    model: new XRMenuModel(tools),
    setBusy: (v) => (busy = v),
    dispose: () => l.dispose(),
  };
}
const engine = (v) => (["pinch", "crease", "scrape"].includes(v) ? v : "move");
const state = (role) => ({
  role,
  connectionId: role === "tool" ? 1 : 2,
  connected: true,
  tracked: true,
  gripTracked: true,
  buttons: { trigger: { pressed: false, justPressed: false, rawValue: 0 } },
});
test("wheel removes three grouped brushes while registry and desktop exact-engine access remain", () => {
  const f = fixture();
  try {
    f.model.setRequest("tool-wheel");
    assert.deepEqual(
      VR_WHEEL_TOOLS.map((t) => t.id),
      ["clay", "smooth", "flatten", "inflate", "stamp", "move", "tube", "transform", "cut"],
    );
    assert.equal(EDITOR_TOOLS.length, 14);
    for (const tool of ["pinch", "crease", "scrape"]) {
      assert(!f.model.content().buttons.some((b) => b.id === `tool:${tool}`));
      f.tools.select(tool);
      assert.equal(f.tools.active, tool);
      assert.equal(f.tools.port.settings().mode, tool);
      assert(f.model.content().buttons.find((b) => b.id === "tool:move").selected);
    }
    assert.equal(f.l.undoCount, 0);
  } finally {
    f.dispose();
  }
});
for (const variant of MOVE_VARIANTS)
  test(`${variant}: submenu routes original engine, shows only relevant settings, recalls across menus and other tools`, () => {
    const f = fixture();
    try {
      const values = f.l.active.volume.values.slice(),
        geometry = f.l.active.surface.group.children.map((m) => m.geometry);
      f.model.setRequest("tool-wheel");
      f.model.activate("tool:move");
      assert.equal(f.model.page, "tool-wheel");
      f.model.activate("options");
      f.model.activate("move-variants");
      assert.equal(f.tools.active, "move");
      assert.equal(f.tools.move.mode, "non-elastic");
      assert.deepEqual(
        f.model
          .content()
          .buttons.filter((b) => b.id.startsWith("move-variant:"))
          .map((b) => b.id.slice(13)),
        MOVE_VARIANTS,
      );
      f.model.activate(`move-variant:${variant}`);
      assert.equal(f.tools.active, engine(variant));
      assert.equal(f.tools.lastMoveVariant, variant);
      assert(f.model.content().title.includes("MOVE"));
      assert(f.tools.contextLabel.includes(MOVE_VARIANT_LABELS[variant]));
      const ids = f.tools.options().map((o) => o.id);
      assert.equal(ids[0], "move-variants");
      if (engine(variant) !== "move") {
        assert(ids.includes("strength"));
        assert(ids.includes("symmetry"));
        assert(
          !ids.some((id) =>
            ["move-radius", "move-falloff", "move-stiffness", "move-mode"].includes(id),
          ),
        );
      } else {
        assert(ids.includes("move-radius"));
        assert(!ids.includes("hardness"));
        assert.equal(ids.includes("move-stiffness"), variant === "elastic");
        assert.equal(ids.includes("move-snap"), variant === "rotate-twist" || variant === "free");
        assert.equal(ids.includes("move-strength"), variant !== "rotate-twist");
      }
      f.model.setRequest(null);
      f.model.setRequest("tool-options");
      assert.equal(f.tools.lastMoveVariant, variant);
      f.tools.select("clay");
      f.model.setRequest("tool-wheel");
      f.model.activate("tool:move");
      assert.equal(f.model.page, "tool-wheel");
      f.model.activate("options");
      f.model.activate("move-variants");
      assert.equal(f.tools.active, engine(variant));
      assert.equal(f.tools.lastMoveVariant, variant);
      assert(f.model.content().buttons.find((b) => b.id === `move-variant:${variant}`).selected);
      assert.deepEqual(f.l.active.volume.values, values);
      assert.deepEqual(
        f.l.active.surface.group.children.map((m) => m.geometry),
        geometry,
      );
      assert.equal(f.l.undoCount, 0);
    } finally {
      f.dispose();
    }
  });
for (const variant of MOVE_VARIANTS)
  test(`Support alternate restores ${variant}, exact settings and Move configuration after release/cancel`, () => {
    const f = fixture(),
      support = state("support"),
      tool = state("tool"),
      alternate = new XRAlternateTool(f.tools);
    try {
      f.tools.selectMoveVariant(variant);
      f.tools.alternateTool = "smooth";
      f.tools.path.steady = 35;
      const prefs = f.tools.snapshotPreferences(),
        original = f.tools.port.settings();
      alternate.update(support, tool, true, false);
      Object.assign(support.buttons.trigger, { pressed: true, justPressed: true });
      alternate.update(support, tool, true, false);
      assert.equal(f.tools.active, "smooth");
      Object.assign(support.buttons.trigger, { pressed: false, justPressed: false });
      alternate.update(support, tool, true, true);
      assert.equal(f.tools.active, "smooth");
      alternate.update(support, tool, true, false);
      assert.equal(f.tools.active, engine(variant));
      assert.equal(f.tools.lastMoveVariant, variant);
      assert.deepEqual(f.tools.port.settings(), original);
      assert.deepEqual(f.tools.snapshotPreferences(), prefs);
      Object.assign(support.buttons.trigger, { pressed: true, justPressed: true });
      alternate.update(support, tool, true, false);
      alternate.cancel();
      assert.equal(f.tools.lastMoveVariant, variant);
      assert.equal(f.tools.active, engine(variant));
      assert.equal(f.l.undoCount, 0);
    } finally {
      f.dispose();
    }
  });
test("native and actual recovery retain remembered brush while another tool is active; legacy Move preferences migrate without engine changes", async () => {
  const f = fixture(),
    worker = globalThis.Worker;
  globalThis.Worker = RecoveryBrowserWorker;
  try {
    for (const variant of MOVE_VARIANTS) {
      f.tools.selectMoveVariant(variant);
      f.tools.select("clay");
      const prefs = f.tools.snapshotPreferences();
      f.l.project.toolPreferences = prefs;
      const project = openSculptProject(saveSculptProject(f.l.project));
      f.tools.restorePreferences(project.toolPreferences);
      f.tools.selectMoveGroup();
      assert.equal(f.tools.lastMoveVariant, variant);
      f.tools.select("clay");
      const recovered = await encodeRecovery(
        f.l,
        settings,
        undefined,
        prefs,
        new AbortController().signal,
        () => true,
      );
      f.tools.restorePreferences(openSculptProject(recovered.data).toolPreferences);
      f.tools.selectMoveGroup();
      assert.equal(f.tools.lastMoveVariant, variant);
    }
    const old = defaultToolPreferences();
    old.move.mode = "elastic";
    old.move.interaction = "translate";
    delete old.move.placement;
    f.tools.select("clay");
    f.tools.restorePreferences(old);
    f.tools.selectMoveGroup();
    assert.equal(f.tools.move.mode, "elastic");
    assert.equal(f.tools.lastMoveVariant, "elastic");
    assert.equal(f.tools.move.placement, "free");
    old.move.interaction = "twist";
    old.move.mode = "preview";
    f.tools.select("clay");
    f.tools.restorePreferences(old);
    f.tools.selectMoveGroup();
    assert.equal(f.tools.move.interaction, "twist");
    assert.equal(f.tools.move.mode, "non-elastic");
    assert.equal(f.tools.lastMoveVariant, "rotate-twist");
    assert.throws(() => validateToolPreferences({ ...old, moveVariant: "unknown" }));
  } finally {
    globalThis.Worker = worker;
    f.dispose();
  }
});
for (const brush of ["pinch", "crease", "scrape"])
  test(`${brush}: submenu vs exact selection produces identical mirrored strokes and exact Undo/Redo`, () => {
    const run = (submenu) => {
      const f = fixture(),
        root = new Group(),
        stroke = new XRClayStroke(() => f.l, f.tools, root),
        tool = state("tool"),
        pose = new Matrix4().makeTranslation(0.7, 0, 0.12);
      try {
        submenu ? f.tools.selectMoveVariant(brush) : f.tools.select(brush);
        f.l.symmetry.enabled = true;
        f.tools.path.steady = 0;
        const before = f.l.active.volume.values.slice();
        stroke.update(tool, pose, 0, true);
        Object.assign(tool.buttons.trigger, { pressed: true, justPressed: true });
        stroke.update(tool, pose, 16, true);
        tool.buttons.trigger.justPressed = false;
        for (let t = 32; t <= 128; t += 16) stroke.update(tool, pose, t, true);
        Object.assign(tool.buttons.trigger, { pressed: false, rawValue: 0 });
        for (let t = 144; stroke.active && t < 100000; t += 16) stroke.update(tool, pose, t, true);
        assert(!stroke.active);
        assert.equal(f.l.undoCount, 1);
        const after = f.l.active.volume.values.slice();
        f.l.undo();
        assert.deepEqual(f.l.active.volume.values, before);
        f.l.undo(true);
        assert.deepEqual(f.l.active.volume.values, after);
        return after;
      } finally {
        stroke.dispose();
        f.dispose();
      }
    };
    assert.deepEqual(run(true), run(false));
  });
test("busy menus reject variant switches and XR Studio/Passthrough lifecycle preserves recall", () => {
  const f = fixture(),
    rig = new XRSceneRig(new Scene(), new PerspectiveCamera());
  try {
    f.tools.selectMoveVariant("crease");
    f.model.setRequest("tool-wheel");
    f.model.activate("tool:move");
    f.model.activate("options");
    f.model.activate("move-variants");
    f.setBusy(true);
    f.model.activate("move-variant:scrape");
    assert.equal(f.tools.active, "crease");
    assert.throws(() => f.tools.selectMoveVariant("scrape"), /Finish/);
    f.setBusy(false);
    for (const env of ["studio", "passthrough"]) {
      rig.enter([], env);
      f.model.setRequest(null);
      f.tools.clearMoveSelection();
      f.model.setRequest("tool-wheel");
      f.model.activate("tool:move");
      assert.equal(f.tools.active, "crease");
      rig.exit();
    }
    assert.equal(f.l.undoCount, 0);
  } finally {
    rig.dispose();
    f.dispose();
  }
});
