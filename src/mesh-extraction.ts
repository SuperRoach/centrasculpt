import { meshSampleReader, meshSamplingBounds } from "./live-mesh-snapshot";
import type { Bounds } from "./sdf";
import { SparseSDFVolume } from "./sparse-sdf";
import type { VolumeStore } from "./volume-store";

export type Point = [number, number, number] & {
  normal?: [number, number, number];
  vertexIndex?: number;
};
export type EdgeRefiner = (a: Point, b: Point, va: number, vb: number, t: number) => number;
export type LocalCells = {
  intersects: (bounds: Bounds) => boolean;
  cell: (
    x: number,
    y: number,
    z: number,
    emit: (a: Point, b: Point, c: Point, exterior: Point, interior: Point) => void,
  ) => boolean;
};
const corners: Point[] = [
  [0, 0, 0],
  [1, 0, 0],
  [1, 1, 0],
  [0, 1, 0],
  [0, 0, 1],
  [1, 0, 1],
  [1, 1, 1],
  [0, 1, 1],
];
// A consistent body diagonal gives matching triangulation on neighboring cube faces.
const tetrahedra = [
  [0, 5, 1, 6],
  [0, 1, 2, 6],
  [0, 2, 3, 6],
  [0, 3, 7, 6],
  [0, 7, 4, 6],
  [0, 4, 5, 6],
];

// Sort endpoints in lattice order once. The six tetrahedra above only
// use positive unit steps or their diagonals, giving seven possible edges.
const cornerNumber = corners.map(([x, y, z]) => x + 2 * y + 4 * z);
const edgeNumber = (a: number, b: number) =>
  cornerNumber[a] < cornerNumber[b] ? a * 8 + b : b * 8 + a;
const directions = Array.from(
  { length: 64 },
  (_, key) => cornerNumber[key & 7] - cornerNumber[key >> 3] - 1,
);

// Every sign pattern has a fixed list of intersecting tetrahedron edges.
// Retain traversal order, including the diagonal of a two-in/two-out cut.
// Winding and degeneracy still depend on the actual intersection positions.
const cellTriangles = Array.from({ length: 256 }, (_, mask) => {
  const triangles: number[] = [];
  for (const tet of tetrahedra) {
    const inside = tet.filter((i) => mask & (1 << i)),
      outside = tet.filter((i) => !(mask & (1 << i)));
    if (!inside.length || !outside.length) continue;
    const emit = (a: number, b: number, c: number) => {
      triangles.push(a, b, c, outside[0], inside[0]);
    };
    const edge = edgeNumber;
    if (inside.length === 1)
      emit(edge(inside[0], outside[0]), edge(inside[0], outside[1]), edge(inside[0], outside[2]));
    else if (outside.length === 1)
      emit(edge(outside[0], inside[0]), edge(outside[0], inside[1]), edge(outside[0], inside[2]));
    else {
      const a = edge(inside[0], outside[0]),
        b = edge(inside[0], outside[1]),
        c = edge(inside[1], outside[0]),
        d = edge(inside[1], outside[1]);
      emit(a, b, c);
      emit(b, d, c);
    }
  }
  return triangles;
});

/** The sparse normalAt stencil over a gathered chunk. Keep the absolute
 * lattice and accumulation order, including one-sided boundary differences.
 * The two-sample halo covers both the interpolation and gradient neighbours. */
