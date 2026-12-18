import assert from "node:assert/strict";
import test from "node:test";
import { Ray, Vector3 } from "three";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { inspectSlot, slotFixture, verifySlotFaces } from "../scripts/fixtures/export-slot.mjs";
import { exportPartSTL } from "../work/test-build/assembly-tools.mjs";
import { describeSlots } from "../work/test-build/export-accuracy.mjs";
import { exportRefiner } from "../work/test-build/export-refinement.mjs";
import { localSlotCells } from "../work/test-build/export-slots.mjs";
import { extractRegion } from "../work/test-build/mesh-extraction.mjs";
import { saveSculptProject } from "../work/test-build/project.mjs";
import { SDFVolume } from "../work/test-build/sdf.mjs";
import { validatePrintMesh } from "../work/test-build/stl-export.mjs";
import { identityTransform } from "../work/test-build/transform.mjs";

function setup(axis = 0, offset = 0) {
  const volume = new SDFVolume(32, 1.55, false);
  const size = [0.7, 0.7, 0.7],
    u = (axis + 1) % 3,
    v = (axis + 2) % 3;
  size[axis] = 0.036;
  const transform = identityTransform();
  transform.position[axis] = offset;
  const cutter = {
    id: "tool",
    primitive: { kind: "box", cornerRadius: 0, width: size[0], height: size[1], depth: size[2] },
    transform,
  };
  const cut = { enabled: true, sourceId: cutter.id, operation: "difference" };
  const root = { id: "host", visible: true, booleanModifiers: [cut] };
  const layers = [root, cutter];
  const field = (...p) =>
    Math.max(
      Math.abs(p[axis]) - 0.88,
      Math.abs(p[u]) - 0.7,
      Math.abs(p[v]) - 0.212,
      Math.min(0.018 - Math.abs(p[axis] - offset), 0.35 - Math.abs(p[u]), 0.35 - Math.abs(p[v])),
    );
  const stats = { samples: 0, improved: 0 },
    report = { patches: [], cells: 0, skipped: 0 };
  const refine = exportRefiner(field, [0, 0, 0], volume.step, 32 ** 3, 2, stats);
  const plan = (edges = false) =>
    localSlotCells(
      layers,
      volume,
      [0, 0, 0],
      refine.sample,
      refine,
      edges ? refine : undefined,
      report,
    );
  return { volume, field, plan, refine, report, cutter, cut, layers, stats };
}

for (const faces of [false, true])
  test(
    "local columns meet untouched cells across chunk seams on all axes, face sampling " + faces,
    async () => {
      for (const axis of [0, 1, 2]) {
        const offset = [0.007, -0.013, 0.049][axis];
        const { field, volume, plan, refine, report, cutter } = setup(axis, offset);
        if (faces) {
          report.refineFaces = true;
          // In a wall cutter, depth follows the local Z axis.
          if (axis === 1) cutter.transform.rotation[1] = Math.PI / 2;
          if (axis === 2) {
            cutter.primitive.height = 0.036;
            cutter.primitive.depth = 0.7;
            cutter.transform.rotation[0] = Math.PI / 2;
          }
        }
        for (let z = 0; z < 32; z++)
          for (let y = 0; y < 32; y++)
            for (let x = 0; x < 32; x++)
              volume.values[volume.index(x, y, z)] = field(
                ...[x, y, z].map((q) => volume.coordinate(q)),
              );
        const original = volume.values.slice();
        const edges = axis === 1;
        const cells = plan(edges);
        assert.equal(report.patches[0].axis, axis);
        const patch = report.patches[0];
        assert.equal(patch.divisions, 8);
        if (faces) {
          assert.equal(patch.faces.axis, (axis + 2) % 3);
          assert.equal(patch.faces.bands.length, 2);
          assert(patch.faces.extraSamples > 0);
          assert.match(describeSlots(report, volume.step), /Both wall faces sampled/);
        } else assert.equal(patch.faces, undefined);
        const p = [];
        for (let z = 0; z < 31; z += 8)
          for (let y = 0; y < 31; y += 8)
            for (let x = 0; x < 31; x += 8) {
              const min = [x, y, z],
                max = min.map((q) => Math.min(31, q + 8));
              const region = extractRegion(
                volume,
                { min, max },
                undefined,
                false,
                undefined,
                false,
                undefined,
                { refine: edges ? refine : undefined, local: cells },
              );
              assert(region.normals.every(Number.isFinite));
              for (const k of region.positions) p.push(k);
            }
        const positions = Float32Array.from(p);
        const r = await validatePrintMesh(positions);
        assert.equal(r.components, 1);
        assert.equal(
          r.boundaryEdges +
            r.nonManifoldEdges +
            r.inconsistentEdges +
            r.invertedComponents +
            r.degenerateTriangles,
          0,
        );
        const v = (axis + 2) % 3;
        const ray = new Ray(
          new Vector3().setComponent(axis, offset).setComponent(v, -1),
          new Vector3().setComponent(v, 1),
        );
        const a = new Vector3(),
          b = new Vector3(),
          c = new Vector3(),
          hit = new Vector3();
        for (let i = 0; i < p.length; i += 9)
          assert(
            !ray.intersectTriangle(
              a.fromArray(p, i),
              b.fromArray(p, i + 3),
              c.fromArray(p, i + 6),
              false,
              hit,
            ),
          );
        assert.deepEqual(volume.values, original);
      }
    },
  );

