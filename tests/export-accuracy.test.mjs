import assert from "node:assert/strict";
import test from "node:test";
import { Color, Vector3 } from "three";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { createHeadlessEditor } from "../scripts/headless-enclosure.mjs";
import { partSources } from "../work/test-build/assembly.mjs";
import { exportPartSTL } from "../work/test-build/assembly-tools.mjs";
import { prepareBooleanExport } from "../work/test-build/boolean-export.mjs";
import { prepareComposite, prepareCompositeColour } from "../work/test-build/compositor.mjs";
import { DEFAULT_ENCLOSURE } from "../work/test-build/enclosure-recipe.mjs";
import {
  accuracyWarnings,
  clearanceSummary,
  measureSections,
} from "../work/test-build/export-accuracy.mjs";
import { ExportWork } from "../work/test-build/export-mesh.mjs";
import { exportRefiner } from "../work/test-build/export-refinement.mjs";
import { LayerStack, SculptProject } from "../work/test-build/layers.mjs";
import { saveSculptProject } from "../work/test-build/project.mjs";
import { validatePrintMesh } from "../work/test-build/stl-export.mjs";

const budget = 768 * 1024 ** 2;
const options = (api) => ({ expectedRevision: api.revision });
const ok = (r) => {
  assert(r.ok, JSON.stringify(r));
  return r.value;
};

test("final binary sections distinguish narrow, shifted, blocked, ambiguous and missing geometry", async () => {
  // Two outward planes, hit twice per face along their shared diagonal.
  const data = new ArrayBuffer(84 + 4 * 50),
    view = new DataView(data);
  view.setUint32(80, 4, true);
  let face = 0;
  for (const x of [-0.1, 0.1]) {
    const a = [x, -1, -1],
      b = [x, 1, -1],
      c = [x, 1, 1],
      d = [x, -1, 1];
    for (const tri of [
      [a, b, c],
      [a, c, d],
    ]) {
      if (x < 0) tri.reverse();
      for (const [i, v] of tri.flat().entries()) view.setFloat32(96 + 50 * face + 4 * i, v, true);
      face++;
    }
  }
  const line = {
    label: "Thin web",
    centre: [0, 0, 0],
    axis: [1, 0, 0],
    halfLength: 1,
    expected: [-0.1, 0.1],
    first: "enter",
    spans: [{ name: "web", from: 0, to: 1 }],
  };
  const sections = await measureSections(
    data,
    [
      line,
      { ...line, centre: [0.1, 0, 0] },
      { ...line, expected: [], spans: [] },
      { ...line, first: "exit" },
      { ...line, centre: [0, 5, 0] },
    ],
    0.3,
    0.05,
    new ExportWork(),
  );
  assert.deepEqual(
    sections.map((s) => s.status),
    ["sampled", "distorted", "obstructed", "uncertain", "missing"],
  );
  assert.deepEqual(sections[0].undersampled, ["web"]);
  assert(Math.abs(sections[0].dimensions[0].errorMM) < 1e-6);
  assert.equal(sections[4].dimensions.length, 0);
  assert.match(
    accuracyWarnings({ sections, clearanceMM: 0.1, stepMM: 0.3 }).join(" "),
    /Fewer than two grid steps across web/,
  );
  await assert.rejects(
    measureSections(data, Array(65).fill(line), 1, 1, new ExportWork()),
    /oversized/,
  );
  await assert.rejects(
    measureSections(data, [line], 1, 1, new ExportWork(AbortSignal.abort())),
    /cancelled/,
  );
  await assert.rejects(
    measureSections(data, [line], 1, 1, new ExportWork(undefined, () => false)),
    /source changed/,
  );
});

test("refinement improves a curved crossing without leaving its edge and refuses exhausted work", () => {
  const stats = { samples: 0, improved: 0 };
  const f = (x) => x * x - 0.4;
  const refine = exportRefiner(f, [0, 0, 0], 1, 100, 1, stats);
  const t = refine([0, 0, 0], [1, 0, 0], f(0), f(1), 0.4);
  assert(t > 0 && t < 1 && Math.abs(f(t)) < 0.005);
  assert(stats.samples <= 5 && stats.improved === 1);
  const plateau = exportRefiner((x) => 0.1 - 1e-12 * x, [0, 0, 0], 1, 100, 1, {
    samples: 0,
    improved: 0,
  });
  assert.equal(plateau([0, 0, 0], [1, 0, 0], 1, -1, 0.5), 0.5);
  assert.throws(
    () =>
      exportRefiner(f, [0, 0, 0], 1, 16_000_000, 16, { samples: 0, improved: 0 })(
        [0, 0, 0],
        [1, 0, 0],
        f(0),
        f(1),
        0.4,
      ),
    /source-sample budget/,
  );
});

