import assert from "node:assert/strict";
import test from "node:test";
import { Group, Matrix4, Vector3 } from "three";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { ClayPathControls } from "../work/test-build/clay-path.mjs";
import { ClayStrokeSession } from "../work/test-build/clay-stroke-session.mjs";
import { assertExactDenseGrowth } from "../work/test-build/dense-growth.mjs";
import { EditorToolState } from "../work/test-build/editor-tool-state.mjs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { openSculptProject, saveSculptProject } from "../work/test-build/project.mjs";
import { SDFVolume } from "../work/test-build/sdf.mjs";
import { ShapePreviewModel } from "../work/test-build/shape-preview.mjs";
import { defineShape, SHAPE_KINDS } from "../work/test-build/shapes.mjs";
import { XRClayStroke } from "../work/test-build/xr-clay-stroke.mjs";
import { XRControllerRoles } from "../work/test-build/xr-controller-roles.mjs";
import { XRControllers } from "../work/test-build/xr-controllers.mjs";

const settings = {
  mode: "add",
  radius: 0.22,
  strength: 0.4,
  hardness: 0.5,
  camera: { position: [2, 2, 3], target: [0, 0, 0] },
};
function blank(n = 33) {
  const v = new SDFVolume(n, 1.6, false);
  v.values.fill(6.4);
  return v;
}
const create = (n = 33) => new IndependentLayers(createBaseProject(blank(n), settings));
const draw = (l, points, mode = "add", radius = 0.22) => {
  l.beginStroke();
  try {
    for (const p of points) l.applyStrokeLocal(p, radius, mode, 0.4, 1 / 90, 0.5, true);
    l.finishStroke();
  } catch (e) {
    l.cancelStroke();
    throw e;
  }
};
for (let axis = 0; axis < 3; axis++)
  for (const sign of [-1, 1])
    test(`automatic Clay ${sign < 0 ? "-" : "+"}${"XYZ"[axis]}: continuous stroke, one history action, retained capacity and exact redo`, () => {
      const l = create(),
        baseline = blank();
      try {
        const points = Array.from({ length: 81 }, (_, i) => {
          const p = [0, 0, 0];
          p[axis] = (sign * i * 3) / 80;
          return { x: p[0], y: p[1], z: p[2] };
        });
        draw(l, points);
        const v = l.active.volume,
          after = v.values.slice(),
          dimensions = v.dimensions;
        assert(l.active.expansions > 0);
        assert.equal(v.step, baseline.step);
        for (const p of points) assert(v.sampleLocal(p) < 0);
        assert.equal(l.undoCount, 1);
        l.undo();
        assertExactDenseGrowth(baseline, l.active.volume);
        assert.deepEqual(l.active.volume.dimensions, dimensions);
        assert(l.active.volume.sampleLocal(points.at(-1)) > 0);
        l.undo(true);
        assert.deepEqual(l.active.volume.values, after);
      } finally {
        l.dispose();
      }
    });
