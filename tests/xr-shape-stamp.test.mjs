import assert from "node:assert/strict";
import test from "node:test";
import { Euler, Group, Matrix4, Quaternion, Vector3 } from "three";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { EditorToolState } from "../work/test-build/editor-tool-state.mjs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { openSculptProject, saveSculptProject } from "../work/test-build/project.mjs";
import { SDFVolume } from "../work/test-build/sdf.mjs";
import { ShapePreviewModel, shapeDimensionsForKind } from "../work/test-build/shape-preview.mjs";
import { SHAPE_KINDS } from "../work/test-build/shapes.mjs";
import { SparseSDFVolume } from "../work/test-build/sparse-sdf.mjs";
import { XRBrushSizing } from "../work/test-build/xr-brush-sizing.mjs";
import { XRClayStroke } from "../work/test-build/xr-clay-stroke.mjs";
import { XRControllerRoles } from "../work/test-build/xr-controller-roles.mjs";
import { XRControllers } from "../work/test-build/xr-controllers.mjs";
import { projectHistoryShortcuts } from "../work/test-build/xr-history-shortcuts.mjs";
import { XRShapeStamp, XRToolInteraction } from "../work/test-build/xr-shape-stamp.mjs";

const settings = {
  mode: "add",
  radius: 0.14,
  strength: 0.35,
  hardness: 0.6,
  camera: { position: [2, 2, 3], target: [0, 0, 0] },
};
const near = (a, b, e = 1e-7) => assert(Math.abs(a - b) < e, `${a} != ${b}`);
const poseAt = (x = 0, y = 0, z = 0) => new Matrix4().makeTranslation(x, y, z + 0.12);
function fixture(resolution = 33, sparse = false) {
  const volume = sparse ? new SparseSDFVolume(resolution) : new SDFVolume(resolution, 1.6, false);
  volume.getDenseView()?.fill(6.4);
  const layers = new IndependentLayers(createBaseProject(volume, settings)),
    shape = new ShapePreviewModel(layers.project.activeLayerId),
    root = new Group();
  let state = { ...settings },
    mode = "sculpt",
    busy = false,
    changes = 0;
  const tools = new EditorToolState({
    layers: () => layers,
    shape,
    settings: () => state,
    setSettings: (v) => (state = v),
    mode: () => mode,
    selectTool: (t) => {
      shape.setEnabled(t === "stamp", layers.project.layerStack);
      mode = "sculpt";
      state = { ...state, mode: t === "smooth" ? "smooth" : "add" };
    },
    selectTransform: (m) => (mode = m),
    busy: () => busy,
    changed() {},
  });
  tools.select("stamp");
  const stamp = new XRShapeStamp(
      () => layers,
      tools,
      root,
      () => changes++,
    ),
    tool = {
      role: "tool",
      handedness: "right",
      connectionId: 1,
      connected: true,
      tracked: true,
      gripTracked: true,
      stick: { available: true, x: 0, y: 0 },
      buttons: {
        grip: { pressed: false, rawValue: 0 },
        trigger: { pressed: false, justPressed: false, rawValue: 0 },
      },
    };
  let time = 0;
  const update = (pose = poseAt(), enabled = true) =>
    stamp.update(tool, pose, (time += 16), enabled, pose);
  const release = (pose = poseAt()) => {
    Object.assign(tool.buttons.trigger, { pressed: false, justPressed: false, rawValue: 0 });
    update(pose);
  };
  const press = (pose = poseAt()) => {
    Object.assign(tool.buttons.trigger, { pressed: true, justPressed: true, rawValue: 1 });
    update(pose);
  };
  return {
    layers,
    volume,
    shape,
    tools,
    root,
    stamp,
    tool,
    update,
    release,
    press,
    set busy(v) {
      busy = v;
    },
    get changes() {
      return changes;
    },
    dispose() {
      stamp.dispose();
      layers.dispose();
    },
  };
}
for (const kind of SHAPE_KINDS)
  test(`VR ${kind} deposits in empty space, holds exactly once, subtracts and restores exact voxel history`, () => {
    const f = fixture();
    try {
      const d = f.shape.definition;
      f.shape.set(
        { ...d, kind, dimensions: shapeDimensionsForKind(kind, [0.6, 0.7, 0.5]) },
        f.layers.project.layerStack,
      );
      const before = f.volume.values.slice();
      f.release();
      assert.deepEqual(f.volume.values, before, "ghost is nondestructive");
      assert(f.stamp.ghost.group.visible);
      f.press();
      assert.equal(f.layers.undoCount, 1);
      assert(f.volume.sampleLocal({ x: 0, y: 0, z: 0 }) < 0);
      const after = f.volume.values.slice();
      for (let i = 0; i < 12; i++) f.update(poseAt(i * 0.025));
      assert.equal(f.layers.undoCount, 1);
      assert.deepEqual(f.volume.values, after);
      assert.equal(f.changes, 1);
      f.layers.undo();
      assert.deepEqual(f.volume.values, before);
      f.layers.undo(true);
      assert.deepEqual(f.volume.values, after);
      f.release();
      f.tools.adjust("operation", 1);
      f.press();
      assert.equal(f.layers.undoCount, 2);
      assert(f.volume.sampleLocal({ x: 0, y: 0, z: 0 }) > 0);
      f.layers.undo();
      assert.deepEqual(f.volume.values, after);
      f.tools.adjust("operation", -1);
      f.release(poseAt(0.9));
      f.press(poseAt(0.9));
      assert(f.volume.sampleLocal({ x: 0.9, y: 0, z: 0 }) < 0);
      assert(f.volume.sampleLocal({ x: 0.45, y: 0, z: 0 }) > 0, "separate floating component");
    } finally {
      f.dispose();
    }
  });
