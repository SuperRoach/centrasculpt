import { PackedSdfPage, type PackedSdfPageData, preparePageCellReader } from "./packed-sdf-page";
import {
  type Bounds,
  type DenseLatticeLayout,
  LatticeVolume,
  type Point3,
  type VoxelChangeListener,
} from "./sdf";
import type { Vec3 } from "./transform";

export const SDF_PAGE_SAMPLES = 8 ** 3;
export const SDF_PAGE_MEMORY = SDF_PAGE_SAMPLES * 4 + 96;
export const MAX_SDF_PAGES = 192 ** 3 / SDF_PAGE_SAMPLES;
export const MAX_SPARSE_AXIS = 1153;
const KEY_BASE = 4096;
const KEY_BIAS = KEY_BASE / 2;
export type ResidentPage = Float32Array | PackedSdfPage;
export type SparseGrowthPurpose = "clay" | "move";
function pageValue(page: ResidentPage, offset: number): number {
  return page instanceof Float32Array ? page[offset] : page.read(offset);
}
function rawPage(page: ResidentPage): Float32Array {
  return page instanceof Float32Array ? page : page.decode();
}
export type SparsePageSnapshot<Page = Float32Array> = {
  defaultValue: number;
  pages: Map<number, Page>;
};

export function highSparsePageOccupancy(count: number, origin: Vec3, dimensions: Vec3): boolean {
  const capacity = dimensions.reduce(
    (total, size, axis) => total * (((origin[axis] + size - 1) >> 3) - (origin[axis] >> 3) + 1),
    1,
  );
  return count >= capacity * 0.75;
}

export function sparsePageId(x: number, y: number, z: number): number {
  return x + KEY_BIAS + KEY_BASE * (y + KEY_BIAS + KEY_BASE * (z + KEY_BIAS));
}
export function sparsePageCoordinates(id: number): Vec3 {
  return [
    (id % KEY_BASE) - KEY_BIAS,
    (Math.floor(id / KEY_BASE) % KEY_BASE) - KEY_BIAS,
    Math.floor(id / KEY_BASE ** 2) - KEY_BIAS,
  ];
}
export type SparsePageState =
  | "implicit"
  | "resident-clean"
  | "resident-dirty"
  | "loading"
  | "evicted";

// A retired source can still be read or edited by a retained reference.
// Sharing lasts until either volume first writes a different value.
const sharedGrowthPages = new WeakSet<Float32Array>();
const MAX_BRUSH_SAMPLES = 2 * 1024 ** 2;

