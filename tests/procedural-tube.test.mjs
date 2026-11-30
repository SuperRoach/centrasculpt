import { installFileReader } from "../scripts/fixtures/export-node.mjs";

installFileReader();

import assert from "node:assert/strict";
import test from "node:test";
import { Group, Matrix4, PerspectiveCamera, Vector3 } from "three";
import { WebGLRenderList } from "three/src/renderers/webgl/WebGLRenderLists.js";
import { RecoveryBrowserWorker } from "../scripts/fixtures/node-recovery-worker.mjs";
import { prepareComposite } from "../work/test-build/compositor.mjs";
import { DesktopTubeTool } from "../work/test-build/desktop-tube-tool.mjs";
import { EditorToolState } from "../work/test-build/editor-tool-state.mjs";
import { encodeExport } from "../work/test-build/glb-export.mjs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { createBaseProject } from "../work/test-build/layers.mjs";
import {
  deleteTubePoint,
  evaluateTube,
  insertTubePoint,
  PreparedTube,
  tubePoint,
  validateTube,
} from "../work/test-build/procedural-tube.mjs";
import { openSculptProject, saveSculptProject } from "../work/test-build/project.mjs";
import { captureProject } from "../work/test-build/project-snapshot.mjs";
import { encodeRecovery } from "../work/test-build/recovery-client.mjs";
import { SDFVolume } from "../work/test-build/sdf.mjs";
import { ShapePreviewModel } from "../work/test-build/shape-preview.mjs";
import { identityTransform, toLocal, transformMatrix } from "../work/test-build/transform.mjs";
import { XRMenuModel } from "../work/test-build/xr-menu-model.mjs";
import { XRTubeTool } from "../work/test-build/xr-tube-tool.mjs";

