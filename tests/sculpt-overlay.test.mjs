import assert from "node:assert/strict";
import test from "node:test";
import { BoxGeometry, Group, Matrix4, Raycaster, Vector3 } from "three";
import { installFileReader } from "../scripts/fixtures/export-node.mjs";
import { createHeadlessEditor } from "../scripts/headless-enclosure.mjs";
import { partSources } from "../work/test-build/assembly.mjs";
import { exportPartSTL } from "../work/test-build/assembly-tools.mjs";
import {
  exportNeedsEvaluation,
  prepareBooleanExport,
  selectedOverlayProject,
} from "../work/test-build/boolean-export.mjs";
import { compositeLayout, prepareComposite } from "../work/test-build/compositor.mjs";
import { planInspection } from "../work/test-build/detail-inspection.mjs";
import { EditorToolState } from "../work/test-build/editor-tool-state.mjs";
import { enclosureAnchors } from "../work/test-build/enclosure-features.mjs";
import { DEFAULT_ENCLOSURE } from "../work/test-build/enclosure-recipe.mjs";
import { LayerPaletteModel } from "../work/test-build/layer-palette.mjs";
import { openSculptProject, saveSculptProject } from "../work/test-build/project.mjs";
import { createMeshReference } from "../work/test-build/reference-images.mjs";
import { ReferenceView } from "../work/test-build/reference-view.mjs";
import { pickOverlay } from "../work/test-build/sculpt-detail.mjs";
import { ShapePreviewModel } from "../work/test-build/shape-preview.mjs";
import { SparseSDFVolume } from "../work/test-build/sparse-sdf.mjs";
import { transformMatrix } from "../work/test-build/transform.mjs";
import { XRClayStroke } from "../work/test-build/xr-clay-stroke.mjs";
import { XRMenuModel } from "../work/test-build/xr-menu-model.mjs";

import { XRWorldMenu } from "../work/test-build/xr-world-menu.mjs";

installFileReader();
const settings = { operation: "union", sizeMm: 12, resolution: 64 };
const near = (actual, expected, eps = 1e-6) =>
  assert.ok(Math.abs(actual - expected) < eps, actual + " vs " + expected);
function fixture(t) {
  const { layers: l, api } = createHeadlessEditor();
  t.after(() => l.dispose());
  const options = () => ({ expectedRevision: api.revision });
  const pick = (id, origin, direction, opts = settings) =>
    pickOverlay(
      l.runtime(id).surface.group,
      new Raycaster(new Vector3(...origin), new Vector3(...direction).normalize()),
      opts,
    );
  const add = (id, region) => l.sculptRegions(id, [region], options()).ids[0];
  const dab = (z = 0, radius = 0.42) => {
    l.beginStroke();
    l.applyStrokeLocal(new Vector3(0, 0, z), radius, "add", 1, 0.01, 1);
    assert.ok(l.finishStroke());
    while (l.active.mesher.pendingChunks) l.active.rebuild();
  };
  return { l, api, options, pick, add, dab, stack: l.project.layerStack };
}

