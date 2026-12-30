import assert from "node:assert/strict";
import test from "node:test";
import { Matrix4 } from "three";
import { createHeadlessEditor } from "../scripts/headless-enclosure.mjs";
import { PrecisionTools } from "../work/test-build/precision-tools.mjs";
import { identityTransform } from "../work/test-build/transform.mjs";

function setup(t) {
  const { layers } = createHeadlessEditor();
  const tools = new PrecisionTools(() => layers);
  tools.sync();
  t.after(() => {
    tools.dispose();
    layers.dispose();
  });
  const button = (id) => tools.content().buttons.find((b) => b.id === id);
  const choose = (id) => {
    const b = button(id);
    assert(b && !b.disabled, `${id} unavailable on ${tools.content().title}`);
    assert(tools.activate(id), id);
  };
  return { layers, tools, button, choose };
}

function checkTargets({ title, buttons }) {
  assert.equal(new Set(buttons.map((b) => b.id)).size, buttons.length, title);
  for (const [index, { id, rect: r }] of buttons.entries()) {
    assert(r.x >= 0 && r.x + r.width <= 1152 && r.y >= 140 && r.y + r.height < 1048, id);
    assert(r.width >= 140 && r.height >= 74, id);
    for (const { id: other, rect: s } of buttons.slice(index + 1)) {
      assert(
        r.x + r.width <= s.x ||
          s.x + s.width <= r.x ||
          r.y + r.height <= s.y ||
          s.y + s.height <= r.y,
        `${title} · ${id} overlaps ${other}`,
      );
    }
  }
}

test("Build opens each panel directly after any menu depth and keeps Back in one place", (t) => {
  const { tools, button, choose } = setup(t);
  const roots = [
    ["measure", "precision:distance", "precision:annotations"],
    ["transform", "precision:field:px", "precision:field:width"],
    ["shapes", "primitive:types", "primitive:types"],
    ["array", "primitive:array-count"],
    ["assembly", "assembly:pick-fit", "assembly:connectors"],
    ["enclosure", "enclosure:stage", "enclosure:field:clearanceMm"],
    ["settings", "precision:unit", "precision:field:angle"],
  ];
  let position;
  for (const [destination, control, nested] of [...roots, ...roots.toReversed()]) {
    tools.openBuild(destination);
    checkTargets(tools.content());
    assert(button(control), destination);
    assert(!button("world:home"));
    const back = button("build:back");
    assert(back && !back.disabled, destination);
    position ??= back.rect;
    assert.deepEqual(back.rect, position);
    if (destination === "measure") assert(!button("precision:unit"));
    if (destination === "settings") assert(!button("precision:distance"));
    if (nested) {
      choose(nested);
      assert(!button("build:back"), nested);
      checkTargets(tools.content());
    }
  }
});

test("Build keeps digits, Apply and Cancel in the same place in all four number pads", (t) => {
  const { tools, choose } = setup(t);
  let positions;
  for (const [panel, field] of [
    ["shapes", "primitive:field:width"],
    ["assembly", "assembly:field:clearanceMM"],
    ["transform", "precision:field:px"],
    ["enclosure", "enclosure:field:clearanceMm"],
  ]) {
    tools.openBuild(panel);
    choose(field);
    const pad = tools.content();
    checkTargets(pad);
    const targets = ["7", "5", "0", "Delete digit", "Apply", "‹ Cancel entry"].map((label) =>
      pad.buttons.find((b) => b.label === label),
    );
    assert(targets.every(Boolean), panel);
    const rects = targets.map((b) => b.rect);
    positions ??= rects;
    assert.deepEqual(rects, positions);
    choose(targets[0].id);
    assert.match(tools.content().labels[0].text, /7/);
    choose(targets[3].id);
    assert(!tools.content().labels[0].text.includes("7"));
    choose(targets[5].id);
    assert(tools.content().buttons.some((b) => b.id === field));
  }
});

test("Keypad cancel leaves values unchanged and nested Back returns one level", (t) => {
  const { layers, tools, button, choose } = setup(t);
  tools.openBuild("transform");
  choose("precision:field:px");
  choose("precision:key:3");
  choose("precision:cancel");
  assert.equal(layers.transformNode.transform.position[0], 0);
  assert(button("build:back"));
  choose("precision:field:px");
  choose("precision:key:5");
  choose("precision:apply");
  assert.equal(layers.transformNode.transform.position[0], 0.05);
  layers.undo();
  assert.equal(layers.transformNode.transform.position[0], 0);

  tools.openBuild("assembly");
  choose("assembly:connectors");
  choose("assembly:connector-advanced");
  choose("assembly:field:socketDepthMM");
  checkTargets(tools.content());
  choose("assembly:key:9");
  choose("assembly:cancel-field");
  assert.equal(tools.primitives.assembly.connector.socketDepthMM, 6.5);
  choose("assembly:connector-advanced");
  choose("assembly:connectors");
  assert(button("build:back"));

  tools.openBuild("shapes");
  choose("primitive:types");
  choose("primitive:type:tapered-box");
  checkTargets(tools.content());
  choose("primitive:field:topWidth");
  choose("primitive:key:2");
  choose("primitive:cancel-field");
  assert.equal(tools.primitives.draft.topWidth, 0.3);
  choose("primitive:transform");
  choose("precision:primitives");
  assert(button("primitive:types"));
  assert(button("build:back"));
});

