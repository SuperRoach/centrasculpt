import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { IDBFactory } from "fake-indexeddb";
import { Group, Vector3 } from "three";
import { canvasContext } from "../scripts/fixtures/canvas-context.mjs";
import { VR_WHEEL_TOOLS } from "../work/test-build/editor-tool-state.mjs";
import { openSculptProject } from "../work/test-build/project.mjs";
import { ProjectBrowser } from "../work/test-build/project-browser.mjs";
import { ProjectLibrary } from "../work/test-build/project-library.mjs";
import { XRControllerRoles } from "../work/test-build/xr-controller-roles.mjs";
import { XRControllers } from "../work/test-build/xr-controllers.mjs";
import { WHEEL } from "../work/test-build/xr-menu-model.mjs";
import { XR_PALETTE_METRES_PER_UNIT } from "../work/test-build/xr-menu-view.mjs";
import { XROnboarding } from "../work/test-build/xr-onboarding.mjs";

function controller(handedness) {
  const ray = new Group();
  const grip = new Group();
  grip.position.set(handedness === "left" ? -0.16 : 0.16, -0.2, -0.25);
  ray.position.copy(grip.position);
  const gamepad = {
    mapping: "xr-standard",
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 6 }, () => ({ value: 0, pressed: false, touched: false })),
  };
  return {
    ray,
    grip,
    gamepad,
    connect() {
      ray.dispatchEvent({
        type: "connected",
        data: {
          handedness,
          profiles: ["meta-quest-touch-plus"],
          targetRayMode: "tracked-pointer",
          gripSpace: {},
          gamepad,
        },
      });
    },
    button(index, pressed) {
      Object.assign(gamepad.buttons[index], { value: Number(pressed), pressed, touched: pressed });
    },
  };
}

function headset(t, dominant) {
  const document = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => canvasContext() }) };
  t.after(() => {
    globalThis.document = document;
  });
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const records = new Map();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key) => records.get(key) ?? null,
      setItem: (key, value) => records.set(key, value),
    },
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
  const browser = new ProjectBrowser(new ProjectLibrary(new IDBFactory()), {
    key: () => "unsaved changes",
    changed() {},
  });
  const file = { name: "Original.form", key: "before edits" };
  browser.file = file;
  const rig = {
    trackingOrigin: new Group(),
    controllerTracking: new Group(),
    workspaceRoot: new Group(),
  };
  rig.trackingOrigin.add(rig.controllerTracking);
  const roles = new XRControllerRoles();
  const hands = [controller("right"), controller("left")];
  const [tool, support] = dominant === "right" ? hands : [hands[1], hands[0]];
  // Only the panel hit is synthetic. Clay strokes use the actual surface raycast.
  let target;
  let step;
  const view = {
    group: new Group(),
    hitDistance: 0.3,
    place() {},
    hover() {},
    hit(ray) {
      return target?.ray === ray ? target.action : null;
    },
    update(frame) {
      step = frame.step;
    },
    dispose() {},
  };
  const onboarding = new XROnboarding(rig, roles, { browser, createView: () => view });
  const bridge = new XRControllers(
    {
      getController: (i) => hands[i].ray,
      getControllerGrip: (i) => hands[i].grip,
    },
    rig.controllerTracking,
    roles,
    undefined,
    undefined,
    { onboarding },
  );
  t.after(() => {
    bridge.dispose();
    browser.store.close();
  });
  for (const hand of hands) hand.connect();
  const session = new EventTarget();
  session.visibilityState = "visible";
  bridge.start(session);
  const pose = { position: { x: 0, y: 0, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } };
  let tick = 0;
  function frames(count = 1) {
    for (let i = 0; i < count; i++) {
      rig.trackingOrigin.updateMatrixWorld(true);
      onboarding.setPose(pose, 1.25);
      bridge.update((++tick * 1000) / 90);
    }
  }
  function expectStep(expected) {
    for (let i = 0; step !== expected && i < 120; i++) frames();
    assert.equal(step, expected);
  }
  function tap(action, hand = tool) {
    target = { ray: hand.ray.matrixWorld, action };
    frames();
    hand.button(0, true);
    frames(4);
    hand.button(0, false);
    target = undefined;
    frames(3);
  }
  function dab(x, y) {
    tool.ray.position.set(x, y, -0.2);
    frames(2);
    tool.button(0, true);
    frames(22);
    tool.button(0, false);
    frames(3);
  }
  function selectSmooth() {
    const { practice, lesson } = onboarding.session;
    const count = practice.layers.undoCount;
    const before = lesson.step;
    support.grip.rotation.set((127.2 * Math.PI) / 180, 0, 0.3);
    support.gamepad.axes[3] = -1;
    frames(3);
    const wheel = onboarding.session.wheel;
    assert(wheel.active && wheel.mesh.visible);
    assert(!records.has("pliant.xr.menuOpened"));
    assert.equal(onboarding.menuHint(bridge, (tick * 1000) / 90, true), undefined);
    assert(!view.group.visible);
    assert.equal(bridge.shortcuts.menu, null);
    function aim(id) {
      const index = VR_WHEEL_TOOLS.findIndex((entry) => entry.id === id);
      const angle = -Math.PI / 2 + (2 * Math.PI * index) / VR_WHEEL_TOOLS.length;
      const x = WHEEL.x + Math.cos(angle) * WHEEL.labelRadius;
      const y = WHEEL.y + Math.sin(angle) * WHEEL.labelRadius;
      tool.ray.position.copy(
        wheel.ring.localToWorld(
          new Vector3(
            (x - WHEEL.x) * XR_PALETTE_METRES_PER_UNIT,
            (WHEEL.y - y) * XR_PALETTE_METRES_PER_UNIT,
            0.2,
          ),
        ),
      );
      wheel.ring.getWorldQuaternion(tool.ray.quaternion);
      frames(2);
      assert.equal(wheel.model.hover, `tool:${id}`);
      assert(wheel.cursor.visible);
    }
    aim("inflate");
    tool.button(0, true);
    frames(2);
    tool.button(0, false);
    frames(2);
    assert.equal(lesson.step, before);
    assert.equal(practice.tools.active, "clay");
    aim("smooth");
    tool.button(0, true);
    frames(2);
    assert.equal(lesson.step, "smooth");
    assert.equal(practice.tools.active, "smooth");
    // Dropping the stick first must never turn the selection press into a stroke.
    support.gamepad.axes[3] = 0;
    tool.ray.quaternion.identity();
    tool.ray.position.set(0, -0.15, -0.2);
    frames(8);
    assert(!wheel.active && !wheel.mesh.visible && view.group.visible);
    assert(!onboarding.session.clay.active);
    tool.button(0, false);
    frames(3);
    assert.equal(practice.layers.undoCount, count);
    expectStep("smooth");
  }
  expectStep("choose");
  tap(dominant, support);
  expectStep("invite");
  assert.equal(roles.dominant, dominant);
  tap("start");
  expectStep("eye1");
  assert.equal(rig.workspaceRoot.visible, false);
  function reenter() {
    bridge.stop();
    step = undefined;
    for (const hand of hands) hand.connect();
    bridge.start(session);
    frames(3);
    assert.equal(step, undefined);
    assert.equal(roles.dominant, dominant);
    assert.equal(rig.workspaceRoot.visible, true);
  }
  return {
    onboarding,
    rig,
    tool,
    support,
    frames,
    tap,
    dab,
    selectSmooth,
    expectStep,
    browser,
    file,
    reenter,
  };
}

