import type { Bounds } from "./sdf";
import type { SparseSDFVolume } from "./sparse-sdf";
import type { Vec3 } from "./transform";

export function scaled(box: Bounds, factor: number): Bounds {
  return {
    min: box.min.map((x) => x * factor) as Vec3,
    max: box.max.map((x) => x * factor) as Vec3,
  };
}
export function padded(box: Bounds, cells: number): Bounds {
  return { min: box.min.map((x) => x - cells) as Vec3, max: box.max.map((x) => x + cells) as Vec3 };
}

/** Partition half-open cell ranges. No cell is extracted twice. */
export function outside(bounds: Bounds, hole: Bounds): Bounds[] {
  if (bounds.min.some((n, a) => n >= hole.max[a] || bounds.max[a] <= hole.min[a])) return [bounds];
  const min: Vec3 = [...bounds.min],
    max: Vec3 = [...bounds.max],
    parts: Bounds[] = [];
  for (let a = 0; a < 3; a++) {
    if (min[a] < hole.min[a]) {
      const end: Vec3 = [...max];
      end[a] = hole.min[a];
      parts.push({ min: [...min], max: end });
      min[a] = end[a];
    }
    if (max[a] > hole.max[a]) {
      const start: Vec3 = [...min];
      start[a] = hole.max[a];
      parts.push({ min: start, max: [...max] });
      max[a] = start[a];
    }
  }
  return parts;
}

type Node = { id: number; grid: Vec3; position: Vec3; value: number };
/** Each transition cell is a star of tetrahedra around its centre.
 * Both owners compute a face solely from the same four lattice corners.
 * Full faces retain extractRegion's low-low to high-high diagonal. A side
 * face with a split edge fans its perimeter to a shared face centre. */