const settings = {
  mode: "add",
  radius: 0.12,
  strength: 0.5,
  hardness: 0.5,
  camera: { position: [2, 2, 3], target: [0, 0, 0] },
};
const line = (radius = 0.2) => ({
  kind: "tube",
  closed: false,
  interpolation: "linear",
  points: [tubePoint([-0.6, 0, 0], radius), tubePoint([0.6, 0, 0], radius)],
});
const curved = () => ({
  kind: "tube",
  closed: false,
  interpolation: "centripetal",
  points: [
    tubePoint([-0.7, 0, 0], 0.12),
    tubePoint([0, 0.4, 0], 0.25),
    tubePoint([0.7, 0, 0], 0.08),
  ],
});
const make = (n = 64) => {
  const v = new SDFVolume(n, 1.6, false);
  v.values.fill(6.4);
  return new IndependentLayers(createBaseProject(v, settings));
};
const evaluate = (s, n) => {
  const w = evaluateTube(s, n);
  let r = w.next();
  while (!r.done) r = w.next();
  return r.value;
};
const near = (a, b, e = 1e-8) => assert(Math.abs(a - b) < e, `${a} != ${b}`);
test("analytic line SDF: interior, sides, rounded endpoints and degenerate coincident points", () => {
  const s = line(),
    p = new PreparedTube(s, 0.01);
  near(p.distance(0, 0, 0), -0.2);
  near(p.distance(0, 0.3, 0), 0.1);
  near(p.distance(0.9, 0, 0), 0.1);
  near(p.distance(-0.9, 0, 0), 0.1);
  s.points[1].position = s.points[0].position;
  const d = new PreparedTube(s, 0.01);
  near(d.distance(-0.6, 0, 0), -0.2);
  assert(Number.isFinite(d.distance(100, 100, 100)));
});
test("variable radius swept distance agrees with independent dense ball minimization", () => {
  const s = line();
  s.points[1].radius = 0.45;
  const p = new PreparedTube(s, 0.01);
  for (const [x, y, z] of [
    [0, 0.5, 0],
    [0.7, 0.3, 0.2],
    [-0.3, 0.15, 0],
    [0.2, 0.1, 0.1],
  ]) {
    let reference = Infinity;
    for (let i = 0; i <= 20000; i++) {
      const t = i / 20000;
      reference = Math.min(reference, Math.hypot(x + 0.6 - 1.2 * t, y, z) - (0.2 + 0.25 * t));
    }
    near(p.distance(x, y, z), reference, 1e-7);
  }
});
test("centripetal interpolation pins endpoints, passes through points and smooths thickness", () => {
  const s = curved(),
    p = new PreparedTube(s, 0.01);
  assert.deepEqual(p.samples[0].p.toArray(), s.points[0].position);
  assert.deepEqual(p.samples.at(-1).p.toArray(), s.points.at(-1).position);
  for (const point of s.points) assert(p.distance(...point.position) <= -point.radius + 1e-8);
  for (let i = 1; i < p.samples.length; i++) {
    assert(p.samples[i].p.distanceTo(p.samples[i - 1].p) < 0.03);
    assert(Math.abs(p.samples[i].r - p.samples[i - 1].r) < 0.02);
  }
  const closed = new PreparedTube({ ...s, closed: true }, 0.01);
  assert.deepEqual(closed.samples[0].p, closed.samples.at(-1).p);
});
test("close points and self crossing paths stay finite and conservative sampled bounds enclose all swept balls", () => {
  const s = curved();
  s.points.splice(1, 0, tubePoint([-0.7 + 1e-12, 0, 0], 0.1));
  s.points.push(tubePoint([-0.7, 0.1, 0], 0.12));
  const p = new PreparedTube({ ...s, closed: true }, 0.01);
  for (const sample of p.samples) {
    assert(Number.isFinite(p.distance(...sample.p.toArray())));
    for (let a = 0; a < 3; a++) {
      assert(p.bounds.min[a] <= sample.p.getComponent(a) - sample.r);
      assert(p.bounds.max[a] >= sample.p.getComponent(a) + sample.r);
    }
  }
});
test("point insertion and deletion preserve IDs and source independence; invalid widths and budgets reject", () => {
  const s = line(),
    before = structuredClone(s),
    inserted = insertTubePoint(s, 0);
  assert.equal(inserted.points.length, 3);
  assert.deepEqual(inserted.points[1].position, [0, 0, 0]);
  assert.equal(inserted.points[0].id, s.points[0].id);
  assert.deepEqual(deleteTubePoint(inserted, inserted.points[1].id), s);
  assert.deepEqual(s, before);
  assert.throws(() => deleteTubePoint(s, s.points[0].id));
  for (const radius of [0, -1, NaN, Infinity]) {
    const bad = line(radius);
    assert.throws(() => validateTube(bad));
  }
  assert.throws(() => validateTube({ ...s, closed: true }));
  assert.throws(
    () =>
      new PreparedTube(
        { ...curved(), points: [tubePoint([-100, 0, 0], 0.1), tubePoint([100, 0, 0], 0.1)] },
        1e-5,
      ),
    /budget/,
  );
});
for (const n of [64, 128, 192])
  test(`${n}³ preserves spacing and surface accuracy including negative expanded coordinates`, () => {
    const s = line(0.14);
    s.points[0].position = [-1.9, 0, 0];
    s.points[1].position = [-0.3, 0, 0];
    const v = evaluate(s, n),
      p = new PreparedTube(s, v.step * 0.5);
    near(v.step, 3.2 / (n - 1));
    assert(v.latticeMin[0] < 0);
    assert(v.bounds.min[0] < -2.04);
    assert(v.sampleLocal({ x: -1, y: 0, z: 0 }) < 0);
    for (const y of [0.1, 0.14, 0.18])
      near(v.sampleLocal({ x: -1, y, z: 0 }), p.distance(-1, y, 0), v.step * 0.6);
    for (const z of [0, v.dimensions[2] - 1]) assert(v.values[v.index(0, 0, z)] > 0);
    assert(v.values.every(Number.isFinite));
  });
