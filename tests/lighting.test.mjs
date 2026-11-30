import assert from "node:assert/strict";
import test from "node:test";
import {
  Box3,
  BoxGeometry,
  DirectionalLight,
  Group,
  HemisphereLight,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  Ray,
  Scene,
  Vector3,
} from "three";
import { installFileReader } from "../scripts/fixtures/export-node.mjs";
import { RecoveryBrowserWorker } from "../scripts/fixtures/node-recovery-worker.mjs";
import { LayerDisplayPreferences } from "../work/test-build/display-preferences.mjs";
import { EditorToolState } from "../work/test-build/editor-tool-state.mjs";
import { encodeExport } from "../work/test-build/glb-export.mjs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { LightRig } from "../work/test-build/light-rig.mjs";
import {
  defaultLighting,
  LIGHT_COLOURS,
  LIGHT_IDS,
  validateLighting,
} from "../work/test-build/lighting.mjs";
import { openSculptProject, saveSculptProject } from "../work/test-build/project.mjs";
import { encodeRecovery } from "../work/test-build/recovery-client.mjs";
import { SDFVolume } from "../work/test-build/sdf.mjs";
import {
  applyKeyShadowState,
  fitKeyShadowFrustum,
  shouldCastKeyShadow,
} from "../work/test-build/shadows.mjs";
import { ShapePreviewModel } from "../work/test-build/shape-preview.mjs";
import { ChunkSurface } from "../work/test-build/surface.mjs";
import { defaultTurntable } from "../work/test-build/turntable.mjs";
import { XRControllerRoles } from "../work/test-build/xr-controller-roles.mjs";
import { XRControllers } from "../work/test-build/xr-controllers.mjs";
import { MENU_SIZE, XRMenuModel } from "../work/test-build/xr-menu-model.mjs";
import { XRSceneRig } from "../work/test-build/xr-scene.mjs";

