import assert from "node:assert/strict";
import test from "node:test";
import { indexedDB } from "fake-indexeddb";
import { Group, Matrix4, Raycaster } from "three";
import { describeNative } from "../work/test-build/library-codec.mjs";
import { openSculptProject, saveSculptProject } from "../work/test-build/project.mjs";
import { ProjectBrowser } from "../work/test-build/project-browser.mjs";
import { ProjectLibrary } from "../work/test-build/project-library.mjs";
import { XRAlternateTool } from "../work/test-build/xr-alternate-tool.mjs";
import { XRClayStroke } from "../work/test-build/xr-clay-stroke.mjs";
import { XRControllerInput } from "../work/test-build/xr-input.mjs";
import { XRPractice } from "../work/test-build/xr-practice.mjs";
import { XRPracticeSession } from "../work/test-build/xr-practice-session.mjs";

function browser() {
  return new ProjectBrowser(new ProjectLibrary(indexedDB, `practice-${crypto.randomUUID()}`), {
    key: () => "unsaved edits",
    changed() {},
  });
}

const field = (volume) => volume.readRegion({ min: [0, 0, 0], max: [63, 63, 63] }).values;

test("holding the Tool trigger longer raises the first eye further and releasing commits it", (t) => {
  function eyeHeight(heldFrames) {
    const rig = {
      workspaceRoot: new Group(),
      trackingOrigin: new Group(),
      controllerTracking: new Group(),
    };
    const session = new XRPracticeSession(rig, {
      position: { x: 0, y: 0, z: 0 },
      orientation: { x: 0, y: 0, z: 0, w: 1 },
    });
    t.after(() => session.dispose());
    const input = new XRControllerInput();
    const trigger = { value: 0 };
    input.connect(0, {
      handedness: input.roles.dominant,
      profiles: ["meta-quest-touch-plus"],
      gamepad: { buttons: [trigger], axes: [] },
    });
    input.setTracking(0, true, true);
    const ray = new Group();
    ray.position.set(-0.055, -0.1, -0.2);
    ray.updateMatrixWorld();
    const controllers = { input, roles: input.roles, slots: [{ ray, grip: ray }] };
    const { layers } = session.practice;
    const probe = new Raycaster(ray.position);
    const distance = () => probe.intersectObject(layers.active.surface.group)[0].distance;
    let tick = 0;
    function frames(count) {
      for (let i = 0; i < count; i++) {
        input.update();
        session.update(controllers, (++tick * 1000) / 90);
      }
    }
    frames(1);
    const initial = distance();
    trigger.value = 0.75;
    frames(heldFrames);
    assert(session.clay.active);
    assert.equal(layers.undoCount, 0);
    assert.equal(session.lesson.step, "eye1");
    trigger.value = 0;
    frames(3);
    assert.equal(session.lesson.step, "eye2");
    assert.equal(layers.undoCount, 1);
    return initial - distance();
  }
  const brief = eyeHeight(6);
  assert(brief > 0);
  assert(eyeHeight(24) > brief);
});

