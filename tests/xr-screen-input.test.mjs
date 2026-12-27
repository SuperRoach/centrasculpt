import assert from "node:assert/strict";
import test from "node:test";
import { Matrix4, PerspectiveCamera, Scene, Vector3 } from "three";
import { EditorToolState } from "../work/test-build/editor-tool-state.mjs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { LayerStack, SculptProject, SdfLayer } from "../work/test-build/layers.mjs";
import { sculptPaint } from "../work/test-build/sculpt-paint.mjs";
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
  children = new Map();
  hidden = true;
  parentElement = { lastElementChild: {} };
  dataset = {};
  style = { setProperty() {} };
  querySelector(key) {
    if (!this.children.has(key)) {
      const element = new Element();
      if (key.includes("radius")) element.dataset.field = "radius";
      if (key.includes("strength")) element.dataset.field = "strength";
      this.children.set(key, element);
    }
    return this.children.get(key);
  }
  get valueAsNumber() {
    return Number(this.value);
  }
  after() {}
  focus() {}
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
  const tools = new EditorToolState({
    layers: () => layers,
    settings: () => settings,
    setSettings: (next) => Object.assign(settings, next),
    busy: () => false,
    shape: { sync() {} },
    changed() {},
  });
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
  const press = (dataset) => {
    screen.root.closest = () => ({ dataset });
    screen.root.dispatchEvent(new Event("click"));
  };
  return { screen, session, space, rig, layers, a, b, pointer, press, tools };
}

test("a revoked tracking resource cannot leave the AR overlay covering the editor", (t) => {
  const { screen, session } = fixture(t, true);
  session.domOverlayState = null;
  screen.tracking = {
    stop() {
      throw new Error("Tracking resource revoked");
    },
  };
  assert.throws(() => screen.stop(), AggregateError);
  assert.equal(screen.root.hidden, true);
  assert.equal(screen.overlay, false);
  assert.equal(screen.trackedAR, false);
  screen.stop();
});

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

test("first real phone pose refits an off-axis view and then holds the model still until Recenter", (t) => {
  const { screen, rig, press } = fixture(t, true);
  const camera = new PerspectiveCamera(54, 0.48);
  const p = camera.projectionMatrix.elements;
  p[8] = 0.17;
  p[9] = -0.12;
  const pose = new Matrix4().makeRotationX(-1.15);
  const view = { transform: { matrix: pose.elements }, projectionMatrix: p };
  const position = () => rig.workspaceRoot.localToWorld(rig.turntable.centre.clone());
  const centred = () => {
    const local = position().applyMatrix4(pose.clone().invert());
    assert.ok(Math.abs(local.z + 0.95) < 1e-6);
    const projected = local.applyMatrix4(camera.projectionMatrix);
    assert.ok(Math.hypot(projected.x, projected.y) < 1e-6);
  };
  screen.frame(view, true);
  centred();
  pose.setPosition(2.1, 1.4, -0.8);
  screen.frame(view);
  centred();
  const fixed = position();
  pose.setPosition(2.9, 1.4, -0.8);
  screen.frame(view);
  assert.ok(position().distanceTo(fixed) < 1e-6);
  press({ action: "reset" });
  screen.frame(view);
  centred();
});

test("a late first mesh is framed when it becomes visible, including on a phone without overlay controls", (t) => {
  const { screen, rig } = fixture(t, false);
  const pose = new Matrix4().makeRotationX(-1.2).setPosition(1.1, 2, 0.1);
  const view = {
    transform: { matrix: pose.elements },
    projectionMatrix: new PerspectiveCamera(52, 0.49).projectionMatrix.elements,
  };
  const model = rig.sculptureRoot.children[0];
  model.visible = false;
  screen.frame(view);
  model.position.set(9, 7, -3);
  model.visible = true;
  screen.frame(view);
  const centre = rig.visibleBounds().getCenter(new Vector3());
  assert.ok(centre.x > 8);
  assert.ok(
    rig.workspaceRoot.localToWorld(centre).distanceTo(new Vector3(0, 0, -0.95).applyMatrix4(pose)) <
      1e-6,
  );
});

