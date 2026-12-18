// Offline checks of the delivered files. No application mesh or welding helpers.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Vector3 } from "three";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { compareSections, sectionProbes } from "./fixtures/export-section-probes.mjs";
import { silhouetteMasks } from "./fixtures/export-silhouette.mjs";
import { sampledDistance } from "./fixtures/export-surface-probes.mjs";

async function inspect(path) {
  const bytes = await readFile(path);
  const mesh = new STLLoader().parse(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length),
  );
  const p = mesh.attributes.position.array,
    normals = mesh.attributes.normal.array;
  const count = p.length / 9;
  assert.equal(bytes.length, 84 + 50 * count);
  const points = new Map(),
    edges = new Map(),
    parent = Int32Array.from({ length: count }, (_, i) => i);
  const root = (x) => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const vertex = (i) => {
    const key = p[i] + "," + p[i + 1] + "," + p[i + 2];
    if (!points.has(key)) points.set(key, points.size);
    return points.get(key);
  };
  const a = new Vector3(),
    b = new Vector3(),
    c = new Vector3(),
    cross = new Vector3(),
    normal = new Vector3();
  let area = 0,
    volume = 0,
    slivers = 0,
    minAltitude = Infinity,
    maxAspect = 0;
  for (let i = 0; i < p.length; i += 9) {
    const ids = [vertex(i), vertex(i + 3), vertex(i + 6)];
    for (let k = 0; k < 3; k++) {
      const x = ids[k],
        y = ids[(k + 1) % 3],
        key = Math.min(x, y) + "," + Math.max(x, y);
      if (!edges.has(key)) edges.set(key, [x, y, i / 9]);
      else {
        const prior = edges.get(key);
        assert(prior && prior[0] === y && prior[1] === x, "Edge pairing or winding");
        parent[root(prior[2])] = root(i / 9);
        edges.set(key, null);
      }
    }
    a.fromArray(p, i);
    b.fromArray(p, i + 3);
    c.fromArray(p, i + 6);
    const longest = Math.max(a.distanceTo(b), b.distanceTo(c), a.distanceTo(c));
    cross.crossVectors(b.sub(a), c.sub(a));
    const twice = cross.length(),
      altitude = twice / longest;
    assert(altitude > 0 && Number.isFinite(twice));
    assert(cross.dot(normal.fromArray(normals, i)) / twice > 0.999999, "Incorrect facet normal");
    area += twice / 2;
    volume += a.dot(cross) / 6;
    minAltitude = Math.min(minAltitude, altitude);
    maxAspect = Math.max(maxAspect, longest / altitude);
    if (longest / altitude > 1000) slivers++;
  }
  assert.equal(edges.size, 1.5 * count);
  assert(parent.every((_, i) => root(i) === root(0)) && volume > 0);
  mesh.computeBoundingBox();
  const bounds = [...mesh.boundingBox.min, ...mesh.boundingBox.max];
  const stats = {
    triangles: count,
    vertices: points.size,
    euler: points.size - count / 2,
    bounds,
    area,
    volume,
    slivers,
    minAltitude,
    maxAspect,
  };
  mesh.dispose();
  return { p, stats };
}
// Dot-product barycentric denominators can lose precision on needle
// triangles even when testing a file against itself. Use oriented edge
// half-spaces then the plane or the three clamped segment distances.
const edge = new Vector3(),
  rel = new Vector3(),
  cross = new Vector3(),
  normal = new Vector3();
function distance(face, p) {
  face.getNormal(normal);
  let inside = true,
    best = Infinity;
  for (const [a, b] of [
    [face.a, face.b],
    [face.b, face.c],
    [face.c, face.a],
  ]) {
    edge.subVectors(b, a);
    rel.subVectors(p, a);
    if (cross.crossVectors(edge, rel).dot(normal) < 0) inside = false;
    const t = Math.max(0, Math.min(1, rel.dot(edge) / edge.lengthSq()));
    best = Math.min(best, rel.addScaledVector(edge, -t).length());
  }
  return inside ? Math.abs(rel.subVectors(p, face.a).dot(normal)) : best;
}
const [before, after] = process.argv.slice(2);
const a = await inspect(before),
  b = await inspect(after);
const extent = Math.max(...a.stats.bounds.map(Math.abs)) * 2.01;
const cuts = compareSections(sectionProbes(a.p, extent), sectionProbes(b.p, extent));
const forward = sampledDistance(a.p, b.p, distance),
  reverse = sampledDistance(b.p, a.p, distance);
const masks = silhouetteMasks(a.p, extent);
const pixels = silhouetteMasks(b.p, extent).reduce(
  (n, m, i) => n + m.reduce((n, v, j) => n + Number(v !== masks[i][j]), 0),
  0,
);
console.log(JSON.stringify({ before: a.stats, after: b.stats, cuts, forward, reverse, pixels }));
assert.deepEqual(a.stats.bounds, b.stats.bounds);
assert.equal(a.stats.euler, b.stats.euler);
for (const key of ["area", "volume"])
  assert(Math.abs(a.stats[key] - b.stats[key]) <= 1e-9 * a.stats[key], key);
assert(b.stats.slivers <= a.stats.slivers);
assert.equal(pixels + cuts.changedCounts, 0);
assert(Math.max(cuts.maxDepthMM, cuts.maxIntervalMM, forward.maxMM, reverse.maxMM) < 1e-6);