/** Exact resident storage. Implicit pages may be reclaimed once replay and readers release them. */
export class SparseSDFVolume extends LatticeVolume {
  protected override readonly yieldDuringBrushPublication = false;
  protected override readonly extendSurfaceAddDistances = true;
  // A negative-axis growth shifts local indices but must not round old gradient fractions differently.
  protected override readonly normalsUseAbsoluteLattice = true;
  admitAllocation?: (bytes: number) => void;
  pageHistory?: { readonly pagePinRevision: number; pinsPage(bounds: Bounds): boolean };
  private readers = 0;
  private reclaimCandidates = new Set<number>();
  private historyPinned = new Set<number>();
  private reclaimRevision = -1;
  private scratch = new Float32Array(0);
  private readonly fastClay =
    this.constructor === SparseSDFVolume &&
    new URLSearchParams(globalThis.location?.search).get("fastClay") !== "0";
  private readonly pages = new Map<number, ResidentPage>();
  private packedSavings = 0;
  private pageRevision = 0;
  private sampledPageId = -1;
  private sampledPage?: ResidentPage;
  private pageMapChanged(): void {
    this.pageRevision++;
    // Release a cached page immediately on reclamation and forget cached misses
    // when new pages become resident. Value-only writes keep the same array.
    this.sampledPageId = -1;
    this.sampledPage = undefined;
  }
  private readonly generations = new Map<number, number>();
  private lastWrittenPage = -1;
  // A contiguous run typically writes several samples to the same page.
  // Only its last generation survives. Flush before any observer reads or
  // mutates the map, including callbacks in the middle of a brush pass.
  private get dirtyPages(): Map<number, number> {
    if (this.lastWrittenPage !== -1) {
      this.generations.set(this.lastWrittenPage, this.writeRevision);
      this.lastWrittenPage = -1;
    }
    return this.generations;
  }
  private readonly nonresident = new Map<number, { negative: boolean; loading: boolean }>();
  private readonly leases = new Map<number, number>();
  private durable?: Set<number>;
  private writeRevision = 0;
  private growthSource?: { volume: SparseSDFVolume; revision: number };
  private readonly origin: Vec3;
  private readonly sparseShape: Vec3;
  readonly defaultValue: number;
  constructor(
    resolution: number,
    extent = 1.6,
    private readonly maxPages = MAX_SDF_PAGES,
    layout?: DenseLatticeLayout,
    snapshot?: SparsePageSnapshot<ResidentPage>,
  ) {
    if (layout && !layout.latticeMin.every((n) => n >= -MAX_SPARSE_AXIS))
      throw new Error("Sparse lattice origin exceeds the coordinate limit.");
    super(resolution, extent, false, layout, false, {
      axis: MAX_SPARSE_AXIS,
      samples: MAX_SPARSE_AXIS ** 3,
    });
    this.origin = this.latticeMin;
    this.sparseShape = this.dimensions;
    this.defaultValue = snapshot?.defaultValue ?? Math.fround(extent * 4);
    if (
      !Number.isSafeInteger(maxPages) ||
      maxPages < 0 ||
      maxPages > MAX_SDF_PAGES ||
      (snapshot && snapshot.pages.size > maxPages)
    )
      throw new Error("Invalid sparse page budget.");
    if (
      !Number.isFinite(this.defaultValue) ||
      this.defaultValue <= 0 ||
      this.defaultValue !== Math.fround(extent * 4)
    )
      throw new Error("Invalid sparse default field value.");
    if (snapshot)
      for (const [id, page] of snapshot.pages) {
        this.pages.set(id, page);
        if (page instanceof PackedSdfPage)
          this.packedSavings += SDF_PAGE_SAMPLES * 4 - page.byteLength;
        else if (page.every((value) => value === this.defaultValue)) this.reclaimCandidates.add(id);
      }
  }
  override reset(record?: VoxelChangeListener, pagesReserved?: () => void): void {
    this.assertAllResident();
    const radius = this.starterSphereRadius,
      // Surface interpolation and central differences stay inside this band.
      // Keep the initial outer faces implicit so Clay can grow the lattice.
      reach = radius + 4 * this.step,
      lower = this.origin.map((origin) =>
        Math.max(1, Math.ceil((this.extent - reach) / this.step - origin)),
      ),
      upper = this.origin.map((origin, a) =>
        Math.min(this.sparseShape[a] - 2, Math.floor((this.extent + reach) / this.step - origin)),
      ),
      keys = new Set<number>();
    for (let z = lower[2]; z <= upper[2]; z = this.pageEnd(z, 2) + 1)
      for (let y = lower[1]; y <= upper[1]; y = this.pageEnd(y, 1) + 1)
        for (let x = lower[0]; x <= upper[0]; x = this.pageEnd(x, 0) + 1) {
          const key = this.key(x, y, z);
          if (this.samplePage(key)) continue;
          const { min, max } = this.pageBounds(key);
          if (
            Math.hypot(
              ...min.map((lo, a) =>
                Math.max(0, this.coordinate(lo, a), -this.coordinate(max[a], a)),
              ),
            ) <= reach
          )
            keys.add(key);
        }
    this.allocatePages(keys);
    pagesReserved?.();
    for (const key of this.pages.keys()) {
      const { min, max } = this.pageBounds(key);
      for (let z = min[2]; z <= max[2]; z++)
        for (let y = min[1]; y <= max[1]; y++)
          for (let x = min[0]; x <= max[0]; x++) {
            const distance = Math.hypot(
              this.coordinate(x, 0),
              this.coordinate(y, 1),
              this.coordinate(z, 2),
            );
            const value =
              x >= lower[0] &&
              y >= lower[1] &&
              z >= lower[2] &&
              x <= upper[0] &&
              y <= upper[1] &&
              z <= upper[2] &&
              distance <= reach
                ? Math.fround(distance - radius)
                : this.defaultValue;
            const before = this.readSample(x, y, z);
            if (before === value) continue;
            record?.(this.index(x, y, z), before, value);
            this.writeSample(x, y, z, value);
          }
    }
    if (!record) this.reclaimImplicitPages(keys.size);
  }
  /** Detached exact copy with the original signed page IDs. */
  copyResident(): SparseSDFVolume {
    this.assertAllResident();
    const pages = new Map<number, Float32Array>();
    for (const [id, page] of this.pages) pages.set(id, this.clonePage(page));
    return this.detachedCopy(pages);
  }
  async copyResidentAsync(afterBatch: () => Promise<void>): Promise<SparseSDFVolume> {
    this.assertAllResident();
    const pages = new Map<number, Float32Array>(),
      release = this.pinResidentPages(),
      revision = this.writeRevision;
    try {
      for (const [id, page] of this.pages) {
        pages.set(id, this.clonePage(page));
        if (pages.size % 128 === 0) {
          await afterBatch();
          if (this.writeRevision !== revision)
            throw new Error("Sparse source changed during copy.");
        }
      }
      return this.detachedCopy(pages);
    } finally {
      release();
    }
  }
  private clonePage(page: ResidentPage): Float32Array {
    return page instanceof Float32Array ? page.slice() : page.decode();
  }
  private detachedCopy(pages: Map<number, Float32Array>): SparseSDFVolume {
    return new SparseSDFVolume(
      this.resolution,
      this.extent,
      this.maxPages,
      { dimensions: this.sparseShape, latticeMin: this.origin },
      { defaultValue: this.defaultValue, pages },
    );
  }
  /** Borrowed resident pages. Callers transfer ownership only from detached worker volumes. */
  *residentPages(include?: (id: number) => boolean): IterableIterator<[number, Float32Array]> {
    this.assertAllResident();
    for (const [id, page] of this.pages) if (!include || include(id)) yield [id, rawPage(page)];
  }
  *transferPages(): IterableIterator<[number, Float32Array | PackedSdfPageData]> {
    this.assertAllResident();
    for (const [id, page] of this.pages)
      yield [id, page instanceof PackedSdfPage ? page.transferData() : page];
  }
  pageState(id: number): SparsePageState {
    const missing = this.nonresident.get(id);
    if (missing) return missing.loading ? "loading" : "evicted";
    if (!this.pages.has(id)) return "implicit";
    return this.dirtyPages.has(id) ? "resident-dirty" : "resident-clean";
  }
  enablePaging(entries: ReadonlyMap<number, { negative: boolean }>): void {
    if (this.durable || this.packedSavings || this.pages.size + entries.size > this.maxPages)
      throw new Error("Invalid sparse paging directory.");
    for (const id of entries.keys()) {
      const { min, max } = this.pageBounds(id);
      if (this.pages.has(id) || min.some((n, a) => n > max[a]))
        throw new Error("Invalid sparse paging address.");
    }
    this.durable = new Set(entries.keys());
    for (const [id, { negative }] of entries)
      this.nonresident.set(id, { negative, loading: false });
    this.pageMapChanged();
  }
  *pageIds(): IterableIterator<number> {
    yield* this.pages.keys();
    yield* this.nonresident.keys();
  }
  *pageIdsInBounds({ min, max }: Bounds, halo = 0): IterableIterator<number> {
    const lo = min.map((n) => Math.max(0, n - halo));
    const hi = max.map((n, a) => Math.min(this.sparseShape[a] - 1, n + halo));
    for (let z = lo[2]; z <= hi[2]; z = this.pageEnd(z, 2) + 1)
      for (let y = lo[1]; y <= hi[1]; y = this.pageEnd(y, 1) + 1)
        for (let x = lo[0]; x <= hi[0]; x = this.pageEnd(x, 0) + 1) yield this.key(x, y, z);
  }
  pinPages(ids: readonly number[]): () => void {
    for (const id of ids) this.leases.set(id, (this.leases.get(id) ?? 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      for (const id of ids) {
        const count = this.leases.get(id) ?? 0;
        if (count <= 1) this.leases.delete(id);
        else this.leases.set(id, count - 1);
      }
    };
  }
  pageGeneration(id: number): number | undefined {
    return this.pages.has(id) ? (this.dirtyPages.get(id) ?? 0) : undefined;
  }
  markPageSaved(id: number, generation: number): void {
    if (this.pages.has(id)) this.durable?.add(id);
    if (this.dirtyPages.get(id) === generation) this.dirtyPages.delete(id);
  }
  copyPage(id: number): Float32Array {
    const page = this.pages.get(id);
    if (!page) throw new Error("Sparse page is not resident.");
    return this.clonePage(page);
  }
  setPageLoading(id: number, loading: boolean): void {
    const entry = this.nonresident.get(id);
    if (!entry) throw new Error("Sparse page has no durable record.");
    entry.loading = loading;
  }
  rehydratePage(id: number, page: Float32Array): void {
    if (!this.nonresident.get(id)?.loading || page.length !== SDF_PAGE_SAMPLES)
      throw new Error("Unexpected sparse page load.");
    this.admitAllocation?.(SDF_PAGE_MEMORY);
    this.nonresident.delete(id);
    this.pages.set(id, page);
    this.pageMapChanged();
  }
  evictPage(id: number): boolean {
    const page = this.pages.get(id);
    if (!page || !this.durable?.has(id) || this.dirtyPages.has(id) || this.isPagePinned(id))
      return false;
    this.nonresident.set(id, {
      negative: page instanceof PackedSdfPage ? page.negative : page.some((v) => v < 0),
      loading: false,
    });
    this.pages.delete(id);
    this.pageMapChanged();
    return true;
  }
  /** Drop speculative capacity allocated by a cancelled local edit. */
  discardNewImplicitPages(ids: readonly number[]): void {
    let removed = false;
    for (const id of ids) {
      const values = this.pages.get(id);
      if (
        !values ||
        this.durable?.has(id) ||
        this.isPagePinned(id) ||
        !rawPage(values).every((value) => value === this.defaultValue)
      )
        continue;
      this.pages.delete(id);
      this.dirtyPages.delete(id);
      this.reclaimCandidates.delete(id);
      removed = true;
    }
    if (removed) this.pageMapChanged();
  }
  private assertAllResident(): void {
    if (this.nonresident.size)
      throw new Error("This operation requires a complete sparse snapshot.");
  }
  private samplePage(id: number): ResidentPage | undefined {
    const page = this.pages.get(id);
    if (!page && this.nonresident.has(id))
      throw new Error("Sparse page is unavailable. Prefetch the operation footprint.");
    return page;
  }
  /** Native records can stream samples in signed address order. */
  *orderedResidentPages(): IterableIterator<[number, Float32Array]> {
    this.assertAllResident();
    for (const [id, page] of [...this.pages].sort((a, b) => a[0] - b[0])) yield [id, rawPage(page)];
  }
  /** A borrowed snapshot may span yields. A detached copy owns independent pages. */
  pinResidentPages(): () => void {
    this.readers++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.readers--;
    };
  }
  get historyPinnedResidentBytes(): number {
    let count = 0;
    for (const id of this.pages.keys())
      if (this.pageHistory?.pinsPage(this.pageBounds(id))) count++;
    return count * SDF_PAGE_SAMPLES * Float32Array.BYTES_PER_ELEMENT;
  }
  isPagePinned(id: number): boolean {
    return (
      this.pages.has(id) &&
      (this.readers > 0 ||
        this.leases.has(id) ||
        (this.pageHistory?.pinsPage(this.pageBounds(id)) ?? false))
    );
  }
  /** Check only candidates; pages held by history are retried when that history changes. */
  reclaimImplicitPages(maxPages: number): number {
    if (this.durable || this.readers || this.growthSource) return 0;
    const revision = this.pageHistory?.pagePinRevision ?? -1;
    if (revision !== this.reclaimRevision) {
      for (const id of this.historyPinned) this.reclaimCandidates.add(id);
      this.historyPinned.clear();
      this.reclaimRevision = revision;
    }
    let removed = 0;
    for (const id of this.reclaimCandidates) {
      if (maxPages-- <= 0) break;
      this.reclaimCandidates.delete(id);
      const page = this.pages.get(id);
      if (!page || !rawPage(page).every((value) => value === this.defaultValue)) continue;
      if (this.isPagePinned(id)) {
        this.historyPinned.add(id);
        continue;
      }
      this.pages.delete(id);
      this.dirtyPages.delete(id);
      removed++;
    }
    if (removed) this.pageMapChanged();
    return removed;
  }
  private get hasHighPageOccupancy(): boolean {
    return highSparsePageOccupancy(this.pages.size, this.origin, this.sparseShape);
  }
  /** Compact highly occupied resident masters. Paging keeps its own raw page cache. */
  compactExactPages(mode: "hybrid" | "range" | "palette" = "hybrid"): void {
    if (this.durable || !this.hasHighPageOccupancy) return;
    for (const [id, page] of this.pages) {
      if (!(page instanceof Float32Array) || page.every((value) => value === this.defaultValue))
        continue;
      const packed = PackedSdfPage.encode(page, mode);
      if (packed === page) continue;
      this.pages.set(id, packed);
      this.packedSavings += page.byteLength - packed.byteLength;
    }
    this.pageMapChanged();
  }
  get pageMemoryBytes(): number {
    // Reserve full editable capacity so a write can promote a packed page
    // without introducing a refusal partway through edit publication.
    return this.pages.size * SDF_PAGE_MEMORY;
  }
  get packedPageMemoryBytes(): number {
    return this.pageMemoryBytes - this.packedSavings;
  }
  pageBounds(id: number): Bounds {
    const start = sparsePageCoordinates(id).map((p, a) => p * 8 - this.origin[a]);
    return {
      min: start.map((p) => Math.max(0, p)) as Vec3,
      max: start.map((p, a) => Math.min(p + 7, this.sparseShape[a] - 1)) as Vec3,
    };
  }
  private *negativePages() {
    for (const [id, page] of this.pages)
      if (page instanceof PackedSdfPage ? page.negative : page.some((v) => v < 0)) yield id;
    for (const [id, entry] of this.nonresident) if (entry.negative) yield id;
  }
  /** Conservative local bounds of all cells touching an interior sample.
   * Include interpolation across page boundaries, even for packed pages. */
  occupiedBounds() {
    const bounds = this.bounds;
    const min: Vec3 = [Infinity, Infinity, Infinity],
      max: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const id of this.negativePages()) {
      const page = this.pageBounds(id);
      for (let i = 0; i < 3; i++) {
        min[i] = Math.min(min[i], Math.max(bounds.min[i], this.coordinate(page.min[i] - 1, i)));
        max[i] = Math.max(max[i], Math.min(bounds.max[i], this.coordinate(page.max[i] + 1, i)));
      }
    }
    return Number.isFinite(min[0]) ? { min, max } : bounds;
  }
  /** Candidate cell blocks. Each intersecting cell belongs to exactly one block. */
  *surfaceBlocks(block: number): Generator<Vec3> {
    const seen = new Set<number>();
    for (const id of this.negativePages()) {
      const { min, max } = this.pageBounds(id);
      const lo = min.map((p, a) => Math.floor((Math.max(0, p - 1) + this.origin[a]) / block));
      const hi = max.map((p, a) =>
        Math.floor((Math.min(this.sparseShape[a] - 2, p) + this.origin[a]) / block),
      );
      for (let z = lo[2]; z <= hi[2]; z++)
        for (let y = lo[1]; y <= hi[1]; y++)
          for (let x = lo[0]; x <= hi[0]; x++) {
            const key = sparsePageId(x, y, z);
            if (seen.has(key)) continue;
            seen.add(key);
            yield [x, y, z];
          }
    }
  }
  /** Move reconstructs the displaced surface on a detached copy, with the same
   * saturated exterior as dense Move. Positive old samples stay exact and cannot
   * create a zero crossing with the new positive samples. Live Clay still
   * requires an implicit boundary for its incremental distance updates. */
  acceptsGrowthSample(value: number, purpose: SparseGrowthPurpose): boolean {
    return (
      value === this.defaultValue || (purpose === "move" && value > 0 && value < this.defaultValue)
    );
  }
  assertGrowthBoundary(layout: DenseLatticeLayout, purpose: SparseGrowthPurpose = "clay"): void {
    this.assertAllResident();
    const low = this.origin.map((v, a) => layout.latticeMin[a] < v);
    const high = this.origin.map(
      (v, a) => layout.latticeMin[a] + layout.dimensions[a] > v + this.sparseShape[a],
    );
    // Read only the 8×8 face of each intersecting page, including packed
    // pages. Absolute page coordinates survive signed lattice growth.
    const check = (page: ResidentPage, axis: number, sample: number) => {
      const fixed = (sample & 7) << (3 * axis),
        row = axis === 2 ? 8 : 64,
        stride = axis === 0 ? 8 : 1;
      for (let j = 0; j < 8; j++)
        for (let i = 0; i < 8; i++)
          if (!this.acceptsGrowthSample(pageValue(page, fixed + j * row + i * stride), purpose))
            throw new Error(
              purpose === "move"
                ? "Move cancelled because the layer edge is not clear. Your sculpture is unchanged."
                : "Sparse growth requires the expanding boundary to retain its default distance.",
            );
    };
    const last = this.origin.map((v, a) => v + this.sparseShape[a] - 1);
    for (const [id, page] of this.pages) {
      const p = sparsePageCoordinates(id);
      for (let a = 0; a < 3; a++) {
        if (low[a] && p[a] === this.origin[a] >> 3) check(page, a, this.origin[a]);
        if (high[a] && p[a] === last[a] >> 3) check(page, a, last[a]);
      }
    }
  }
  /** New capacity uses the exact implicit value. Absolute page addresses never move. */
  copyForGrowth(
    layout: DenseLatticeLayout,
    detachedPages?: Map<number, Float32Array>,
  ): SparseSDFVolume {
    if (this.durable) throw new Error("Paging does not support sparse lattice replacement.");
    const next = new SparseSDFVolume(
      this.resolution,
      this.extent,
      this.maxPages,
      layout,
      detachedPages ? { defaultValue: this.defaultValue, pages: detachedPages } : undefined,
    );
    if (!detachedPages) {
      this.assertAllResident();
      for (const [id, page] of this.pages) {
        if (page instanceof Float32Array) sharedGrowthPages.add(page);
        next.pages.set(id, page);
      }
      next.packedSavings = this.packedSavings;
      next.reclaimCandidates = new Set([...this.reclaimCandidates, ...this.historyPinned]);
    }
    for (const id of this.dirtyPages.keys()) next.dirtyPages.set(id, 0);

    next.growthSource = { volume: this, revision: this.writeRevision };
    return next;
  }
  assertGrowthFrom(source: SparseSDFVolume): Vec3 {
    if (source === this) return [0, 0, 0];
    const offset = source.origin.map((v, a) => v - this.origin[a]) as Vec3;
    if (
      this.growthSource?.volume !== source ||
      this.growthSource.revision !== source.writeRevision ||
      this.writeRevision !== 0 ||
      !offset.every((v, a) => v >= 0 && v + source.sparseShape[a] <= this.sparseShape[a])
    )
      throw new Error("Sparse growth copy is stale or would crop the original lattice.");
    return offset;
  }
  /** Break the staged source reference once the runtime has published the replacement. */
  finishGrowth(): void {
    this.growthSource = undefined;
  }
  get fieldRevision(): number {
    return this.writeRevision;
  }
  get pageLimit(): number {
    return this.maxPages;
  }
  get allocatedPages(): number {
    return this.pages.size + this.nonresident.size;
  }
  get residentBytes(): number {
    return this.pages.size * SDF_PAGE_SAMPLES * Float32Array.BYTES_PER_ELEMENT - this.packedSavings;
  }
  get scratchBytes(): number {
    return this.scratch.byteLength;
  }
  hasNonPositiveSample(): boolean {
    this.assertAllResident();
    for (const page of this.pages.values())
      if (page instanceof PackedSdfPage ? page.nonPositive : page.some((value) => value <= 0))
        return true;
    return false;
  }
  hasInterior(): boolean {
    for (const entry of this.nonresident.values()) if (entry.negative) return true;
    for (const page of this.pages.values())
      if (page instanceof PackedSdfPage ? page.negative : page.some((value) => value < 0))
        return true;
    return false;
  }
  private key(x: number, y: number, z: number): number {
    return sparsePageId(
      (x + this.origin[0]) >> 3,
      (y + this.origin[1]) >> 3,
      (z + this.origin[2]) >> 3,
    );
  }
  private offset(x: number, y: number, z: number): number {
    return (
      ((x + this.origin[0]) & 7) + 8 * (((y + this.origin[1]) & 7) + 8 * ((z + this.origin[2]) & 7))
    );
  }
  readSample(x: number, y: number, z: number): number {
    const id = this.key(x, y, z);
    if (id !== this.sampledPageId) {
      this.sampledPage = this.samplePage(id);
      this.sampledPageId = id;
    }
    return this.sampledPage ? pageValue(this.sampledPage, this.offset(x, y, z)) : this.defaultValue;
  }
  /** Check the erase footprint before reserving scratch or history. Skip
   * implicit spans while keeping read order for nonresident pages. */
  protected override hasMaterial(bounds: Bounds): boolean {
    if (!this.fastClay) return super.hasMaterial(bounds);
    const { min, max } = bounds;
    for (let z = min[2]; z <= max[2]; z++)
      for (let y = min[1]; y <= max[1]; y++)
        for (let x = min[0]; x <= max[0]; ) {
          const page = this.samplePage(this.key(x, y, z));
          const end = Math.min(max[0], this.pageEnd(x, 0));
          if (page && !(page instanceof PackedSdfPage && !page.nonPositive)) {
            const offset = this.offset(x, y, z);
            for (let i = offset; i <= offset + end - x; i++)
              if (pageValue(page, i) <= 0) return true;
          }
          x = end + 1;
        }
    return false;
  }
  /** Interpolation usually visits several samples in the same page. An empty
   * cached page must be looked up again if an edit made new pages resident. */
  prepareSampleReader(): (x: number, y: number, z: number) => number {
    let key = -1,
      page: ResidentPage | undefined,
      revision = this.pageRevision;
    return (x, y, z) => {
      const next = this.key(x, y, z);
      if (key !== next || revision !== this.pageRevision) {
        page = this.samplePage(next);
        key = next;
        revision = this.pageRevision;
      }
      return page ? pageValue(page, this.offset(x, y, z)) : this.defaultValue;
    };
  }
  prepareCellReader(read = this.prepareSampleReader()): ReturnType<typeof preparePageCellReader> {
    return preparePageCellReader(
      (x, y, z) => this.samplePage(sparsePageId(x, y, z)),
      read,
      this.origin,
      this.defaultValue,
    );
  }
  readVoxel(index: number): number {
    const [nx, ny] = this.sparseShape;
    return this.readSample(index % nx, Math.floor(index / nx) % ny, Math.floor(index / (nx * ny)));
  }
  writeVoxel(index: number, value: number): void {
    const [nx, ny] = this.sparseShape;
    this.writeSample(index % nx, Math.floor(index / nx) % ny, Math.floor(index / (nx * ny)), value);
  }
  protected writeSample(x: number, y: number, z: number, value: number): void {
    const key = this.key(x, y, z),
      next = Math.fround(value);
    let page = this.samplePage(key);
    if (!page && next === this.defaultValue) return;
    if (!page) {
      this.allocatePages(new Set([key]));
      page = this.pages.get(key);
    }
    const offset = this.offset(x, y, z);
    if (page && !Object.is(pageValue(page, offset), next)) {
      this.publishSample(key, this.writablePage(key, page), offset, next);
    }
  }
  private writablePage(key: number, page: ResidentPage): Float32Array {
    if (page instanceof PackedSdfPage) {
      const extra = SDF_PAGE_SAMPLES * 4 - page.byteLength;
      page = page.decode();
      this.packedSavings -= extra;
    } else if (sharedGrowthPages.has(page)) page = page.slice();
    else return page;
    this.pages.set(key, page);
    this.pageMapChanged();
    return page;
  }
  private publishSample(key: number, page: Float32Array, offset: number, next: number) {
    page[offset] = next;
    this.markWrites(key, 1, next === this.defaultValue);
  }
  private markWrites(key: number, count: number, implicit: boolean) {
    if (this.lastWrittenPage !== key) {
      if (this.lastWrittenPage !== -1)
        this.generations.set(this.lastWrittenPage, this.writeRevision);
      this.lastWrittenPage = key;
    }
    this.writeRevision += count;
    if (implicit && !this.historyPinned.has(key)) this.reclaimCandidates.add(key);
  }
  /** Copy only resident samples for a detached exact source. */
  captureSamples(): (x: number, y: number, z: number) => number {
    return this.captureExactSamples().read;
  }
  captureExactSamples(): {
    read: (x: number, y: number, z: number) => number;
    bytes: number;
    ownedBytes: number;
    readCell: ReturnType<typeof preparePageCellReader>;
  } {
    this.assertAllResident();
    const snapshot = this.detachedCopy(new Map());
    const compact = !this.durable && this.hasHighPageOccupancy;
    let ownedBytes = 0;
    for (const [id, page] of this.pages) {
      // Packed pages are immutable. Mutable pages must have independent buffers.
      const stored = compact && page instanceof Float32Array ? PackedSdfPage.encode(page) : page;
      snapshot.pages.set(id, stored instanceof Float32Array ? stored.slice() : stored);
      if (page instanceof Float32Array) ownedBytes += stored.byteLength;
      if (stored instanceof PackedSdfPage)
        snapshot.packedSavings += SDF_PAGE_SAMPLES * 4 - stored.byteLength;
    }
    const read = snapshot.prepareSampleReader();
    return {
      read,
      readCell: snapshot.prepareCellReader(read),
      bytes: snapshot.residentBytes,
      ownedBytes,
    };
  }
  /** Reserve only pages that receive changed Float32 samples. Keep them detached
   * until history admission succeeds, so refusal/cancellation leaves residency intact. */
  *preparePatchPages(
    indices: Uint32Array,
    maxBytes = Infinity,
  ): Generator<void, (() => void) | undefined> {
    if (this.durable) throw new Error("Paging does not support staged field replacement.");
    const [nx, ny] = this.sparseShape,
      keys = new Set<number>();
    for (let i = 0; i < indices.length; i++) {
      if (i && i % 8192 === 0) yield;
      const index = indices[i],
        key = this.key(index % nx, Math.floor(index / nx) % ny, Math.floor(index / (nx * ny)));
      if (!this.samplePage(key)) keys.add(key);
    }
    if (this.allocatedPages + keys.size > this.maxPages)
      throw new Error("Sparse sculpt page budget reached.");
    if (!keys.size) return;
    if (keys.size * SDF_PAGE_MEMORY > maxBytes)
      throw new Error("Sparse sculpt page staging exceeds the memory budget.");
    this.admitAllocation?.(keys.size * SDF_PAGE_MEMORY);
    const staged = new Map<number, Float32Array>();
    for (const key of keys) {
      if (staged.size && staged.size % 128 === 0) yield;
      staged.set(key, new Float32Array(SDF_PAGE_SAMPLES).fill(this.defaultValue));
    }
    return () => {
      for (const [key, page] of staged) {
        this.pages.set(key, page);
        this.dirtyPages.set(key, this.writeRevision);
        this.reclaimCandidates.add(key);
      }
      this.pageMapChanged();
    };
  }
  getDenseView(): undefined {
    return undefined;
  }
  protected brushScratch(samples: number): Float32Array {
    if (samples > MAX_BRUSH_SAMPLES)
      throw new Error(
        "Sparse brush footprint exceeds its scratch budget. Reduce the radius, shorten the stroke or turn off mirror.",
      );
    if (samples > this.scratch.length) {
      const allocation = 2 ** Math.ceil(Math.log2(samples));
      this.admitAllocation?.(allocation * 4);
      this.scratch = new Float32Array(allocation);
    }
    return this.scratch;
  }
  private pageEnd(sample: number, axis: number): number {
    const origin = this.origin[axis];
    return ((sample + origin) | 7) - origin;
  }
  /** Evaluate the full capsule box in the existing brush scratch. Keep the
   * exterior distances and Float32 rounding of brushSteps. */
  protected override applyFreeClay(
    bounds: Bounds,
    scratch: Float32Array,
    start: Point3,
    center: Point3,
    radius: number,
    add: boolean,
    depth: number,
    record?: VoxelChangeListener,
  ): Bounds | null | undefined {
    if (!this.fastClay || radius < 1e-120 || radius > 1e120) return undefined;
    this.gather(bounds, scratch);
    const { min, max } = bounds,
      x0 = min[0],
      x1 = max[0],
      y0 = min[1],
      y1 = max[1],
      z0 = min[2],
      z1 = max[2],
      { x: sx, y: sy, z: sz } = start,
      // A zero squared length also covers a displacement that underflows.
      ux = center.x - sx,
      uy = center.y - sy,
      uz = center.z - sz,
      squared = ux * ux + uy * uy + uz * uz,
      dx = squared ? ux : 0,
      dy = squared ? uy : 0,
      dz = squared ? uz : 0,
      direction = add ? 1 : -1,
      { step, extent } = this,
      [ox, oy, oz] = this.origin,
      [nx, ny] = this.sparseShape,
      band = step * 2,
      limit = this.defaultValue,
      // Use the same bulk history probe throughout broad strokes. Small
      // footprints and custom listeners retain scalar probes in row order.
      bulk =
        (x1 - x0 + 1) * (y1 - y0 + 1) * (z1 - z0 + 1) >= 16 ** 3 ? record?.clayRows : undefined,
      probe = bulk ? undefined : record;
    if (!Number.isFinite(squared)) return undefined;
    let at = 0,
      changed = false,
      additional = 0;
    // Keep the per-sample arithmetic in a small loop independent of page
    // allocation, history reservation and publication.
    const exactSample = (vx: number, vy: number, vz: number) => {
      const exact = (Math.hypot(vx, vy, vz) / radius - 1) * radius;
      return Math.fround(exact >= -band ? exact : -band + (exact + band) * depth);
    };
    // Share the row loop between the first sphere and later capsules.
    // Taps have zero displacement, so their dot product selects t = 0.
    const evaluateRow = (py: number, pz: number, at: number) => {
      const dotY = py * dy,
        dotZ = pz * dz;
      for (let x = x0; x <= x1; x++, at++) {
        const px = -extent + (x + ox) * step - sx;
        const dot = px * dx + dotY + dotZ,
          t = dot <= 0 ? 0 : dot >= squared ? 1 : dot / squared;
        const vx = px - t * dx,
          vy = py - t * dy,
          vz = pz - t * dz;
        const distance = Math.sqrt(vx * vx + vy * vy + vz * vz),
          signed = distance - radius,
          field = signed >= -band ? signed : -band + (signed + band) * depth,
          before = scratch[at];
        // Bound double rounding on the scale of the inputs, even at a
        // cancellation near the surface. The depth ramp has slope <= 1.
        // Use the original expression if either end can round differently.
        const error = (distance + radius + band) * 1e-12;
        let value = Math.fround(field - error);
        // Both operations take the lower field in their own sign.
        // Even the lowest possible rounded value cannot change this sample.
        const previous = before * direction;
        if (previous <= value && Math.abs(before) <= limit) {
          scratch[at] = Infinity;
          continue;
        }
        if (value !== Math.fround(field + error) || value === 0) {
          value = exactSample(vx, vy, vz);
        }
        const next = direction * Math.min(previous, value);
        scratch[at] = Math.max(-limit, Math.min(limit, next));
        if (scratch[at] !== before) {
          changed = true;
        } else scratch[at] = Infinity;
      }
    };
    for (let z = z0; z <= z1; z++) {
      const pz = -extent + (z + oz) * step - sz;
      for (let y = y0; y <= y1; y++) {
        const py = -extent + (y + oy) * step - sy,
          row = nx * (y + ny * z);
        evaluateRow(py, pz, at);
        if (probe) {
          for (let x = x0; x <= x1; x++) {
            if (scratch[at + x - x0] !== Infinity && probe.hasPendingSample?.(row + x) === false)
              additional++;
          }
        }
        at += x1 - x0 + 1;
      }
    }
    if (!changed) return null;
    if (bulk) additional = bulk.probeClay(bounds, scratch);
    record?.reservePendingSamples?.(additional);
    // Values are clamped to the finite Float32 field limit. Infinity marks
    // unchanged samples without a second scratch buffer or a page read.
    this.reserveWrites(bounds, scratch, Infinity);
    if (bulk) {
      // Internal recorders observe a complete span before its writes. Keep
      // only the current Y/Z page row's detached writable arrays. A column
      // can be reused across up to eight adjacent rows, including signed clips.
      const width = x1 - x0 + 1,
        first = (x0 + ox) >> 3;
      const pages: (Float32Array | undefined)[] = new Array(((x1 + ox) >> 3) - first + 1);
      let last = -1;
      const publish = (y: number, z: number, at: number) => {
        const row = nx * (y + ny * z) - at + x0,
          pageRow = sparsePageId(0, (y + oy) >> 3, (z + oz) >> 3),
          pageOffset = 8 * ((y + oy) & 7) + 64 * ((z + oz) & 7),
          xOffset = x0 + ox - at,
          stop = at + width;
        if (pageRow !== last) {
          pages.fill(undefined);
          last = pageRow;
        }
        while (at < stop) {
          while (at < stop && scratch[at] === Infinity) at++;
          if (at === stop) break;
          const x = xOffset + at,
            column = x >> 3,
            key = pageRow + column,
            count = Math.min(stop - at, 8 - (x & 7)),
            offset = pageOffset + (x & 7);
          let target = pages[column - first];
          if (!target) {
            const page = this.samplePage(key);
            if (!page) {
              at += count;
              continue;
            }
            target = pages[column - first] = this.writablePage(key, page);
          }
          bulk.recordClayRow(row + at, target, offset, scratch, at, count);
          // Leading unchanged samples were skipped above. Holes can still
          // occur later in the span and must never be published.
          let writes = 1,
            implicit = scratch[at] === limit;
          target[offset] = scratch[at];
          for (let i = 1; i < count; i++) {
            const next = scratch[at + i];
            if (next === Infinity) continue;
            target[offset + i] = next;
            writes++;
            if (next === limit) implicit = true;
          }
          this.markWrites(key, writes, implicit);
          at += count;
        }
      };
      at = 0;
      for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++, at += width) publish(y, z, at);
      return bounds;
    }
    // Ordinary callbacks can observe intermediate generations or throw.
    // Keep per-sample publication and detach only after the first callback.
    const publishRow = (y: number, z: number, at: number) => {
      // The fixed Y/Z portion of a page address is shared by every
      // changed X run, including the clipped runs on either side.
      const row = nx * (y + ny * z),
        pageRow = sparsePageId(0, (y + oy) >> 3, (z + oz) >> 3);
      for (let x = x0; x <= x1; ) {
        while (x <= x1 && scratch[at] === Infinity) {
          x++;
          at++;
        }
        if (x > x1) break;
        const absoluteX = x + ox,
          key = pageRow + (absoluteX >> 3),
          page = this.samplePage(key),
          end = Math.min(x + 7 - (absoluteX & 7), x1);
        if (!page) {
          at += end - x + 1;
          x = end + 1;
          continue;
        }
        let writable: Float32Array | undefined;
        for (let offset = this.offset(x, y, z); x <= end; x++, at++, offset++) {
          const next = scratch[at];
          if (next !== Infinity) {
            const before = pageValue(page, offset);
            record?.(row + x, before, next);
            writable ??= this.writablePage(key, page);
            this.publishSample(key, writable, offset, next);
          }
        }
      }
    };
    at = 0;
    for (let z = z0; z <= z1; z++)
      for (let y = y0; y <= y1; y++, at += x1 - x0 + 1) publishRow(y, z, at);
    return bounds;
  }
  protected reserveWrites(bounds: Bounds, values?: Float32Array, unchanged?: number): void {
    const keys = new Set<number>();
    const { min, max } = bounds;
    const width = max[0] - min[0] + 1,
      height = max[1] - min[1] + 1;
    for (let z = min[2]; z <= max[2]; z = this.pageEnd(z, 2) + 1)
      for (let y = min[1]; y <= max[1]; y = this.pageEnd(y, 1) + 1)
        for (let x = min[0]; x <= max[0]; x = this.pageEnd(x, 0) + 1) {
          const key = this.key(x, y, z);
          if (this.samplePage(key)) continue;
          if (!values) {
            keys.add(key);
            continue;
          }
          page: for (let pz = z; pz <= Math.min(this.pageEnd(z, 2), max[2]); pz++)
            for (let py = y; py <= Math.min(this.pageEnd(y, 1), max[1]); py++)
              for (let px = x; px <= Math.min(this.pageEnd(x, 0), max[0]); px++) {
                const value = values[px - min[0] + width * (py - min[1] + height * (pz - min[2]))];
                if (value !== this.defaultValue && value !== unchanged) {
                  keys.add(key);
                  break page;
                }
              }
        }
    this.allocatePages(keys);
  }
  private allocatePages(keys: Set<number>): void {
    if (this.allocatedPages + keys.size > this.maxPages)
      throw new Error("Sparse sculpt page budget reached.");
    for (const key of keys) this.samplePage(key);
    if (keys.size) this.admitAllocation?.(keys.size * SDF_PAGE_MEMORY);
    const staged = Array.from(
      keys,
      (key) => [key, new Float32Array(SDF_PAGE_SAMPLES).fill(this.defaultValue)] as const,
    );
    for (const [key, page] of staged) {
      this.pages.set(key, page);
      this.dirtyPages.set(key, this.writeRevision);
      this.reclaimCandidates.add(key);
    }
    if (staged.length) this.pageMapChanged();
  }
  /** Gather one page intersection at a time, keeping the output X-major. */
  gather(bounds: Bounds, target: Float32Array): void {
    const [x0, y0, z0] = bounds.min,
      [x1, y1, z1] = bounds.max;
    const width = x1 - x0 + 1,
      plane = width * (y1 - y0 + 1);
    target.fill(this.defaultValue, 0, plane * (z1 - z0 + 1));
    for (let z = z0; z <= z1; z = this.pageEnd(z, 2) + 1)
      for (let y = y0; y <= y1; y = this.pageEnd(y, 1) + 1)
        for (let x = x0; x <= x1; x = this.pageEnd(x, 0) + 1) {
          const stored = this.samplePage(this.key(x, y, z));
          if (!stored) continue;
          const page = rawPage(stored);
          const endZ = Math.min(this.pageEnd(z, 2), z1),
            endY = Math.min(this.pageEnd(y, 1), y1),
            length = Math.min(this.pageEnd(x, 0), x1) - x + 1;
          // A page's X spans are contiguous. Advance by fixed strides even
          // when the footprint clips the first or last row of the page.
          let source = this.offset(x, y, z),
            destination = x - x0 + width * (y - y0) + plane * (z - z0);
          for (let pz = z; pz <= endZ; pz++, source += 64, destination += plane) {
            let from = source,
              to = destination;
            for (let py = y; py <= endY; py++, from += 8, to += width) {
              if (length === 8) {
                target[to] = page[from];
                target[to + 1] = page[from + 1];
                target[to + 2] = page[from + 2];
                target[to + 3] = page[from + 3];
                target[to + 4] = page[from + 4];
                target[to + 5] = page[from + 5];
                target[to + 6] = page[from + 6];
                target[to + 7] = page[from + 7];
              } else for (let i = 0; i < length; i++) target[to + i] = page[from + i];
            }
          }
        }
  }
}
