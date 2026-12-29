import assert from "node:assert/strict";
import test from "node:test";
import { installFileReader } from "../scripts/fixtures/export-node.mjs";
import { RecoveryBrowserWorker } from "../scripts/fixtures/node-recovery-worker.mjs";
import { createHeadlessEditor } from "../scripts/headless-enclosure.mjs";
import { partSources } from "../work/test-build/assembly.mjs";
import { exportPartSTL } from "../work/test-build/assembly-tools.mjs";
import { prepareComposite } from "../work/test-build/compositor.mjs";
import { planInspection } from "../work/test-build/detail-inspection.mjs";
import { DEFAULT_ENCLOSURE } from "../work/test-build/enclosure-recipe.mjs";
import { renameNative } from "../work/test-build/library-codec.mjs";
import {
  MAX_DETAIL_LAYERS,
  MAX_PROJECT_LAYERS,
  openSculptProject,
  saveSculptProject,
} from "../work/test-build/project.mjs";
import { encodeRecovery } from "../work/test-build/recovery-client.mjs";
import { TransformPreview } from "../work/test-build/transform-preview.mjs";

installFileReader();
const regions = ["-X", "+X"].map((face, i) => ({
  name: "Grip " + face,
  face,
  operation: i ? "difference" : "union",
  sizeMm: 10,
  resolution: i ? 128 : 64,
}));
const ok = (r) => {
  assert.ok(r.ok, JSON.stringify(r.error));
  return r.value;
};
async function fixture(t) {
  const { layers, api } = createHeadlessEditor();
  t.after(() => layers.dispose());
  const {
    partIds: { base, lid },
  } = ok(await api.enclosure.create(DEFAULT_ENCLOSURE, { expectedRevision: api.revision }));
  const add = (opts = {}) =>
    layers.sculptRegions(base, regions, { expectedRevision: api.revision, ...opts });
  return {
    layers,
    api,
    base,
    lid,
    add,
    stack: layers.project.layerStack,
    mm: layers.display.precision.millimetresPerUnit,
  };
}
test("bounded sculpt regions preflight, cancel, undo and reject orphaning", async (t) => {
  const { layers, base, add, stack, api } = await fixture(t);
  const before = api.revision;
  const p = add({ dryRun: true });
  assert.equal(p.planned[0].spacingMm, 10 / 63);
  assert.equal(api.revision, before);
  assert.throws(() => add({ signal: AbortSignal.abort() }));
  layers.growthLimits.maxTransientBytes = 100;
  assert.throws(() => add(), /memory/);
  layers.growthLimits = {};
  const { ids } = add();
  assert.throws(() => add({ expectedRevision: before }), /Scene changed/);
  assert.equal(stack.get(ids[0]).volume.allocatedPages, 0);
  layers.undo();
  assert.throws(() => stack.get(ids[0]));
  layers.undo(true);
  assert.equal(stack.hierarchy.parent(ids[1]), base);
  assert.throws(() => layers.deleteObject(base), /attached/);
  assert.throws(() => layers.reparent(ids[0], null), /original/);
  layers.beginStroke();
  assert.throws(
    () => layers.applyStrokeLocal({ x: 2, y: 0, z: 0 }, 0.3, "add", 1, 0.01, 1),
    /Outside/,
  );
  layers.cancelStroke();
});
test("opposite grip marks survive resizing, visibility, native reopen and independent export", async (t) => {
  const { layers, api, base, lid, add, stack, mm } = await fixture(t);
  const { ids } = add();
  const sample = (s, x) => prepareComposite(partSources(s, base))(x / mm, 0, 0) * mm;
  for (const id of ids) {
    layers.select(id);
    layers.beginStroke();
    layers.applyStrokeLocal({ x: 0, y: 0, z: 0 }, 0.42, "add", 1, 0.01, 1);
    assert.ok(layers.finishStroke());
    layers.active.rebuild();
  }
  assert.ok(sample(stack, -15.6) < 0);
  assert.ok(sample(stack, 14.4) > 0);
  layers.undo();
  assert.ok(sample(stack, 14.4) < 0);
  layers.undo(true);
  layers.setFlag(ids[0], "visible", false);
  assert.ok(sample(stack, -15.6) > 0);
  layers.undo();
  assert.ok(sample(stack, -15.6) < 0);
  for (const id of ids)
    while (layers.runtime(id).mesher.pendingChunks) layers.runtime(id).rebuild();
  const grown = { ...DEFAULT_ENCLOSURE, innerWidthMm: 26 };
  ok(await api.enclosure.update(base, lid, grown, { expectedRevision: api.revision }));
  assert.ok(sample(stack, -16.6) < 0 && sample(stack, 15.4) > 0);
  const bytes = saveSculptProject(layers.project);
  const copy = openSculptProject(bytes);
  assert.equal(new DataView(bytes).getUint32(8, true), 26);
  assert.deepEqual(saveSculptProject(copy), bytes);
  assert.ok(sample(copy.layerStack, -16.6) < 0 && sample(copy.layerStack, 15.4) > 0);
  assert.equal(
    partSources(stack, lid).some((l) => ids.includes(l.id)),
    false,
  );
  for (const id of [base, lid]) {
    const start = performance.now();
    const { report } = await exportPartSTL(layers, id, undefined, "high", 512 * 1024 ** 2);
    t.diagnostic(
      JSON.stringify({
        part: id === base ? "base" : "lid",
        ms: performance.now() - start,
        spacing: report.effectiveResolutionMM,
        warnings: report.warnings,
      }),
    );
    assert.equal(report.components, 1);
    assert.equal(report.boundaryEdges, 0);
    assert.deepEqual(report.blocking, []);
  }
});