test("preview rotation and pose equal the committed kernel after tracking/workspace/sculpture/layer transforms", () => {
  const f = fixture(),
    workspace = new Group(),
    sculpture = new Group();
  try {
    workspace.add(sculpture);
    sculpture.add(f.layers.group);
    workspace.position.set(0.3, 1.1, -0.8);
    workspace.rotation.set(0.2, 0.4, -0.1);
    workspace.scale.setScalar(0.45);
    sculpture.position.set(0.1, -0.1, 0.1);
    sculpture.rotation.y = 0.3;
    f.layers.setActiveTransform({
      position: [0.2, 0.1, -0.1],
      rotation: [0.2, -0.3, 0.1],
      scale: [1.2, 1.2, 1.2],
    });
    const transform = JSON.stringify(f.layers.active.layer.transform);
    f.root.position.set(0.2, -0.1, 0.3);
    f.root.rotation.set(0.1, 0.2, 0);
    const d = f.shape.definition;
    f.shape.set(
      {
        ...d,
        kind: "box",
        dimensions: [0.6, 0.3, 0.4],
        transform: { ...d.transform, scale: [0.8, 0.8, 0.8] },
      },
      f.layers.project.layerStack,
    );
    f.tools.adjust("rotation-0", 1);
    const surface = f.layers.active.surface.group;
    surface.updateWorldMatrix(true, false);
    const local = new Vector3(0.1, 0.2, -0.1),
      world = local.clone().applyMatrix4(surface.matrixWorld),
      q = new Quaternion().setFromEuler(new Euler(0.4, 0.6, -0.2)),
      origin = world.clone().addScaledVector(new Vector3(0, 0, -1).applyQuaternion(q), -0.12),
      pose = new Matrix4().compose(origin, q, new Vector3(1, 1, 1));
    f.release(pose);
    const definition = f.shape.definition;
    definition.transform.position.forEach((v, i) => {
      near(v, local.toArray()[i]);
    });
    const inner = f.stamp.ghost.group.children[0];
    inner.updateWorldMatrix(true, true);
    const center = new Vector3().setFromMatrixPosition(inner.matrixWorld);
    near(center.distanceTo(world), 0);
    const expectedLocal = surface
        .getWorldQuaternion(new Quaternion())
        .invert()
        .multiply(q)
        .multiply(new Quaternion().setFromEuler(new Euler(Math.PI / 12, 0, 0))),
      actual = new Quaternion().setFromEuler(new Euler(...definition.transform.rotation));
    near(Math.abs(actual.dot(expectedLocal)), 1);
    let captured;
    const original = f.layers.stampShape.bind(f.layers);
    f.layers.stampShape = (value) => {
      captured = value;
      return original(value);
    };
    f.press(pose);
    assert.deepEqual(captured, definition);
    assert(f.volume.sampleLocal(local) < 0);
    assert.equal(JSON.stringify(f.layers.active.layer.transform), transform);
    near(f.shape.definition.transform.scale[0], 0.8);
  } finally {
    f.dispose();
  }
});
test("outside Add grows on one press; held input never repeats and far Subtract never expands", () => {
  const f = fixture();
  try {
    f.release(poseAt(1.4));
    assert.match(f.stamp.feedback, /grows on commit/);
    f.press(poseAt(1.4));
    assert.equal(f.layers.undoCount, 1);
    assert(f.layers.active.volume.bounds.max[0] > 1.6);
    const after = saveSculptProject(f.layers.project);
    f.update(poseAt());
    assert.equal(f.layers.undoCount, 1);
    assert.deepEqual(saveSculptProject(f.layers.project), after);
    f.release(poseAt(100));
    f.tools.adjust("operation", 1);
    f.update(poseAt(100));
    assert.match(f.stamp.feedback, /only existing material inside/);
    const dimensions = f.layers.active.volume.dimensions;
    f.press(poseAt(100));
    assert.equal(f.layers.undoCount, 1);
    assert.deepEqual(f.layers.active.volume.dimensions, dimensions);
  } finally {
    f.dispose();
  }
});
test("all four ghost geometries are cached, Add/Subtract colors differ and no preview is native data", () => {
  const f = fixture();
  try {
    const bytes = saveSculptProject(f.layers.project);
    for (const kind of [...SHAPE_KINDS, ...SHAPE_KINDS]) {
      const d = f.shape.definition;
      f.shape.set(
        { ...d, kind, dimensions: shapeDimensionsForKind(kind, d.dimensions) },
        f.layers.project.layerStack,
      );
      f.release();
    }
    assert.equal(f.stamp.ghost.cachedShapes, 4);
    assert.equal(f.stamp.ghost.stats.geometryBuilds, 4);
    const solid = f.stamp.ghost.group.children[0].children.find((o) => o.isMesh),
      add = solid.material.color.getHexString();
    f.tools.adjust("operation", 1);
    f.update();
    assert.notEqual(solid.material.color.getHexString(), add);
    assert.deepEqual(saveSculptProject(f.layers.project), bytes);
    assert.equal(f.layers.undoCount, 0);
  } finally {
    f.dispose();
  }
});
for (const interruption of [
  "menu/grab",
  "tracking",
  "grip tracking",
  "disconnect",
  "role",
  "busy",
  "Tool grip",
  "session end",
  "tool switch",
  "layer switch",
])
  test(`stamp safely rearms after ${interruption}`, () => {
    const f = fixture();
    try {
      f.release();
      f.press();
      const count = f.layers.undoCount;
      let enabled = true,
        restore = () => {};
      switch (interruption) {
        case "menu/grab":
          enabled = false;
          break;
        case "tracking":
          f.tool.tracked = false;
          restore = () => (f.tool.tracked = true);
          break;
        case "grip tracking":
          f.tool.gripTracked = false;
          restore = () => (f.tool.gripTracked = true);
          break;
        case "disconnect":
          f.tool.connected = false;
          restore = () => {
            f.tool.connected = true;
            f.tool.connectionId++;
          };
          break;
        case "role":
          f.tool.role = "support";
          restore = () => (f.tool.role = "tool");
          break;
        case "busy":
          f.busy = true;
          restore = () => (f.busy = false);
          break;
        case "Tool grip":
          f.tool.buttons.grip.pressed = true;
          restore = () => (f.tool.buttons.grip.pressed = false);
          break;
        case "session end":
          f.stamp.cancel();
          break;
        case "tool switch":
          f.tools.select("clay");
          restore = () => f.tools.select("stamp");
          break;
        case "layer switch":
          f.layers.create(64, true);
          break;
      }
      f.update(poseAt(0.9), enabled);
      restore();
      f.update(poseAt(0.9));
      assert.equal(f.layers.undoCount, count, "held trigger does not leak after interruption");
      f.release(poseAt(0.9));
      f.press(poseAt(0.9));
      if (interruption === "layer switch") {
        f.release(poseAt(0.9));
        for (let frame = 0; frame < 100 && f.layers.undoCount === count; frame++)
          f.update(poseAt(0.9));
      }
      assert.equal(f.layers.undoCount, count + 1);
    } finally {
      f.dispose();
    }
  });