function field(volume) {
  return volume.readRegion({ min: [0, 0, 0], max: [63, 63, 63] }).values;
}

test("trying Smooth between eyes restores Clay Add before the Subtract shortcut", (t) => {
  const { onboarding, support, frames, dab, selectSmooth, expectStep } = headset(t, "left");
  const { tools } = onboarding.session.practice;
  const mode = () => tools.port.settings().mode;
  assert.equal(mode(), "add");
  dab(-0.055, -0.1);
  expectStep("eye2");
  selectSmooth();
  dab(-0.055, -0.1);
  expectStep("eye2");
  assert.equal(tools.active, "clay");
  assert.equal(mode(), "add");
  dab(0.055, -0.1);
  expectStep("subtract");
  assert.equal(mode(), "add");
  support.button(0, true);
  frames(3);
  expectStep("smile");
  assert.equal(mode(), "subtract");
  support.button(0, false);
  frames(3);
  expectStep("subtract");
  assert.equal(mode(), "add");
});

for (const dominant of ["left", "right"]) {
  const keep = dominant === "right";
  test(`VR practice with ${dominant} Tool hand builds a face, undoes only a spare dot and ${keep ? "saves" : "returns"}`, async (t) => {
    const {
      onboarding,
      rig,
      tool,
      support,
      frames,
      tap,
      dab,
      selectSmooth,
      expectStep,
      browser,
      file,
      reenter,
    } = headset(t, dominant);
    const { layers, group, tools } = onboarding.session.practice;
    const volume = layers.active.volume;
    const original = field(volume);
    assert.equal(layers.undoCount, 0);
    dab(-0.055, -0.1);
    expectStep("eye2");
    // Lose the tool mid-stroke and reconnect. Only the first eye survives.
    tool.ray.position.x = 0.055;
    frames(2);
    tool.button(0, true);
    frames(8);
    assert(onboarding.session.clay.active);
    tool.ray.dispatchEvent({ type: "disconnected" });
    frames(2);
    tool.button(0, false);
    tool.connect();
    frames(3);
    assert.equal(layers.undoCount, 1);
    expectStep("eye2");
    dab(0.055, -0.1);
    expectStep("subtract");
    const other = dominant === "right" ? "left" : "right";
    assert(onboarding.session.lesson.prompt.includes(`Hold the ${other} trigger for Subtract`));
    support.gamepad.axes[3] = -1;
    frames(3);
    const { wheel } = onboarding.session;
    assert(wheel.active);
    const reminder = wheel.model.content();
    assert.equal(reminder.title, "Subtract shortcut");
    assert(reminder.subtitle.includes(`${other} trigger`));
    assert(reminder.buttons.find((b) => b.id === "tool:smooth").disabled);
    wheel.model.activate("tool:smooth");
    assert.equal(tools.active, "clay");
    assert.equal(onboarding.session.lesson.step, "subtract");
    support.gamepad.axes[3] = 0;
    frames(3);
    // The Tool trigger alone must not turn a premature smile into a third eye.
    dab(0, -0.2);
    assert.equal(layers.undoCount, 2);
    support.button(0, true);
    frames(3);
    expectStep("smile");
    assert.equal(tools.port.settings().mode, "subtract");
    assert(onboarding.session.lesson.prompt.includes(`with the ${dominant} trigger`));
    tool.button(0, true);
    for (let i = -12; i <= 12; i++) {
      tool.ray.position.set(i * 0.005, -0.21 + 0.0002 * i * i, -0.2);
      frames();
    }
    tool.button(0, false);
    frames();
    support.button(0, false);
    expectStep("turn");
    assert.equal(tools.port.settings().mode, "add");
    assert.equal(layers.undoCount, 3);
    frames(2);
    support.button(1, true);
    frames(2);
    support.grip.rotation.y = 0.2;
    frames(3);
    support.button(1, false);
    expectStep("choice");
    assert(Math.abs(group.rotation.y) > 0.1);
    tap("more");
    expectStep("extras");
    if (!keep) {
      tap("size");
      expectStep("size");
      const radius = tools.brushRadius;
      tool.gamepad.axes[3] = 1;
      frames(12);
      assert(tools.brushRadius < radius);
      tool.gamepad.axes[3] = 0;
      expectStep("extras");
      assert.equal(layers.undoCount, 3);
      tap("smooth");
      expectStep("pickSmooth");
      assert.equal(tools.active, "clay");
      dab(group.position.x, group.position.y);
      assert.equal(layers.undoCount, 3);
    }
    selectSmooth();
    dab(group.position.x + 0.03, group.position.y - 0.06);
    expectStep("extras");
    assert.equal(layers.undoCount, 4);
    tap("undo");
    expectStep("dot");
    assert.equal(tools.active, "clay");
    const beforeDot = layers.undoCount;
    const face = field(volume);
    assert(!face.every((value, i) => value === original[i]));
    dab(group.position.x, group.position.y + 0.1);
    expectStep("undo");
    assert.equal(layers.undoCount, beforeDot + 1);
    if (keep) {
      // Finishing just before the Undo flick should also remove the practice dot.
      tap("finish");
    } else {
      support.gamepad.axes[2] = -1;
      frames(5);
      support.gamepad.axes[2] = 0;
      frames(2);
    }
    expectStep("finish");
    assert.equal(layers.undoCount, beforeDot);
    assert.deepEqual(field(volume), face);
    if (keep) {
      const put = browser.store.put;
      browser.store.put = async () => {
        throw Error("Full Library");
      };
      tap("save");
      await setImmediate();
      expectStep("error");
      assert.deepEqual(field(volume), face);
      assert.equal(rig.workspaceRoot.visible, false);
      browser.store.put = put;
      tap("retry");
      tap("retry");
    } else tap("return");
    for (let i = 0; onboarding.session && i < 100; i++) await setImmediate();
    frames();
    assert(!onboarding.session);
    assert.equal(rig.workspaceRoot.visible, true);
    assert.equal(group.parent, null);
    assert.equal(browser.file, file);
    assert(browser.dirty);
    const saved = await browser.store.list();
    assert.equal(saved.length, Number(keep));
    if (keep) {
      const { data } = await browser.store.read(saved[0].id);
      assert.deepEqual(field(openSculptProject(data).activeLayer.volume), face);
      assert.match(onboarding.confirmation(5000), /saved in Library/);
    }
    reenter();
    assert.equal(browser.file, file);
    assert(browser.dirty);
  });
}