test("tube create/edit undo redo uses exact source caches without cumulative degradation", async () => {
  const c = make();
  try {
    const source = curved(),
      tube = await c.regenerateTube(source),
      first = tube.volume.values.slice();
    assert.equal(c.undoCount, 1);
    const moved = validateTube(source);
    moved.points[1].position[1] = 0.7;
    await c.regenerateTube(moved, tube.id);
    assert.equal(c.undoCount, 2);
    const second = tube.volume.values.slice();
    c.undo();
    assert.equal(c.undoCount, 1);
    assert.deepEqual(tube.procedural, source);
    assert.deepEqual(tube.volume.values, first);
    c.undo(true);
    assert.deepEqual(tube.volume.values, second);
    await c.regenerateTube(source, tube.id);
    assert.deepEqual(tube.volume.values, first);
    assert.equal(c.undoCount, 3);
    c.undo();
    c.undo();
    c.undo();
    assert.equal(c.project.layerStack.layers.length, 1);
    c.undo(true);
    c.undo(true);
    assert.deepEqual(c.active.layer.procedural, moved);
    assert.deepEqual(c.active.volume.values, second);
    assert.throws(() => c.beginStroke(), /Bake/);
  } finally {
    c.dispose();
  }
});
test("source cache guards: cancellation, stale selection and export/recovery admission preserve project and redo", async () => {
  const c = make();
  try {
    const tube = await c.regenerateTube(line());
    c.setActiveTransform({ position: [0.1, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] });
    c.undo();
    const original = structuredClone(tube.procedural),
      before = saveSculptProject(c.project),
      abort = new AbortController(),
      job = c.regenerateTube(curved(), tube.id, abort.signal);
    assert(c.generatingTube);
    assert(!c.recoveryReady);
    assert.throws(() => c.exportSources(), /Finish/);
    await assert.rejects(
      captureProject(c, settings, undefined, undefined, new AbortController().signal, () => true),
      /completed edits/,
    );
    abort.abort();
    await assert.rejects(job, /cancelled/);
    assert.deepEqual(saveSculptProject(c.project), before);
    assert.equal(c.redoCount, 1);
    const stale = c.regenerateTube(curved(), tube.id);
    c.project.layerStack.select(c.project.layerStack.layers[0].id);
    await assert.rejects(stale, /cancelled/);
    assert.deepEqual(tube.procedural, original);
  } finally {
    c.dispose();
  }
});
test("native codec and real recovery worker retain editable transformed sources and flags", async () => {
  const c = make(),
    previous = globalThis.Worker;
  globalThis.Worker = RecoveryBrowserWorker;
  try {
    const tube = await c.regenerateTube(curved());
    c.setActiveTransform({
      position: [-2, 0.1, 0.2],
      rotation: [0.3, 0.5, 0.1],
      scale: [1.4, 1.4, 1.4],
    });
    c.setFlag(tube.id, "locked", true);
    c.setFlag(tube.id, "visible", false);
    const bytes = saveSculptProject(c.project),
      loaded = openSculptProject(bytes);
    assert.deepEqual(loaded.activeLayer.metadata(), tube.metadata());
    assert.deepEqual(loaded.activeLayer.volume.values, tube.volume.values);
    const result = await encodeRecovery(
      c,
      settings,
      undefined,
      undefined,
      new AbortController().signal,
      () => true,
    );
    assert.deepEqual(result.data, bytes);
    assert.deepEqual(openSculptProject(result.data).activeLayer.procedural, tube.procedural);
    assert.equal(c.backgroundBytes, 0);
  } finally {
    globalThis.Worker = previous;
    c.dispose();
  }
});
test("transformed tube samples and ordered Add/Subtract composition use existing coordinate semantics", async () => {
  const c = make();
  try {
    const base = c.active.layer;
    base.volume.reset();
    c.active.mesher.invalidate();
    c.active.rebuild();
    const tube = await c.regenerateTube(line(0.15));
    const t = { position: [-0.2, 0, 0], rotation: [0, 0, Math.PI / 2], scale: [1.5, 1.5, 1.5] };
    c.setActiveTransform(t);
    const point = new Vector3(0.2, 0, 0).applyMatrix4(transformMatrix(t));
    near(toLocal(point, t).x, 0.2);
    assert(tube.volume.sampleWorld(point, t) < 0);
    const union = prepareComposite(c.project.layerStack.layers);
    assert(union(point.x, point.y, point.z) < 0);
    c.setOperation(tube.id, "difference");
    const subtract = prepareComposite(c.project.layerStack.layers);
    assert(subtract(point.x, point.y, point.z) > 0);
    assert(tube.procedural);
    assert.equal(tube.operation, "difference");
  } finally {
    c.dispose();
  }
});
test("explicit source Bake preserves procedural source and yields sculptable independently undoable geometry", async () => {
  const c = make();
  try {
    const tube = await c.regenerateTube(curved()),
      source = structuredClone(tube.procedural),
      bytes = tube.volume.values.slice(),
      baked = await c.bake({
        name: "Tube baked",
        resolution: 64,
        hideSources: false,
        sourceIds: [tube.id],
      });
    assert.equal(baked.procedural, undefined);
    assert(tube.visible);
    assert.deepEqual(tube.procedural, source);
    assert.deepEqual(tube.volume.values, bytes);
    assert.notEqual(tube.volume.values.buffer, baked.volume.values.buffer);
    c.beginStroke();
    c.applyStroke({ x: 0, y: 0.4, z: 0.2 }, 0.2, "add", 1, 0.05, 0.5);
    c.finishStroke();
    c.beginStroke();
    c.applyStroke({ x: 0, y: 0.4, z: 0.2 }, 0.2, "smooth", 1, 0.05, 0.5);
    c.finishStroke();
    assert.deepEqual(tube.volume.values, bytes);
    while (c.undoCount > 1) c.undo();
    assert.equal(c.project.layerStack.layers.length, 2);
    c.undo(true);
    assert.equal(c.active.layer.id, baked.id);
  } finally {
    c.dispose();
  }
});
test("Fast Standard High GLB exports use evaluated surface only and preserve editable source", async () => {
  const c = make();
  try {
    const tube = await c.regenerateTube(curved()),
      before = saveSculptProject(c.project);
    for (const quality of ["fast", "standard", "high"]) {
      const result = await encodeExport(c.exportSources("selected"), quality, 256 * 1024 ** 2);
      assert.equal(new DataView(result.data).getUint32(0, true), 0x46546c67);
      assert.equal(result.stats.length, 1);
      assert(result.stats[0].triangles > 0);
      if (quality !== "fast") assert.equal(result.stats[0].boundaryEdges, 0);
    }
    assert.deepEqual(saveSculptProject(c.project), before);
    const exported = c.exportGroup();
    assert.equal(exported.children.length, 1);
    exported.traverse((o) => {
      if (o.isMesh) o.geometry.dispose();
    });
    assert(tube.procedural);
  } finally {
    c.dispose();
  }
});
function fixture() {
  const layers = make(),
    shape = new ShapePreviewModel(layers.project.activeLayerId);
  let state = { ...settings };
  const tools = new EditorToolState({
      layers: () => layers,
      shape,
      settings: () => state,
      setSettings: (v) => (state = v),
      mode: () => "sculpt",
      selectTool: () => {},
      selectTransform() {},
      busy: () => false,
      changed() {},
    }),
    root = new Group(),
    stroke = new XRTubeTool(() => layers, tools, root),
    tool = {
      role: "tool",
      connectionId: 1,
      connected: true,
      tracked: true,
      gripTracked: true,
      stick: { available: true, x: 0, y: 0 },
      buttons: { trigger: { pressed: false, justPressed: false, rawValue: 0 } },
    };
  return {
    layers,
    tools,
    stroke,
    tool,
    root,
    dispose() {
      stroke.dispose();
      layers.dispose();
    },
  };
}
const pose = (x, y = 0, z = 0.12) => new Matrix4().makeTranslation(x, y, z);
const press = (t) =>
  Object.assign(t.buttons.trigger, { pressed: true, justPressed: true, rawValue: 1 });
