import type { Bounds } from "./sdf";
import type {
  PageCheckpoint,
  PageLibraryBinding,
  PageRecord,
  PageScope,
  PageStorage,
} from "./sparse-page-checkpoint";
import {
  SDF_PAGE_MEMORY,
  SDF_PAGE_SAMPLES,
  type SparsePageSnapshot,
  type SparseSDFVolume,
} from "./sparse-sdf";

const payloadBytes = SDF_PAGE_SAMPLES * 4;
const readBatch = 16;

export class SparsePageCache {
  private readonly scope: PageScope;
  private readonly records = new Map<number, PageRecord>();
  private readonly recency = new Map<number, true>();
  private readonly warm = new Set<number>();
  private readonly loading = new Map<number, Promise<void>>();
  private token?: string;
  private library?: PageLibraryBinding;
  private saving = false;
  private transient = 0;
  onMemoryChange?: (transientBytes: number) => void;
  private readonly stats = {
    hits: 0,
    prefetchRequests: 0,
    misses: 0,
    evictions: 0,
    prefetchMs: 0,
    peakPrefetchMs: 0,
    peakResidentBytes: 0,
    peakTransientBytes: 0,
  };

  constructor(
    readonly volume: SparseSDFVolume,
    ids: Pick<PageScope, "projectId" | "layerId">,
    readonly targetPages: number,
    private readonly storage?: PageStorage,
    checkpoint?: PageCheckpoint,
    readonly warmPages = 0,
  ) {
    this.scope = {
      ...ids,
      latticeMin: volume.latticeMin,
      dimensions: volume.dimensions,
      defaultValue: volume.defaultValue,
    };
    if (storage) {
      this.install(checkpoint);
      volume.enablePaging(this.records);
    }
    this.measure();
  }

  private install(checkpoint?: PageCheckpoint): void {
    this.token = checkpoint?.token;
    this.library = checkpoint?.library;
    for (const record of checkpoint?.records ?? []) {
      this.records.set(record.id, record);
      if (this.volume.pageGeneration(record.id) !== undefined) this.touch(record.id);
    }
  }

  private touch(id: number): void {
    this.recency.delete(id);
    this.recency.set(id, true);
  }

  private measure(): void {
    this.onMemoryChange?.(this.transient);
    this.stats.peakResidentBytes = Math.max(
      this.stats.peakResidentBytes,
      this.volume.residentBytes,
    );
    this.stats.peakTransientBytes = Math.max(this.stats.peakTransientBytes, this.transient);
  }

  get metrics() {
    this.measure();
    return {
      ...this.stats,
      residentBytes: this.volume.residentBytes,
      transientBytes: this.transient,
      warmBytes: this.warm.size * payloadBytes,
      knownPages: this.volume.allocatedPages,
      evictedPages: this.volume.allocatedPages - this.volume.residentBytes / payloadBytes,
    };
  }

  /** Replace the warm reserve with the nearest resident pages in the last
   * successful operation's footprint. The reserve never faults pages in. */
  remember(bounds: Bounds, halo: number): void {
    if (!this.storage || !this.warmPages) return;
    const centre = bounds.min.map((value, a) => (value + bounds.max[a]) / 2);
    const nearest: { id: number; distance: number }[] = [];
    for (const id of this.volume.pageIdsInBounds(bounds, halo)) {
      if (this.volume.pageGeneration(id) === undefined) continue;
      const { min, max } = this.volume.pageBounds(id);
      const distance = centre.reduce(
        (sum, v, a) => sum + Math.max(min[a] - v, v - max[a], 0) ** 2,
        0,
      );
      nearest.push({ id, distance });
    }
    nearest.sort((a, b) => a.distance - b.distance || a.id - b.id);
    this.warm.clear();
    for (const { id } of nearest.slice(0, this.warmPages)) this.warm.add(id);
  }

  trim(): void {
    this.measure();
    for (const id of this.recency.keys()) {
      if (this.volume.residentBytes <= (this.targetPages + this.warm.size) * payloadBytes) break;
      if (this.warm.has(id) || !this.volume.evictPage(id)) continue;
      this.recency.delete(id);
      this.stats.evictions++;
    }
  }

  private fetch(ids: number[]): Promise<void> {
    const storage = this.storage;
    const records = ids.map((id) => {
      const record = this.records.get(id);
      if (!record) throw new Error("Missing durable sparse page record.");
      return record;
    });
    if (!storage) throw new Error("Sparse page storage unavailable.");
    const bytes = ids.length * payloadBytes;
    for (const id of ids) this.volume.setPageLoading(id, true);
    this.stats.prefetchRequests++;
    this.transient += bytes;
    this.measure();
    const load = Promise.resolve()
      .then(() => storage.read(this.scope, records))
      .then((pages) => {
        if (pages.length !== ids.length) throw new Error("Incomplete sparse page batch.");
        ids.forEach((id, index) => {
          this.volume.rehydratePage(id, pages[index]);
          this.touch(id);
        });
      })
      .finally(() => {
        for (const id of ids) {
          this.loading.delete(id);
          if (this.volume.pageState(id) === "loading") this.volume.setPageLoading(id, false);
        }
        this.transient -= bytes;
        this.measure();
      });
    for (const id of ids) this.loading.set(id, load);
    return load;
  }

