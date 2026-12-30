import assert from "node:assert/strict";
import test from "node:test";
import { Group, Matrix4, Vector3 } from "three";
import { RecoveryBrowserWorker } from "../scripts/fixtures/node-recovery-worker.mjs";
import { CLAY_TIP_REACH_METRES, ClayPathControls } from "../work/test-build/clay-path.mjs";
import { ClayStrokeSession } from "../work/test-build/clay-stroke-session.mjs";
import { EditorToolState, VR_WHEEL_TOOLS } from "../work/test-build/editor-tool-state.mjs";
import { encodeExport } from "../work/test-build/glb-export.mjs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { RadialMoveField } from "../work/test-build/move-field.mjs";
import { openSculptProject, saveSculptProject } from "../work/test-build/project.mjs";
import { encodeRecovery } from "../work/test-build/recovery-client.mjs";
import { maskSnapshotBytes, sculptMask } from "../work/test-build/sculpt-mask.mjs";
import { SDFVolume } from "../work/test-build/sdf.mjs";
import { ShapePreviewModel } from "../work/test-build/shape-preview.mjs";
import { prepareStamp } from "../work/test-build/shape-stamp.mjs";
import { defineShape } from "../work/test-build/shapes.mjs";
import { ClayStroke } from "../work/test-build/stroke.mjs";
import { XRClayStroke } from "../work/test-build/xr-clay-stroke.mjs";
import { XRMenuModel } from "../work/test-build/xr-menu-model.mjs";

const settings = {
  mode: "add",
  radius: 0.25,
  strength: 1,
  hardness: 0.3,
  camera: { position: [2, 2, 3], target: [0, 0, 0] },
};
const make = (n = 33) =>
  new IndependentLayers(createBaseProject(new SDFVolume(n), structuredClone(settings)));