const release = (t) =>
  Object.assign(t.buttons.trigger, { pressed: false, justPressed: false, rawValue: 0 });
async function settle(f) {
  for (let i = 0; f.stroke.active && i < 20000; i++) await new Promise((r) => setTimeout(r, 1));
  assert(!f.stroke.active, f.stroke.feedback);
}
for (const steady of [0, 70])
  test(`XR fast free-space trajectory Steady ${steady} creates one gap-free tube action`, async () => {
    const f = fixture();
    try {
      f.tools.select("tube");
      f.tools.path.steady = steady;
      f.stroke.update(f.tool, pose(-0.6), 0, true);
      press(f.tool);
      f.stroke.update(f.tool, pose(-0.6), 16, true);
      f.tool.buttons.trigger.justPressed = false;
      f.stroke.update(f.tool, pose(0, 0.4), 32, true);
      release(f.tool);
      f.stroke.update(f.tool, pose(0.6), 48, true);
      assert(f.stroke.active);
      await settle(f);
      assert.equal(f.layers.undoCount, 1);
      const tube = f.layers.active.layer,
        p = new PreparedTube(tube.procedural, 0.01);
      for (const s of p.samples.filter((_, i) => i % 5 === 0))
        assert(tube.volume.sampleLocal(s.p) < 0);
      assert.equal(f.layers.project.layerStack.layers.length, 2);
      assert(!f.layers.group.children.includes(f.stroke.preview));
    } finally {
      f.dispose();
    }
  });
for (const toolMode of ["tube", "edit-spline"])
  test(`XR ${toolMode} handle move and thickness edit the existing tube in one action`, async () => {
    const f = fixture();
    try {
      const tube = await f.layers.regenerateTube(line(0.15));
      f.tools.select(toolMode);
      release(f.tool);
      f.stroke.update(f.tool, pose(-0.6, 0, 0.7), 0, true);
      press(f.tool);
      f.stroke.update(f.tool, pose(-0.6, 0, 0.7), 16, true);
      assert(f.stroke.active);
      f.tool.buttons.trigger.justPressed = false;
      f.tool.stick.y = -1;
      f.stroke.update(f.tool, pose(-0.6, 0.2, 0.7), 66, true);
      assert(f.stroke.preview.visible);
      release(f.tool);
      f.tool.stick.y = 0;
      f.stroke.update(f.tool, pose(-0.6, 0.2, 0.7), 82, true);
      await settle(f);
      assert.equal(f.layers.undoCount, 2);
      near(tube.procedural.points[0].position[1], 0.2);
      assert(tube.procedural.points[0].radius > 0.15);
      f.layers.undo();
      near(tube.procedural.points[0].position[1], 0);
      near(tube.procedural.points[0].radius, 0.15);
    } finally {
      f.dispose();
    }
  });
