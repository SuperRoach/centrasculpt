import assert from "node:assert/strict";
import test from "node:test";
import { Group, Matrix4, PerspectiveCamera, Scene, Vector3 } from "three";
import { canvasContext } from "../scripts/fixtures/canvas-context.mjs";
import { XRControllerRoles } from "../work/test-build/xr-controller-roles.mjs";
import { XRControllers } from "../work/test-build/xr-controllers.mjs";
import { XRDiagnostics } from "../work/test-build/xr-diagnostics.mjs";
import { XROcclusion } from "../work/test-build/xr-occlusion.mjs";
import { XROnboardingView } from "../work/test-build/xr-onboarding-view.mjs";
import { XRPerformancePanel } from "../work/test-build/xr-performance.mjs";
import { XRSceneRig } from "../work/test-build/xr-scene.mjs";
import { XRShortcutView } from "../work/test-build/xr-shortcut-view.mjs";

test("stereo room depth still covers the model while a foreground obstruction allows panel hits", (t) => {
  const previous = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => canvasContext() }) };
  t.after(() => {
    globalThis.document = previous;
  });
  const camera = new PerspectiveCamera(90, 1);
  const rig = new XRSceneRig(new Scene(), camera);
  const panel = new XRDiagnostics();
  const onboarding = new XROnboardingView();
  const performance = new XRPerformancePanel();
  const shortcut = new XRShortcutView();
  const depth = new XROcclusion();
  const bridge = new XRControllers(
    { getController: () => new Group(), getControllerGrip: () => new Group() },
    rig.controllerTracking,
    new XRControllerRoles(),
    panel,
  );
  t.after(() => {
    bridge.dispose();
    onboarding.dispose();
    performance.dispose();
    shortcut.dispose();
    depth.stop();
    rig.exit();
    rig.dispose();
  });
  const session = Object.assign(new EventTarget(), {
    visibilityState: "visible",
    depthUsage: "cpu-optimized",
    depthDataFormat: "float32",
  });
  rig.enter([], "passthrough");
  rig.overlays.add(performance.mesh, shortcut.mesh);
  rig.controllerTracking.add(onboarding.group);
  depth.start(session, rig.trackingOrigin);
  const hand = {
    data: new Float32Array([0.25]).buffer,
    width: 1,
    height: 1,
    rawValueToMeters: 1,
    normDepthBufferFromNormView: { matrix: new Matrix4().elements },
  };
  depth.frame({ session, getDepthInformation: () => hand }, { views: ["left", "right"] });
  assert(depth.covers(new Vector3(0, 0, -0.9), camera));
  bridge.start(session);
  const { ray, rayVisual, line } = bridge.slots[0];
  const trigger = { value: 0, pressed: false };
  ray.dispatchEvent({
    type: "connected",
    data: {
      handedness: "right",
      profiles: ["meta-quest-touch-plus"],
      targetRayMode: "tracked-pointer",
      gamepad: { mapping: "xr-standard", buttons: [trigger], axes: [0, 0, 0, 0] },
    },
  });
  panel.group.visible = true;
  panel.group.position.z = -1;
  panel.group.updateMatrixWorld(true);
  ray.position.set(0.155, 0.127875, 0);
  bridge.update(0);
  assert.equal(panel.hover, "toggle");
  assert(rayVisual.visible);
  assert(line.renderOrder > panel.mesh.renderOrder);
  for (const group of [rig.overlays, panel.group, onboarding.group, rayVisual]) {
    assert(group.renderOrder > rig.sculptureRoot.renderOrder);
    assert.equal(group.renderOrder, rig.overlays.renderOrder);
    group.traverse((mesh) => {
      if (!mesh.isMesh) return;
      assert(mesh.material.transparent, mesh.name);
      assert.equal(mesh.material.depthWrite, false, mesh.name);
      assert.equal(mesh.material.depthTest, mesh.name === "Practice clay guide", mesh.name);
    });
  }
  Object.assign(trigger, { pressed: true, value: 1 });
  bridge.update(16);
  assert.equal(panel.expanded, false);
  assert(depth.covers(new Vector3(0, 0, -0.9), camera));
});
