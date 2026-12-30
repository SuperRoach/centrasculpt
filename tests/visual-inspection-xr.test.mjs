import assert from "node:assert/strict";
import test from "node:test";
import { Group, Quaternion, Vector3 } from "three";
import { canvasContext } from "../scripts/fixtures/canvas-context.mjs";
import { housingRecipe } from "../scripts/fixtures/intelligent-enclosure.mjs";
import { EditorToolState } from "../work/test-build/editor-tool-state.mjs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { createInspectionPort } from "../work/test-build/inspection-port.mjs";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { ModellingAPI } from "../work/test-build/modelling-api.mjs";
import { SDFVolume } from "../work/test-build/sdf.mjs";
import { ShapePreviewModel } from "../work/test-build/shape-preview.mjs";
import { XRClayStroke } from "../work/test-build/xr-clay-stroke.mjs";
import { XRControllerRoles } from "../work/test-build/xr-controller-roles.mjs";
import { XRControllers } from "../work/test-build/xr-controllers.mjs";
import { projectHistoryShortcuts } from "../work/test-build/xr-history-shortcuts.mjs";
import { MENU_SIZE, XRMenuModel } from "../work/test-build/xr-menu-model.mjs";
import { XRMenuView } from "../work/test-build/xr-menu-view.mjs";

function source(handedness) {
  return {
    handedness,
    profiles: ["meta-quest-touch-plus"],
    targetRayMode: "tracked-pointer",
    gripSpace: {},
    gamepad: {
      mapping: "xr-standard",
      axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 6 }, () => ({ value: 0, pressed: false })),
    },
  };
}

// Drive the actual menu ray, gamepad and sculpt transaction boundary. The
// inspection port records requests independently of the geometry under test.
function headset(t, hand = "right", makePort) {
  const document = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => canvasContext() }) };
  t.after(() => {
    globalThis.document = document;
  });
  const settings = {
    mode: "add",
    radius: 0.25,
    hardness: 0.1,
    strength: 0.8,
    camera: { position: [2, 2, 3], target: [0, 0, 0] },
  };
  const layers = new IndependentLayers(createBaseProject(new SDFVolume(17), settings));
  const tools = new EditorToolState({
    layers: () => layers,
    shape: new ShapePreviewModel(layers.project.activeLayerId),
    settings: () => settings,
    mode: () => "sculpt",
    busy: () => false,
    changed() {},
  });
  const workspace = new Group();
  const inspection = makePort?.(layers, workspace) ?? {
    active: false,
    calls: [],
    rays: [],
    preview: false,
    syncs: 0,
    open() {
      this.calls.push("open");
      this.active = true;
    },
    close() {
      this.calls.push("close");
      this.active = false;
      this.preview = false;
    },
    sync() {
      assert(this.active);
      this.syncs++;
    },
    point(ray) {
      this.rays.push(ray);
    },
    controls() {
      assert(this.active);
      return {
        status: "PCB to case",
        detail: "Clearance 0.3 mm",
        actions: [
          "mode",
          "target",
          "compare",
          "run",
          "issue",
          "section",
          "next",
          "previous",
          "preview",
          "approve",
          "undo",
        ].map((id) => ({
          id,
          label: id,
          disabled: id === "approve" && !this.preview,
        })),
      };
    },
    activate(id) {
      this.calls.push(id);
      this.preview = id === "preview";
    },
  };
  const model = new XRMenuModel(tools, { inspection });
  const view = new XRMenuView(model);
  const root = new Group(),
    roles = new XRControllerRoles();
  roles.setDominant(hand);
  root.add(view.mesh);
  workspace.add(layers.group);
  view.place(new Vector3(0, 1.6, 0), new Quaternion());
  const rays = [new Group(), new Group()],
    grips = [new Group(), new Group()];
  const stroke = new XRClayStroke(() => layers, tools, root);
  const bridge = new XRControllers(
    { getController: (i) => rays[i], getControllerGrip: (i) => grips[i] },
    root,
    roles,
    undefined,
    () => {},
    {
      stroke,
      workspace,
      layers: () => layers,
      toolMode: () => tools.active,
      menus: view,
      shortcuts: { interactiveMenus: true, commands: projectHistoryShortcuts(() => layers) },
    },
  );
  t.after(() => {
    bridge.dispose();
    stroke.dispose();
    view.dispose();
    layers.dispose();
  });
  const session = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const tool = source(hand),
    support = source(roles.support);
  bridge.start(session);
  rays[0].dispatchEvent({ type: "connected", data: tool });
  rays[1].dispatchEvent({ type: "connected", data: support });
  let time = 0;
  function update() {
    time += 16;
    bridge.update(time);
  }
  function stick(x = 0, y = 0) {
    support.gamepad.axes = [0, 0, x, y];
    update();
  }
  function trigger(pressed) {
    Object.assign(tool.gamepad.buttons[0], { pressed, value: Number(pressed) });
    update();
  }
  function tap(id) {
    const r = id
      ? model.content().buttons.find((b) => b.id === id)?.rect
      : { x: 576, y: 260, width: 0, height: 0 };
    assert(r, `missing ${id}`);
    const x = (r.x + r.width / 2) / MENU_SIZE - 0.5,
      y = 0.5 - (r.y + r.height / 2) / MENU_SIZE;
    rays[0].position.set(x * 0.72, y * 0.72, 0.5).applyMatrix4(view.mesh.matrixWorld);
    rays[0].quaternion.copy(view.mesh.quaternion);
    update();
    assert.equal(model.hover, id);
    trigger(true);
    trigger(false);
  }
  function open() {
    stick(0, -1);
    tap("build");
    tap("build:visual");
    assert(inspection.active);
  }
  grips[0].position.set(0.82, 0, 0.12);
  update();
  return {
    layers,
    workspace,
    model,
    view,
    tools,
    session,
    inspection,
    stroke,
    ray: rays[0],
    update,
    stick,
    trigger,
    tap,
    open,
  };
}

