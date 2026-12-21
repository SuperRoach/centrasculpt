import assert from "node:assert/strict";
import test from "node:test";
import { Matrix4, PerspectiveCamera, Scene, Vector3 } from "three";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { LayerStack, SculptProject, SdfLayer } from "../work/test-build/layers.mjs";
import { SDFVolume } from "../work/test-build/sdf.mjs";
import { XRSceneRig } from "../work/test-build/xr-scene.mjs";
import { XRScreenInput } from "../work/test-build/xr-screen-input.mjs";

class Element extends EventTarget {
  clientWidth = 400;
  clientHeight = 800;
  getBoundingClientRect() {
    return { left: 0, top: 0, width: 400, height: 800 };
  }
  querySelectorAll() {
    return [];
  }
  querySelector() {
    return null;
  }
  setAttribute() {}
  setPointerCapture() {}
}

function fixture(t, overlay) {
  const a = new SdfLayer(new SDFVolume(25), { order: 0 });
  const b = new SdfLayer(new SDFVolume(25), { order: 1 });
  const settings = {
    mode: "add",
    radius: 0.2,
    strength: 0.6,
    hardness: 0.5,
    camera: { position: [0, 0, 2], target: [0, 0, 0] },
  };
  const layers = new IndependentLayers(new SculptProject(new LayerStack([a, b]), settings));
  a.transform.position[2] = -0.35;
  b.transform.position[2] = 0.35;
  layers.syncPresentation();
  layers.select(a.id);
  const rig = new XRSceneRig(new Scene(), new PerspectiveCamera());
  rig.sculptureRoot.add(layers.group);
  rig.enter([], "passthrough");
  const space = {};
  const session = Object.assign(new EventTarget(), {
    visibilityState: "visible",
    inputSources: [],
    domOverlayState: overlay ? { type: "screen" } : undefined,
  });
  const tools = {
    port: { layers: () => layers, settings: () => settings },
    selectLayer: (id) => layers.select(id),
  };
  globalThis.document = { createElement: () => new Element(), body: { append() {} } };
  const screen = new XRScreenInput(
    rig,
    tools,
    () => space,
    () => {},
    () => {},
  );
  delete globalThis.document;
  screen.start(session);
  t.after(() => {
    screen.stop();
    rig.exit();
    rig.dispose();
    layers.dispose();
  });
  const pointer = (type, x, y = 400, id = 1) =>
    screen.root.dispatchEvent(
      Object.assign(new Event(type), { pointerId: id, clientX: x, clientY: y, button: 0 }),
    );
  return { screen, session, space, rig, layers, a, b, pointer };
}

test("native screen select uses the event pose without a gamepad and releases its listener on exit", (t) => {
  const { screen, session, space, rig, layers, a, b } = fixture(t, false);
  rig.placeFirstView({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0, w: 1 });
  const ray = {},
    matrix = new Matrix4().makeTranslation(0, -0.12, 0).elements;
  const select = (targetRayMode = "screen") =>
    session.dispatchEvent(
      Object.assign(new Event("select"), {
        inputSource: { targetRayMode, targetRaySpace: ray },
        frame: {
          getPose(target, reference) {
            assert.equal(target, ray);
            assert.equal(reference, space);
            return { transform: { matrix } };
          },
        },
      }),
    );
  select("tracked-pointer");
  assert.equal(layers.active.layer.id, a.id);
  session.visibilityState = "hidden";
  select();
  assert.equal(layers.active.layer.id, a.id);
  session.visibilityState = "visible";
  select();
  assert.equal(layers.active.layer.id, b.id);
  assert.ok(screen.outlineUntil > 0);
  assert.equal(layers.undoCount, 0);
  screen.stop();
  layers.select(a.id);
  select();
  assert.equal(layers.active.layer.id, a.id);
});

test("AR touch picks through the current projection and rotates and scales only the workspace", (t) => {
  const { screen, rig, layers, a, b, pointer } = fixture(t, true);
  const matrix = new Matrix4().makeRotationX(-0.45).setPosition(2, 1, 3);
  const view = {
    transform: { matrix: matrix.elements },
    projectionMatrix: new PerspectiveCamera(65, 0.5).projectionMatrix.elements,
  };
  screen.frame(view);
  const root = rig.workspaceRoot;
  const centre = () => root.localToWorld(rig.turntable.centre.clone());
  const initial = centre(),
    scale = root.scale.x,
    orientation = root.quaternion.clone();
  assert.ok(initial.distanceTo(new Vector3(0, 0, -0.95).applyMatrix4(matrix)) < 1e-6);
  pointer("pointerdown", 200);
  pointer("pointerup", 200);
  assert.equal(layers.active.layer.id, b.id);
  layers.select(a.id);
  pointer("pointerdown", 100);
  pointer("pointermove", 200);
  pointer("pointerup", 200);
  assert.equal(layers.active.layer.id, a.id);
  assert.ok(root.quaternion.angleTo(orientation) > 0.1);
  assert.ok(centre().distanceTo(initial) < 1e-6);
  pointer("pointerdown", 150);
  pointer("pointerdown", 250, 400, 2);
  pointer("pointermove", 100);
  pointer("pointermove", 300, 400, 2);
  pointer("pointerup", 100);
  pointer("pointerup", 300, 400, 2);
  assert.ok(Math.abs(root.scale.x - 2 * scale) < 1e-6);
  assert.ok(centre().distanceTo(initial) < 1e-6);
  assert.equal(layers.undoCount, 0);
  assert.deepEqual(a.transform.position, [0, 0, -0.35]);
  pointer("pointerdown", 200);
  screen.frame(undefined);
  screen.frame(view);
  pointer("pointerup", 200);
  assert.equal(layers.active.layer.id, a.id);
});