test("picked curved primitives retain independent relief through resize, transform, inspection and selected print", async (t) => {
  const { l, stack, pick, add, dab } = fixture(t);
  const sphere = await l.regeneratePrimitive({ kind: "sphere", diameter: 0.6 });
  const original = sphere.volume;
  const mark = pick(sphere.id, [1, 0, 1], [-1, 0, -1]);
  near(mark.point[0], 0.3 / Math.SQRT2, 0.001);
  assert.throws(() => add(sphere.id, { ...mark, point: [10, 10, 10] }), /surface/);
  const id = add(sphere.id, mark);
  assert.equal(stack.hierarchy.parent(id), sphere.id);
  const clay = stack.get(id).volume;
  assert.ok(clay instanceof SparseSDFVolume);
  assert.ok(planInspection(l).samples > 0);
  dab();
  assert.equal(original, sphere.volume);
  assert.equal(sphere.booleanModifiers, undefined);
  assert.equal(exportNeedsEvaluation(l.project, "visible", true), true);
  const outside = 0.308 / Math.SQRT2;
  const sample = () => prepareComposite(stack.compositionLayers)(outside, 0, outside);
  assert(sample() < 0);
  l.setFlag(id, "visible", false);
  assert(sample() > 0);
  l.undo();
  assert(sample() < 0);
  const selected = selectedOverlayProject(l.project);
  assert.equal(selected.layerStack.layers.length, 2);
  assert(prepareComposite(selected.layerStack.compositionLayers)(outside, 0, outside) < 0);
  const print = await prepareBooleanExport(l, selected, undefined, true, undefined, undefined, 64);
  try {
    assert(print.sources[0].chunks.length > 0);
  } finally {
    print.dispose();
  }
  l.select(sphere.id);
  await l.regeneratePrimitive({ ...sphere.primitive, diameter: 0.8 }, sphere.id);
  near(Math.hypot(...stack.get(id).localTransform.position), 0.4, 0.001);
  l.undo();
  near(Math.hypot(...stack.get(id).localTransform.position), 0.3, 0.001);
  l.undo(true);
  const pose = { position: [3, 2, 1], rotation: [0, Math.PI / 2, 0], scale: [2, 2, 2] };
  l.select(sphere.id);
  l.setActiveTransform(pose);
  const expected = new Vector3(...stack.get(id).localTransform.position).applyMatrix4(
    transformMatrix(pose),
  );
  assert(expected.distanceTo(new Vector3(...stack.get(id).transform.position)) < 1e-6);
  near(stack.get(id).transform.scale[0], 0.075);
  assert.equal(stack.get(id).volume, clay);
  const bytes = saveSculptProject(l.project);
  assert.equal(new DataView(bytes).getUint32(8, true), 29);
  assert.deepEqual(saveSculptProject(openSculptProject(bytes)), bytes);
});

test("removing an overlay permanently still allows undo and redo of its parent resize", async (t) => {
  const { l, pick, add } = fixture(t);
  const sphere = await l.regeneratePrimitive({ kind: "sphere", diameter: 0.6 });
  const id = add(sphere.id, pick(sphere.id, [1, 0, 0], [-1, 0, 0]));
  l.select(sphere.id);
  await l.regeneratePrimitive({ kind: "sphere", diameter: 0.8 }, sphere.id);
  l.remove(id);
  l.undo();
  near(sphere.primitive.diameter, 0.6);
  l.undo(true);
  near(sphere.primitive.diameter, 0.8);
});

function reference(l, open = false) {
  const geo = new BoxGeometry(20, 10, 6).translate(41, 22, 7).toNonIndexed();
  const positions = geo.getAttribute("position").array;
  const count = positions.length / 9 - (open ? 1 : 0);
  const bytes = new Uint8Array(84 + count * 50),
    data = new DataView(bytes.buffer);
  data.setUint32(80, count, true);
  for (let i = 0; i < count; i++)
    for (let k = 0; k < 9; k++)
      data.setFloat32(84 + 50 * i + 12 + 4 * k, positions[i * 9 + k], true);
  geo.dispose();
  const record = createMeshReference(bytes, "offset.stl", "source");
  record.position = [0.32, -0.4, 0.1];
  record.rotation = [0.28, -0.47, 0.63];
  record.size = 0.7;
  l.display.references.push(record);
  const workspace = new Group(),
    table = new Group();
  workspace.add(table);
  workspace.scale.setScalar(1.5);
  table.rotation.y = 0.45;
  table.add(l.group);
  const view = new ReferenceView(() => l.display.references, workspace, table);
  view.sync();
  return { view, record };
}

