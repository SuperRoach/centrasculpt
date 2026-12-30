import assert from "node:assert/strict";
import test from "node:test";
import { Color, Group, Matrix4, Vector3 } from "three";
import { RecoveryBrowserWorker } from "../scripts/fixtures/node-recovery-worker.mjs";
import { prepareDenseGrowth } from "../work/test-build/dense-growth.mjs";
import { EditorToolState, VR_WHEEL_TOOLS } from "../work/test-build/editor-tool-state.mjs";
import { encodeExport } from "../work/test-build/glb-export.mjs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { RadialMoveField } from "../work/test-build/move-field.mjs";
import { openSculptProject, saveSculptProject } from "../work/test-build/project.mjs";
import { encodeRecovery } from "../work/test-build/recovery-client.mjs";
import { resampleVolume } from "../work/test-build/resolution.mjs";
import { sculptMask } from "../work/test-build/sculpt-mask.mjs";
import { PAINT_SWATCHES, sculptPaint } from "../work/test-build/sculpt-paint.mjs";
import { SDFVolume } from "../work/test-build/sdf.mjs";
import { ShapePreviewModel } from "../work/test-build/shape-preview.mjs";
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
const point = { x: 0, y: 0, z: 0.8 };
const entries = (p) => p.channels.map((c) => [...c.entries()]);
const dab = (v, p = point, colour = "#ff0000", opacity = 0.5, hardness = 0.3, mirror) => {
  const paint = sculptPaint(v);
  paint.colour = colour;
  for (const _ of paint.brush(p, 0.3, opacity, hardness, false, mirror)) {
  }
};
const stroke = (l, p = point, mode = "paint") => {
  l.beginStroke("paint");
  for (let i = 0; i < 4; i++) l.applyStrokeLocal(p, 0.3, mode, 0.6, 0.05, 0.3);
  l.finishStroke();
};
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
for (const n of [64, 128, 192])
  test(`${n} paint locality, sparse storage, continuous remesh colours and native v24`, () => {
    const l = make(n);
    try {
      const v = l.active.volume,
        p = sculptPaint(v),
        before = v.values.slice(),
        revision = l.active.surface.revision;
      assert.equal(p.memoryBytes, 0);
      stroke(l, { x: 0, y: 0, z: 0.85 });
      assert.deepEqual(v.values, before);
      assert(p.channels[3].sample({ x: 0, y: 0, z: 0.85 }) > 0.5);
      assert.equal(p.channels[3].sample({ x: 0, y: 0, z: -0.8 }), 0);
      assert(p.memoryBytes < n ** 3 * 4);
      l.updateMaskOverlays(Infinity);
      assert.equal(l.active.surface.revision, revision);
      const colour = p.sample({ x: 0, y: 0, z: 0.85 }, new Color("#afbd94"), new Color());
      assert(colour.r > colour.g);
      l.active.mesher.invalidate();
      l.active.rebuild();
      l.updateMaskOverlays(Infinity);
      assert(
        l.active.surface.group.children.some((m) =>
          m.geometry.getAttribute("color").array.some((v, i) => i % 3 === 0 && v > 0.5),
        ),
      );
      const data = saveSculptProject(l.project);
      assert.equal(new DataView(data).getUint32(8, true), 24);
      assert.deepEqual(
        entries(sculptPaint(openSculptProject(data).activeLayer.volume)),
        entries(p),
      );
    } finally {
      l.dispose();
    }
  });