test("Switching Build panels retains enclosure drafts, review and active placement", async (t) => {
  const { layers, tools, button, choose } = setup(t);
  const { enclosure } = tools.primitives;
  tools.openBuild("enclosure");
  assert.doesNotMatch(tools.content().footer, /cancelled/i);
  const tool = {
    role: "tool",
    connected: true,
    tracked: true,
    connectionId: 1,
    handedness: "left",
  };
  tools.step(tool, undefined, false);
  choose("enclosure:field:clearanceMm");
  choose("enclosure:key:0");
  choose("enclosure:key:.");
  choose("enclosure:key:6");
  choose("enclosure:apply");
  await enclosure.stage();
  assert(enclosure.ready, enclosure.feedback);
  tools.openBuild("assembly");
  tools.step(tool, undefined, false);
  tools.openBuild("shapes");
  tools.openBuild("enclosure");
  assert.equal(enclosure.parameters.lid.clearanceMm, 0.6);
  assert.equal(button("enclosure:field:clearanceMm").detail, "0.6 mm");
  assert(enclosure.ready, enclosure.feedback);
  assert.equal(button("enclosure:confirm").disabled, false);
  assert.equal(layers.undoCount, 0);
  choose("enclosure:cancel");
  assert(!enclosure.ready);
  await enclosure.stage();
  assert(enclosure.ready, enclosure.feedback);
  tools.openBuild("array");
  tools.step({ ...tool, tracked: false }, undefined, false);
  assert(!enclosure.ready, "tracking loss still cancels a hidden preview");

  tools.openBuild("shapes");
  choose("primitive:place");
  tools.openBuild("array");
  tools.openBuild("shapes");
  assert(tools.primitives.placing);
  choose("primitive:cancel");
  assert(!tools.primitives.placing);
  assert.equal(layers.project.layerStack.layers.length, 1);
});

test("Measure and Check fit require fresh trigger presses after Build closes", async (t) => {
  const { layers, tools, button, choose } = setup(t);
  const box = { kind: "box", width: 0.2, height: 0.2, depth: 0.2 };
  const a = await layers.regeneratePrimitive(box);
  const b = await layers.regeneratePrimitive(box, undefined, undefined, {
    ...identityTransform(),
    position: [0.3, 0, 0],
  });
  const tool = {
    role: "tool",
    handedness: "left",
    connectionId: 1,
    connected: true,
    tracked: true,
    gripTracked: true,
    buttons: {},
  };
  const step = (pressed, x = 0, enabled = true, rawValue = Number(pressed)) => {
    tool.buttons.trigger = { pressed, justPressed: pressed, rawValue };
    assert(tools.step(tool, new Matrix4().makeTranslation(x, 0, 1), enabled));
  };
  tools.openBuild("measure");
  choose("precision:distance");
  tools.openBuild("settings");
  tools.openBuild("measure");
  assert.equal(tools.active, 2);
  step(true, 0, false);
  step(false, 0, true, 0.6);
  step(true);
  assert.equal(tools.pending.length, 0);
  step(false);
  step(true);
  assert.equal(tools.pending.length, 1);
  step(false);
  step(true, 0.3);
  assert.equal(tools.settings.measurements.length, 1);
  choose("precision:off");

  tools.openBuild("assembly");
  choose("assembly:pick-fit");
  const { assembly } = tools.primitives;
  assert(button("build:back") && button("assembly:cancel"));
  step(true, 0, false);
  step(false, 0, true, 0.6);
  step(true);
  assert.equal(assembly.picking, "first");
  step(false);
  step(true);
  assert.equal(assembly.partA, a.id);
  tools.openBuild("shapes");
  tools.openBuild("assembly");
  step(true, 0.3, false);
  step(true, 0.3);
  assert.equal(assembly.picking, "second");
  step(false, 0.3);
  step(true, 0.3);
  assert.equal(assembly.partB, b.id);
  assert.equal(assembly.picking, null);
  const deadline = performance.now() + 2000;
  while (assembly.checking && performance.now() < deadline)
    await new Promise((resolve) => setTimeout(resolve, 5));
  assert(assembly.fitResult, assembly.status);
});