test("past, redo and an active stroke remap correctly over successive negative/positive expansions", () => {
  const l = create();
  try {
    draw(l, [{ x: 0, y: 0, z: 0 }]);
    const first = l.active.volume.values.slice();
    draw(l, [{ x: -3, y: 0, z: 0 }]);
    const second = l.active.volume.values.slice();
    l.undo();
    assert.equal(l.redoCount, 1);
    const kept = l.active.volume;
    l.beginStroke();
    l.applyStrokeLocal({ x: 3, y: 0, z: 0 }, 0.22, "add", 0.4, 1 / 90, 0.5, true);
    assert(l.active.volume !== kept);
    l.cancelStroke();
    assert.equal(l.redoCount, 1);
    assert.equal(l.undoCount, 1);
    l.undo(true);
    const point = { x: -3, y: 0, z: 0 };
    assert(l.active.volume.sampleLocal(point) < 0);
    l.undo();
    l.undo();
    assertExactDenseGrowth(blank(), l.active.volume);
    l.undo(true);
    assert(l.active.volume.sampleLocal({ x: 0, y: 0, z: 0 }) < 0);
    l.undo(true);
    assert(l.active.volume.sampleLocal(point) < 0);
  } finally {
    l.dispose();
  }
});
for (const steady of [0, 50, 100])
  test(`buffered ${steady === 0 ? "Straight Line" : `Steady ${steady}`} crosses old bounds and saves/reloads without changing spacing`, () => {
    const l = create(),
      controls = new ClayPathControls(),
      s = new ClayStrokeSession(() => l);
    try {
      controls.steady = steady;
      controls.straightLine = steady === 0;
      s.begin(settings, controls, 0, true);
      for (let i = 1; i <= 80; i++)
        s.sample({ x: -2.5 + i / 16, y: steady ? 0.3 * Math.sin(i / 12) : 0.1, z: 0 }, i * 11);
      s.end();
      let guard = 0;
      while (s.active) {
        s.pump(4);
        assert(++guard < 10000);
      }
      assert.equal(l.undoCount, 1);
      const v = l.active.volume,
        bytes = saveSculptProject(l.project);
      assert.equal(new DataView(bytes).getUint32(8, true), 24);
      const loaded = new IndependentLayers(openSculptProject(bytes));
      try {
        assert.deepEqual(loaded.active.volume.values, v.values);
        assert.deepEqual(loaded.active.volume.bounds, v.bounds);
        draw(loaded, [{ x: 4, y: 0, z: 0 }]);
        assert(loaded.active.volume.sampleLocal({ x: 4, y: 0, z: 0 }) < 0);
      } finally {
        loaded.dispose();
      }
    } finally {
      l.dispose();
    }
  });
for (const kind of SHAPE_KINDS)
  test(`additive rotated/scaled ${kind} outside bounds grows independently and stays one exact undo`, () => {
    const l = create(),
      baseline = blank();
    try {
      const d = defineShape({
        kind,
        targetLayerId: l.project.activeLayerId,
        operation: "add",
        dimensions: [0.7, 0.7, 0.7],
        transform: { position: [2.5, -2, 0.1], rotation: [0.3, 0.6, 0.1], scale: [1.5, 1.5, 1.5] },
      });
      assert(l.stampShape(d));
      assert.equal(l.undoCount, 1);
      assert(l.active.volume.sampleLocal({ x: 2.5, y: -2, z: 0.1 }) < 0);
      const after = l.active.volume.values.slice(),
        dimensions = l.active.volume.dimensions;
      l.undo();
      assertExactDenseGrowth(baseline, l.active.volume);
      assert.deepEqual(l.active.volume.dimensions, dimensions);
      l.undo(true);
      assert.deepEqual(l.active.volume.values, after);
    } finally {
      l.dispose();
    }
  });