for (const flag of ["visible", "locked"])
  test(`VR stamp refuses ${flag} restriction and never edits unrelated volumes`, () => {
    const f = fixture();
    try {
      const other = f.layers.create(64, true, "dense"),
        base = f.volume.values.slice(),
        otherBefore = other.volume.getDenseView().slice();
      f.layers.setFlag(other.id, flag, flag === "locked");
      f.release();
      f.press();
      assert.equal(f.layers.undoCount, 0);
      assert.deepEqual(f.volume.values, base);
      assert.deepEqual(other.volume.getDenseView(), otherBefore);
      f.layers.setFlag(other.id, flag, flag !== "locked");
      f.release();
      f.press();
      assert.equal(f.layers.undoCount, 1);
      assert.deepEqual(f.volume.values, base);
      assert.notDeepEqual(other.volume.getDenseView(), otherBefore);
    } finally {
      f.dispose();
    }
  });
test("stamp thumbstick scale is proportional, time-based, bounded and independent of workspace scale/hand", () => {
  const run = (hz, hand) => {
    const f = fixture(),
      sizing = new XRBrushSizing(f.tools);
    try {
      f.tool.handedness = hand;
      sizing.update(f.tool, [f.tool], 0, true, false);
      f.tool.stick.y = -0.6;
      for (let i = 1; i <= hz; i++) sizing.update(f.tool, [f.tool], (i * 1000) / hz, true, false);
      return f.shape.definition.transform.scale[0];
    } finally {
      f.dispose();
    }
  };
  const values = [30, 72, 120].map((hz) => run(hz, "left"));
  values.forEach((v) => {
    near(v, values[0]);
  });
  near(values[0], run(72, "right"));
  const f = fixture(),
    sizing = new XRBrushSizing(f.tools);
  try {
    const before = saveSculptProject(f.layers.project),
      dims = f.shape.definition.dimensions;
    sizing.update(f.tool, [f.tool], 0, true, false);
    f.tool.stick.y = -1;
    sizing.update(f.tool, [f.tool], 50, true, false);
    assert(f.shape.definition.transform.scale[0] > 1);
    assert.deepEqual(f.shape.definition.dimensions, dims);
    const workspace = new Group();
    workspace.add(f.layers.group);
    workspace.scale.setScalar(0.3);
    f.release();
    const localScale = f.shape.definition.transform.scale[0];
    workspace.scale.setScalar(0.8);
    f.update();
    near(f.shape.definition.transform.scale[0], localScale);
    assert.match(sizing.feedback, /Stamp scale/);
    const scale = f.shape.definition.transform.scale[0];
    sizing.update(f.tool, [f.tool], 100, false, false);
    sizing.update(f.tool, [f.tool], 150, true, false);
    near(f.shape.definition.transform.scale[0], scale);
    f.tool.stick.y = 0;
    sizing.update(f.tool, [f.tool], 166, true, false);
    f.tool.stick.y = 1;
    sizing.update(f.tool, [f.tool], 216, true, false);
    assert(f.shape.definition.transform.scale[0] < scale);
    f.tools.setStampScale(100);
    near(f.shape.definition.transform.scale[0], 10);
    f.tools.setStampScale(0.0001);
    near(f.shape.definition.transform.scale[0], 0.02);
    assert.deepEqual(saveSculptProject(f.layers.project), before);
    assert.equal(f.layers.undoCount, 0);
  } finally {
    f.dispose();
  }
});
test("shared interaction router retains Clay/Steady while preventing cross-tool trigger leakage", () => {
  const f = fixture(),
    clay = new XRClayStroke(() => f.layers, f.tools, f.root),
    router = new XRToolInteraction(f.tools, clay, f.stamp);
  try {
    f.tools.path.steady = 80;
    f.tools.path.straightLine = true;
    router.update(f.tool, poseAt(), 0, true, poseAt());
    Object.assign(f.tool.buttons.trigger, { pressed: true, justPressed: true });
    router.update(f.tool, poseAt(), 16, true, poseAt());
    assert.equal(f.layers.undoCount, 1);
    assert(router.active);
    f.tools.select("clay");
    router.update(f.tool, poseAt(0.9), 32, true, poseAt(0.9));
    assert(!clay.active);
    assert(!f.stamp.ghost.group.visible);
    f.tool.buttons.trigger.pressed = false;
    router.update(f.tool, poseAt(0.9), 48, true, poseAt(0.9));
    f.tool.buttons.trigger.pressed = true;
    router.update(f.tool, poseAt(0.9), 64, true, poseAt(0.9));
    assert(clay.active);
    assert.equal(f.tools.path.steady, 80);
    assert(f.tools.path.straightLine);
    router.cancel();
    assert(!router.active);
    assert.equal(f.layers.undoCount, 1);
  } finally {
    clay.dispose();
    f.dispose();
  }
});
test("VR floating stamps survive native round trip and both neutral binary GLB paths", async () => {
  const f = fixture();
  let loaded;
  const groups = [],
    old = globalThis.FileReader;
  try {
    f.release(poseAt(-0.6));
    f.press(poseAt(-0.6));
    f.release(poseAt(0.6));
    f.tools.adjust("shape", 1);
    f.press(poseAt(0.6));
    loaded = new IndependentLayers(openSculptProject(saveSculptProject(f.layers.project)));
    assert.deepEqual(loaded.active.volume.getDenseView(), f.volume.values);
    assert(loaded.active.triangles > 0);
    f.layers.composite.setQuality(64);
    await f.layers.composite.flush();
    groups.push(f.layers.exportGroup(), f.layers.composite.exportGroup());
    globalThis.FileReader = class {
      readAsArrayBuffer(blob) {
        blob.arrayBuffer().then((buffer) => {
          this.result = buffer;
          this.onloadend?.();
        });
      }
    };
    for (const group of groups) {
      assert(group.children.length);
      assert(!group.children.some((o) => o.userData.previewOnly));
      const glb = await new GLTFExporter().parseAsync(group, { binary: true }),
        view = new DataView(glb);
      assert.equal(view.getUint32(0, true), 0x46546c67);
      const json = JSON.parse(
        new TextDecoder().decode(new Uint8Array(glb, 20, view.getUint32(12, true))),
      );
      assert(json.meshes.length);
      for (const mesh of json.meshes)
        for (const primitive of mesh.primitives)
          assert.equal(primitive.attributes.COLOR_0, undefined);
      const positions = group.children[0].geometry.getAttribute("position");
      let left = false,
        right = false;
      for (let i = 0; i < positions.count; i++) {
        left ||= positions.getX(i) < -0.4;
        right ||= positions.getX(i) > 0.4;
      }
      assert(left && right);
    }
  } finally {
    globalThis.FileReader = old;
    groups.forEach((g) => {
      g.traverse((o) => {
        if (o.isMesh) o.geometry.dispose();
      });
    });
    loaded?.dispose();
    f.dispose();
  }
});
for (const blocked of [
  "menu/grab",
  "tracking",
  "grip tracking",
  "disconnect",
  "support role",
  "busy",
  "Tool grip",
  "invalid pose",
  "Boolean view",
])
  test(`a fresh trigger press is rejected during ${blocked} and cannot leak on recovery`, () => {
    const f = fixture();
    try {
      f.release();
      let enabled = true,
        pose = poseAt(),
        restore = () => {};
      if (blocked === "menu/grab") enabled = false;
      if (blocked === "tracking") {
        f.tool.tracked = false;
        restore = () => (f.tool.tracked = true);
      }
      if (blocked === "grip tracking") {
        f.tool.gripTracked = false;
        restore = () => (f.tool.gripTracked = true);
      }
      if (blocked === "disconnect") {
        f.tool.connected = false;
        restore = () => (f.tool.connected = true);
      }
      if (blocked === "support role") {
        f.tool.role = "support";
        restore = () => (f.tool.role = "tool");
      }
      if (blocked === "busy") {
        f.busy = true;
        restore = () => (f.busy = false);
      }
      if (blocked === "Tool grip") {
        f.tool.buttons.grip.rawValue = 0.6;
        restore = () => (f.tool.buttons.grip.rawValue = 0);
      }
      if (blocked === "invalid pose") pose.elements[0] = NaN;
      if (blocked === "Boolean view") {
        f.layers.viewMode = "boolean";
        restore = () => (f.layers.viewMode = "separate");
      }
      Object.assign(f.tool.buttons.trigger, { pressed: true, justPressed: true, rawValue: 1 });
      f.update(pose, enabled);
      assert.equal(f.stamp.ghost.group.visible, blocked === "Tool grip");
      assert.equal(f.layers.undoCount, 0);
      restore();
      f.update();
      assert.equal(f.layers.undoCount, 0);
      f.release();
      f.press();
      assert.equal(f.layers.undoCount, 1);
    } finally {
      f.dispose();
    }
  });
