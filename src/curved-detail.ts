import { Euler, Matrix4 } from "three";
import type { ExportWork } from "./export-mesh";

const limit = 16;
const minNormalDot = Math.cos(Math.PI / 30);
// A second frame protects grazing faces that look smooth on all three
// model axes. It is the rotation from the relief regression.
const view = new Matrix4().makeRotationFromEuler(new Euler(0.37, -0.62, 0.21)).elements;
const next = (i: number) => (i % 3 === 2 ? i - 2 : i + 1);
const cross = (a: Float64Array, b: Float64Array, i: number, j: number) => a[i] * b[j] - b[i] * a[j];

/**
 * Two triangulations of one projected polygon. Old spokes start at the
 * origin, new ones at ring[t]. The difference between their heights is
 * affine on every overlap. Check the old centre and every intersection of
 * an old spoke and a new diagonal. The perimeter vertices have zero error.
 */
function depthChange(
  x: Float64Array,
  y: Float64Array,
  z: Float64Array,
  n: number,
  t: number,
  cap: number,
) {
  const sign = Math.sign(cross(x, y, 0, 1));
  let max = 0,
    covered = false;
  for (let j = 1; j < n - 1; j++) {
    const a = (t + j) % n,
      b = (a + 1) % n;
    const ta = cross(x, y, t, a),
      bt = cross(x, y, b, t),
      ab = cross(x, y, a, b);
    const det = ta + ab + bt;
    if (!(det * sign > 0)) return Infinity;
    if (ta * sign >= 0 && bt * sign >= 0) {
      covered = true;
      max = Math.max(max, Math.abs((ta * z[b] + bt * z[a] + ab * z[t]) / det));
      if (!(max < cap)) return Infinity;
    }
    if (j === 1) continue;
    // Diagonal T--A against each spoke O--K. Parallel segments
    // can attain their largest difference only at an endpoint.
    for (let k = 0; k < n; k++) {
      if (k === a || k === t) continue;
      const kt = cross(x, y, k, t),
        den = cross(x, y, k, a) - kt;
      if (den === 0) continue;
      const u = ta / den,
        v = -kt / den;
      if (u < 0 || u > 1 || v < 0 || v > 1) continue;
      max = Math.max(max, Math.abs(u * z[k] - z[t] - v * (z[a] - z[t])));
      if (!(max < cap)) return Infinity;
    }
  }
  return covered ? max : Infinity;
}

export type DetailIndex = { ids: Uint32Array; vertices: number; slivers: number };

/** Only remove vertices. Keep existing coordinates, fixed boundary and
 * orientation in six projections. Every pass uses disjoint faces. */