test("STL conversion keeps displayed size, offset, rotation and original bytes, supports undo, overlay and native reopen", async (t) => {
  const { l, stack, pick, add, dab } = fixture(t);
  const { view, record } = reference(l);
  t.after(() => view.dispose());
  const bytes = record.bytes.slice();
  const layer = await l.convertReference(view, record.id, 64);
  assert.equal(l.undoCount, 1);
  assert.equal(record.visible, false);
  assert(layer.volume instanceof SparseSDFVolume);
  assert.equal(layer.volume.resolution, 64);
  assert(layer.volume.allocatedPages < 8 ** 3);
  const mesh = view.panels.get(record.id).mesh;
  const model = l.group.matrixWorld.clone().invert().multiply(mesh.matrixWorld);
  const point = new Vector3(0, 0, 0);
  assert(layer.volume.sampleLocal(point) < 0);
  for (const [i, radius] of [0.5, 0.25, 0.15].entries()) {
    const p = point.clone().setComponent(i, radius).applyMatrix4(model);
    near(layer.volume.sampleWorld(p, layer.transform), 0, 1e-5);
    const n = new Vector3().setComponent(i, 1).transformDirection(model);
    assert(layer.volume.sampleWorld(p.clone().addScaledVector(n, 0.03), layer.transform) > 0);
    assert(layer.volume.sampleWorld(p.clone().addScaledVector(n, -0.03), layer.transform) < 0);
  }
  l.undo();
  assert(record.visible);
  assert.equal(stack.layers.length, 1);
  l.undo(true);
  assert(!record.visible);
  assert.equal(stack.active.id, layer.id);
  const origin = new Vector3(0, 0, 1).applyMatrix4(mesh.matrixWorld);
  const dir = new Vector3(0, 0, -1).transformDirection(mesh.matrixWorld);
  const mark = pick(layer.id, origin.toArray(), dir.toArray(), {
    ...settings,
    operation: "difference",
  });
  const id = add(layer.id, mark);
  dab();
  const local = new Vector3(...mark.point);
  local.z -= 0.006 / layer.transform.scale[0];
  const at = local.applyMatrix4(transformMatrix(layer.transform));
  assert(prepareComposite(stack.compositionLayers)(...at.toArray()) > 0);
  assert(layer.volume.sampleWorld(at, layer.transform) < 0);
  const data = saveSculptProject(l.project, l.display.snapshot(l.project.id, stack.layers));
  const copy = openSculptProject(data);
  assert.deepEqual(copy.displayPreferences.references[0].bytes, bytes);
  assert.equal(copy.layerStack.get(id).detail.hostId, layer.id);
  assert(prepareComposite(copy.layerStack.compositionLayers)(...at.toArray()) > 0);
  assert.deepEqual(saveSculptProject(copy), data);
});
test("bad STL, insufficient memory and interrupted sampling leave the source and history intact", async (t) => {
  const { l, stack } = fixture(t);
  const { view, record } = reference(l, true);
  t.after(() => view.dispose());
  await assert.rejects(l.convertReference(view, record.id, 64), /closed/);
  l.growthLimits.maxTransientBytes = 1;
  await assert.rejects(l.convertReference(view, record.id, 192), /memory/);
  l.growthLimits = {};
  l.display.references = [];
  const solid = reference(l);
  t.after(() => solid.view.dispose());
  const controller = new AbortController();
  await assert.rejects(
    l.convertReference(solid.view, solid.record.id, 128, controller.signal, (msg) => {
      if (msg.includes("Sampling")) controller.abort();
    }),
    /cancelled/,
  );
  assert(solid.record.visible);
  assert.equal(stack.layers.length, 1);
  assert.equal(l.undoCount, 0);
  assert(l.recoveryReady);
});