test("staged stamp history owns exact snapshots and is immune to caller buffer mutation", () => {
  const f = fixture();
  try {
    const h = f.layers.active.history,
      i = f.volume.index(16, 16, 16),
      before = f.volume.values[i],
      patch = {
        indices: new Uint32Array([i]),
        before: new Float32Array([before]),
        after: new Float32Array([-0.1]),
        bounds: { min: [16, 16, 16], max: [16, 16, 16] },
      };
    h.commitPatch("shape-stamp", patch);
    f.volume.writeVoxel(i, patch.after[0]);
    patch.indices[0] = 0;
    patch.before[0] = 2;
    patch.after[0] = 3;
    patch.bounds.min[0] = 0;
    h.undo();
    assert.equal(f.volume.values[i], before);
    h.redo();
    near(f.volume.values[i], -0.1);
    assert.equal(h.memoryBytes, 12);
  } finally {
    f.dispose();
  }
});
for (const hand of ["left", "right"])
  test(`real input bridge routes ${hand} Stamp grip pose/size and preserves Support menus, grips and undo/redo`, () => {
    const f = fixture(),
      roles = new XRControllerRoles();
    roles.setDominant(hand);
    const rays = [new Group(), new Group()],
      grips = [new Group(), new Group()],
      workspace = new Group();
    workspace.add(f.layers.group);
    const clay = new XRClayStroke(() => f.layers, f.tools, f.root),
      router = new XRToolInteraction(f.tools, clay, f.stamp),
      sizing = new XRBrushSizing(f.tools),
      menus = {
        active: false,
        update(request) {
          this.active = !!request;
          return null;
        },
        close() {
          this.active = false;
        },
      },
      bridge = new XRControllers(
        { getController: (i) => rays[i], getControllerGrip: (i) => grips[i] },
        f.root,
        roles,
        undefined,
        () => {},
        {
          workspace,
          layers: () => f.layers,
          toolMode: () => f.tools.active,
          stroke: router,
          sizing,
          menus,
          shortcuts: { interactiveMenus: true, commands: projectHistoryShortcuts(() => f.layers) },
        },
      ),
      source = (h) => ({
        handedness: h,
        profiles: ["meta-quest-touch-plus"],
        targetRayMode: "tracked-pointer",
        gripSpace: {},
        gamepad: {
          mapping: "xr-standard",
          axes: [0, 0, 0, 0],
          buttons: Array.from({ length: 6 }, () => ({ value: 0, pressed: false, touched: false })),
        },
      }),
      tool = source(hand),
      support = source(hand === "left" ? "right" : "left"),
      session = new EventTarget();
    session.visibilityState = "visible";
    bridge.start(session);
    rays[0].dispatchEvent({ type: "connected", data: support });
    rays[1].dispatchEvent({ type: "connected", data: tool });
    grips[1].position.z = 0.12;
    grips[0].position.set(-0.4, 0, 0.12);
    rays[1].position.set(0, 0, 8);
    let t = 0;
    const update = () => bridge.update((t += 16)),
      press = (s, index, value) => {
        Object.assign(s.gamepad.buttons[index], { pressed: !!value, value });
        update();
      },
      axis = (s, x, y) => {
        s.gamepad.axes = [0, 0, x, y];
        update();
      };
    try {
      update();
      near(f.shape.definition.transform.position[2], 0);
      press(tool, 1, 1);
      const held = f.shape.definition.transform.position;
      grips[1].position.y = 0.3;
      update();
      held.forEach((v, i) => {
        near(f.shape.definition.transform.position[i], v);
      });
      press(tool, 1, 0);
      near(f.tools.stampAttachment.position[1], -0.3);
      f.tools.resetStampOffset();
      grips[1].position.y = 0;
      update();
      axis(tool, 0, -1);
      assert(f.shape.definition.transform.scale[0] > 1);
      axis(tool, 0, 0);
      press(tool, 0, 1);
      assert.equal(f.layers.undoCount, 1);
      for (let i = 0; i < 5; i++) update();
      assert.equal(f.layers.undoCount, 1);
      press(tool, 0, 0);
      update();
      axis(support, -1, 0);
      assert.equal(f.layers.undoCount, 0);
      axis(support, 0, 0);
      axis(support, 1, 0);
      assert.equal(f.layers.undoCount, 1);
      axis(support, 0, 0);
      axis(support, 0, -1);
      assert(menus.active);
      grips[1].position.x = 0.8;
      press(tool, 0, 1);
      assert.equal(f.layers.undoCount, 1);
      const scale = f.shape.definition.transform.scale[0];
      axis(tool, 0, -1);
      near(f.shape.definition.transform.scale[0], scale);
      axis(support, 0, 0);
      update();
      assert.equal(f.layers.undoCount, 1);
      press(tool, 0, 0);
      axis(tool, 0, 0);
      press(support, 1, 1);
      assert.equal(bridge.grab.state, "workspace-grab");
      press(tool, 1, 1);
      assert.equal(bridge.grab.state, "two-hand-grab");
      press(tool, 0, 1);
      assert.equal(f.layers.undoCount, 1);
      press(support, 1, 0);
      press(tool, 1, 0);
      update();
      assert.equal(f.layers.undoCount, 1);
      press(tool, 0, 0);
      update();
      press(tool, 0, 1);
      assert.equal(f.layers.undoCount, 2);
      session.dispatchEvent(new Event("end"));
      assert(!f.stamp.ghost.group.visible);
      assert.equal(f.layers.undoCount, 2, "completed stamps survive session termination");
    } finally {
      bridge.dispose();
      clay.dispose();
      f.dispose();
    }
  });

