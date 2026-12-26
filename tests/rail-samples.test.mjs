import assert from "node:assert/strict";
import test from "node:test";
import { unzipSync } from "fflate";
import { Ray, Vector3 } from "three";
import { DEFAULT_ENCLOSURE, enclosurePlan } from "../work/test-build/enclosure-recipe.mjs";
import { layoutPlate } from "../work/test-build/print-plate.mjs";
import { railSampleParts } from "../work/test-build/rail-samples.mjs";
import { parseSTL } from "../work/test-build/stl.mjs";
import { validatePrintMesh } from "../work/test-build/stl-export.mjs";
import { write3MF } from "../work/test-build/three-mf.mjs";

const recipe = {
  ...DEFAULT_ENCLOSURE,
  cornerRadiusMm: 0,
  innerWidthMm: 52.7,
  innerDepthMm: 38,
  lid: { ...DEFAULT_ENCLOSURE.lid, type: "slide-on", clearanceMm: 0.13, retentionBumps: true },
};
const near = (actual, expected) =>
  assert(Math.abs(actual - expected) < 0.00001, `${actual} vs ${expected}`);

function edge(vertices, y) {
  const ray = new Ray(new Vector3(0, y, 0), new Vector3(1, 0, 0));
  let x = Infinity;
  for (let i = 0; i < vertices.length; i += 9) {
    const hit = ray.intersectTriangle(
      new Vector3().fromArray(vertices, i),
      new Vector3().fromArray(vertices, i + 3),
      new Vector3().fromArray(vertices, i + 6),
      false,
      new Vector3(),
    );
    if (hit) x = Math.min(x, hit.x);
  }
  return x;
}

for (const wallThicknessMm of [2.4, 8]) {
  test(`rail samples preserve the recipe taper and measured gaps with ${wallThicknessMm} mm walls`, async () => {
    const p = { ...recipe, wallThicknessMm };
    const before = structuredClone(p);
    const parts = await railSampleParts(p);
    assert.deepEqual(p, before);
    assert.equal(parts.length, 6);
    for (const [index, clearanceMm] of [0.1, 0.15, 0.2].entries()) {
      const sample = parts.slice(index * 2, index * 2 + 2);
      const { sources, mating } = enclosurePlan({ ...p, lid: { ...p.lid, clearanceMm } });
      const [rail, lid] = sample.map(({ data }) => parseSTL(new Uint8Array(data)));
      const reports = await Promise.all([validatePrintMesh(rail), validatePrintMesh(lid)]);
      for (const { warnings, blocking, components, dimensions } of reports) {
        assert.deepEqual(warnings, []);
        assert.deepEqual(blocking, []);
        assert.equal(components, 1);
        near(dimensions[2], 12);
      }
      near(reports[0].dimensions[0], p.innerWidthMm + 2 * wallThicknessMm);
      near(reports[1].dimensions[0], sources.lid.source.bottomWidth);
      const railTop = reports[0].dimensions[1] / 2;
      const lidCentre = railTop + sources.lid.y - mating.rimYmm;
      for (const offset of [-0.75, 0, 0.75]) {
        near(edge(rail, lidCentre + offset) - edge(lid, offset), clearanceMm);
      }
      for (const vertices of [rail, lid]) {
        // Count the valleys of the matching physical marks, away from the rails.
        const tips = new Set();
        const top = vertices === lid ? p.lid.thicknessMm / 2 : 2 - railTop;
        for (let i = 0; i < vertices.length; i += 3) {
          if (Math.abs(vertices[i]) < 4 && Math.abs(vertices[i + 1] - (top - 0.6)) < 1e-5)
            tips.add(vertices[i]);
        }
        assert.equal(tips.size, index + 1);
      }
    }
  });
}

test("the six named meshes pack upright on a millimetre 3MF plate", async () => {
  const parts = await railSampleParts(recipe);
  const normals = parts.map(() => [0, -1, 0]);
  assert.throws(() => layoutPlate(parts, normals, { width: 40, depth: 40 }), /do not fit/);
  const placements = layoutPlate(parts, normals, { width: 180, depth: 180 });
  const archive = write3MF(
    parts.map((part, i) => ({ ...part, transform: placements[i].transform })),
    8 * 1024 ** 2,
  );
  const xml = new TextDecoder().decode(unzipSync(archive)["3D/3dmodel.model"]);
  assert.match(xml, /unit="millimeter"/);
  assert.equal(xml.match(/<item /g).length, 6);
  for (const [i, name] of ["0.10", "0.15", "0.20"].entries()) {
    for (const role of ["Rail", "Lid"])
      assert(xml.includes(`${role} ${name} mm · ${i + 1} groove`));
  }
  for (const p of placements) {
    assert(p.contact > 0);
    assert.equal(p.transform[5], 1);
  }
});

test("sample generation rejects lift-off lids and dimensions that cannot fit all three clearances", async () => {
  await assert.rejects(railSampleParts(DEFAULT_ENCLOSURE), /slide-on/);
  await assert.rejects(railSampleParts({ ...recipe, wallThicknessMm: 0.35 }), /clearance/i);
});