  prefetch(bounds: Bounds, halo: number, signal?: AbortSignal): Promise<() => void> {
    return this.prefetchRegions([bounds], halo, signal);
  }

  async prefetchRegions(bounds: Bounds[], halo: number, signal?: AbortSignal): Promise<() => void> {
    signal?.throwIfAborted();
    const start = performance.now();
    const ids = [
      ...new Set(bounds.flatMap((region) => [...this.volume.pageIdsInBounds(region, halo)])),
    ];
    const release = this.volume.pinPages(ids);
    try {
      for (let i = 0; i < ids.length; i += readBatch) {
        signal?.throwIfAborted();
        const pending = new Set<Promise<void>>();
        const missing: number[] = [];
        for (const id of ids.slice(i, i + readBatch)) {
          const state = this.volume.pageState(id);
          if (state === "implicit") continue;
          if (state === "loading" || state === "evicted") {
            this.stats.misses++;
            const active = this.loading.get(id);
            if (active) pending.add(active);
            else missing.push(id);
          } else {
            this.stats.hits++;
            if (this.records.has(id)) this.touch(id);
          }
        }
        if (missing.length) pending.add(this.fetch(missing));
        const results = await Promise.allSettled(pending);
        for (const result of results) if (result.status === "rejected") throw result.reason;
      }
      signal?.throwIfAborted();
      this.trim();
      return () => {
        release();
        this.trim();
      };
    } catch (error) {
      release();
      this.trim();
      throw error;
    } finally {
      const elapsed = performance.now() - start;
      this.stats.prefetchMs += elapsed;
      this.stats.peakPrefetchMs = Math.max(this.stats.peakPrefetchMs, elapsed);
    }
  }

  /** Copy resident pages while pinned. Read evicted pages into the detached
   * snapshot without filling the live cache. A concurrent edit invalidates it. */
  async snapshot(maxBytes: number, signal?: AbortSignal): Promise<SparsePageSnapshot> {
    if (this.volume.allocatedPages * SDF_PAGE_MEMORY > maxBytes)
      throw new Error("Sparse snapshot exceeds the staging budget.");
    const revision = this.volume.fieldRevision;
    const ids = [...this.volume.pageIds()].sort((a, b) => a - b);
    const release = this.volume.pinPages(ids);
    const pages = new Map<number, Float32Array>();
    const missing: PageRecord[] = [];
    const bytes = ids.length * payloadBytes;
    this.transient += bytes;
    this.measure();
    try {
      signal?.throwIfAborted();
      for (const id of ids) {
        if (this.volume.pageGeneration(id) !== undefined) pages.set(id, this.volume.copyPage(id));
        else {
          const record = this.records.get(id);
          if (!record) throw new Error("Missing sparse snapshot record.");
          missing.push(record);
        }
      }
      for (let i = 0; i < missing.length; i += readBatch) {
        signal?.throwIfAborted();
        const batch = missing.slice(i, i + readBatch);
        if (!this.storage) throw new Error("Sparse snapshot storage is unavailable.");
        const loaded = await this.storage.read(this.scope, batch);
        signal?.throwIfAborted();
        if (revision !== this.volume.fieldRevision)
          throw new Error("Sparse source changed during snapshot.");
        batch.forEach(({ id }, index) => {
          pages.set(id, loaded[index]);
        });
      }
      return { defaultValue: this.volume.defaultValue, pages };
    } finally {
      this.transient -= bytes;
      release();
      this.trim();
    }
  }

  async checkpoint(
    maxBytes: number,
    signal?: AbortSignal,
    library = this.library,
  ): Promise<number | undefined> {
    if (!this.storage) return;
    if (this.saving) throw new Error("Sparse checkpoint is already running.");
    signal?.throwIfAborted();
    const ids = [...this.volume.pageIds()].filter(
      (id) =>
        this.volume.pageGeneration(id) !== undefined &&
        (!this.records.has(id) || this.volume.pageState(id) === "resident-dirty"),
    );
    if (!ids.length && this.token && library?.writeToken === this.library?.writeToken) return;
    if (ids.length * SDF_PAGE_MEMORY > maxBytes)
      throw new Error("Sparse checkpoint exceeds the staging budget.");
    const release = this.volume.pinPages(ids);
    const bytes = ids.length * payloadBytes;
    this.saving = true;
    this.transient += bytes;
    this.measure();
    try {
      const generations = new Map<number, number>();
      const changes = ids.map((id) => {
        const generation = this.volume.pageGeneration(id);
        if (generation === undefined) throw new Error("Sparse checkpoint page is unavailable.");
        generations.set(id, generation);
        return { id, values: this.volume.copyPage(id) };
      });
      const committed = await this.storage.commit(this.scope, changes, this.token, signal, library);
      this.install(committed);
      for (const [id, generation] of generations) this.volume.markPageSaved(id, generation);
      return committed.sequence;
    } finally {
      this.transient -= bytes;
      this.saving = false;
      release();
      this.trim();
    }
  }
}