test("maximum-scale pyramid at lowest UI resolution warns before trigger without growing or editing", () => {
  const f = fixture(64);
  try {
    f.tools.stampRotation.splice(0, 3, 0.2, 0.35, 0.1);
    const d = f.shape.definition;
    f.shape.set(
      {
        ...d,
        kind: "pyramid",
        dimensions: [0.8, 0.8, 0.8],
        transform: { ...d.transform, scale: [10, 10, 10] },
      },
      f.layers.project.layerStack,
    );
    const v = f.layers.active.volume,
      before = v.values.slice();
    f.release(poseAt(0, 0, 0.8));
    assert.match(f.stamp.feedback, /growth.*limit/i);
    f.press(poseAt(0, 0, 0.8));
    for (let i = 0; i < 5; i++) f.update(poseAt(0, 0, 0.8));
    assert.match(f.stamp.feedback, /growth.*limit/i);
    assert.equal(f.layers.active.volume, v);
    assert.deepEqual(v.values, before);
    assert.equal(f.layers.undoCount, 0);
    assert.equal(f.changes, 0);
    // Shrink and release to retry through the normal discrete input path.
    f.tools.setStampScale(1);
    f.release();
    f.press();
    assert.equal(f.layers.undoCount, 1);
    assert.equal(f.changes, 1);
  } finally {
    f.dispose();
  }
});
test("commit rejection survives outside-growth hint, held trigger and release until retry", () => {
  const f = fixture();
  try {
    const original = f.layers.stampShape.bind(f.layers);
    let calls = 0;
    f.layers.stampShape = () => {
      calls++;
      throw Error("Stamp staging/history memory limit: shrink and retry");
    };
    f.release(poseAt(1.4));
    f.press(poseAt(1.4));
    for (let i = 0; i < 10; i++) f.update(poseAt(1.4));
    assert.equal(calls, 1);
    assert.match(f.stamp.feedback, /staging\/history/);
    f.release(poseAt(1.4));
    assert.match(f.stamp.feedback, /staging\/history/);
    assert.equal(f.layers.undoCount, 0);
    f.layers.stampShape = original;
    f.press(poseAt(1.4));
    assert.equal(f.layers.undoCount, 1);
    assert.match(f.stamp.feedback, /Stamp applied/);
  } finally {
    f.dispose();
  }
});

test("grip captures stable attachment translation and quaternion without geometry/history changes", () => {
  const f = fixture();
  try {
    f.release();
    const start = f.shape.definition.transform;
    f.tool.buttons.grip.pressed = true;
    f.update();
    assert.deepEqual(f.shape.definition.transform, start);
    const moved = poseAt(0.4, 0.2);
    moved.multiply(new Matrix4().makeRotationY(0.7));
    f.update(moved);
    const held = f.shape.definition.transform;
    held.position.forEach((v, i) => {
      near(v, start.position[i]);
    });
    held.rotation.forEach((v, i) => {
      near(v, start.rotation[i]);
    });
    assert(Math.hypot(...f.tools.stampAttachment.position) > 0.2);
    assert(Math.abs(f.tools.stampAttachment.rotation[1]) > 0.1);
    f.tool.buttons.grip.pressed = false;
    f.update(moved);
    f.shape.definition.transform.position.forEach((v, i) => {
      near(v, held.position[i]);
    });
    f.shape.definition.transform.rotation.forEach((v, i) => {
      near(v, held.rotation[i]);
    });
    assert.equal(f.layers.undoCount, 0);
    f.update(poseAt(0.8));
    assert.notDeepEqual(f.shape.definition.transform.position, start.position);
    f.tools.resetStampOffset();
    f.release();
    f.shape.definition.transform.position.forEach((v) => {
      near(v, 0);
    });
    assert.deepEqual(f.tools.stampAttachment.rotation, [0, 0, 0, 1]);
  } finally {
    f.dispose();
  }
});
for (const contact of ["tip", "base"])
  test(`pyramid ${contact} can be aligned to working point by grip`, () => {
    const f = fixture();
    try {
      const d = f.shape.definition;
      f.shape.set(
        { ...d, kind: "pyramid", dimensions: [0.6, 0.8, 0.6] },
        f.layers.project.layerStack,
      );
      f.release();
      f.tool.buttons.grip.pressed = true;
      f.update();
      const contactY = contact === "tip" ? 0.4 : -0.4;
      f.update(poseAt(0, contactY));
      f.tool.buttons.grip.pressed = false;
      f.update(poseAt(0, contactY));
      near(f.tools.stampAttachment.position[1], -contactY);
      near(f.shape.definition.transform.position[1] + contactY, contactY);
      f.press(poseAt(0, contactY));
      assert.equal(f.layers.undoCount, 1);
    } finally {
      f.dispose();
    }
  });
