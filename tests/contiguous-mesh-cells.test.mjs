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