const settings = {
  mode: "add",
  radius: 0.22,
  strength: 0.35,
  hardness: 0,
  camera: { position: [2, 2, 3], target: [0, 0, 0] },
};
function fixture() {
  const scene = new Scene(),
    xr = new XRSceneRig(scene, new PerspectiveCamera()),
    key = new DirectionalLight("#fff4df", 3.4),
    fill = new DirectionalLight("#d6eaff", 1.4),
    ambient = new HemisphereLight("#ffffff", "#687267", 2.7);
  key.position.set(-3, 5, 4);
  fill.position.set(4, 1, -2);
  scene.add(key, fill, ambient);
  const display = new LayerDisplayPreferences();
  const rig = new LightRig(
    () => display.lighting,
    xr.workspaceRoot,
    key,
    fill,
    ambient,
    undefined,
    () => display.renderStyle,
  );
  return {
    scene,
    xr,
    key,
    fill,
    ambient,
    display,
    rig,
    enable() {
      display.lighting = defaultLighting();
      display.lighting.enabled = true;
      rig.sync();
    },
    dispose() {
      rig.dispose();
      xr.dispose();
    },
  };
}
test("reflection lighting remains stable across frames and restores saved lighting on Normal", () => {
  const f = fixture();
  try {
    for (const custom of [false, true]) {
      if (custom) f.enable();
      f.display.renderStyle = "normal";
      f.rig.sync();
      const original = [f.ambient.intensity, ...f.rig.lights.map((l) => l.intensity)],
        saved = JSON.stringify(f.display.lighting);
      for (const style of ["matte", "glossy"]) {
        f.display.renderStyle = style;
        f.rig.sync();
        const reduced = [f.ambient.intensity, ...f.rig.lights.map((l) => l.intensity)];
        if (custom) assert.deepEqual(reduced, original);
        else {
          assert(reduced[0] < original[0]);
          assert(reduced[1] < original[1]);
        }
        for (let frame = 0; frame < 10; frame++) f.rig.sync();
        assert.deepEqual([f.ambient.intensity, ...f.rig.lights.map((l) => l.intensity)], reduced);
        assert.equal(JSON.stringify(f.display.lighting), saved);
      }
      f.display.renderStyle = "normal";
      f.rig.sync();
      assert.deepEqual([f.ambient.intensity, ...f.rig.lights.map((l) => l.intensity)], original);
    }
  } finally {
    f.dispose();
  }
});
const state = () => ({
  role: "tool",
  connectionId: 1,
  connected: true,
  tracked: true,
  gripTracked: true,
  buttons: { trigger: { pressed: false, justPressed: false } },
});
function aim(f) {
  f.display.lighting.lights.key.position = [0, 0, -1];
  f.rig.sync();
  f.rig.editing = true;
  return new Matrix4();
}
function down(s) {
  s.buttons.trigger = { pressed: true, justPressed: true };
}
function up(s) {
  s.buttons.trigger = { pressed: false, justPressed: false };
}
test("three-point defaults are independent, bounded, optional and legacy lighting is untouched", () => {
  const a = defaultLighting(),
    b = defaultLighting();
  assert(!a.enabled);
  assert.deepEqual(Object.keys(a.lights), LIGHT_IDS);
  a.lights.key.position[0] = 9;
  assert.equal(b.lights.key.position[0], -2);
  assert.deepEqual(validateLighting(b), b);
  const f = fixture();
  try {
    assert.equal(f.key.parent, f.scene);
    assert.equal(f.ambient.intensity, 2.7);
    assert.equal(f.key.intensity, 3.4);
    assert.equal(f.rig.lights[2].intensity, 0);
    assert(!f.rig.handles.visible);
    assert(!("lighting" in f.display.snapshot("p", [])));
  } finally {
    f.dispose();
  }
});
test("validator rejects nonfinite, excessive, coincident, invalid type and malformed project metadata", () => {
  for (const patch of [
    { intensity: NaN },
    { intensity: 7 },
    { enabled: 1 },
    { colour: "red" },
    { type: "spot" },
    { position: [0, 0, 0] },
    { target: [Infinity, 0, 0] },
    { position: [1, 2] },
    { position: [1001, 0, 0] },
  ]) {
    const s = defaultLighting();
    Object.assign(s.lights.key, patch);
    assert.throws(() => validateLighting(s));
  }
  for (const v of [null, [], {}, { ...defaultLighting(), version: 2 }])
    assert.throws(() => validateLighting(v));
});
test("Key shadows default off, toggle and restore receive state, and fit a bounded 1024 map", () => {
  const lights = [new DirectionalLight(), new DirectionalLight(), new DirectionalLight()],
    sculpt = new Group(),
    helper = new Group(),
    mesh = new Mesh(new BoxGeometry(), new MeshBasicMaterial()),
    helperMesh = new Mesh(new BoxGeometry(), new MeshBasicMaterial()),
    renderer = { shadowMap: { enabled: false, type: 0 } };
  sculpt.add(mesh);
  helper.add(helperMesh);
  assert.equal(defaultLighting().shadows, undefined);
  const legacy = validateLighting(defaultLighting());
  assert.equal(legacy.shadows, undefined);
  applyKeyShadowState(renderer, lights, [sculpt], true);
  assert.equal(renderer.shadowMap.enabled, true);
  assert.equal(renderer.shadowMap.type, PCFShadowMap);
  assert.equal(lights[0].castShadow, true);
  assert.equal(lights[1].castShadow, false);
  assert.equal(lights[2].castShadow, false);
  assert.equal(mesh.receiveShadow, true);
  assert.equal(helperMesh.receiveShadow, false);
  const bounds = new Box3(new Vector3(-1, -0.5, -1), new Vector3(1, 0.5, 1));
  const radius = fitKeyShadowFrustum(lights[0], bounds);
  assert(radius > 1 && radius < 10);
  assert.equal(lights[0].shadow.mapSize.x, 1024);
  assert.equal(lights[0].shadow.mapSize.y, 1024);
  assert.equal(lights[0].shadow.camera.left, -radius);
  assert.equal(lights[0].shadow.camera.right, radius);
  assert.equal(lights[0].shadow.camera.near, 0.01);
  const inspectionRadius = fitKeyShadowFrustum(lights[0], bounds, new Vector3(0, 0, 0));
  assert(inspectionRadius >= radius);
  assert.equal(shouldCastKeyShadow(true, true, false), true);
  assert.equal(shouldCastKeyShadow(true, false, true), true);
  assert.equal(shouldCastKeyShadow(true, true, true), true);
  assert.equal(shouldCastKeyShadow(false, true, false), false);
  applyKeyShadowState(renderer, lights, [sculpt], false);
  assert.equal(renderer.shadowMap.enabled, false);
  assert.equal(lights[0].castShadow, false);
  assert.equal(mesh.receiveShadow, false);
  for (const light of lights) light.dispose?.();
  mesh.geometry.dispose();
  mesh.material.dispose();
  helperMesh.geometry.dispose();
  helperMesh.material.dispose();
});
test("only configured sculpt chunk surfaces cast and receive shadows", () => {
  const material = new MeshBasicMaterial(),
    source = new ChunkSurface(material, true),
    preview = new ChunkSurface(material),
    sourceGeometry = new BoxGeometry(),
    previewGeometry = new BoxGeometry();
  try {
    source.update([{ id: 1, geometry: sourceGeometry }]);
    preview.update([{ id: 2, geometry: previewGeometry }]);
    const sourceMesh = source.group.children[0],
      previewMesh = preview.group.children[0];
    assert.equal(sourceMesh.castShadow, true);
    assert.equal(sourceMesh.receiveShadow, true);
    assert.equal(previewMesh.castShadow, false);
    assert.equal(previewMesh.receiveShadow, false);
  } finally {
    sourceGeometry.dispose();
    previewGeometry.dispose();
    material.dispose();
  }
});
test("rig toggles restore exact original positions, targets, colours and intensity repeatedly", () => {
  const f = fixture(),
    target = f.key.target;
  try {
    f.enable();
    for (let i = 0; i < 3; i++) {
      assert.equal(f.key.parent, f.rig.root);
      f.display.lighting.enabled = false;
      f.rig.sync();
      assert.equal(f.key.parent, f.scene);
      assert.equal(f.key.target, target);
      assert.deepEqual(f.key.position.toArray(), [-3, 5, 4]);
      assert.equal(f.key.color.getHexString(), "fff4df");
      assert.equal(f.ambient.intensity, 2.7);
      f.display.lighting.enabled = true;
      f.rig.sync();
    }
  } finally {
    f.dispose();
  }
});
for (const id of LIGHT_IDS)
  test(`${id} enable, colour, intensity and directional aiming are independent of distance`, () => {
    const f = fixture();
    try {
      f.enable();
      const p = f.display.lighting.lights[id],
        l = f.rig.lights[LIGHT_IDS.indexOf(id)];
      p.colour = "#123abc";
      p.intensity = 0.7;
      p.position = [2, 3, 4];
      p.target = [1, 1, 1];
      f.rig.sync();
      assert.equal(l.color.getHexString(), "123abc");
      assert.equal(l.intensity, 0.7);
      assert.deepEqual(l.target.position.toArray(), p.target);
      const d = l.position.clone().sub(l.target.position).normalize();
      p.position = [3, 5, 7];
      f.rig.sync();
      assert(l.position.clone().sub(l.target.position).normalize().distanceTo(d) < 1e-12);
      assert.equal(l.intensity, 0.7);
      p.enabled = false;
      f.rig.sync();
      assert.equal(l.intensity, 0);
      assert(!l.castShadow);
    } finally {
      f.dispose();
    }
  });