test("slot selection ignores disabled cutters and oblique cuts, refuses excessive or overlapping regions", () => {
  const { cut, cutter, layers, plan, stats, report } = setup();
  cut.enabled = false;
  assert.equal(plan(), undefined);
  cut.enabled = true;
  cutter.transform.rotation[1] = 0.3;
  assert.equal(plan(), undefined);
  assert.equal(report.skipped, 1);
  cutter.transform.rotation[1] = 0;
  cutter.primitive.width = 0.01;
  assert.throws(() => plan(), /16 subdivisions/);
  cutter.primitive.width = 0.036;
  cutter.primitive.height = cutter.primitive.depth = 3;
  assert.throws(() => plan(), /4,096/);
  cutter.primitive.height = cutter.primitive.depth = 0.7;
  layers.push({ ...cutter, id: "overlap" });
  layers[0].booleanModifiers.push({ ...cut, sourceId: "overlap" });
  assert.throws(() => plan(), /overlap/);
  assert.equal(stats.samples, 0);
});

test("face sampling needs a common pair of transitions and shares the position budget", () => {
  const ambiguous = setup();
  ambiguous.report.refineFaces = true;
  ambiguous.cutter.transform.position[2] = 0.5;
  assert(ambiguous.plan());
  assert.equal(ambiguous.report.patches[0].faces, undefined);
  assert.match(describeSlots(ambiguous.report, 0.1), /Could not isolate both faces/);
  const large = setup();
  large.report.refineFaces = true;
  large.cutter.primitive.height = 0.8;
  large.cutter.primitive.depth = 1.2;
  assert.throws(() => large.plan(), /face refinement exceeds 4,096/);
  assert.equal(large.report.patches.length, 0);
});

test("slot STL preserves global grid and original input, reports flared inner face and supports cancellation", async (t) => {
  const layers = await slotFixture();
  t.after(() => layers.dispose());
  const base = layers.project.activeLayerId;
  const before = saveSculptProject(layers.project),
    undo = layers.undoCount;
  const run = (signal, progress, limit = 768, refineSlotFaces = true) =>
    exportPartSTL(layers, base, signal, "high", limit * 1024 ** 2, undefined, 192, {
      refineSlots: true,
      refineSlotFaces,
      progress,
    });
  await assert.rejects(run(undefined, undefined, 80), /memory/i);
  const cancel = new AbortController();
  await assert.rejects(
    run(cancel.signal, (p) => {
      if (p.stage.startsWith("Meshing")) cancel.abort();
    }),
    /cancel/i,
  );
  const { data, profile, report } = await run(undefined, undefined, 768, false);
  assert.equal(profile.preparation.evaluation.samples, 192 ** 3);
  assert.equal(report.effectiveResolutionMM.toFixed(6), "0.278075");
  assert.equal(report.refinement.slots.patches[0].extraSamples, 1008);
  const geometry = new STLLoader().parse(data);
  assert.equal(inspectSlot(geometry.getAttribute("position").array).rays, 273);
  geometry.dispose();
  assert(
    report.accuracy.sections.some(
      (s) => s.section.label.includes("95%") && s.status === "distorted",
    ),
  );
  const refined = await run();
  assert.equal(refined.profile.preparation.evaluation.samples, 192 ** 3);
  assert.equal(refined.report.effectiveResolutionMM, report.effectiveResolutionMM);
  const patch = refined.report.refinement.slots.patches[0];
  assert.equal(patch.extraSamples + patch.faces.extraSamples, 3304);
  const cuts = refined.report.accuracy.sections.filter((s) =>
    s.section.label.startsWith("Fine slot"),
  );
  assert.equal(cuts.length, 13);
  assert(cuts.some((s) => s.section.label.includes("99.95%")));
  assert(cuts.every((s) => s.status === "sampled"));
  const decoded = new STLLoader().parse(refined.data);
  verifySlotFaces(inspectSlot(decoded.getAttribute("position").array));
  decoded.dispose();
  assert.equal(layers.undoCount, undo);
  assert.deepEqual(saveSculptProject(layers.project), before);
});

test("a slot on a grid line retains one pair of shoulder crossings across the whole near-face probe", async (t) => {
  const layers = await slotFixture(0.139);
  t.after(() => layers.dispose());
  const { data, report } = await exportPartSTL(
    layers,
    layers.project.activeLayerId,
    undefined,
    "high",
    768 * 1024 ** 2,
    undefined,
    192,
    { refineSlots: true, refineSlotFaces: true },
  );
  const width = report.accuracy.sections.find(
    (s) => s.section.label === "Fine slot · 99.95% into wall U",
  );
  assert.equal(width.section.halfLength, 0.55);
  assert.equal(width.status, "sampled");
  assert.equal(width.hits.length, 2);
  assert(Math.abs(width.dimensions[0].measuredMM - 0.1) < 0.0001);
  const decoded = new STLLoader().parse(data);
  verifySlotFaces(inspectSlot(decoded.getAttribute("position").array, new Vector3(), true, 0.139));
  decoded.dispose();
});