function moving(t) {
  const f = fixture(t, true);
  f.layers.select(f.b.id);
  const view = {
    transform: { matrix: new Matrix4().makeRotationX(0.47).setPosition(1, 2, 3).elements },
    projectionMatrix: new PerspectiveCamera(65, 0.5).projectionMatrix.elements,
  };
  f.screen.frame(view);
  f.press({ mode: "move" });
  return { ...f, view };
}

for (const mode of ["add", "subtract", "smooth", "move"]) {
  test("Empty-space rotation crosses clay and preserves " + mode, (t) => {
    const { pointer, layers, b, rig, press } = moving(t);
    press({ mode });
    if (mode === "move") press({ move: "elastic" });
    const root = rig.workspaceRoot;
    const orientation = root.quaternion.clone();
    const centre = root.localToWorld(rig.turntable.centre.clone());
    const old = b.volume.values.slice();
    pointer("pointerdown", 12, 180);
    pointer("pointermove", 15, 182);
    assert.ok(root.quaternion.equals(orientation));
    pointer("pointermove", 200, 400);
    assert.ok(root.quaternion.angleTo(orientation) > 1);
    // Turn back enough for the selected front layer to face the camera again.
    pointer("pointermove", 50, 220);
    pointer("pointerup", 50, 220);
    assert.ok(root.quaternion.angleTo(orientation) > 0.3);
    assert.ok(centre.distanceTo(root.localToWorld(rig.turntable.centre.clone())) < 1e-6);
    assert.equal(layers.active.layer.id, b.id);
    assert.equal(layers.previewing, false);
    assert.equal(layers.undoCount, 0);
    assert.deepEqual(b.volume.values, old);
    const rotated = root.quaternion.clone();
    pointer("pointerdown", 200);
    if (mode === "move") assert.equal(layers.previewing, true);
    pointer("pointermove", 10, 140);
    pointer(mode === "move" ? "pointercancel" : "pointerup", 10, 140);
    assert.ok(root.quaternion.equals(rotated));
    if (mode !== "move") assert.equal(layers.undoCount, 1);
  });
}

test("A pinch takes over an empty-space drag without rotating on finger lift", (t) => {
  const { pointer, rig, layers } = moving(t);
  const root = rig.workspaceRoot;
  const scale = root.scale.x,
    rotation = root.quaternion.clone();
  pointer("pointerdown", 20, 200);
  pointer("pointerdown", 300, 200, 2);
  pointer("pointermove", 350, 200, 2);
  pointer("pointerup", 350, 200, 2);
  pointer("pointermove", 200);
  pointer("pointerup", 200);
  assert.ok(root.scale.x > scale);
  assert.ok(root.quaternion.equals(rotation));
  assert.equal(layers.undoCount, 0);
});

test("Move pulls only the selected clay, never the layer or the workspace, and supports Undo", async (t) => {
  const { pointer, layers, b, rig, tools, press, screen, view } = moving(t);
  const old = b.volume.values.slice(),
    transform = structuredClone(b.transform);
  const matrix = rig.workspaceRoot.matrix.clone();
  press({ move: "depth" });
  pointer("pointerdown", 200);
  assert.ok(layers.previewing);
  pointer("pointermove", 200, 378);
  assert.deepEqual(b.volume.values, old);
  screen.frame({
    ...view,
    transform: { matrix: new Matrix4().makeTranslation(0.1, 0, 0).elements },
  });
  pointer("pointerup", 200, 378);
  await Promise.resolve();
  for (let i = 0; i < 500 && layers.previewing; i++)
    await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(layers.previewing, false);
  assert.equal(tools.busy, false);
  assert.equal(layers.undoCount, 1);
  assert.deepEqual(b.transform, transform);
  assert.ok(rig.workspaceRoot.matrix.equals(matrix));
  assert.notDeepEqual(b.volume.values, old);
  assert.ok(b.volume.sampleLocal({ x: 0, y: 0, z: 0.89 }) < 0);
  press({ action: "undo" });
  assert.equal(layers.undoCount, 0);
  assert.ok(b.volume.sampleLocal({ x: 0, y: 0, z: 0.89 }) > 0);
});

