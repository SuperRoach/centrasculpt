import assert from "node:assert/strict";
import test from "node:test";
import { isWrite, validateCall } from "../scripts/agent-schemas.mjs";
import { createHeadlessEditor } from "../scripts/headless-enclosure.mjs";
import { AdaptiveDetail, detailBox } from "../work/test-build/adaptive-detail.mjs";
import { agentExecutor } from "../work/test-build/agent-access.mjs";
import { inspectComponents, planComponentFeature } from "../work/test-build/agent-components.mjs";
import { componentMounting, refitMounting } from "../work/test-build/component-view.mjs";
import { EnclosureControls } from "../work/test-build/enclosure-controls.mjs";
import { DEFAULT_ENCLOSURE } from "../work/test-build/enclosure-recipe.mjs";
import { linkedFeatureWarnings, suggestEnclosure } from "../work/test-build/enclosure-sizing.mjs";
import { renameNative } from "../work/test-build/library-codec.mjs";
import { openSculptProject, saveSculptProject } from "../work/test-build/project.mjs";

const p = { ...DEFAULT_ENCLOSURE, innerWidthMm: 100, innerDepthMm: 64, innerHeightMm: 30 };
const record = (preset, extra = {}) => ({
  id: preset,
  preset,
  visible: true,
  positionMm: [0, 0, 0],
  rotation: [0, 0, 0],
  scale: 1,
  opacity: 1,
  ...extra,
});
function setup(t) {
  const { api, layers } = createHeadlessEditor();
  t.after(() => layers.dispose());
  return { api, layers, opts: () => ({ expectedRevision: api.revision }) };
}
test("read-only sizing uses mm, placed rotated geometry, custom keep-outs and explicit overrides", async (t) => {
  const { layers, api } = setup(t);
  layers.display.precision.millimetresPerUnit = 200;
  layers.replaceComponentReferences([
    record("devkit", { positionMm: [8, -2, 3], rotation: [0, 90, 0] }),
    record("tactile", { rotation: [90, 0, 0] }),
    record("pcb", {
      dimensions: [5, 1, 3],
      scale: 2,
      positionMm: [2, -1, 0],
      rotation: [0, 90, 0],
      envelopes: [
        {
          name: "exit",
          shape: "box",
          centerMm: [0, 0, 20],
          widthMm: 8,
          heightMm: 2,
          depthMm: 5,
          rotation: [0, 90, 0],
        },
        {
          name: "lens",
          shape: "frustum",
          centerMm: [0, 9, 0],
          bottomDiameterMm: 4,
          topDiameterMm: 2,
          heightMm: 4,
          rotation: [0, 0, 0],
        },
      ],
    }),
  ]);
  const args = {
    expectedRevision: api.revision,
    componentIds: ["devkit", "tactile"],
    marginMm: 1,
    parameters: p,
    keep: ["innerDepthMm"],
  };
  const name = "suggest_enclosure",
    history = layers.undoCount;
  const request = validateCall({ name, args });
  assert.equal(isWrite(name), false);
  const run = agentExecutor(
    layers,
    () => false,
    () => false,
    () => {},
  );
  const call = (args) =>
    run({ name, args, id: "test", deadline: Date.now() + 5000 }, new AbortController().signal);
  const result = await call(request.args);
  assert.ok(result.ok, JSON.stringify(result.error));
  assert.deepEqual(result.value.suggested, suggestEnclosure(layers, args).suggested);
  assert.equal(result.value.millimetresPerModelUnit, 200);
  assert.equal(result.value.parameters.innerDepthMm, 64);
  assert.ok(Math.abs(result.value.current.bounds[0].maxMm[0] - 34) < 0.001);
  assert.ok(Math.abs(result.value.current.bounds[1].maxMm[2] - 4.5) < 0.001);
  assert.match(result.value.current.issues.join(), /overlap/);
  const pcb = suggestEnclosure(layers, { ...args, componentIds: ["pcb"] });
  assert.equal(pcb.minimum.innerWidthMm, 102);
  assert.equal(pcb.minimum.innerHeightMm, 49);
  assert.equal(pcb.suggested.issues.length, 0);
  assert.equal(
    (await call({ ...args, expectedRevision: "stale" })).error.code,
    "revision_conflict",
  );
  assert.throws(() => validateCall({ name, args: { ...args, keep: ["wallThicknessMm"] } }));
  assert.throws(() => suggestEnclosure(layers, { ...args, marginMm: NaN }), /margin/);
  assert.throws(
    () => suggestEnclosure(layers, { ...args, componentIds: ["unknown"] }),
    /unattached/,
  );
  assert.equal(api.revision, args.expectedRevision);
  assert.equal(layers.undoCount, history);
  layers.display.precision.millimetresPerUnit = 0;
  assert.throws(() => suggestEnclosure(layers, args), /scale/);
});
test("snapped boards follow floor changes, fixed Y is preserved and rail and corner limits remain explicit", async (t) => {
  const { layers, api, opts } = setup(t);
  const { base } = (await api.enclosure.create(p, opts())).value.partIds;
  const pi = record("pi4", { hostId: base, positionMm: [1, 100, 0], gapMm: 5.5 });
  layers.replaceComponentReferences([pi]);
  const args = { parameters: p, componentIds: ["pi4"], marginMm: 1, baseId: base };
  const result = suggestEnclosure(layers, args);
  assert.ok(Math.abs(result.minimum.innerHeightMm - 28.1) <= 0.101);
  assert.equal(result.suggested.bounds[0].floorMm, 5.5);
  assert.equal(result.suggested.issues.length, 0);
  const slide = suggestEnclosure(layers, {
    ...args,
    parameters: { ...p, cornerRadiusMm: 0, lid: { ...p.lid, type: "slide-on", clearanceMm: 0.3 } },
  });
  assert.equal(slide.lidReserveMm, 5.1);
  assert.ok(slide.minimum.innerHeightMm > result.minimum.innerHeightMm);
  const rounded = suggestEnclosure(layers, { ...args, parameters: { ...p, cornerRadiusMm: 12 } });
  assert.ok(rounded.sideAllowanceMm > 1 && rounded.suggested.bounds[0].wallMm >= 1 - 1e-6);
  const locked = suggestEnclosure(layers, {
    ...args,
    marginMm: 6,
    keep: ["innerWidthMm"],
    parameters: { ...p, innerWidthMm: 30 },
  });
  assert.equal(locked.parameters.innerWidthMm, 30);
  assert.match(locked.warnings.join(), /floor gap/);
  assert.match(locked.suggested.issues.join(), /Increase width/);
  assert.throws(() => suggestEnclosure(layers, { ...args, baseId: undefined }), /unattached/);
  assert.throws(
    () =>
      suggestEnclosure(layers, {
        ...args,
        parameters: { ...p, lid: { ...p.lid, clearanceMm: 2 } },
      }),
    /radius|Clearance/,
  );
});
test("post links survive resize, manual diameter changes, reversible refit, native copy and deletion", async (t) => {
  const { layers, api, opts } = setup(t);
  const { base, lid } = (await api.enclosure.create(p, opts())).value.partIds;
  const pi = record("pi4", { hostId: base, gapMm: 5.5 });
  layers.replaceComponentReferences([pi]);
  const host = () => layers.project.layerStack.get(base);
  const posts = componentMounting(pi, host(), 6, 2);
  const set = (d, id) =>
    api.enclosure.setFeature(base, lid, d, opts(), id).then((r) => {
      assert.ok(r.ok, JSON.stringify(r.error));
      return r.value.features[0];
    });
  const { sourceIds } = await set(posts);
  const [attachmentId] = sourceIds;
  const { association, ...manual } = posts;
  await set({ ...manual, boreDiameterMm: 2.2 }, attachmentId);
  assert.ok((await api.enclosure.update(base, lid, { ...p, innerWidthMm: 102 }, opts())).ok);
  const inspect = () => inspectComponents(layers).mountings[0];
  assert.deepEqual(inspect().definition.association, association);
  assert.equal(inspect().stale, false);
  const moved = { ...pi, positionMm: [1, 0, 0], gapMm: 6 };
  layers.replaceComponentReferences([moved]);
  assert.equal(inspect().stale, true);
  assert.match(linkedFeatureWarnings(layers, host()).join(), /preview updated posts/);
  const recipe = {
    type: "component-update",
    baseId: base,
    lidId: lid,
    attachmentId,
    componentId: pi.id,
  };
  const plan = planComponentFeature(layers, recipe);
  assert.equal(plan.definition.boreDiameterMm, 2.2);
  assert.equal(plan.definition.heightMm, 6);
  assert.equal(plan.definition.centresMm[0][0], -38);
  assert.deepEqual((await set(plan.definition, plan.attachmentId)).sourceIds, sourceIds);
  assert.equal(inspect().stale, false);
  layers.undo();
  assert.equal(inspect().stale, true);
  layers.undo(true);
  assert.equal(inspect().stale, false);
  assert.throws(() => refitMounting(posts, { ...moved, id: "another" }, host()), /belong/);
  assert.throws(
    () => refitMounting(posts, { ...moved, holes: [{ x: 0, z: 0, diameter: 3 }] }, host()),
    /count/,
  );
  const display = layers.display.snapshot(layers.project.id, layers.project.layerStack.layers);
  const native = saveSculptProject(layers.project, display);
  assert.equal(new DataView(native).getUint32(8, true), 28);
  const copy = openSculptProject(renameNative(native, "Copy", true));
  const [board] = copy.displayPreferences.components;
  const cloned = copy.layerStack.get(board.hostId).assemblyPart.enclosure.features[0];
  assert.notEqual(board.id, pi.id);
  assert.equal(cloned.definition.association.componentId, board.id);
  assert.equal(cloned.definition.association.partId, board.hostId);
  new DataView(native).setUint32(8, 27, true);
  assert.throws(() => openSculptProject(native), /version 28/);
  layers.replaceComponentReferences([]);
  assert.equal(inspect().referenceDeleted, true);
  assert.match(linkedFeatureWarnings(layers, host()).join(), /missing/);
});