test("XR controller picks the Pi 4 post bore, previews and approves one editable correction and undoes it", async (t) => {
  const h = headset(t, "right", (layers, root) =>
    createInspectionPort({
      layers: () => layers,
      root,
      panel: {},
      blocked: () => false,
      message: assert.fail,
      changed() {},
    }),
  );
  const { layers, inspection, workspace } = h;
  const api = new ModellingAPI(layers);
  layers.replaceComponentReferences([
    {
      id: "pcb",
      preset: "pi4",
      positionMm: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: 1,
      visible: true,
      opacity: 1,
    },
  ]);
  const recipe = housingRecipe("pcb");
  recipe.parameters.wallThicknessMm = 2.2;
  const built = await api.design(recipe, { expectedRevision: api.revision });
  assert.ok(built.ok, JSON.stringify(built.error));
  const { base, lid } = built.value.partIds;
  layers.select(base);
  const features = () => api.enclosure.inspect(base, lid).features;
  const original = features(),
    history = layers.undoCount;
  const children = [...workspace.children];
  const open = t.mock.method(inspection, "open");
  const activate = t.mock.method(inspection, "activate");
  const point = t.mock.method(inspection, "point");
  async function settle(method) {
    await method.mock.calls.at(-1).result;
    // Advance beyond the panel's 100 ms refresh after asynchronous work.
    for (let i = 0; i < 7; i++) h.update();
  }
  async function choose(id) {
    h.tap(`visual-action:${id}`);
    assert.equal(activate.mock.calls.at(-1)?.arguments[0], id);
    await settle(activate);
  }
  h.open();
  await settle(open);
  for (let i = 0; i < 4; i++) await choose("mode");
  await choose("screw");
  await choose("scan");
  assert.match(inspection.controls().status, /side wall/i);
  const post = api.objectMetadata(original[0].sourceIds[0]);
  h.ray.position
    .fromArray(post.worldTransform.positionMM)
    .divideScalar(layers.display.precision.millimetresPerUnit);
  h.ray.position.z += 1;
  h.ray.quaternion.identity();
  h.trigger(true);
  h.trigger(false);
  await settle(point);
  assert.match(inspection.controls().status, /bores/i);
  assert.match(inspection.controls().detail, /2\.2 mm/);
  await choose("preview");
  assert.match(inspection.controls().status, /Preview/);
  assert.equal(layers.undoCount, history);
  await choose("apply");
  assert.equal(layers.undoCount, history + 1);
  assert.ok(features()[0].definition.boreDiameterMm >= 2.2);
  assert.deepEqual(features()[1], original[1]);
  await choose("undo");
  assert.deepEqual(features(), original);
  assert.equal(layers.undoCount, history);
  h.stick();
  assert.equal(inspection.active, false);
  assert.deepEqual(workspace.children, children);
  assert.equal(h.tools.active, "clay");
});

