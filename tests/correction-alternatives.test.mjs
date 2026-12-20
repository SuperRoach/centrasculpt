import assert from "node:assert/strict";
import test from "node:test";
import { housingRecipe } from "../scripts/fixtures/intelligent-enclosure.mjs";
import { createHeadlessEditor } from "../scripts/headless-enclosure.mjs";
import { saveSculptProject } from "../work/test-build/project.mjs";

function value(result) {
  assert.equal(result.ok, true, JSON.stringify(result.error));
  return result.value;
}
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-5, `${a} vs ${b}`);
const issue = (report, kind) => report.issues.find((i) => i.kind === kind);

async function fixture(t, modify = () => {}) {
  const { layers, api } = createHeadlessEditor();
  t.after(() => layers.dispose());
  const componentId = "board";
  layers.replaceComponentReferences([
    {
      id: componentId,
      preset: "pi4",
      positionMm: [0, 0, 0],
      rotation: [0, 0, 0],
      visible: true,
      scale: 1,
      opacity: 1,
    },
  ]);
  const recipe = housingRecipe(componentId);
  modify(recipe.parameters);
  const opts = () => ({ expectedRevision: api.revision });
  const {
    partIds: { base: baseId, lid: lidId },
  } = value(await api.design(recipe, opts()));
  const input = {
    baseId,
    lidId,
    componentId,
    featureId: "usb3",
    clearanceMM: 0.2,
    screwDiameterMM: 1.5,
    minWallMM: 2.5,
    minPostWallMM: 1,
  };
  const inspect = () => api.enclosure.inspect(baseId, lidId);
  const board = () => layers.display.components.find((c) => c.id === componentId);
  const save = () =>
    Buffer.from(
      saveSculptProject(
        layers.project,
        layers.display.snapshot(layers.project.id, layers.project.layerStack.layers),
      ),
    );
  const neighbour = () =>
    layers.replaceComponentReferences([
      ...layers.display.components,
      {
        id: "neighbour",
        preset: "pcb",
        hostId: baseId,
        positionMm: [board().positionMm[0] - 42.5, -8, 0],
        dimensions: [4, 1.6, 8],
        rotation: [0, 0, 0],
        visible: true,
        scale: 1,
        opacity: 1,
      },
    ]);

  async function correct(kind, prefix) {
    const before = save(),
      revision = api.revision,
      history = layers.undoCount;
    const featureIds = inspect().features.map((f) => f.sourceIds);
    const suggestion = value(await api.suggestCorrections(input, opts()));
    const finding = issue(suggestion.before, kind);
    assert.ok(finding, JSON.stringify(suggestion.before.issues));
    const candidate = suggestion.candidates.find(
      (c) => c.recipe.candidateId.startsWith(prefix) && c.resolved.includes(finding.id),
    );
    assert.ok(
      candidate,
      JSON.stringify({ candidates: suggestion.candidates, rejected: suggestion.rejected }),
    );
    const preview = value(await api.previewCorrection(candidate.recipe, opts()));
    assert.equal(preview.dryRun, true);
    assert.deepEqual(preview.correction, candidate);
    assert.equal(api.revision, revision);
    assert.equal(layers.undoCount, history);
    assert.equal(before.compare(save()), 0, "preview must preserve native state");
    const result = value(await api.applyCorrection(candidate.recipe, opts()));
    assert.equal(result.dryRun, false);
    assert.equal(layers.undoCount, history + 1);
    assert.deepEqual(result.correction, candidate);
    assert.deepEqual(result.verification, preview.verification);
    assert.equal(issue(result.verification, kind), undefined);
    assert.deepEqual(
      inspect().features.map((f) => f.sourceIds),
      featureIds,
    );
    const undo = () => {
      layers.undo();
      assert.equal(layers.undoCount, history);
      assert.equal(
        before.compare(save()),
        0,
        "one Undo restores references, source poses and links",
      );
    };
    return { candidate, report: result.verification, undo };
  }
  return { api, layers, opts, input, inspect, board, save, neighbour, correct };
}

test("thickening a side wall preserves the inner cavity, inner corner and editable connector", async (t) => {
  const { correct, inspect } = await fixture(t, (p) => {
    p.wallThicknessMm = 2;
  });
  const original = inspect();
  const { report, undo } = await correct("thin_wall", "resize");
  const updated = inspect();
  assert.equal(report.status, "verified");
  assert.equal(updated.parameters.wallThicknessMm, 2.5);
  assert.equal(updated.parameters.innerWidthMm, original.parameters.innerWidthMm);
  assert.equal(updated.parameters.innerDepthMm, original.parameters.innerDepthMm);
  assert.equal(updated.parameters.cornerRadiusMm, 4.5);
  assert.equal(updated.features[1].definition.association.pose.wallThickness, 2.5);
  undo();
});

test("thickening a post expands only the outside and keeps the existing bore, axes and height", async (t) => {
  const { input, inspect, correct } = await fixture(t);
  input.minPostWallMM = 2.1;
  const before = inspect().features[0].definition;
  const { report, undo } = await correct("thin_post_wall", "mount:");
  const after = inspect().features[0].definition;
  assert.equal(after.boreDiameterMm, before.boreDiameterMm);
  assert.equal(after.heightMm, before.heightMm);
  assert.deepEqual(after.centresMm, before.centresMm);
  near(after.outerDiameterMm, 6.2);
  near(report.posts.source.minimumPostWallMM, 2.1);
  assert.equal(report.posts.source.pass, true);
  undo();
});