test("XR reference options convert at the chosen resolution and cancel cleanly", async (t) => {
  const { l, stack } = fixture(t);
  const { view, record } = reference(l);
  t.after(() => view.dispose());
  const tools = new EditorToolState({
    layers: () => l,
    shape: new ShapePreviewModel(stack.active.id),
    settings: () => l.project.settings,
    setSettings() {},
    mode: () => "sculpt",
    selectTool() {},
    busy: () => false,
    changed() {},
  });
  const menu = new XRWorldMenu(tools, { references: view });
  menu.activate("reference-select:" + record.id);
  menu.activate("world:reference-more");
  const button = (id) => menu.content().buttons.find((b) => b.id === id);
  assert.equal(button("reference-convert").disabled, false);
  menu.activate("reference-convert");
  assert.equal(button("reference-cancel").disabled, false);
  menu.activate("reference-cancel");
  const ready = async () => {
    for (let i = 0; i < 500 && !button("reference-convert"); i++)
      await new Promise((resolve) => setTimeout(resolve, 10));
    assert(button("reference-convert"));
  };
  await ready();
  assert(record.visible);
  assert.equal(l.undoCount, 0);
  menu.activate("reference-resolution");
  menu.activate("reference-resolution");
  assert.match(button("reference-resolution").label, /64³/);
  menu.activate("reference-convert");
  await ready();
  assert.equal(record.visible, false, button("reference-convert").detail);
  assert.equal(stack.active.volume.resolution, 64);
  assert(stack.active.volume instanceof SparseSDFVolume);
  assert.equal(l.undoCount, 1);
});

test("Cancel placement from pinned detail options keeps actions on the detail, not its host", async (t) => {
  const { l, pick, add } = fixture(t);
  const host = await l.regeneratePrimitive({ kind: "sphere", diameter: 0.6 });
  const detail = add(host.id, pick(host.id, [0, 0, 1], [0, 0, -1]));
  const tools = new EditorToolState({
    layers: () => l,
    shape: new ShapePreviewModel(detail),
    settings: () => l.project.settings,
    mode: () => "sculpt",
    busy: () => false,
    changed() {},
  });
  const menu = new XRMenuModel(tools);
  menu.setRequest("tool-wheel");
  for (const id of ["favourite:edit", "favourite:pick:layers", "favourite:open", "hier:overlay"])
    menu.activate(id);
  assert.equal(menu.content().title, "SCULPT OVERLAY");
  assert.equal(menu.content().subtitle, host.name);
  menu.activate("hier:cancel-overlay");
  assert.equal(menu.content().title, "LAYER OPTIONS");
  assert.equal(menu.palette.context, detail);
  assert.equal(l.project.activeLayerId, detail);
});

test("controller overlay placement on a primitive consumes the first press, Surface follow carves on the next", async (t) => {
  const { l, stack } = fixture(t);
  const host = await l.regeneratePrimitive({ kind: "box", width: 0.5, height: 0.5, depth: 0.5 });
  let state = { mode: "add", radius: 0.12, strength: 1, hardness: 0.5 };
  const tools = new EditorToolState({
    layers: () => l,
    shape: new ShapePreviewModel(host.id),
    settings: () => state,
    setSettings: (v) => {
      state = v;
    },
    mode: () => "sculpt",
    selectTool() {},
    busy: () => false,
    changed() {},
  });
  const menu = new LayerPaletteModel(tools);
  menu.activate("hier:node:" + host.id);
  assert(menu.content().buttons.some((b) => b.id === "hier:overlay" && !b.disabled));
  menu.activate("hier:overlay");
  menu.activate("hier:place:difference");
  const stroke = new XRClayStroke(() => l, tools, new Group());
  t.after(() => stroke.dispose());
  const trigger = { pressed: false, justPressed: false };
  const tool = {
    role: "tool",
    connectionId: 1,
    connected: true,
    tracked: true,
    gripTracked: true,
    buttons: { trigger },
  };
  const frame = (i, pressed = false) => {
    trigger.pressed = trigger.justPressed = pressed;
    stroke.update(tool, new Matrix4().makeTranslation(0, 0, 1), i * 12, true);
  };
  frame(0);
  frame(1, true);
  assert.equal(stack.active.detail?.hostId, host.id, stroke.feedback);
  assert.equal(stack.active.operation, "difference");
  assert.equal(stack.active.volume.allocatedPages, 0);
  assert.equal(tools.path.placement, "surface");
  frame(2);
  frame(3, true);
  frame(4);
  for (let i = 5; stroke.processing && i < 100; i++) frame(i);
  assert(stack.active.volume.hasInterior(), stroke.feedback);
  assert(prepareComposite(stack.compositionLayers)(0, 0, 0.245) > 0);
  l.undo();
  assert(prepareComposite(stack.compositionLayers)(0, 0, 0.245) < 0);
});

