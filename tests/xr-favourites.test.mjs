import assert from "node:assert/strict";
import test from "node:test";
import { EditorToolState } from "../work/test-build/editor-tool-state.mjs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { LayerStack, SculptProject, SdfLayer } from "../work/test-build/layers.mjs";
import { SDFVolume } from "../work/test-build/sdf.mjs";
import { ShapePreviewModel } from "../work/test-build/shape-preview.mjs";
import { XRMenuModel } from "../work/test-build/xr-menu-model.mjs";

function setup(t) {
  function project(name) {
    const stack = new LayerStack([
      new SdfLayer(new SDFVolume(17), { id: "layer:base", name, order: 0 }),
      new SdfLayer(new SDFVolume(17), { id: "layer:lid", name: "Lid", order: 1 }),
    ]);
    const layers = new IndependentLayers(
      new SculptProject(stack, {
        mode: "add",
        radius: 0.22,
        strength: 0.35,
        hardness: 0,
        camera: { position: [2, 2, 3], target: [0, 0, 0] },
      }),
    );
    t.after(() => layers.dispose());
    return layers;
  }
  let current = project("Base");
  const tools = new EditorToolState({
    layers: () => current,
    shape: new ShapePreviewModel(current.project.activeLayerId),
    settings: () => current.project.settings,
    mode: () => "sculpt",
    busy: () => false,
    changed() {},
  });
  const menu = new XRMenuModel(tools);
  const button = (id) => menu.content().buttons.find((b) => b.id === id);
  function choose(...ids) {
    for (const id of ids) {
      const rendered = menu.content();
      const target = rendered.buttons.find((b) => b.id === id);
      assert(target && !target.disabled, `${id} unavailable on ${rendered.title}`);
      menu.activate(id, rendered);
    }
  }
  menu.setRequest("tool-wheel");
  choose("favourite:edit", "favourite:pick:layers");
  assert.equal(menu.page, "tool-wheel");
  return { menu, layers: current, button, choose, swap: () => (current = project("Replacement")) };
}

test("Layer options follows the selected layer or group without changing the active source", (t) => {
  const { menu, layers, button, choose } = setup(t);
  choose("favourite:open");
  assert.match(menu.content().subtitle, /Base/);
  choose("hier:list", "select:layer:lid", "tools", "favourite:open");
  assert.equal(menu.content().title, "LAYER OPTIONS");
  assert.match(menu.content().subtitle, /Lid/);
  assert(button("hier:duplicate"));
  assert.equal(layers.undoCount, 0);

  menu.setRequest(null);
  const group = layers.createGroup("Assembly");
  layers.reparent("layer:lid", group);
  layers.selectGroup(group);
  const before = layers.undoCount;
  menu.setRequest("tool-wheel");
  choose("favourite:open");
  assert.equal(menu.content().title, "GROUP OPTIONS");
  assert.match(menu.content().subtitle, /Assembly/);
  assert(button("hier:ungroup"));
  assert.equal(layers.selectedGroupId, group);
  assert.equal(layers.project.activeLayerId, "layer:lid");
  assert.equal(layers.undoCount, before);
});

test("A pinned layer keeps lock and visibility restrictions and a route back to Layers", (t) => {
  const { menu, layers, button, choose } = setup(t);
  const group = layers.createGroup("Assembly");
  layers.reparent("layer:base", group);
  layers.select("layer:base");
  layers.setNodeFlag(group, "locked", true);
  choose("favourite:open");
  assert.match(menu.content().subtitle, /Locked by parent/);
  assert(button("hier:rename").disabled);
  assert.equal(button("hier:rename").disabledReason, "Unlock ‘Assembly’ first");
  assert.equal(menu.content().footer, "Unlock ‘Assembly’ first");
  choose("hier:list");
  assert(button(`locked:${group}`));
  layers.setNodeFlag(group, "locked", false);
  layers.setFlag("layer:base", "visible", false);
  choose("tools", "favourite:open");
  assert.match(menu.content().subtitle, /Hidden/);
  assert(button("hier:transform").disabled);
  assert.match(button("hier:transform").disabledReason, /Show this layer/);
  assert(!button("hier:rename").disabled);
});

test("Changing selection invalidates a rendered Delete before the next menu refresh", (t) => {
  const { menu, layers, button, choose } = setup(t);
  choose("favourite:open");
  const rendered = menu.content();
  assert(!button("hier:delete-layer").disabled);
  layers.select("layer:lid");
  menu.activate("hier:delete-layer", rendered);
  assert.equal(menu.content().title, "LAYERS");
  assert(button("select:layer:lid").selected);
  assert.equal(layers.project.layerStack.layers.length, 2);
  assert.equal(layers.undoCount, 0);
  choose("tools", "favourite:open");
  menu.activate("hier:delete-layer", rendered);
  assert.equal(layers.project.layerStack.layers.length, 2, "ignore presses from an earlier visit");
  const lid = menu.content();
  layers.setFlag("layer:lid", "locked", true);
  menu.activate("hier:delete-layer", lid);
  assert.equal(layers.project.layerStack.layers.length, 2);
  assert(button("hier:delete-layer").disabled);
  const locked = menu.content();
  layers.setFlag("layer:lid", "locked", false);
  menu.activate("hier:delete-layer", locked);
  assert.equal(layers.project.layerStack.layers.length, 2, "respect the visible lock as well");
});

test("A project swap discards a pending rename even when the new layer has the same ID", (t) => {
  const { menu, layers, choose, swap } = setup(t);
  choose("favourite:open", "hier:rename", "hier:key-clear", "hier:key:x");
  const rendered = menu.content();
  assert(rendered.buttons.some((b) => b.id === "hier:rename-done" && !b.disabled));
  const replacement = swap();
  assert.equal(menu.content().title, "LAYERS");
  menu.activate("hier:rename-done", rendered);
  assert.equal(layers.active.layer.name, "Base");
  assert.equal(replacement.active.layer.name, "Replacement");
  assert.equal(replacement.undoCount, 0);
  choose("tools", "favourite:open");
  assert.match(menu.content().subtitle, /Replacement/);
});