test("Subtract/Smooth and far subtract stamps never grow; failed growth keeps redo and source allocation", () => {
  const l = create();
  try {
    draw(l, [{ x: 0, y: 0, z: 0 }]);
    l.undo();
    const v = l.active.volume,
      before = saveSculptProject(l.project);
    for (const mode of ["subtract", "smooth"]) draw(l, [{ x: 10, y: 0, z: 0 }], mode);
    assert.equal(l.active.volume, v);
    assert.equal(l.redoCount, 1);
    l.growthLimits = { maxSamples: v.values.length };
    assert.throws(() => draw(l, [{ x: 3, y: 0, z: 0 }]), /limit/);
    assert.equal(l.active.volume, v);
    assert.deepEqual(saveSculptProject(l.project), before);
    assert.equal(l.redoCount, 1);
    assert(!l.drawing);
  } finally {
    l.dispose();
  }
});
test("expanded independent layer metadata stays fixed through workspace navigation, duplication, native reload and GLB export", async () => {
  const l = create(),
    workspace = new Group(),
    tracking = new Group();
  tracking.add(workspace);
  workspace.add(l.group);
  workspace.position.set(0.3, 0.7, -0.1);
  workspace.rotation.set(0.2, 0.3, 0.1);
  workspace.scale.setScalar(0.4);
  tracking.position.set(0.2, 1.6, 0);
  try {
    l.setActiveTransform({
      position: [0.2, -0.3, 0.1],
      rotation: [0.3, 0.5, 0.1],
      scale: [1.7, 1.7, 1.7],
    });
    const transform = structuredClone(l.active.layer.transform);
    draw(l, [
      { x: -3, y: 0, z: 0 },
      { x: -2, y: 0, z: 0 },
    ]);
    assert.deepEqual(l.active.layer.transform, transform);
    const source = l.active.volume,
      dupe = l.duplicate(l.project.activeLayerId);
    assert.notEqual(dupe.volume.values.buffer, source.values.buffer);
    assert.deepEqual(dupe.volume.values, source.values);
    assert.deepEqual(dupe.volume.latticeMin, source.latticeMin);
    const loaded = openSculptProject(saveSculptProject(l.project));
    assert.deepEqual(loaded.activeLayer.volume.values, dupe.volume.values);
    const exported = l.exportGroup(),
      old = globalThis.FileReader;
    globalThis.FileReader = class {
      readAsArrayBuffer(blob) {
        blob.arrayBuffer().then((b) => {
          this.result = b;
          this.onloadend?.();
        });
      }
    };
    try {
      const glb = await new GLTFExporter().parseAsync(exported, { binary: true });
      assert.equal(new DataView(glb).getUint32(0, true), 0x46546c67);
      assert(exported.children[0].geometry.attributes.position.array.some((v) => v < -1.6));
    } finally {
      globalThis.FileReader = old;
      exported.traverse((o) => o.geometry?.dispose());
    }
  } finally {
    l.dispose();
  }
});
test("expanded Union/Difference/Intersect preview and explicit Bake sample true extents without source edits", async () => {
  const l = create();
  try {
    draw(l, [{ x: 2.5, y: 0, z: 0 }], "add", 0.4);
    const id = l.project.activeLayerId,
      source = l.active.volume,
      snapshot = source.values.slice(),
      other = l.duplicate(id);
    l.setActiveTransform({ position: [0.2, 0, 0], rotation: [0, 0.1, 0], scale: [1, 1, 1] });
    l.composite.setQuality(64);
    for (const operation of ["union", "difference", "intersect"]) {
      l.setOperation(other.id, operation);
      await l.composite.flush();
      assert(l.composite.stats.triangles > 0);
      assert.deepEqual(source.values, snapshot);
    }
    l.setOperation(other.id, "union");
    const baked = await l.bake({ name: "Expanded bake", resolution: 64, hideSources: true });
    assert.equal(baked.name, "Expanded bake");
    assert(baked.volume.worldBounds(baked.transform).max[0] > 2.5);
    assert.deepEqual(source.values, snapshot);
    const file = saveSculptProject(l.project);
    assert(openSculptProject(file).layerStack.layers.length === 3);
    l.undo();
    assert.equal(l.project.layerStack.layers.length, 2);
    l.undo(true);
    assert.equal(l.project.layerStack.layers.length, 3);
  } finally {
    l.dispose();
  }
});
test("v4 rejects invalid origins, spacing, oversized grids and payload before publication", () => {
  const l = create();
  try {
    draw(l, [{ x: 3, y: 0, z: 0 }]);
    const file = saveSculptProject(l.project),
      dv = new DataView(file),
      length = dv.getUint32(12, true),
      meta = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 16, length)));
    const mutate = (fn) => {
      const m = structuredClone(meta);
      fn(m.layers[0].grid);
      const json = new TextEncoder().encode(JSON.stringify(m)),
        out = new ArrayBuffer(16 + json.length + file.byteLength - 16 - length),
        bytes = new Uint8Array(out);
      bytes.set(new Uint8Array(file, 0, 16));
      new DataView(out).setUint32(12, json.length, true);
      bytes.set(json, 16);
      bytes.set(new Uint8Array(file, 16 + length), 16 + json.length);
      return out;
    };
    for (const f of [
      (g) => (g.latticeMin = [1, 0, 0]),
      (g) => (g.voxelSize = [1, 1, 1]),
      (g) => (g.dimensions = [512, 512, 512]),
      (g) => (g.initialResolution = 0),
    ])
      assert.throws(() => openSculptProject(mutate(f)));
    const v = l.active.volume,
      original = file.slice(0);
    assert.deepEqual(saveSculptProject(l.project), original);
  } finally {
    l.dispose();
  }
});