test("transformed printable parts measure actual STL gaps, preserve sources and flag a disabled opening", async (t) => {
  const { layers, api } = createHeadlessEditor();
  t.after(() => layers.dispose());
  const { base, lid } = ok(await api.enclosure.create(DEFAULT_ENCLOSURE, options(api))).partIds;
  ok(
    await api.enclosure.setFeature(
      base,
      lid,
      {
        kind: "cutout",
        name: "Port",
        anchor: "enclosure.base.wall.right",
        shape: "rectangle",
        uMm: 0,
        vMm: 6,
        widthMm: 6,
        heightMm: 5,
        insetMm: 0,
      },
      options(api),
    ),
  );
  const stack = layers.project.layerStack;
  ok(
    await api.execute(
      {
        type: "boolean.update",
        id: base,
        modifiers: stack
          .get(base)
          .booleanModifiers.map((m, i) => (i === 1 ? { ...m, enabled: false } : m)),
      },
      options(api),
    ),
  );
  ok(
    await api.execute(
      {
        type: "object.transform",
        id: base,
        unit: "mm",
        transform: { position: [12, -8, 3], rotation: [0, Math.PI / 2, 0], scale: [1, 1, 1] },
      },
      options(api),
    ),
  );
  const before = saveSculptProject(layers.project),
    undo = layers.undoCount;
  const run = (part, refineEdges) =>
    exportPartSTL(layers, part, undefined, "high", budget, undefined, 192, { refineEdges });
  const result = await run(base, true);
  assert(result.report.refinement.samples > 0);
  const check = await validatePrintMesh(
    new STLLoader().parse(result.data).getAttribute("position").array,
  );
  assert.deepEqual(check.blocking, []);
  assert.equal(check.components, 1);
  const a = result.report.accuracy;
  assert.equal(a.partId, base);
  assert.equal(
    a.sections.find((s) => s.section.label === "Port · through centre").status,
    "obstructed",
  );
  assert(a.sections.some((s) => s.section.label.startsWith("Port") && s.status === "missing"));
  assert(a.sections.filter((s) => s.section.mating).every((s) => s.status === "sampled"));
  assert(Math.abs(a.sections[0].dimensions[0].measuredMM - 3) < 0.001);
  const other = await run(lid, false);
  assert.equal(other.report.refinement, undefined);
  const reports = [other.report.accuracy, a];
  assert.match(clearanceSummary(reports, stack), /X 0\.050 \/ 0\.050/);
  assert.equal(clearanceSummary([...reports, a], stack), undefined);
  assert.equal(clearanceSummary([a, a], stack), undefined);
  assert.deepEqual((await run(base, true)).data, result.data);
  await assert.rejects(
    exportPartSTL(layers, base, undefined, "high", 1024, undefined, 192, { refineEdges: true }),
    /memory/i,
  );
  assert.deepEqual(saveSculptProject(layers.project), before);
  assert.equal(layers.undoCount, undo);
});

test("edge placement samples the ordered field and GLB colours at final positions, with cancellation", async (t) => {
  const { layers, api } = createHeadlessEditor();
  t.after(() => layers.dispose());
  const { base } = ok(await api.enclosure.create(DEFAULT_ENCLOSURE, options(api))).partIds;
  const sources = partSources(layers.project.layerStack, base);
  const project = new SculptProject(new LayerStack(sources), layers.project.settings);
  const before = saveSculptProject(layers.project);
  const prepare = (refine, signal, progress) =>
    prepareBooleanExport(
      layers,
      project,
      signal,
      false,
      progress,
      budget,
      64,
      true,
      undefined,
      undefined,
      { refineEdges: refine },
    );
  const field = prepareComposite(sources);
  const colour = prepareCompositeColour(sources, (l) => layers.runtime(l.id).paintSurface.base);
  async function residual(refine) {
    const prepared = await prepare(refine);
    try {
      const [source] = prepared.sources;
      const p = new Vector3(),
        origin = new Vector3(...source.transform.position),
        rgb = new Color();
      let sum = 0;
      for (const c of source.chunks) {
        for (let i = 0; i < c.positions.length; i += 39) {
          p.fromArray(c.positions, i).add(origin);
          sum += Math.abs(field(p.x, p.y, p.z));
          colour(p, rgb);
          for (const [k, v] of rgb.toArray().entries())
            assert(Math.abs(c.colours[i + k] - v) < 1e-5);
        }
      }
      return { sum, triangles: prepared.profile.evaluation.triangles };
    } finally {
      prepared.dispose();
    }
  }
  const ordinary = await residual(false),
    refined = await residual(true);
  assert.equal(refined.triangles, ordinary.triangles);
  assert(refined.sum < ordinary.sum);
  const controller = new AbortController();
  await assert.rejects(
    prepare(true, controller.signal, (p) => {
      if (p.stage.startsWith("Meshing")) controller.abort();
    }),
    /cancelled/i,
  );
  assert.deepEqual(saveSculptProject(layers.project), before);
});