test("XR lifecycle, handedness/connection and workspace changes cancel through shared preview ownership", async () => {
  for (const change of ["disabled", "connection", "workspace"]) {
    const f = fixture();
    try {
      f.tools.select("tube");
      f.stroke.update(f.tool, pose(-0.3), 0, true);
      press(f.tool);
      f.stroke.update(f.tool, pose(-0.3), 16, true);
      assert(f.layers.previewing);
      if (change === "connection") f.tool.connectionId = 2;
      if (change === "workspace") f.layers.group.position.x = 1;
      f.stroke.update(f.tool, pose(0.3), 32, change !== "disabled");
      assert(!f.stroke.active);
      assert(!f.layers.previewing);
      assert(!f.tools.busy);
      assert.equal(f.layers.undoCount, 0);
    } finally {
      f.dispose();
    }
  }
});
test("contextual insertion/deletion, close/open and Bake each use shared history and keep the source", async () => {
  const f = fixture();
  try {
    const tube = await f.layers.regenerateTube(curved());
    f.tools.select("edit-spline");
    f.tools.splinePointId = tube.procedural.points[0].id;
    const original = structuredClone(tube.procedural);
    await f.tools.splineAction("tube-insert");
    assert.equal(tube.procedural.points.length, 4);
    f.tools.splinePointId = tube.procedural.points[1].id;
    await f.tools.splineAction("tube-delete");
    assert.deepEqual(tube.procedural, original);
    await f.tools.splineAction("tube-close");
    assert(tube.procedural.closed);
    await f.tools.splineAction("tube-close");
    assert(!tube.procedural.closed);
    await f.tools.splineAction("tube-bake");
    assert.equal(f.layers.active.layer.procedural, undefined);
    assert.deepEqual(tube.procedural, original);
    assert.equal(f.layers.undoCount, 6);
  } finally {
    f.dispose();
  }
});
test("Straight Line and live Tool sizing persist per-point radii without changing the existing sculpture", async () => {
  const f = fixture();
  try {
    f.tools.select("tube");
    f.tools.path.straightLine = true;
    const before = f.layers.active.volume.values.slice();
    f.stroke.update(f.tool, pose(-0.6), 0, true);
    press(f.tool);
    f.stroke.update(f.tool, pose(-0.6), 16, true);
    assert.equal(f.stroke.liveSizing, "tube-radius");
    assert(f.tools.setLiveTubeRadius(0.3));
    f.tool.buttons.trigger.justPressed = false;
    f.stroke.update(f.tool, pose(0, 0.5), 32, true);
    release(f.tool);
    f.stroke.update(f.tool, pose(0.6), 48, true);
    await settle(f);
    const s = f.layers.active.layer.procedural;
    assert.equal(s.interpolation, "linear");
    assert.equal(s.points.length, 2);
    near(s.points[0].radius, 0.12);
    near(s.points[1].radius, 0.3);
    assert.deepEqual(f.layers.project.layerStack.layers[0].volume.values, before);
  } finally {
    f.dispose();
  }
});
test("XR translated rotated uniformly scaled workspace/layer handles convert controller motion back to source coordinates", async () => {
  const f = fixture(),
    workspace = new Group();
  try {
    const tube = await f.layers.regenerateTube(line(0.15));
    workspace.position.set(0.3, 1.2, -1);
    workspace.rotation.set(0.2, -0.3, 0.1);
    workspace.scale.setScalar(0.4);
    workspace.add(f.layers.group);
    f.layers.setActiveTransform({
      position: [0.1, -0.2, 0.3],
      rotation: [0, 0, 0.3],
      scale: [1.5, 1.5, 1.5],
    });
    f.tools.select("edit-spline");
    f.layers.active.surface.group.updateWorldMatrix(true, true);
    const matrix = f.layers.active.surface.group.matrixWorld.clone(),
      a = new Vector3(...tube.procedural.points[0].position).applyMatrix4(matrix),
      b = new Vector3(-0.6, 0.2, 0).applyMatrix4(matrix);
    // Aim along global -Z, translate the aim origin by the transformed source delta.
    const p = new Matrix4().makeTranslation(a.x, a.y, a.z + 0.7);
    f.stroke.update(f.tool, p, 0, true);
    press(f.tool);
    f.stroke.update(f.tool, p, 16, true);
    assert(f.stroke.active);
    release(f.tool);
    f.stroke.update(f.tool, new Matrix4().makeTranslation(b.x, b.y, b.z + 0.7), 48, true);
    await settle(f);
    near(tube.procedural.points[0].position[0], -0.6);
    near(tube.procedural.points[0].position[1], 0.2);
    near(tube.procedural.points[0].position[2], 0);
  } finally {
    f.dispose();
  }
});
test("preview buffers are reused and idle radius edits form one cancellable transaction", async () => {
  const f = fixture();
  try {
    const tube = await f.layers.regenerateTube(line(0.15));
    f.tools.select("edit-spline");
    f.stroke.update(f.tool, pose(0, 0, 0.7), 0, true);
    const skin = f.stroke.preview.children[0].geometry.getAttribute("position"),
      guideCount = f.stroke.guides.children.length;
    f.tool.stick.y = -1;
    f.stroke.update(f.tool, pose(0, 0, 0.7), 50, true);
    assert(f.stroke.active);
    f.stroke.update(f.tool, pose(0, 0, 0.7), 100, true);
    assert.equal(f.stroke.preview.children[0].geometry.getAttribute("position"), skin);
    assert.equal(f.stroke.guides.children.length, guideCount);
    f.stroke.cancel();
    near(tube.procedural.points[0].radius, 0.15);
    assert.equal(f.layers.undoCount, 1);
    f.tool.stick.y = 0;
    f.stroke.update(f.tool, pose(0, 0, 0.7), 150, true);
    f.tool.stick.y = -1;
    f.stroke.update(f.tool, pose(0, 0, 0.7), 200, true);
    f.tool.stick.y = 0;
    f.stroke.update(f.tool, pose(0, 0, 0.7), 250, true);
    await settle(f);
    assert.equal(f.layers.undoCount, 2);
    assert(tube.procedural.points[0].radius > 0.15);
  } finally {
    f.dispose();
  }
});

