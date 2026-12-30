import assert from "node:assert/strict";
import test from "node:test";
import { Group, Matrix4, Quaternion, Vector3 } from "three";
import { canvasContext } from "../scripts/fixtures/canvas-context.mjs";
import { RecoveryBrowserWorker } from "../scripts/fixtures/node-recovery-worker.mjs";
import {
  LayerDisplayPreferences,
  validateProjectDisplay,
} from "../work/test-build/display-preferences.mjs";
import {
  EDITOR_TOOLS,
  EditorToolState,
  VR_WHEEL_TOOLS,
} from "../work/test-build/editor-tool-state.mjs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { openSculptProject, saveSculptProject } from "../work/test-build/project.mjs";
import { encodeRecovery } from "../work/test-build/recovery-client.mjs";
import { SDFVolume } from "../work/test-build/sdf.mjs";
import { ShapePreviewModel } from "../work/test-build/shape-preview.mjs";
import { XRDiagnostics } from "../work/test-build/xr-diagnostics.mjs";
import {
  MENU_SIZE,
  OPTIONS_PER_PAGE,
  WHEEL,
  XRMenuModel,
} from "../work/test-build/xr-menu-model.mjs";
import { XRMenuView } from "../work/test-build/xr-menu-view.mjs";
import { XRPerformancePanel } from "../work/test-build/xr-performance.mjs";
import { drawVRToolIcon, vrToolTipIcon } from "../work/test-build/xr-tool-icons.mjs";
import {
  drawVRCardText,
  drawVRIconLabel,
  drawVRInlineIconLabel,
  layoutVRText,
  VR_UI,
  VR_UI_SCALES,
  vrControlStyle,
} from "../work/test-build/xr-ui-style.mjs";

