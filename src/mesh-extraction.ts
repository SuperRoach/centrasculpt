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
  if (scratch && volume instanceof SparseSDFVolume) {
    const halo = meshSamplingBounds(bounds, volume.dimensions);
    volume.gather(halo, scratch);
    haloRead = meshSampleReader(halo, scratch);
    if (contiguousCells) {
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
  const indices = new Array<number>(8);
  const points: Point[] = corners.map(() => [0, 0, 0]);
  const inside = new Array<number>(4),
    outside = new Array<number>(4);
  const sharedEdges = indexed ? new Map<number, Point>() : undefined;
  const triangleIndices = indexed ? ([] as number[]) : undefined;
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
      for (let x = bounds.min[0]; x < bounds.max[0]; x++) {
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
        if (values.every((v) => v >= 0)) continue;
        for (let i = 0; i < 8; i++) if (Math.abs(values[i]) <= zeroTolerance) values[i] = 0;
        if (values.every((v) => v >= 0) || values.every((v) => v < 0)) continue;
        // Reuse the eight corners and edge table within the region. Indexed
        // intersections surviving this cell must own their endpoint data.
        edges.fill(undefined);
        for (let i = 0; i < 8; i++) {
          if (sharedEdges) points[i] = [0, 0, 0];
          const c = corners[i],
            point = points[i];
          point[0] = volume.coordinate(x + c[0], 0);
          point[1] = volume.coordinate(y + c[1], 1);
          point[2] = volume.coordinate(z + c[2], 2);
          point.normal = undefined;
          indices[i] = volume.index(x + c[0], y + c[1], z + c[2]);
        }
        const edge = (a: number, b: number): Point => {
          if (indices[a] > indices[b]) [a, b] = [b, a];
          const key = a * 8 + b;
          if (edges[key]) return edges[key]!;
          // The canonical start sample and signed corner delta identify lattice edges,
          // including the face and body diagonals used by the tetrahedra.
          const ca = corners[a],
            cb = corners[b];
          const sharedKey = sharedEdges
            ? indices[a] * 27 +
              (cb[0] - ca[0] + 1) +
              3 * (cb[1] - ca[1] + 1) +
              9 * (cb[2] - ca[2] + 1)
            : 0;
          const shared = sharedEdges?.get(sharedKey);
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
          const vertex: Point = endpoint
            ? endpoint
            : [
                start[0] + t * (end[0] - start[0]),
                start[1] + t * (end[1] - start[1]),
                start[2] + t * (end[2] - start[2]),
              ];
          edges[key] = vertex;
          sharedEdges?.set(sharedKey, vertex);
          return vertex;
        };
        for (const tet of tetrahedra) {
          let insideCount = 0,
            outsideCount = 0;
          for (const i of tet) {
            const value = values[i];
            if (value < 0) inside[insideCount++] = i;
            else if (value >= 0) outside[outsideCount++] = i;
          }
          if (!insideCount || !outsideCount) continue;
          const exteriorPoint = points[outside[0]],
            interiorPoint = points[inside[0]];
          if (insideCount === 1)
            triangle(
              edge(inside[0], outside[0]),
              edge(inside[0], outside[1]),
              edge(inside[0], outside[2]),
              exteriorPoint,
              interiorPoint,
            );
          else if (outsideCount === 1)
            triangle(
              edge(outside[0], inside[0]),
              edge(outside[0], inside[1]),
              edge(outside[0], inside[2]),
              exteriorPoint,
              interiorPoint,
            );
          else {
            const a = edge(inside[0], outside[0]),
              b = edge(inside[0], outside[1]),
              c = edge(inside[1], outside[0]),
              d = edge(inside[1], outside[1]);
            triangle(a, b, c, exteriorPoint, interiorPoint);
            triangle(b, d, c, exteriorPoint, interiorPoint);
          }
        }
      }
    }
  if (rows) rows.offsets[row] = triangleIndices?.length ?? positions.length;
  return { positions, normals, mixedSigns: true, indices: triangleIndices };
}