test("a USB cut keeps its through profile across a raised mark, refit, transform and recovery", async (t) => {
  const { layers, api, base, lid, stack, mm } = await fixture(t);
  const options = () => ({ expectedRevision: api.revision });
  const {
    ids: [id],
  } = layers.sculptRegions(base, [{ ...regions[0], face: "+X" }], options());
  layers.beginStroke();
  layers.applyStrokeLocal({ x: 0, y: 0, z: 0 }, 0.48, "add", 1, 0.01, 1);
  layers.finishStroke();
  while (layers.active.mesher.pendingChunks) layers.active.rebuild();
  const mark = stack.get(id).volume;
  const surface = () => prepareComposite(partSources(stack, base))(16 / mm, 0, 0);
  assert.ok(surface() < 0);
  const cutter = ok(await api.enclosure.setFeature(base, lid, usb, options())).features[0]
    .sourceIds[0];
  assert.ok(surface() > 0);
  ok(await api.enclosure.setFeature(base, lid, { ...usb, uMm: 5 }, options(), cutter));
  assert.ok(surface() < 0);
  assert.equal(stack.get(id).volume, mark);
  layers.undo();
  assert.ok(surface() > 0);
  layers.undo(true);
  const pose = { position: [10, 20, 30], rotation: [0, 0, Math.PI / 2], scale: [1.5, 1.5, 1.5] };
  ok(
    await api.execute(
      { type: "object.transform", id: base, unit: "mm", transform: pose },
      options(),
    ),
  );
  assert.ok(Math.abs(stack.get(id).transform.position[1] * mm - 42.5) < 1e-6);
  assert.ok(Math.abs(api.objectMetadata(id).sculptRegion.spacingMm - 15 / 63) < 1e-6);
  const previous = globalThis.Worker;
  globalThis.Worker = RecoveryBrowserWorker;
  try {
    const { data } = await encodeRecovery(
      layers,
      layers.project.settings,
      undefined,
      undefined,
      new AbortController().signal,
      () => true,
    );
    assert.deepEqual(data, saveSculptProject(layers.project));
    const imported = openSculptProject(renameNative(data, "Imported grips", true));
    const child = imported.layerStack.layers.find((l) => l.detail);
    assert.notEqual(child.detail.hostId, base);
    assert.equal(imported.layerStack.hierarchy.parent(child.id), child.detail.hostId);
    assert.ok(child.volume.hasInterior());
  } finally {
    globalThis.Worker = previous;
  }
});

