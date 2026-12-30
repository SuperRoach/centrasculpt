import assert from "node:assert/strict";
import test from "node:test";
import { Group } from "three";
import { canvasContext } from "../scripts/fixtures/canvas-context.mjs";
import { XRControllerRoles } from "../work/test-build/xr-controller-roles.mjs";
import { XRControllers } from "../work/test-build/xr-controllers.mjs";
import { XROnboarding } from "../work/test-build/xr-onboarding.mjs";
import { XRPractice } from "../work/test-build/xr-practice.mjs";
import { XRSupportGuide } from "../work/test-build/xr-support-guide.mjs";
import { VR_UI_SCALES, XR_HAND_COLOURS } from "../work/test-build/xr-ui-style.mjs";

const pose = { position: { x: 0, y: 0, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } };
for (const dominant of ["left", "right"])
  test(`Quest arrows follow Support through selection and practice with the ${dominant} Tool hand`, (t) => {
    for (const [key, value] of Object.entries({
      document: { createElement: () => ({ getContext: () => canvasContext() }) },
      localStorage: { getItem: () => null, setItem() {} },
    })) {
      const previous = Object.getOwnPropertyDescriptor(globalThis, key);
      Object.defineProperty(globalThis, key, { configurable: true, value });
      t.after(() => {
        if (previous) Object.defineProperty(globalThis, key, previous);
        else Reflect.deleteProperty(globalThis, key);
      });
    }
    const editor = new XRPractice();
    const { display } = editor.layers;
    display.supportGuide = false;
    display.vrUiScale = "large";
    const rig = {
      workspaceRoot: new Group(),
      controllerTracking: new Group(),
      trackingOrigin: new Group(),
    };
    rig.trackingOrigin.add(rig.controllerTracking);
    const roles = new XRControllerRoles();
    roles.setDominant(dominant === "left" ? "right" : "left");
    const onboarding = new XROnboarding(rig, roles);
    const guide = new XRSupportGuide();
    const bridge = new XRControllers(
      { getController: () => new Group(), getControllerGrip: () => new Group() },
      rig.controllerTracking,
      roles,
      undefined,
      undefined,
      { onboarding, supportGuide: guide, layers: () => editor.layers },
    );
    t.after(() => {
      bridge.dispose();
      editor.dispose();
    });
    const session = Object.assign(new EventTarget(), { visibilityState: "visible" });
    const sources = ["left", "right"].map((handedness) => ({
      handedness,
      targetRayMode: "tracked-pointer",
      profiles: ["meta-quest-touch-plus"],
      gamepad: { buttons: [{ pressed: false, value: 0 }], axes: [0, 0, 0, 0] },
    }));
    const connect = (i) =>
      bridge.slots[i].ray.dispatchEvent({ type: "connected", data: sources[i] });
    bridge.start(session);
    bridge.slots.forEach(({ grip }, i) => {
      grip.position.set(i ? 0.3 : -0.3, -0.25, -0.4);
      connect(i);
    });
    let time = 0;
    function frame() {
      rig.trackingOrigin.updateMatrixWorld(true);
      bridge.setGuideViewer(pose.position);
      onboarding.setPose(pose, VR_UI_SCALES.large);
      time += 14;
      bridge.update(time);
    }
    function arrowsOn(i) {
      assert(guide.mesh.visible && rig.controllerTracking.visible);
      assert.equal(guide.activeProfile.id, "quest-3");
      assert(
        guide.mesh.position.equals(guide.offset.clone().applyMatrix4(bridge.slots[i].grip.matrix)),
      );
      const { body } = bridge.slots[i];
      assert(body.parent.renderOrder < onboarding.view.group.renderOrder);
      assert(guide.mesh.renderOrder > body.renderOrder);
      assert.equal(guide.mesh.scale.x, VR_UI_SCALES.large);
      assert.equal(display.supportGuide, false);
    }

    const tool = Number(dominant === "right");
    const support = 1 - tool;
    const ray = bridge.slots[tool].ray;
    const press = (pressed) =>
      Object.assign(sources[tool].gamepad.buttons[0], { pressed, value: Number(pressed) });
    ray.position.set(tool ? 0.21 : -0.21, -0.1, -0.2);
    frame();
    assert(onboarding.exclusive);
    arrowsOn(tool); // The new Tool hand is still Support before selection.
    press(true);
    frame();
    assert.equal(roles.dominant, dominant);
    arrowsOn(support);
    frame();
    arrowsOn(support);
    press(false);
    frame();
    assert.equal(bridge.slots[support].body.renderOrder, 0);
    assert.equal(
      bridge.slots[tool].body.material.color.getHexString(),
      XR_HAND_COLOURS[dominant].slice(1),
    );

    ray.position.set(tool ? -0.36 : 0.36, 0.24, -0.2);
    frame();
    press(true);
    frame();
    assert(onboarding.session);
    arrowsOn(support);
    press(false);
    frame();
    const wrist = bridge.slots[support];
    wrist.grip.position.x *= 1.2;
    frame();
    arrowsOn(support);
    const far = wrist.grip.position.clone();
    wrist.grip.position.set(0, 0, -0.1);
    frame();
    assert(!guide.mesh.visible);
    wrist.grip.position.copy(far);
    frame();
    arrowsOn(support);
    wrist.grip.visible = false;
    frame();
    assert(!guide.mesh.visible);
    wrist.grip.visible = true;
    frame();
    arrowsOn(support);
    sources[support].gamepad.axes[3] = -1;
    frame();
    const { wheel } = onboarding.session;
    assert(wheel.active && wheel.mesh.visible);
    assert.equal(wheel.mesh.scale.x, VR_UI_SCALES.large);
    assert.equal(wheel.mesh.parent.renderOrder, onboarding.view.group.renderOrder);
    assert(onboarding.session.paletteActive);
    assert(!guide.mesh.visible, "practice palette replaces the shortcut guide");
    wrist.ray.dispatchEvent({ type: "disconnected" });
    frame();
    assert(!guide.mesh.visible);
    assert(!wheel.active && !wheel.mesh.visible);
    connect(support);
    frame();
    arrowsOn(support);
    assert(!wheel.active, "Reconnecting with a held stick must not reopen the wheel");
    sources[support].gamepad.axes[3] = 0;
    frame();
    sources[support].gamepad.axes[3] = -1;
    frame();
    assert(wheel.active);
    session.visibilityState = "hidden";
    frame();
    assert(!guide.mesh.visible);
    assert(!wheel.active);
    session.visibilityState = "visible";
    frame();
    arrowsOn(support);

    bridge.stop();
    assert.equal(wheel.mesh.parent, null);
    bridge.start(session);
    for (const i of sources.keys()) connect(i);
    frame();
    assert(!onboarding.exclusive);
    assert(!guide.mesh.visible);
    assert.equal(bridge.slots[support].body.renderOrder, 0);
    display.supportGuide = true;
    frame();
    assert(guide.mesh.visible);
    assert.equal(guide.mesh.renderOrder, 0);
  });