const entries = (m) => [...m.entries()];
function fixture() {
  const l = make();
  let state = { ...settings };
  const shape = new ShapePreviewModel(l.project.activeLayerId),
    tools = new EditorToolState({
      layers: () => l,
      shape,
      settings: () => state,
      setSettings: (v) => (state = v),
      mode: () => "sculpt",
      selectTool: (t) => {
        shape.setEnabled(t === "stamp", l.project.layerStack);
        state = { ...state, mode: t === "smooth" ? "smooth" : "add" };
      },
      selectTransform() {},
      busy: () => false,
      changed() {},
    });
  return { l, tools };
}
const paint = (l, point = { x: 0, y: 0, z: 0.8 }, mode = "mask") => {
  l.beginStroke(true);
  for (let i = 0; i < 5; i++) l.applyStrokeLocal(point, 0.3, mode, 1, 0.05, 0.3);
  l.finishStroke();
};
test("lazy mask pages, finite bounds, Float32 blending and immutable copy-on-write snapshots", () => {
  const v = new SDFVolume(64),
    m = sculptMask(v);
  assert(m.empty);
  assert.equal(m.memoryBytes, 0);
  assert.equal(m.blend(1, 0.5, -0.2), Math.fround(-0.2));
  m.write(1, 0.25);
  assert.equal(m.blend(1, 1, -1), -0.5);
  const s = m.snapshot();
  m.write(1, 1);
  assert.equal(s.pages.get(0)[1], 0.25);
  assert.equal(m.blend(1, 1, -1), 1);
  m.restore(s);
  assert.equal(m.read(1), 0.25);
  assert.equal(maskSnapshotBytes(s), 1088);
  for (const [i, value] of [
    [-1, 0],
    [64 ** 3, 1],
    [0, NaN],
    [0, 1.1],
    [0, -0.1],
  ])
    assert.throws(() => m.write(i, value));
});
test("paint/erase falloff and symmetry never modify SDF samples", () => {
  const v = new SDFVolume(65),
    m = sculptMask(v),
    before = v.values.slice(),
    p = { x: 0.4, y: 0, z: 0.8 },
    mirror = { enabled: true, axis: "x", offset: 0 };
  v.brush(p, 0.25, "mask", 1, undefined, 0.3, false, 1, undefined, mirror);
  assert.deepEqual(v.values, before);
  const right = m.sample(p),
    left = m.sample({ ...p, x: -0.4 });
  assert(Math.abs(left - right) < 1e-6);
  assert(right > 0.8);
  assert(m.sample({ ...p, y: 0.2 }) < right);
  const old = m.sample(p);
  v.brush(p, 0.25, "mask-erase", 0.5);
  assert(m.sample(p) < old);
  assert.deepEqual(v.values, before);
});
test("interpolated fast mask strokes have continuous coverage across page boundaries", () => {
  const v = new SDFVolume(65),
    stroke = new ClayStroke(),
    m = sculptMask(v);
  stroke.apply(v, { x: -0.5, y: 0, z: 0.8 }, 0.14, "mask", 1, 0.1);
  stroke.apply(v, { x: 0.5, y: 0, z: 0.8 }, 0.14, "mask", 1, 0.1);
  for (let x = -0.5; x <= 0.5; x += 0.05) assert(m.sample({ x, y: 0, z: 0.8 }) > 0);
});
for (const n of [64, 128, 192])
  for (const mode of [
    "add",
    "subtract",
    "smooth",
    "flatten",
    "inflate",
    "pinch",
    "crease",
    "scrape",
  ])
    test(`${n}³ ${mode}: fully protected exact invariance and partial protection`, () => {
      const plain = new SDFVolume(n),
        masked = new SDFVolume(n),
        mask = sculptMask(masked),
        before = masked.values.slice(),
        p = { x: 0, y: 0, z: 0.82 },
        radius = 0.16;
      mask.uniform(1);
      assert.equal(masked.brush(p, radius, mode, 0.015, undefined, 0.2), null);
      assert.deepEqual(masked.values, before);
      mask.uniform(0);
      const lo = [p.x, p.y, p.z].map((v) =>
          Math.max(1, Math.floor((v - radius + masked.extent) / masked.step)),
        ),
        hi = [p.x, p.y, p.z].map((v) =>
          Math.min(n - 2, Math.ceil((v + radius + masked.extent) / masked.step)),
        );
      for (let z = lo[2]; z <= hi[2]; z++)
        for (let y = lo[1]; y <= hi[1]; y++)
          for (let x = lo[0]; x <= hi[0]; x++) mask.write(masked.index(x, y, z), 0.5);
      plain.brush(p, radius, mode, 0.015, undefined, 0.2);
      masked.brush(p, radius, mode, 0.015, undefined, 0.2);
      let changed = 0;
      for (let i = 0; i < before.length; i++)
        if (plain.values[i] !== before[i]) {
          changed++;
          assert.equal(masked.values[i], mask.blend(i, before[i], plain.values[i]));
        }
      assert(changed > 0);
    });
