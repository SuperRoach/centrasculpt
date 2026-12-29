import assert from "node:assert/strict";
import test from "node:test";
import { Group } from "three";
import { canvasContext } from "../scripts/fixtures/canvas-context.mjs";
import { saveSculptProject } from "../work/test-build/project.mjs";
import { XRControllerRoles } from "../work/test-build/xr-controller-roles.mjs";
import { XRControllers } from "../work/test-build/xr-controllers.mjs";
import { XROnboarding } from "../work/test-build/xr-onboarding.mjs";
import { XRPractice } from "../work/test-build/xr-practice.mjs";

const pose = { position: { x: 0, y: 0, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } };
function profile(t, blocked = false) {
  const values = new Map([["centra.guide.v1.xr", '["add","undo"]']]);
  for (const [key, get] of Object.entries({
    document: () => ({ createElement: () => ({ getContext: () => canvasContext() }) }),
    localStorage: () => {
      if (blocked) throw Error("Storage blocked");
      return { getItem: (k) => values.get(k) ?? null, setItem: (k, v) => values.set(k, v) };
    },
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, get });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  return values;
}

function headset(t, editor) {
  const rig = {
    workspaceRoot: new Group(),
    controllerTracking: new Group(),
    trackingOrigin: new Group(),
  };
  rig.trackingOrigin.add(rig.controllerTracking);
  if (editor) rig.workspaceRoot.add(editor.group);
  const roles = new XRControllerRoles();
  const onboarding = new XROnboarding(rig, roles);
  const presses = [];
  const bridge = new XRControllers(
    { getController: () => new Group(), getControllerGrip: () => new Group() },
    rig.controllerTracking,
    roles,
    undefined,
    undefined,
    {
      onboarding,
      layers: editor ? () => editor.layers : undefined,
      stroke: {
        active: false,
        cancel() {},
        update(tool, _pose, _time, enabled) {
          if (enabled && tool?.buttons.trigger.pressed) presses.push(tool.handedness);
        },
      },
    },
  );
  const session = new EventTarget();
  session.visibilityState = "visible";
  const hands = ["left", "right"].map((handedness, i) => {
    const ray = bridge.slots[i].ray;
    const trigger = { value: 0, pressed: false };
    const source = {
      handedness,
      targetRayMode: "tracked-pointer",
      profiles: ["oculus-touch"],
      gamepad: { buttons: [trigger], axes: [0, 0, 0, 0] },
    };
    return {
      ray,
      connect: () => ray.dispatchEvent({ type: "connected", data: source }),
      point: (x, y) => ray.position.set(x, y, -0.2),
      press: (value) => Object.assign(trigger, { pressed: value, value: Number(value) }),
    };
  });
  const start = () => {
    bridge.start(session);
    for (const hand of hands) hand.connect();
  };
  start();
  t.after(() => bridge.dispose());
  let time = 0;
  function frame(count = 1, viewer = pose) {
    for (let i = 0; i < count; i++) {
      onboarding.setPose(viewer, 1.25);
      time += 14;
      bridge.update(time);
    }
  }
  function choose(hand, target) {
    hand.point(target === "left" ? -0.21 : 0.21, -0.1);
    frame();
    hand.press(true);
    frame(3);
    assert.equal(roles.dominant, target);
    assert.equal(onboarding.exclusive, false);
    hand.press(false);
    frame(2);
  }
  return { onboarding, rig, bridge, frame, choose, session, roles, start, hands, presses };
}

for (const pointer of [0, 1])
  for (const dominant of ["left", "right"]) {
    test(`controller ${pointer} can select ${dominant} by ray, with no stroke and no second launch prompt`, (t) => {
      const values = profile(t);
      const { onboarding, frame, choose, hands, bridge, roles, presses } = headset(t);
      frame();
      assert(onboarding.exclusive);
      choose(hands[pointer], dominant);
      assert.deepEqual(presses, []);
      assert.equal(values.get("centra.guide.v1.xr"), '["add","undo"]');
      const tool = hands[Number(dominant === "right")];
      tool.point(0, -0.15);
      tool.press(true);
      frame(18);
      assert(presses.length > 0);
      assert.equal(onboarding.session, undefined);
      assert.equal(onboarding.view, undefined);
      bridge.stop();
      const next = headset(t);
      next.frame();
      assert.equal(next.roles.dominant, dominant);
      assert.equal(next.onboarding.view, undefined);
      next.bridge.setDominant(roles.support);
      assert.equal(headset(t).roles.dominant, roles.support);
    });
  }

test("a missing pose, hidden session and untracked rays cannot use up setup, bypass keeps the current hand", (t) => {
  const profileData = profile(t);
  const { onboarding, frame, hands, session, bridge, start, roles, presses } = headset(t);
  frame(2, null);
  hands[1].press(true);
  frame(3, null);
  hands[1].press(false);
  assert.deepEqual(presses, []);
  session.visibilityState = "hidden";
  frame();
  session.visibilityState = "visible";
  for (const hand of hands) hand.ray.visible = false;
  frame();
  assert.equal(profileData.size, 1);
  bridge.stop();
  bridge.setDominant("left");
  start();
  hands[0].ray.visible = true;
  frame(2);
  assert(onboarding.exclusive);
  hands[0].point(0, -0.5);
  hands[0].press(true);
  frame(3);
  assert.equal(onboarding.view, undefined);
  assert.equal(roles.dominant, "left");
  assert.deepEqual(presses, []);
  assert.equal(headset(t).roles.dominant, "left");
  const later = headset(t);
  later.frame();
  assert.equal(later.onboarding.view, undefined);
});

test("blocked storage keeps the selected hand in memory when the invitation goes unanswered", (t) => {
  profile(t, true);
  const { onboarding, frame, hands, choose, bridge, start, roles } = headset(t);
  frame();
  choose(hands[1], "left");
  assert.equal(onboarding.session, undefined);
  bridge.stop();
  start();
  frame();
  assert.equal(roles.dominant, "left");
  assert.equal(onboarding.view, undefined);
});

test("replay and interrupted strokes preserve a dirty project, recovery content, Undo, Redo and view", (t) => {
  profile(t);
  const original = new XRPractice();
  t.after(() => original.dispose());
  const { layers, tools } = original;
  for (const x of [-0.12, 0.12]) {
    layers.beginStroke();
    layers.applyStrokeLocal({ x, y: 0, z: 0.8 }, 0.2, "subtract", 0.4, 0.02, 0.5, true);
    layers.finishStroke();
  }
  layers.undo();
  assert.equal(layers.undoCount, 1);
  assert.equal(layers.redoCount, 1);
  tools.setBrushRadius(0.27);
  const { rig, onboarding, bridge, start, frame, choose, hands, presses } = headset(t, original);
  rig.workspaceRoot.position.set(1, 2, 3);
  rig.workspaceRoot.rotation.set(0.3, 0.2, 0);
  const snapshot = () => {
    rig.workspaceRoot.updateMatrix();
    return [
      layers.recoveryKey(),
      saveSculptProject(layers.project),
      layers.undoCount,
      layers.redoCount,
      tools.snapshotPreferences(),
      tools.brushRadius,
      rig.workspaceRoot.matrix.toArray(),
    ];
  };
  const before = snapshot();
  frame();
  const tool = hands[1];
  choose(tool, "right");
  tool.point(-0.36, 0.24);
  frame();
  tool.press(true);
  frame(4);
  assert(onboarding.session);
  assert(!rig.workspaceRoot.visible);
  tool.point(-0.06, -0.1);
  frame(3);
  assert(!onboarding.session.clay.active);
  tool.press(false);
  frame(2);
  tool.press(true);
  frame(9);
  assert(onboarding.session.clay.active);
  tool.ray.visible = false;
  frame();
  assert(!onboarding.session.clay.active);
  tool.ray.visible = true;
  frame(5);
  assert.equal(onboarding.session.lesson.step, "eye1");
  tool.press(false);
  frame(2);
  tool.press(true);
  frame(7);
  assert(onboarding.session.clay.active);
  bridge.stop();
  assert(rig.workspaceRoot.visible);
  assert.equal(onboarding.session, undefined);
  assert.deepEqual(snapshot(), before);
  tool.press(false);
  start();
  frame(3);
  assert.equal(onboarding.view, undefined);
  onboarding.requestPractice();
  frame(3);
  assert.equal(onboarding.session.lesson.step, "eye1");
  assert.equal(onboarding.session.practice.layers.undoCount, 0);
  bridge.stop();
  assert.deepEqual(presses, []);
  assert.deepEqual(snapshot(), before);
});