test("direct Pi 5 post creation and refit respect review mode, permissions and Undo", async (t) => {
  const { layers, api, opts } = setup(t);
  const { base, lid } = (await api.enclosure.create(p, opts())).value.partIds;
  const pi = record("pi5", { hostId: base, gapMm: 5.5 });
  layers.replaceComponentReferences([pi]);
  let editing = false,
    review = false;
  const run = agentExecutor(
    layers,
    () => editing,
    () => false,
    () => {},
    undefined,
    undefined,
    () => review,
  );
  const apply = (recipe, dryRun = false) => {
    const call = validateCall({
      name: "apply_component_feature",
      args: {
        ...opts(),
        recipe: { baseId: base, lidId: lid, componentId: pi.id, ...recipe },
        dryRun,
      },
    });
    return run(
      { ...call, id: "posts", deadline: Date.now() + 30000 },
      new AbortController().signal,
    );
  };
  const create = { type: "component-mounting", outerDiameterMm: 6, boreDiameterMm: 2 };
  const count = layers.undoCount;
  assert.equal((await apply(create)).error.code, "permission_denied");
  editing = true;
  review = true;
  assert.equal((await apply(create)).error.code, "review_required");
  assert.ok((await apply(create, true)).ok);
  assert.equal(layers.undoCount, count);
  assert.equal(inspectComponents(layers).mountings.length, 0);
  review = false;
  assert.ok((await apply(create)).ok);
  assert.equal(layers.undoCount, count + 1);
  const posts = () => inspectComponents(layers).mountings[0];
  assert.equal(posts().definition.association.componentId, pi.id);
  layers.replaceComponentReferences([{ ...pi, gapMm: 6 }]);
  assert.equal(posts().stale, true);
  const { attachmentId } = posts();
  assert.ok((await apply({ type: "component-update", attachmentId })).ok);
  assert.equal(posts().stale, false);
  layers.undo();
  assert.equal(posts().stale, true);
});

