import assert from "node:assert/strict";
import test from "node:test";
import { BoxGeometry } from "three";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { compareSections, sectionProbes } from "../scripts/fixtures/export-section-probes.mjs";
import { sampledDistance } from "../scripts/fixtures/export-surface-probes.mjs";
import { ExportWork, optimiseExportMesh } from "../work/test-build/export-mesh.mjs";
import { encodeSTL, validatePrintMesh } from "../work/test-build/stl-export.mjs";
import { identityTransform } from "../work/test-build/transform.mjs";

const budget = 64 * 1024 ** 2;
const read = (result) => new STLLoader().parse(result.data).attributes.position.array;

function subdivided() {
  const g = new BoxGeometry(6, 4, 2, 12, 8, 4);
  // Deliberately split across indexed chunks. One crease is shared by
  // several chunks. Keep the actual Float32 samples at both ends.
  const chunks = [];
  for (let i = 0; i < g.index.count; i += 123) {
    chunks.push({
      indices: g.index.array.slice(i, i + 123),
      positions: g.attributes.position.array.slice(),
      normals: g.attributes.normal.array.slice(),
    });
  }
  g.dispose();
  return { name: "sharp box", step: 0.5, transform: identityTransform(), chunks };
}

test("physical High removes flat interiors and straight crease samples across chunks with the same closed footprint", async () => {
  const s = subdivided();
  s.transform.position = [4, -3, 1];
  s.transform.scale = [1, 0.75, 0.5];
  const original = structuredClone(s);
  const fast = await encodeSTL([s], "fast", budget, 60);
  const high = await encodeSTL([s], "high", budget, 60);
  assert(high.report.exactPlanarRemoved > 0);
  assert(high.report.triangles < fast.report.triangles / 2);
  assert.equal(high.stats[0].triangles, high.report.triangles);
  assert.equal(high.stats[0].vertices, 2 + high.report.triangles / 2);
  assert.deepEqual(high.report.dimensions, [60, 30, 10]);
  const a = read(fast),
    b = read(high);
  const report = await validatePrintMesh(b);
  assert.equal(report.components, 1);
  assert.deepEqual([...report.blocking, ...report.warnings], []);
  assert(sampledDistance(a, b).maxMM < 1e-9);
  assert(sampledDistance(b, a).maxMM < 1e-9);
  const delta = compareSections(sectionProbes(a, 61), sectionProbes(b, 61));
  assert.equal(delta.changedCounts, 0);
  assert(delta.maxIntervalMM < 1e-9);
  assert.deepEqual((await encodeSTL([s], "high", budget, 60)).data, high.data);
  assert.deepEqual(s, original);
});

test("single-shell pass leaves paint, open surfaces, separate parts and other presets alone", async () => {
  const s = subdivided();
  const second = structuredClone(s);
  second.transform.position = [8, 0, 0];
  const pair = await encodeSTL([s, second], "high", budget, 140);
  assert.equal(pair.report.components, 2);
  assert.equal(pair.report.exactPlanarRemoved, undefined);
  for (const quality of ["standard", "fast"]) {
    const file = await encodeSTL([s], quality, budget, 60);
    assert.equal(file.report.exactPlanarRemoved, undefined);
    assert.equal(file.stats[0].planarRemoved, 0);
    assert.equal(
      file.report.triangles,
      s.chunks.reduce((n, c) => n + c.indices.length / 3, 0),
    );
  }
  s.chunks[0].colours = new Float32Array(s.chunks[0].positions.length).fill(1);
  assert.equal((await encodeSTL([s], "high", budget, 60)).report.exactPlanarRemoved, undefined);
  s.chunks.shift();
  const open = await encodeSTL([s], "high", budget, 60);
  assert(open.report.boundaryEdges > 0);
  assert.equal(open.report.exactPlanarRemoved, undefined);
});

test("cancellation or source revision changes during physical simplification never publish or alter inputs", async () => {
  const s = subdivided(),
    before = structuredClone(s);
  for (const stage of [
    "Balancing planar triangles",
    "Reducing exact print planes",
    "Publishing exact print planes",
  ]) {
    const abort = new AbortController();
    let current = true;
    const work = new ExportWork(abort.signal, () => current);
    work.pause = async (name) => {
      if (name === stage) {
        if (stage.startsWith("Reducing")) current = false;
        else abort.abort();
      }
      work.check();
    };
    await assert.rejects(
      encodeSTL([s], "high", budget, 60, work),
      stage.startsWith("Reducing") ? /source changed/ : /cancelled/,
    );
    assert.deepEqual(s, before);
  }
});

test("collision chains retain exact colour seams, signed zero equality and nearby vertices", async () => {
  const chunks = Array.from({ length: 12 }, (_, i) => ({
    positions: Float32Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0),
    normals: Float32Array.of(0, 0, 1, 0, 0, 1, 0, 0, 1),
    colours: new Float32Array(9).fill(i / 12),
  }));
  const duplicates = structuredClone(chunks);
  for (const c of duplicates) c.positions[0] = -0;
  const near = structuredClone(chunks[0]);
  near.positions[0] = 1e-10;
  const result = await optimiseExportMesh(
    { ...subdivided(), chunks: [...chunks, ...duplicates, near] },
    "high",
  );
  assert.equal(result.stats.removedDuplicate, 12);
  assert.equal(result.stats.vertices, 37);
  assert.equal(result.stats.triangles, 13);
  assert.equal(new Set(result.colours).size, 12);
  assert(result.positions.includes(Math.fround(1e-10)));
});

test("an off-plane corner in a subdivided face survives exact print reduction", async () => {
  const source = subdivided();
  for (const c of source.chunks) {
    for (let i = 0; i < c.positions.length; i += 3)
      if (c.positions[i] === 0 && c.positions[i + 1] === 0 && c.positions[i + 2] === 1)
        c.positions[i + 2] = 0.999;
  }
  const a = read(await encodeSTL([source], "fast", budget, 60)),
    b = read(await encodeSTL([source], "high", budget, 60));
  const z = [];
  for (let i = 0; i < b.length; i += 3)
    if (b[i] === 0 && b[i + 1] === 0 && b[i + 2] > 0) z.push(b[i + 2]);
  assert(z.length && z.every((x) => Math.abs(x - 9.99) < 1e-5));
  assert(sampledDistance(a, b).maxMM < 1e-8);
  assert(sampledDistance(b, a).maxMM < 1e-8);
});
