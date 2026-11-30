import { BufferAttribute, BufferGeometry } from "three";
import { assertExactLatticeGrowth } from "./dense-growth";
import type { Bounds } from "./sdf";
import { type Point3, SDFVolume } from "./sdf";
import { SparseSDFVolume, sparsePageCoordinates, sparsePageId } from "./sparse-sdf";
import type { VolumeStore } from "./volume-store";

type Point = [number, number, number] & { normal?: [number, number, number]; vertexIndex?: number };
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
function extractRegion(
  volume: VolumeStore,
  bounds: Bounds,
  scratch?: Float32Array,
  indexed = false,
): { positions: number[]; normals: number[]; mixedSigns: boolean; indices?: number[] } {
  const positions: number[] = [],
    normals: number[] = [];
  const dense = volume.getDenseView(),
    zeroTolerance = volume.step * Number.EPSILON * 32;
  let haloRead: ((x: number, y: number, z: number) => number) | undefined;
  if (scratch && volume instanceof SparseSDFVolume) {
    const dimensions = volume.dimensions,
      min = bounds.min.map((v) => Math.max(0, v - 2)) as Point,
      max = bounds.max.map((v, a) => Math.min(dimensions[a] - 1, v + 2)) as Point,
      width = max[0] - min[0] + 1,
      height = max[1] - min[1] + 1;
    volume.gather({ min, max }, scratch);
    haloRead = (x, y, z) => scratch[x - min[0] + width * (y - min[1] + height * (z - min[2]))];
  }
  const read =
    haloRead ??
    ((x: number, y: number, z: number) => {
      const index = volume.index(x, y, z);
      return dense ? dense[index] : volume.readVoxel(index);
    });
  const normal =
    haloRead && volume instanceof SparseSDFVolume
      ? (point: Point) => volume.normalAt(point, haloRead)
      : (point: Point) => volume.normalAt(point);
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
  if (!negative || !exterior) return { positions, normals, mixedSigns: false };
  const values = new Array<number>(8);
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
    positions.push(...vertex);
    // biome-ignore lint/suspicious/noAssignInExpressions: Lazy normal caching avoids repeating the volume sample.
    normals.push(...(vertex.normal ??= normal(vertex)));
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
  for (let z = bounds.min[2]; z < bounds.max[2]; z++)
    for (let y = bounds.min[1]; y < bounds.max[1]; y++)
      for (let x = bounds.min[0]; x < bounds.max[0]; x++) {
        // Treat only machine-roundoff distances as zero, consistently in every cell.
        // Analytic planar SDFs can otherwise disagree in sign at an exact face.
        for (let i = 0; i < 8; i++) {
          const c = corners[i];
          values[i] = read(x + c[0], y + c[1], z + c[2]);
        }
        // Most cells in a thin sculpt are empty: keep that fast path free of
        // tolerance work and edge/gradient allocations.
        if (values.every((v) => v >= 0)) continue;
        for (let i = 0; i < 8; i++) if (Math.abs(values[i]) <= zeroTolerance) values[i] = 0;
        if (values.every((v) => v >= 0) || values.every((v) => v < 0)) continue;
        const points: Point[] = corners.map((c) => [
          volume.coordinate(x + c[0], 0),
          volume.coordinate(y + c[1], 1),
          volume.coordinate(z + c[2], 2),
        ]);
        // Corner order follows global linear sample order, so either cell sharing
        // an edge performs precisely the same arithmetic, regardless of tet winding.
        const indices = corners.map((c) => volume.index(x + c[0], y + c[1], z + c[2]));
        const edges: (Point | undefined)[] = new Array(64);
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
          const t = values[a] / (values[a] - values[b]);
          const vertex =
            t === 0
              ? points[a]
              : t === 1
                ? points[b]
                : (points[a].map((v, i) => v + t * (points[b][i] - v)) as Point);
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
          outside.length = outsideCount;
          inside.length = insideCount;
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
  return { positions, normals, mixedSigns: true, indices: triangleIndices };
}
function geometryFromRegions(
  regions: Iterable<{ positions: number[]; normals: number[] }>,
): BufferGeometry {
  const all = Array.from(regions);
  const count = all.reduce((sum, region) => sum + region.positions.length, 0);
  const positions = new Float32Array(count),
    normals = new Float32Array(count);
  let offset = 0;
  for (const region of all) {
    positions.set(region.positions, offset);
    normals.set(region.normals, offset);
    offset += region.positions.length;
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new BufferAttribute(normals, 3));
  geometry.computeBoundingSphere();
  return geometry;
}
/** Number of triangle corners in draw order, including shared vertices. */
export function meshCornerCount(geometry: BufferGeometry): number {
  return geometry.index?.count ?? geometry.getAttribute("position").count;
}

export function expandMeshTriples(geometry: BufferGeometry, values: Float32Array): Float32Array {
  const index = geometry.index;
  if (!index) return values;
  const output = new Float32Array(index.count * 3);
  for (let i = 0; i < index.count; i++) {
    const at = index.getX(i) * 3;
    output[i * 3] = values[at];
    output[i * 3 + 1] = values[at + 1];
    output[i * 3 + 2] = values[at + 2];
  }
  return output;
}

export function extractMesh(volume: VolumeStore): BufferGeometry {
  return geometryFromRegions([
    extractRegion(volume, { min: [0, 0, 0], max: volume.dimensions.map((n) => n - 1) as Point }),
  ]);
}
export type RebuildStats = {
  milliseconds: number;
  chunks: number;
  totalChunks: number;
  rebuilds: number;
  averageMilliseconds: number;
};
export type ChunkUpdate = { id: number; bounds: Bounds; geometry: BufferGeometry };
/** Chunks own disjoint cells and read one global grid, including their gradient halo.
 * Geometry belongs to the mesher; consumers retain unchanged geometry by identity.
 */
type MeshChunk = {
  key: string;
  bounds: Bounds;
  geometry: BufferGeometry | null;
  mixedSigns: boolean;
};
type ChunkLayout = {
  chunks: MeshChunk[];
  lookup: Int32Array;
  sparse?: Map<number, MeshChunk>;
  min: Point;
  max: Point;
  size: Point;
  origin: Point;
  dimensions: Point;
};
export class IncrementalMesher {
  private chunks: MeshChunk[] = [];
  private dirty = new Map<number, number>();
  private readonly halo?: Float32Array;
  private undoRestore?: { chunks: ReadonlyMap<number, BufferGeometry>; bytes: number };
  get undoRestoreBytes(): number {
    return this.undoRestore?.bytes ?? 0;
  }
  queueUndoRestore(chunks: ReadonlyMap<number, BufferGeometry>, bytes: number): void {
    if (this.dirty.size) this.undoRestore = { chunks, bytes };
  }
  clearUndoRestore(): void {
    this.undoRestore = undefined;
  }
  private borrowed = new Set<BufferGeometry>();
  private ownedBytes = 0;
  get haloBytes(): number {
    return this.halo?.byteLength ?? 0;
  }
  get ownedGeometryBytes(): number {
    return this.ownedBytes;
  }
  /** Register colour arrays attached to owned chunks after extraction. */
  setChunkColours(update: ChunkUpdate, colours: Float32Array): void {
    const { geometry } = update;
    if (this.chunkAt(update.id)?.geometry !== geometry || this.borrowed.has(geometry))
      throw new Error("Chunk colours require a current owned geometry.");
    this.ownedBytes += colours.byteLength - (geometry.getAttribute("color")?.array.byteLength ?? 0);
    geometry.setAttribute("color", new BufferAttribute(colours, 3));
  }
  private bytes(g: BufferGeometry): number {
    let n = 0;
    for (const a of Object.values(g.attributes)) n += a.array.byteLength;
    return n + (g.index?.array.byteLength ?? 0);
  }
  private layout: ChunkLayout;
  private disposed = false;
  private editRevision = 0;
  private triangleCount = 0;
  private rebuilds = 0;
  private totalMilliseconds = 0;
  private readonly chunkCosts = new WeakMap<MeshChunk, number>();
  constructor(
    private volume: VolumeStore,
    private readonly chunkSize = 16,
    deferSparseExtraction = false,
    private readonly indexed = false,
  ) {
    if (!Number.isInteger(chunkSize) || chunkSize < 1) throw new Error("Invalid chunk size");
    this.layout = this.buildLayout(volume);
    this.chunks = this.layout.chunks;
    if (volume instanceof SparseSDFVolume) {
      const width = chunkSize + 5;
      this.halo = new Float32Array(width ** 3);
      if (!deferSparseExtraction) this.invalidate();
      return;
    }
    this.invalidate();
  }
  private boundsAt([x, y, z]: Point, { origin, dimensions }: ChunkLayout): Bounds {
    const cell = [x, y, z];
    return {
      min: cell.map((v, a) => Math.max(0, v * this.chunkSize - origin[a])) as Point,
      max: cell.map((v, a) =>
        Math.min(dimensions[a] - 1, (v + 1) * this.chunkSize - origin[a]),
      ) as Point,
    };
  }
  private buildLayout(volume: VolumeStore, reuse?: ChunkLayout): ChunkLayout {
    const origin = volume.latticeMin ?? [0, 0, 0],
      dimensions = volume.dimensions,
      min = origin.map((v) => Math.floor(v / this.chunkSize)) as Point,
      max = origin.map((v, a) => Math.ceil((v + dimensions[a] - 1) / this.chunkSize) - 1) as Point,
      size = min.map((v, a) => max[a] - v + 1) as Point;
    const layout: ChunkLayout = {
      chunks: [],
      lookup: new Int32Array(0),
      min,
      max,
      size,
      origin,
      dimensions,
    };
    if (volume instanceof SparseSDFVolume) {
      // Keys pack signed global lattice block coordinates and survive growth and reclamation.
      layout.sparse = new Map();
      for (const [id, chunk] of reuse?.sparse ?? [])
        layout.sparse.set(id, {
          ...chunk,
          bounds: this.boundsAt(sparsePageCoordinates(id), layout),
        });
      return layout;
    }
    const chunks = (reuse?.chunks ?? []).map((c) => ({ ...c })),
      ids = new Map(chunks.map((c, id) => [c.key, id])),
      lookup = new Int32Array(size[0] * size[1] * size[2]);
    for (let z = min[2]; z <= max[2]; z++)
      for (let y = min[1]; y <= max[1]; y++)
        for (let x = min[0]; x <= max[0]; x++) {
          const key = `${x},${y},${z}`,
            bounds = this.boundsAt([x, y, z], layout);
          let id = ids.get(key);
          if (id === undefined) {
            id = chunks.length;
            ids.set(key, id);
            chunks.push({ key, bounds, geometry: null, mixedSigns: false });
          } else chunks[id].bounds = bounds;
          lookup[x - min[0] + size[0] * (y - min[1] + size[1] * (z - min[2]))] = id;
        }
    layout.chunks = chunks;
    layout.lookup = lookup;
    return layout;
  }
  private idAt(x: number, y: number, z: number): number {
    const { min, size, lookup, sparse } = this.layout;
    return sparse
      ? sparsePageId(x, y, z)
      : lookup[x - min[0] + size[0] * (y - min[1] + size[1] * (z - min[2]))];
  }
  private chunkAt(id: number): MeshChunk | undefined {
    return this.layout.sparse ? this.layout.sparse.get(id) : this.chunks[id];
  }
  private *chunkEntries(layout = this.layout): IterableIterator<[number, MeshChunk]> {
    yield* layout.sparse ?? layout.chunks.entries();
  }
  get pendingChunks(): number {
    return this.dirty.size;
  }
  get oldestPendingAt(): number | undefined {
    return this.dirty.values().next().value;
  }
  private enqueue(id: number): void {
    const sparse = this.layout.sparse;
    if (this.dirty.has(id)) return;
    if (sparse && !sparse.has(id)) {
      const coordinates = sparsePageCoordinates(id);
      sparse.set(id, {
        key: coordinates.join(","),
        bounds: this.boundsAt(coordinates, this.layout),
        geometry: null,
        mixedSigns: false,
      });
    }
    this.dirty.set(id, sparse ? performance.now() : 0);
  }
  get allocatedChunks(): number {
    return this.layout.sparse?.size ?? this.chunks.length;
  }
  orderedChunkIds(): Iterable<number> {
    return this.layout.sparse
      ? [...this.layout.sparse.keys()].sort((a, b) => a - b)
      : this.layout.lookup.values();
  }
  chunkKey(id: number): string {
    return this.layout.sparse ? sparsePageCoordinates(id).join(",") : (this.chunks[id]?.key ?? "");
  }
  chunkCanReuseAfterGrowth(id: number, next: VolumeStore): boolean {
    const bounds = this.chunkAt(id)?.bounds,
      dims = this.layout.dimensions,
      old = this.volume.bounds,
      expanded = next.bounds;
    return (
      !!bounds &&
      bounds.min.every(
        (lo, a) =>
          (old.min[a] === expanded.min[a] || lo >= 2) &&
          (old.max[a] === expanded.max[a] || bounds.max[a] <= dims[a] - 3),
      )
    );
  }
  /** The editor coordinates this staged rebind with source/history publication.
   * Validation and layout allocations precede publication; old geometry is retained.
   * No resampling, layer metadata edit or disposal of unchanged buffers. */
  rebindVolume(next: SDFVolume) {
    return this.prepareRebindVolume(next)();
  }
  prepareRebindVolume(next: SDFVolume | SparseSDFVolume): () => {
    reusedChunks: number;
    addedChunks: number;
    dirtyChunks: number;
    validationMs: number;
  } {
    const start = performance.now();
    if (this.disposed) throw new Error("Mesher is disposed.");
    if (next === this.volume)
      return () => ({
        reusedChunks: this.allocatedChunks,
        addedChunks: 0,
        dirtyChunks: this.dirty.size,
        validationMs: performance.now() - start,
      });
    assertExactLatticeGrowth(this.volume, next);
    const oldCount = this.allocatedChunks,
      oldBounds = this.volume.bounds,
      newBounds = next.bounds,
      layout = this.buildLayout(next, this.layout),
      dirty = new Map(this.dirty),
      sparse = next instanceof SparseSDFVolume;
    for (const [id, chunk] of this.chunkEntries(layout)) {
      if (sparse || id < oldCount) {
        // Only occupied old boundary chunks can observe changed gradient halos.
        const p = this.chunkCanReuseAfterGrowth(id, next)
          ? undefined
          : chunk.geometry?.getAttribute("position");
        let affected = false;
        if (p)
          for (let i = 0; i < p.count && !affected; i++)
            for (let a = 0; a < 3; a++) {
              const coordinate = a === 0 ? p.getX(i) : a === 1 ? p.getY(i) : p.getZ(i);
              if (
                (newBounds.min[a] < oldBounds.min[a] &&
                  coordinate <= oldBounds.min[a] + 2 * next.step) ||
                (newBounds.max[a] > oldBounds.max[a] &&
                  coordinate >= oldBounds.max[a] - 2 * next.step)
              ) {
                affected = true;
                break;
              }
            }
        if (affected && !dirty.has(id)) dirty.set(id, sparse ? performance.now() : 0);
      } else if (next instanceof SDFVolume) {
        // New positive capacity has no surface. Avoid extraction and even empty
        // geometry allocation; edits later invalidate these stable chunk IDs.
        const { min, max } = chunk.bounds;
        let occupied = false;
        for (let z = min[2]; z <= max[2] && !occupied; z++)
          for (let y = min[1]; y <= max[1] && !occupied; y++)
            for (let x = min[0]; x <= max[0]; x++)
              if (next.values[next.index(x, y, z)] < 0) {
                occupied = true;
                break;
              }
        if (occupied) dirty.set(id, 0);
      }
    }
    const restore =
      sparse && this.undoRestore
        ? {
            ...this.undoRestore,
            chunks: new Map(
              [...this.undoRestore.chunks].filter(([id]) =>
                this.chunkCanReuseAfterGrowth(id, next),
              ),
            ),
          }
        : this.undoRestore;
    const source = this.volume,
      revision = this.editRevision;
    let used = false;
    return () => {
      if (used || this.disposed || this.editRevision !== revision || this.volume !== source)
        throw new Error("Stale mesher growth preparation.");
      assertExactLatticeGrowth(source, next);
      used = true;
      this.editRevision++;
      this.volume = next;
      this.layout = layout;
      this.chunks = layout.chunks;
      this.dirty = dirty;
      this.undoRestore = restore;
      return {
        reusedChunks: oldCount,
        addedChunks: this.allocatedChunks - oldCount,
        dirtyChunks: dirty.size,
        validationMs: performance.now() - start,
      };
    };
  }
  invalidate(bounds?: Bounds | null): void {
    this.editRevision++;
    if (bounds === null) return;
    this.clearUndoRestore();
    if (this.volume instanceof SparseSDFVolume) {
      // Existing output may need clearing. Newly occupied blocks come from resident
      // negative samples, even when the invalidated patch spans a large empty gap.
      const overlaps = ({ min, max }: Bounds) =>
        !bounds || min.every((v, a) => v <= bounds.max[a] + 1 && max[a] >= bounds.min[a] - 2);
      for (const [id, chunk] of this.chunkEntries()) if (overlaps(chunk.bounds)) this.enqueue(id);
      for (const coordinates of this.volume.surfaceBlocks(this.chunkSize))
        if (overlaps(this.boundsAt(coordinates, this.layout)))
          this.enqueue(sparsePageId(...coordinates));
      return;
    }
    if (!bounds) {
      this.chunks.forEach((_, id) => {
        this.enqueue(id);
      });
      return;
    }
    this.visitAffected(bounds, (id) => this.enqueue(id));
  }
  private visitAffected(bounds: Bounds, visit: (id: number) => void): void {
    const origin = this.layout.origin,
      lo = bounds.min.map((v, a) =>
        Math.max(this.layout.min[a], Math.floor((v + origin[a] - 2) / this.chunkSize)),
      ),
      hi = bounds.max.map((v, a) =>
        Math.min(this.layout.max[a], Math.floor((v + origin[a] + 1) / this.chunkSize)),
      );
    for (let z = lo[2]; z <= hi[2]; z++)
      for (let y = lo[1]; y <= hi[1]; y++)
        for (let x = lo[0]; x <= hi[0]; x++) visit(this.idAt(x, y, z));
  }
  invalidateSample(index: number, signChanged: boolean): void {
    this.clearUndoRestore();
    this.editRevision++;
    const [nx, ny] = this.layout.dimensions,
      p = [index % nx, Math.floor(index / nx) % ny, Math.floor(index / (nx * ny))] as Point;
    this.visitAffected({ min: p, max: p }, (id) => {
      if (signChanged || this.chunkAt(id)?.mixedSigns) this.enqueue(id);
    });
  }
  /** Coalesce identical chunk/gradient-halo coverage during a staged stamp patch.
   * A rebuild or any outside invalidation clears the cache, so later writes still
   * dirty geometry extracted between publication slices. Clay keeps its API. */
  stampInvalidator(): (index: number, signChanged: boolean) => void {
    if (this.chunkSize < 4)
      return (index, signChanged) => this.invalidateSample(index, signChanged);
    const layout = this.layout,
      visited = new Set<number>();
    let revision = this.editRevision;
    return (index, signChanged) => {
      if (this.layout !== layout || this.disposed)
        throw new Error("Stamp mesher changed during publication.");
      if (revision !== this.editRevision) visited.clear();
      const [nx, ny] = layout.dimensions,
        x = index % nx,
        y = Math.floor(index / nx) % ny,
        z = Math.floor(index / (nx * ny)),
        c = this.chunkSize;
      const lx = Math.max(layout.min[0], Math.floor((x + layout.origin[0] - 2) / c)),
        ly = Math.max(layout.min[1], Math.floor((y + layout.origin[1] - 2) / c)),
        lz = Math.max(layout.min[2], Math.floor((z + layout.origin[2] - 2) / c));
      const hx = Math.min(layout.max[0], Math.floor((x + layout.origin[0] + 1) / c)),
        hy = Math.min(layout.max[1], Math.floor((y + layout.origin[1] + 1) / c)),
        hz = Math.min(layout.max[2], Math.floor((z + layout.origin[2] + 1) / c));
      const cell =
        lx -
        layout.min[0] +
        layout.size[0] * (ly - layout.min[1] + layout.size[1] * (lz - layout.min[2]));
      const key =
        cell * 16 + (hx > lx ? 2 : 0) + (hy > ly ? 4 : 0) + (hz > lz ? 8 : 0) + Number(signChanged);
      if (!visited.has(key)) {
        this.clearUndoRestore();
        this.editRevision++;
        for (let z = lz; z <= hz; z++)
          for (let y = ly; y <= hy; y++)
            for (let x = lx; x <= hx; x++) {
              const id = this.idAt(x, y, z);
              if (signChanged || this.chunkAt(id)?.mixedSigns) this.enqueue(id);
            }
        visited.add(key);
      }
      revision = this.editRevision;
    };
  }
  private nextBrushChunk(focus: readonly Point3[]): number {
    const [first, queuedAt] = this.dirty.entries().next().value!;
    // Keep insertion age on duplicate writes and service the oldest once it
    // has waited three 60 Hz frames. Release and staged operations use FIFO.
    if (performance.now() - queuedAt >= 50) return first;
    let closest = first,
      bestDistance = Infinity,
      bestVisible = false;
    const { origin } = this.layout;
    for (const id of this.dirty.keys()) {
      const chunk = this.chunkAt(id)!;
      const { min, max } = chunk.bounds;
      const visible = !!chunk.geometry?.getAttribute("position").count;
      for (const point of focus) {
        let distance = 0;
        for (let axis = 0; axis < 3; axis++) {
          const sample = axis === 0 ? point.x : axis === 1 ? point.y : point.z;
          const lo = (min[axis] + origin[axis]) * this.volume.step - this.volume.extent;
          const hi = (max[axis] + origin[axis]) * this.volume.step - this.volume.extent;
          distance += Math.max(0, lo - sample, sample - hi) ** 2;
        }
        if (distance < bestDistance || (distance === bestDistance && visible && !bestVisible)) {
          closest = id;
          bestDistance = distance;
          bestVisible = visible;
        }
      }
    }
    return closest;
  }
  private *brushQueue(focus: readonly Point3[]): IterableIterator<number> {
    while (this.dirty.size) yield this.nextBrushChunk(focus);
  }
  /** FIFO bounds for cooperative extraction and its normal stencil. */
  *pendingRegions(limit: number): IterableIterator<{ id: number; bounds: Bounds }> {
    for (const id of this.dirty.keys()) {
      if (limit-- <= 0) return;
      const chunk = this.chunkAt(id);
      if (chunk) yield { id, bounds: chunk.bounds };
    }
  }
  rebuildChunks(
    maxChunks = Infinity,
    maxMilliseconds = Infinity,
    cached?: ReadonlyMap<number, BufferGeometry>,
    focus?: readonly Point3[],
    predictCost = false,
  ): { updates: ChunkUpdate[]; stats: RebuildStats; triangles: number } | null {
    if (!(maxChunks > 0) || !(maxMilliseconds >= 0))
      throw new Error("Invalid meshing batch budget.");
    if (this.disposed) throw new Error("Mesher is disposed.");
    if (!this.dirty.size) return null;
    cached ??= this.undoRestore?.chunks;
    this.editRevision++;
    const start = performance.now(),
      updates: ChunkUpdate[] = [],
      queue = focus?.length && this.layout.sparse ? this.brushQueue(focus) : this.dirty.keys();
    for (const id of queue) {
      const chunk = this.chunkAt(id)!,
        previous = cached?.get(id);
      const chunkStart = predictCost ? performance.now() : 0;
      // The first chunk always makes progress. Subsequent chunks must fit using
      // recent work on that chunk, or a conservative estimate for cold chunks.
      if (
        predictCost &&
        updates.length &&
        chunkStart - start + (this.chunkCosts.get(chunk) ?? 0.75) > maxMilliseconds
      )
        break;
      const region =
        previous || (cached && !this.halo)
          ? undefined
          : extractRegion(
              this.volume,
              chunk.bounds,
              this.halo,
              this.indexed && this.chunkSize === 16,
            );
      chunk.mixedSigns = region?.mixedSigns ?? !!previous;
      let geometry: BufferGeometry;
      if (previous) {
        geometry = new BufferGeometry();
        // Reuse immutable CPU arrays with fresh attributes for independent GPU ownership.
        for (const name of ["position", "normal"])
          geometry.setAttribute(name, new BufferAttribute(previous.getAttribute(name).array, 3));
        if (previous.index) geometry.setIndex(new BufferAttribute(previous.index.array, 1));
        geometry.boundingSphere = previous.boundingSphere?.clone() ?? null;
        geometry.boundingBox = previous.boundingBox?.clone() ?? null;
      } else {
        geometry = geometryFromRegions(region ? [region] : []);
        if (region?.indices?.length) {
          // A 16³ chunk has fewer than 7 × 17³ distinct tetrahedral edges.
          geometry.setIndex(new BufferAttribute(Uint16Array.from(region.indices), 1));
          if (
            region.positions.length * 8 + region.indices.length * 2 >=
            region.indices.length * 24
          ) {
            for (const name of ["position", "normal"]) {
              const values = geometry.getAttribute(name).array as Float32Array;
              geometry.setAttribute(
                name,
                new BufferAttribute(expandMeshTriples(geometry, values), 3),
              );
            }
            geometry.setIndex(null);
          }
        }
      }
      this.triangleCount +=
        (meshCornerCount(geometry) - (chunk.geometry ? meshCornerCount(chunk.geometry) : 0)) / 3;
      if (chunk.geometry) {
        if (!this.borrowed.delete(chunk.geometry)) {
          this.ownedBytes -= this.bytes(chunk.geometry);
          chunk.geometry.dispose();
        }
      }
      if (this.layout.sparse && !chunk.mixedSigns && !geometry.getAttribute("position").count)
        this.layout.sparse.delete(id);
      else {
        chunk.geometry = geometry;
        this.ownedBytes += this.bytes(geometry);
      }
      updates.push({ id, bounds: chunk.bounds, geometry });
      this.dirty.delete(id);
      if (predictCost) {
        const cost = performance.now() - chunkStart;
        const previousCost = this.chunkCosts.get(chunk) ?? cost;
        this.chunkCosts.set(chunk, Math.max(cost, previousCost * 0.7 + cost * 0.3));
      }
      if (updates.length >= maxChunks || performance.now() - start >= maxMilliseconds) break;
    }
    if (!this.dirty.size) this.clearUndoRestore();
    const milliseconds = performance.now() - start;
    this.rebuilds++;
    this.totalMilliseconds += milliseconds;
    return {
      updates,
      triangles: this.triangleCount,
      stats: {
        milliseconds,
        chunks: updates.length,
        totalChunks: this.allocatedChunks,
        rebuilds: this.rebuilds,
        averageMilliseconds: this.totalMilliseconds / this.rebuilds,
      },
    };
  }
  /** Isolated edit branch: retain unchanged chunk buffers, remesh only the patch.
   * Borrowed buffers stay owned by the source until successful publication. */
  forkEdit(next: SDFVolume | SparseSDFVolume, bounds: Bounds): IncrementalMesher {
    if (this.disposed || this.dirty.size) throw new Error("Finish source meshing before Move.");
    if (next.step !== this.volume.step) throw new Error("Move cannot resample source spacing.");
    const fork = new IncrementalMesher(next, this.chunkSize, true, this.indexed);
    fork.layout = fork.buildLayout(next, this.layout);
    fork.chunks = fork.layout.chunks;
    fork.dirty.clear();
    fork.triangleCount = this.triangleCount;
    for (const [, chunk] of fork.chunkEntries())
      if (chunk.geometry) fork.borrowed.add(chunk.geometry);
    fork.invalidate(bounds);
    const before = this.volume.bounds,
      after = next.bounds;
    for (const [id, chunk] of this.chunkEntries()) {
      if (this.chunkCanReuseAfterGrowth(id, next)) continue;
      const g = chunk.geometry;
      if (!g?.getAttribute("position").count) continue;
      if (!g.boundingBox) g.computeBoundingBox();
      const box = g.boundingBox!;
      for (let a = 0; a < 3; a++) {
        if (
          (after.min[a] < before.min[a] &&
            box.min.getComponent(a) <= before.min[a] + 2 * next.step) ||
          (after.max[a] > before.max[a] && box.max.getComponent(a) >= before.max[a] - 2 * next.step)
        ) {
          fork.enqueue(id);
          break;
        }
      }
    }
    return fork;
  }
  snapshotUpdates(): (ChunkUpdate & { mixedSigns: boolean })[] {
    const updates: (ChunkUpdate & { mixedSigns: boolean })[] = [];
    const entries = this.layout.sparse
      ? [...this.layout.sparse].sort(([a], [b]) => a - b)
      : this.chunks.entries();
    for (const [id, chunk] of entries)
      if (chunk.geometry)
        updates.push({
          id,
          bounds: chunk.bounds,
          geometry: chunk.geometry,
          mixedSigns: chunk.mixedSigns,
        });
    return updates;
  }
  get triangles(): number {
    return this.triangleCount;
  }
  /** Preallocate ownership transfer; caller revalidates locks/source before invoking. */
  prepareAdoptionFrom(source: IncrementalMesher): () => void {
    const shared = new Set(source.borrowed),
      empty = new Set<BufferGeometry>();
    let adoptedBytes = 0;
    for (const g of this.borrowed) {
      shared.add(g);
      adoptedBytes += this.bytes(g);
    }
    const total = this.ownedBytes + adoptedBytes;
    return () => {
      source.borrowed = shared;
      source.ownedBytes -= adoptedBytes;
      this.borrowed = empty;
      this.ownedBytes = total;
    };
  }
  rebuild(): { geometry: BufferGeometry; stats: RebuildStats } | null {
    const result = this.rebuildChunks();
    if (!result) return null;
    const regions = this.snapshotUpdates().map(({ geometry }) => ({
      positions: Array.from(
        expandMeshTriples(geometry, geometry.getAttribute("position").array as Float32Array),
      ),
      normals: Array.from(
        expandMeshTriples(geometry, geometry.getAttribute("normal").array as Float32Array),
      ),
    }));
    return { geometry: geometryFromRegions(regions), stats: result.stats };
  }
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearUndoRestore();
    for (const [, c] of this.chunkEntries())
      if (c.geometry && !this.borrowed.has(c.geometry)) c.geometry.dispose();
    this.borrowed.clear();
    this.dirty.clear();
    this.chunks = [];
    this.layout.chunks = [];
    this.layout.lookup = new Int32Array(0);
    this.layout.sparse?.clear();
    this.triangleCount = 0;
    this.ownedBytes = 0;
  }
}