const settings = {
  mode: "add",
  radius: 0.22,
  strength: 0.35,
  hardness: 0,
  camera: { position: [2, 2, 3], target: [0, 0, 0] },
};
function fixture() {
  const layers = new IndependentLayers(createBaseProject(new SDFVolume(17), settings)),
    shape = new ShapePreviewModel(layers.project.activeLayerId);
  let mode = "sculpt",
    state = { ...settings };
  const tools = new EditorToolState({
    layers: () => layers,
    shape,
    settings: () => state,
    setSettings: (v) => (state = v),
    mode: () => mode,
    selectTool: (t) => {
      shape.setEnabled(t === "stamp", layers.project.layerStack);
      mode = t === "transform" ? "translate" : "sculpt";
      if (t === "clay" || t === "smooth")
        state = { ...state, mode: t === "clay" ? "add" : "smooth" };
    },
    selectTransform: (m) => (mode = m),
    busy: () => false,
    changed() {},
  });
  return { layers, tools, model: new XRMenuModel(tools), dispose: () => layers.dispose() };
}
function canvas() {
  const previous = globalThis.document,
    calls = [],
    ctx = canvasContext({
      fillText(text, x, y) {
        calls.push({ kind: "text", text, x, y, font: this.font, colour: this.fillStyle });
      },
      clearRect(...args) {
        calls.push({ kind: "clear", args });
      },
      moveTo(...args) {
        calls.push({ kind: "move", args });
      },
      fillRect(...args) {
        calls.push({ kind: "rect", args });
      },
    });
  globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) };
  return {
    ctx,
    calls,
    restore() {
      globalThis.document = previous;
    },
  };
}
const state = () => ({
  connectionId: 8,
  role: "tool",
  connected: true,
  tracked: true,
  gripTracked: true,
  buttons: { trigger: { pressed: false, rawValue: 0, justPressed: false } },
});
function pose(view, x, y) {
  view.mesh.updateWorldMatrix(true, false);
  const p = new Vector3((x / MENU_SIZE - 0.5) * 0.72, (0.5 - y / MENU_SIZE) * 0.72, 0).applyMatrix4(
      view.mesh.matrixWorld,
    ),
    q = view.mesh.getWorldQuaternion(new Quaternion());
  p.addScaledVector(new Vector3(0, 0, 1).applyQuaternion(q), 0.7);
  return new Matrix4().compose(p, q, new Vector3(1, 1, 1));
}
const center = (b) => [b.rect.x + b.rect.width / 2, b.rect.y + b.rect.height / 2];
test("fixed large typography wraps words and unbroken labels within explicit bounds without squeezed fonts", () => {
  const c = canvasContext();
  c.font = "32px sans-serif";
  for (const text of [
    "Local influence radius · layer coordinates",
    "A".repeat(200),
    "A long layer name with 日本語 and punctuation / transforms",
  ]) {
    const box = { x: 56, y: 244, width: 300, height: 78 },
      lines = layoutVRText(c, text, box, 32);
    assert(lines.length > 0);
    for (const line of lines) {
      assert(line.x >= box.x);
      assert(line.y + line.height <= box.y + box.height);
      assert(line.width <= box.width);
    }
  }
  assert(VR_UI.label >= 32);
  assert(VR_UI.value >= 36);
  assert(VR_UI.detail >= 28);
  assert(VR_UI.radial >= 30);
  assert.equal(OPTIONS_PER_PAGE, 5);
});
test("floating wheel preserves all nine visible radial sectors, boundaries, transparent gaps and tool accessibility", () => {
  const f = fixture();
  try {
    f.model.setRequest("tool-wheel");
    assert.equal(EDITOR_TOOLS.length, 14);
    assert.equal(VR_WHEEL_TOOLS.length, 9);
    for (const { id, rect: r } of f.model.content().buttons) {
      if (!r || id === "options") continue;
      const dx = Math.max(r.x - WHEEL.x, WHEEL.x - r.x - r.width, 0);
      const dy = Math.max(r.y - WHEEL.y, WHEEL.y - r.y - r.height, 0);
      assert(Math.hypot(dx, dy) > WHEEL.outer, `${id} covers a radial sector`);
    }
    for (let i = 0; i < VR_WHEEL_TOOLS.length; i++) {
      const angle = -Math.PI / 2 + (i * Math.PI * 2) / VR_WHEEL_TOOLS.length;
      for (const r of [WHEEL.inner + 0.01, 250, WHEEL.outer - 0.01])
        assert.equal(
          f.model.hit(WHEEL.x + Math.cos(angle) * r, WHEEL.y + Math.sin(angle) * r),
          `tool:${VR_WHEEL_TOOLS[i].id}`,
        );
      assert.equal(
        f.model.hit(
          WHEEL.x + Math.cos(angle) * (WHEEL.outer + 1),
          WHEEL.y + Math.sin(angle) * (WHEEL.outer + 1),
        ),
        null,
      );
    }
    for (let i = 0; i < VR_WHEEL_TOOLS.length; i++)
      for (let j = i + 1; j < VR_WHEEL_TOOLS.length; j++) {
        const ai = -Math.PI / 2 + (i * Math.PI * 2) / VR_WHEEL_TOOLS.length,
          aj = -Math.PI / 2 + (j * Math.PI * 2) / VR_WHEEL_TOOLS.length;
        assert(
          Math.abs(Math.cos(ai) - Math.cos(aj)) * WHEEL.labelRadius >= 156 - 1e-8 ||
            Math.abs(Math.sin(ai) - Math.sin(aj)) * WHEEL.labelRadius >= 118 - 1e-8,
          "floating cards overlap",
        );
      }
    for (const t of VR_WHEEL_TOOLS) {
      f.model.activate(`tool:${t.id}`);
      if (t.id === "cut") {
        assert.equal(f.model.page, "cut");
      } else {
        assert.equal(f.tools.active, t.id);
        assert.equal(f.model.page, "tool-options");
      }
      f.model.activate("tools");
    }
    assert.equal(f.layers.undoCount, 0);
  } finally {
    f.dispose();
  }
});
test("icon and caption stay centred as a unit when a label wraps", () => {
  const box = { x: 95, y: 41, width: 156, height: 118 };
  for (const label of ["Brush", "Edit Spline"]) {
    const rows = [];
    const ctx = canvasContext({ fillText: (text, x, y) => rows.push({ text, x, y }) });
    let icon;
    drawVRIconLabel(ctx, box, label, VR_UI.radial, VR_UI.text, 50, (x, y, size) => {
      icon = { x, y, size };
    });
    assert.equal(rows.map((row) => row.text).join(" "), label);
    assert.equal(icon.x, box.x + box.width / 2);
    assert(rows.every((row) => row.x === icon.x));
    const above = icon.y - icon.size / 2 - box.y;
    const below = box.y + box.height - (rows.at(-1).y + VR_UI.radial * 1.05);
    assert(above >= 6 && Math.abs(above - below) < 0.01);
    assert(icon.size > 0 && icon.y + icon.size / 2 < rows[0].y);
  }
});
test("wheel silhouettes are distinct, fit the icon box and match the Controller tips paths", () => {
  const silhouettes = new Set();
  for (const { id } of VR_WHEEL_TOOLS) {
    const paths = [];
    let path = "",
      extent = 0;
    const command =
      (letter) =>
      (...values) => {
        path += letter + values.join(" ");
        for (const value of values) extent = Math.max(extent, Math.abs(value));
      };
    const ctx = canvasContext({
      beginPath() {
        path = "";
        extent = 0;
      },
      moveTo: command("M"),
      lineTo: command("L"),
      quadraticCurveTo: command("Q"),
      bezierCurveTo: command("C"),
      closePath: command("Z"),
      fill(rule) {
        assert.equal(rule, "evenodd", id);
        assert.match(path, /^M.+Z$/, id);
        assert(extent <= 30, id);
        silhouettes.add(path);
        paths.push(path);
      },
      stroke() {
        assert(extent + this.lineWidth / 2 <= 30, id);
        paths.push(path);
      },
    });
    assert(drawVRToolIcon(ctx, id), id);
    const svg = vrToolTipIcon(id);
    assert.deepEqual(
      Array.from(svg.matchAll(/<path d="([^"]+)"/g), (match) => match[1]),
      paths,
      id,
    );
  }
  assert.equal(silhouettes.size, VR_WHEEL_TOOLS.length);
});
test("wheel captions and labelled navigation icons stay centred as a unit", () => {
  const c = canvas(),
    f = fixture(),
    view = new XRMenuView(f.model);
  const icons = new Map();
  const draw = view.icon.bind(view);
  view.icon = (id, x, y, colour, size) => {
    icons.set(id, { x, y, size });
    draw(id, x, y, colour, size);
  };
  try {
    view.place(new Vector3(), new Quaternion());
    for (const request of ["tool-wheel", "layers", "world"]) {
      icons.clear();
      c.calls.length = 0;
      view.update(request, undefined, undefined, 0, true);
      for (const button of f.model.content().buttons.filter((b) => b.glyph)) {
        const icon = icons.get(button.glyph),
          [cx, cy] = center(button);
        const label = c.calls.find(
          (call) => call.kind === "text" && call.text === button.label && call.y === cy,
        );
        assert(label, button.label);
        const width = button.label.length * VR_UI.detail * 0.52;
        const left = icon.x - icon.size / 2,
          right = label.x + width;
        assert.equal(icon.y, cy);
        assert(Math.abs((left + right) / 2 - cx) < 0.01, button.glyph);
        assert(left > button.rect.x && right < button.rect.x + button.rect.width);
        assert(label.x > icon.x + icon.size / 2);
      }
      assert(icons.has("world"));
      if (request !== "tool-wheel") continue;
      const captions = c.calls.filter(
        (call) => call.kind === "text" && call.font === `600 ${VR_UI.radial}px sans-serif`,
      );
      assert.equal(captions.length, VR_WHEEL_TOOLS.length);
      for (const [i, tool] of VR_WHEEL_TOOLS.entries()) {
        const icon = icons.get(tool.id),
          label = captions[i];
        const angle = -Math.PI / 2 + (i * Math.PI * 2) / VR_WHEEL_TOOLS.length;
        const x = WHEEL.x + Math.cos(angle) * WHEEL.labelRadius;
        const y = WHEEL.y + Math.sin(angle) * WHEEL.labelRadius;
        assert(Math.abs(icon.x - x) < 0.01 && icon.x === label.x, tool.id);
        const top = icon.y - icon.size / 2;
        const bottom = label.y + VR_UI.radial * 1.05;
        assert(Math.abs((top + bottom) / 2 - y) < 0.01, tool.id);
        assert(top > y - 59 && bottom < y + 59 && label.y > icon.y + icon.size / 2, tool.id);
      }
    }
  } finally {
    view.dispose();
    f.dispose();
    c.restore();
  }
});
test("wheel drawing clears alpha and omits the full panel backing; rectangular palettes keep rounded backing", () => {
  const c = canvas(),
    f = fixture(),
    view = new XRMenuView(f.model);
  try {
    view.place({ x: 0, y: 1.6, z: 0 }, { x: 0, y: 0, z: 0, w: 1 });
    view.update("tool-wheel", undefined, undefined, 0, true);
    assert(c.calls.some((x) => x.kind === "clear"));
    assert(!c.calls.some((x) => x.kind === "rect" && x.args[2] === MENU_SIZE));
    assert(!c.calls.some((x) => x.kind === "move" && x.args[0] === 36 && x.args[1] === 4));
    assert(c.calls.filter((x) => x.kind === "text").some((x) => x.text === "Tube"));
    c.calls.length = 0;
    view.update("layers", undefined, undefined, 200, true);
    assert(c.calls.some((x) => x.kind === "move" && x.args[0] === 36 && x.args[1] === 4));
    assert.equal(view.mesh.material.depthTest, false);
    assert.equal(view.mesh.material.transparent, true);
  } finally {
    view.dispose();
    f.dispose();
    c.restore();
  }
});
test("two-line shortcuts stay centred and long names leave room for warnings", () => {
  const rows = [];
  const ctx = canvasContext({
    fillText(text, x, y) {
      rows.push({ text, x, y });
    },
  });
  const box = { x: 40, y: 140, width: 250, height: 78 };
  for (const name of ["Precision settings", "Visual inspection", "Exact transforms"]) {
    rows.length = 0;
    drawVRInlineIconLabel(ctx, box, name, VR_UI.text, (x, y, size) => {
      assert(x - size / 2 >= box.x);
      assert.equal(y, box.y + box.height / 2);
    });
    assert.equal(rows.map((r) => r.text).join(" "), name);
    for (const row of rows) {
      assert(row.x + ctx.measureText(row.text).width <= box.x + box.width);
      assert(row.y - VR_UI.detail / 2 >= box.y && row.y + VR_UI.detail / 2 <= box.y + box.height);
    }
  }
  rows.length = 0;
  drawVRCardText(
    ctx,
    { ...box, width: 566, height: 82 },
    "x".repeat(128),
    undefined,
    VR_UI.label,
    VR_UI.text,
    VR_UI.muted,
    "left",
  );
  assert.equal(rows.length, 2);
  assert(rows.every((r) => r.x === box.x && r.y >= box.y && r.y + VR_UI.label <= box.y + 82));
  rows.length = 0;
  drawVRCardText(ctx, box, "x".repeat(128), "Exits VR", VR_UI.label, VR_UI.text, VR_UI.warning);
  assert.equal(rows.at(-1).text, "Exits VR");
  assert(rows.at(-1).y + VR_UI.detail <= box.y + box.height);
});
test("Layers fits eight full rows with icon-only locks and eyes and returns to the same row after Options", (t) => {
  const c = canvas(),
    f = fixture(),
    view = new XRMenuView(f.model);
  t.after(() => {
    view.dispose();
    f.dispose();
    c.restore();
  });
  for (let i = 1; i < 10; i++) f.layers.create(64);
  f.model.setRequest("layers");
  const visibleRows = (content) =>
    content.buttons.filter(
      (b) =>
        b.layerInfo && b.rect.y >= b.clip.y && b.rect.y + b.rect.height <= b.clip.y + b.clip.height,
    );
  const start = view.menuContent();
  assert.equal(visibleRows(start).length, 8);
  assert(visibleRows(start).every((row) => row.rect.width >= 600));
  view.scrollOffset = start.scroll.max;
  const end = view.menuContent();
  assert.equal(visibleRows(end).length, 8);
  const last = visibleRows(end).at(-1);
  assert.notEqual(last.id, visibleRows(start).at(-1).id);
  const id = last.id.slice("select:".length);
  for (const target of ["visible", "locked"]) {
    const b = end.buttons.find((b) => b.id === target + ":" + id);
    assert.equal(f.model.hit(...center(b), end), b.id);
    assert(b.hint && b.label);
    view.button(b);
  }
  assert(!c.calls.some((call) => call.kind === "text"));
  f.model.activate("hier:node:" + id, end);
  const options = view.menuContent();
  assert(!options.scroll);
  f.model.activate("hier:list", options);
  assert.equal(visibleRows(view.menuContent()).at(-1).id, last.id);
  view.close();
  f.model.setRequest("layers");
  assert.equal(view.menuContent().scroll.offset, 0);
});
test("Reference tiles clip the upright image, align state labels and keep the filename if the bitmap closes", (t) => {
  const c = canvas(),
    f = fixture(),
    view = new XRMenuView(f.model);
  t.after(() => {
    view.dispose();
    f.dispose();
    c.restore();
  });
  const bitmap = { width: 1200, height: 900 },
    button = {
      id: "reference-select:front",
      label: "Front.png",
      detail: "Locked · Visible",
      rect: { x: 40, y: 398, width: 524, height: 480 },
      referenceImage: { bitmap, textureId: 3, flipX: false },
    };
  const ops = [];
  c.ctx.clip = () => ops.push(["clip"]);
  c.ctx.scale = (...args) => ops.push(["scale", ...args]);
  c.ctx.drawImage = (...args) => ops.push(["image", ...args]);
  c.ctx.createLinearGradient = () => ({ addColorStop() {} });
  const render = () => {
    c.calls.length = ops.length = 0;
    view.button(button);
    return c.calls.find((call) => call.text === button.detail).y;
  };
  const base = render();
  assert.deepEqual(ops, [["clip"], ["scale", 1, -1], ["image", bitmap, 0, 0, 524, 393]]);
  button.label = "Side view with vents and screw positions.png";
  button.referenceImage.flipX = true;
  assert.equal(render(), base);
  assert.deepEqual(ops[1], ["scale", -1, -1]);
  button.rect.height = 146;
  render();
  const [, , , , width, height] = ops[2];
  assert.equal(width / height, bitmap.width / bitmap.height);
  assert(height <= button.rect.height);
  assert(
    c.calls.filter((v) => v.kind === "text").every((v) => v.y >= 398 && v.y + VR_UI.detail <= 544),
  );
  bitmap.width = bitmap.height = 0;
  button.label = "Front.png";
  render();
  assert(!ops.length);
  assert(c.calls.some((call) => call.text === button.label));
});
test("Paint and Mask carry their current state across option pages", (t) => {
  const f = fixture();
  t.after(f.dispose);
  f.model.setRequest("tool-wheel");
  f.model.activate("tool:paint");
  const blue = "paint-swatch:#3a9dd9";
  f.model.activate(blue);
  const paint = f.model.content();
  const swatch = paint.buttons.find((b) => b.id === blue);
  assert(swatch.selected);
  assert.equal(swatch.label, "Blue");
  assert.match(paint.subtitle, /Blue/);
  f.model.activate("next");
  const second = f.model.content();
  assert.match(second.subtitle, /Blue/);
  assert(second.labels.some((l) => l.text.startsWith("Page 2 /")));
  f.model.activate("tools");
  f.model.activate("tool:mask");
  for (const page of [1, 2]) {
    const mask = f.model.content();
    assert.match(mask.subtitle, /Overlay (on|off)/);
    assert(mask.labels.some((l) => l.text.startsWith("Page " + page + " /")));
    assert(!mask.buttons.some((b) => b.detail === "One Undo action"));
    if (page === 1) f.model.activate("next");
  }
});
test("every option row, slider, layer row, page navigation and scale control remains bounded and disjoint", () => {
  const f = fixture();
  try {
    for (let i = 1; i < 8; i++) f.layers.create(64);
    f.model.setRequest("layers");
    const validate = (content) => {
      const rects = content.buttons.filter((b) => b.rect);
      for (const b of rects) {
        const r = b.rect;
        assert(
          r.x >= 0 &&
            r.y >= 0 &&
            r.x + r.width <= MENU_SIZE &&
            r.y + r.height <= (b.glyph ? MENU_SIZE : 1039),
        );
        assert.equal(f.model.hit(...center(b)), b.id);
        for (const other of rects) {
          if (b === other) continue;
          const s = other.rect;
          assert(
            r.x + r.width <= s.x ||
              s.x + s.width <= r.x ||
              r.y + r.height <= s.y ||
              s.y + s.height <= r.y,
            `${b.id} overlaps ${other.id}`,
          );
        }
      }
      for (const l of content.labels)
        if (l.width) {
          assert(l.x + l.width <= MENU_SIZE);
          assert(l.y + l.height < 1040);
        }
    };
    validate(f.model.content());
    for (const tool of EDITOR_TOOLS) {
      f.model.setRequest(null);
      f.model.setRequest("tool-wheel");
      f.tools.select(tool.id);
      f.model.page = "tool-options";
      let pages = 0;
      for (;;) {
        validate(f.model.content());
        assert(++pages < 12);
        if (f.model.content().buttons.find((b) => b.id === "next").disabled) break;
        f.model.activate("next");
      }
      assert.equal(pages, Math.ceil(f.tools.options().length / OPTIONS_PER_PAGE));
    }
  } finally {
    f.dispose();
  }
});
test("UI scale is display-only and round-trips through native files and the actual recovery worker", async () => {
  const f = fixture(),
    oldWorker = globalThis.Worker;
  globalThis.Worker = RecoveryBrowserWorker;
  try {
    const values = f.layers.active.volume.values.slice(),
      transform = structuredClone(f.layers.active.layer.transform),
      mesher = f.layers.active.mesher,
      geometry = f.layers.active.surface.group.children.map((m) => m.geometry);
    f.model.setRequest("tool-wheel");
    for (const size of ["large", "normal"]) {
      f.model.activate("ui-scale");
      assert.equal(f.layers.display.vrUiScale, size);
      const display = f.layers.display.snapshot(
          f.layers.project.id,
          f.layers.project.layerStack.layers,
        ),
        saved = saveSculptProject(f.layers.project, display),
        opened = openSculptProject(saved),
        restored = new LayerDisplayPreferences();
      restored.restore(opened.id, opened.layerStack.layers, opened.displayPreferences);
      assert.equal(restored.vrUiScale, size);
      const encoded = await encodeRecovery(
        f.layers,
        settings,
        display,
        undefined,
        new AbortController().signal,
        () => true,
      );
      assert.deepEqual(encoded.data, saved);
    }
    assert.deepEqual(f.layers.active.volume.values, values);
    assert.deepEqual(f.layers.active.layer.transform, transform);
    assert.equal(f.layers.active.mesher, mesher);
    assert.deepEqual(
      f.layers.active.surface.group.children.map((m) => m.geometry),
      geometry,
    );
    assert.equal(f.layers.undoCount, 0);
    assert.equal(f.layers.redoCount, 0);
    assert(
      !(
        "vrUiScale" in
        f.layers.display.snapshot(f.layers.project.id, f.layers.project.layerStack.layers)
      ),
    );
    assert.throws(() => validateProjectDisplay({ mode: "clay", colours: {}, vrUiScale: 5 }, []));
  } finally {
    globalThis.Worker = oldWorker;
    f.dispose();
  }
});
test("all UI sizes keep ray UV hits and cursor aligned while sculpture/workspace scale remains untouched", () => {
  const c = canvas(),
    f = fixture(),
    view = new XRMenuView(f.model);
  try {
    const root = new Group(),
      workspace = new Group();
    root.add(view.mesh);
    workspace.add(f.layers.group);
    workspace.scale.setScalar(0.4);
    workspace.position.set(2, 1, -1);
    view.place({ x: 0, y: 1.6, z: 0 }, { x: 0, y: 0, z: 0, w: 1 });
    const tool = state();
    for (const [size, factor] of Object.entries(VR_UI_SCALES)) {
      f.layers.display.vrUiScale = size;
      view.update("tool-wheel", tool, undefined, 0, true);
      const a = -Math.PI / 2 + (7 * Math.PI * 2) / VR_WHEEL_TOOLS.length,
        x = WHEEL.x + Math.cos(a) * WHEEL.labelRadius,
        y = WHEEL.y + Math.sin(a) * WHEEL.labelRadius;
      view.update("tool-wheel", tool, pose(view, x, y), 200, true);
      assert.equal(view.mesh.scale.x, factor);
      assert.equal(f.model.hover, `tool:${VR_WHEEL_TOOLS[7].id}`);
      assert(view.cursor.visible);
      const world = view.cursor.getWorldPosition(new Vector3());
      assert(
        world.distanceTo(
          new Vector3(
            (x / MENU_SIZE - 0.5) * 0.72,
            (0.5 - y / MENU_SIZE) * 0.72,
            0.002,
          ).applyMatrix4(view.mesh.matrixWorld),
        ) < 1e-6,
      );
      assert.equal(workspace.scale.x, 0.4);
      assert.equal(f.layers.active.layer.transform.scale[0], 1);
    }
    view.close();
    assert(!view.cursor.visible);
    assert(!view.mesh.visible);
  } finally {
    view.dispose();
    f.dispose();
    c.restore();
  }
});
test("disabled, hover, selected and active slider states have distinct non-colour-only affordances", () => {
  const idle = vrControlStyle(),
    hover = vrControlStyle(false, true),
    selected = vrControlStyle(false, false, true),
    active = vrControlStyle(false, false, false, true),
    disabled = vrControlStyle(true);
  assert.notEqual(idle.fill, hover.fill);
  assert.notEqual(idle.stroke, selected.stroke);
  assert(hover.lineWidth > idle.lineWidth);
  assert(selected.lineWidth > hover.lineWidth);
  assert.equal(vrControlStyle(false, true, true).lineWidth, selected.lineWidth);
  assert.notEqual(active.fill, hover.fill);
  assert.notEqual(disabled.text, idle.text);
  const c = canvas(),
    f = fixture(),
    view = new XRMenuView(f.model);
  try {
    view.place({ x: 0, y: 1.6, z: 0 }, { x: 0, y: 0, z: 0, w: 1 });
    const s = state();
    view.update("tool-wheel", s, undefined, 0, true);
    f.model.activate("options");
    const next = f.model.content().buttons.find((b) => b.id === "prev");
    view.update("tool-wheel", s, pose(view, ...center(next)), 200, true);
    assert.equal(f.model.hover, "prev");
    assert.equal(view.cursor.material.color.getHexString(), VR_UI.disabled.slice(1));
    const before = f.model.optionPage;
    s.buttons.trigger = { pressed: true, rawValue: 1, justPressed: true };
    view.update("tool-wheel", s, pose(view, ...center(next)), 216, true);
    assert.equal(f.model.optionPage, before);
  } finally {
    view.dispose();
    f.dispose();
    c.restore();
  }
});
function feedbackMenu(t, request, instant = () => false, canvasFeedback = true) {
  const c = canvas(),
    f = fixture(),
    tool = state(),
    view = new XRMenuView(f.model, undefined, { canvasFeedback, instant });
  t.after(() => {
    view.dispose();
    f.dispose();
    c.restore();
  });
  view.place(new Vector3(), new Quaternion());
  const frame = (time, ray) => view.update(request, tool, ray, time, true);
  frame(0);
  const rayFor = (id) => {
    const b = view.content.buttons.find((button) => button.id === id);
    if (b.rect) return pose(view, ...center(b));
    const angle = -Math.PI / 2 + (b.sector * Math.PI * 2) / VR_WHEEL_TOOLS.length;
    return pose(
      view,
      WHEEL.x + Math.cos(angle) * WHEEL.labelRadius,
      WHEEL.y + Math.sin(angle) * WHEEL.labelRadius,
    );
  };
  return { view, tool, frame, rayFor, calls: c.calls };
}
for (const [request, id] of [
  ["tool-wheel", "tool:smooth"],
  ["world", "world:lighting"],
])
  test(`${id} stays fixed while the fill spreads and stops repainting at rest`, (t) => {
    const { view, frame, rayFor } = feedbackMenu(t, request);
    const ray = rayFor(id);
    const targets = () =>
      view.content.buttons.map(({ id, rect, sector }) => ({ id, rect, sector }));
    const original = structuredClone(targets());
    const anchor = view.mesh.matrixWorld.clone();
    for (const time of [10, 50, 110, 160]) {
      frame(time, ray);
      assert.equal(view.model.hover, id);
      assert.equal(view.animating, time < 155);
      assert.deepEqual(targets(), original);
      assert.deepEqual(view.mesh.matrixWorld, anchor);
    }
    const settled = view.paintCount;
    for (let i = 1; i <= 90; i++) frame(160 + i * 12, ray);
    assert.equal(view.paintCount, settled);
  });