test("linear RGB opacity and colour blending; harder falloff; symmetric overlap applied once", () => {
  const a = new SDFVolume(65),
    b = new SDFVolume(65),
    c = new SDFVolume(65),
    p = point,
    id = a.index(32, 32, 48);
  dab(a, p, "#ff0000", 0.5);
  const paint = sculptPaint(a);
  assert.equal(paint.channels[0].read(id), 0.5);
  assert.equal(paint.channels[3].read(id), 0.5);
  dab(a, p, "#0000ff", 0.5);
  assert.equal(paint.channels[0].read(id), 0.25);
  assert.equal(paint.channels[2].read(id), 0.5);
  assert.equal(paint.channels[3].read(id), 0.75);
  dab(b, p, "#ff0000", 0.5, 0);
  dab(c, p, "#ff0000", 0.5, 0, { enabled: true, axis: "x", offset: 0 });
  assert.deepEqual(entries(sculptPaint(b)), entries(sculptPaint(c)));
  const soft = sculptPaint(b).channels[3].sample({ x: 0.15, y: 0, z: 0.8 });
  const hard = new SDFVolume(65);
  dab(hard, p, "#ff0000", 0.5, 1);
  assert(sculptPaint(hard).channels[3].sample({ x: 0.15, y: 0, z: 0.8 }) > soft);
});
test("full mask protects colour, partial mask blends and brush cannot alter distances", () => {
  const a = new SDFVolume(65),
    b = new SDFVolume(65);
  sculptMask(a).uniform(1);
  dab(a);
  assert(sculptPaint(a).empty);
  const id = b.index(32, 32, 48);
  sculptMask(b).write(id, 0.5);
  dab(b);
  assert.equal(sculptPaint(b).channels[3].read(id), 0.25);
});
test("COW snapshots, duplicate independence, erase, cancellation and interleaved history", () => {
  const l = make();
  try {
    stroke(l);
    const v = l.active.volume,
      saved = entries(sculptPaint(v)),
      snapshot = sculptPaint(v).snapshot();
    assert.equal(l.undoCount, 1);
    l.beginStroke("paint");
    l.applyStrokeLocal(point, 0.3, "paint-erase", 1, 0.1, 0);
    l.cancelStroke();
    assert.deepEqual(entries(sculptPaint(v)), saved);
    stroke(l, point, "paint-erase");
    assert.notDeepEqual(entries(sculptPaint(v)), saved);
    l.undo();
    assert.deepEqual(entries(sculptPaint(v)), saved);
    l.beginStroke();
    l.applyStrokeLocal(point, 0.25, "add", 0.5, 0.05, 0);
    l.finishStroke();
    l.undo();
    assert.deepEqual(entries(sculptPaint(v)), saved);
    assert.equal(l.redoCount, 1);
    l.clearPaint();
    assert(sculptPaint(v).empty);
    assert.equal(l.redoCount, 0);
    l.undo();
    assert.deepEqual(entries(sculptPaint(v)), saved);
    const copy = l.duplicate(l.active.layer.id);
    sculptPaint(copy.volume).clear();
    assert.deepEqual(entries(sculptPaint(v)), saved);
    const held = sculptPaint(v).channels[3].snapshot();
    sculptPaint(v).restore(snapshot);
    assert.equal(held.pages.size, snapshot[3].pages.size);
  } finally {
    l.dispose();
  }
});
for (const mode of ["add", "subtract", "smooth", "flatten", "inflate", "pinch", "crease", "scrape"])
  test(`${mode} retains volume-local paint through geometry edits`, () => {
    const l = make();
    try {
      stroke(l);
      const p = entries(sculptPaint(l.active.volume));
      l.beginStroke();
      l.applyStrokeLocal(point, 0.3, mode, 0.5, 0.05, 0.4);
      l.finishStroke();
      l.updateMaskOverlays(Infinity);
      assert.deepEqual(entries(sculptPaint(l.active.volume)), p);
      assert.equal(l.active.mesher.pendingChunks, 0);
    } finally {
      l.dispose();
    }
  });
test("expanded negative lattice copies paint exactly; sparse VolumeStore adapter supported", () => {
  const a = new SDFVolume(33);
  dab(a);
  const p = sculptPaint(a).sample(point, new Color(), new Color()).toArray(),
    b = prepareDenseGrowth(a, { min: [-2, -0.3, 0.3], max: [-0.5, 0.3, 1] }).volume;
  assert.deepEqual(sculptPaint(b).sample(point, new Color(), new Color()).toArray(), p);
  assert(b.latticeMin.some((n) => n < 0));
  const sparse = new Proxy(a, {
    get: (t, k) =>
      k === "getDenseView" ? () => undefined : typeof t[k] === "function" ? t[k].bind(t) : t[k],
  });
  dab(sparse);
  assert.deepEqual(entries(sculptPaint(sparse)), entries(sculptPaint(a)));
});
test("trilinear colour is identical at shared chunk vertices after local refresh", () => {
  const l = make(64);
  try {
    stroke(l);
    l.updateMaskOverlays(Infinity);
    const values = new Map();
    let shared = 0;
    for (const m of l.active.surface.group.children) {
      const p = m.geometry.getAttribute("position"),
        c = m.geometry.getAttribute("color");
      for (let i = 0; i < p.count; i++) {
        const key = [p.getX(i), p.getY(i), p.getZ(i)].join(),
          rgb = [c.getX(i), c.getY(i), c.getZ(i)];
        if (values.has(key)) {
          assert.deepEqual(rgb, values.get(key));
          shared++;
        } else values.set(key, rgb);
      }
    }
    assert(shared > 100);
  } finally {
    l.dispose();
  }
});
for (const mode of ["non-elastic", "elastic", "rotate", "twist"])
  test(`${mode} transports painted samples, undo/redo and native persistence`, async () => {
    const l = make(),
      owner = {},
      field = new RadialMoveField();
    try {
      stroke(l);
      const original = entries(sculptPaint(l.active.volume));
      field.capture(new Vector3(0, 0, 0.8), 0.4, 2, 1);
      field.configure(mode === "elastic" ? "elastic" : "non-elastic", 1);
      if (mode === "rotate" || mode === "twist") {
        field.interaction = mode;
        field.setRotation(new Vector3(0, 1, 0), 0.6);
      } else field.setDisplacement(new Vector3(0.15, 0, 0.07));
      l.beginPreview(owner);
      assert(await l.commitMove(owner, field, new AbortController().signal));
      l.endPreview(owner);
      const moved = entries(sculptPaint(l.active.volume));
      assert.notDeepEqual(moved, original);
      assert(moved[3].length > 0);
      l.undo();
      assert.deepEqual(entries(sculptPaint(l.active.volume)), original);
      l.undo(true);
      assert.deepEqual(entries(sculptPaint(l.active.volume)), moved);
      assert.deepEqual(
        entries(sculptPaint(openSculptProject(saveSculptProject(l.project)).activeLayer.volume)),
        moved,
      );
    } finally {
      l.endPreview(owner);
      l.dispose();
    }
  });