test("attachment, mode and spacing survive native preferences and reset restores defaults", () => {
  const f = fixture();
  try {
    Object.assign(f.tools.stampAttachment, {
      position: [0.2, -0.4, 0.1],
      rotation: [0, Math.sin(0.3), 0, Math.cos(0.3)],
      mode: "continuous",
      spacing: 0.7,
    });
    const preferences = f.tools.snapshotPreferences();
    f.layers.project.toolPreferences = preferences;
    const restored = openSculptProject(saveSculptProject(f.layers.project));
    f.tools.restorePreferences(restored.toolPreferences);
    assert.deepEqual(f.tools.snapshotPreferences(), preferences);
    f.tools.restorePreferences();
    assert.deepEqual(f.tools.stampAttachment, {
      position: [0, 0, 0],
      rotation: [0, 0, 0, 1],
      mode: "single",
      spacing: 0.35,
    });
  } finally {
    f.dispose();
  }
});
function drain(f, pose = poseAt()) {
  f.release(pose);
  for (let i = 0; i < 500 && f.stamp.active; i++) f.update(pose);
  assert(!f.stamp.active, "bounded queue eventually drains");
}
for (const kind of SHAPE_KINDS)
  for (const operation of ["add", "subtract"])
    test(`continuous ${kind} ${operation} samples fast path, stays layer bound, one exact undo/redo`, () => {
      const f = fixture();
      try {
        if (operation === "subtract") {
          f.volume.reset();
          f.layers.active.mesher.invalidate();
          f.layers.active.rebuild();
        }
        const d = f.shape.definition;
        f.shape.set(
          { ...d, kind, operation, dimensions: shapeDimensionsForKind(kind, [0.3, 0.4, 0.3]) },
          f.layers.project.layerStack,
        );
        f.tools.stampAttachment.mode = "continuous";
        const before = f.volume.values.slice();
        f.release(poseAt(-0.5));
        f.press(poseAt(-0.5));
        f.tool.buttons.trigger.justPressed = false;
        f.update(poseAt(0.5));
        assert.equal(f.layers.undoCount, 0);
        drain(f, poseAt(0.5));
        assert.equal(f.layers.undoCount, 1);
        const after = f.layers.active.volume.values.slice();
        assert.notDeepEqual(after, before);
        f.layers.undo();
        assert.deepEqual(f.layers.active.volume.values, before);
        f.layers.undo(true);
        assert.deepEqual(f.layers.active.volume.values, after);
        if (operation === "add")
          for (let x = -0.45; x < 0.5; x += 0.1)
            assert(f.layers.active.volume.sampleLocal({ x, y: 0, z: 0 }) < 0, "no path holes");
      } finally {
        f.dispose();
      }
    });
test("stationary continuous pose emits once; spacing and orientation interpolation are deterministic", () => {
  const run = (spacing, steps, rotate = false) => {
    const f = fixture(),
      samples = [];
    try {
      f.tools.stampAttachment.mode = "continuous";
      f.tools.stampAttachment.spacing = spacing;
      const original = f.layers.stampShapeSteps.bind(f.layers);
      f.layers.stampShapeSteps = function* (d, stroke) {
        samples.push(d);
        return yield* original(d, stroke);
      };
      f.release();
      f.press();
      f.tool.buttons.trigger.justPressed = false;
      for (let i = 0; i < 8; i++) f.update();
      assert.equal(samples.length, 1);
      for (let i = 1; i <= steps; i++) {
        const p = poseAt((i / steps) * 0.6);
        if (rotate) p.multiply(new Matrix4().makeRotationY(i / steps));
        f.update(p);
      }
      drain(f, poseAt(0.6));
      return samples;
    } finally {
      f.dispose();
    }
  };
  const fast = run(0.2, 1),
    slow = run(0.2, 20);
  assert.equal(fast.length, slow.length);
  fast.forEach((v, i) => {
    v.transform.position.forEach((n, a) => {
      near(n, slow[i].transform.position[a]);
    });
  });
  assert(run(0.1, 1).length > run(0.5, 1).length);
  const turned = run(0.2, 1, true);
  assert(turned.some((d) => d.transform.rotation[1] > 0.05 && d.transform.rotation[1] < 0.95));
});
for (const reason of ["tracking", "menu", "grip", "cancel", "busy"])
  test(`continuous ${reason} interruption cancels pending action and requires trigger release`, () => {
    const f = fixture();
    try {
      f.tools.stampAttachment.mode = "continuous";
      const before = f.volume.values.slice();
      f.release();
      f.press();
      f.update(poseAt(0.4));
      if (reason === "busy") f.busy = true;
      if (reason === "tracking") f.tool.tracked = false;
      if (reason === "grip") f.tool.buttons.grip.pressed = true;
      if (reason === "cancel") f.stamp.cancel();
      else f.update(poseAt(0.4), reason !== "menu");
      assert.equal(f.layers.undoCount, 0);
      assert.deepEqual(f.layers.active.volume.values, before);
      f.busy = false;
      f.tool.tracked = true;
      f.tool.buttons.grip.pressed = false;
      f.update();
      assert.equal(f.layers.undoCount, 0);
      drain(f);
      f.press();
      drain(f);
      assert.equal(f.layers.undoCount, 1);
    } finally {
      f.dispose();
    }
  });