for (const hand of ["left", "right"]) {
  test(`${hand} Tool ray inspects without sculpt-through and the same brush resumes on fresh press`, (t) => {
    const h = headset(t, hand);
    const original = h.layers.active.volume.values.slice();
    const draw = () => {
      h.trigger(true);
      assert(h.stroke.active);
      h.trigger(false);
      for (let i = 0; h.stroke.active && i < 20; i++) h.update();
      assert.equal(h.layers.undoCount, 1);
      return h.layers.active.volume.values.slice();
    };
    const before = draw();
    assert.notDeepEqual(before, original);
    h.update(); // Neutral frame after committing rearms the Support stick.
    h.stick(-1);
    h.stick();
    assert.equal(h.layers.undoCount, 0);
    assert.deepEqual(h.inspection.calls, []);
    assert.equal(h.inspection.syncs, 0);
    h.open();
    assert.equal(Math.sign(h.view.mesh.position.x), hand === "left" ? -1 : 1);
    h.tap(null); // Panel label, outside buttons.
    h.tap("visual-action:approve"); // Disabled action.
    assert.deepEqual(h.inspection.calls, ["open"]);
    assert.equal(h.inspection.rays.length, 0);
    h.ray.position.set(0.02, 1.4, -0.03);
    h.ray.rotation.set(-0.15, 0.04, 0.05);
    h.trigger(true);
    h.update();
    assert.equal(h.inspection.rays.length, 1);
    const [ray] = h.inspection.rays;
    assert.deepEqual(ray.origin, h.ray.position);
    assert(
      ray.direction.distanceTo(new Vector3(0, 0, -1).applyQuaternion(h.ray.quaternion)) < 1e-12,
    );
    h.stick();
    h.update();
    assert(!h.stroke.active);
    assert.deepEqual(h.inspection.calls, ["open", "close"]);
    assert.deepEqual(h.layers.active.volume.values, original);
    assert.equal(h.layers.undoCount, 0);
    assert.equal(h.layers.redoCount, 1);
    const syncs = h.inspection.syncs;
    assert(syncs > 0);
    h.trigger(false);
    assert.equal(h.tools.active, "clay");
    assert.equal(h.tools.brushRadius, 0.25);
    assert.deepEqual(draw(), before);
    assert.equal(h.inspection.syncs, syncs);
  });
}

test("XR Build actions share the inspection port, recheck approval and paginate without losing state", (t) => {
  const h = headset(t);
  h.stick(0, -1);
  assert(!h.model.content().buttons.some((button) => button.id === "world:visual"));
  h.tap("world");
  assert(!h.model.content().buttons.some((button) => button.id === "world:visual"));
  h.tap("build");
  const centred = h.view.mesh.position.clone();
  h.tap("build:visual");
  assert.deepEqual(
    h.model.content().labels.map(({ text }) => text),
    ["PCB to case", "Clearance 0.3 mm", "Page 1 / 2"],
  );
  const ids = ["mode", "target", "compare", "run", "issue", "section", "preview"];
  for (const id of ids) h.tap(`visual-action:${id}`);
  const cached = h.model.content();
  h.inspection.preview = false;
  h.model.activate("visual-action:approve", cached);
  assert.deepEqual(h.inspection.calls, ["open", ...ids]);
  h.tap("visual-action:preview");
  h.tap("visual-action:approve");
  h.tap("visual-page:1");
  assert.equal(h.model.content().labels.at(-1).text, "Page 2 / 2");
  h.tap("visual-action:undo");
  h.tap("build:back");
  assert.deepEqual(h.inspection.calls, ["open", ...ids, "preview", "approve", "undo", "close"]);
  assert.deepEqual(h.view.mesh.position, centred);
  assert.equal(h.inspection.rays.length, 0);
  assert.equal(h.model.world.section, "build");
});

test("A revision invalidation before a trigger press discards the preview and cached targets", (t) => {
  const h = headset(t);
  h.open();
  h.tap("visual-action:preview");
  h.inspection.sync = () => h.inspection.close();
  h.trigger(true);
  assert.equal(h.model.world.section, "build");
  assert.equal(h.inspection.rays.length, 0);
  assert.deepEqual(h.inspection.calls, ["open", "preview", "close"]);
  assert(!h.stroke.active);
});

for (const interruption of ["tracking", "visibilitychange", "end"]) {
  test(`XR inspection and pending preview close on ${interruption}`, (t) => {
    const h = headset(t);
    h.open();
    h.tap("visual-action:preview");
    if (interruption === "tracking") h.ray.visible = false;
    else {
      if (interruption === "visibilitychange") h.session.visibilityState = "hidden";
      h.session.dispatchEvent(new Event(interruption));
    }
    h.update();
    assert.deepEqual(h.inspection.calls, ["open", "preview", "close"]);
    assert(!h.inspection.active && !h.inspection.preview);
    assert.equal(h.layers.undoCount, 0);
  });
}