test("detail proposal respects read-only, exact approval, revocation and stale revisions", async (t) => {
  const { layers, base, api } = await fixture(t);
  const { AgentProposals, agentExecutor } = await import("../work/test-build/agent-access.mjs");
  const proposals = new AgentProposals();
  let edit = false;
  const run = agentExecutor(
    layers,
    () => edit,
    () => false,
    () => {},
    proposals,
  );
  const call = (name, args) =>
    run({ id: "proposal", name, args, deadline: Date.now() + 10000 }, new AbortController().signal);
  const before = api.revision;
  const propose = () =>
    call("propose_enclosure", {
      title: "Detail",
      description: "Pair",
      expectedRevision: before,
      recipe: { type: "sculpt-regions", hostId: base, regions },
    });
  assert.equal((await propose()).error.code, "permission_denied");
  edit = true;
  const proposal = ok(await propose());
  assert.equal(api.revision, before);
  const apply = () => call("apply_approved_proposal", { proposalId: proposal.id });
  assert.equal((await apply()).error.code, "permission_denied");
  assert.ok(proposals.approve(layers, before));
  edit = false;
  assert.equal((await apply()).error.code, "permission_denied");
  edit = true;
  layers.renameNode(base, "New base");
  assert.equal((await apply()).error.code, "revision_conflict");
  assert.ok(!layers.project.layerStack.layers.some((l) => l.detail));
});

const usb = {
  kind: "cutout",
  name: "USB",
  anchor: "enclosure.base.wall.right",
  shape: "rectangle",
  uMm: 0,
  vMm: 5.5,
  widthMm: 4,
  heightMm: 3,
  insetMm: 0,
};
test("grips preserve the last fit slot and all modelling layers plus eight regions round-trip", async (t) => {
  const { layers, api, base, lid, stack, add } = await fixture(t);
  const options = () => ({ expectedRevision: api.revision });
  while (stack.layers.length < MAX_PROJECT_LAYERS - 1) layers.create(64, true, "sparse");
  const first = add().ids;
  layers.select(base);
  const cutter = ok(await api.enclosure.setFeature(base, lid, usb, options())).features[0]
    .sourceIds[0];
  ok(await api.enclosure.setFeature(base, lid, { ...usb, uMm: 5 }, options(), cutter));
  layers.undo();
  layers.undo();
  assert.equal(stack.layers.length, MAX_PROJECT_LAYERS + 1);
  layers.undo(true);
  layers.undo(true);
  assert.throws(
    () => layers.create(64, true),
    new RegExp(`${MAX_PROJECT_LAYERS} independent layers`),
  );
  layers.setFlag(first[0], "visible", false);
  add();
  add();
  add();
  assert.equal(stack.layers.length, MAX_PROJECT_LAYERS + MAX_DETAIL_LAYERS);
  layers.undo();
  assert.equal(stack.layers.length, MAX_PROJECT_LAYERS + MAX_DETAIL_LAYERS - 2);
  layers.undo(true);
  const history = layers.undoCount;
  assert.throws(() => add({ dryRun: true }), /8 sculpt regions/);
  assert.throws(() => add(), /8 sculpt regions/);
  assert.throws(() => layers.duplicate(first[1]), /8 sculpt regions/);
  assert.equal(layers.undoCount, history);
  const data = saveSculptProject(layers.project);
  const copy = openSculptProject(data);
  assert.equal(copy.layerStack.layers.length, MAX_PROJECT_LAYERS + MAX_DETAIL_LAYERS);
  assert.deepEqual(saveSculptProject(copy), data);
  layers.deleteObject(first[1]);
  assert.equal(stack.layers.length, MAX_PROJECT_LAYERS + MAX_DETAIL_LAYERS - 1);
  layers.undo();
  assert.equal(stack.get(first[1]).detail.hostId, base);
  const view = new DataView(data);
  const json = new Uint8Array(data, 16, view.getUint32(12, true));
  const text = new TextDecoder().decode(json);
  assert.ok(text.includes('"detail":'));
  json.set(new TextEncoder().encode(text.replace('"detail":', '"ignore":')));
  assert.throws(
    () => openSculptProject(data),
    new RegExp(`${MAX_PROJECT_LAYERS} independent layers`),
  );
});

test("detail strokes supersede dirty previews without dropping edits or restarting the whole grid", async (t) => {
  const { layers, add } = await fixture(t);
  add();
  const c = layers.composite;
  c.setQuality(64);
  layers.beginStroke();
  layers.applyStrokeLocal({ x: 0, y: 0.55, z: 0 }, 0.24, "add", 1, 1 / 90, 0.5);
  layers.finishStroke();
  await c.flush();
  const view = new TransformPreview();
  layers.beginStroke();
  const dab = (z) => layers.applyStrokeLocal({ x: 0, y: 0, z }, 0.3, "add", 1, 1 / 90, 0.5);
  dab(-0.45);
  view.sync(layers, true);
  assert.equal(c.interactionActive, false);
  const pending = c.tick(true);
  assert.ok(pending);
  dab(0.45);
  assert.equal(await pending, false);

  assert.ok(await c.tick(true));
  assert.equal(c.stats.full, false);
  assert.ok(c.stats.samples < 1000);
  layers.finishStroke();
  const snapshot = () => [
    c.volume.values.slice(),
    ...c.mesher
      .snapshotUpdates()
      .flatMap(({ geometry }) =>
        ["position", "normal", "color"].map((name) => geometry.getAttribute(name)?.array.slice()),
      ),
  ];
  const result = snapshot();
  c.invalidate();
  await c.flush();
  assert.deepEqual(snapshot(), result);
});