test("new paint revision rejects stale Move work before publication", async () => {
  const l = make(),
    owner = {},
    field = new RadialMoveField();
  try {
    stroke(l);
    const source = l.active.volume;
    field.capture(new Vector3(0, 0, 0.8), 0.4, 2, 1);
    field.setDisplacement(new Vector3(0.1, 0, 0));
    l.beginPreview(owner);
    const job = l.commitMove(owner, field, new AbortController().signal);
    dab(source);
    await assert.rejects(job, /cancelled/);
    assert.equal(l.active.volume, source);
  } finally {
    l.endPreview(owner);
    l.dispose();
  }
});
test("legacy layer colour preferences and display styles never discard paint", () => {
  const l = make();
  try {
    const legacy = saveSculptProject(l.project);
    assert(sculptPaint(openSculptProject(legacy).activeLayer.volume).empty);
    stroke(l);
    const data = entries(sculptPaint(l.active.volume));
    for (const style of ["normal", "matte", "glossy"]) {
      l.display.renderStyle = style;
      l.syncPresentation();
      l.updateMaskOverlays(Infinity);
      assert.equal(l.active.material.vertexColors, true);
      assert.deepEqual(entries(sculptPaint(l.active.volume)), data);
    }
    const resized = resampleVolume(l.active.volume, 64);
    assert(sculptPaint(resized).channels[3].sample(point) > 0.4);
  } finally {
    l.dispose();
  }
});
test("malformed native paint channels reject NaN, out-of-range, duplicate, truncation", () => {
  const l = make();
  try {
    stroke(l);
    const data = saveSculptProject(l.project),
      view = new DataView(data),
      start = 16 + view.getUint32(12, true) + l.active.volume.values.byteLength;
    for (const value of [NaN, -0.1, 1.1]) {
      const bad = data.slice(0);
      new DataView(bad).setFloat32(start + 4, value, true);
      assert.throws(() => openSculptProject(bad), /paint/);
    }
    const bad = data.slice(0);
    new DataView(bad).setUint32(start + 8, view.getUint32(start, true), true);
    assert.throws(() => openSculptProject(bad), /paint/);
    assert.throws(() => openSculptProject(data.slice(0, -1)), /paint/);
  } finally {
    l.dispose();
  }
});
test("actual recovery worker retains paint and does not detach source pages", async () => {
  const old = globalThis.Worker;
  globalThis.Worker = RecoveryBrowserWorker;
  const l = make();
  try {
    stroke(l);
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
      entries(sculptPaint(openSculptProject(result.data).activeLayer.volume)),
      entries(sculptPaint(l.active.volume)),
    );
  } finally {
    l.dispose();
    globalThis.Worker = old;
  }
});
const glbJson = (data) => {
  const v = new DataView(data);
  return JSON.parse(new TextDecoder().decode(new Uint8Array(data, 20, v.getUint32(12, true))));
};
for (const scope of ["separate", "composite"])
  for (const quality of ["fast", "standard", "high"])
    test(`${scope} ${quality} GLB includes real linear COLOR_0 attributes and white material`, async () => {
      const old = globalThis.FileReader;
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
        stroke(l);
        if (scope === "composite") await l.composite.flush();
        const result = await encodeExport(
            scope === "composite" ? l.composite.exportSources() : l.exportSources(),
            quality,
            256 * 1024 ** 2,
          ),
          json = glbJson(result.data),
          primitive = json.meshes[0].primitives[0];
        assert.notEqual(primitive.attributes.COLOR_0, undefined);
        assert.deepEqual(
          json.materials[0].pbrMetallicRoughness.baseColorFactor ?? [1, 1, 1, 1],
          [1, 1, 1, 1],
        );
        const accessor = json.accessors[primitive.attributes.COLOR_0],
          buffer = json.bufferViews[accessor.bufferView],
          view = new DataView(result.data),
          binary = 20 + view.getUint32(12, true) + 8,
          values = new Float32Array(
            result.data,
            binary + (buffer.byteOffset ?? 0) + (accessor.byteOffset ?? 0),
            accessor.count * 3,
          );
        assert(values.some((v) => v > 0.7));
        assert(values.some((v) => v < 0.2));
        assert.equal(result.stats[0].planarRemoved, 0);
      } finally {
        l.dispose();
        globalThis.FileReader = old;
      }
    });
