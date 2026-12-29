import { Box3, BufferAttribute, BufferGeometry, Sphere } from "three";
import { assertExactLatticeGrowth } from "./dense-growth";
import { liveMeshWorker } from "./live-mesh-client";
import { type LiveMeshRegion, meshSampleReader, snapshotMeshChunk } from "./live-mesh-snapshot";
import type { LocalClayMesh } from "./local-clay-mesh";
import { type EdgeRefiner, extractRegion, type LocalCells } from "./mesh-extraction";
import type { Bounds } from "./sdf";
import { type Point3, SDFVolume } from "./sdf";
import { SparseSDFVolume, sparsePageCoordinates, sparsePageId } from "./sparse-sdf";
import type { VolumeStore } from "./volume-store";

type Point = Bounds["min"];
// The renderer needs a sphere and the picking tree needs a box. Three's
// computeBoundingSphere scans the positions for a box but discards it.
// Keep both bounds using the same Float32 positions and midpoint.
function setChunkBounds(geometry: BufferGeometry, positions: Float32Array) {
  const box = new Box3(),
    sphere = new Sphere();
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i],
      y = positions[i + 1],
      z = positions[i + 2];
    box.min.x = Math.min(box.min.x, x);
    box.min.y = Math.min(box.min.y, y);
    box.min.z = Math.min(box.min.z, z);
    box.max.x = Math.max(box.max.x, x);
    box.max.y = Math.max(box.max.y, y);
    box.max.z = Math.max(box.max.z, z);
  }
  const center = box.getCenter(sphere.center);
  let squared = 0;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i] - center.x,
      y = positions[i + 1] - center.y,
      z = positions[i + 2] - center.z;
    squared = Math.max(squared, x * x + y * y + z * z);
  }
  sphere.radius = Math.sqrt(squared);
  geometry.boundingBox = box;
  geometry.boundingSphere = sphere;
}

