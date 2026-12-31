// Run separately from the concurrent suite so the capacity test owns its worker memory.
import assert from "node:assert/strict";
import { ExportBrowserWorker } from "./fixtures/node-export-worker.mjs";

await import("./compile-core.mjs");
const { ExportBudget } = await import("../work/test-build/export-budget.mjs");
const { exportGlbAsync } = await import("../work/test-build/export-client.mjs");
const { identityTransform } = await import("../work/test-build/transform.mjs");
globalThis.Worker = ExportBrowserWorker;

// Wrap both seams by index. Every face is distinct and no planar reduction is expected.
function torus(rows, columns) {
  const positions = new Float32Array(rows * columns * 3);
  const normals = new Float32Array(positions.length);
  const indices = new Uint32Array(rows * columns * 6);
  for (let i = 0; i < rows; i++) {
    const u = (2 * Math.PI * i) / rows;
    const x = Math.cos(u),
      y = Math.sin(u);
    for (let j = 0; j < columns; j++) {
      const v = (2 * Math.PI * j) / columns;
      const c = Math.cos(v),
        s = Math.sin(v),
        radius = 0.75 + 0.25 * c;
      const a = i * columns + j,
        b = ((i + 1) % rows) * columns + j;
      const next = (j + 1) % columns;
      const d = i * columns + next,
        e = ((i + 1) % rows) * columns + next;
      positions.set([radius * x, radius * y, 0.25 * s], a * 3);
      normals.set([c * x, c * y, s], a * 3);
      indices.set([a, b, e, a, e, d], a * 6);
    }
  }
  return { positions, normals, indices };
}

async function checkCapacity(quality, triangles) {
  const source = {
    name: "Torus",
    step: 0.002,
    transform: identityTransform(),
    chunks: [torus(1000, triangles / 2000)],
  };
  for (const format of ["stl", "glb"]) {
    const budget = new ExportBudget(quality, "auto");
    const maxBytes = budget.encoderBytes([source], format, () => 64 * 1024 ** 2);
    assert.equal(budget.limit, 1024 ** 3);
    const { backend, data, report, stats } = await exportGlbAsync([source], quality, {
      maxBytes,
      stlMM: format === "stl" ? 100 : undefined,
    });
    assert.equal(backend, "worker");
    assert.equal(stats[0].inputTriangles, triangles);
    assert.equal(stats[0].triangles, triangles);
    assert.equal(stats[0].boundaryEdges, 0);
    assert.equal(stats[0].nonManifoldEdges, 0);
    assert.equal(stats[0].inconsistentEdges, 0);
    const view = new DataView(data);
    if (format === "stl") {
      assert.deepEqual(report.blocking, []);
      assert.deepEqual(report.warnings, []);
      assert.equal(report.components, 1);
      assert.deepEqual(report.dimensions, [100, 100, 25]);
      assert.equal(view.getUint32(80, true), triangles);
      assert.equal(data.byteLength, 84 + 50 * triangles);
    } else {
      assert.equal(view.getUint32(0, true), 0x46546c67);
      const json = new Uint8Array(data, 20, view.getUint32(12, true));
      const gltf = JSON.parse(new TextDecoder().decode(json));
      const primitive = gltf.meshes[0].primitives[0];
      assert.equal(gltf.accessors[primitive.indices].count, triangles * 3);
    }
    console.log(
      `${quality} ${format} preserved ${triangles.toLocaleString("en-US")} triangles in ${data.byteLength} bytes.`,
    );
  }
}

await checkCapacity("high", 1_000_000);
await checkCapacity("high", 1_200_000);
await checkCapacity("standard", 2_000_000);