test("one held mask stroke shares timeline ordering with sculpt, redo invalidation, and cancellation", () => {
  const l = make(),
    v = l.active.volume,
    m = sculptMask(v),
    before = v.values.slice();
  try {
    paint(l);
    assert.equal(l.undoCount, 1);
    const painted = entries(m);
    l.beginStroke();
    l.applyStrokeLocal({ x: 0.5, y: 0, z: 0.6 }, 0.2, "subtract", 1, 0.05, 0.5);
    l.finishStroke();
    const after = v.values.slice();
    assert.equal(l.undoCount, 2);
    l.undo();
    assert.deepEqual(v.values, before);
    assert.deepEqual(entries(m), painted);
    l.undo();
    assert(m.empty);
    l.undo(true);
    assert.deepEqual(entries(m), painted);
    l.undo(true);
    assert.deepEqual(v.values, after);
    l.undo();
    l.beginStroke(true);
    l.applyStrokeLocal({ x: 0, y: 0, z: 0.8 }, 0.3, "mask-erase", 1, 0.05, 0);
    l.cancelStroke();
    assert.equal(l.redoCount, 1);
    assert.deepEqual(entries(m), painted);
    paint(l, { x: 0.2, y: 0, z: 0.8 });
    assert.equal(l.redoCount, 0);
  } finally {
    l.dispose();
  }
});
test("invert clear and all are undoable, uniform fill has no pages, hidden overlay preserves protection", () => {
  const l = make(),
    m = sculptMask(l.active.volume);
  try {
    paint(l);
    const painted = entries(m);
    l.maskOperation("invert");
    assert.equal(m.defaultValue, 1);
    l.undo();
    assert.deepEqual(entries(m), painted);
    l.maskOperation("clear");
    assert(m.empty);
    l.undo();
    assert.deepEqual(entries(m), painted);
    l.maskOperation("all");
    assert.equal(m.memoryBytes, 0);
    assert.equal(m.read(100), 1);
    l.maskOverlayVisible = false;
    const before = l.active.volume.values.slice();
    l.beginStroke();
    l.applyStrokeLocal({ x: 0, y: 0, z: 0.8 }, 0.3, "subtract", 1, 0.1, 0);
    l.finishStroke();
    assert.deepEqual(l.active.volume.values, before);
    l.undo();
    assert.deepEqual(entries(m), painted);
  } finally {
    l.dispose();
  }
});
test("expanded negative lattice, boundary pages and undo after geometry growth retain mask alignment", () => {
  const l = make(64);
  try {
    paint(l);
    const source = l.active.volume,
      m = sculptMask(source),
      p = { x: 0, y: 0, z: 0.8 },
      value = m.sample(p),
      before = entries(m);
    l.beginStroke();
    l.applyStrokeLocal({ x: -2, y: 0, z: 0.8 }, 0.2, "add", 1, 0.05, 0, true);
    l.finishStroke();
    assert(l.active.volume.latticeMin[0] < 0);
    assert(Math.abs(sculptMask(l.active.volume).sample(p) - value) < 1e-6);
    l.undo();
    l.undo();
    assert(sculptMask(l.active.volume).empty);
    l.undo(true);
    assert(Math.abs(sculptMask(l.active.volume).sample(p) - value) < 1e-6);
    assert(before.length > 0);
    const v = l.active.volume;
    paint(l, { x: -2, y: 0, z: 0.8 });
    assert(sculptMask(v).sample({ x: -2, y: 0, z: 0.8 }) > 0);
  } finally {
    l.dispose();
  }
});
test("layer transforms preserve mask coordinates; duplicate independent; hidden and locked painting blocked", () => {
  const l = make();
  try {
    paint(l);
    const a = l.active.layer,
      value = sculptMask(a.volume).sample({ x: 0, y: 0, z: 0.8 });
    l.setActiveTransform({
      position: [2, 1, -1],
      rotation: [0.2, 0.3, 0.4],
      scale: [1.5, 1.5, 1.5],
    });
    assert.equal(sculptMask(a.volume).sample({ x: 0, y: 0, z: 0.8 }), value);
    const b = l.duplicate(a.id);
    assert.equal(sculptMask(b.volume).sample({ x: 0, y: 0, z: 0.8 }), value);
    sculptMask(b.volume).uniform(0);
    assert.equal(sculptMask(a.volume).sample({ x: 0, y: 0, z: 0.8 }), value);
    for (const flag of ["locked", "visible"]) {
      l.setFlag(b.id, flag, flag === "locked");
      assert.throws(() => l.beginStroke(true), /locked|hidden/);
      assert.throws(() => l.maskOperation("all"), /locked|hidden/);
      l.setFlag(b.id, flag, flag === "visible");
    }
  } finally {
    l.dispose();
  }
});
for (const operation of ["add", "subtract"])
  test(`Shape Stamp ${operation} respects full and partial protection`, () => {
    const l = make();
    try {
      const v = l.active.volume,
        m = sculptMask(v),
        d = defineShape({
          kind: "sphere",
          operation,
          targetLayerId: l.project.activeLayerId,
          dimensions: [0.4, 0.4, 0.4],
          transform: { position: [0, 0, 0.75], rotation: [0, 0, 0], scale: [1, 1, 1] },
        }),
        plain = prepareStamp(l.active.layer, d);
      assert(plain.indices.length);
      m.uniform(1);
      assert.equal(prepareStamp(l.active.layer, d).indices.length, 0);
      m.uniform(0);
      for (const id of plain.indices) m.write(id, 0.5);
      const half = prepareStamp(l.active.layer, d);
      assert.equal(half.indices.length, plain.indices.length);
      for (let i = 0; i < half.indices.length; i++)
        assert.equal(half.after[i], m.blend(half.indices[i], plain.before[i], plain.after[i]));
    } finally {
      l.dispose();
    }
  });