function geometryFromRegions(
  regions: Iterable<{ positions: ArrayLike<number>; normals: ArrayLike<number> }>,
  chunk = false,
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
  if (chunk) setChunkBounds(geometry, positions);
  else geometry.computeBoundingSphere();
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
  localClay?: LocalClayMesh;
  exportRefiner?: EdgeRefiner;
  exportSlots?: LocalCells;
  private chunks: MeshChunk[] = [];
  private dirty = new Map<number, number>();
  private liveSelection?: Set<number>;
  private supersededOldest?: number;
  private partial?: {
    id: number;
    z: number;
    read: ReturnType<typeof meshSampleReader>;
    positions: number[];
    normals: number[];
    mixedSigns: boolean;
  };

  get liveMeshBytes(): number {
    return (
      (this.localClay?.bytes ?? 0) +
      liveMeshWorker.bytesFor(this) +
      (this.partial
        ? 21 ** 3 * 4 + (this.partial.positions.length + this.partial.normals.length) * 8
        : 0)
    );
  }
  private readonly halo?: Float32Array;
  private undoRestore?: { chunks: ReadonlyMap<number, BufferGeometry>; bytes: number };
  get undoRestoreBytes(): number {
    return this.undoRestore?.bytes ?? 0;
  }
  queueUndoRestore(chunks: ReadonlyMap<number, BufferGeometry>, bytes: number): void {
    this.localClay?.clear();
    if (this.dirty.size) this.undoRestore = { chunks, bytes };
  }
  clearUndoRestore(): void {
    this.undoRestore = undefined;
  }
  private borrowed = new Set<BufferGeometry>();
  private ownedBytes = 0;
  // The overlay passes attach additional attributes independently. Only
  // subtract bytes that were actually charged to this mesher.
  private readonly charged = new WeakMap<BufferGeometry, number>();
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
    geometry.setAttribute("color", new BufferAttribute(colours, 3));
    const size = this.bytes(geometry);
    this.ownedBytes += size - this.charged.get(geometry)!;
    this.charged.set(geometry, size);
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
    readonly indexed = false,
    private readonly contiguousCells = false,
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
  /** A validated dense primitive supplies its own complete display geometry.
   * Only the untouched initial queue may be skipped, never an edit or a rebind. */
  skipInitialPrimitiveExtraction(): boolean {
    if (
      this.volume instanceof SparseSDFVolume ||
      this.disposed ||
      this.editRevision !== 1 ||
      this.rebuilds ||
      this.dirty.size !== this.chunks.length
    )
      return false;
    this.dirty.clear();
    return true;
  }
  get pendingChunks(): number {
    return this.dirty.size;
  }
  get oldestPendingAt(): number | undefined {
    return this.dirty.values().next().value;
  }
  private enqueue(id: number): void {
    this.rejectLiveChunk(id);
    if (this.partial?.id === id) this.rejectPartial();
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
  private rejectLiveChunk(id: number): void {
    if (this.liveSelection?.delete(id) && this.dirty.keys().next().value === id)
      this.supersededOldest = id;
  }

  private rejectPartial(): void {
    if (this.partial?.id === this.dirty.keys().next().value)
      this.supersededOldest = this.partial?.id;
    this.partial = undefined;
  }

  private rejectLiveSamples({ min, max }: Bounds): void {
    if (this.partial) {
      const { bounds } = this.chunkAt(this.partial.id)!;
      if (bounds.min.every((v, a) => v <= max[a] + 2 && bounds.max[a] >= min[a] - 2))
        this.rejectPartial();
    }
    if (!this.liveSelection?.size) return;
    for (const id of this.liveSelection) {
      const { bounds } = this.chunkAt(id)!;
      if (bounds.min.every((v, a) => v <= max[a] + 2 && bounds.max[a] >= min[a] - 2))
        this.rejectLiveChunk(id);
    }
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
      this.liveSelection?.clear();
      this.partial = undefined;
      this.localClay?.clear();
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
    this.localClay?.clear();
    this.editRevision++;
    if (bounds === null) return;
    if (bounds) this.rejectLiveSamples(bounds);
    else this.partial = undefined;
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
    this.rejectLiveSamples({ min: p, max: p });
    this.visitAffected({ min: p, max: p }, (id) => {
      if (signChanged || this.chunkAt(id)?.mixedSigns) this.enqueue(id);
    });
  }
  /** Coalesce identical chunk/gradient-halo coverage during a staged stamp patch.
   * A rebuild or any outside invalidation clears the cache, so later writes still
   * dirty geometry extracted between publication slices. Return the exclusive
   * end of identical X coverage for a synchronous run of the same sign change. */
  stampInvalidator(
    capture?: (id: number, previous?: BufferGeometry | null) => void,
    captured?: ReadonlySet<number>,
  ): (index: number, signChanged: boolean) => number {
    if (this.chunkSize < 4)
      return (index, signChanged) => {
        this.invalidateSample(index, signChanged);
        return index + 1;
      };
    const layout = this.layout,
      [nx, ny] = layout.dimensions,
      c = this.chunkSize,
      visited = new Set<number>();
    let revision = this.editRevision,
      spanStart = 0,
      spanEnd = 0,
      spanSign = false,
      rowStart = 0,
      rowEnd = 0,
      rowKey = 0,
      y = 0,
      z = 0,
      ly = 0,
      hy = 0,
      lz = 0,
      hz = 0;
    return (index, signChanged) => {
      if (this.layout !== layout || this.disposed)
        throw new Error("Stamp mesher changed during publication.");
      if (revision !== this.editRevision) {
        visited.clear();
        spanEnd = 0;
      }
      // Consecutive X samples usually share the same chunk and normal
      // neighbours. A pending snapshot still needs each individual rejection.
      const pending = this.liveSelection?.size || this.partial;
      if (!pending && index >= spanStart && index < spanEnd && spanSign === signChanged)
        return spanEnd;
      // Brush rows share the same Y/Z halo. Reuse it across all X spans,
      // even when the sign changes. Undo may also revisit rows out of order.
      if (index < rowStart || index >= rowEnd) {
        const row = Math.floor(index / nx);
        rowStart = row * nx;
        rowEnd = rowStart + nx;
        y = row % ny;
        z = Math.floor(row / ny);
        const ay = y + layout.origin[1],
          az = z + layout.origin[2];
        ly = Math.max(layout.min[1], Math.floor((ay - 2) / c));
        hy = Math.min(layout.max[1], Math.floor((ay + 1) / c));
        lz = Math.max(layout.min[2], Math.floor((az - 2) / c));
        hz = Math.min(layout.max[2], Math.floor((az + 1) / c));
        const cell = layout.size[0] * (ly - layout.min[1] + layout.size[1] * (lz - layout.min[2]));
        rowKey = (cell - layout.min[0]) * 16 + (hy > ly ? 4 : 0) + (hz > lz ? 8 : 0);
      }
      const x = index - rowStart;
      if (pending) {
        const point: Point = [x, y, z];
        this.rejectLiveSamples({ min: point, max: point });
      }
      const absoluteX = x + layout.origin[0],
        left = Math.floor((absoluteX - 2) / c),
        right = Math.floor((absoluteX + 1) / c),
        lx = Math.max(layout.min[0], left),
        hx = Math.min(layout.max[0], right),
        key = rowKey + lx * 16 + (hx > lx ? 2 : 0) + Number(signChanged);
      if (!visited.has(key)) {
        this.clearUndoRestore();
        this.editRevision++;
        for (let z = lz; z <= hz; z++)
          for (let y = ly; y <= hy; y++)
            for (let x = lx; x <= hx; x++) {
              const id = this.idAt(x, y, z);
              // Overlapping halos commonly revisit an already queued chunk.
              // Live/partial extraction still needs rejection, and a queue
              // predating this recorder need not have been captured yet.
              if (!pending && this.dirty.has(id) && (!capture || captured?.has(id))) continue;
              const chunk = this.chunkAt(id);
              if (signChanged || chunk?.mixedSigns) {
                capture?.(id, chunk?.geometry);
                this.enqueue(id);
              }
            }
        visited.add(key);
      }
      revision = this.editRevision;
      spanStart = index;
      spanSign = signChanged;
      // Stop before either floor changes, including at clipped signed edges.
      spanEnd =
        index + Math.min(nx - x, (left + 1) * c + 2 - absoluteX, (right + 1) * c - 1 - absoluteX);
      return pending ? index + 1 : spanEnd;
    };
  }
  private nextBrushChunk(
    focus: readonly Point3[],
    selected?: ReadonlySet<number>,
    preferTip = false,
  ): number {
    const queue = this.dirty.entries();
    let [first, queuedAt] = queue.next().value!;
    while (selected?.has(first)) [first, queuedAt] = queue.next().value!;
    // Keep insertion age on duplicate writes and service the oldest once it
    // has waited three 60 Hz frames. Release and staged operations use FIFO.
    if (!preferTip && performance.now() - queuedAt >= 50) return first;
    let closest = first,
      bestDistance = Infinity,
      bestVisible = false;
    const { origin } = this.layout;
    for (const id of this.dirty.keys()) {
      if (selected?.has(id)) continue;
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
  private *brushQueue(focus: readonly Point3[], liveTip: boolean): IterableIterator<number> {
    // Always honour the aged head first. If the time slice allows, give the
    // brush one nearby replacement even under a sustained FIFO backlog.
    let slot = 0;
    while (this.dirty.size) {
      yield this.nextBrushChunk(focus, undefined, liveTip && slot === 1);
      slot++;
    }
  }
  /** FIFO bounds for cooperative extraction and its normal stencil. */
  *pendingRegions(limit: number): IterableIterator<{ id: number; bounds: Bounds }> {
    for (const id of this.dirty.keys()) {
      if (limit-- <= 0) return;
      const chunk = this.chunkAt(id);
      if (chunk) yield { id, bounds: chunk.bounds };
    }
  }
  rebuildLiveChunks(
    maxChunks: number,
    maxMilliseconds: number,
    focus?: readonly Point3[],
    predictCost = false,
  ) {
    if (
      !(this.volume instanceof SparseSDFVolume) ||
      this.chunkSize !== 16 ||
      this.undoRestore ||
      !this.dirty.size
    )
      return this.rebuildChunks(maxChunks, maxMilliseconds, undefined, focus, predictCost);

    // Repeated mutations can keep invalidating the same snapshot. Use one
    // synchronous chunk when the superseded head reaches the age limit.
    const [oldest, queuedAt] = this.dirty.entries().next().value!;
    if (oldest === this.supersededOldest && performance.now() - queuedAt >= 50)
      return this.rebuildChunks(1, maxMilliseconds);

    const ready = liveMeshWorker.ready(this);
    const update = ready?.size
      ? this.rebuildChunks(maxChunks, maxMilliseconds, undefined, focus, predictCost, ready)
      : null;
    if (this.dirty.size) {
      const volume = this.volume;
      const status = liveMeshWorker.submit(this, () => {
        const count = Math.min(4, this.dirty.size, maxChunks);
        const selected = new Set<number>();
        const fifo = this.dirty.keys();
        for (let i = 0; i < count; i++)
          selected.add(focus?.length ? this.nextBrushChunk(focus, selected) : fifo.next().value!);
        const chunks = Array.from(selected, (id) =>
          snapshotMeshChunk(volume, id, this.chunkAt(id)!.bounds),
        );
        this.liveSelection = selected;
        return {
          selection: selected,
          request: {
            resolution: volume.resolution,
            extent: volume.extent,
            dimensions: volume.dimensions,
            latticeMin: volume.latticeMin,
            indexed: this.indexed,
            chunks,
          },
        };
      });
      if (status === "fallback" && !update)
        return this.rebuildChunks(maxChunks, maxMilliseconds, undefined, focus, predictCost);
    }
    return update;
  }

  rebuildChunks(
    maxChunks = Infinity,
    maxMilliseconds = Infinity,
    cached?: ReadonlyMap<number, BufferGeometry>,
    focus?: readonly Point3[],
    predictCost = false,
    prepared?: Map<number, LiveMeshRegion>,
    resumable = false,
    live = false,
  ): { updates: ChunkUpdate[]; stats: RebuildStats; triangles: number } | null {
    if (!(maxChunks > 0) || !(maxMilliseconds >= 0))
      throw new Error("Invalid meshing batch budget.");
    if (this.disposed) throw new Error("Mesher is disposed.");
    if (!this.dirty.size) return null;
    cached ??= this.undoRestore?.chunks;
    const local =
      live && !cached && !prepared && !resumable && !this.contiguousCells && this.chunkSize === 16
        ? this.localClay
        : undefined;
    if (!local) this.localClay?.clear();
    const sliced =
      resumable &&
      !cached &&
      !prepared &&
      !this.indexed &&
      !this.contiguousCells &&
      this.volume instanceof SparseSDFVolume &&
      this.chunkSize === 16 &&
      Number.isFinite(maxMilliseconds);
    if (!sliced) this.partial = undefined;
    this.editRevision++;
    const start = performance.now(),
      updates: ChunkUpdate[] = [],
      queue =
        prepared?.keys() ??
        (focus?.length && this.layout.sparse
          ? this.brushQueue(focus, live && this.indexed && maxChunks > 2)
          : this.dirty.keys());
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
      // Retain at most one unfinished chunk. A new higher-priority chunk
      // can replace it; once aged, the existing FIFO priority takes over.
      let completed: ReturnType<typeof extractRegion> | undefined;
      if (
        sliced &&
        this.volume instanceof SparseSDFVolume &&
        !(id === this.supersededOldest && performance.now() - this.dirty.get(id)! >= 50)
      ) {
        if (this.partial?.id !== id) {
          const { halo, samples } = snapshotMeshChunk(this.volume, id, chunk.bounds);
          this.partial = {
            id,
            z: chunk.bounds.min[2],
            read: meshSampleReader(halo, samples),
            positions: [],
            normals: [],
            mixedSigns: false,
          };
        }
        const partial = this.partial;
        // Preserve Z/Y/X cell order exactly. Each slab reads the same
        // immutable normal halo as a full chunk.
        do {
          const { min, max } = chunk.bounds;
          const slab = extractRegion(
            this.volume,
            {
              min: [min[0], min[1], partial.z],
              max: [max[0], max[1], partial.z + 1],
            },
            undefined,
            false,
            partial.read,
          );
          for (const value of slab.positions) partial.positions.push(value);
          for (const value of slab.normals) partial.normals.push(value);
          partial.mixedSigns ||= slab.mixedSigns;
          partial.z++;
        } while (partial.z < chunk.bounds.max[2] && performance.now() - start < maxMilliseconds);
        if (partial.z < chunk.bounds.max[2]) break;
        completed = partial;
        this.partial = undefined;
      }
      if (!completed && this.partial?.id === id) this.partial = undefined;
      const region =
        completed ??
        (local && this.volume instanceof SparseSDFVolume && this.halo
          ? local.extract(this.volume, id, chunk.bounds, chunk.geometry, this.halo, this.indexed)
          : prepared
            ? prepared.get(id)
            : previous || (cached && !this.halo)
              ? undefined
              : extractRegion(
                  this.volume,
                  chunk.bounds,
                  this.halo,
                  this.indexed && this.chunkSize === 16,
                  undefined,
                  this.contiguousCells,
                  undefined,
                  this.exportRefiner || this.exportSlots
                    ? { refine: this.exportRefiner, local: this.exportSlots }
                    : undefined,
                ));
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
        if (region?.positions instanceof Float32Array && region.normals instanceof Float32Array) {
          geometry = new BufferGeometry();
          geometry.setAttribute("position", new BufferAttribute(region.positions, 3));
          geometry.setAttribute("normal", new BufferAttribute(region.normals, 3));
          setChunkBounds(geometry, region.positions);
        } else geometry = geometryFromRegions(region ? [region] : [], true);
        if (region?.indices?.length) {
          // A 16³ chunk has fewer than 7 × 17³ distinct tetrahedral edges.
          geometry.setIndex(
            new BufferAttribute(
              region.indices instanceof Uint16Array
                ? region.indices
                : Uint16Array.from(region.indices),
              1,
            ),
          );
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
          this.ownedBytes -= this.charged.get(chunk.geometry)!;
          chunk.geometry.dispose();
        }
      }
      if (this.layout.sparse && !chunk.mixedSigns && !geometry.getAttribute("position").count)
        this.layout.sparse.delete(id);
      else {
        chunk.geometry = geometry;
        const size = this.bytes(geometry);
        this.charged.set(geometry, size);
        this.ownedBytes += size;
      }
      updates.push({ id, bounds: chunk.bounds, geometry });
      this.liveSelection?.delete(id);
      if (this.supersededOldest === id) this.supersededOldest = undefined;
      prepared?.delete(id);
      this.dirty.delete(id);
      if (predictCost) {
        const cost = performance.now() - chunkStart;
        const previousCost = this.chunkCosts.get(chunk) ?? cost;
        this.chunkCosts.set(chunk, Math.max(cost, previousCost * 0.7 + cost * 0.3));
      }
      if (updates.length >= maxChunks || performance.now() - start >= maxMilliseconds) break;
    }
    if (!this.dirty.size) {
      this.clearUndoRestore();
      liveMeshWorker.discard(this);
    }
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
      const size = source.charged.get(g)!;
      this.charged.set(g, size);
      adoptedBytes += size;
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
    liveMeshWorker.discard(this);
    if (this.disposed) return;
    this.disposed = true;
    this.localClay = undefined;
    this.partial = undefined;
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