test("light grab is neutral-armed, preserves offset, follows controller and release stores workspace position", () => {
  const f = fixture(),
    s = state();
  try {
    f.enable();
    const pose = aim(f);
    down(s);
    f.rig.step(s, pose, true);
    assert(!f.rig.active);
    up(s);
    f.rig.step(s, pose, true);
    assert.equal(f.rig.hover, "key");
    down(s);
    f.rig.step(s, pose, true);
    assert(f.rig.active);
    s.buttons.trigger.justPressed = false;
    f.rig.step(s, new Matrix4().makeTranslation(0.5, 0.2, 0), true);
    assert.deepEqual(f.display.lighting.lights.key.position, [0.5, 0.2, -1]);
    up(s);
    f.rig.step(s, pose, true);
    assert(!f.rig.active);
    assert.deepEqual(f.display.lighting.lights.key.position, [0.5, 0.2, -1]);
    f.rig.editing = false;
    f.rig.sync();
    assert(!f.rig.handles.visible);
    assert.equal(f.key.intensity, 3.4);
  } finally {
    f.dispose();
  }
});
test("misses in edit mode reserve trigger and do not begin a drag", () => {
  const f = fixture(),
    s = state();
  try {
    f.enable();
    aim(f);
    assert(f.rig.step(s, new Matrix4().makeTranslation(50, 0, 0), true));
    down(s);
    assert(f.rig.step(s, new Matrix4().makeTranslation(50, 0, 0), true));
    assert(!f.rig.active);
  } finally {
    f.dispose();
  }
});
test("tracking loss, menu ownership, connection changes and stop cancel and require a neutral trigger", () => {
  const f = fixture(),
    s = state();
  try {
    f.enable();
    const pose = aim(f);
    for (const interrupt of [
      () => (s.tracked = false),
      () => (s.gripTracked = false),
      () => s.connectionId++,
      () => f.rig.cancel(),
    ]) {
      s.tracked = s.gripTracked = true;
      up(s);
      f.rig.step(s, pose, true);
      down(s);
      f.rig.step(s, pose, true);
      assert(f.rig.active);
      interrupt();
      f.rig.step(s, pose, true);
      assert(!f.rig.active);
    }
    s.tracked = s.gripTracked = true;
    up(s);
    f.rig.step(s, pose, true);
    down(s);
    f.rig.step(s, pose, true);
    f.rig.step(s, pose, false);
    assert(!f.rig.active);
    f.rig.stop();
    assert(!f.rig.editing);
  } finally {
    f.dispose();
  }
});
test("workspace scaling/rotation maps grabs back to local coordinates while Turntable never rotates rig", () => {
  const f = fixture(),
    s = state();
  try {
    f.enable();
    aim(f);
    f.xr.workspaceRoot.position.set(0.2, 0.3, 0.4);
    f.xr.workspaceRoot.rotation.set(0, 0.4, 0);
    f.xr.workspaceRoot.scale.setScalar(0.5);
    f.scene.updateMatrixWorld(true);
    const pose = f.xr.workspaceRoot.matrixWorld.clone();
    f.rig.step(s, pose, true);
    down(s);
    f.rig.step(s, pose, true);
    const move = pose.clone().multiply(new Matrix4().makeTranslation(0.2, 0, 0));
    f.rig.step(s, move, true);
    assert(Math.abs(f.display.lighting.lights.key.position[0] - 0.2) < 1e-10);
    f.rig.sync();
    const before = f.key.getWorldPosition(new Vector3());
    f.xr.turntable.enabled = true;
    f.xr.turntable.step(0, defaultTurntable());
    f.xr.turntable.step(200, defaultTurntable());
    assert(f.key.getWorldPosition(new Vector3()).distanceTo(before) < 1e-10);
    assert(!f.xr.sculptureRoot.children.includes(f.rig.root));
  } finally {
    f.dispose();
  }
});
test("inspection rotates only its light with bounded time, pause, reverse, reset and original restoration", () => {
  const f = fixture();
  try {
    f.enable();
    const source = f.xr.sculptureRoot.matrix.clone(),
      table = f.xr.turntable.group.matrix.clone();
    f.rig.inspection.enabled = true;
    f.rig.sync(0);
    f.rig.sync(100);
    assert(f.rig.inspection.angle > 0);
    const a = f.rig.inspection.angle;
    f.rig.inspection.paused = true;
    f.rig.sync(200);
    assert.equal(f.rig.inspection.angle, a);
    f.rig.inspection.paused = false;
    f.rig.inspection.direction = -1;
    f.rig.sync(300);
    assert(Math.abs(f.rig.inspection.angle) < 1e-12);
    f.rig.resetInspection();
    assert.equal(f.rig.inspection.angle, 0);
    assert.deepEqual(f.xr.sculptureRoot.matrix, source);
    assert.deepEqual(f.xr.turntable.group.matrix, table);
    assert(!f.xr.turntable.enabled);
    f.rig.inspection.enabled = false;
    f.rig.sync();
    assert.equal(f.fill.intensity, 1.4);
  } finally {
    f.dispose();
  }
});
test("Studio and transparent Passthrough retain environment and source framing", () => {
  const f = fixture();
  try {
    f.enable();
    for (const env of ["studio", "passthrough"]) {
      f.xr.enter([], env);
      f.rig.sync();
      if (env === "passthrough") assert.equal(f.scene.background, null);
      else assert(f.scene.background.isColor);
      assert(f.xr.visibleBounds().isEmpty());
      f.xr.exit();
    }
  } finally {
    f.dispose();
  }
});
test("native save/load and actual recovery worker preserve lighting without source/history/export changes", async () => {
  const layers = new IndependentLayers(createBaseProject(new SDFVolume(17), settings)),
    f = fixture(),
    worker = globalThis.Worker;
  globalThis.Worker = RecoveryBrowserWorker;
  installFileReader();
  try {
    f.xr.sculptureRoot.add(layers.group);
    const values = layers.active.volume.values.slice(),
      transform = structuredClone(layers.active.layer.transform),
      before = await encodeExport(layers.exportSources(), "fast", 256 * 1024 ** 2);
    layers.display.lighting = defaultLighting();
    layers.display.lighting.enabled = true;
    layers.display.lighting.ambientIntensity = 0.4;
    layers.display.lighting.shadows = { enabled: true };
    layers.display.lighting.lights.rim.colour = "#123456";
    layers.display.lighting.lights.fill.position = [3, 2, 1];
    f.display.lighting = layers.display.lighting;
    f.rig.sync();
    f.rig.editing = true;
    f.rig.sync();
    const display = layers.display.snapshot(layers.project.id, layers.project.layerStack.layers),
      saved = saveSculptProject(layers.project, display),
      restored = openSculptProject(saved);
    assert.deepEqual(restored.displayPreferences.lighting, layers.display.lighting);
    assert.equal(restored.displayPreferences.lighting.shadows.enabled, true);
    const recovery = await encodeRecovery(
      layers,
      settings,
      display,
      undefined,
      new AbortController().signal,
      () => true,
    );
    assert.deepEqual(recovery.data, saved);
    const after = await encodeExport(layers.exportSources(), "fast", 256 * 1024 ** 2);
    assert.deepEqual(after.data, before.data);
    assert.deepEqual(layers.active.volume.values, values);
    assert.deepEqual(layers.active.layer.transform, transform);
    assert.equal(layers.undoCount, 0);
    assert.equal(layers.redoCount, 0);
    assert(!("inspection" in display.lighting));
    assert(!("editing" in display.lighting));
    const legacyDisplay = layers.display.snapshot(
      layers.project.id,
      layers.project.layerStack.layers,
    );
    delete legacyDisplay.lighting;
    const legacyProject = openSculptProject(saveSculptProject(layers.project, legacyDisplay));
    assert.equal(legacyProject.displayPreferences.lighting, undefined);
    f.display.restore(layers.project.id, layers.project.layerStack.layers);
    f.rig.sync();
    assert(!f.rig.config.enabled);
    assert(!f.rig.editing);
  } finally {
    globalThis.Worker = worker;
    f.dispose();
    layers.dispose();
  }
});
test("fixed light/geometry/material resources survive 10k updates and disposal restores borrowed lights once", () => {
  const f = fixture();
  f.enable();
  const objects = f.rig.lights.slice(),
    resources = [];
  f.rig.handles.traverse((o) => {
    if (o.geometry) resources.push(o.geometry);
    if (o.material) resources.push(o.material);
  });
  let disposed = 0;
  resources.forEach((r) => {
    r.addEventListener("dispose", () => disposed++);
  });
  f.rig.inspection.enabled = true;
  for (let i = 0; i < 10000; i++) f.rig.sync(i * 11);
  assert.deepEqual(f.rig.lights, objects);
  let n = 0;
  f.rig.handles.traverse((o) => {
    if (o.geometry) assert.equal(o.geometry, resources[n++]);
    if (o.material) assert.equal(o.material, resources[n++]);
  });
  f.rig.dispose();
  f.rig.dispose();
  assert.equal(disposed, resources.length);
  assert.equal(f.key.parent, f.scene);
  assert.equal(f.key.intensity, 3.4);
  assert.equal(f.ambient.intensity, 2.7);
  f.xr.dispose();
});
test("all lighting menu targets are disjoint and controls update rig settings and reset independently", () => {
  const f = fixture(),
    layers = new IndependentLayers(createBaseProject(new SDFVolume(17), settings));
  const tools = new EditorToolState({
      layers: () => layers,
      shape: new ShapePreviewModel(layers.project.activeLayerId),
      settings: () => settings,
      setSettings() {},
      mode: () => "sculpt",
      selectTool() {},
      selectTransform() {},
      busy: () => false,
      changed() {},
    }),
    model = new XRMenuModel(tools, { lighting: f.rig });
  try {
    model.setRequest("tool-wheel");
    model.activate("world");
    for (const section of [
      "lighting",
      "ambient",
      "light",
      "light-colour",
      "light-position",
      "inspection",
    ]) {
      model.world.section = section;
      const buttons = model.content().buttons;
      for (const b of buttons) {
        assert(b.rect.y + b.rect.height < MENU_SIZE);
        assert(b.rect.height >= 74);
        for (const c of buttons) {
          if (b === c) continue;
          const r = b.rect,
            s = c.rect;
          assert(
            r.x + r.width <= s.x ||
              s.x + s.width <= r.x ||
              r.y + r.height <= s.y ||
              s.y + s.height <= r.y,
            `${b.id} overlaps ${c.id}`,
          );
        }
      }
    }
    model.world.section = "home";
    model.activate("world:lighting");
    model.activate("lighting-enable");
    assert(layers.display.lighting.enabled);
    assert(!model.content().buttons.some((b) => b.id === "lighting-shadows"));
    model.activate("lighting-select:key");
    assert(model.content().buttons.some((b) => b.id === "lighting-shadows"));
    model.activate("lighting-shadows");
    assert.equal(layers.display.lighting.shadows.enabled, true);
    model.activate("lighting-shadows");
    assert.equal(layers.display.lighting.shadows.enabled, false);
    model.world.section = "inspection";
    assert(!model.content().buttons.some((b) => b.id === "inspection-shadows"));
    model.world.section = "lighting";
    model.activate("world:ambient");
    model.activate("lighting-ambient-brighter");
    assert.equal(layers.display.lighting.ambientIntensity, 0.2);
    for (let i = 0; i < 25; i++) model.activate("lighting-ambient-brighter");
    assert.equal(layers.display.lighting.ambientIntensity, 2);
    for (let i = 0; i < 25; i++) model.activate("lighting-ambient-dimmer");
    assert.equal(layers.display.lighting.ambientIntensity, 0);
    model.activate("lighting-ambient-auto");
    assert.equal(layers.display.lighting.ambientIntensity, undefined);
    model.activate("lighting-ambient-brighter");
    model.activate("lighting-reset");
    assert.equal(layers.display.lighting.ambientIntensity, undefined);
    for (const id of LIGHT_IDS) {
      model.world.section = "lighting";
      model.activate("lighting-select:" + id);
      assert.equal(
        model.content().buttons.some((b) => b.id === "lighting-shadows"),
        id === "key",
      );
      model.activate("world:light-colour");
      model.activate("lighting-colour:" + LIGHT_COLOURS[5]);
      assert.equal(layers.display.lighting.lights[id].colour, LIGHT_COLOURS[5]);
      model.activate("world:light");
      model.activate("lighting-individual");
      assert(!layers.display.lighting.lights[id].enabled);
      model.activate("lighting-brighter");
      model.activate("lighting-reset-one");
      assert.deepEqual(layers.display.lighting.lights[id], defaultLighting().lights[id]);
    }
    assert.equal(layers.undoCount, 0);
  } finally {
    f.dispose();
    layers.dispose();
  }
});
for (const dominant of ["left", "right"])
  test(`actual ${dominant} controller light ownership blocks sculpt, alternate, layer grab; navigation and menu stay available`, () => {
    const f = fixture(),
      rays = [new Group(), new Group()],
      grips = [new Group(), new Group()],
      roles = new XRControllerRoles();
    roles.setDominant(dominant);
    let enabled = true,
      alternateEnabled = true,
      mode = "transform";
    const layers = new IndependentLayers(createBaseProject(new SDFVolume(17), settings));
    f.xr.sculptureRoot.add(layers.group);
    const bridge = new XRControllers(
      { getController: (i) => rays[i], getControllerGrip: (i) => grips[i] },
      new Group(),
      roles,
      undefined,
      () => {},
      {
        lighting: f.rig,
        workspace: f.xr.workspaceRoot,
        layers: () => layers,
        toolMode: () => mode,
        stroke: { active: false, update: (s, p, t, e) => (enabled = e), cancel() {} },
        alternate: { active: false, cancel() {}, update: (s, t, e) => (alternateEnabled = e) },
      },
    );
    const source = (hand) => ({
        handedness: hand,
        profiles: ["meta-quest-touch-plus"],
        targetRayMode: "tracked-pointer",
        gripSpace: {},
        gamepad: {
          mapping: "xr-standard",
          axes: [0, 0, 0, 0],
          buttons: Array.from({ length: 6 }, () => ({ value: 0, pressed: false, touched: false })),
        },
      }),
      tool = source(dominant),
      support = source(roles.support),
      session = new EventTarget();
    session.visibilityState = "visible";
    const press = (s, i, on) =>
      Object.assign(s.gamepad.buttons[i], { value: on ? 1 : 0, pressed: on, touched: on });
    let time = 0;
    const update = () => bridge.update((time += 16));
    try {
      bridge.start(session);
      rays[0].dispatchEvent({ type: "connected", data: tool });
      rays[1].dispatchEvent({ type: "connected", data: support });
      rays.forEach((r) => {
        r.visible = true;
      });
      grips.forEach((g) => {
        g.visible = true;
      });
      update();
      update();
      f.enable();
      aim(f);
      update();
      assert(!enabled && !alternateEnabled);
      press(tool, 0, true);
      update();
      assert(f.rig.active);
      rays[0].position.x = 0.2;
      grips[0].position.x = 0.2;
      update();
      assert(Math.abs(f.display.lighting.lights.key.position[0] - 0.2) < 1e-8);
      grips[0].rotation.y = 0.4;
      update();
      const aimed = f.display.lighting.lights.key;
      assert(
        new Vector3(...aimed.target)
          .sub(new Vector3(...aimed.position))
          .normalize()
          .distanceTo(new Vector3(Math.sin(0.4), 0, Math.cos(0.4))) < 1e-8,
      );
      press(tool, 1, true);
      update();
      assert(!bridge.layerGrab.active);
      assert(!f.rig.active);
      press(support, 1, true);
      update();
      assert(bridge.grab.active);
      press(tool, 0, false);
      press(tool, 1, false);
      press(support, 1, false);
      update();
      support.gamepad.axes[3] = -1;
      update();
      assert.equal(bridge.shortcuts.menu, "tool-wheel");
      assert(!enabled);
      support.gamepad.axes[3] = 0;
      update();
      mode = "clay";
      update();
      assert(!f.rig.editing);
      bridge.stop();
      assert(!f.rig.active);
      assert.equal(layers.undoCount, 0);
    } finally {
      bridge.dispose();
      f.dispose();
      layers.dispose();
    }
  });