test("continuous adjusted attachment follows workspace and rotated layer transforms through expanded negative volume and native load", () => {
  const f = fixture(),
    workspace = new Group();
  try {
    workspace.add(f.layers.group);
    workspace.scale.setScalar(0.5);
    workspace.rotation.y = 0.4;
    f.layers.setActiveTransform({
      position: [0.1, 0.2, 0.3],
      rotation: [0.2, 0.3, 0.4],
      scale: [1.2, 1.2, 1.2],
    });
    f.tools.stampAttachment.position[0] = 0.05;
    f.tools.stampAttachment.mode = "continuous";
    const surface = f.layers.active.surface.group;
    surface.updateWorldMatrix(true, false);
    const poses = [-1.8, -1.5, -1.2].map((x) => {
      const p = new Vector3(x, 0, 0).applyMatrix4(surface.matrixWorld);
      return poseAt(p.x - 0.05, p.y, p.z);
    });
    const other = f.layers.create(64, true, "dense"),
      otherBefore = other.volume.values.slice();
    f.layers.select(f.layers.project.layerStack.layers[0].id);
    f.release(poses[0]);
    f.press(poses[0]);
    for (const p of poses.slice(1)) f.update(p);
    drain(f, poses.at(-1));
    assert.equal(f.layers.undoCount, 2, "layer transform plus one continuous stroke");
    assert(f.layers.active.volume.latticeMin[0] < 0);
    assert.deepEqual(other.volume.values, otherBefore);
    const after = f.layers.active.volume.values.slice();
    f.layers.undo();
    assert(f.layers.active.volume.values.every((v) => v === Math.fround(6.4)));
    f.layers.undo(true);
    assert.deepEqual(f.layers.active.volume.values, after);
    f.layers.project.toolPreferences = f.tools.snapshotPreferences();
    const loaded = openSculptProject(saveSculptProject(f.layers.project));
    assert.deepEqual(loaded.activeLayer.volume.values, after);
    assert.deepEqual(loaded.toolPreferences.stampAttachment, f.tools.stampAttachment);
  } finally {
    f.dispose();
  }
});
test("continuous sample overflow cancels safely without allocating an unbounded path", () => {
  const f = fixture();
  try {
    f.tools.stampAttachment.mode = "continuous";
    f.tools.stampAttachment.spacing = 0.05;
    const before = f.volume.values.slice();
    f.release();
    f.press();
    f.update(poseAt(1000));
    assert.match(f.stamp.feedback, /stroke limit/);
    assert.equal(f.layers.undoCount, 0);
    assert.deepEqual(f.volume.values, before);
  } finally {
    f.dispose();
  }
});
test("128³ continuous Add uses packed history, preserving exact redo under the existing memory budget", (t) => {
  // Advance the clock on each read so the 4 ms stamp loop still yields
  // without making the number of updates depend on runner speed.
  let now = 0;
  t.mock.method(performance, "now", () => (now += 0.125));
  const f = fixture(128);
  try {
    f.tools.stampAttachment.mode = "continuous";
    const d = f.shape.definition;
    f.shape.set({ ...d, dimensions: [0.2, 0.2, 0.2] }, f.layers.project.layerStack);
    const before = f.volume.values.slice();
    f.release();
    f.press();
    f.update(poseAt(0.1));
    drain(f, poseAt(0.1));
    assert.equal(f.layers.undoCount, 1, f.stamp.feedback);
    const after = f.volume.values.slice();
    f.layers.undo();
    assert.deepEqual(f.volume.values, before);
    f.layers.undo(true);
    assert.deepEqual(f.volume.values, after);
  } finally {
    f.dispose();
  }
});
test("packed history budget rejection rolls back an entire continuous stroke", () => {
  const f = fixture();
  try {
    f.tools.stampAttachment.mode = "continuous";
    const before = f.volume.values.slice();
    f.release();
    f.press();
    assert(f.layers.active.history.active);
    f.layers.active.history.pendingBudgetBytes = 1;
    f.update(poseAt(0.5));
    for (let i = 0; i < 100 && f.stamp.active; i++) f.update(poseAt(0.5));
    assert.match(f.stamp.feedback, /memory safety/);
    assert.deepEqual(f.volume.values, before);
    assert.equal(f.layers.undoCount, 0);
    assert(!f.layers.active.history.active);
  } finally {
    f.dispose();
  }
});

test("released continuous queue finishes with no controller pose and frozen settings, then requires fresh neutral input", () => {
  const f = fixture(64),
    reference = fixture(64);
  try {
    for (const h of [f, reference]) {
      h.tools.stampAttachment.mode = "continuous";
      const d = h.shape.definition;
      h.shape.set({ ...d, dimensions: [0.25, 0.25, 0.25] }, h.layers.project.layerStack);
      h.release(poseAt(-0.4));
      h.press(poseAt(-0.4));
      h.tool.buttons.trigger.justPressed = false;
      h.update(poseAt(0.4));
      h.release(poseAt(0.4));
      assert(h.stamp.draining);
    }
    // Deliberate direct mutation proves queued geometry no longer reads live UI state.
    f.tools.stampAttachment.position[0] = 2;
    f.tools.stampRotation[1] = 1.4;
    f.shape.set(
      { ...f.shape.definition, kind: "box", operation: "subtract", dimensions: [1, 1, 1] },
      f.layers.project.layerStack,
    );
    f.tool.tracked = f.tool.gripTracked = false;
    let frames = 0;
    while (f.stamp.active && frames++ < 5000)
      f.stamp.update(undefined, undefined, 100 + frames * 12, true);
    assert(!f.stamp.active);
    while (reference.stamp.active) reference.update(poseAt(0.4));
    assert.equal(f.layers.undoCount, 1);
    assert.deepEqual(f.layers.active.volume.values, reference.layers.active.volume.values);
    const after = f.layers.active.volume.values.slice();
    f.layers.undo();
    assert(f.layers.active.volume.values.every((v) => v === Math.fround(6.4)));
    f.layers.undo(true);
    assert.deepEqual(f.layers.active.volume.values, after);
    f.tool.tracked = f.tool.gripTracked = true;
    f.press();
    assert.equal(f.layers.undoCount, 1);
    assert(!f.stamp.draining);
    f.release();
    f.tools.stampAttachment.position[0] = 0;
    f.tools.stampRotation[1] = 0;
    f.shape.set(
      { ...f.shape.definition, kind: "sphere", operation: "add", dimensions: [0.25, 0.25, 0.25] },
      f.layers.project.layerStack,
    );
    f.press(poseAt(0.9));
    drain(f, poseAt(0.9));
    assert.equal(f.layers.undoCount, 2);
  } finally {
    f.dispose();
    reference.dispose();
  }
});
for (const reason of ["locked", "selection", "workspace", "session", "cancel"])
  test(`released queue still rolls back invalid ${reason} state while untracked, preserving redo`, () => {
    const f = fixture(64);
    try {
      const target = f.layers.active.layer.id;
      const other = f.layers.create(64, true);
      f.layers.select(target);
      f.layers.setActiveTransform({ position: [0.1, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] });
      f.layers.undo();
      const redo = f.layers.redoCount,
        before = f.volume.values.slice();
      f.tools.stampAttachment.mode = "continuous";
      f.release(poseAt(-0.4));
      f.press(poseAt(-0.4));
      f.tool.buttons.trigger.justPressed = false;
      f.update(poseAt(0.4));
      f.release(poseAt(0.4));
      assert(f.stamp.draining);
      f.tool.tracked = f.tool.gripTracked = false;
      if (reason === "locked") f.layers.active.layer.locked = true;
      if (reason === "selection") f.layers.project.layerStack.select(other.id);
      if (reason === "workspace") f.layers.group.position.x = 0.1;
      if (reason === "cancel") f.stamp.cancel();
      else f.stamp.update(undefined, undefined, 100, true && reason !== "session");
      assert(!f.stamp.active);
      assert.deepEqual(f.volume.values, before);
      assert.equal(f.layers.undoCount, 0);
      assert.equal(f.layers.redoCount, redo);
    } finally {
      f.dispose();
    }
  });
