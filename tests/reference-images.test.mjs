import assert from "node:assert/strict";
import test from "node:test";
import {
  DoubleSide,
  Group,
  Matrix4,
  PerspectiveCamera,
  Scene,
  SRGBColorSpace,
  Vector3,
} from "three";
import { installFileReader } from "../scripts/fixtures/export-node.mjs";
import { RecoveryBrowserWorker } from "../scripts/fixtures/node-recovery-worker.mjs";
import { EditorToolState } from "../work/test-build/editor-tool-state.mjs";
import { encodeExport } from "../work/test-build/glb-export.mjs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { openSculptProject, saveSculptProject } from "../work/test-build/project.mjs";
import { encodeRecovery } from "../work/test-build/recovery-client.mjs";
import {
  createReference,
  imageHeader,
  REFERENCE_LIMITS,
  validateReferenceFileName,
  validateReferences,
} from "../work/test-build/reference-images.mjs";
import { ReferenceView } from "../work/test-build/reference-view.mjs";
import { SDFVolume } from "../work/test-build/sdf.mjs";
import { ShapePreviewModel } from "../work/test-build/shape-preview.mjs";
import { defaultTurntable } from "../work/test-build/turntable.mjs";
import { XRControllerRoles } from "../work/test-build/xr-controller-roles.mjs";
import { XRControllers } from "../work/test-build/xr-controllers.mjs";
import { MENU_SIZE, XRMenuModel } from "../work/test-build/xr-menu-model.mjs";
import { XRSceneRig } from "../work/test-build/xr-scene.mjs";

const png = () =>
  new Uint8Array(
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVQIHWP4z8Dwn4GBgQEADfkB/VCm7xQAAAAASUVORK5CYII=",
      "base64",
    ),
  );
