import type { ExportWork } from "./export-mesh";

// Each vertex is represented by its first corner in the physical Float32 STL.
// A bit is set only for *exactly* equal coordinates.
function shared(p: Float32Array, a: number, b: number) {
  return (
    Number(p[a] === p[b]) |
    (Number(p[a + 1] === p[b + 1]) << 1) |
    (Number(p[a + 2] === p[b + 2]) << 2)
  );
}
function lineAxis(mask: number) {
  return mask === 3 || mask === 5 || mask === 6 ? 7 ^ mask : 0;
}
function lengthSquared(x: number, y: number, z: number) {
  return x * x + y * y + z * z;
}
const next = (i: number) => (i % 3 === 2 ? i - 2 : i + 1);

// Restoring collinear perimeter samples can create long fans. Exchange only
// the diagonal inside a strictly convex, exactly axis-planar quadrilateral.
async function improveDiagonals(
  p: Float32Array,
  tri: Uint32Array,
  offset: Int32Array,
  twin: Uint32Array,
  work: ExportWork,
) {
  function aspect(a: number, b: number, c: number, u: number, v: number) {
    const x = p[b + u] - p[a + u],
      y = p[b + v] - p[a + v],
      s = p[c + u] - p[a + u],
      t = p[c + v] - p[a + v];
    const longest = Math.max(x * x + y * y, s * s + t * t, (x - s) ** 2 + (y - t) ** 2);
    return longest / (x * t - y * s);
  }
  function pair(i: number, j: number) {
    twin[i] = j;
    twin[j] = i;
  }
  // Reconsider only the four perimeter edges after a change. Bound both
  // queue space and the total number of attempts on adversarial fans.
  const queue = new Uint32Array(tri.length),
    queued = new Uint8Array(tri.length);
  let size = 0,
    flips = 0;
  function enqueue(i: number) {
    if (queued[i]) return;
    queued[i] = 1;
    queue[size++] = i;
  }
  for (let i = tri.length - 1; i >= 0; i--) {
    if (i % 8192 === 0) await work.pause("Locating planar diagonals", tri.length - i, tri.length);
    if (i < twin[i]) enqueue(i);
  }
  const budget = tri.length * 12;
  for (let visits = 0; size && visits < budget; visits++) {
    if (visits % 1024 === 0) await work.pause("Balancing planar triangles", visits, budget);
    const i = queue[--size];
    queued[i] = 0;
    const j = twin[i];
    const ib = next(i),
      ic = next(ib),
      ja = next(j),
      jd = next(ja);
    const a = offset[tri[i]],
      b = offset[tri[j]],
      c = offset[tri[ic]],
      d = offset[tri[jd]];
    const plane = shared(p, a, b) & shared(p, a, c) & shared(p, a, d);
    if (!plane || c === d) continue;
    const u = plane === 1 ? 1 : plane === 2 ? 2 : 0,
      v = (u + 1) % 3;
    const first = aspect(a, b, c, u, v),
      second = aspect(b, a, d, u, v),
      worst = Math.max(Math.abs(first), Math.abs(second));
    if (worst < 8 || !(first * second > 0)) continue;
    const left = aspect(c, d, b, u, v),
      right = aspect(d, c, a, u, v);
    if (
      !(
        first * left > 0 &&
        first * right > 0 &&
        Math.max(Math.abs(left), Math.abs(right)) < worst * 0.9999
      )
    )
      continue;
    // Walk the oriented link of C. Reject an existing C-D edge or an
    // ambiguous/high-valence link. Final whole-file checks are independent.
    let at = ic,
      steps = 0;
    do {
      if (tri[next(at)] === tri[jd] || ++steps > 256) break;
      at = next(twin[at]);
    } while (at !== ic);
    if (at !== ic || steps === 0) continue;
    const bc = twin[ib],
      ca = twin[ic],
      ad = twin[ja],
      db = twin[jd];
    if (bc === jd || ca === ja) continue;
    tri[i] = tri[ic];
    tri[j] = tri[jd];
    tri[ic] = tri[ib];
    tri[jd] = tri[ja];
    tri[ib] = tri[j];
    tri[ja] = tri[i];
    pair(ib, db);
    pair(ic, bc);
    pair(ja, ca);
    pair(jd, ad);
    enqueue(ib);
    enqueue(ic);
    enqueue(ja);
    enqueue(jd);
    flips++;
  }
  return flips;
}

/** Simplify only single, closed, consistently directed fans. A flat fan can
 * contract along any spoke in its plane. A folded one must contract along a
 * straight axis shared by ALL incident planes, including both sides of the
 * fold. No plane fitting or normal tolerances. Caller validates both meshes. */