for (const mode of ["non-elastic", "elastic", "rotate", "twist"])
  test(`${mode}: authoritative reconstruction protects voxels, cancellation and exact undo`, async () => {
    const l = make(),
      owner = {},
      v = l.active.volume,
      m = sculptMask(v);
    try {
      for (let z = 0; z < 33; z++)
        for (let y = 0; y < 33; y++)
          for (let x = 0; x < 33; x++) if (x < 17) m.write(v.index(x, y, z), 1);
      const before = v.values.slice(),
        maskBefore = entries(m),
        field = new RadialMoveField();
      field.capture(new Vector3(0, 0, 0.85), 0.3, 2, 1);
      field.configure(mode === "elastic" ? "elastic" : "non-elastic", 1);
      if (mode === "rotate" || mode === "twist") {
        field.interaction = mode;
        field.setRotation(new Vector3(0, 1, 0), 0.6);
      } else field.setDisplacement(new Vector3(0.08, 0, 0.05));
      l.beginPreview(owner);
      const abort = new AbortController();
      abort.abort();
      await assert.rejects(l.commitMove(owner, field, abort.signal));
      assert.deepEqual(v.values, before);
      assert(await l.commitMove(owner, field, new AbortController().signal));
      l.endPreview(owner);
      const next = l.active.volume;
      let changed = 0;
      for (let i = 0; i < before.length; i++) {
        if (m.read(i) === 1) assert.equal(next.values[i], before[i]);
        else if (next.values[i] !== before[i]) changed++;
      }
      assert(changed > 0);
      assert.deepEqual(entries(sculptMask(next)), maskBefore);
      l.undo();
      const restored = l.active.volume,
        offset = v.latticeMin.map((a, i) => a - restored.latticeMin[i]);
      for (let z = 0; z < 33; z++)
        for (let y = 0; y < 33; y++)
          for (let x = 0; x < 33; x++)
            assert.equal(
              restored.readVoxel(restored.index(x + offset[0], y + offset[1], z + offset[2])),
              before[v.index(x, y, z)],
            );
      l.undo(true);
      assert.deepEqual(entries(sculptMask(l.active.volume)), maskBefore);
    } finally {
      l.endPreview(owner);
      l.dispose();
    }
  });
test("new mask revision cancels stale asynchronous reconstruction before publication", async () => {
  const l = make(),
    owner = {},
    field = new RadialMoveField();
  try {
    field.capture(new Vector3(0, 0, 0.85), 0.3, 2, 1);
    field.setDisplacement(new Vector3(0.1, 0, 0.1));
    l.beginPreview(owner);
    const before = l.active.volume.values.slice(),
      job = l.commitMove(owner, field, new AbortController().signal);
    assert.throws(() => l.maskOperation("all"), /preview|reconstruction/);
    sculptMask(l.active.volume).write(10, 1);
    await assert.rejects(job, /cancelled/);
    assert.deepEqual(l.active.volume.values, before);
    assert.equal(sculptMask(l.active.volume).read(10), 1);
  } finally {
    l.endPreview(owner);
    l.dispose();
  }
});
for (const n of [64, 128, 192])
  test(`${n}³ native v24 masks round trip; old project remains unmasked`, () => {
    const l = make(n);
    try {
      const old = saveSculptProject(l.project);
      assert(sculptMask(openSculptProject(old).activeLayer.volume).empty);
      paint(l);
      const m = sculptMask(l.active.volume),
        raw = saveSculptProject(l.project);
      assert.equal(new DataView(raw).getUint32(8, true), 24);
      assert(raw.byteLength - old.byteLength < n ** 3 * 0.1);
      assert.deepEqual(entries(sculptMask(openSculptProject(raw).activeLayer.volume)), entries(m));
      l.maskOperation("all");
      const all = saveSculptProject(l.project);
      assert(all.byteLength - old.byteLength < 1024);
      assert.equal(sculptMask(openSculptProject(all).activeLayer.volume).read(0), 1);
    } finally {
      l.dispose();
    }
  });