test("Boolean export and explicit Bake sample winning source colours and keep original data", async () => {
  const l = make();
  try {
    stroke(l);
    const source = l.active.layer,
      saved = entries(sculptPaint(source.volume));
    await l.composite.flush();
    assert(l.composite.exportSources()[0].chunks.some((c) => c.colours?.some((v) => v > 0.6)));
    await l.bake({ name: "Paint bake", resolution: 64, hideSources: true });
    assert(!sculptPaint(l.active.volume).empty);
    assert.deepEqual(entries(sculptPaint(source.volume)), saved);
    l.undo();
    assert.deepEqual(entries(sculptPaint(l.active.volume)), saved);
  } finally {
    l.dispose();
  }
});
test("Paint menu has real swatches, one-action reset, nine radial tools and no accidental geometry", () => {
  const { l, tools } = fixture(),
    menu = new XRMenuModel(tools);
  try {
    const source = l.active.volume.values.slice();
    menu.setRequest("tool-wheel");
    menu.activate("tool:paint");
    assert.equal(menu.page, "tool-wheel");
    menu.activate("options");
    assert.equal(tools.active, "paint");
    assert.equal(VR_WHEEL_TOOLS.length, 9);
    assert.equal(menu.content().buttons.filter((b) => b.id.startsWith("paint-swatch:")).length, 10);
    menu.activate(`paint-swatch:${PAINT_SWATCHES[2]}`);
    assert.equal(l.paintColour, PAINT_SWATCHES[2]);
    tools.setPaintColour("#42c9a5");
    assert.equal(tools.options().find((o) => o.id === "paint-colour").value, "#42c9a5");
    assert.equal(l.undoCount, 0);
    assert.deepEqual(l.active.volume.values, source);
    stroke(l);
    menu.activate("paint-clear");
    assert(sculptPaint(l.active.volume).empty);
    l.undo();
    assert(!sculptPaint(l.active.volume).empty);
  } finally {
    l.dispose();
  }
});
for (const steady of [0, 75])
  test(`Tool trigger Paint, radius, release and tracking cancellation with Steady ${steady}`, () => {
    const { l, tools } = fixture(),
      root = new Group(),
      tool = {
        role: "tool",
        connectionId: 1,
        connected: true,
        tracked: true,
        gripTracked: true,
        buttons: { trigger: { pressed: false, justPressed: false, rawValue: 0 } },
      },
      pose = new Matrix4().makeTranslation(0, 0, 1.2),
      strokeTool = new XRClayStroke(() => l, tools, root);
    try {
      tools.select("paint");
      tools.path.steady = steady;
      strokeTool.update(tool, pose, 0, true);
      Object.assign(tool.buttons.trigger, { pressed: true, justPressed: true, rawValue: 1 });
      strokeTool.update(tool, pose, 16, true);
      assert(strokeTool.active);
      assert(tools.setLiveClayRadius(0.3));
      tool.buttons.trigger.justPressed = false;
      for (let i = 2; i < 8; i++) strokeTool.update(tool, pose, i * 16, true);
      Object.assign(tool.buttons.trigger, { pressed: false, rawValue: 0 });
      for (let i = 8; i < 100 && strokeTool.active; i++)
        strokeTool.update(tool, pose, i * 16, true);
      assert.equal(l.undoCount, 1);
      assert(!sculptPaint(l.active.volume).empty);
      const saved = entries(sculptPaint(l.active.volume));
      Object.assign(tool.buttons.trigger, { pressed: true, justPressed: true, rawValue: 1 });
      strokeTool.update(tool, pose, 2000, true);
      tool.tracked = false;
      strokeTool.update(tool, pose, 2016, true);
      assert.deepEqual(entries(sculptPaint(l.active.volume)), saved);
    } finally {
      strokeTool.dispose();
      l.dispose();
    }
  });
test("paint history stress bounded and protected/procedural targets cannot be painted", async () => {
  const l = make();
  try {
    for (let i = 0; i < 110; i++) {
      stroke(l);
      l.clearPaint();
    }
    assert(l.undoCount <= 100);
    assert(l.trackedBytes < 32 * 1024 ** 2);
    for (const flag of ["visible", "locked"]) {
      l.setFlag(l.active.layer.id, flag, flag === "locked");
      assert.throws(() => l.beginStroke("paint"), /locked|hidden/);
      l.setFlag(l.active.layer.id, flag, flag === "visible");
    }
    await l.regenerateTube({
      kind: "tube",
      closed: false,
      interpolation: "linear",
      points: [
        { id: "a", position: [-0.4, 0, 0], radius: 0.15 },
        { id: "b", position: [0.4, 0, 0], radius: 0.15 },
      ],
    });
    assert.throws(() => l.beginStroke("paint"), /Bake/);
    assert(l.active.layer.procedural);
  } finally {
    l.dispose();
  }
});