export async function reducePrintPlanes(
  p: Float32Array,
  ids: Uint32Array,
  vertices: number,
  twin: Uint32Array,
  work: ExportWork,
) {
  const offset = new Int32Array(vertices),
    head = new Int32Array(vertices),
    link = new Int32Array(ids.length),
    degree = new Uint32Array(vertices),
    locked = new Uint8Array(vertices),
    successor = new Int32Array(vertices),
    owner = new Int32Array(vertices),
    ring = new Int32Array(32),
    tri = ids.slice();
  let count = tri.length;
  for (let i = count - 1; i >= 0; i--) {
    if (i % 8192 === 0) await work.pause("Locating exact print vertices", count - i, count);
    offset[tri[i]] = i * 3;
  }

  const flips = await improveDiagonals(p, tri, offset, twin, work);
  // Score surviving triangles by their worst length / altitude. Require
  // matching facing, including on both sides of the straight crease.
  function score(v: number, t: number, n: number, limit: number) {
    const from = offset[v],
      to = offset[t];
    let worst = 0,
      oldArea = 0,
      newArea = 0;
    for (let j = 0; j < n; j++) {
      const a = offset[ring[j]],
        b = offset[ring[(j + 1) % n]];
      const x = p[b] - p[a],
        y = p[b + 1] - p[a + 1],
        z = p[b + 2] - p[a + 2],
        u = p[to] - p[a],
        w = p[to + 1] - p[a + 1],
        h = p[to + 2] - p[a + 2],
        i = p[from] - p[a],
        k = p[from + 1] - p[a + 1],
        l = p[from + 2] - p[a + 2],
        nx = y * h - z * w,
        ny = z * u - x * h,
        nz = x * w - y * u;
      const ox = y * l - z * k,
        oy = z * i - x * l,
        oz = x * k - y * i;
      oldArea += Math.sqrt(lengthSquared(ox, oy, oz));
      if (a === to || b === to) continue;
      newArea += Math.sqrt(lengthSquared(nx, ny, nz));
      const dot = nx * ox + ny * oy + nz * oz;
      if (!(dot > 0)) return Infinity;
      const longest = Math.max(
        lengthSquared(x, y, z),
        lengthSquared(u, w, h),
        lengthSquared(x - u, y - w, z - h),
      );
      worst = Math.max(worst, (longest * longest) / lengthSquared(nx, ny, nz));
      if (!(worst < limit)) return Infinity;
    }
    return Math.abs(newArea - oldArea) <= oldArea * 1e-12 ? worst : Infinity;
  }

  for (let pass = 0; pass < 12; pass++) {
    degree.fill(0);
    head.fill(-1);
    owner.fill(-1);
    locked.fill(0);
    for (let i = 0; i < count; i++) {
      if (i % 8192 === 0) await work.pause("Indexing print fans", i, count);
      const v = tri[i];
      link[i] = head[v];
      head[v] = i;
      degree[v]++;
    }
    let removed = 0;
    fans: for (let v = 0; v < vertices; v++) {
      if (v % 256 === 0) await work.pause("Reducing exact print planes", v, vertices);
      const n = degree[v];
      if (locked[v] || n < 4 || n > ring.length) continue;
      let flat = 7,
        axes = 7;
      for (let i = head[v]; i >= 0; i = link[i]) {
        const a = tri[next(i)],
          b = tri[next(next(i))];
        if (owner[a] === v) continue fans;
        owner[a] = v;
        successor[a] = b;
        const va = shared(p, offset[v], offset[a]),
          vb = shared(p, offset[v], offset[b]);
        flat &= va;
        // An axis lies in the face plane when the face is constant in
        // another coordinate or one of its three edges follows that axis.
        const plane = va & vb;
        axes &= plane
          ? 7 ^ plane
          : lineAxis(va) | lineAxis(vb) | lineAxis(shared(p, offset[a], offset[b]));
        if (!flat && !axes) continue fans;
      }
      const first = tri[next(head[v])];
      let id = first;
      for (let j = 0; j < n; j++) {
        if (owner[id] !== v || (j && id === first)) continue fans;
        ring[j] = id;
        id = successor[id];
      }
      if (id !== first) continue;
      let best = 64 * 64,
        target = -1;
      candidates: for (let j = 0; j < n; j++) {
        const t = ring[j];
        if (locked[t] || degree[t] > 128) continue;
        if (!flat) {
          const axis = lineAxis(shared(p, offset[v], offset[t])) & axes;
          if (!axis) continue;
          const k = axis === 1 ? 0 : axis === 2 ? 1 : 2;
          let opposite = false;
          for (let h = 0; h < n; h++) {
            const o = offset[ring[h]];
            if (
              lineAxis(shared(p, offset[v], o)) === axis &&
              (p[o + k] - p[offset[v] + k]) * (p[offset[t] + k] - p[offset[v] + k]) < 0
            )
              opposite = true;
          }
          if (!opposite) continue;
        }
        // Link condition. Only the two opposite corners of the incident
        // triangles may already be connected to the contraction target.
        const left = ring[(j + n - 1) % n],
          right = ring[(j + 1) % n];
        for (let i = head[t]; i >= 0; i = link[i]) {
          const other = tri[next(i)];
          if (owner[other] === v && other !== left && other !== right) continue candidates;
        }
        const quality = score(v, t, n, best);
        if (quality < best) {
          best = quality;
          target = t;
        }
      }
      if (target < 0) continue;
      for (let i = head[v]; i >= 0; i = link[i]) tri[i] = target;
      // Neither endpoint of another contraction may touch an edited face.
      locked[v] = 1;
      for (let j = 0; j < n; j++) locked[ring[j]] = 1;
      removed++;
    }
    if (!removed) break;
    let at = 0;
    for (let i = 0; i < count; i += 3) {
      if (i % 6144 === 0) await work.pause("Compacting print fans", i, count);
      const a = tri[i],
        b = tri[i + 1],
        c = tri[i + 2];
      if (a === b || b === c || a === c) continue;
      tri[at++] = a;
      tri[at++] = b;
      tri[at++] = c;
    }
    if (count - at !== removed * 6) return p;
    count = at;
  }
  if (count === ids.length && !flips) return p;
  const out = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    if (i % 8192 === 0) await work.pause("Publishing exact print planes", i, count);
    const j = offset[tri[i]];
    out[i * 3] = p[j];
    out[i * 3 + 1] = p[j + 1];
    out[i * 3 + 2] = p[j + 2];
  }
  return out;
}
