import { assertExactLatticeGrowth } from "./dense-growth";
import { type Bounds, type DenseLatticeLayout, SDFVolume, type VoxelChangeListener } from "./sdf";
import { type SparseGrowthPurpose, SparseSDFVolume } from "./sparse-sdf";
import { SparseStrokeHistory } from "./sparse-stroke-history";
import type { VolumeStore } from "./volume-store";
export type HistoryKind = "stroke" | "reset" | "shape-stamp" | "move";
export type HistoryTransaction = { layerId: string; kind: HistoryKind; changedVoxels: number };
type Action = { layerId: string; kind: HistoryKind } & {
  indices: Uint32Array;
  // When present, indices holds row starts and ends holds exclusive value offsets.
  ends?: Uint32Array;
  before: Float32Array;
  after: Float32Array;
  bounds: Bounds;
  // Bounds follow the current lattice for pinning and invalidation. Only
  // completed sparse actions can retain indices from an earlier layout.
  indexLayout?: DenseLatticeLayout;
};

function actionBytes(action: Action) {
  return (
    action.indices.byteLength +
    (action.ends?.byteLength ?? 0) +
    action.before.byteLength +
    action.after.byteLength
  );
}

function visitAction(
  action: Action,
  volume: VolumeStore,
  visit: (index: number, i: number) => void,
) {
  const map = action.indexLayout && indexMapper(action.indexLayout, volume);
  let i = 0;
  for (let r = 0; r < action.indices.length; r++) {
    const id = action.indices[r],
      end = action.ends ? action.ends[r] : r + 1;
    let index = map ? map(id) : id;
    while (i < end) visit(index++, i++);
  }
}

function indexMapper(layout: DenseLatticeLayout, next: VolumeStore) {
  const [nx, ny] = layout.dimensions,
    [width, height] = next.dimensions,
    min = next.latticeMin ?? [0, 0, 0],
    [dx, dy, dz] = layout.latticeMin.map((v, a) => v - min[a]),
    shift = dx + width * (dy + height * dz);
  if (nx === width && ny === height) return (id: number) => id + shift;
  return (id: number) => {
    const row = Math.floor(id / nx);
    return id + shift + row * (width - nx) + Math.floor(row / ny) * width * (height - ny);
  };
}