function haloNormal(volume: SparseSDFVolume, halo: Bounds, samples: Float32Array) {
  const [ox, oy, oz] = volume.latticeMin,
    [nx, ny, nz] = volume.dimensions,
    [hx, hy, hz] = halo.min,
    row = halo.max[0] - hx + 1,
    plane = row * (halo.max[1] - hy + 1),
    { extent, step } = volume;
  return (p: Point): Point => {
    const gx = Math.max(ox, Math.min(ox + nx - 1.000001, (p[0] + extent) / step)),
      gy = Math.max(oy, Math.min(oy + ny - 1.000001, (p[1] + extent) / step)),
      gz = Math.max(oz, Math.min(oz + nz - 1.000001, (p[2] + extent) / step)),
      ix = Math.floor(gx),
      iy = Math.floor(gy),
      iz = Math.floor(gz),
      fx = gx - ix,
      fy = gy - iy,
      fz = gz - iz,
      x0 = ix - ox,
      y0 = iy - oy,
      z0 = iz - oz,
      base = x0 - hx + row * (y0 - hy) + plane * (z0 - hz);
    let dx = 0,
      dy = 0,
      dz = 0;
    for (let k = 0; k <= 1; k++)
      for (let j = 0; j <= 1; j++)
        for (let i = 0; i <= 1; i++) {
          const w = (i ? fx : 1 - fx) * (j ? fy : 1 - fy) * (k ? fz : 1 - fz);
          if (!w) continue;
          const at = base + i + j * row + k * plane,
            xm = x0 + i > 0 ? 1 : 0,
            xp = x0 + i < nx - 1 ? 1 : 0,
            ym = y0 + j > 0 ? 1 : 0,
            yp = y0 + j < ny - 1 ? 1 : 0,
            zm = z0 + k > 0 ? 1 : 0,
            zp = z0 + k < nz - 1 ? 1 : 0;
          dx += (w * (samples[at + xp] - samples[at - xm])) / (xp + xm);
          dy += (w * (samples[at + yp * row] - samples[at - ym * row])) / (yp + ym);
          dz += (w * (samples[at + zp * plane] - samples[at - zm * plane])) / (zp + zm);
        }
    const length = Math.hypot(dx, dy, dz);
    return length > 1e-12 ? [dx / length, dy / length, dz / length] : [0, 1, 0];
  };
}
/** Marching tetrahedra extracts the zero isosurface independently of rendering/UI. */
export function extractRegion(
  volume: VolumeStore,
  bounds: Bounds,
  scratch?: Float32Array,
  indexed = false,
  haloRead?: (x: number, y: number, z: number) => number,
  contiguousCells = false,
  rows?: { offsets: Uint32Array; dirty?: Uint8Array; span: number },
  // Mixed grids must classify a shared zero with the same parent tolerance.
  detail?: {
    zeroTolerance?: number;
    normalAt?: (point: readonly number[]) => [number, number, number];
    refine?: EdgeRefiner;
    local?: LocalCells;
  },
): { positions: number[]; normals: number[]; mixedSigns: boolean; indices?: number[] } {
  const positions: number[] = [],
    normals: number[] = [];
  const dense = volume.getDenseView();
  const refine = detail?.refine;
  let local = detail?.local;
  const zeroTolerance = detail?.zeroTolerance ?? volume.step * Number.EPSILON * 32;
  let readCell: ((x: number, y: number, z: number, values: number[]) => void) | undefined;
  let gatheredNormal: ((point: Point) => Point) | undefined;
  let crossingCells: ((y: number, z: number) => number) | undefined;
  if (scratch && volume instanceof SparseSDFVolume) {
    const halo = meshSamplingBounds(bounds, volume.dimensions);
    volume.gather(halo, scratch);
    haloRead = meshSampleReader(halo, scratch);
    if (
      indexed &&
      !detail &&
      volume.constructor === SparseSDFVolume &&
      volume.normalAt === SparseSDFVolume.prototype.normalAt
    ) {
      gatheredNormal = haloNormal(volume, halo, scratch);
      // An X row has one more sample column than cells. Neighbours share
      // four signs. Only cells with both signs need the eight corner values.
      const width = bounds.max[0] - bounds.min[0],
        stride = halo.max[0] - halo.min[0] + 1,
        plane = stride * (halo.max[1] - halo.min[1] + 1);
      if (!contiguousCells && !rows && width <= 16)
        crossingCells = (y, z) => {
          const start =
            bounds.min[0] - halo.min[0] + stride * (y - halo.min[1]) + plane * (z - halo.min[2]);
          let mask = 0,
            prev = 0;
          for (let i = 0; i <= width; i++) {
            const pos = start + i,
              count =
                Number(scratch[pos] < -zeroTolerance) +
                Number(scratch[pos + stride] < -zeroTolerance) +
                Number(scratch[pos + plane] < -zeroTolerance) +
                Number(scratch[pos + plane + stride] < -zeroTolerance);
            if (i && count + prev > 0 && count + prev < 8) mask |= 1 << (i - 1);
            prev = count;
          }
          return mask;
        };
    }
    if (contiguousCells || crossingCells) {
      const [minX, minY, minZ] = halo.min;
      const row = halo.max[0] - minX + 1;
      const plane = row * (halo.max[1] - minY + 1);
      readCell = (x, y, z, values) => {
        const lower = x - minX + row * (y - minY) + plane * (z - minZ);
        const upper = lower + plane;
        values[0] = scratch[lower];
        values[1] = scratch[lower + 1];
        values[2] = scratch[lower + row + 1];
        values[3] = scratch[lower + row];
        values[4] = scratch[upper];
        values[5] = scratch[upper + 1];
        values[6] = scratch[upper + row + 1];
        values[7] = scratch[upper + row];
      };
    }
  }
  const read =
    haloRead ??
    ((x: number, y: number, z: number) => {
      const index = volume.index(x, y, z);
      return dense ? dense[index] : volume.readVoxel(index);
    });
  const normal =
    detail?.normalAt ??
    gatheredNormal ??
    (haloRead && volume instanceof SparseSDFVolume
      ? (point: Point) => volume.normalAt(point, haloRead)
      : (point: Point) => volume.normalAt(point));
  // Read every inclusive sample once before allocating per-cell intersections.
  // No cached occupancy: trusted replay and direct dense writes remain valid.
  let negative = false,
    exterior = false;
  occupancy: for (let z = bounds.min[2]; z <= bounds.max[2]; z++)
    for (let y = bounds.min[1]; y <= bounds.max[1]; y++)
      for (let x = bounds.min[0]; x <= bounds.max[0]; x++) {
        const v = read(x, y, z);
        if (v < -zeroTolerance) negative = true;
        else exterior = true;
        if (negative && exterior) break occupancy;
      }
  if (!local?.intersects(bounds)) local = undefined;
  if (!local && (!negative || !exterior)) return { positions, normals, mixedSigns: false };
  const values = new Array<number>(8);
  const edges: (Point | undefined)[] = new Array(64);
  let retainedCorners = 0;
  const indices = new Array<number>(8);
  const points: Point[] = corners.map(() => [0, 0, 0]);
  // The tetrahedralization uses only the seven nonzero positive
  // lattice directions. Every edge starts on the current or next Z plane.
  const slab = 17 * 17 * 7;
  const slots =
    crossingCells && bounds.max[1] - bounds.min[1] <= 16
      ? new Array<Point | undefined>(slab * 2)
      : undefined;
  const sharedEdges = indexed && !slots ? new Map<number, Point>() : undefined;
  const triangleIndices = indexed ? ([] as number[]) : undefined;
  const edge = (key: number): Point => {
    const a = key >> 3,
      b = key & 7;
    const cached = edges[key];
    if (cached) return cached;
    const sharedKey = slots
      ? (indices[a] % (17 * 17 * 2)) * 7 + directions[key]
      : indices[a] * 7 + directions[key];
    const shared = slots ? slots[sharedKey] : sharedEdges?.get(sharedKey);
    if (shared) {
      edges[key] = shared;
      return shared;
    }
    const linear = values[a] / (values[a] - values[b]);
    const start = points[a],
      end = points[b];
    const t =
      refine && linear > 0 && linear < 1
        ? refine(start, end, values[a], values[b], linear)
        : linear;
    const endpoint = t === 0 ? start : t === 1 ? end : undefined;
    // At exact zeros distinct edges can share a cell corner object.
    // Only these corners have to survive beyond this cell for indexing.
    if (indexed && endpoint) retainedCorners |= 1 << (t === 0 ? a : b);
    const vertex: Point = endpoint
      ? endpoint
      : [
          start[0] + t * (end[0] - start[0]),
          start[1] + t * (end[1] - start[1]),
          start[2] + t * (end[2] - start[2]),
        ];
    edges[key] = vertex;
    if (slots) slots[sharedKey] = vertex;
    else sharedEdges?.set(sharedKey, vertex);
    return vertex;
  };

  function pushVertex(vertex: Point): void {
    if (triangleIndices) {
      const index = vertex.vertexIndex ?? positions.length / 3;
      triangleIndices.push(index);
      if (vertex.vertexIndex !== undefined) return;
      vertex.vertexIndex = index;
    }
    positions.push(vertex[0], vertex[1], vertex[2]);
    vertex.normal ??= normal(vertex);
    normals.push(vertex.normal[0], vertex.normal[1], vertex.normal[2]);
  }
  function triangle(
    a: Point,
    b: Point,
    c: Point,
    exteriorPoint: Point,
    interiorPoint: Point,
  ): void {
    const abx = b[0] - a[0],
      aby = b[1] - a[1],
      abz = b[2] - a[2],
      acx = c[0] - a[0],
      acy = c[1] - a[1],
      acz = c[2] - a[2],
      nx = aby * acz - abz * acy,
      ny = abz * acx - abx * acz,
      nz = abx * acy - aby * acx;
    // Exact-zero lattice intersections can collapse a tetrahedron to a line or
    // point. Do not publish zero-area primitives (picking/export/reconstruction).
    if (Math.hypot(nx, ny, nz) <= volume.step * volume.step * 1e-12) return;
    const reverse =
      nx * (exteriorPoint[0] - interiorPoint[0]) +
        ny * (exteriorPoint[1] - interiorPoint[1]) +
        nz * (exteriorPoint[2] - interiorPoint[2]) <
      0;
    pushVertex(a);
    pushVertex(reverse ? c : b);
    pushVertex(reverse ? b : c);
  }
  let row = 0;
  for (let z = bounds.min[2]; z < bounds.max[2]; z++)
    for (let y = bounds.min[1]; y < bounds.max[1]; y++) {
      if (slots && y === bounds.min[1]) {
        const upper = ((z - bounds.min[2] + 1) & 1) * slab;
        slots.fill(undefined, upper, upper + slab);
      }
      const mask = crossingCells?.(y, z);
      for (let x = bounds.min[0]; x < bounds.max[0]; x++) {
        if (mask !== undefined && !(mask & (1 << (x - bounds.min[0])))) continue;
        if (rows && (x - bounds.min[0]) % rows.span === 0) {
          // Count triangle corners for indexed runs, scalar offsets otherwise.
          rows.offsets[row++] = triangleIndices?.length ?? positions.length;
          if (rows.dirty && !rows.dirty[row - 1]) {
            x += rows.span - 1;
            continue;
          }
        }
        if (local?.cell(x, y, z, triangle)) continue;
        // Treat only machine-roundoff distances as zero, consistently in every cell.
        // Analytic planar SDFs can otherwise disagree in sign at an exact face.
        if (readCell) readCell(x, y, z, values);
        else {
          for (let i = 0; i < 8; i++) {
            const c = corners[i];
            values[i] = read(x + c[0], y + c[1], z + c[2]);
          }
        }
        // Most cells in a thin sculpt are empty: keep that fast path free of
        // tolerance work and edge/gradient allocations.
        if (!crossingCells && values.every((v) => v >= 0)) continue;
        let pattern = 0;
        for (let i = 0; i < 8; i++) {
          if (Math.abs(values[i]) <= zeroTolerance) values[i] = 0;
          if (values[i] < 0) pattern |= 1 << i;
        }
        if (!pattern || pattern === 255) continue;
        // Reuse the eight corners and edge table within the region. Indexed
        // intersections surviving this cell must own their endpoint data.
        edges.fill(undefined);
        for (let i = 0; i < 8; i++) {
          if (retainedCorners & (1 << i)) points[i] = [0, 0, 0];
          const c = corners[i],
            point = points[i];
          point[0] = volume.coordinate(x + c[0], 0);
          point[1] = volume.coordinate(y + c[1], 1);
          point[2] = volume.coordinate(z + c[2], 2);
          point.normal = undefined;
          indices[i] = slots
            ? x +
              c[0] -
              bounds.min[0] +
              17 * (y + c[1] - bounds.min[1]) +
              17 * 17 * (z + c[2] - bounds.min[2])
            : volume.index(x + c[0], y + c[1], z + c[2]);
        }
        retainedCorners = 0;
        const spec = cellTriangles[pattern];
        for (let t = 0; t < spec.length; t += 5) {
          triangle(
            edge(spec[t]),
            edge(spec[t + 1]),
            edge(spec[t + 2]),
            points[spec[t + 3]],
            points[spec[t + 4]],
          );
        }
      }
    }
  if (rows) rows.offsets[row] = triangleIndices?.length ?? positions.length;
  return { positions, normals, mixedSigns: true, indices: triangleIndices };
}