test("new presets and reset target the current sculpture centre only on explicit actions", () => {
  const scene = new Scene(),
    root = new Group(),
    key = new DirectionalLight(),
    fill = new DirectionalLight(),
    ambient = new HemisphereLight();
  scene.add(root, key, fill, ambient);
  const s = defaultLighting();
  let calls = 0;
  const rig = new LightRig(
    () => s,
    root,
    key,
    fill,
    ambient,
    () => {
      calls++;
      return new Vector3(5, 2, -3);
    },
  );
  try {
    assert.equal(calls, 0);
    const p = rig.preset();
    assert.deepEqual(p.lights.key.target, [5, 2, -3]);
    assert.deepEqual(p.lights.key.position, [3, 4, -1]);
    s.enabled = true;
    rig.reset();
    assert.deepEqual(s.lights.fill.target, [5, 2, -3]);
    for (let i = 0; i < 100; i++) rig.sync(i);
    assert.equal(calls, 2);
  } finally {
    rig.dispose();
  }
});
test("Normal, Matte and Glossy materials and unlit references remain independent of rig changes", async () => {
  const { applyRenderStyle } = await import("../work/test-build/render-style.mjs");
  const { MeshStandardMaterial, MeshBasicMaterial } = await import("three");
  const f = fixture(),
    material = new MeshStandardMaterial({ color: "#123456" }),
    reference = new MeshBasicMaterial({ color: "#abcdef", toneMapped: false });
  try {
    f.enable();
    for (const style of ["normal", "matte", "glossy"]) {
      applyRenderStyle(material, style);
      const before = material.toJSON();
      f.rig.inspection.enabled = true;
      f.rig.sync(0);
      f.rig.sync(100);
      f.display.lighting.lights.fill.colour = "#ff0000";
      f.rig.inspection.enabled = false;
      f.rig.sync();
      assert.deepEqual(material.toJSON(), before);
      assert.equal(reference.color.getHexString(), "abcdef");
      assert.equal(reference.toneMapped, false);
    }
  } finally {
    f.dispose();
    material.dispose();
    reference.dispose();
  }
});
test("tool selection during the menu update cancels light editing in the same frame", () => {
  const f = fixture(),
    rays = [new Group(), new Group()],
    grips = [new Group(), new Group()];
  let mode = "clay",
    switchTool = false;
  const bridge = new XRControllers(
    { getController: (i) => rays[i], getControllerGrip: (i) => grips[i] },
    new Group(),
    new XRControllerRoles(),
    undefined,
    () => {},
    {
      lighting: f.rig,
      toolMode: () => mode,
      menus: {
        active: false,
        update() {
          if (switchTool) mode = "stamp";
          return null;
        },
        close() {},
      },
    },
  );
  const session = new EventTarget();
  session.visibilityState = "visible";
  try {
    bridge.start(session);
    bridge.update(0);
    f.enable();
    f.rig.editing = true;
    switchTool = true;
    bridge.update(16);
    assert(!f.rig.editing);
    assert(!f.rig.active);
  } finally {
    bridge.dispose();
    f.dispose();
  }
});
test("studio icon front follows the beam and four barn doors fold shut when disabled or dimmed to zero", () => {
  const f = fixture();
  try {
    f.enable();
    f.rig.editing = true;
    for (const id of LIGHT_IDS) {
      const p = f.display.lighting.lights[id],
        icon = f.rig.handles.getObjectByName(`${id} studio light`);
      p.position = [1, 2, 3];
      p.target = [-0.5, 0.3, -1];
      f.rig.sync();
      const front = new Vector3(0, 0, -1).applyQuaternion(icon.quaternion),
        direction = new Vector3(...p.target).sub(new Vector3(...p.position)).normalize();
      assert(front.distanceTo(direction) < 1e-12);
      const doors = icon.children.filter((o) => o.name.startsWith("Barn door"));
      assert.equal(doors.length, 4);
      doors.forEach((o) => {
        assert.equal(o.children[0].rotation.x, -Math.PI / 4);
      });
      p.enabled = false;
      f.rig.sync();
      doors.forEach((o) => {
        assert.equal(o.children[0].rotation.x, -Math.PI);
      });
      assert(f.rig.handles.visible);
      p.enabled = true;
      p.intensity = 0;
      f.rig.sync();
      doors.forEach((o) => {
        assert.equal(o.children[0].rotation.x, -Math.PI);
      });
      assert.equal(f.rig.lights[LIGHT_IDS.indexOf(id)].intensity, 0);
    }
  } finally {
    f.dispose();
  }
});
test("hand attachment preserves pickup pose and follows grip translation and wrist rotation rather than the selection ray", () => {
  const f = fixture(),
    s = state();
  try {
    f.enable();
    const ray = aim(f),
      grip = new Matrix4().makeTranslation(0.2, 0.1, -0.9);
    f.rig.sync();
    const icon = f.rig.handles.getObjectByName("key studio light"),
      initial = new Matrix4().compose(icon.position, icon.quaternion, new Vector3(1, 1, 1)),
      before = structuredClone(f.display.lighting.lights.key);
    f.rig.step(s, ray, true, grip);
    down(s);
    f.rig.step(s, ray, true, grip);
    assert.deepEqual(f.display.lighting.lights.key.position, before.position);
    s.buttons.trigger.justPressed = false;
    const hand = new Matrix4().makeRotationY(0.6).setPosition(0.3, 0.2, -0.8),
      expected = hand.clone().multiply(grip.clone().invert()).multiply(initial),
      position = new Vector3().setFromMatrixPosition(expected),
      direction = new Vector3(0, 0, -1).transformDirection(expected);
    f.rig.step(s, ray, true, hand);
    const p = f.display.lighting.lights.key;
    assert(new Vector3(...p.position).distanceTo(position) < 1e-12);
    assert(new Vector3(...p.target).sub(position).normalize().distanceTo(direction) < 1e-12);
    assert(Math.abs(position.distanceTo(new Vector3(...p.target)) - 1) < 1e-12);
    f.rig.sync();
    assert(new Vector3(0, 0, -1).applyQuaternion(icon.quaternion).distanceTo(direction) < 1e-12);
    const released = structuredClone(p);
    up(s);
    f.rig.step(s, ray, true, hand);
    f.rig.step(s, ray, true, new Matrix4());
    assert.deepEqual(p, released);
  } finally {
    f.dispose();
  }
});
test("wrist roll persists without changing beam direction and survives native and actual recovery serialization", async () => {
  const f = fixture(),
    s = state(),
    layers = new IndependentLayers(createBaseProject(new SDFVolume(17), settings)),
    worker = globalThis.Worker;
  globalThis.Worker = RecoveryBrowserWorker;
  try {
    f.enable();
    const ray = aim(f),
      grip = new Matrix4().makeTranslation(0, 0, -1);
    f.rig.step(s, ray, true, grip);
    down(s);
    f.rig.step(s, ray, true, grip);
    s.buttons.trigger.justPressed = false;
    f.rig.step(s, ray, true, new Matrix4().makeRotationZ(0.7).setPosition(0, 0, -1));
    const p = f.display.lighting.lights.key;
    assert(Math.abs(Math.abs(p.roll) - 0.7) < 1e-12);
    assert(
      new Vector3(...p.target)
        .sub(new Vector3(...p.position))
        .normalize()
        .distanceTo(new Vector3(0, 0, 1)) < 1e-12,
    );
    f.rig.sync();
    const before = f.rig.handles.getObjectByName("key studio light").quaternion.clone();
    layers.display.lighting = f.display.lighting;
    const display = layers.display.snapshot(layers.project.id, layers.project.layerStack.layers),
      raw = saveSculptProject(layers.project, display),
      reopened = openSculptProject(raw);
    assert.equal(reopened.displayPreferences.lighting.lights.key.roll, p.roll);
    const recovery = await encodeRecovery(
      layers,
      settings,
      display,
      undefined,
      new AbortController().signal,
      () => true,
    );
    assert.deepEqual(recovery.data, raw);
    f.display.lighting = reopened.displayPreferences.lighting;
    f.rig.sync();
    assert(
      Math.abs(f.rig.handles.getObjectByName("key studio light").quaternion.dot(before)) >
        1 - 1e-12,
    );
    f.rig.reset("key");
    assert.equal(f.display.lighting.lights.key.roll, undefined);
  } finally {
    globalThis.Worker = worker;
    layers.dispose();
    f.dispose();
  }
});
test("grip-space rotation under a transformed workspace preserves the attached light pose", () => {
  const f = fixture(),
    s = state();
  try {
    f.enable();
    const rayLocal = aim(f);
    f.xr.workspaceRoot.position.set(0.3, 1, -0.4);
    f.xr.workspaceRoot.rotation.set(0.2, 0.6, -0.3);
    f.xr.workspaceRoot.scale.setScalar(0.4);
    f.scene.updateMatrixWorld(true);
    const parent = f.xr.workspaceRoot.matrixWorld,
      ray = parent.clone().multiply(rayLocal),
      start = parent.clone().multiply(new Matrix4().makeTranslation(0, 0, -1));
    f.rig.step(s, ray, true, start);
    down(s);
    f.rig.step(s, ray, true, start);
    s.buttons.trigger.justPressed = false;
    const after = parent
      .clone()
      .multiply(new Matrix4().makeRotationY(0.5).setPosition(0.1, 0.2, -1));
    f.rig.step(s, ray, true, after);
    const p = f.display.lighting.lights.key;
    assert(new Vector3(...p.position).distanceTo(new Vector3(0.1, 0.2, -1)) < 1e-10);
    assert(
      new Vector3(...p.target)
        .sub(new Vector3(...p.position))
        .normalize()
        .distanceTo(new Vector3(Math.sin(0.5), 0, Math.cos(0.5))) < 1e-10,
    );
  } finally {
    f.dispose();
  }
});
test("bad grip poses cancel without publishing nonfinite light metadata or resuming a held trigger", () => {
  const f = fixture(),
    s = state();
  try {
    f.enable();
    const ray = aim(f);
    f.rig.step(s, ray, true);
    down(s);
    f.rig.step(s, ray, true);
    const before = structuredClone(f.display.lighting);
    const bad = new Matrix4();
    bad.elements[0] = NaN;
    f.rig.step(s, ray, true, bad);
    assert(!f.rig.active);
    assert.deepEqual(f.display.lighting, before);
    s.buttons.trigger.justPressed = false;
    f.rig.step(s, ray, true);
    assert(!f.rig.active);
    assert.deepEqual(validateLighting(f.display.lighting), f.display.lighting);
  } finally {
    f.dispose();
  }
});
test("optional light roll validates, retains legacy omission and rejects damaged angles", () => {
  for (const roll of [NaN, Infinity, Math.PI + 0.01, "0"]) {
    const s = defaultLighting();
    s.lights.key.roll = roll;
    assert.throws(() => validateLighting(s));
  }
  const s = defaultLighting();
  s.lights.key.roll = Math.PI;
  assert.equal(validateLighting(s).lights.key.roll, Math.PI);
  assert.equal(validateLighting(defaultLighting()).lights.key.roll, undefined);
});