test("invalid mask payload truncation, NaN, out of range, duplicate and invalid offsets reject", () => {
  const l = make();
  try {
    paint(l);
    const data = saveSculptProject(l.project),
      view = new DataView(data),
      length = view.getUint32(12, true),
      start = 16 + length + l.active.volume.values.byteLength;
    for (const value of [NaN, -0.1, 1.1]) {
      const bad = data.slice(0);
      new DataView(bad).setFloat32(start + 4, value, true);
      assert.throws(() => openSculptProject(bad), /mask/);
    }
    const duplicate = data.slice(0);
    new DataView(duplicate).setUint32(
      start + 8,
      new DataView(duplicate).getUint32(start, true),
      true,
    );
    assert.throws(() => openSculptProject(duplicate), /mask/);
    assert.throws(() => openSculptProject(data.slice(0, -1)), /mask/);
  } finally {
    l.dispose();
  }
});
test("actual recovery worker preserves masks with source buffers intact", async () => {
  const old = globalThis.Worker;
  globalThis.Worker = RecoveryBrowserWorker;
  const l = make();
  try {
    paint(l);
    const raw = saveSculptProject(l.project),
      result = await encodeRecovery(
        l,
        settings,
        undefined,
        undefined,
        new AbortController().signal,
        () => true,
      );
    assert.deepEqual(result.data, raw);
    assert.deepEqual(
      entries(sculptMask(openSculptProject(result.data).activeLayer.volume)),
      entries(sculptMask(l.active.volume)),
    );
    assert.equal(RecoveryBrowserWorker.active, 0);
    assert.equal(l.backgroundBytes, 0);
  } finally {
    l.dispose();
    globalThis.Worker = old;
  }
});
test("overlay updates existing attributes without remeshing, visibility changes shader only; all material styles", () => {
  const l = make();
  try {
    const runtime = l.active,
      geometry = runtime.surface.group.children.map((m) => m.geometry),
      revision = runtime.surface.revision;
    paint(l);
    l.updateMaskOverlays(Infinity);
    assert.equal(runtime.surface.revision, revision);
    assert.deepEqual(
      runtime.surface.group.children.map((m) => m.geometry),
      geometry,
    );
    assert(geometry.some((g) => g.getAttribute("sculptMaskWeight").array.some((v) => v > 0)));
    const shader = {
      uniforms: {},
      vertexShader: "#include <common>\n#include <begin_vertex>",
      fragmentShader: "#include <common>\n#include <opaque_fragment>",
    };
    runtime.material.onBeforeCompile(shader, {});
    assert(shader.fragmentShader.includes("mix(outgoingLight"));
    assert.equal(shader.uniforms.maskOverlayEnabled.value, 1);
    l.maskOverlayVisible = false;
    l.updateMaskOverlays(Infinity);
    assert.equal(shader.uniforms.maskOverlayEnabled.value, 0);
    assert.equal(runtime.mesher.pendingChunks, 0);
  } finally {
    l.dispose();
  }
});
test("VR mask shortcut preserves nine radial tools and Move submenu; contextual mask operations are routed", () => {
  const { l, tools } = fixture(),
    menu = new XRMenuModel(tools);
  try {
    menu.setRequest("tool-wheel");
    const content = menu.content();
    assert.equal(VR_WHEEL_TOOLS.length, 9);
    assert(content.buttons.some((b) => b.id === "tool:mask"));
    menu.activate("tool:mask");
    assert.equal(menu.page, "tool-wheel");
    menu.activate("options");
    assert.equal(tools.active, "mask");
    assert.equal(menu.page, "tool-options");
    assert.deepEqual(
      tools
        .options()
        .slice(0, 3)
        .map((o) => o.id),
      ["mask-invert", "mask-clear", "mask-all"],
    );
    assert.deepEqual(
      menu
        .content()
        .buttons.filter((b) => b.id.startsWith("mask-"))
        .map((b) => b.id),
      ["mask-invert", "mask-clear", "mask-all"],
    );
    assert(tools.options().some((o) => o.id === "mask-mode"));
    tools.adjust("mask-mode", 1);
    assert.equal(tools.port.settings().mode, "mask-erase");
    tools.maskAction("mask-all");
    assert.equal(sculptMask(l.active.volume).read(0), 1);
    tools.maskAction("mask-clear");
    assert(sculptMask(l.active.volume).empty);
    tools.selectMoveGroup();
    assert.equal(tools.active, "move");
  } finally {
    l.dispose();
  }
});
for (const steady of [0, 75])
  test(`actual Tool trigger paints one mask stroke with Steady ${steady}, radius and tracking cancellation`, () => {
    const { l, tools } = fixture(),
      root = new Group(),
      stroke = new XRClayStroke(() => l, tools, root),
      tool = {
        role: "tool",
        connectionId: 1,
        connected: true,
        tracked: true,
        gripTracked: true,
        buttons: { trigger: { pressed: false, justPressed: false, rawValue: 0 } },
      },
      pose = new Matrix4().makeTranslation(0, 0, 0.8 + CLAY_TIP_REACH_METRES),
      before = l.active.volume.values.slice();
    try {
      tools.select("mask");
      tools.path.steady = steady;
      stroke.update(tool, pose, 0, true);
      Object.assign(tool.buttons.trigger, { pressed: true, justPressed: true, rawValue: 1 });
      stroke.update(tool, pose, 16, true);
      assert(stroke.active);
      assert.equal(stroke.liveSizing, "clay-radius");
      assert(tools.setLiveClayRadius(0.3));
      tool.buttons.trigger.justPressed = false;
      for (let i = 2; i < 8; i++) stroke.update(tool, pose, i * 16, true);
      Object.assign(tool.buttons.trigger, { pressed: false, justPressed: false, rawValue: 0 });
      stroke.update(tool, pose, 128, true);
      for (let i = 9; i < 100 && stroke.active; i++) stroke.update(tool, pose, i * 16, true);
      assert(!stroke.active);
      assert.equal(l.undoCount, 1);
      assert(sculptMask(l.active.volume).sample({ x: 0, y: 0, z: 0.8 }) > 0);
      assert.deepEqual(l.active.volume.values, before);
      const saved = entries(sculptMask(l.active.volume));
      Object.assign(tool.buttons.trigger, { pressed: true, justPressed: true, rawValue: 1 });
      stroke.update(tool, pose, 200, true);
      tool.tracked = false;
      stroke.update(tool, pose, 216, true);
      assert(!stroke.active);
      assert.deepEqual(entries(sculptMask(l.active.volume)), saved);
    } finally {
      stroke.dispose();
      l.dispose();
    }
  });