export function extractTransition(
  coarse: SparseSDFVolume,
  fine: SparseSDFVolume,
  inner: Bounds,
  factor: number,
  cells: Bounds,
  fineNormal: (point: readonly number[]) => Vec3,
  countOnly?: (grid: Vec3) => number,
) {
  const positions: number[] = [],
    normals: number[] = [],
    indices: number[] = [];
  const nodes = new Map<number, Node>(),
    crossings = new Map<string, number>();
  const within = (p: Vec3) => p.every((v, a) => v >= inner.min[a] && v <= inner.max[a]);
  function node(grid: Vec3): Node {
    const id = countOnly ? grid[0] + 2048 * (grid[1] + 2048 * grid[2]) : fine.index(...grid),
      existing = nodes.get(id);
    if (existing) return existing;
    const detail = within(grid);
    const position = countOnly ? grid : (grid.map((n, a) => fine.coordinate(n, a)) as Vec3);
    // Corner values at both interfaces come directly from their owners.
    // The other points lie at the exact midpoint of a coarse face or cell.
    let value = 0;
    if (detail) value = countOnly ? countOnly(grid) : fine.readVoxel(id);
    else {
      const [x, y, z] = grid.map((n) => n / factor);
      let count = 0;
      for (let k = Math.floor(z); k <= Math.ceil(z); k++)
        for (let j = Math.floor(y); j <= Math.ceil(y); j++)
          for (let i = Math.floor(x); i <= Math.ceil(x); i++) {
            value += coarse.readSample(i, j, k);
            count++;
          }
      value /= count;
    }
    if (Math.abs(value) <= coarse.step * Number.EPSILON * 32) value = 0;
    const result = { grid, position, id, value };
    nodes.set(id, result);
    return result;
  }
  function edge(a: Node, b: Node): number {
    // Match the uniform mesher's evaluation order, including exact zeros.
    if (a.id > b.id) [a, b] = [b, a];
    const t = a.value / (a.value - b.value),
      end = t === 0 ? a : t === 1 ? b : undefined;
    const key = end ? String(end.id) : `${a.id}/${b.id}`;
    const old = crossings.get(key);
    if (old !== undefined) return old;
    const point = end
      ? end.position
      : (a.position.map((x, k) => x + t * (b.position[k] - x)) as Vec3);
    const grid = end ? end.grid : (a.grid.map((x, k) => x + t * (b.grid[k] - x)) as Vec3);
    const distance = Math.max(
      0,
      ...grid.map((n, k) => Math.max(inner.min[k] - n, n - inner.max[k])),
    );
    const n = distance >= 1 ? coarse.normalAt(point) : fineNormal(point);
    if (distance > 0 && distance < 1) {
      const parent = coarse.normalAt(point);
      for (let k = 0; k < 3; k++) n[k] += distance * (parent[k] - n[k]);
      const length = Math.hypot(...n);
      if (length > 1e-12) for (let k = 0; k < 3; k++) n[k] /= length;
      else n.splice(0, 3, ...parent);
    }
    const index = positions.length / 3;
    positions.push(...point);
    normals.push(...n);
    crossings.set(key, index);
    return index;
  }
  function triangle(a: number, b: number, c: number, i: Node, o: Node) {
    const p = a * 3,
      q = b * 3,
      r = c * 3;
    const x = positions[q] - positions[p],
      y = positions[q + 1] - positions[p + 1],
      z = positions[q + 2] - positions[p + 2];
    const u = positions[r] - positions[p],
      v = positions[r + 1] - positions[p + 1],
      w = positions[r + 2] - positions[p + 2];
    const nx = y * w - z * v,
      ny = z * u - x * w,
      nz = x * v - y * u;
    if (Math.hypot(nx, ny, nz) <= fine.step * fine.step * 1e-12) return;
    const reverse =
      nx * (o.position[0] - i.position[0]) +
        ny * (o.position[1] - i.position[1]) +
        nz * (o.position[2] - i.position[2]) <
      0;
    indices.push(a, reverse ? c : b, reverse ? b : c);
  }
  let count = 0;
  function tet(m: Node, a: Node, b: Node, c: Node) {
    const sign = m.value < 0;
    if (a.value < 0 === sign && b.value < 0 === sign && c.value < 0 === sign) return;
    if (countOnly) {
      const n = +sign + +(a.value < 0) + +(b.value < 0) + +(c.value < 0);
      count += n === 2 ? 2 : 1;
      return;
    }
    const inside: Node[] = [],
      outside: Node[] = [];
    for (const p of [m, a, b, c]) (p.value < 0 ? inside : outside).push(p);
    const i = inside[0],
      o = outside[0];
    if (inside.length === 1) triangle(edge(i, o), edge(i, outside[1]), edge(i, outside[2]), i, o);
    else if (outside.length === 1)
      triangle(edge(o, i), edge(o, inside[1]), edge(o, inside[2]), i, o);
    else {
      const l = edge(i, outside[1]),
        r = edge(inside[1], o);
      triangle(edge(i, o), l, r, i, o);
      triangle(l, edge(inside[1], outside[1]), r, i, o);
    }
  }
  function face(centre: Node, origin: Vec3, axis: number) {
    const u = (axis + 1) % 3,
      v = (axis + 2) % 3;
    const at = (i: number, j: number) => {
      const grid: Vec3 = [...origin];
      grid[u] += i;
      grid[v] += j;
      return node(grid);
    };
    const corners = [at(0, 0), at(factor, 0), at(factor, factor), at(0, factor)];
    const refined = corners.map((n) => within(n.grid));
    if (refined.every(Boolean)) {
      for (let y = 0; y < factor; y++)
        for (let x = 0; x < factor; x++) {
          const lo = at(x, y),
            hi = at(x + 1, y + 1);
          tet(centre, lo, at(x + 1, y), hi);
          tet(centre, lo, hi, at(x, y + 1));
        }
    } else if (refined.some((yes, k) => yes && refined[(k + 1) % 4])) {
      const mid = at(factor / 2, factor / 2);
      for (let k = 0; k < 4; k++) {
        const next = (k + 1) % 4,
          first = corners[k],
          last = corners[next];
        let previous = first;
        const n = refined[k] && refined[next] ? factor : 1;
        for (let j = 1; j <= n; j++) {
          const p =
            j === n
              ? last
              : node(first.grid.map((s, a) => s + ((last.grid[a] - s) * j) / n) as Vec3);
          tet(centre, mid, previous, p);
          previous = p;
        }
      }
    } else {
      tet(centre, corners[0], corners[1], corners[2]);
      tet(centre, corners[0], corners[2], corners[3]);
    }
  }
  for (let z = cells.min[2]; z < cells.max[2]; z++)
    for (let y = cells.min[1]; y < cells.max[1]; y++)
      for (let x = cells.min[0]; x < cells.max[0]; x++) {
        const lo: Vec3 = [x * factor, y * factor, z * factor];
        const centre = node(lo.map((n) => n + factor / 2) as Vec3);
        for (let axis = 0; axis < 3; axis++) {
          face(centre, lo, axis);
          const hi: Vec3 = [...lo];
          hi[axis] += factor;
          face(centre, hi, axis);
        }
      }
  return { positions, normals, indices, count };
}