test("XR practice uses real surface strokes, two-handed Subtract and independent Undo", async (t) => {
  const library = browser(),
    practice = new XRPractice(library),
    root = new Group(),
    stroke = new XRClayStroke(() => practice.layers, practice.tools, root),
    alternate = new XRAlternateTool(practice.tools);
  t.after(() => {
    stroke.dispose();
    practice.dispose();
  });
  root.add(practice.group);
  practice.group.scale.setScalar(0.18 / 0.85);
  practice.group.position.set(0, -0.15, -0.56);
  const controller = (role, connectionId) => ({
      role,
      connectionId,
      connected: true,
      tracked: true,
      gripTracked: true,
      buttons: { trigger: { pressed: false, justPressed: false, rawValue: 0 } },
    }),
    tool = controller("tool", 1),
    support = controller("support", 2),
    pose = new Matrix4().makeTranslation(0.06, -0.1, -0.25),
    ray = new Raycaster();
  ray.ray.origin.setFromMatrixPosition(pose);
  ray.ray.direction.set(0, 0, -1);
  const distance = () => ray.intersectObject(practice.layers.active.surface.group)[0].distance;
  let time = 0;
  function frame(draw = false, carve = false) {
    for (const [hand, pressed] of [
      [tool, draw],
      [support, carve],
    ]) {
      const trigger = hand.buttons.trigger;
      trigger.justPressed = pressed && !trigger.pressed;
      trigger.pressed = pressed;
      trigger.rawValue = Number(pressed);
    }
    alternate.update(support, tool, true, stroke.active);
    time += 1000 / 90;
    stroke.update(tool, pose, time, true);
    practice.update();
  }
  const drain = () => {
    for (let i = 0; i < 100 && practice.layers.pendingChunks; i++) practice.update();
    assert.equal(practice.layers.pendingChunks, 0);
  };

  frame();
  assert.equal(practice.undo(), false);
  const initial = distance();
  for (let i = 0; i < 25; i++) frame(true);
  assert.equal(practice.undo(), false);
  await assert.rejects(practice.save(), /Finish the current edit/);
  frame();
  drain();
  const raised = distance(),
    eye = field(practice.layers.active.volume);
  assert(raised < initial - 0.005);
  frame(false, true);
  assert.equal(practice.tools.port.settings().mode, "subtract");
  for (let i = 0; i < 25; i++) frame(true, true);
  frame(false, true);
  frame();
  drain();
  assert(distance() > raised + 0.005);
  assert.equal(practice.tools.port.settings().mode, "add");
  assert.equal(practice.layers.undoCount, 2);
  assert(practice.undo());
  assert.equal(practice.layers.undoCount, 1);
  assert.deepEqual(field(practice.layers.active.volume), eye);
  practice.select("smooth");
  assert.equal(practice.tools.active, "smooth");
  practice.select("clay");
  const record = await practice.save();
  const saved = openSculptProject((await library.store.read(record.id)).data);
  assert.deepEqual(field(saved.activeLayer.volume), eye);
  assert.deepEqual(saved.activeLayer.transform, practice.layers.active.layer.transform);
  assert.equal(saved.toolPreferences.path.placement, "surface");
});

test("Keep adds one native Library project without adopting it or changing the open work", async (t) => {
  const library = browser(),
    original = new XRPractice();
  const data = saveSculptProject(original.layers.project);
  const current = await library.store.put(describeNative(data, "Practice face"), data, null);
  library.adopted(current, current.name);
  library.selected = current.id;
  const file = { name: "project.form", key: "older edits" };
  library.file = file;
  await library.refresh();
  const practice = new XRPractice(library);
  t.after(() => {
    practice.dispose();
    original.dispose();
  });
  practice.tools.setBrushRadius(0.26);
  const first = practice.save();
  assert(practice.saving);
  assert.equal(practice.save(), first);
  const record = await first;
  assert.equal(practice.saving, false);
  assert.equal(await practice.save(), record);
  assert.equal(library.records.length, 2);
  assert.notEqual(record.name, current.name);
  assert.notEqual(record.id, current.id);
  const saved = openSculptProject((await library.store.read(record.id)).data);
  assert.notEqual(saved.id, original.layers.project.id);
  assert.notEqual(saved.activeLayerId, original.layers.project.activeLayerId);
  assert.equal(saved.settings.radius, 0.26);
  assert.equal(library.current, current);
  assert.equal(library.selected, current.id);
  assert.equal(library.name, current.name);
  assert.equal(library.file, file);
  assert(library.dirty);
  assert.deepEqual((await library.store.read(current.id)).data, data);
  assert.deepEqual(saveSculptProject(original.layers.project), data);
});

test("A failed Keep preserves practice for retry, a failed refresh cannot duplicate a save", async (t) => {
  const library = browser(),
    practice = new XRPractice(library);
  t.after(() => practice.dispose());
  library.store.budget = 1;
  await assert.rejects(practice.save(), { code: "quota" });
  assert(!practice.saving);
  assert(practice.layers.recoveryReady);
  assert.deepEqual(await library.store.list(), []);
  library.store.budget = Infinity;
  t.mock.method(library, "refresh", async () => {
    throw new Error("Listing unavailable");
  });
  const record = await practice.save();
  assert.equal(await practice.save(), record);
  assert.deepEqual(await library.store.list(), [record]);
});

test("Leaving practice detaches the workspace and aborts an uncommitted save", async () => {
  const library = browser(),
    practice = new XRPractice(library),
    root = new Group();
  root.add(practice.group);
  const pending = practice.save();
  practice.dispose();
  practice.dispose();
  await assert.rejects(pending, { code: "cancelled" });
  await assert.rejects(practice.save(), { code: "cancelled" });
  assert.deepEqual(root.children, []);
  assert.deepEqual(await library.store.list(), []);
});