/** Sparse, exact Float32 deltas. Each voxel's original value is captured only once per action. */
export class SculptHistory {
  private pending: Map<number, { before: number; after: number }> | null = null;
  private stroke?: SparseStrokeHistory;
  private past: Action[] = [];
  private future: Action[] = [];
  private bytes = 0;
  private revision = 0;
  private packed: Action | null = null;
  private pendingKind: HistoryKind = "stroke";
  pendingBudgetBytes = Infinity;
  lastApplied: HistoryTransaction | null = null;
  constructor(
    private volume: VolumeStore,
    private readonly byteLimit = 32 * 1024 * 1024,
    private readonly actionLimit = 100,
    readonly targetLayerId = "base",
    private readonly canEdit = () => true,
  ) {}
  /** Stage index remapping for past, redo and the in-flight action. Capacity is
   * retained on undo/cancel; only values are replayed. No empty-grid snapshots. */
  prepareVolumeRebind(next: VolumeStore, deferHistory = false): () => void {
    const revision = this.revision,
      old = this.volume;
    const offset = assertExactLatticeGrowth(old, next),
      layout = {
        dimensions: old.dimensions,
        latticeMin: old.latticeMin ?? ([0, 0, 0] as [number, number, number]),
      },
      defer = deferHistory && old instanceof SparseSDFVolume,
      unchanged =
        offset.every((v) => !v) &&
        next.dimensions.slice(0, 2).every((v, a) => v === layout.dimensions[a]),
      remap = indexMapper(layout, next);
    const shift = (b: Bounds): Bounds => ({
      min: b.min.map((v, a) => v + offset[a]) as [number, number, number],
      max: b.max.map((v, a) => v + offset[a]) as [number, number, number],
    });
    const actions = [...this.past, ...this.future, ...(this.packed ? [this.packed] : [])],
      staged = actions.map((action) => {
        // An in-flight packed stamp still merges new indices in strict order.
        const keep = unchanged || (defer && action !== this.packed);
        return {
          action,
          indices: keep
            ? action.indices
            : action.indices.map(
                action.indexLayout ? indexMapper(action.indexLayout, next) : remap,
              ),
          indexLayout: keep ? (action.indexLayout ?? (unchanged ? undefined : layout)) : undefined,
          bounds: shift(action.bounds),
        };
      }),
      pending = this.pending,
      newPending =
        pending && !unchanged ? new Map<number, { before: number; after: number }>() : pending;
    if (pending && newPending && pending !== newPending) {
      pending.forEach((value, index) => {
        newPending.set(remap(index), value);
      });
    }
    let used = false;
    return () => {
      assertExactLatticeGrowth(old, next);
      if (
        used ||
        this.revision !== revision ||
        this.volume !== old ||
        this.pending !== pending ||
        this.past.length + this.future.length + (this.packed ? 1 : 0) !== actions.length
      )
        throw new Error("Stale history growth preparation.");
      used = true;
      for (const item of staged) {
        item.action.indices = item.indices;
        item.action.bounds = item.bounds;
        item.action.indexLayout = item.indexLayout;
      }
      if (next instanceof SparseSDFVolume) this.stroke?.bind(next);
      this.pending = newPending;
      this.volume = next;
      this.revision++;
    };
  }
  assertSparseGrowthBoundary(
    source: SparseSDFVolume,
    layout: DenseLatticeLayout,
    purpose: SparseGrowthPurpose = "clay",
  ): void {
    const dims = source.dimensions,
      origin = source.latticeMin;
    const low = origin.map((v, a) => layout.latticeMin[a] < v);
    const high = origin.map((v, a) => layout.latticeMin[a] + layout.dimensions[a] > v + dims[a]);
    const check = (index: number, before: number, after: number) => {
      if (source.acceptsGrowthSample(before, purpose) && source.acceptsGrowthSample(after, purpose))
        return;
      const x = index % dims[0],
        y = Math.floor(index / dims[0]) % dims[1],
        z = Math.floor(index / (dims[0] * dims[1]));
      if (
        (low[0] && x === 0) ||
        (high[0] && x === dims[0] - 1) ||
        (low[1] && y === 0) ||
        (high[1] && y === dims[1] - 1) ||
        (low[2] && z === 0) ||
        (high[2] && z === dims[2] - 1)
      )
        throw new Error(
          purpose === "move"
            ? "Move cancelled to preserve an earlier edit at the layer edge. Your sculpture is unchanged."
            : "Sparse growth is unavailable while history can change an expanding boundary.",
        );
    };
    for (const action of [...this.past, ...this.future, ...(this.packed ? [this.packed] : [])]) {
      if (
        !action.bounds.min.some(
          (v, a) => (low[a] && v === 0) || (high[a] && action.bounds.max[a] === dims[a] - 1),
        )
      )
        continue;
      visitAction(action, source, (index, i) => check(index, action.before[i], action.after[i]));
    }
    this.stroke?.forEach(
      check,
      origin.map((v, a) => [
        low[a] ? v >> 3 : undefined,
        high[a] ? (v + dims[a] - 1) >> 3 : undefined,
      ]),
    );
    this.pending?.forEach(({ before, after }, id) => {
      check(id, before, after);
    });
  }
  get pagePinRevision(): number {
    return this.revision;
  }
  pinsPage(bounds: Bounds): boolean {
    // Pending brush writes may still be rolled back. Retained actions use
    // conservative bounds so checking a page never scans the voxel deltas.
    if (this.pending) return true;
    const intersects = ({ bounds: action }: Action) =>
      action.min.every((v, a) => v <= bounds.max[a] && action.max[a] >= bounds.min[a]);
    return this.past.some(intersects) || this.future.some(intersects);
  }
  sparseGrowthBytes(defer: boolean) {
    // Absolute stroke pages survive growth unchanged. Only mergeable stamps
    // and non-deferred action indices need replacement buffers.
    let bytes = this.pendingMemoryEstimate + (this.packed?.indices.byteLength ?? 0);
    if (!defer) for (const a of [...this.past, ...this.future]) bytes += a.indices.byteLength;
    return bytes;
  }
  get pendingMemoryEstimate(): number {
    return (
      (this.stroke?.bytes ?? 0) +
      (this.pending?.size ?? 0) * 160 +
      (this.packed?.indices.length ?? 0) * 12
    );
  }
  get canUndo(): boolean {
    return this.past.length > 0;
  }
  get canRedo(): boolean {
    return this.future.length > 0;
  }
  discardRedo(): void {
    this.revision++;
    for (const action of this.future) this.bytes -= actionBytes(action);
    this.future.length = 0;
  }
  get active(): boolean {
    return this.pending !== null;
  }
  get undoCount(): number {
    return this.past.length;
  }
  get redoCount(): number {
    return this.future.length;
  }
  get memoryBytes(): number {
    return this.bytes;
  }
  get nextUndo(): HistoryTransaction | null {
    const action = this.past.at(-1);
    return action
      ? { layerId: action.layerId, kind: action.kind, changedVoxels: action.before.length }
      : null;
  }
  begin(kind: HistoryKind = "stroke"): void {
    if (!this.canEdit()) throw new Error("Target layer is hidden or locked.");
    if (this.pending) throw new Error("A history action is already active");
    this.revision++;
    this.pendingKind = kind;
    if (kind === "stroke" && this.volume instanceof SparseSDFVolume)
      this.stroke = new SparseStrokeHistory(this.volume);
    this.pending = new Map();
  }
  clayRows(invalidate: VoxelChangeListener): VoxelChangeListener["clayRows"] {
    const stroke = this.stroke;
    if (!stroke) return;
    return {
      probeClay: (bounds, scratch) => stroke.probeClay(bounds, scratch),
      recordClayRow: (index, page, offset, scratch, at, count) => {
        this.revision += stroke.recordClayRow(index, page, offset, scratch, at, count, invalidate);
      },
    };
  }
  hasPendingSample(index: number): boolean {
    return this.stroke?.probe(index) ?? this.pending?.has(index) ?? true;
  }
  reservePendingSamples(
    additional: number,
    budget = this.pendingBudgetBytes,
    beforeAllocate?: (bytes: number) => void,
  ): void {
    if (this.stroke) {
      this.stroke.reserve(additional, budget, beforeAllocate);
      return;
    }
    if (this.pending && (this.pending.size + additional) * 160 > this.pendingBudgetBytes)
      throw new Error(
        "Edit history memory safety limit reached. The unfinished edit must be cancelled.",
      );
  }
  readonly record: VoxelChangeListener = (index, before, after) => {
    if (!this.pending) return;
    this.revision++;
    if (this.stroke) return this.stroke.record(index, before, after, this.pendingBudgetBytes);
    const existing = this.pending.get(index);
    if (existing) existing.after = after;
    else {
      this.reservePendingSamples(1);
      this.pending.set(index, { before, after });
    }
  };
  commit(): boolean {
    if (!this.pending) return false;
    if (this.packed) {
      const action = this.packed;
      const retained = this.retain(action);
      this.packed = null;
      this.stroke = undefined;
      this.pending = null;
      this.revision++;
      return retained;
    }
    this.revision++;
    if (this.stroke) {
      const data = this.stroke.compact();
      const retained =
        !!data && this.retain({ ...data, layerId: this.targetLayerId, kind: this.pendingKind });
      this.stroke = undefined;
      this.pending = null;
      return retained;
    }
    const entries = Array.from(this.pending).filter(([, value]) => value.before !== value.after);
    if (!entries.length) {
      this.pending = null;
      return false;
    } // Clicking empty space does not destroy redo.
    const indices = new Uint32Array(entries.length),
      before = new Float32Array(entries.length),
      after = new Float32Array(entries.length);
    const [nx, ny, nz] = this.volume.dimensions;
    const bounds: Bounds = { min: [nx, ny, nz], max: [0, 0, 0] };
    entries.forEach(([index, value], i) => {
      indices[i] = index;
      before[i] = value.before;
      after[i] = value.after;
      const point = [index % nx, Math.floor(index / nx) % ny, Math.floor(index / (nx * ny))];
      point.forEach((v, axis) => {
        bounds.min[axis] = Math.min(bounds.min[axis], v);
        bounds.max[axis] = Math.max(bounds.max[axis], v);
      });
    });
    const retained = this.retain({
      indices,
      before,
      after,
      bounds,
      layerId: this.targetLayerId,
      kind: this.pendingKind,
    });
    this.pending = null;
    return retained;
  }
  /** Merge sorted stamp deltas without one JS object per affected voxel. Earliest
   * before and latest after survive overlaps; staging completes before source writes. */
  recordStampPatch(patch: {
    indices: Uint32Array;
    before: Float32Array;
    after: Float32Array;
    bounds: Bounds | null;
  }): void {
    for (const _ of this.recordStampPatchSteps(patch)) {
      void _;
    }
  }
  *recordStampPatchSteps(
    patch: {
      indices: Uint32Array;
      before: Float32Array;
      after: Float32Array;
      bounds: Bounds | null;
    },
    maxNewBytes = Infinity,
  ): Generator<void> {
    if (!this.pending || this.pending.size || this.stroke?.bytes)
      throw new Error("Stamp transaction unavailable.");
    if (!patch.indices.length || !patch.bounds) return;
    const old = this.packed;
    let a = 0,
      b = 0,
      count = 0;
    while (a < (old?.indices.length ?? 0) || b < patch.indices.length) {
      const x = old && a < old.indices.length ? old.indices[a] : Infinity,
        y = b < patch.indices.length ? patch.indices[b] : Infinity;
      if (x <= y) a++;
      if (y <= x) b++;
      count++;
      if (count % 8192 === 0) yield;
    }
    if (
      count * 12 > maxNewBytes ||
      count * 12 + this.pendingMemoryEstimate > this.pendingBudgetBytes
    )
      throw new Error("Stamp history memory safety limit reached.");
    const indices = new Uint32Array(count),
      before = new Float32Array(count),
      after = new Float32Array(count);
    a = b = 0;
    let n = 0;
    while (a < (old?.indices.length ?? 0) || b < patch.indices.length) {
      const x = old && a < old.indices.length ? old.indices[a] : Infinity,
        y = b < patch.indices.length ? patch.indices[b] : Infinity;
      indices[n] = Math.min(x, y);
      before[n] = x <= y ? old!.before[a] : patch.before[b];
      after[n] = y <= x ? patch.after[b] : old!.after[a];
      if (x <= y) a++;
      if (y <= x) b++;
      n++;
      if (n % 8192 === 0) yield;
    }
    const bounds = old
      ? ({
          min: old.bounds.min.map((v, i) => Math.min(v, patch.bounds!.min[i])),
          max: old.bounds.max.map((v, i) => Math.max(v, patch.bounds!.max[i])),
        } as Bounds)
      : ({ min: [...patch.bounds.min], max: [...patch.bounds.max] } as Bounds);
    this.packed = {
      indices,
      before,
      after,
      bounds,
      layerId: this.targetLayerId,
      kind: "shape-stamp",
    };
    this.revision++;
  }
  /** Trusted staged stamp patch. Snapshot arrays are copied before any source writes,
   * avoiding a second object/Map entry per voxel while retaining exact undo data. */
  commitPatch(
    kind: HistoryKind,
    patch: {
      indices: Uint32Array;
      before: Float32Array;
      after: Float32Array;
      bounds: Bounds | null;
    },
  ): boolean {
    if (!this.canEdit()) throw new Error("Target layer is hidden or locked.");
    if (this.active) throw new Error("Finish the active history action first.");
    if (!patch.indices.length) return false;
    if (
      !patch.bounds ||
      patch.before.length !== patch.indices.length ||
      patch.after.length !== patch.indices.length
    )
      throw new Error("Invalid staged history patch.");
    const action = {
      indices: patch.indices.slice(),
      before: patch.before.slice(),
      after: patch.after.slice(),
      bounds: { min: [...patch.bounds.min], max: [...patch.bounds.max] } as Bounds,
      layerId: this.targetLayerId,
      kind,
    };
    return this.retain(action);
  }
  /** Trusted atomic Move branch. Candidate is an exact lattice copy before
   * patch application. No live history/store mutation until the returned publish. */
  prepareMoveReplacement(
    next: SDFVolume | SparseSDFVolume,
    patch: {
      indices: Uint32Array;
      before: Float32Array;
      after: Float32Array;
      bounds: Bounds | null;
    },
  ): { publish: () => void; undoCount: number } {
    if (
      !(this.volume instanceof SDFVolume || this.volume instanceof SparseSDFVolume) ||
      this.active ||
      !this.canEdit()
    )
      throw new Error("Move history target is unavailable.");
    if (
      !patch.indices.length ||
      !patch.bounds ||
      patch.before.length !== patch.indices.length ||
      patch.after.length !== patch.indices.length
    )
      throw new Error("Invalid Move history patch.");
    const old = this.volume,
      revision = this.revision,
      oldMin = old.latticeMin,
      newMin = next.latticeMin,
      od = old.dimensions,
      nd = next.dimensions,
      offset = oldMin.map((v, a) => v - newMin[a]);
    if (
      next.step !== old.step ||
      next.resolution !== old.resolution ||
      next.extent !== old.extent ||
      !offset.every((v, a) => Number.isInteger(v) && v >= 0 && v + od[a] <= nd[a])
    )
      throw new Error("Move replacement must preserve the original lattice.");
    if (next instanceof SparseSDFVolume) assertExactLatticeGrowth(old, next);
    const count = nd[0] * nd[1] * nd[2];
    for (let i = 0; i < patch.indices.length; i++) {
      const id = patch.indices[i];
      if (
        id >= count ||
        (i > 0 && id <= patch.indices[i - 1]) ||
        !Object.is(next.readVoxel(id), patch.before[i]) ||
        !Number.isFinite(patch.after[i]) ||
        Math.abs(patch.after[i]) > Math.fround(next.extent * 4)
      )
        throw new Error("Move history patch is stale or invalid.");
    }
    const same = offset.every((v) => v === 0) && nd.every((v, a) => v === od[a]),
      remap = (id: number) =>
        next.index(
          (id % od[0]) + offset[0],
          (Math.floor(id / od[0]) % od[1]) + offset[1],
          Math.floor(id / (od[0] * od[1])) + offset[2],
        );
    const shift = (b: Bounds): Bounds => ({
      min: b.min.map((v, a) => v + offset[a]) as [number, number, number],
      max: b.max.map((v, a) => v + offset[a]) as [number, number, number],
    });
    const past = this.past.map((a) =>
      same
        ? a
        : a.indexLayout
          ? { ...a, bounds: shift(a.bounds) }
          : { ...a, indices: a.indices.map(remap), bounds: shift(a.bounds) },
    );
    past.push({
      layerId: this.targetLayerId,
      kind: "move",
      indices: patch.indices.slice(),
      before: patch.before.slice(),
      after: patch.after.slice(),
      bounds: { min: [...patch.bounds.min], max: [...patch.bounds.max] },
    });
    let bytes = past.reduce((n, a) => n + actionBytes(a), 0);
    while (past.length > 1 && (bytes > this.byteLimit || past.length > this.actionLimit))
      bytes -= actionBytes(past.shift()!);
    const future: Action[] = [];
    let used = false;
    return {
      undoCount: past.length,
      publish: () => {
        if (
          used ||
          this.revision !== revision ||
          this.volume !== old ||
          this.active ||
          !this.canEdit()
        )
          throw new Error("Stale Move history preparation.");
        used = true;
        this.volume = next;
        this.past = past;
        this.future = future;
        this.bytes = bytes;
        this.revision++;
      },
    };
  }
  private retain(action: Action): boolean {
    this.discardRedo();
    this.past.push(action);
    this.bytes += actionBytes(action);
    // Retain the latest action even when a single very large action exceeds the soft budget.
    while (
      this.past.length > 1 &&
      (this.bytes > this.byteLimit || this.past.length > this.actionLimit)
    ) {
      this.bytes -= actionBytes(this.past.shift()!);
    }
    return true;
  }
  cancel(record?: VoxelChangeListener): Bounds | null {
    if (!this.pending) return null;
    this.revision++;
    const pending = this.pending;
    this.pending = null;
    let bounds: Bounds | null = null;
    const [nx, ny] = this.volume.dimensions;
    if (this.packed) {
      const action = this.packed;
      this.packed = null;
      bounds = action.bounds;
      for (let i = 0; i < action.indices.length; i++) {
        const index = action.indices[i];
        record?.(index, this.volume.readVoxel(index), action.before[i]);
        this.volume.writeVoxel(index, action.before[i]);
      }
    }
    const restore = (index: number, before: number, after: number) => {
      if (Object.is(before, after)) return;
      record?.(index, this.volume.readVoxel(index), before);
      this.volume.writeVoxel(index, before);
      const p = [index % nx, Math.floor(index / nx) % ny, Math.floor(index / (nx * ny))] as [
        number,
        number,
        number,
      ];
      if (!bounds) bounds = { min: [...p], max: [...p] };
      else
        for (let a = 0; a < 3; a++) {
          bounds.min[a] = Math.min(bounds.min[a], p[a]);
          bounds.max[a] = Math.max(bounds.max[a], p[a]);
        }
    };
    this.stroke?.forEach(restore);
    this.stroke = undefined;
    for (const [index, value] of pending) restore(index, value.before, value.after);
    return bounds;
  }
  replayBounds(redo: boolean): Bounds | undefined {
    return (redo ? this.future : this.past).at(-1)?.bounds;
  }
  undo(record?: VoxelChangeListener): Bounds | null {
    return this.move(this.past, this.future, "before", record);
  }
  redo(record?: VoxelChangeListener): Bounds | null {
    return this.move(this.future, this.past, "after", record);
  }
  private move(
    from: Action[],
    to: Action[],
    key: "before" | "after",
    record?: VoxelChangeListener,
  ): Bounds | null {
    if (!this.canEdit()) throw new Error("Target layer is hidden or locked.");
    if (this.active) throw new Error("Finish the active stroke before changing history");
    this.revision++;
    const action = from.pop();
    if (!action) return null;
    visitAction(action, this.volume, (index, i) => {
      record?.(index, this.volume.readVoxel(index), action[key][i]);
      this.volume.writeVoxel(index, action[key][i]);
    });
    this.lastApplied = {
      layerId: action.layerId,
      kind: action.kind,
      changedVoxels: action.before.length,
    };
    to.push(action);
    return action.bounds;
  }
}