test("linked posts and adaptive sculpt detail round-trip together in v28", async (t) => {
  const { layers, api, opts } = setup(t);
  const { base, lid } = (await api.enclosure.create(p, opts())).value.partIds;
  const pi = record("pi4", { hostId: base, gapMm: 5.5 });
  layers.replaceComponentReferences([pi]);
  const posts = componentMounting(pi, layers.project.layerStack.get(base), 6, 2);
  assert.ok((await api.enclosure.setFeature(base, lid, posts, opts())).ok);
  const clay = layers.create(64, false, "sparse");
  const point = { x: 0, y: 0, z: 0.85 };
  const patch = (
    await AdaptiveDetail.create(layers, detailBox(layers.active.volume, point, 8), 4, {
      pause: async () => {},
    })
  ).attach();
  patch.begin();
  assert.ok(patch.dab(point, patch.fine.step * 3, "subtract", patch.fine.step * 0.42));
  assert.ok(patch.commit());
  patch.dispose();
  const display = layers.display.snapshot(layers.project.id, layers.project.layerStack.layers);
  const native = saveSculptProject(layers.project, display);
  assert.equal(new DataView(native).getUint32(8, true), 28);
  const reopened = openSculptProject(native);
  assert.ok(reopened.layerStack.get(clay.id).adaptive);
  const feature = reopened.layerStack.get(base).assemblyPart.enclosure.features[0];
  assert.deepEqual(feature.definition.association, posts.association);
  assert.deepEqual(saveSculptProject(reopened, reopened.displayPreferences), native);
});

test("clean dimension fields follow revisions and Undo while manual overrides survive", async (t) => {
  const { layers, api, opts } = setup(t);
  const { base, lid } = (await api.enclosure.create(p, opts())).value.partIds;
  const tools = new EnclosureControls(() => layers);
  t.after(() => tools.dispose());
  tools.editPart(base);
  assert.ok((await api.enclosure.update(base, lid, { ...p, innerHeightMm: 34 }, opts())).ok);
  tools.sync();
  assert.equal(tools.parameters.innerHeightMm, 34);
  layers.undo();
  tools.sync();
  assert.equal(tools.parameters.innerHeightMm, 30);
  tools.set("innerHeightMm", 38);
  layers.undo(true);
  tools.sync();
  assert.equal(tools.parameters.innerHeightMm, 38);
});
