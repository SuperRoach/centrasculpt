import assert from "node:assert/strict";
import test from "node:test";
import { Vector3 } from "three";
import { extractRegion } from "../work/test-build/mesh-extraction.mjs";
import { SparseSDFVolume } from "../work/test-build/sparse-sdf.mjs";

test("contiguous sparse cell reads preserve clipped halo geometry exactly", () => {
  const volume = new SparseSDFVolume(33, 0.016);
  volume.brush(new Vector3(-0.014, 0, 0.014), 0.006, "add", 1, undefined, 0.6, true);
  const bounds = { min: [0, 10, 24], max: [9, 22, 32] };
  const scratch = new Float32Array(21 ** 3);
  for (const indexed of [false, true]) {
    const expected = extractRegion(volume, bounds, scratch, indexed);
    assert(expected.positions.length > 0);
    assert.deepEqual(extractRegion(volume, bounds, scratch, indexed, undefined, true), expected);
  }
});

test("indexed edge slots preserve all sign patterns and exact-zero corners across Z planes", () => {
  const volume = new SparseSDFVolume(9, 1.6, undefined, {
    latticeMin: [-5, -7, -3],
    dimensions: [17, 17, 17],
  });
  // Disjoint 2×2×2 sample blocks run through all 256 patterns twice.
  // The upper half replaces exterior corners with exact and near zeros.
  const near = volume.step * Number.EPSILON;
  for (let block = 0; block < 512; block++) {
    const x = (block & 7) * 2,
      y = ((block >> 3) & 7) * 2,
      z = (block >> 6) * 2;
    for (let bit = 0; bit < 8; bit++) {
      const index = volume.index(x + (bit & 1), y + ((bit >> 1) & 1), z + (bit >> 2));
      const outside = block < 256 ? bit + 1 : [0, -0, near, -near][bit & 3];
      volume.writeVoxel(index, block & (1 << bit) ? -1 - bit : outside);
    }
  }
  const scratch = new Float32Array(21 ** 3);
  for (const bounds of [
    { min: [0, 0, 0], max: [16, 16, 16] },
    { min: [5, 3, 1], max: [16, 13, 14] },
  ]) {
    // Contiguous cell mode shares the halo but uses the general edge map.
    const expected = extractRegion(volume, bounds, scratch, true, undefined, true);
    assert(expected.indices.length > 0);
    assert.deepEqual(extractRegion(volume, bounds, scratch, true), expected);
  }
});