import { MoveMeshPreview } from "../work/test-build/move-mesh-preview.mjs";
import { defineShape } from "../work/test-build/shapes.mjs";
import { transformMatrix } from "../work/test-build/transform.mjs";
import { XRAlternateTool } from "../work/test-build/xr-alternate-tool.mjs";
import { XRBrushSizing } from "../work/test-build/xr-brush-sizing.mjs";

test("paint transformed/grouped world mapping, reparent and asynchronous copy independence", async () => {
  const l = make(),
    reference = make();
  try {
    const a = l.active.layer,
      g = l.createGroup("Paint assembly");
    l.reparent(a.id, g);
    l.selectGroup(g);
    l.setActiveTransform({
      position: [0.4, 0.3, -0.2],
      rotation: [0.1, 0.4, 0.3],
      scale: [1.4, 1.4, 1.4],
    });
    l.select(a.id);
    const world = new Vector3(0, 0, 0.85).applyMatrix4(transformMatrix(a.transform));
    l.beginStroke("paint");
    l.applyStroke(world, 0.3 * 1.4, "paint", 0.6, 0.05, 0.3);
    l.finishStroke();
    reference.beginStroke("paint");
    reference.applyStrokeLocal({ x: 0, y: 0, z: 0.85 }, 0.3, "paint", 0.6, 0.05, 0.3);
    reference.finishStroke();
    const sample = sculptPaint(a.volume).channels[3].sample({ x: 0, y: 0, z: 0.85 });
    assert(
      Math.abs(
        sample - sculptPaint(reference.active.volume).channels[3].sample({ x: 0, y: 0, z: 0.85 }),
      ) < 1e-6,
    );
    const saved = entries(sculptPaint(a.volume));
    l.reparent(a.id, null);
    assert.deepEqual(entries(sculptPaint(a.volume)), saved);
    const b = await l.duplicateAsync(a.id);
    sculptPaint(b.volume).clear();
    assert.deepEqual(entries(sculptPaint(a.volume)), saved);
    const raw = saveSculptProject(l.project);
    assert.equal(new DataView(raw).getUint32(8, true), 24);
    const loaded = openSculptProject(raw);
    assert.deepEqual(
      loaded.layerStack.hierarchy.snapshot(),
      l.project.layerStack.hierarchy.snapshot(),
    );
    assert.deepEqual(entries(sculptPaint(loaded.layerStack.get(a.id).volume)), saved);
  } finally {
    l.dispose();
    reference.dispose();
  }
});
for (const operation of ["add", "subtract"])
  test(`Shape Stamp ${operation} leaves authoritative paint intact`, () => {
    const l = make();
    try {
      stroke(l);
      const before = entries(sculptPaint(l.active.volume));
      l.stampShape(
        defineShape({
          kind: "sphere",
          operation,
          targetLayerId: l.active.layer.id,
          dimensions: [0.4, 0.4, 0.4],
          transform: { position: [0, 0, 0.8], rotation: [0, 0, 0], scale: [1, 1, 1] },
        }),
      );
      assert.deepEqual(entries(sculptPaint(l.active.volume)), before);
      l.undo();
      assert.deepEqual(entries(sculptPaint(l.active.volume)), before);
    } finally {
      l.dispose();
    }
  });