const ref = (id = "r") => createReference(png(), `${id}.png`, id);
const settings = {
  mode: "add",
  radius: 0.22,
  strength: 0.35,
  hardness: 0,
  camera: { position: [2, 2, 3], target: [0, 0, 0] },
};
const fixture = () => new IndependentLayers(createBaseProject(new SDFVolume(17), settings));
function decoder() {
  const prior = globalThis.createImageBitmap;
  const closed = [];
  globalThis.createImageBitmap = async () => ({
    width: 2,
    height: 1,
    close() {
      closed.push(this);
    },
  });
  return { closed, restore: () => (globalThis.createImageBitmap = prior) };
}
const settle = () => new Promise((r) => setImmediate(r));
test("signature/header validation rejects unsupported, truncated, oversized and bomb dimensions", () => {
  assert.deepEqual(imageHeader(png()), { mime: "image/png", width: 2, height: 1 });
  for (const bytes of [
    new Uint8Array(),
    new Uint8Array(30),
    png().slice(0, 30),
    new Uint8Array(REFERENCE_LIMITS.fileBytes + 1),
  ])
    assert.throws(() => imageHeader(bytes));
  for (const [w, h] of [
    [4097, 1],
    [4096, 4096],
    [0, 1],
  ]) {
    const b = png();
    const v = new DataView(b.buffer);
    v.setUint32(16, w);
    v.setUint32(20, h);
    assert.throws(() => imageHeader(b));
  }
  const deceptive = png();
  new DataView(deceptive.buffer).setUint32(8, 0xffffffff);
  assert.throws(() => imageHeader(deceptive));
});
test("count, aggregate source quota, identity, dimensions, transforms and enums are bounded", () => {
  assert.throws(() => validateReferences(Array.from({ length: 7 }, (_, i) => ref(String(i)))));
  for (const patch of [
    { bytes: [] },
    { width: 3 },
    { mime: "image/jpeg" },
    { space: "hand" },
    { position: [Infinity, 0, 0] },
    { rotation: [0, NaN, 0] },
    { size: 0 },
    { opacity: 2 },
    { locked: 1 },
  ])
    assert.throws(() => validateReferences([{ ...ref(), ...patch }]));
  assert.throws(() => validateReferences([ref(), ref()]));
  // Valid PNG structure padded with a bounded ancillary chunk, rather than unbounded base64.
  const big = (n = 3 * 1024 ** 2) => {
    const b = png(),
      v = new Uint8Array(b.length + n + 12);
    v.set(b.subarray(0, b.length - 12));
    const offset = b.length - 12;
    new DataView(v.buffer).setUint32(offset, n);
    v.set([116, 69, 88, 116], offset + 4);
    v.set(b.subarray(b.length - 12), v.length - 12);
    return v;
  };
  assert.equal(
    validateReferences([createReference(big(5 * 1024 ** 2), "five-megabyte.png", "accepted")])
      .length,
    1,
  );
  assert.throws(
    () =>
      validateReferences(
        Array.from({ length: 5 }, (_, i) => ({ ...createReference(big(), "large", String(i)) })),
      ),
    /budget/,
  );
});
test("native v24 embeds exact compressed bytes and all reference properties", () => {
  const l = fixture();
  try {
    const old = saveSculptProject(l.project),
      values = l.active.volume.values.slice();
    l.display.references = [
      { ...ref("a"), locked: false, opacity: 0.5, space: "sculpture", rotation: [0.1, 0.2, 0.3] },
      ref("b"),
    ];
    const data = saveSculptProject(
      l.project,
      l.display.snapshot(l.project.id, l.project.layerStack.layers),
    );
    assert.equal(new DataView(data).getUint32(8, true), 24);
    const reopened = openSculptProject(data);
    assert.deepEqual(reopened.displayPreferences.references, l.display.references);
    assert.deepEqual(l.active.volume.values, values);
    assert.equal(l.undoCount, 0);
    assert.equal(openSculptProject(old).displayPreferences, undefined);
    assert.throws(() => openSculptProject(data.slice(0, -1)));
    const trailing = new Uint8Array(data.byteLength + 1);
    trailing.set(new Uint8Array(data));
    assert.throws(() => openSculptProject(trailing.buffer));
  } finally {
    l.dispose();
  }
});
test("actual recovery worker includes portable image bytes and leaves original byte buffers usable", async () => {
  const l = fixture(),
    prior = globalThis.Worker;
  globalThis.Worker = RecoveryBrowserWorker;
  try {
    l.display.references = [{ ...ref("a"), flipX: true }, ref("b")];
    const encoded = await encodeRecovery(
      l,
      settings,
      l.display.snapshot(l.project.id, l.project.layerStack.layers),
      undefined,
      new AbortController().signal,
      () => true,
    );
    assert.deepEqual(
      openSculptProject(encoded.data).displayPreferences.references,
      l.display.references,
    );
    assert.equal(l.display.references[0].bytes.length, png().length);
    assert(
      encoded.temporaryBytes >= l.active.volume.values.byteLength * 4 + 65536 + png().length * 8,
    );
  } finally {
    globalThis.Worker = prior;
    l.dispose();
  }
});
test("reference rendering is unlit sRGB, aspect preserving, nonraycast, with edit-only border and complete resource disposal", async () => {
  const d = decoder(),
    records = [ref()],
    workspace = new Group(),
    sculpture = new Group(),
    view = new ReferenceView(() => records, workspace, sculpture);
  try {
    view.sync();
    await settle();
    view.sync();
    const p = view.panels.get("r");
    assert(p.mesh.visible);
    assert.equal(p.texture.colorSpace, SRGBColorSpace);
    assert.equal(p.mesh.material.type, "MeshBasicMaterial");
    assert.equal(p.mesh.material.side, DoubleSide);
    assert.equal(p.mesh.material.toneMapped, false);
    assert.equal(p.mesh.material.depthWrite, false);
    assert.equal(p.mesh.scale.y, 0.5);
    assert(!p.border.visible);
    const hits = [];
    p.mesh.raycast({}, hits);
    assert.equal(hits.length, 0);
    view.selected = "r";
    view.editing = true;
    records[0].locked = false;
    view.sync();
    assert(p.border.visible);
    records[0].locked = true;
    view.sync();
    assert(!p.border.visible);
    let disposed = 0;
    p.texture.addEventListener("dispose", () => disposed++);
    records.length = 0;
    view.sync();
    assert.equal(disposed, 1);
    assert.equal(d.closed.length, 1);
    assert.equal(view.panels.size, 0);
  } finally {
    view.dispose();
    d.restore();
  }
});
test("pending decode closes late bitmaps on project replacement or session cleanup", async () => {
  const prior = globalThis.createImageBitmap;
  let resolve,
    closed = 0;
  globalThis.createImageBitmap = () => new Promise((r) => (resolve = r));
  const records = [ref()],
    view = new ReferenceView(() => records, new Group(), new Group());
  try {
    view.sync();
    view.clear();
    resolve({
      width: 2,
      height: 1,
      close() {
        closed++;
      },
    });
    await settle();
    assert.equal(closed, 1);
    assert.equal(view.panels.size, 0);
    assert(!view.editing);
  } finally {
    view.dispose();
    globalThis.createImageBitmap = prior;
  }
});
test("workspace references ignore turntable, sculpture references follow; navigation transforms both and space switch preserves pose", async () => {
  const d = decoder(),
    scene = new Scene(),
    rig = new XRSceneRig(scene, new PerspectiveCamera()),
    records = [ref("w"), { ...ref("s"), space: "sculpture" }],
    view = new ReferenceView(() => records, rig.workspaceRoot, rig.turntable.group);
  try {
    view.sync();
    await settle();
    view.sync();
    scene.updateMatrixWorld(true);
    const w = view.panels.get("w").mesh,
      s = view.panels.get("s").mesh,
      startW = w.getWorldPosition(new Vector3()),
      startS = s.getWorldPosition(new Vector3());
    rig.turntable.enabled = true;
    rig.turntable.step(0, defaultTurntable());
    rig.turntable.step(200, defaultTurntable());
    scene.updateMatrixWorld(true);
    assert(w.getWorldPosition(new Vector3()).distanceTo(startW) < 1e-9);
    assert(s.getWorldPosition(new Vector3()).distanceTo(startS) > 0.01);
    const before = s.matrixWorld.clone();
    view.switchSpace(records[1]);
    scene.updateMatrixWorld(true);
    s.matrixWorld.elements.forEach((v, i) => {
      assert(Math.abs(v - before.elements[i]) < 1e-8);
    });
    rig.workspaceRoot.position.set(0.2, 0.3, 0.4);
    rig.workspaceRoot.rotation.set(0.2, 0.3, 0.4);
    rig.workspaceRoot.scale.setScalar(0.4);
    scene.updateMatrixWorld(true);
    assert(w.getWorldPosition(new Vector3()).distanceTo(startW) > 0.1);
    assert.equal(rig.visibleBounds().isEmpty(), true);
  } finally {
    view.dispose();
    rig.dispose();
    d.restore();
  }
});
test("Studio and transparent Passthrough preserve visible panels; lifecycle clear rebuilds assets", async () => {
  const d = decoder(),
    scene = new Scene(),
    rig = new XRSceneRig(scene, new PerspectiveCamera()),
    records = [ref()],
    view = new ReferenceView(() => records, rig.workspaceRoot, rig.turntable.group);
  try {
    for (const environment of ["studio", "passthrough"]) {
      rig.enter([], environment);
      view.sync();
      await settle();
      view.sync();
      assert(view.panels.get("r").mesh.visible);
      if (environment === "passthrough") assert.equal(scene.background, null);
      rig.exit();
      view.clear();
      assert.equal(view.panels.size, 0);
    }
    assert.equal(d.closed.length, 2);
  } finally {
    view.dispose();
    rig.dispose();
    d.restore();
  }
});
test("explicit edit trigger translates/rotates selected unlocked image; disabled, locked, pose loss and fresh-press guards", async () => {
  const d = decoder(),
    record = { ...ref(), locked: false, position: [0, 0, -1] },
    records = [record],
    view = new ReferenceView(() => records, new Group(), new Group());
  const state = { tracked: true, buttons: { trigger: { pressed: false, justPressed: false } } };
  try {
    view.sync();
    await settle();
    view.sync();
    assert.equal(view.step(state, new Matrix4(), true), false);
    view.editing = true;
    view.selected = "r";
    view.step(state, new Matrix4(), true);
    Object.assign(state.buttons.trigger, { pressed: true, justPressed: true });
    view.step(state, new Matrix4(), true);
    assert.equal(view.selected, "r");
    state.buttons.trigger.justPressed = false;
    view.step(state, new Matrix4().makeTranslation(0.3, 0.2, 0), true);
    assert.deepEqual(record.position, [0.3, 0.2, -1]);
    view.step(state, new Matrix4().makeTranslation(5, 0, 0), false);
    view.step(state, new Matrix4().makeTranslation(6, 0, 0), true);
    assert.deepEqual(record.position, [0.3, 0.2, -1]);
    state.buttons.trigger.pressed = false;
    view.step(state, new Matrix4(), true);
    record.locked = true;
    view.sync();
    Object.assign(state.buttons.trigger, { pressed: true, justPressed: true });
    view.step(state, new Matrix4(), true);
    assert.equal(view.selected, "r");
    assert.deepEqual(record.position, [0.3, 0.2, -1]);
  } finally {
    view.dispose();
    d.restore();
  }
});
test("references never enter native source history or GLB result", async () => {
  installFileReader();
  const l = fixture();
  try {
    const before = await encodeExport(l.exportSources(), "fast", 256 * 1024 ** 2),
      values = l.active.volume.values.slice(),
      mesher = l.active.mesher;
    l.display.references = [ref()];
    const after = await encodeExport(l.exportSources(), "fast", 256 * 1024 ** 2);
    assert.deepEqual(new Uint8Array(before.data), new Uint8Array(after.data));
    assert.deepEqual(l.active.volume.values, values);
    assert.equal(l.active.mesher, mesher);
    assert.equal(l.undoCount, 0);
  } finally {
    l.dispose();
  }
});
test("Reference tiles reuse the decoded image, follow flips and reject stale images when a project changes", async () => {
  const d = decoder(),
    l = fixture(),
    view = new ReferenceView(() => l.display.references, new Group(), new Group());
  const tools = new EditorToolState({
    layers: () => l,
    shape: new ShapePreviewModel(l.project.activeLayerId),
    settings: () => settings,
    setSettings() {},
    mode: () => "sculpt",
    selectTool() {},
    selectTransform() {},
    busy: () => false,
    changed() {},
  });
  const model = new XRMenuModel(tools, { references: view });
  const tiles = () => model.content().buttons.filter((b) => b.id.startsWith("reference-select:"));
  try {
    const records = Array.from({ length: 6 }, (_, i) => ref(String(i)));
    model.setRequest("world");
    model.world.section = "references";
    view.selected = "0";
    const bounds = model.content().buttons.map((b) => b.rect);
    for (let count = 1; count <= 6; count++) {
      l.display.references = records.slice(0, count);
      view.sync();
      assert(!tiles().at(-1).referenceImage);
      await settle();
      const cards = tiles();
      assert.equal(cards.length, count);
      assert.deepEqual(
        model
          .content()
          .buttons.filter((b) => !b.id.startsWith("reference-select:"))
          .map((b) => b.rect),
        bounds,
      );
      for (const [i, card] of cards.entries()) {
        const r = card.rect;
        assert.equal(card.referenceImage.bitmap, view.panels.get(String(i)).bitmap);
        assert.equal(card.selected, i === 0);
        assert(r.y > 380 && r.y + r.height < 900);
        assert.equal(model.hit(r.x + 3, r.y + 3), card.id);
        assert.equal(model.hit(r.x + r.width - 3, r.y + r.height - 3), card.id);
        if (i >= 2) assert(cards[i - 2].rect.y + cards[i - 2].rect.height < r.y);
      }
    }
    const first = tiles()[0].referenceImage;
    records[0].flipX = true;
    records[0].visible = false;
    assert.equal(tiles()[0].referenceImage.bitmap, first.bitmap);
    assert.equal(tiles()[0].referenceImage.flipX, true);
    assert.match(tiles()[0].detail, /Hidden/);
    assert(!JSON.stringify(tiles()).includes("bytes"));
    l.display.references = [ref("0")];
    assert(!tiles()[0].referenceImage);
    view.sync();
    await settle();
    assert.notEqual(tiles()[0].referenceImage.textureId, first.textureId);
    assert.equal(d.closed.length, 6);
  } finally {
    view.dispose();
    l.dispose();
    d.restore();
  }
});
test("References use bounded hit areas, warn about browser import and confirm deletion", () => {
  const l = fixture(),
    view = new ReferenceView(() => l.display.references, new Group(), new Group());
  const tools = new EditorToolState({
      layers: () => l,
      shape: new ShapePreviewModel(l.project.activeLayerId),
      settings: () => settings,
      setSettings() {},
      mode: () => "sculpt",
      selectTool() {},
      selectTransform() {},
      busy: () => false,
      changed() {},
    }),
    model = new XRMenuModel(tools, { references: view, importReferences() {} });
  try {
    l.display.references = [ref("a"), ref("b")];
    model.setRequest("tool-wheel");
    model.activate("world");
    for (const section of [
      "nav:references",
      "reference-select:a",
      "world:reference-more",
      "world:reference-pose",
      "world:references",
      "reference-select:a",
      "world:reference-more",
      "world:reference-delete",
    ]) {
      assert(
        model.content().buttons.some((b) => b.id === section),
        section,
      );
      model.activate(section);
      if (section === "nav:references") {
        const browser = model.content().buttons.find((b) => b.id === "reference-import");
        assert.equal(browser.detail, "Exits VR");
        assert.equal(browser.disabled, false);
      }
      for (const b of model.content().buttons) {
        if (!b.rect) continue;
        assert(b.rect.x + b.rect.width <= MENU_SIZE);
        assert(b.rect.y + b.rect.height < 1040);
        assert(b.rect.height >= 74);
      }
    }
    model.activate("world:references");
    model.activate("reference-select:a");
    assert.equal(view.selected, "a");
    model.activate("world:reference-more");
    model.activate("world:reference-delete");
    assert.equal(l.display.references.length, 2);
    model.activate("world:reference");
    assert.equal(l.display.references.length, 2);
    model.activate("world:reference-more");
    model.activate("world:reference-delete");
    model.activate("reference-delete-confirm");
    assert.equal(l.display.references.length, 1);
    assert.equal(l.undoCount, 0);
  } finally {
    view.dispose();
    l.dispose();
  }
});
for (const dominant of ["left", "right"])
  test(`actual ${dominant} controller routing keeps grips/navigation and menus ahead of reference editing`, async () => {
    const d = decoder(),
      l = fixture(),
      workspace = new Group(),
      root = new Group(),
      rays = [new Group(), new Group()],
      grips = [new Group(), new Group()],
      roles = new XRControllerRoles();
    roles.setDominant(dominant);
    l.display.references = [{ ...ref(), position: [0, 0, -1], locked: false }];
    const view = new ReferenceView(() => l.display.references, workspace, new Group());
    let enabled = true,
      alternateEnabled = true;
    const stroke = { active: false, update: (s, p, t, e) => (enabled = e), cancel() {} };
    const bridge = new XRControllers(
      { getController: (i) => rays[i], getControllerGrip: (i) => grips[i] },
      root,
      roles,
      undefined,
      () => {},
      {
        references: view,
        workspace,
        toolMode: () => "clay",
        stroke,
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
      view.sync();
      await settle();
      view.sync();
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
      view.editing = true;
      view.selected = "r";
      update();
      assert.equal(enabled, false);
      assert.equal(alternateEnabled, false);
      press(tool, 0, true);
      update();
      assert.equal(view.selected, "r");
      rays[0].position.x = 0.2;
      update();
      assert(Math.abs(l.display.references[0].position[0] - 0.2) < 1e-8);
      press(support, 1, true);
      update();
      assert(bridge.grab.active);
      press(tool, 1, true);
      grips[0].position.x = 0.3;
      grips[1].position.x = -0.3;
      update();
      assert(bridge.grab.active);
      const before = l.display.references[0].position.slice();
      rays[0].position.x = 0.8;
      update();
      assert.deepEqual(l.display.references[0].position, before);
      press(tool, 0, false);
      press(tool, 1, false);
      press(support, 1, false);
      update();
      support.gamepad.axes[3] = -1;
      update();
      assert.equal(bridge.shortcuts.menu, "tool-wheel");
      assert.equal(enabled, false);
      support.gamepad.axes[3] = 0;
      update();
      view.editing = false;
      update();
      assert.equal(enabled, true);
      assert.equal(alternateEnabled, true);
      assert.equal(l.undoCount, 0);
    } finally {
      bridge.dispose();
      view.dispose();
      l.dispose();
      d.restore();
    }
  });
test("decoder mismatch is visible error and closes bitmap without uploading a texture", async () => {
  const prior = globalThis.createImageBitmap;
  let closed = 0;
  globalThis.createImageBitmap = async () => ({
    width: 999,
    height: 999,
    close() {
      closed++;
    },
  });
  const view = new ReferenceView(() => [record], new Group(), new Group()),
    record = ref();
  try {
    view.sync();
    await settle();
    view.sync();
    assert.match(view.error, /dimensions/);
    assert.equal(closed, 1);
    assert.equal(view.panels.get("r").texture, undefined);
    assert(!view.panels.get("r").mesh.visible);
  } finally {
    view.dispose();
    globalThis.createImageBitmap = prior;
  }
});
test("locked, unselected, hidden and missed panels never take sculpt input even with edit enabled", async () => {
  const d = decoder(),
    r = { ...ref(), position: [0, 0, -1], locked: false },
    view = new ReferenceView(() => [r], new Group(), new Group()),
    state = { tracked: true, buttons: { trigger: { pressed: false, justPressed: false } } };
  try {
    view.sync();
    await settle();
    view.sync();
    view.editing = true;
    assert.equal(view.step(state, new Matrix4(), true), false);
    view.selected = "r";
    assert.equal(view.step(state, new Matrix4(), true), true);
    r.locked = true;
    assert.equal(view.step(state, new Matrix4(), true), false);
    r.locked = false;
    r.visible = false;
    view.sync();
    assert.equal(view.step(state, new Matrix4(), true), false);
    r.visible = true;
    view.sync();
    assert.equal(view.step(state, new Matrix4().makeTranslation(5, 0, 0), true), false);
  } finally {
    view.dispose();
    d.restore();
  }
});
test("existing sculpt Undo/Redo stays exact across image edits, hide, lock and removal", () => {
  const l = fixture();
  try {
    const before = l.active.volume.values.slice();
    l.beginStroke();
    l.applyStrokeLocal({ x: 0, y: 0, z: 0.85 }, 0.22, "add", 0.8, 0.1, 0.5);
    l.finishStroke();
    assert.equal(l.undoCount, 1);
    const after = l.active.volume.values.slice();
    l.display.references = [ref()];
    Object.assign(l.display.references[0], {
      opacity: 0.25,
      position: [0.2, 0.5, -0.2],
      visible: false,
      locked: false,
    });
    l.display.references = [];
    assert.equal(l.undoCount, 1);
    l.undo();
    assert.deepEqual(l.active.volume.values, before);
    l.undo(true);
    assert.deepEqual(l.active.volume.values, after);
  } finally {
    l.dispose();
  }
});
test("JPEG validates SOI/SOF, dimensions, end marker and rejects repeated frame declarations", () => {
  const b = new Uint8Array(30);
  b.set([255, 216, 255, 192, 0, 17, 8, 0, 16, 0, 32, 3]);
  b.set([255, 218, 0, 2], 21);
  b.set([255, 217], 28);
  assert.deepEqual(imageHeader(b), { mime: "image/jpeg", width: 32, height: 16 });
  const truncated = b.slice(0, -1);
  assert.throws(() => imageHeader(truncated));
  const bomb = b.slice();
  bomb[9] = 32;
  assert.throws(() => imageHeader(bomb));
  const duplicate = b.slice();
  duplicate[22] = 192;
  assert.throws(() => imageHeader(duplicate));
});
test("Flip X mirrors texture UVs without rotating panel, touching bytes or affecting native/recovery defaults", async () => {
  const d = decoder(),
    l = fixture(),
    r = ref(),
    view = new ReferenceView(() => l.display.references, new Group(), new Group());
  l.display.references = [r];
  try {
    view.sync();
    await settle();
    view.sync();
    const p = view.panels.get(r.id);
    p.mesh.updateMatrix();
    const matrix = p.mesh.matrix.clone(),
      bytes = r.bytes.slice(),
      texture = p.texture;
    assert.equal(texture.repeat.x, 1);
    assert.equal(texture.offset.x, 0);
    r.flipX = true;
    view.sync();
    assert.equal(p.texture, texture);
    assert.equal(texture.repeat.x, -1);
    assert.equal(texture.offset.x, 1);
    p.mesh.updateMatrix();
    assert.deepEqual(p.mesh.matrix, matrix);
    assert.deepEqual(r.bytes, bytes);
    assert.equal(l.undoCount, 0);
    const saved = openSculptProject(
      saveSculptProject(l.project, l.display.snapshot(l.project.id, l.project.layerStack.layers)),
    );
    assert.equal(saved.displayPreferences.references[0].flipX, true);
    r.flipX = false;
    view.sync();
    assert.equal(texture.repeat.x, 1);
    assert.equal(texture.offset.x, 0);
    assert.equal(validateReferences([ref()])[0].flipX, undefined);
    assert.throws(() => validateReferences([{ ...r, flipX: "yes" }]));
  } finally {
    view.dispose();
    l.dispose();
    d.restore();
  }
});
test("clean image menu exposes Flip X and grouped size; secondary display/delete controls stay available", () => {
  const l = fixture(),
    view = new ReferenceView(() => l.display.references, new Group(), new Group()),
    tools = new EditorToolState({
      layers: () => l,
      shape: new ShapePreviewModel(l.project.activeLayerId),
      settings: () => settings,
      setSettings() {},
      mode: () => "sculpt",
      selectTool() {},
      selectTransform() {},
      busy: () => false,
      changed() {},
    }),
    model = new XRMenuModel(tools, { references: view });
  try {
    const name = "front view of the assembly ".repeat(4) + ".png";
    l.display.references = [{ ...ref(), name }];
    view.selected = "r";
    model.setRequest("world");
    model.world.section = "reference";
    let c = model.content();
    assert.equal(c.title, "REFERENCE IMAGE");
    assert.equal(c.subtitle, `Locked · ${name}`);
    assert(c.buttons.some((b) => b.id === "reference-flip-x"));
    assert(!c.buttons.some((b) => b.id === "world:reference-delete"));
    assert(c.labels.some((l) => l.text.startsWith("Size")));
    assert(c.buttons.find((b) => b.id === "reference-edit").disabled);
    assert.match(c.buttons.find((b) => b.id === "reference-edit").detail, /Unlock/);
    assert.equal(c.buttons.find((b) => b.id === "reference-lock").label, "Unlock");
    model.activate("reference-lock");
    const unlocked = model.content();
    assert.equal(unlocked.subtitle, `Unlocked · ${name}`);
    assert.equal(unlocked.buttons.find((b) => b.id === "reference-edit").disabled, false);
    assert.deepEqual(
      unlocked.buttons.map((b) => b.rect),
      c.buttons.map((b) => b.rect),
    );
    model.activate("reference-visible");
    assert.match(
      model.content().buttons.find((b) => b.id === "reference-edit").disabledReason,
      /Show/,
    );
    model.activate("reference-edit", unlocked);
    assert.equal(view.editing, false);
    model.activate("reference-visible");
    model.activate("reference-lock");
    model.activate("reference-edit", unlocked);
    assert.equal(view.editing, false);
    model.activate("reference-flip-x");
    assert(l.display.references[0].flipX);
    assert(model.content().buttons.find((b) => b.id === "reference-flip-x").selected);
    model.activate("world:reference-more");
    c = model.content();
    assert(c.buttons.some((b) => b.id === "reference-side"));
    assert(c.buttons.some((b) => b.id === "world:reference-delete"));
    assert(!c.buttons.some((b) => b.id === "reference-delete-confirm"));
    for (const b of c.buttons)
      if (b.rect) {
        assert(b.rect.x + b.rect.width <= MENU_SIZE);
        assert(b.rect.y + b.rect.height <= MENU_SIZE);
      }
    assert.equal(l.undoCount, 0);
  } finally {
    view.dispose();
    l.dispose();
  }
});
test("desktop oversize error is persistent, opens the section, shows size and new 6 MiB limit, and can be dismissed", async () => {
  const prior = globalThis.document;
  class Element {
    children = [];
    hidden = false;
    textContent = "";
    open = false;
    append(...nodes) {
      this.children.push(...nodes);
    }
    replaceChildren(...nodes) {
      this.children = [...nodes];
    }
    setAttribute() {}
    scrollIntoView() {
      this.scrolled = true;
    }
    click() {
      this.onclick?.();
    }
  }
  globalThis.document = { createElement: () => new Element() };
  const parent = new Element(),
    display = { references: [] },
    view = { selected: null, editing: false, error: "", sync() {} };
  try {
    const { referenceUI } = await import("../work/test-build/reference-ui.mjs");
    const ui = referenceUI(
        () => display,
        view,
        parent,
        () => false,
      ),
      details = parent.children[0],
      picker = details.children.find((e) => e.type === "file"),
      alert = details.children.find((e) => e.className === "reference-import-error");
    picker.files = [{ name: "large-photo.png", size: 7 * 1024 ** 2 }];
    picker.onchange();
    await settle();
    assert(!alert.hidden);
    assert(details.open);
    assert(alert.scrolled);
    assert.match(alert.children[0].textContent, /large-photo.png.*7\.00 MiB.*6\.00 MiB/);
    for (let i = 0; i < 100; i++) ui.sync();
    assert(!alert.hidden);
    assert.match(alert.children[0].textContent, /7\.00 MiB/);
    alert.children[1].click();
    ui.sync();
    assert(alert.hidden);
    assert.equal(display.references.length, 0);
    assert.equal(REFERENCE_LIMITS.fileBytes, 6 * 1024 ** 2);
    assert.equal(REFERENCE_LIMITS.totalBytes, 12 * 1024 ** 2);
  } finally {
    globalThis.document = prior;
  }
});

test("desktop extensions accept PNG/JPG/JPEG case-insensitively and explain missing, unsupported or deceptive suffixes", () => {
  for (const name of ["photo.png", "PHOTO.PNG", "photo.jpg", "photo.JPEG"])
    assert.doesNotThrow(() => validateReferenceFileName(name));
  for (const name of ["photo", "photo.webp", "photo.png.exe"])
    assert.throws(() => validateReferenceFileName(name), /Choose a \.png, \.jpg or \.jpeg/);
  assert.throws(
    () => validateReferenceFileName("renamed.jpg", "image/png"),
    /contents are PNG.*Use \.png/,
  );
  assert.throws(
    () => validateReferenceFileName("renamed.png", "image/jpeg"),
    /contents are JPEG.*Use \.jpg or \.jpeg/,
  );
  assert.doesNotThrow(() => validateReferenceFileName("valid.jpeg", "image/jpeg"));
  assert.doesNotThrow(() => validateReferenceFileName("valid.PNG", "image/png"));
});
test("valid screenshots with generic transfer MIME import using signature-validated MIME", async () => {
  const prior = globalThis.document,
    d = decoder();
  class Element {
    children = [];
    hidden = false;
    textContent = "";
    append(...nodes) {
      this.children.push(...nodes);
    }
    replaceChildren(...nodes) {
      this.children = [...nodes];
    }
    setAttribute() {}
    scrollIntoView() {}
  }
  globalThis.document = { createElement: () => new Element() };
  try {
    const { referenceUI } = await import("../work/test-build/reference-ui.mjs"),
      parent = new Element(),
      display = { references: [] },
      view = { selected: null, editing: false, error: "", sync() {} };
    referenceUI(
      () => display,
      view,
      parent,
      () => false,
    );
    const details = parent.children[0],
      picker = details.children.find((e) => e.type === "file"),
      alert = details.children.find((e) => e.className === "reference-import-error");
    picker.files = [
      {
        name: "screenshot.png",
        type: "application/octet-stream",
        size: png().length,
        arrayBuffer: async () => png().buffer,
      },
    ];
    picker.onchange();
    await settle();
    assert.equal(display.references.length, 1);
    assert.equal(display.references[0].mime, "image/png");
    assert(alert.hidden);
    assert.equal(d.closed.length, 1);
  } finally {
    globalThis.document = prior;
    d.restore();
  }
});
test("8.8 MP cap accepts Quest 3840 × 2160 and the exact boundary, rejects excess pixels and oversized sides", () => {
  const bytes = png(),
    v = new DataView(bytes.buffer);
  assert(bytes.length < REFERENCE_LIMITS.fileBytes);
  for (const [width, height] of [
    [3840, 2160],
    [4000, 2200],
  ]) {
    v.setUint32(16, width);
    v.setUint32(20, height);
    assert.deepEqual(imageHeader(bytes), { mime: "image/png", width, height });
  }
  v.setUint32(16, 4000);
  v.setUint32(20, 2201);
  assert.throws(
    () => imageHeader(bytes),
    /4000 × 2201.*Limit: 4096 pixels per side and 8\.80 megapixels/,
  );
  v.setUint32(16, 4097);
  v.setUint32(20, 100);
  assert.throws(() => imageHeader(bytes), /4097 × 100/);
  assert.equal(REFERENCE_LIMITS.pixels, 8_800_000);
});