test("desktop Tube draws, edits visible handles, resizes a selected point and cancels safely", async () => {
  const f = fixture(),
    previousWindow = globalThis.window;
  globalThis.window = new EventTarget();
  class Canvas extends EventTarget {
    style = {};
    captured = null;
    getBoundingClientRect() {
      return { left: 0, top: 0, width: 1000, height: 1000 };
    }
    setPointerCapture(id) {
      this.captured = id;
    }
    hasPointerCapture(id) {
      return this.captured === id;
    }
    releasePointerCapture() {
      this.captured = null;
    }
  }
  const canvas = new Canvas(),
    camera = new PerspectiveCamera(38, 1, 0.01, 100);
  camera.position.set(0, 0, 4);
  camera.updateMatrixWorld();
  let changed = 0;
  const desktop = new DesktopTubeTool(
    () => f.layers,
    f.tools,
    f.root,
    camera,
    canvas,
    () => new Vector3(),
    () => true,
    () => changed++,
  );
  const event = (type, x, y) => {
    const p = new Vector3(x, y, 0).project(camera),
      e = new Event(type);
    Object.assign(e, {
      button: 0,
      pointerId: 1,
      clientX: (p.x + 1) * 500,
      clientY: (1 - p.y) * 500,
    });
    canvas.dispatchEvent(e);
  };
  const settleDesktop = async () => {
    for (let i = 0; f.layers.generatingTube && i < 20000; i++)
      await new Promise((r) => setTimeout(r, 1));
    assert(!f.layers.generatingTube);
  };
  try {
    f.tools.select("tube");
    event("pointerdown", -0.6, 0);
    event("pointermove", 0, 0.3);
    desktop.update(performance.now());
    event("pointerup", 0.6, 0);
    await settleDesktop();
    assert.equal(changed, 1);
    assert.equal(f.layers.project.layerStack.layers.length, 2);
    const tube = f.layers.active.layer,
      original = structuredClone(tube.procedural);
    const [x, y] = original.points[0].position;
    event("pointerdown", x, y);
    event("pointermove", x, y + 0.2);
    desktop.update(performance.now());
    event("pointerup", x, y + 0.2);
    await settleDesktop();
    assert.equal(changed, 2);
    assert.equal(f.layers.project.layerStack.layers.length, 2);
    assert(tube.procedural.points[0].position[1] > y + 0.15);
    f.layers.undo();
    assert.deepEqual(tube.procedural, original);
    await f.tools.splineAction("tube-thicker");
    assert(tube.procedural.points[0].radius > original.points[0].radius);
    f.layers.undo();
    event("pointerdown", x, y);
    event("pointermove", x, y + 0.4);
    desktop.update(performance.now());
    canvas.dispatchEvent(new Event("pointercancel"));
    assert.deepEqual(tube.procedural, original);
    assert(!f.layers.previewing);
  } finally {
    desktop.cancel();
    f.dispose();
    globalThis.window = previousWindow;
  }
});