test("actual Tool stick changes live paint radius but menu ownership blocks sizing", () => {
  const { l, tools } = fixture(),
    sizing = new XRBrushSizing(tools),
    tool = {
      role: "tool",
      connectionId: 1,
      connected: true,
      tracked: true,
      gripTracked: true,
      stick: { available: true, x: 0, y: 0 },
      buttons: { grip: { pressed: false, rawValue: 0 }, trigger: { pressed: true, rawValue: 1 } },
    };
  try {
    tools.select("paint");
    l.beginStroke("paint");
    sizing.update(tool, [tool], 0, true, true, false, "clay-radius");
    tool.stick.y = -1;
    const before = tools.brushRadius;
    assert(sizing.update(tool, [tool], 16, true, true, false, "clay-radius"));
    assert(tools.brushRadius > before);
    const current = tools.brushRadius;
    assert(!sizing.update(tool, [tool], 32, false, true, false, "clay-radius"));
    assert.equal(tools.brushRadius, current);
  } finally {
    l.cancelStroke();
    l.dispose();
  }
});
test("Support alternate toggles paint/erase and restores captured settings without a stroke", () => {
  const { l, tools } = fixture(),
    alternate = new XRAlternateTool(tools),
    support = {
      role: "support",
      connectionId: 2,
      connected: true,
      tracked: true,
      gripTracked: true,
      buttons: { trigger: { pressed: false, justPressed: false, rawValue: 0 } },
    },
    tool = { buttons: { trigger: { pressed: false, rawValue: 0 } } };
  try {
    tools.select("paint");
    const settings = { ...tools.port.settings() };
    alternate.update(support, tool, true, false);
    Object.assign(support.buttons.trigger, { pressed: true, justPressed: true, rawValue: 1 });
    alternate.update(support, tool, true, false);
    assert.equal(tools.port.settings().mode, "paint-erase");
    Object.assign(support.buttons.trigger, { pressed: false, justPressed: false, rawValue: 0 });
    alternate.update(support, tool, true, false);
    assert.deepEqual(tools.port.settings(), settings);
    assert.equal(l.undoCount, 0);
  } finally {
    alternate.cancel();
    l.dispose();
  }
});
test("Move preview material cache picks up paint added after an earlier unpainted preview", () => {
  const l = make(),
    preview = new MoveMeshPreview();
  try {
    preview.begin(l.active.surface.group, new Vector3(0, 0, 0.8), 0.4, 2, 1, Infinity);
    preview.cancel();
    stroke(l);
    l.updateMaskOverlays(Infinity);
    preview.begin(l.active.surface.group, new Vector3(0, 0, 0.8), 0.4, 2, 1, Infinity);
    assert(
      l.active.surface.group.children
        .filter((m) => m.material !== l.active.material)
        .every((m) => m.material.vertexColors),
    );
    preview.cancel();
  } finally {
    preview.dispose();
    l.dispose();
  }
});
test("source export revision guards reject newer paint even without remeshing", () => {
  const l = make();
  try {
    stroke(l);
    const sources = l.exportSources();
    assert(sources.every((s) => s.current()));
    stroke(l);
    assert(sources.every((s) => !s.current()));
  } finally {
    l.dispose();
  }
});

test("export admission omits paint buffers, and hidden selected sources are excluded", () => {
  const l = make();
  try {
    stroke(l);
    assert(
      l
        .exportSources("visible", false)
        .every((s) => s.chunks.every((c) => c.colours === undefined)),
    );
    assert(l.exportSources().some((s) => s.chunks.some((c) => c.colours)));
    l.setFlag(l.active.layer.id, "visible", false);
    assert.equal(l.exportSources("selected").length, 0);
  } finally {
    l.dispose();
  }
});

import { BufferAttribute, BufferGeometry, Mesh, MeshStandardMaterial } from "three";
import { PaintSurface, paintColours } from "../work/test-build/paint-surface.mjs";

test("budgeted paint refresh reaches chunk tails during continuous input and settles latest colours", () => {
  const v = new SDFVolume(65),
    g = new BufferGeometry(),
    material = new MeshStandardMaterial(),
    group = new Group(),
    surface = new PaintSurface();
  const positions = new Float32Array(512 * 3);
  for (let i = 0; i < 512; i++) positions.set([0, 0, 0.8], i * 3);
  g.setAttribute("position", new BufferAttribute(positions, 3));
  group.add(new Mesh(g, material));
  try {
    for (let frame = 0; frame < 4; frame++) {
      dab(v, point, "#ff0000", 0.1);
      surface.update(group, v, material, -Infinity);
    }
    const attr = g.getAttribute("color"),
      expected = paintColours(g, v, surface.base);
    assert(
      Math.abs(attr.getX(511) - expected[511 * 3]) < 1e-6,
      "tail updates while new paint keeps arriving",
    );
    dab(v, point, "#0000ff", 0.5);
    for (let frame = 0; frame < 12; frame++) surface.update(group, v, material, -Infinity);
    assert.deepEqual(
      attr.array,
      paintColours(g, v, surface.base),
      "all vertices settle to the latest paint after release",
    );
  } finally {
    g.dispose();
    material.dispose();
  }
});

for (const steady of [0, 75])
  test(`paint pointer miss pauses and resumes one undo transaction with Steady ${steady}`, () => {
    const { l, tools } = fixture(),
      root = new Group(),
      tool = {
        role: "tool",
        connectionId: 1,
        connected: true,
        tracked: true,
        gripTracked: true,
        buttons: { trigger: { pressed: false, justPressed: false, rawValue: 0 } },
      },
      pose = new Matrix4().makeTranslation(0, 0, 1.2),
      miss = new Matrix4().makeTranslation(3, 0, 1.2),
      interaction = new XRClayStroke(() => l, tools, root);
    try {
      tools.select("paint");
      tools.path.steady = steady;
      interaction.update(tool, pose, 0, true);
      Object.assign(tool.buttons.trigger, { pressed: true, justPressed: true, rawValue: 1 });
      interaction.update(tool, pose, 16, true);
      tool.buttons.trigger.justPressed = false;
      interaction.update(tool, pose, 32, true);
      for (let t = 48; t <= 1040; t += 16) interaction.update(tool, miss, t, true);
      assert(interaction.active);
      assert.equal(l.undoCount, 0);
      interaction.update(tool, pose, 1056, true);
      assert(interaction.active);
      Object.assign(tool.buttons.trigger, { pressed: false, rawValue: 0 });
      interaction.update(tool, miss, 1072, true);
      for (let t = 1088; t < 4000 && interaction.active; t += 16)
        interaction.update(tool, miss, t, true);
      assert(!interaction.active);
      assert.equal(l.undoCount, 1);
      assert(!sculptPaint(l.active.volume).empty);
      l.undo();
      assert(sculptPaint(l.active.volume).empty);
    } finally {
      interaction.dispose();
      l.dispose();
    }
  });

