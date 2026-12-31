import assert from "node:assert/strict";
import test from "node:test";
import { BoxGeometry } from "three";
import { ExportBudget, prepareLargeHighSTL } from "../work/test-build/export-budget.mjs";
import {
  compactPlanarSources,
  exportAdmission,
  exportMemoryBudget,
} from "../work/test-build/export-mesh.mjs";
import { encodeSTL } from "../work/test-build/stl-export.mjs";
import { identityTransform } from "../work/test-build/transform.mjs";

// Repeat indexed faces to exercise a million input triangles without shipping
// a native project or making the test allocate a million distinct vertices.
function box(count, x) {
  const geometry = new BoxGeometry(1, 1, 1, 2, 2, 2);
  geometry.translate(x, 0, 0);
  const original = geometry.index.array;
  const indices = new Uint16Array(count * 3);
  for (let i = 0; i < indices.length; i += original.length)
    indices.set(original.subarray(0, indices.length - i), i);
  return {
    positions: geometry.attributes.position.array,
    normals: geometry.attributes.normal.array,
    indices,
  };
}
const source = (...chunks) => ({
  step: 0.1,
  name: "boxes",
  transform: identityTransform(),
  chunks,
});
const editor = () => 32 * 1024 ** 2;
const high = () => new ExportBudget("high", "auto");

test("chunk cleanup keeps valid faces beside unused vertices and fully degenerate chunks", async () => {
  const empty = box(0, 10);
  const collapsed = box(1, 20);
  collapsed.indices.fill(0);
  const layers = [source(empty, collapsed, box(48, 0))];
  const before = structuredClone(layers);
  const max = exportMemoryBudget(256);
  const prepared = await compactPlanarSources(layers, max);
  assert.equal(prepared.sources[0].chunks.length, 1);
  assert.equal(prepared.reductions[0].removedDegenerate, 1);
  assert.equal(prepared.removedTriangles, 1);
  const { report } = await encodeSTL(prepared.sources, "high", max, 100);
  assert.deepEqual(report.dimensions, [100, 100, 100]);
  assert.deepEqual(report.blocking, []);
  assert.deepEqual(layers, before);
  await assert.rejects(
    compactPlanarSources([source({ ...collapsed, positions: new Float32Array() })], max),
    /Invalid source triangle buffers/,
  );
});

test("large committed High STL prepares indexed layers before whole-mesh admission", async () => {
  const layers = [source(box(100_000, 0), box(100_000, 2)), source(box(1_000_048, 4))];
  const budget = high();
  const steps = [];
  assert.throws(() => budget.encoderBytes(layers, "stl", editor), /1200048.*1200000/);
  const staged = await prepareLargeHighSTL(
    layers,
    budget,
    editor,
    new AbortController().signal,
    (p) => steps.push(p),
  );
  assert.equal(budget.limit, exportMemoryBudget(1024));
  assert.equal(steps.length, 3);
  assert.equal(steps[0].total, 3);
  assert.equal(layers[0].chunks[0].indices.length, 300_000);
  assert.equal(staged.reductions[0].removedDuplicate, 200_000 - 2 * 48);
  assert.equal(staged.reductions[1].removedDuplicate, 1_000_048 - 48);
  assert.equal(
    staged.bytes,
    staged.sources
      .flatMap((s) => s.chunks)
      .reduce((sum, c) => sum + c.positions.byteLength + c.normals.byteLength, 0),
  );
  const max = budget.encoderBytes(staged.sources, "stl", () => editor() + staged.bytes);
  assert.equal(max, budget.limit - editor() - staged.bytes);
  const { corners } = exportAdmission(staged.sources, "high", max, "stl");
  assert.equal(corners / 3 + staged.removedTriangles, 1_200_048);
  const { report } = await encodeSTL(staged.sources, "high", max, 100);
  assert.deepEqual(report.dimensions, [100, 20, 20]);
  assert.equal(report.components, 3);
  assert.equal(report.boundaryEdges, 0);
  assert.deepEqual(report.blocking, []);
});

test("large High preparation honours fixed memory, source revisions, cancellation and project limits", async () => {
  const item = source(box(500_000, 0), box(500_001, 2));
  // This fits the new cap, but still needs the original chunk pass above one million.
  assert(high().encoderBytes([item], "stl", editor) > 0);
  const controller = new AbortController();
  const prepare = (layers, budget = high(), progress = () => {}) =>
    prepareLargeHighSTL(layers, budget, editor, controller.signal, progress);
  assert.equal(await prepare([source(item.chunks[0])]), undefined);
  await assert.rejects(prepare(Array(5).fill(item)), /Too many triangles/);
  const fixed = new ExportBudget("high", exportMemoryBudget(384));
  await assert.rejects(prepare([item], fixed), /Not enough memory/);
  await assert.rejects(
    prepareLargeHighSTL(
      [item],
      fixed,
      () => fixed.limit,
      controller.signal,
      () => {},
    ),
    /Not enough memory/,
  );
  assert.equal(fixed.limit, exportMemoryBudget(384));
  let current = true;
  item.current = () => current;
  await assert.rejects(
    prepare([item], high(), () => {
      current = false;
    }),
    /source changed/,
  );
  current = true;
  await assert.rejects(
    prepare([item], high(), () => controller.abort()),
    /cancelled/,
  );
});
