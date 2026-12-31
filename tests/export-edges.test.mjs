import assert from "node:assert/strict";
import test from "node:test";
import { ExportEdges } from "../work/test-build/export-edges.mjs";

function checkEdges(triangles) {
  const edges = new ExportEdges(triangles);
  const reference = new Map();
  for (let face = 0; face < triangles.length; face += 3) {
    for (let k = 0; k < 3; k++) {
      const a = triangles[face + k],
        b = triangles[face + ((k + 1) % 3)];
      const key = `${Math.min(a, b)},${Math.max(a, b)}`;
      const entry = reference.get(key) ?? { a, b, corners: [] };
      assert.equal(edges.first(a, b), entry.corners[0] ?? -1);
      entry.corners.push(face + k);
      reference.set(key, entry);
      assert.equal(edges.add(face + k), entry.corners[0]);
    }
  }
  for (const { a, b, corners } of reference.values()) {
    const [first, second] = corners;
    assert.equal(edges.first(a, b), first);
    assert.equal(edges.first(b, a), first);
    assert.equal(
      edges.other[first],
      corners.length > 2 ? ExportEdges.nonManifold : (second ?? ExportEdges.boundary),
    );
    for (const i of corners.slice(1)) assert.equal(edges.other[i], ExportEdges.repeated);
  }
  return edges;
}

test("colliding edges wrap around the table and still resolve the reversed closing edge", () => {
  // The first five leading edges and the missing edge all hash to slot 31 of 32.
  const edges = checkEdges([0, 5, 1, 0, 46, 2, 0, 87, 3, 0, 92, 4, 0, 133, 6, 0, 7, 5]);
  assert.equal(edges.other[0], 17);
  assert.equal(edges.first(0, 174), -1);
});

test("dense indexed patches with identical low 22 bits keep distinct vertex IDs", () => {
  const triangles = [];
  for (const base of [0, 2 ** 22]) {
    for (let row = 0; row < 16; row++) {
      for (let col = 0; col < 16; col++) {
        const v = base + row * 17 + col;
        triangles.push(v, v + 1, v + 17, v + 17, v + 1, v + 18);
      }
    }
  }
  checkEdges(Uint32Array.from(triangles));
});

test("third and later faces mark the first edge non-manifold in either direction", () => {
  const edges = checkEdges([0, 1, 2, 1, 0, 3, 0, 1, 4, 1, 0, 5]);
  assert.equal(edges.other[0], ExportEdges.nonManifold);
});