test("inspection refuses low memory and discards cancelled and superseded sources", async (t) => {
  const { layers, add, base } = await fixture(t);
  add();
  const available = layers.composite.availableBytes;
  layers.composite.availableBytes = () => 1;
  assert.throws(() => planInspection(layers), /memory/);
  layers.composite.availableBytes = available;
  for (const abort of [true, false]) {
    const controller = new AbortController();
    const job = planInspection(layers).create(controller.signal);
    t.after(() => job.dispose());
    const pending = job.composite.rebuild();
    if (abort) controller.abort();
    else layers.select(base);
    await assert.rejects(pending, /cancelled/);
    assert.equal(job.composite.stats, null);
  }
});

test("local Boolean zero crossings match finer wall, opening, relief and recess sections", async (t) => {
  const { layers, api, base, lid, stack, mm, add } = await fixture(t);
  const { ids } = add();
  for (const id of ids) {
    layers.select(id);
    layers.beginStroke();
    layers.applyStrokeLocal({ x: 0, y: 0, z: 0 }, 0.37, "add", 1, 0.01, 1);
    layers.finishStroke();
    while (layers.active.mesher.pendingChunks) layers.active.rebuild();
  }
  const check = async (index, label, axis, fixed, count) => {
    layers.select(ids[index]);
    const before = saveSculptProject(layers.project);
    const plan = planInspection(layers);
    const job = plan.create(new AbortController().signal);
    try {
      const c = job.composite;
      assert.ok(await c.rebuild());
      assert.equal(c.stats.resolution, regions[index].resolution + 4);
      const v = c.volume,
        n = v.resolution;
      const exact = prepareComposite(partSources(stack, base));
      const point = fixed.map((a, i) =>
        Math.round((a / mm - plan.layout.center[i] + v.extent) / v.step),
      );
      const line = (i) => {
        const idx = [...point];
        idx[axis] = i;
        return idx;
      };
      const crossings = (steps, read) => {
        const xs = [];
        let prev = read(0);
        for (let i = 1; i < steps; i++) {
          const d = read(i);
          if (prev < 0 !== d < 0)
            xs.push(((i - 1 + prev / (prev - d)) * 2 * v.extent * mm) / (steps - 1));
          prev = d;
        }
        return xs;
      };
      const measured = crossings(n, (i) => v.values[v.index(...line(i))]);
      const reference = crossings(8 * (n - 1) + 1, (i) =>
        exact(...line(i / 8).map((k, a) => v.coordinate(k) + plan.layout.center[a])),
      );
      assert.equal(reference.length, count, label);
      assert.equal(measured.length, count, label);
      const error = Math.max(...reference.map((x, i) => Math.abs(x - measured[i])));
      t.diagnostic(
        JSON.stringify({
          label,
          measured,
          reference,
          error,
          step: v.step * mm,
          ms: c.stats.elapsedMs,
          bytes: c.trackedBytes,
        }),
      );
      assert.ok(error <= v.step * mm);
      assert.deepEqual(saveSculptProject(layers.project), before);
    } finally {
      job.dispose();
    }
  };
  await check(0, "raised", 0, [0, 0, 0], 2);
  await check(1, "recess", 0, [0, 0, 0], 2);
  ok(
    await api.enclosure.update(
      base,
      lid,
      { ...DEFAULT_ENCLOSURE, wallThicknessMm: 0.8 },
      { expectedRevision: api.revision },
    ),
  );
  await check(1, "thin wall", 0, [0, 0, 3], 2);
  ok(
    await api.enclosure.setFeature(
      base,
      lid,
      { ...usb, widthMm: 0.8, uMm: 3 },
      { expectedRevision: api.revision },
    ),
  );
  await check(1, "narrow opening", 2, [12.4, 0.8, 0], 4);
});