for (const hand of ["left", "right"])
  test(`controller tracking loss after release drains through the real controller/router path (${hand})`, () => {
    const f = fixture(64),
      rays = [new Group(), new Group()],
      grips = [new Group(), new Group()],
      roles = new XRControllerRoles();
    roles.setDominant(hand);
    const clay = new XRClayStroke(() => f.layers, f.tools, f.root),
      router = new XRToolInteraction(f.tools, clay, f.stamp),
      bridge = new XRControllers(
        { getController: (i) => rays[i], getControllerGrip: (i) => grips[i] },
        f.root,
        roles,
        undefined,
        () => {},
        { layers: () => f.layers, toolMode: () => f.tools.active, stroke: router },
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
      tool = source(hand),
      support = source(hand === "left" ? "right" : "left"),
      session = new EventTarget();
    session.visibilityState = "visible";
    let time = 0;
    const update = () => bridge.update((time += 12));
    try {
      f.tools.stampAttachment.mode = "continuous";
      f.shape.set(
        { ...f.shape.definition, dimensions: [0.25, 0.25, 0.25] },
        f.layers.project.layerStack,
      );
      const before = f.volume.values.slice();
      bridge.start(session);
      rays[0].dispatchEvent({ type: "connected", data: tool });
      rays[1].dispatchEvent({ type: "connected", data: support });
      rays[0].position.copy(grips[0].position.set(-0.4, 0, 0.12));
      update();
      Object.assign(tool.gamepad.buttons[0], { pressed: true, value: 1 });
      update();
      rays[0].position.copy(grips[0].position.set(0.4, 0, 0.12));
      update();
      Object.assign(tool.gamepad.buttons[0], { pressed: false, value: 0 });
      update();
      assert(f.stamp.draining);
      rays[0].visible = grips[0].visible = false;
      let count = 0;
      do {
        update();
      } while (router.active && ++count < 5000);
      assert(!router.active);
      assert(!bridge.input.states[0].tracked);
      assert.equal(f.layers.undoCount, 1);
      const after = f.volume.values.slice();
      assert.notDeepEqual(after, before);
      f.layers.undo();
      assert.deepEqual(f.volume.values, before);
      f.layers.undo(true);
      assert.deepEqual(f.volume.values, after);
    } finally {
      bridge.dispose();
      clay.dispose();
      f.dispose();
    }
  });

test("personal master uses XR single/continuous pose, preview, symmetry and packed Undo without editing source", async () => {
  const { createPersonalStamp, personalStampSource } = await import(
    "../work/test-build/personal-stamp.mjs"
  );
  const f = fixture(),
    p = createBaseProject(new SDFVolume(25), settings),
    saved = p.activeLayer.volume.values.slice(),
    personal = createPersonalStamp(p.activeLayer, 0.35),
    size = personalStampSource(personal).size;
  try {
    f.shape.set(
      { ...f.shape.definition, kind: "box", personal, dimensions: [size, size, size] },
      f.layers.project.layerStack,
    );
    f.layers.symmetry = { enabled: true, axis: "x", offset: 0 };
    const before = f.volume.values.slice();
    f.release(poseAt(0.4));
    f.press(poseAt(0.4));
    assert.equal(f.layers.undoCount, 1);
    assert.equal(f.shape.definition.personal, personal);
    const after = f.volume.values.slice();
    assert(after.some((v, i) => v !== before[i]));
    f.layers.undo();
    assert.deepEqual(f.volume.values, before);
    f.layers.undo(true);
    assert.deepEqual(f.volume.values, after);
    f.tools.stampAttachment.mode = "continuous";
    f.tools.stampAttachment.spacing = 0.5;
    f.release(poseAt(-0.6));
    f.press(poseAt(-0.6));
    f.update(poseAt(0.6));
    f.release(poseAt(0.6));
    for (let i = 0; i < 10000 && f.stamp.active; i++) f.update(poseAt(0.6));
    assert(!f.stamp.active, f.stamp.feedback);
    assert.equal(f.layers.undoCount, 2);
    const continuous = f.volume.values.slice();
    f.layers.undo();
    assert.deepEqual(f.volume.values, after);
    f.layers.undo(true);
    assert.deepEqual(f.volume.values, continuous);
    assert.deepEqual(p.activeLayer.volume.values, saved);
    // Switching the source replaces pending-trail geometry instead of reusing disposed buffers.
    const replacement = createPersonalStamp(p.activeLayer, 0.2);
    f.shape.set({ ...f.shape.definition, personal: replacement }, f.layers.project.layerStack);
    f.release(poseAt());
    f.press(poseAt());
    f.update(poseAt(0.3));
    f.stamp.cancel();
    assert.deepEqual(f.volume.values, continuous);
  } finally {
    f.dispose();
  }
});

for (const mode of ["single", "continuous"])
  test(`sparse XR ${mode} stamp stages and restores one exact history action`, () => {
    const dense = fixture(64),
      sparse = fixture(64, true);
    try {
      const field = (f) => f.volume.readRegion({ min: [0, 0, 0], max: [63, 63, 63] }).values;
      const before = field(sparse);
      for (const f of [dense, sparse]) {
        f.tools.stampAttachment.mode = mode;
        f.release();
        f.press();
        if (f === sparse) {
          assert.equal(f.layers.undoCount, 0);
          assert.equal(f.volume.allocatedPages, 0);
        }
        f.release();
        for (let i = 0; f.stamp.draining && i < 100; i++) f.release();
        assert.equal(f.stamp.draining, false);
        assert.equal(f.layers.undoCount, 1);
      }
      const after = field(dense);
      assert.deepEqual(field(sparse), after);
      sparse.layers.undo();
      assert.deepEqual(field(sparse), before);
      sparse.layers.undo(true);
      assert.deepEqual(field(sparse), after);
    } finally {
      dense.dispose();
      sparse.dispose();
    }
  });