import { clayReplay, filterClayPath } from "../work/test-build/clay-path.mjs";

test("paint path gaps never interpolate across disconnected surface segments", () => {
  const path = [
    { x: -1, y: 0, z: 0, t: 0.02 },
    { x: -0.8, y: 0, z: 0, t: 0.04 },
    { x: 0.8, y: 0, z: 0, t: 0.06, breakBefore: true },
    { x: 1, y: 0, z: 0, t: 0.08 },
  ];
  for (const straight of [false, true])
    for (const steady of [0, 75]) {
      const replay = clayReplay(filterClayPath(path, steady, 0.2, straight));
      assert(replay.every((p) => Math.abs(p.x) >= 0.79));
      assert.equal(replay.filter((p) => p.breakBefore).length, 1);
    }
});

import { XRBrushPreview } from "../work/test-build/xr-brush-preview.mjs";

test("paint cursor uses a coloured surface ring and restores volume preview for clay", () => {
  const root = new Group(),
    preview = new XRBrushPreview(root),
    v = new SDFVolume(33);
  try {
    preview.show(root, point, 0.2);
    preview.mesh.material.color.set("#42c9a5");
    preview.showField(v, point, "paint");
    assert(!preview.mesh.visible);
    assert(preview.plane.visible);
    assert.equal(preview.plane.material.color.getHexString(), "42c9a5");
    preview.show(root, point, 0.2);
    assert(preview.mesh.visible);
    assert(!preview.plane.visible);
  } finally {
    preview.dispose();
  }
});