test("Tube spline overlays render after ordered layer surfaces and remain visible away from handles", async () => {
  const f = fixture();
  try {
    await f.layers.regenerateTube(line());
    f.layers.syncPresentation();
    f.tools.select("tube");
    f.stroke.update(f.tool, pose(0, 1, 0.7), 16, true);
    assert(f.stroke.preview.visible);
    assert.equal(f.stroke.guides.children.filter((h) => h.visible).length, 2);
    const list = new WebGLRenderList(),
      camera = new PerspectiveCamera();
    list.init();
    // Match WebGLRenderer's group-order traversal and use its real render-list sorter.
    function collect(object, groupOrder = 0) {
      if (!object.visible) return;
      if (object.isGroup) groupOrder = object.renderOrder;
      if ((object.isMesh || object.isLine) && object.material.visible)
        list.push(object, object.geometry, object.material, groupOrder, 0, null, camera);
      for (const child of object.children) collect(child, groupOrder);
    }
    collect(f.layers.group);
    collect(f.root);
    list.sort();
    const drawOrder = [...list.opaque, ...list.transmissive, ...list.transparent].map(
      (item) => item.object,
    );
    const surfaces = drawOrder.filter((object) => !f.stroke.preview.getObjectById(object.id));
    assert(surfaces.length > 0);
    for (const handle of f.stroke.guides.children) {
      assert(handle.visible);
      assert.equal(handle.material.depthTest, false);
      assert.equal(handle.material.depthWrite, false);
      for (const surface of surfaces)
        assert(drawOrder.indexOf(handle) > drawOrder.indexOf(surface));
    }
    const skin = f.stroke.preview.children.find((object) => object.isMesh);
    assert.equal(
      skin.visible,
      false,
      "idle editing shows the source surface instead of a second skin",
    );
    f.tools.select("clay");
    f.stroke.update(f.tool, pose(0, 1, 0.7), 32, true);
    assert.equal(f.stroke.preview.visible, false);
  } finally {
    f.dispose();
  }
});

test("Tube handles are hollow, hover fills the target, and tapping the spline selects all radii through VR settings", async () => {
  const f = fixture();
  try {
    const tube = await f.layers.regenerateTube({
        ...line(),
        points: [tubePoint([-0.6, 0, 0], 0.1), tubePoint([0.6, 0, 0], 0.2)],
      }),
      original = structuredClone(tube.procedural),
      menu = new XRMenuModel(f.tools);
    f.tools.select("tube");
    f.stroke.update(f.tool, pose(0, 1, 0.7), 0, true);
    assert(f.stroke.guides.children.every((h) => h.geometry.type === "TorusGeometry"));
    f.stroke.update(f.tool, pose(-0.6, 0, 0.7), 16, true);
    assert.equal(f.stroke.hoverTarget, "point");
    const hovered = f.stroke.guides.children[0];
    assert.equal(hovered.geometry.type, "SphereGeometry");
    assert.equal(hovered.material.color.getHexString(), "66ebdd");
    assert.equal(f.stroke.guides.children[1].geometry.type, "TorusGeometry");
    f.stroke.update(f.tool, pose(0, 0, 0.7), 32, true);
    assert.equal(f.stroke.hoverTarget, "spline");
    assert(f.stroke.guides.children.every((h) => h.geometry.type === "TorusGeometry"));
    press(f.tool);
    f.stroke.update(f.tool, pose(0, 0, 0.7), 48, true);
    assert(f.tools.tubeSplineSelected);
    assert(!f.stroke.active, "line selection must not start a tube or acquire a preview lock");
    release(f.tool);
    f.stroke.update(f.tool, pose(0, 1, 0.7), 64, true);
    const lineHighlight = f.stroke.preview.children.find(
      (h) => h.geometry?.type === "TubeGeometry",
    );
    assert(lineHighlight.visible, "selection stays thicker when the pointer moves to settings");
    assert.equal(f.layers.undoCount, 1);
    menu.setRequest("tool-options");
    assert.equal(f.tools.options()[1].label, "Tube radius · all points");
    assert(menu.content().buttons.some((b) => b.id === "tube-thicker" && !b.disabled));
    menu.activate("tube-thicker");
    for (let i = 0; f.layers.generatingTube && i < 20000; i++)
      await new Promise((r) => setTimeout(r, 1));
    assert(!f.layers.generatingTube);
    assert.equal(f.layers.project.layerStack.layers.length, 2);
    assert.equal(f.layers.undoCount, 2);
    for (let i = 0; i < 2; i++) {
      near(tube.procedural.points[i].radius, original.points[i].radius * 1.1);
      assert.deepEqual(tube.procedural.points[i].position, original.points[i].position);
    }
    f.layers.undo();
    assert.deepEqual(tube.procedural, original);
    f.layers.select(f.layers.project.layerStack.layers[0].id);
    assert.equal(f.tools.tubeSplineSelected, false, "selection is scoped to its source layer");
  } finally {
    f.dispose();
  }
});