for (const dominant of ["left", "right"])
  test(`XR ${dominant}-hand bridge grows under tracking/workspace/layer transforms and disconnect rolls back`, () => {
    const l = create(),
      tracking = new Group(),
      workspace = new Group();
    tracking.position.set(0.2, 1.3, -0.4);
    tracking.rotation.set(0.1, 0.2, -0.1);
    tracking.add(workspace);
    workspace.add(l.group);
    workspace.position.set(0.3, 0.1, -0.2);
    workspace.rotation.set(0.2, 0.3, 0.1);
    workspace.scale.setScalar(0.4);
    l.setActiveTransform({
      position: [0.2, 0, 0.1],
      rotation: [0.3, 0.4, 0.1],
      scale: [1.7, 1.7, 1.7],
    });
    const metadata = structuredClone(l.active.layer.transform),
      roles = new XRControllerRoles();
    roles.setDominant(dominant);
    let settingsNow = { ...settings };
    const shape = new ShapePreviewModel(l.project.activeLayerId),
      tools = new EditorToolState({
        layers: () => l,
        shape,
        settings: () => settingsNow,
        setSettings: (v) => (settingsNow = v),
        mode: () => "sculpt",
        selectTool: (t) =>
          (settingsNow = { ...settingsNow, mode: t === "smooth" ? "smooth" : "add" }),
        selectTransform() {},
        busy: () => false,
        changed() {},
      }),
      stroke = new XRClayStroke(() => l, tools, tracking),
      rays = [new Group(), new Group()],
      grips = [new Group(), new Group()],
      bridge = new XRControllers(
        { getController: (i) => rays[i], getControllerGrip: (i) => grips[i] },
        tracking,
        roles,
        undefined,
        () => {},
        { stroke, workspace, layers: () => l, toolMode: () => tools.active },
      ),
      source = (hand) => ({
        handedness: hand,
        profiles: ["meta-quest-touch-plus"],
        targetRayMode: "tracked-pointer",
        gripSpace: {},
        gamepad: {
          mapping: "xr-standard",
          axes: [0, 0, 0, 0],
          buttons: Array.from({ length: 6 }, () => ({ value: 0, pressed: false })),
        },
      }),
      tool = source(dominant),
      support = source(roles.support),
      session = new EventTarget();
    session.visibilityState = "visible";
    let time = 0;
    const update = () => bridge.update((time += 16)),
      pose = (x) => {
        tracking.updateWorldMatrix(true, true);
        l.active.surface.group.updateWorldMatrix(true, false);
        const world = new Vector3(x, 0, 0).applyMatrix4(l.active.surface.group.matrixWorld),
          desired = new Matrix4().makeTranslation(world.x, world.y, world.z + 0.12);
        grips[1].matrixAutoUpdate = false;
        grips[1].matrix.copy(tracking.matrixWorld.clone().invert().multiply(desired));
        grips[1].matrixWorldNeedsUpdate = true;
      };
    try {
      bridge.start(session);
      rays[0].dispatchEvent({ type: "connected", data: support });
      rays[1].dispatchEvent({ type: "connected", data: tool });
      pose(0.4);
      update();
      Object.assign(tool.gamepad.buttons[0], { pressed: true, value: 1 });
      update();
      assert(stroke.active);
      pose(2.8);
      update();
      assert(stroke.active);
      Object.assign(tool.gamepad.buttons[0], { pressed: false, value: 0 });
      update();
      for (let i = 0; stroke.active && i < 4096; i++) update();
      assert(!stroke.active);
      assert(l.active.volume.sampleLocal({ x: 2.8, y: 0, z: 0 }) < 0);
      assert.deepEqual(l.active.layer.transform, metadata);
      assert.equal(l.undoCount, 2);
      l.undo();
      assert(l.active.volume.sampleLocal({ x: 2.8, y: 0, z: 0 }) > 0);
      l.undo(true);
      const before = l.active.volume;
      pose(-3);
      update();
      Object.assign(tool.gamepad.buttons[0], { pressed: true, value: 1 });
      update();
      assert(stroke.active);
      rays[0].dispatchEvent({ type: "disconnected" });
      assert(!stroke.active);
      assertExactDenseGrowth(before, l.active.volume);
      assert.equal(l.undoCount, 2);
    } finally {
      bridge.dispose();
      stroke.dispose();
      l.dispose();
    }
  });