test("GLB bytes exclude overlay and masks", async () => {
  const previous = globalThis.FileReader;
  globalThis.FileReader = class {
    readAsArrayBuffer(blob) {
      blob.arrayBuffer().then((result) => {
        this.result = result;
        this.onloadend?.();
      });
    }
  };
  const l = make();
  try {
    const before = await encodeExport(l.exportSources("visible"), "fast", 256 * 1024 ** 2);
    paint(l);
    l.updateMaskOverlays(Infinity);
    const after = await encodeExport(l.exportSources("visible"), "fast", 256 * 1024 ** 2);
    assert.deepEqual(after.data, before.data);
  } finally {
    l.dispose();
    globalThis.FileReader = previous;
  }
});
test("mask history is bounded across repeated global operations and resources dispose", () => {
  const l = make();
  try {
    for (let i = 0; i < 130; i++) l.maskOperation(i % 2 ? "clear" : "all");
    assert(l.undoCount <= 100);
    assert(l.trackedBytes < 256 * 1024 ** 2);
  } finally {
    l.dispose();
  }
  assert.equal(l.group.children.length, 0);
});
test("mirrored applicators overlap once on the symmetry plane", () => {
  const a = new SDFVolume(33),
    b = new SDFVolume(33),
    point = { x: 0, y: 0, z: 0.8 };
  a.brush(point, 0.3, "mask", 0.25);
  b.brush(point, 0.3, "mask", 0.25, undefined, 0, false, 1, undefined, {
    enabled: true,
    axis: "x",
    offset: 0,
  });
  assert.deepEqual(entries(sculptMask(a)), entries(sculptMask(b)));
});
test("procedural tube selection cannot silently bake, while explicit Bake creates an unmasked sculpt source", async () => {
  const { l, tools } = fixture();
  try {
    const tube = await l.regenerateTube({
      kind: "tube",
      closed: false,
      interpolation: "linear",
      points: [
        { id: "a", position: [-0.4, 0, 0], radius: 0.15 },
        { id: "b", position: [0.4, 0, 0], radius: 0.15 },
      ],
    });
    const source = JSON.stringify(tube.procedural),
      volume = tube.volume,
      count = l.project.layerStack.layers.length;
    tools.select("mask");
    assert.equal(tube.volume, volume);
    assert.equal(l.project.layerStack.layers.length, count);
    assert.equal(JSON.stringify(tube.procedural), source);
    assert.throws(() => l.beginStroke(true), /Bake/);
    assert.throws(() => l.maskOperation("all"), /Bake/);
    await l.bake({
      name: "Editable tube",
      resolution: 33,
      hideSources: false,
      sourceIds: [tube.id],
    });
    assert(!l.active.layer.procedural);
    assert(sculptMask(l.active.volume).empty);
    assert.equal(JSON.stringify(tube.procedural), source);
    paint(l, { x: 0, y: 0, z: 0 });
    assert(!sculptMask(l.active.volume).empty);
  } finally {
    l.dispose();
  }
});
test("Boolean Bake ignores masks and preserves original layer masks", async () => {
  const l = make();
  try {
    paint(l);
    const original = l.active.layer,
      saved = entries(sculptMask(original.volume));
    await l.bake({ name: "Baked result", resolution: 64, hideSources: true });
    assert(sculptMask(l.active.volume).empty);
    assert.deepEqual(entries(sculptMask(original.volume)), saved);
    l.undo();
    assert.deepEqual(entries(sculptMask(l.active.volume)), saved);
  } finally {
    l.dispose();
  }
});
test("mask painting yields bounded kernel batches and cancellation restores partial publication", () => {
  const l = make(128),
    session = new ClayStrokeSession(() => l),
    path = new ClayPathControls();
  try {
    session.begin({ ...settings, mode: "mask" }, path, 0);
    session.sample({ x: 0, y: 0, z: 0.8 }, 16);
    assert.equal(l.undoCount, 0);
    assert(l.drawing);
    session.cancel();
    assert(sculptMask(l.active.volume).empty);
    assert.equal(l.undoCount, 0);
    const work = l.active.volume.brushSteps({ x: 0, y: 0, z: 0.8 }, 0.5, "mask", 0.2);
    let yields = 0;
    while (!work.next().done) yields++;
    assert(yields > 100);
    assert.equal(l.active.mesher.pendingChunks, 0);
  } finally {
    session.cancel();
    l.dispose();
  }
});
test("mask overlay starts without dense vertex attributes and masked Move uses up-to-date protection weights", async () => {
  const { MoveMeshPreview } = await import("../work/test-build/move-mesh-preview.mjs"),
    l = make(),
    preview = new MoveMeshPreview();
  try {
    l.updateMaskOverlays(Infinity);
    assert(
      l.active.surface.group.children.every((m) => !m.geometry.getAttribute("sculptMaskWeight")),
    );
    sculptMask(l.active.volume).uniform(1);
    preview.begin(l.active.surface.group, new Vector3(0, 0, 0.85), 0.3, 2, 1, Infinity);
    assert(
      l.active.surface.group.children.some((m) =>
        m.geometry.getAttribute("sculptMaskWeight")?.array.every((v) => v === 1),
      ),
    );
    preview.cancel();
  } finally {
    preview.dispose();
    l.dispose();
  }
});
test("empty clear is a no-op preserving redo and repeated mask pages are reclaimed", () => {
  const l = make();
  try {
    paint(l);
    l.undo();
    l.maskOperation("clear");
    assert.equal(l.redoCount, 1);
    const m = sculptMask(l.active.volume);
    m.write(10, 0.5);
    m.write(10, 0);
    m.snapshot();
    assert(m.empty);
    assert.equal(m.memoryBytes, 0);
  } finally {
    l.dispose();
  }
});
test("double inversion is exact, inverted mask payload remains portable, clear refreshes Move weights immediately", async () => {
  const { MoveMeshPreview } = await import("../work/test-build/move-mesh-preview.mjs"),
    l = make(),
    preview = new MoveMeshPreview();
  try {
    paint(l);
    const m = sculptMask(l.active.volume),
      before = entries(m);
    l.maskOperation("invert");
    const raw = saveSculptProject(l.project);
    assert.deepEqual(entries(sculptMask(openSculptProject(raw).activeLayer.volume)), entries(m));
    l.maskOperation("invert");
    assert.deepEqual(entries(m), before);
    l.updateMaskOverlays(Infinity);
    l.maskOperation("clear");
    preview.begin(l.active.surface.group, new Vector3(0, 0, 0.85), 0.3, 2, 1, Infinity);
    for (const mesh of l.active.surface.group.children)
      if (mesh.geometry.getAttribute("sculptMaskWeight"))
        assert(mesh.geometry.getAttribute("sculptMaskWeight").array.every((v) => v === 0));
  } finally {
    preview.dispose();
    l.dispose();
  }
});
test("fully masked Move cannot create history or alter authoritative samples", async () => {
  const l = make(),
    owner = {},
    field = new RadialMoveField();
  try {
    sculptMask(l.active.volume).uniform(1);
    const before = l.active.volume.values.slice(),
      original = l.active.volume;
    field.capture(new Vector3(0, 0, 0.85), 0.3, 2, 1);
    field.setDisplacement(new Vector3(0.1, 0, 0.1));
    l.beginPreview(owner);
    assert.equal(await l.commitMove(owner, field, new AbortController().signal), false);
    assert.equal(l.active.volume, original);
    assert.deepEqual(original.values, before);
    assert.equal(l.undoCount, 0);
  } finally {
    l.endPreview(owner);
    l.dispose();
  }
});
test("dirty mask overlay updates only intersecting chunks and budgeted completion agrees with authoritative samples", () => {
  const l = make(64);
  try {
    l.updateMaskOverlays(Infinity);
    paint(l);
    for (let i = 0; i < 100; i++) l.updateMaskOverlays(0.2);
    const mask = sculptMask(l.active.volume),
      meshes = l.active.surface.group.children;
    assert(meshes.some((m) => !m.geometry.getAttribute("sculptMaskWeight")));
    for (const mesh of meshes) {
      const weight = mesh.geometry.getAttribute("sculptMaskWeight");
      if (!weight) continue;
      const p = mesh.geometry.getAttribute("position");
      for (let i = 0; i < p.count; i++)
        assert.equal(
          weight.getX(i),
          Math.fround(mask.sample({ x: p.getX(i), y: p.getY(i), z: p.getZ(i) })),
        );
    }
  } finally {
    l.dispose();
  }
});
test("v6 multi-layer masks coexist with lighting and reference assets in native and actual recovery worker", async () => {
  const { createReference } = await import("../work/test-build/reference-images.mjs"),
    { defaultLighting } = await import("../work/test-build/lighting.mjs"),
    l = make(),
    previous = globalThis.Worker;
  globalThis.Worker = RecoveryBrowserWorker;
  try {
    paint(l);
    const first = l.active.layer,
      firstMask = entries(sculptMask(first.volume)),
      second = l.create(64);
    l.maskOperation("all");
    const bytes = new Uint8Array(
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVQIHWP4z8Dwn4GBgQEADfkB/VCm7xQAAAAASUVORK5CYII=",
        "base64",
      ),
    );
    l.display.references = [createReference(bytes, "Mask reference.png", "mask-ref")];
    l.display.lighting = defaultLighting();
    l.display.lighting.enabled = true;
    const display = l.display.snapshot(l.project.id, l.project.layerStack.layers),
      raw = saveSculptProject(l.project, display),
      loaded = openSculptProject(raw);
    assert.deepEqual(entries(sculptMask(loaded.layerStack.get(first.id).volume)), firstMask);
    assert.equal(sculptMask(loaded.layerStack.get(second.id).volume).read(0), 1);
    assert.deepEqual(loaded.displayPreferences.references, l.display.references);
    assert.deepEqual(loaded.displayPreferences.lighting, l.display.lighting);
    const recovery = await encodeRecovery(
      l,
      settings,
      display,
      undefined,
      new AbortController().signal,
      () => true,
    );
    assert.deepEqual(recovery.data, raw);
  } finally {
    l.dispose();
    globalThis.Worker = previous;
  }
});