test("a sculpted enclosure grip follows the wider wall, leaves mounting holes editable and prints as one part", async (t) => {
  const { l, api, stack, options, pick, add, dab } = fixture(t);
  const ok = (result) => {
    assert.ok(result.ok, JSON.stringify(result.error));
    return result.value;
  };
  const {
    partIds: { base, lid },
  } = ok(await api.enclosure.create(DEFAULT_ENCLOSURE, options()));
  const mounting = {
    kind: "mounting",
    name: "PCB posts",
    anchor: "enclosure.base.floor",
    centresMm: [
      [-5, 0],
      [5, 0],
    ],
    outerDiameterMm: 4,
    boreDiameterMm: 1.5,
    heightMm: 4,
    floorOffsetMm: 0,
  };
  const feature = ok(await api.enclosure.setFeature(base, lid, mounting, options())).features[0];
  const id = add(base, pick(base, [1, 0, 0], [-1, 0, 0], { ...settings, sizeMm: 18 }));
  for (const z of [-0.72, -0.36, 0, 0.36, 0.72]) dab(z, 0.47 - 0.12 * Math.abs(z));
  const field = stack.get(id).volume;
  const wider = { ...DEFAULT_ENCLOSURE, innerWidthMm: 28 };
  ok(await api.enclosure.update(base, lid, wider, options()));
  near(stack.get(id).localTransform.position[0], 0.17);
  l.undo();
  near(stack.get(id).localTransform.position[0], 0.15);
  l.undo(true);
  near(stack.get(id).localTransform.position[0], 0.17);
  ok(
    await api.enclosure.setFeature(
      base,
      lid,
      { ...mounting, boreDiameterMm: 2 },
      options(),
      feature.sourceIds[0],
    ),
  );
  assert.equal(stack.get(id).volume, field);
  assert.equal(stack.get(base).assemblyPart.enclosure.parameters.innerWidthMm, 28);
  const floor = enclosureAnchors(wider).find((a) => a.id === "enclosure.base.floor").originMm[1];
  const check = (s) => {
    const sdf = prepareComposite(partSources(s, base));
    assert(sdf(0.182, 0, 0) < 0);
    assert(sdf(0.059, (floor + 2) / 100, 0) > 0);
    assert(sdf(0.064, (floor + 2) / 100, 0) < 0);
    assert(!partSources(s, lid).some((layer) => layer.id === id));
  };
  check(stack);
  check(openSculptProject(saveSculptProject(l.project)).layerStack);
  const layout = compositeLayout(partSources(stack, base), 192, true, true);
  // The wall plus the grip fits well inside the full 18 mm edit cube's far edge.
  assert(layout.center[0] + layout.extent < 0.26);
  const { report } = await exportPartSTL(l, base, undefined, "high", 512 * 1024 ** 2);
  assert.equal(report.components, 1);
  assert.equal(report.boundaryEdges, 0);
  assert.deepEqual(report.blocking, []);
  assert(report.dimensions[0] > 35);
  assert(
    report.accuracy.sections.some(
      ({ section, dimensions }) => section.source === "field" && dimensions[0]?.measuredMM > 4,
    ),
  );
});