test("Paint cursor is absent while aiming and painting, visible only during sizing", () => {
  const { l, tools } = fixture(),
    root = new Group();
  let sizing = false;
  const interaction = new XRClayStroke(
      () => l,
      tools,
      root,
      () => {},
      () => {},
      () => sizing,
    ),
    pose = new Matrix4().makeTranslation(0, 0, 1.2),
    tool = {
      role: "tool",
      connectionId: 1,
      connected: true,
      tracked: true,
      gripTracked: true,
      buttons: { trigger: { pressed: false, justPressed: false, rawValue: 0 } },
    };
  try {
    tools.select("paint");
    interaction.update(tool, pose, 0, true);
    assert(!interaction.cursor.group.visible);
    sizing = true;
    interaction.update(tool, pose, 16, true);
    assert(interaction.cursor.group.visible);
    assert(interaction.cursor.plane.visible);
    sizing = false;
    Object.assign(tool.buttons.trigger, { pressed: true, justPressed: true, rawValue: 1 });
    interaction.update(tool, pose, 32, true);
    assert(interaction.active);
    assert(!interaction.cursor.group.visible);
  } finally {
    interaction.dispose();
    l.dispose();
  }
});
test("settled paint cache invalidates on paint, base colour, mesh and volume; partial uploads cover only refreshed components", () => {
  const v = new SDFVolume(33),
    g = new BufferGeometry(),
    material = new MeshStandardMaterial(),
    group = new Group(),
    surface = new PaintSurface();
  g.setAttribute(
    "position",
    new BufferAttribute(new Float32Array(Array.from({ length: 512 }, () => [0, 0, 0.8]).flat()), 3),
  );
  group.add(new Mesh(g, material));
  dab(v);
  const update = (deadline = Infinity, revision = 1, volume = v) =>
    surface.update(group, volume, material, deadline, revision);
  try {
    update();
    const attr = g.getAttribute("color"),
      version = attr.version;
    attr.clearUpdateRanges();
    update();
    assert.equal(attr.version, version);
    assert.deepEqual(attr.updateRanges, []);
    dab(v, point, "#0000ff");
    update(-Infinity);
    assert.deepEqual(attr.updateRanges, [{ start: 0, count: 384 }]);
    assert.equal(attr.array.length, 1536);
    for (let i = 0; i < 8; i++) update();
    assert.deepEqual(attr.array, paintColours(g, v, surface.base));
    surface.base.set("#ffffff");
    update();
    assert.deepEqual(attr.array, paintColours(g, v, surface.base));
    const replacement = g.clone();
    replacement.deleteAttribute("color");
    group.children[0].geometry = replacement;
    update(Infinity, 2);
    assert.deepEqual(
      replacement.getAttribute("color").array,
      paintColours(replacement, v, surface.base),
    );
    const next = new SDFVolume(33);
    update(Infinity, 2, next);
    assert.deepEqual(
      replacement.getAttribute("color").array,
      paintColours(replacement, next, surface.base),
    );
    replacement.dispose();
  } finally {
    g.dispose();
    material.dispose();
  }
});
test("first paint allocates only admitted chunks and preserves mask shader defaults and exact completed colours", () => {
  const v = new SDFVolume(33),
    surface = new PaintSurface(),
    group = new Group(),
    material = new MeshStandardMaterial();
  material.defaultAttributeValues = { sculptMaskWeight: [0] };
  dab(v);
  for (let i = 0; i < 6; i++) {
    const g = new BufferGeometry();
    g.setAttribute(
      "position",
      new BufferAttribute(
        new Float32Array(Array.from({ length: 512 }, () => [0, 0, 0.8]).flat()),
        3,
      ),
    );
    group.add(new Mesh(g, material));
  }
  try {
    surface.update(group, v, material, -Infinity, 1);
    assert.equal(group.children.filter((m) => m.geometry.getAttribute("color")).length, 1);
    assert.deepEqual(material.defaultAttributeValues.sculptMaskWeight, [0]);
    assert.deepEqual(material.defaultAttributeValues.color, surface.base.toArray());
    for (let i = 0; i < 30; i++) surface.update(group, v, material, -Infinity, 1);
    for (const mesh of group.children)
      assert.deepEqual(
        mesh.geometry.getAttribute("color").array,
        paintColours(mesh.geometry, v, surface.base),
      );
  } finally {
    for (const m of group.children) m.geometry.dispose();
    material.dispose();
  }
});
test("desktop paint pauses off-surface, keeps existing colour, resumes without a bridge and commits one Undo", async () => {
  const { ClayStrokeSession } = await import("../work/test-build/clay-stroke-session.mjs"),
    { ClayPathControls } = await import("../work/test-build/clay-path.mjs");
  const l = make(),
    session = new ClayStrokeSession(() => l);
  try {
    const before = l.active.volume.values.slice(),
      paint = sculptPaint(l.active.volume),
      controls = new ClayPathControls();
    session.begin({ ...settings, mode: "paint", radius: 0.18 }, controls, 0);
    session.sample({ x: -0.45, y: 0, z: 0.66 }, 16);
    session.sample({ x: -0.43, y: 0, z: 0.68 }, 32);
    session.pauseSurface(1000);
    for (let i = 0; i < 10; i++) session.pump(100);
    const paused = paint.snapshot();
    assert(!paint.empty);
    session.pauseSurface(2000);
    assert.deepEqual(paint.snapshot(), paused);
    assert.doesNotThrow(() => session.sample({ x: 0.45, y: 0, z: 0.66 }, 2016));
    session.end();
    for (let i = 0; session.active && i < 10000; i++) session.pump(100);
    assert.equal(session.active, false);
    assert(!paint.empty);
    assert.equal(l.undoCount, 1);
    assert.deepEqual(l.active.volume.values, before);
    const center = l.active.volume.index(16, 16, 24);
    assert.equal(paint.channels[3].read(center), 0);
    l.undo();
    assert(sculptPaint(l.active.volume).empty);
    l.undo(true);
    assert(!sculptPaint(l.active.volume).empty);
  } finally {
    l.dispose();
  }
});

test("empty overlays skip plain remeshes and resume for local mask and paint edits", (t) => {
  const l = make(64);
  t.after(() => l.dispose());
  const { surface, volume, mesher, paintSurface } = l.active;
  l.updateMaskOverlays(Infinity);
  mesher.invalidate();
  assert(l.active.rebuild(Infinity, Infinity));
  const meshes = surface.group.children;
  const untouched = t.mock.method(meshes[0].geometry, "getAttribute");
  l.updateMaskOverlays(Infinity);
  assert.equal(untouched.mock.callCount(), 0);
  untouched.mock.restore();

  const mask = sculptMask(volume);
  mask.write(volume.index(31, 31, 48), 1);
  l.updateMaskOverlays(Infinity);
  const attributes = meshes.map((m) => m.geometry.getAttribute("sculptMaskWeight"));
  assert(attributes.some((a) => !a));
  assert(attributes.some((a) => a?.array.some((value) => value > 0)));
  mask.uniform(0);
  l.updateMaskOverlays(0);
  l.updateMaskOverlays(Infinity);
  assert(attributes.every((a) => !a || a.array.every((value) => value === 0)));

  dab(volume);
  l.updateMaskOverlays(Infinity);
  for (const { geometry } of meshes)
    assert.deepEqual(
      geometry.getAttribute("color").array,
      paintColours(geometry, volume, paintSurface.base),
    );
});