test("Move taps, pinch takeover, interruptions and cancelled reconstruction leave no edit", async (t) => {
  const { screen, pointer, press, layers, b, view, tools } = moving(t);
  const old = b.volume.values.slice();
  for (const action of ["tap", "pinch", "pointercancel", "tracking", "cancel", "exit"]) {
    screen.frame(view);
    pointer("pointerdown", 200);
    assert.equal(layers.previewing, true);
    if (action !== "tap") pointer("pointermove", 215);
    if (action === "pinch") pointer("pointerdown", 300, 400, 2);
    if (action === "tracking") screen.frame(undefined);
    if (action === "pointercancel") pointer("pointercancel", 215);
    if (action === "exit") screen.stop();
    pointer("pointerup", action === "tap" ? 202 : 215);
    if (action === "pinch") pointer("pointerup", 300, 400, 2);
    if (action === "cancel") press({ action: "undo" });
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(layers.previewing, false, action);
    assert.equal(tools.busy, false, action);
    assert.deepEqual(b.volume.values, old);
    assert.equal(layers.undoCount, 0);
  }
});

test("Move refuses locked clay and occluded selections", (t) => {
  const { layers, a, b, pointer, rig } = moving(t);
  const rotation = rig.workspaceRoot.quaternion.clone();
  layers.select(a.id);
  pointer("pointerdown", 200);
  assert.equal(layers.previewing, false);
  pointer("pointerup", 220);
  layers.select(b.id);
  layers.setNodeFlag(b.id, "locked", true);
  pointer("pointerdown", 200);
  pointer("pointermove", 240);
  pointer("pointerup", 240);
  assert.equal(layers.previewing, false);
  assert.ok(rig.workspaceRoot.quaternion.equals(rotation));
});

test("Paint commits through the staged brush, and Undo and Redo restore colour independently of geometry", (t) => {
  const { pointer, layers, b, press, screen, view } = moving(t);
  const geometry = b.volume.values.slice();
  press({ mode: "paint" });
  press({ colour: "#7655bf" });
  assert.equal(layers.paintColour, "#7655bf");
  pointer("pointerdown", 200);
  pointer("pointermove", 205);
  pointer("pointerup", 205);
  for (let i = 0; i < 100 && layers.drawing; i++) screen.frame(view);
  assert.equal(layers.drawing, false);
  assert.equal(layers.undoCount, 1);
  assert.equal(sculptPaint(b.volume).empty, false);
  assert.deepEqual(b.volume.values, geometry);
  press({ action: "undo" });
  assert.equal(sculptPaint(b.volume).empty, true);
  press({ action: "redo" });
  assert.equal(sculptPaint(b.volume).empty, false);
});

test("Brush size and strength update the shared settings, independent of Move", (t) => {
  const { tools, screen, press } = moving(t);
  const size = screen.root.querySelector('[data-field="radius"]');
  const strength = screen.root.querySelector('[data-field="strength"]');
  for (const mode of ["add", "subtract", "smooth", "paint"]) {
    press({ mode });
    size.value = "0.285";
    size.oninput();
    strength.value = "0.48";
    strength.oninput();
    assert.equal(tools.port.settings().radius, 0.285);
    assert.equal(tools.port.settings().strength, 0.48);
  }
  press({ mode: "move" });
  size.value = "0.45";
  size.oninput();
  assert.equal(tools.port.settings().radius, 0.285);
});

test("Two-finger tap cancels the live dab and undoes once, while a pinch preserves history", (t) => {
  const { press, pointer, layers, rig } = moving(t);
  press({ mode: "add" });
  pointer("pointerdown", 200);
  pointer("pointerup", 200);
  assert.equal(layers.undoCount, 1);
  for (const pinch of [true, false]) {
    const before = rig.workspaceRoot.matrix.clone();
    pointer("pointerdown", 200);
    pointer("pointerdown", 260, 400, 2);
    pointer("pointermove", pinch ? 278 : 265, 400, 2);
    pointer("pointermove", 196);
    pointer("pointerup", pinch ? 278 : 260, 400, 2);
    pointer("pointerup", 200);
    assert.equal(layers.undoCount, pinch ? 1 : 0);
    assert.equal(rig.workspaceRoot.matrix.equals(before), !pinch);
    assert.equal(layers.drawing, false);
  }
});

test("Phone editing can switch out of Boolean Preview for one session", (t) => {
  const { press, screen, layers } = moving(t);
  layers.viewMode = "boolean";
  press({ action: "separate" });
  assert.equal(layers.viewMode, "separate");
  screen.stop();
  assert.equal(layers.viewMode, "boolean");
});