test("ambient control bounds, persistence, automatic defaults and zero fill", () => {
  const f = fixture();
  try {
    assert.equal(f.rig.environmentIntensity, 1);
    f.enable();
    assert.equal(f.rig.environmentIntensity, 0.1);
    for (const value of [0, 0.4, 2]) {
      f.display.lighting.ambientIntensity = value;
      const saved = f.display.snapshot("p", []);
      const restored = new LayerDisplayPreferences();
      restored.restore("p", [], saved);
      assert.equal(restored.lighting.ambientIntensity, value);
      f.rig.sync();
      assert.equal(f.ambient.intensity, 2.7 * value);
      assert.equal(f.rig.environmentIntensity, value);
      assert.equal(f.key.intensity, 3.4);
    }
    for (const value of [-1, 2.1, NaN, Infinity, "1", null])
      assert.throws(() => validateLighting({ ...defaultLighting(), ambientIntensity: value }));
    delete f.display.lighting.ambientIntensity;
    assert.equal(f.rig.environmentIntensity, 0.1);
    f.display.lighting.enabled = false;
    assert.equal(f.rig.environmentIntensity, 1);
  } finally {
    f.dispose();
  }
});

test("studio reflection angle round trips as optional display metadata", () => {
  const display = new LayerDisplayPreferences();
  display.lighting = defaultLighting();
  const restored = new LayerDisplayPreferences();
  for (const angle of [undefined, -180, 0, 75, 180]) {
    display.lighting.reflectionAngle = angle;
    restored.restore("p", [], display.snapshot("p", []));
    assert.equal(restored.lighting.reflectionAngle, angle);
    assert.equal(restored.lighting.enabled, false);
  }
  for (const angle of [-181, 181, Infinity, NaN, "45", null])
    assert.throws(() => validateLighting({ ...defaultLighting(), reflectionAngle: angle }));
});