test("staged stamp budget rejects before source writes, preserving redo and harmless capacity", () => {
  const l = create();
  try {
    draw(l, [{ x: 0, y: 0, z: 0 }]);
    l.undo();
    const before = l.active.volume.values.slice(),
      v = l.active.volume;
    l.growthLimits = { maxTransientBytes: l.trackedBytes + 100 };
    const d = defineShape({
      kind: "sphere",
      operation: "add",
      targetLayerId: l.project.activeLayerId,
      dimensions: [0.5, 0.5, 0.5],
      transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
    });
    assert.throws(() => l.stampShape(d), /memory safety/);
    assert.deepEqual(v.values, before);
    assert.equal(l.redoCount, 1);
  } finally {
    l.dispose();
  }
});
for (const stage of ["history", "mesher"])
  test(`allocation/preparation failure in ${stage} stage never publishes partial growth`, () => {
    const l = create();
    try {
      const before = saveSculptProject(l.project),
        v = l.active.volume,
        method = stage === "history" ? "prepareVolumeRebind" : "prepareRebindVolume",
        target = stage === "history" ? l.active.history : l.active.mesher,
        original = target[method];
      target[method] = () => {
        throw Error("simulated preparation allocation failure");
      };
      try {
        assert.throws(() => draw(l, [{ x: 3, y: 0, z: 0 }]), /simulated/);
        assert.equal(l.active.volume, v);
        assert.deepEqual(saveSculptProject(l.project), before);
        assert.equal(l.undoCount, 0);
        assert(!l.drawing);
      } finally {
        target[method] = original;
      }
    } finally {
      l.dispose();
    }
  });
test("aggregate allocation budget includes hidden expanded-independent sources before copying", () => {
  const l = create(128);
  try {
    draw(l, [{ x: 3, y: 0, z: 0 }]);
    const id = l.project.activeLayerId,
      source = l.active.volume,
      other = l.create(192, true, "dense");
    l.setFlag(other.id, "visible", false);
    l.select(id);
    const before = source.values.slice();
    assert.throws(() => draw(l, [{ x: 9, y: 0, z: 0 }]), /voxel budget/);
    assert.equal(l.active.volume, source);
    assert.deepEqual(source.values, before);
    assert.equal(l.undoCount, 1);
    assert(!l.drawing);
  } finally {
    l.dispose();
  }
});
test("pending history safety rejection rolls back partially written brush/reset data and preserves redo", () => {
  const l = create();
  try {
    draw(l, [{ x: 0, y: 0, z: 0 }]);
    l.undo();
    const before = saveSculptProject(l.project);
    l.beginStroke();
    l.active.history.pendingBudgetBytes = 160;
    assert.throws(
      () => l.applyStrokeLocal({ x: 0, y: 0, z: 0 }, 0.4, "add", 0.4, 1 / 90, 0.5, true),
      /history memory/,
    );
    l.cancelStroke();
    assert.deepEqual(saveSculptProject(l.project), before);
    assert.equal(l.redoCount, 1);
    l.growthLimits = { maxTransientBytes: l.trackedBytes + 160 };
    assert.throws(() => l.resetActive(), /history memory/);
    assert.deepEqual(saveSculptProject(l.project), before);
    assert(!l.active.history.active);
    assert.equal(l.redoCount, 1);
  } finally {
    l.dispose();
  }
});
test("history snapshot allocation failure at release cancels exact source data rather than stranding pending writes", () => {
  const l = create(),
    Original = globalThis.Uint32Array;
  try {
    const before = saveSculptProject(l.project);
    l.beginStroke();
    l.applyStrokeLocal({ x: 0, y: 0, z: 0 }, 0.3, "add", 0.4, 1 / 90, 0.5, true);
    globalThis.Uint32Array = class {
      constructor() {
        throw Error("simulated snapshot allocation failure");
      }
    };
    try {
      assert.throws(() => l.finishStroke(), /snapshot allocation/);
    } finally {
      globalThis.Uint32Array = Original;
    }
    assert(!l.drawing);
    assert(!l.active.history.active);
    assert.equal(l.undoCount, 0);
    assert.deepEqual(saveSculptProject(l.project), before);
  } finally {
    globalThis.Uint32Array = Original;
    l.dispose();
  }
});