test("a quick sweep keeps Clay selected until the first press on the new target", (t) => {
  const { view, tool, frame, rayFor } = feedbackMenu(t, "tool-wheel");
  const smooth = rayFor("tool:smooth");
  for (const [i, id] of ["tool:smooth", "tool:flatten", "tool:inflate"].entries()) {
    frame(10 + i * 12, rayFor(id));
    assert.equal(view.model.hover, id);
    assert.equal(view.animating, true);
    assert(view.content.buttons.find((b) => b.id === "tool:clay").selected);
  }
  // Move back and press on the same frame, before any fill has settled.
  tool.buttons.trigger = { pressed: true, rawValue: 1, justPressed: true };
  frame(46, smooth);
  assert.equal(view.model.tools.active, "smooth");
  assert.equal(view.model.page, "tool-options");
  assert.equal(view.animating, false);
});
test("a disabled target explains the restriction immediately and closing cancels feedback", (t) => {
  const { view, frame, rayFor, calls } = feedbackMenu(t, "tool-options");
  const next = rayFor("next");
  frame(10, next);
  assert(view.animating);
  calls.length = 0;
  frame(20, rayFor("prev"));
  assert.equal(view.animating, false);
  assert(calls.some((call) => call.text === "First page" && call.colour === VR_UI.warning));
  frame(30, next);
  assert(view.animating);
  view.close();
  const count = view.paintCount;
  assert.equal(view.animating, false);
  assert.equal(view.advanceFeedback(60), false);
  assert.equal(view.paintCount, count);
});
test("instant feedback settles an in-flight highlight and never schedules more paints", (t) => {
  let instant = false;
  const { view, frame, rayFor } = feedbackMenu(t, "tool-wheel", () => instant);
  frame(10, rayFor("world"));
  assert(view.animating);
  instant = true;
  assert.equal(view.advanceFeedback(24), false);
  assert.equal(view.animating, false);
  const build = rayFor("build");
  frame(40, build);
  assert.equal(view.model.hover, "build");
  assert.equal(view.animating, false);
  const count = view.paintCount;
  frame(60, build);
  frame(200, build);
  assert.equal(view.paintCount, count);
});
test("headset feedback shares the cached texture and respects live system motion changes", (t) => {
  const motion = { matches: false };
  const previous = globalThis.matchMedia;
  globalThis.matchMedia = (query) =>
    query === "(prefers-reduced-motion: reduce)" ? motion : { matches: false };
  t.after(() => {
    if (previous) globalThis.matchMedia = previous;
    else delete globalThis.matchMedia;
  });
  const { view, frame, rayFor } = feedbackMenu(t, "tool-wheel", undefined, false);
  const smooth = rayFor("tool:smooth");
  frame(1, smooth);
  const texture = view.mesh.material.map,
    version = texture.version,
    count = view.paintCount;
  for (let i = 1; i <= 360; i++) {
    frame(1 + i * 11, smooth);
    assert.equal(view.animating, i * 11 < 145);
  }
  assert.equal(view.paintCount, count);
  assert.equal(view.mesh.material.map, texture);
  assert.equal(texture.version, version);
  const favourite = rayFor("favourite:edit");
  frame(4100, favourite);
  assert(view.animating);
  motion.matches = true;
  frame(4110, favourite);
  assert(!view.animating);
  frame(4120, smooth);
  assert(!view.animating);
  motion.matches = false;
  frame(4130, smooth);
  assert(!view.animating, "restoring motion should wait for a new aim");
  frame(4140, favourite);
  assert(view.animating);
  frame(4150, undefined);
  assert.equal(view.model.hover, null);
  assert(!view.animating);
});
test("side diagnostics/performance panels retain separation at every scale, lifecycle and depth semantics", () => {
  const c = canvas(),
    d = new XRDiagnostics(),
    p = new XRPerformancePanel();
  try {
    for (const factor of Object.values(VR_UI_SCALES)) {
      d.start();
      p.start();
      d.setUIScale(factor);
      p.setUIScale(factor);
      d.place({ x: 0, y: 1.6, z: 0 }, { x: 0, y: 0, z: 0, w: 1 });
      p.place({ x: 0, y: 1.6, z: 0 }, { x: 0, y: 0, z: 0, w: 1 });
      assert.equal(d.group.scale.x, factor);
      assert.equal(p.mesh.scale.x, factor);
      assert(d.group.position.x - 0.31 * factor > 0.36 * factor);
      assert(p.mesh.position.x + 0.31 * factor < -0.36 * factor);
      d.stop();
      p.stop();
      assert(!d.group.visible);
      assert(!p.mesh.visible);
    }
  } finally {
    d.dispose();
    p.dispose();
    c.restore();
  }
});