export async function detailCandidate(
  p: Float32Array,
  index: DetailIndex,
  tolerance: number,
  work: ExportWork,
) {
  const { vertices } = index,
    tri = index.ids.slice();
  const offset = new Int32Array(vertices),
    head = new Int32Array(vertices),
    link = new Int32Array(tri.length),
    degree = new Uint32Array(vertices),
    locked = new Uint8Array(vertices),
    owner = new Int32Array(vertices),
    successor = new Int32Array(vertices),
    error = new Float64Array(tri.length / 3),
    ring = new Int32Array(limit),
    x = new Float64Array(limit),
    y = new Float64Array(limit),
    z = new Float64Array(limit),
    rx = new Float64Array(limit),
    ry = new Float64Array(limit),
    rz = new Float64Array(limit);
  for (let i = 0; i < tri.length; i++) {
    if (i % 8192 === 0) await work.pause("Indexing curved detail", i, tri.length);
    offset[tri[i]] = 3 * i;
  }
  const frames = [x, y, z, x, y, rx, ry, rz, rx, ry];
  let count = tri.length,
    peak = 0;
  // A near-tangent, a fold or a sharp change in normal pins the fan.
  // Strict component signs and one winding around the centre make it
  // a single-valued height patch in each coordinate projection.
  let nx = 0,
    ny = 0,
    nz = 0,
    qx = 0,
    qy = 0,
    qz = 0;
  function safeFace(a: number, b: number, t: number) {
    const u = x[a] - (t < 0 ? 0 : x[t]),
      v = y[a] - (t < 0 ? 0 : y[t]),
      w = z[a] - (t < 0 ? 0 : z[t]),
      r = x[b] - (t < 0 ? 0 : x[t]),
      s = y[b] - (t < 0 ? 0 : y[t]),
      h = z[b] - (t < 0 ? 0 : z[t]);
    const i = v * h - w * s,
      j = w * r - u * h,
      k = u * s - v * r;
    const area = Math.sqrt(i * i + j * j + k * k);
    if (!(Math.min(Math.abs(i), Math.abs(j), Math.abs(k)) > area * 0.005)) return false;
    const l = view[0] * i + view[4] * j + view[8] * k,
      m = view[1] * i + view[5] * j + view[9] * k,
      d = view[2] * i + view[6] * j + view[10] * k;
    if (!(Math.min(Math.abs(l), Math.abs(m), Math.abs(d)) > area * 0.005)) return false;
    if (t < 0 && a === 0) {
      nx = i / area;
      ny = j / area;
      nz = k / area;
      qx = l;
      qy = m;
      qz = d;
    }
    if (l * qx <= 0 || m * qy <= 0 || d * qz <= 0) return false;
    if (i * nx <= 0 || j * ny <= 0 || k * nz <= 0 || i * nx + j * ny + k * nz < area * minNormalDot)
      return false;
    if (t < 0) return true;
    const longest = Math.max(
      u * u + v * v + w * w,
      r * r + s * s + h * h,
      (u - r) ** 2 + (v - s) ** 2 + (w - h) ** 2,
    );
    return longest < 12 * area;
  }

  // Reserve slightly more than half the selected tolerance for a second
  // wall. Charge each new triangle the worst previous change in that fan
  // plus the new change. Later passes cannot reuse a spent allowance.
  const allowance = tolerance * 0.47;
  function windsOnce(a: Float64Array, n: number) {
    let crossings = 0;
    for (let j = 0; j < n; j++) if (a[j] < 0 && a[(j + 1) % n] >= 0) crossings++;
    return crossings === 1;
  }
  for (const scale of [0.08, 0.22, 0.5, 1, 1, 1, 1, 1]) {
    head.fill(-1);
    degree.fill(0);
    locked.fill(0);
    owner.fill(-1);
    for (let i = 0; i < count; i++) {
      if (i % 8192 === 0) await work.pause("Indexing curved detail", i, count);
      const v = tri[i];
      link[i] = head[v];
      head[v] = i;
      degree[v]++;
    }
    let removed = 0;
    fans: for (let v = 0; v < vertices; v++) {
      if (v % 128 === 0) await work.pause("Reducing curved detail", v, vertices);
      const n = degree[v];
      if (locked[v] || n < 4 || n > limit) continue;
      let prior = 0;
      for (let i = head[v]; i >= 0; i = link[i]) {
        const a = tri[next(i)],
          b = tri[next(next(i))];
        if (owner[a] === v) continue fans;
        owner[a] = v;
        successor[a] = b;
        prior = Math.max(prior, error[Math.floor(i / 3)]);
      }
      let best = scale * allowance - prior;
      if (best <= 0) continue;
      const first = tri[next(head[v])],
        from = offset[v];
      let id = first;
      for (let j = 0; j < n; j++) {
        if (owner[id] !== v || (j && id === first)) continue fans;
        ring[j] = id;
        const o = offset[id];
        x[j] = p[o] - p[from];
        y[j] = p[o + 1] - p[from + 1];
        z[j] = p[o + 2] - p[from + 2];
        id = successor[id];
      }
      if (id !== first) continue;
      for (let j = 0; j < n; j++) if (!safeFace(j, (j + 1) % n, -1)) continue fans;
      if (!windsOnce(x, n) || !windsOnce(y, n) || !windsOnce(z, n)) continue;
      for (let j = 0; j < n; j++) {
        rx[j] = view[0] * x[j] + view[4] * y[j] + view[8] * z[j];
        ry[j] = view[1] * x[j] + view[5] * y[j] + view[9] * z[j];
        rz[j] = view[2] * x[j] + view[6] * y[j] + view[10] * z[j];
      }
      if (!windsOnce(rx, n) || !windsOnce(ry, n) || !windsOnce(rz, n)) continue;
      let target = -1;
      candidates: for (let t = 0; t < n; t++) {
        const to = ring[t];
        if (locked[to] || degree[to] > 64) continue;
        // The two shared faces must be the entire edge link.
        const left = ring[(t + n - 1) % n],
          right = ring[(t + 1) % n];
        for (let i = head[to]; i >= 0; i = link[i]) {
          const a = tri[next(i)];
          if (owner[a] === v && a !== left && a !== right) continue candidates;
        }
        for (let j = 1; j < n - 1; j++) {
          const a = (t + j) % n;
          if (!safeFace(a, (a + 1) % n, t)) continue candidates;
        }
        let delta = 0;
        for (let axis = 0; axis < 6; axis++) {
          const a = axis < 3 ? axis : axis + 2;
          delta = Math.max(delta, depthChange(frames[a], frames[a + 1], frames[a + 2], n, t, best));
          if (!(delta < best)) continue candidates;
        }
        best = delta;
        target = to;
      }
      if (target < 0) continue;
      peak = Math.max(peak, prior + best);
      for (let i = head[v]; i >= 0; i = link[i]) {
        tri[i] = target;
        error[Math.floor(i / 3)] = prior + best;
      }
      locked[v] = 1;
      for (let j = 0; j < n; j++) locked[ring[j]] = 1;
      removed++;
    }
    if (!removed) {
      if (scale === 1) break;
      continue;
    }
    let at = 0;
    for (let i = 0; i < count; i += 3) {
      if (i % 6144 === 0) await work.pause("Compacting curved detail", i, count);
      const a = tri[i],
        b = tri[i + 1],
        c = tri[i + 2];
      if (a === b || b === c || a === c) continue;
      error[at / 3] = error[i / 3];
      tri[at++] = a;
      tri[at++] = b;
      tri[at++] = c;
    }
    if (count - at !== removed * 6) return;
    count = at;
  }
  if (count === tri.length) return;
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    if (i % 8192 === 0) await work.pause("Preparing curved candidate", i, count);
    const o = offset[tri[i]];
    positions[3 * i] = p[o];
    positions[3 * i + 1] = p[o + 1];
    positions[3 * i + 2] = p[o + 2];
  }
  return { positions, peak };
}
