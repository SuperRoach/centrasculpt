// Run from the repository root with node scripts/manufacturing-coupon.mjs.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHeadlessEditor } from "./headless-enclosure.mjs";

const { exportPartSTL } = await import("../work/test-build/assembly-tools.mjs");
const { measureSections } = await import("../work/test-build/export-accuracy.mjs");
const { ExportWork } = await import("../work/test-build/export-mesh.mjs");
const { IndependentLayers } = await import("../work/test-build/independent-layers.mjs");
const { openSculptProject, saveSculptProject } = await import("../work/test-build/project.mjs");
const { parseSTL } = await import("../work/test-build/stl.mjs");
const { validatePrintMesh } = await import("../work/test-build/stl-export.mjs");

const output = "work/phase-15/manufacturing";
const path = `${output}/hole-coupon`;
const plate = { kind: "box", width: 25, depth: 10, height: 4 };
const holes = [2, 3, 4].map((diameter, index) => ({ diameter, x: 8 * (index - 1) }));

async function createCoupon() {
  const { layers, api } = createHeadlessEditor();
  try {
    const seed = layers.project.activeLayerId;
    const steps = [
      { as: "plate", command: { type: "primitive.create", unit: "mm", source: plate } },
      { command: { type: "object.rename", id: "$plate", name: "Hole gauge" } },
      { command: { type: "part.define", objectId: "$plate", clearanceMM: 0 } },
    ];
    for (const { diameter, x } of holes) {
      const as = `bore${diameter}`;
      const id = `$${as}`;
      const source = { kind: "cylinder", diameter, height: plate.height + 2 };
      const transform = { position: [x, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };
      steps.push(
        { as, command: { type: "primitive.create", unit: "mm", source } },
        { command: { type: "object.transform", id, unit: "mm", transform } },
        { command: { type: "object.rename", id, name: `Ø${diameter} mm through hole` } },
        {
          command: { type: "boolean.create", id: "$plate", sourceId: id, operation: "difference" },
        },
        { command: { type: "part.assign", objectId: id, partId: "$plate" } },
      );
    }
    steps.push({ command: { type: "object.delete", id: seed } });
    const built = await api.batch(steps, { expectedRevision: api.revision });
    assert.ok(built.ok, JSON.stringify(built.error));
    const { project } = layers;
    layers.select(built.value.aliases.plate);
    project.name = "Vertical hole coupon";
    const display = layers.display.snapshot(project.id, project.layerStack.layers);
    await writeFile(`${path}.form`, new Uint8Array(saveSculptProject(project, display)));
  } finally {
    layers.dispose();
  }
}

async function exportCoupon() {
  const bytes = Uint8Array.from(await readFile(`${path}.form`));
  const project = openSculptProject(bytes.buffer);
  const layers = new IndependentLayers(project);
  try {
    const body = project.activeLayer;
    assert.equal(body.booleanModifiers.length, holes.length);
    const { data, report } = await exportPartSTL(
      layers,
      body.id,
      undefined,
      "high",
      512 * 1024 ** 2,
      undefined,
      256,
    );
    // Rotate Pliant's +Y to slicer +Z, preserving handedness and 1:1 scale.
    // Rotate normals too, translating vertices only to put the bed at Z=0.
    const file = new DataView(data);
    for (let face = 84; face < data.byteLength; face += 50) {
      for (let i = 0; i < 4; i++) {
        const start = face + 12 * i;
        const y = file.getFloat32(start + 4, true);
        file.setFloat32(start + 4, -file.getFloat32(start + 8, true), true);
        file.setFloat32(start + 8, y + (i ? report.dimensions[1] / 2 : 0), true);
      }
    }
    return { data, stepMM: report.effectiveResolutionMM };
  } finally {
    layers.dispose();
  }
}

// Eight diameters per height and one unobstructed vertical line per hole.
async function checkHole(data, stepMM, { diameter, x }) {
  const sections = [];
  for (const z of [plate.height / 4, (3 * plate.height) / 4]) {
    for (let i = 0; i < 8; i++) {
      const angle = (i * Math.PI) / 8;
      sections.push({
        label: `Ø${diameter} at Z=${z}, angle ${i * 22.5}°`,
        centre: [x, 0, z],
        axis: [Math.cos(angle), Math.sin(angle), 0],
        halfLength: 3,
        expected: [-diameter / 2, diameter / 2],
        first: "exit",
        spans: [{ name: "diameter", from: 0, to: 1 }],
      });
    }
  }
  sections.push({
    label: `Ø${diameter} through centre`,
    centre: [x, 0, plate.height / 2],
    axis: [0, 0, 1],
    halfLength: plate.height,
    expected: [],
    first: "enter",
    spans: [],
  });
  const results = await measureSections(data, sections, stepMM, 0.03, new ExportWork());
  for (const r of results) {
    assert.equal(r.status, "sampled", JSON.stringify(r));
    assert.deepEqual(r.undersampled, []);
  }
  const diameters = results.flatMap((r) => r.dimensions.map((d) => d.measuredMM));
  assert.equal(diameters.length, 16);
  assert.ok(diameters.every((mm) => Number.isFinite(mm) && Math.abs(mm - diameter) <= 0.03));
  return {
    xMM: x,
    nominalDiameterMM: diameter,
    sampledDiameters: diameters.length,
    minimumMeshDiameterMM: Math.min(...diameters),
    maximumMeshDiameterMM: Math.max(...diameters),
    maxAbsoluteErrorMM: Math.max(...diameters.map((n) => Math.abs(n - diameter))),
  };
}

await mkdir(output, { recursive: true });
await createCoupon();
const { data, stepMM } = await exportCoupon();
const mesh = await validatePrintMesh(parseSTL(new Uint8Array(data)));
assert.equal(mesh.components, 1);
assert.deepEqual(mesh.blocking, []);
for (const key of [
  "boundaryEdges",
  "nonManifoldEdges",
  "inconsistentEdges",
  "degenerateTriangles",
  "invertedComponents",
])
  assert.equal(mesh[key], 0, key);
for (const [i, dimension] of [plate.width, plate.depth, plate.height].entries())
  assert.ok(Math.abs(mesh.dimensions[i] - dimension) < 0.01);
const report = {
  orientation: "STL +Z up, native +Y up. Print at 100% in mm.",
  stepMM,
  mesh,
  verification:
    "Digital only. Eight diameters each at 1 and 3 mm above the bed and one axial through check per hole. Physical calibration pending.",
  holes: [],
};
for (const hole of holes) report.holes.push(await checkHole(data, stepMM, hole));
await writeFile(`${path}.stl`, new Uint8Array(data));
await writeFile(`${path}.json`, JSON.stringify(report, null, 2));
console.log(report);
