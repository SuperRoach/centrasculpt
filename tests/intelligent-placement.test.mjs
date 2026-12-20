import assert from "node:assert/strict";
import test from "node:test";
import { createHeadlessEditor } from "../scripts/headless-enclosure.mjs";
import {
  componentEnvelope,
  componentMounting,
  mountingIsStale,
} from "../work/test-build/component-view.mjs";
import { DEFAULT_ENCLOSURE } from "../work/test-build/enclosure-recipe.mjs";
import { ModellingAPI } from "../work/test-build/modelling-api.mjs";
import { openSculptProject, saveSculptProject } from "../work/test-build/project.mjs";

function setup(t) {
  const { api, layers } = createHeadlessEditor();
  t.after(() => layers.dispose());
  const opts = (extra) => ({ expectedRevision: api.revision, ...extra });
  const place = (request, extra) => api.place(request, opts(extra));
  return { api, layers, opts, place };
}
const record = (id, extra) => ({
  id,
  preset: "pcb",
  visible: true,
  positionMm: [0, 0, 0],
  rotation: [0, 0, 0],
  scale: 1,
  opacity: 1,
  ...extra,
});
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} vs ${b}`);
function ok(result) {
  assert.ok(result.ok, JSON.stringify(result.error));
  return result.value;
}
const enclosure = { ...DEFAULT_ENCLOSURE, innerWidthMm: 90, innerDepthMm: 52, innerHeightMm: 24 };

test("centring a snapped board with USB overhang previews measured bounds, preserves links and is reversible", async (t) => {
  const { api, layers, opts, place } = setup(t);
  const { base, lid } = ok(await api.enclosure.create(enclosure, opts())).partIds;
  const host = layers.project.layerStack.get(base);
  const board = record("board", {
    preset: "zero2",
    hostId: base,
    gapMm: 5,
    positionMm: [4, 123, -7],
  });
  layers.replaceComponentReferences([board]);
  const posts = componentMounting(board, host, 5, 2);
  const { sourceIds } = ok(await api.enclosure.setFeature(base, lid, posts, opts())).features[0];
  const revision = api.revision,
    count = layers.undoCount;
  const request = { type: "centre", componentId: board.id };
  const preview = ok(await place(request, { dryRun: true }));
  assert.equal(preview.dryRun, true);
  assert.equal(preview.placement.frame, "host");
  assert.equal(preview.placement.hostId, base);
  assert.match(preview.placement.warnings.join(), /refit/);
  assert.deepEqual(preview.changes.modified, ["board"]);
  const [{ before, after }] = preview.placement.moves;
  close(after.centreMm[0], 0);
  close(after.centreMm[2], 0);
  close(after.positionMm[2], -1.25);
  close(after.baseClearanceMm.wall, 9.75);
  close(after.baseClearanceMm.floor, 5);
  close(after.baseClearanceMm.lidRegion, 10.4);
  assert.equal(before.positionMm[1], after.positionMm[1]);
  assert.equal(api.revision, revision);
  assert.equal(layers.undoCount, count);
  assert.deepEqual(layers.display.components, [board]);
  const applied = ok(await place(request));
  assert.deepEqual(applied.placement, preview.placement);
  const [moved] = layers.display.components;
  assert.equal(moved.positionMm[1], 123);
  assert.equal(moved.gapMm, 5);
  assert.ok(mountingIsStale(posts, moved, host));
  assert.deepEqual(host.assemblyPart.enclosure.features[0].sourceIds, sourceIds);
  assert.equal(layers.undoCount, count + 1);
  assert.deepEqual(ok(await place(request)).changes.modified, []);
  assert.equal(layers.undoCount, count + 1);
  layers.undo();
  assert.deepEqual(layers.display.components, [board]);
  assert.equal(mountingIsStale(posts, layers.display.components[0], host), false);
  layers.undo(true);
  assert.deepEqual(layers.display.components, [moved]);
  const display = layers.display.snapshot(layers.project.id, layers.project.layerStack.layers);
  const copy = openSculptProject(saveSculptProject(layers.project, display));
  assert.deepEqual(copy.displayPreferences.components, [moved]);
  assert.deepEqual(
    copy.layerStack.get(base).assemblyPart.enclosure.features[0].sourceIds,
    sourceIds,
  );
});

test("align matches rotated component edges with an offset and centres selected axes", async (t) => {
  const { layers, place } = setup(t);
  const moving = record("moving", { positionMm: [-12, 7, -10], rotation: [0, 90, 0], scale: 0.5 });
  const fixed = record("fixed", { positionMm: [10, 3, 12], dimensions: [20, 4, 14] });
  layers.replaceComponentReferences([moving, fixed]);
  const request = {
    type: "align",
    componentId: "moving",
    targetId: "fixed",
    axis: "x",
    anchor: "min",
    targetAnchor: "max",
    offsetMm: 2.25,
  };
  const before = ok(await place(request, { dryRun: true }));
  assert.deepEqual(ok(await place(request)).placement, before.placement);
  const [aligned, reference] = layers.display.components;
  close(componentEnvelope(aligned).minMm[0] - componentEnvelope(reference).maxMm[0], 2.25);
  close(aligned.positionMm[0], 29.75);
  assert.deepEqual(aligned.positionMm.slice(1), [7, -10]);
  const { moves } = ok(
    await place({ type: "centre", componentId: "moving", targetId: "fixed", axes: ["z"] }),
  ).placement;
  close(moves[0].after.centreMm[2], 12);
  close(moves[0].after.positionMm[0], 29.75);
  assert.deepEqual(layers.display.components[1], reference);
});

test("floor and lid alignments update opposite snap directions and reject cross-frame edits", async (t) => {
  const { api, layers, opts, place } = setup(t);
  const { base, lid } = ok(await api.enclosure.create(enclosure, opts())).partIds;
  layers.replaceComponentReferences([
    record("low", { hostId: base, gapMm: 1 }),
    record("high", { hostId: lid, gapMm: 1 }),
  ]);
  const gap = { type: "align", axis: "y", componentId: "low", anchor: "min", offsetMm: 4 };
  ok(await place(gap));
  ok(await place({ ...gap, componentId: "high", targetId: lid, anchor: "max", offsetMm: -2 }));
  close(layers.display.components[0].gapMm, 4);
  close(layers.display.components[1].gapMm, 2);
  const before = api.revision;
  const outside = ok(await place({ ...gap, axis: "x", offsetMm: -2 }, { dryRun: true }));
  close(outside.placement.moves[0].after.baseClearanceMm.wall, -2);
  assert.match(outside.placement.warnings.join(), /crosses/);
  assert.equal((await place({ ...gap, targetId: "high" })).error.code, "invalid_input");
  assert.equal((await place({ ...gap, offsetMm: -1 })).error.code, "invalid_input");
  assert.equal(api.revision, before);
});

test("component distribution follows supplied order, keeps the first envelope fixed and publishes once", async (t) => {
  const { api, layers, place } = setup(t);
  layers.replaceComponentReferences([
    record("a", { preset: "zero2", positionMm: [-12, 1, 8] }),
    record("b", { positionMm: [3, 2, -31] }),
    record("c", { positionMm: [-15, 4, 12] }),
  ]);
  const original = structuredClone(layers.display.components);
  const revision = api.revision,
    count = layers.undoCount;
  const request = {
    type: "distribute",
    kind: "component",
    ids: ["c", "a", "b"],
    axis: "z",
    intervalMm: 42.5,
  };
  const preview = ok(await place(request, { dryRun: true }));
  assert.equal(api.revision, revision);
  const result = ok(await place(request));
  assert.deepEqual(result.placement, preview.placement);
  assert.deepEqual(
    result.placement.moves.map((m) => m.after.centreMm[2]),
    [12, 54.5, 97],
  );
  assert.deepEqual(result.changes.modified, ["a", "b"]);
  assert.deepEqual(layers.display.components[0].positionMm, [-12, 1, 53.25]);
  assert.deepEqual(layers.display.components[2], original[2]);
  assert.equal(layers.undoCount, count + 1);
  layers.undo();
  assert.deepEqual(layers.display.components, original);
  assert.equal((await place({ ...request, intervalMm: 10000 })).error.code, "invalid_input");
  assert.equal(layers.redoCount, 1);
  layers.undo(true);
  assert.equal(layers.display.components[1].positionMm[2], 97);
});

test("component placement rejects bad requests, denied edits, stale revisions, cancellation and busy editors", async (t) => {
  const { api, layers, opts, place } = setup(t);
  layers.replaceComponentReferences([record("a"), record("b", { visible: false })]);
  const revision = api.revision;
  const centre = { type: "centre", componentId: "a" };
  const distribute = {
    type: "distribute",
    kind: "component",
    ids: ["a", "b"],
    axis: "z",
    intervalMm: 25,
  };
  for (const bad of [
    { ...centre, axes: ["x", "x"] },
    { ...centre, axes: [] },
    { ...centre, targetId: "a" },
    { ...centre, axis: "x" },
    { ...distribute, intervalMm: NaN },
    { ...distribute, intervalMm: 0 },
    { ...distribute, intervalMm: "2" },
    { ...distribute, ids: ["a", "a"] },
  ])
    assert.equal((await place(bad)).error.code, "invalid_input");
  assert.equal((await place(distribute)).error.code, "permission_denied");
  assert.equal(
    (await new ModellingAPI(layers, () => false).place(centre, opts())).error.code,
    "permission_denied",
  );
  assert.equal((await place(centre, { expectedRevision: "old" })).error.code, "revision_conflict");
  assert.equal((await place(centre, { signal: AbortSignal.abort() })).error.code, "cancelled");
  assert.equal((await place({ ...centre, targetId: "missing" })).error.code, "not_found");
  const lease = layers.acquireModellingLease();
  try {
    assert.equal((await place(centre)).error.code, "busy");
  } finally {
    layers.releaseModellingLease(lease);
  }
  assert.equal(api.revision, revision);
});

async function objects(t) {
  const state = setup(t);
  const { api, layers, opts } = state;
  layers.display.precision.millimetresPerUnit = 200;
  const add = async (x) => {
    const { id } = ok(
      await api.execute(
        {
          type: "primitive.create",
          unit: "mm",
          source: { kind: "box", width: 12, height: 9, depth: 8 },
        },
        opts(),
      ),
    );
    ok(
      await api.execute(
        {
          type: "object.transform",
          unit: "mm",
          id,
          transform: { position: [x, 2, -5], rotation: [0, 0, 0], scale: [1, 1, 1] },
        },
        opts(),
      ),
    );
    return id;
  };
  const first = await add(6),
    child = await add(-15),
    last = await add(100);
  const group = layers.createGroup("Offset origin");
  layers.reparent(child, group);
  const request = {
    type: "distribute",
    kind: "object",
    ids: [first, group, last],
    axis: "x",
    intervalMm: 20.5,
  };
  return { ...state, request, child, first, group, last };
}
test("object distribution uses evaluated world centres, preserves editable hierarchy and supports one Undo", async (t) => {
  const { api, layers, place, request, child, first, group, last } = await objects(t);
  const x = (id) => api.objectMetadata(id).worldTransform.positionMM[0];
  const revision = api.revision,
    count = layers.undoCount;
  const options = { expectedRevision: revision, dryRun: true };
  const pending = api.place(request, options);
  options.dryRun = false;
  const preview = ok(await pending);
  assert.equal(preview.dryRun, true);
  assert.equal(api.revision, revision);
  assert.equal(layers.undoCount, count);
  assert.equal(preview.placement.basis, "evaluated_mesh");
  const result = ok(await place(request));
  assert.deepEqual(result.placement, preview.placement);
  assert.equal(layers.undoCount, count + 1);
  close(x(first), 6);
  close(x(child), 26.5);
  close(x(group), 41.5);
  close(x(last), 47);
  assert.equal(api.objectMetadata(child).parentId, group);
  assert.equal(api.objectMetadata(child).type, "box");
  layers.undo();
  close(x(child), -15);
  close(x(last), 100);
  layers.undo(true);
  close(x(child), 26.5);
  close(x(last), 47);
});
test("object distribution refuses dependent selections, stale measurements and partial changes", async (t) => {
  const { api, layers, place, request, child, group, last } = await objects(t);
  assert.equal((await place({ ...request, ids: [child, group] })).error.code, "invalid_input");
  const interrupted = place(request);
  layers.display.precision.millimetresPerUnit = 100;
  assert.equal((await interrupted).error.code, "revision_conflict");
  const count = layers.undoCount,
    revision = api.revision;
  const controller = new AbortController();
  const aborted = await place(request, {
    signal: controller.signal,
    onProgress: (done) => {
      if (done === 1) controller.abort();
    },
  });
  assert.equal(aborted.error.code, "cancelled");
  assert.equal(api.revision, revision);
  assert.equal(layers.undoCount, count);
  close(api.objectMetadata(child).worldTransform.positionMM[0], -7.5);
  close(api.objectMetadata(last).worldTransform.positionMM[0], 50);
  layers.setNodeFlag(last, "locked", true);
  assert.equal((await place(request)).error.code, "permission_denied");
});
