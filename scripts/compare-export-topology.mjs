// Offline checks of the delivered files. No application mesh or welding helpers.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Euler, Vector3 } from "three";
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
    slender = 0,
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
    if (longest / altitude > 10) slender++;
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
    slender,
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
// A separate, unaligned view is a diagnostic for grazing rays. Its
// depths are sensitive to tiny shifts near a silhouette.
function oblique(p, angles) {
  const point = new Vector3(),
    out = new Float64Array(p.length);
  for (let i = 0; i < p.length; i += 3) point.fromArray(p, i).applyEuler(angles).toArray(out, i);
  return out;
}

// Front surface of the synthetic relief in mm. Sample both dabs and
// the ridge train independently of the standard 96 x 96 grids.
function profile(p, y) {
  const z = new Float64Array(801).fill(-Infinity);
  for (let i = 0; i < p.length; i += 9) {
    if (y < Math.min(p[i + 1], p[i + 4], p[i + 7]) || y > Math.max(p[i + 1], p[i + 4], p[i + 7]))
      continue;
    const ux = p[i + 3] - p[i],
      uy = p[i + 4] - p[i + 1],
      vx = p[i + 6] - p[i],
      vy = p[i + 7] - p[i + 1],
      det = ux * vy - uy * vx;
    if (!det) continue;
    for (let j = 0; j < z.length; j++) {
      const x = (j - 400) * 0.1 + 0.001,
        dx = x - p[i],
        dy = y - p[i + 1],
        u = (dx * vy - dy * vx) / det,
        v = (ux * dy - uy * dx) / det;
      if (u >= 0 && v >= 0 && u + v <= 1)
        z[j] = Math.max(z[j], p[i + 2] + u * (p[i + 5] - p[i + 2]) + v * (p[i + 8] - p[i + 2]));
    }
  }
  assert(z.every(Number.isFinite));
  return z;
}

function reliefProfile(a, b, y) {
  const left = profile(a, y),
    right = profile(b, y);
  const peaks = (z) => {
    const extrema = [];
    for (let j = 1; j < z.length - 1; j++)
      if ((z[j] - z[j - 1]) * (z[j] - z[j + 1]) > 0) extrema.push(j);
    return extrema;
  };
  return {
    y,
    samples: left.length,
    maxMM: Math.max(...left.map((v, i) => Math.abs(v - right[i]))),
    before: peaks(left),
    after: peaks(right),
    atDabs: [160, 640].map((j) => [left[j], right[j]]),
  };
}

const [before, after, mode, mm, fixture, coverage] = process.argv.slice(2);
const curved = mode === "--curved-mm",
  tolerance = Number(mm);
if (mode) assert(curved && tolerance >= 0.01 && tolerance <= 0.1);
const a = await inspect(before),
  b = await inspect(after);
const extent = Math.max(...a.stats.bounds.map(Math.abs)) * 2.01;
const cuts = compareSections(sectionProbes(a.p, extent), sectionProbes(b.p, extent));
if (coverage) assert.equal(coverage, "--all-corners");
const forward = sampledDistance(a.p, b.p, distance, Boolean(coverage)),
  reverse = sampledDistance(b.p, a.p, distance, Boolean(coverage));
const masks = silhouetteMasks(a.p, extent);
const pixels = silhouetteMasks(b.p, extent).reduce(
  (n, m, i) => n + m.reduce((n, v, j) => n + Number(v !== masks[i][j]), 0),
  0,
);
function viewChange(angles) {
  const pa = oblique(a.p, angles),
    pb = oblique(b.p, angles),
    width = extent * Math.sqrt(3);
  const other = silhouetteMasks(pa, width);
  return {
    ...compareSections(sectionProbes(pa, width), sectionProbes(pb, width)),
    pixels: silhouetteMasks(pb, width).reduce(
      (n, m, i) => n + m.reduce((n, v, j) => n + Number(v !== other[i][j]), 0),
      0,
    ),
  };
}
let angled, holdout, relief;
if (curved) {
  angled = viewChange(new Euler(0.37, -0.62, 0.21));
  holdout = viewChange(new Euler(-0.92, 0.19, 1.68));
  if (fixture === "relief-144") relief = [0.013, 29.013].map((y) => reliefProfile(a.p, b.p, y));
}
console.log(
  JSON.stringify({
    before: a.stats,
    after: b.stats,
    cuts,
    forward,
    reverse,
    pixels,
    angled,
    holdout,
    relief,
  }),
);
if (angled) {
  assert.equal(angled.pixels + angled.changedCounts, 0);
  assert(Math.max(angled.maxDepthMM, angled.maxIntervalMM) < tolerance);
}
assert.deepEqual(a.stats.bounds, b.stats.bounds);
assert.equal(a.stats.euler, b.stats.euler);
for (const key of ["area", "volume"])
  assert(Math.abs(a.stats[key] - b.stats[key]) <= (curved ? 0.001 : 1e-9) * a.stats[key], key);
assert(b.stats.slivers <= a.stats.slivers);
assert.equal(pixels + cuts.changedCounts, 0);
assert(
  Math.max(cuts.maxDepthMM, cuts.maxIntervalMM, forward.maxMM, reverse.maxMM) <
    (curved ? tolerance : 1e-6),
);
for (const row of relief ?? []) {
  assert(row.maxMM < tolerance / 2);
  assert.deepEqual(row.before, row.after);
}