test("a second board blocking one screw path remains visible before and after bore enlargement", async (t) => {
  const { layers, input, board, inspect, correct } = await fixture(t);
  const [x, z] = inspect().features[0].definition.centresMm[2];
  layers.replaceComponentReferences([
    board(),
    {
      id: "obstacle",
      preset: "pcb",
      hostId: input.baseId,
      dimensions: [4, 1.6, 4],
      positionMm: [x, 2, z],
      rotation: [0, 0, 0],
      scale: 1,
      visible: true,
      opacity: 1,
    },
  ]);
  input.screwDiameterMM = 1.8;
  const { report, candidate, undo } = await correct("undersized_bore", "mount:");
  const blocked = issue(report, "obstructed_access");
  assert.equal(blocked.obstacleId, "obstacle");
  assert.ok(blocked.measuredMM < 0);
  assert.ok(candidate.remaining.includes(blocked.id));
  assert.equal(report.status, "remaining_issues");
  assert.equal(report.posts.source.screwPass, true);
  undo();
});

test("a taller enclosure clears the PCB keep-out and maintains the original floor gap", async (t) => {
  const { layers, board, correct, inspect } = await fixture(t);
  layers.replaceComponentReferences([
    {
      ...board(),
      envelopes: [
        {
          name: "Heat sink",
          shape: "box",
          centerMm: [0, 21, 0],
          widthMm: 10,
          heightMm: 4,
          depthMm: 12,
          rotation: [0, 0, 0],
        },
      ],
    },
  ]);
  const { report, undo } = await correct("insufficient_height", "resize");
  assert.equal(report.status, "verified");
  near(inspect().parameters.innerHeightMm, 32.7);
  near(report.marginsMM.lid, 0.2);
  near(board().gapMm, 5.5);
  undo();
});

test("realigning only the USB opening keeps its cutter identity and reports the remaining stale posts", async (t) => {
  const { layers, board, correct, inspect } = await fixture(t);
  const port = inspect().features[1];
  layers.replaceComponentReferences([{ ...board(), positionMm: [0, 0, 1.25] }]);
  const { report, undo } = await correct("stale_opening", "port:");
  assert.equal(report.status, "remaining_issues");
  assert.deepEqual(
    report.issues.map((i) => i.kind),
    ["stale_posts"],
  );
  const after = inspect().features[1];
  near(after.definition.uMm, port.definition.uMm - 1.25);
  assert.deepEqual(after.definition.association.pose.position, [0, 0, 1.25]);
  assert.deepEqual(after.sourceIds, port.sourceIds);
  undo();
});

test("a conflicting second board can be cleared by lateral movement with posts and USB refitted in the same Undo", async (t) => {
  const { layers, board, neighbour, correct, inspect } = await fixture(t);
  neighbour();
  const obstacle = structuredClone(layers.display.components[1]);
  const original = inspect();
  const { report, undo } = await correct("component_collision", "move:");
  assert.equal(report.status, "verified");
  near(board().positionMm[0], 2.2);
  const updated = inspect();
  near(
    updated.features[0].definition.centresMm[0][0],
    original.features[0].definition.centresMm[0][0] + 2.2,
  );
  near(updated.features[1].definition.association.pose.position[0], 2.2);
  assert.equal(updated.constraints, undefined);
  assert.deepEqual(layers.display.components[1], obstacle);
  undo();
});

test("an independently translated post and bore can be re-seated and connectivity verified", async (t) => {
  const { layers, inspect, correct } = await fixture(t);
  const ids = inspect().features[0].sourceIds.slice(0, 2);
  const originals = ids.map((id) => structuredClone(layers.project.layerStack.get(id).transform));
  for (const [index, id] of ids.entries()) {
    layers.select(id);
    const pose = structuredClone(originals[index]);
    pose.position[1] += 3 / layers.display.precision.millimetresPerUnit;
    layers.setActiveTransform(pose);
  }
  const { report, undo } = await correct("disconnected_geometry", "mount:");
  assert.equal(report.status, "verified");
  assert.deepEqual(report.components, { base: 1, lid: 1 });
  for (const [index, id] of ids.entries())
    assert.deepEqual(layers.project.layerStack.get(id).transform, originals[index]);
  undo();
});

test("a collision that would break centring constraints is rejected without silently dropping the binding", async (t) => {
  const { api, opts, input, save, neighbour, inspect } = await fixture(t);
  const { baseId, lidId, componentId } = input;
  value(
    await api.design(
      {
        type: "constrain-component",
        baseId,
        lidId,
        componentId,
        constraints: { centreXZ: true, gapMm: 5.5, minWallMm: 2.5 },
      },
      opts(),
    ),
  );
  neighbour();
  const before = save();
  const suggestions = value(await api.suggestCorrections(input, opts()));
  assert.ok(issue(suggestions.before, "component_collision"), JSON.stringify(suggestions.before));
  assert.deepEqual(suggestions.candidates, []);
  assert.ok(suggestions.rejected.some((r) => /constraint/i.test(r.reason)));
  assert.equal(inspect().constraints.centreXZ, true);
  assert.equal(before.compare(save()), 0);
});

test("a locally thin lid has no automatic side-wall repair", async (t) => {
  const { api, opts, input, save } = await fixture(t, (p) => {
    p.lid.thicknessMm = 2;
  });
  const before = save();
  const {
    before: report,
    candidates,
    rejected,
  } = value(await api.suggestCorrections(input, opts()));
  const lid = issue(report, "local_thinning");
  assert.equal(lid.targetId, input.lidId);
  assert.deepEqual(candidates, []);
  assert.ok(rejected.some((item) => item.id === lid.id && /manual/i.test(item.reason)));
  assert.equal(before.compare(save()), 0);
});