test("tapping a hollow point selects it without a geometry edit; VR settings change only that radius", async () => {
  const f = fixture();
  try {
    const tube = await f.layers.regenerateTube(line()),
      original = structuredClone(tube.procedural);
    f.tools.select("tube");
    f.stroke.update(f.tool, pose(0, 1, 0.7), 0, true);
    press(f.tool);
    f.stroke.update(f.tool, pose(-0.6, 0, 0.7), 16, true);
    release(f.tool);
    f.stroke.update(f.tool, pose(-0.6, 0, 0.7), 32, true);
    assert(!f.stroke.active);
    assert.equal(f.layers.undoCount, 1);
    assert.equal(f.tools.splinePointId, original.points[0].id);
    f.stroke.update(f.tool, pose(0, 1, 0.7), 48, true);
    assert.equal(f.stroke.guides.children[0].geometry.type, "SphereGeometry");
    assert.equal(f.stroke.guides.children[0].material.color.getHexString(), "fff0a3");
    assert.equal(f.tools.options()[1].label, "Point radius");
    const menu = new XRMenuModel(f.tools);
    menu.setRequest("tool-options");
    menu.activate("tube-thinner");
    for (let i = 0; f.layers.generatingTube && i < 20000; i++)
      await new Promise((r) => setTimeout(r, 1));
    assert(!f.layers.generatingTube);
    near(tube.procedural.points[0].radius, original.points[0].radius / 1.1);
    assert.deepEqual(tube.procedural.points[1], original.points[1]);
    assert.equal(f.layers.undoCount, 2);
  } finally {
    f.dispose();
  }
});

test("Tube hover reveals another unlocked source without selecting; tapping selects its layer and spline", async () => {
  const f = fixture();
  try {
    const base = f.layers.active.layer,
      firstSource = {
        ...line(),
        points: [tubePoint([-0.6, 1.3, 0], 0.12), tubePoint([0.6, 1.3, 0], 0.12)],
      },
      first = await f.layers.regenerateTube(firstSource),
      second = await f.layers.regenerateTube(line());
    f.layers.setActiveTransform({ ...identityTransform(), position: [0, -1.3, 0] });
    f.layers.select(base.id);
    f.tools.select("tube");
    const undoBefore = f.layers.undoCount;
    f.stroke.update(f.tool, pose(0, 1.3, 0.7), 0, true);
    assert(f.stroke.preview.visible);
    assert.equal(f.layers.project.activeLayerId, base.id);
    assert.equal(f.layers.undoCount, undoBefore);
    near(f.stroke.guides.children[0].getWorldPosition(new Vector3()).y, 1.3);
    // Hovering a foreign handle must not switch back to the active layer's geometry.
    f.stroke.update(f.tool, pose(-0.6, 1.3, 0.7), 16, true);
    assert(f.stroke.preview.visible);
    assert.equal(f.stroke.hoverTarget, "point");
    assert.equal(f.layers.project.activeLayerId, base.id);
    press(f.tool);
    f.stroke.update(f.tool, pose(0, 1.3, 0.7), 32, true);
    assert.equal(f.layers.project.activeLayerId, first.id);
    assert(f.tools.tubeSplineSelected);
    assert(!f.stroke.active);
    // Holding the same press and moving cannot start drawing or edit the new target.
    f.tool.buttons.trigger.justPressed = false;
    f.stroke.update(f.tool, pose(0, -1.3, 0.7), 48, true);
    assert.equal(f.layers.project.activeLayerId, first.id);
    assert(!f.stroke.active);
    release(f.tool);
    f.stroke.update(f.tool, pose(0, -1.3, 0.7), 64, true);
    near(f.stroke.guides.children[0].getWorldPosition(new Vector3()).y, -1.3);
    assert.equal(f.layers.project.activeLayerId, first.id);
    f.layers.setFlag(second.id, "locked", true);
    f.stroke.update(f.tool, pose(0, -1.3, 0.7), 80, true);
    near(f.stroke.guides.children[0].getWorldPosition(new Vector3()).y, 1.3);
    assert.equal(f.stroke.hoverTarget, null);
    f.layers.setFlag(second.id, "locked", false);
    f.layers.setFlag(second.id, "visible", false);
    f.stroke.update(f.tool, pose(0, -1.3, 0.7), 96, true);
    near(f.stroke.guides.children[0].getWorldPosition(new Vector3()).y, 1.3);
    assert.equal(f.stroke.hoverTarget, null);
    assert.deepEqual(first.procedural, firstSource);
    assert.equal(f.layers.project.layerStack.layers.length, 3);
  } finally {
    f.dispose();
  }
});