test("desktop light handles select the nearest light, respect transformed workspaces and hide independently of XR editing", () => {
  const f = fixture();
  try {
    const ray = new Ray(new Vector3(-2, 2, 6), new Vector3(0, 0, -1));
    assert.equal(f.rig.pickHandle(ray), null);
    f.rig.desktopVisible = true;
    f.rig.sync();
    assert(f.rig.handles.visible);
    assert(!f.rig.editing);
    assert.equal(f.rig.pickHandle(ray), "key");
    f.rig.root.parent.position.set(1, 2, 3);
    f.rig.root.parent.scale.setScalar(2);
    f.rig.root.updateWorldMatrix(true, false);
    const point = new Vector3()
      .fromArray(f.rig.config.lights.fill.position)
      .applyMatrix4(f.rig.root.matrixWorld);
    ray.origin.copy(point).add(new Vector3(0, 0, 10));
    assert.equal(f.rig.pickHandle(ray), "fill");
    ray.direction.set(0, 1, 0);
    assert.equal(f.rig.pickHandle(ray), null);
    f.rig.desktopVisible = false;
    f.rig.sync();
    assert(!f.rig.handles.visible);
    assert.equal(f.rig.pickHandle(ray), null);
    f.enable();
    f.rig.editing = true;
    f.rig.sync();
    assert(f.rig.handles.visible);
  } finally {
    f.dispose();
  }
});
