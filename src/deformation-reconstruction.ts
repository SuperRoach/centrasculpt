import { Group, Mesh, Vector3 } from "three";
import { meshCornerCount } from "./mesh";
import type { RadialMoveField } from "./move-field";
import { copySculptMask, sculptMask } from "./sculpt-mask";
import { copySculptPaint } from "./sculpt-paint";
import type { Bounds } from "./sdf";
import { SDFVolume } from "./sdf";
import { SparseSDFVolume } from "./sparse-sdf";
import { compactIndexBudget, TriangleDistanceIndex } from "./triangle-distance-index";
import type { VolumeStore } from "./volume-store";
export type MoveProgress = {
  stage: "copying" | "indexing" | "reconstruction" | "meshing";
  completed: number;
  total: number;
};
export type MovePatch = {
  indices: Uint32Array;
  before: Float32Array;
  after: Float32Array;
  bounds: Bounds | null;
};
/** Cooperates on elapsed work, not every sample. Each individual triangle/chunk
 * query is synchronous; cancellation/source checks run before every yielded slice. */
export class MoveWork {
  private deadline = performance.now() + 3;
  cpuMs = 0;
  private maxSlice = 0;
  private since = performance.now();
  slices = 0;
  private durations: number[] = [];
  get slicePercentiles() {
    const a = [...this.durations].sort((a, b) => a - b);
    const p = (q: number) =>
      a.length ? a[Math.min(a.length - 1, Math.ceil(a.length * q) - 1)] : 0;
    return { p50: p(0.5), p95: p(0.95), p99: p(0.99) };
  }
  async wait<T>(pending: Promise<T>): Promise<T> {
    const start = performance.now(),
      elapsed = start - this.since;
    this.cpuMs += elapsed;
    this.maxSlice = Math.max(this.maxSlice, elapsed);
    this.durations.push(elapsed);
    try {
      return await pending;
    } finally {
      const end = performance.now();
      this.since = end;
      this.deadline = end + 3;
      this.waitMs += end - start;
    }
  }
  waitMs = 0;
  backend: "worker" | "cooperative" = "cooperative";
  workerSnapshotBytes = 0;
  reconstructionBytes = 0;
  workerInputBytes = 0;
  workerPostMs = 0;
  constructor(
    readonly signal: AbortSignal,
    private readonly guard: () => boolean,
    readonly dedicatedWorker = false,
    readonly compact = new URLSearchParams(globalThis.location?.search).get("compactMove") !== "0",
  ) {}
  onReserve?: (bytes: number) => void;
  reserve(bytes: number, snapshotBytes = 0) {
    this.reconstructionBytes = bytes;
    this.workerSnapshotBytes = snapshotBytes;
    this.onReserve?.(bytes + snapshotBytes);
  }
  get maxSliceMs(): number {
    return Math.max(this.maxSlice, performance.now() - this.since);
  }
  get measuredCPU(): number {
    return this.cpuMs + performance.now() - this.since;
  }
  check(): void {
    if (this.signal.aborted || !this.guard())
      throw new Error("Move cancelled · source or session changed.");
  }
  async pause(force = false): Promise<void> {
    // The one-job worker is cancelled by termination from the render thread.
    // It has no other work to service. Browser timer throttling here can add
    // a second or more to one pull. Keep the foreground cooperative budget.
    if (this.dedicatedWorker) return;
    const now = performance.now();
    if (!force && now < this.deadline) {
      if (this.signal.aborted) throw new Error("Move cancelled · source or session changed.");
      return;
    }
    this.check();
    const elapsed = performance.now() - this.since;
    this.cpuMs += elapsed;
    this.maxSlice = Math.max(this.maxSlice, elapsed);
    this.durations.push(elapsed);
    this.slices++;
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    this.check();
    this.since = performance.now();
    this.deadline = this.since + 3;
  }
}
export async function copyMoveVolume(
  source: SDFVolume | SparseSDFVolume,
  layout: { dimensions: [number, number, number]; latticeMin: [number, number, number] },
  work: MoveWork,
  progress: (p: MoveProgress) => void,
): Promise<SDFVolume | SparseSDFVolume> {
  if (source instanceof SparseSDFVolume) {
    if (work.compact) {
      // Reuse growth's two-sided copy-on-write contract. A retired source
      // remains independently editable. Admission still reserves all pages.
      const next = source.copyForGrowth(layout);
      progress({
        stage: "copying",
        completed: source.allocatedPages,
        total: source.allocatedPages,
      });
      work.check();
      await work.pause();
      return next;
    }
    const pages = new Map<number, Float32Array>();
    for (const [id, page] of source.residentPages()) {
      pages.set(id, page.slice());
      if (pages.size % 128 === 0) {
        progress({ stage: "copying", completed: pages.size, total: source.allocatedPages });
        await work.pause();
      }
    }
    const next = source.copyForGrowth(layout, pages);
    progress({ stage: "copying", completed: pages.size, total: pages.size });
    return next;
  }
  const next = new SDFVolume(source.resolution, source.extent, false, layout),
    offset = source.latticeMin.map((v, a) => v - layout.latticeMin[a]),
    [nx, ny, nz] = source.dimensions;
  // Same exterior policy as dense growth: positive saturated capacity.
  for (let i = 0; i < next.values.length; i += 65536) {
    next.values.fill(Math.fround(source.extent * 4), i, Math.min(next.values.length, i + 65536));
    await work.pause();
  }
  for (let z = 0; z < nz; z++) {
    for (let y = 0; y < ny; y++) {
      const from = source.index(0, y, z),
        to = next.index(offset[0], y + offset[1], z + offset[2]);
      next.values.set(source.values.subarray(from, from + nx), to);
    }
    progress({ stage: "copying", completed: z + 1, total: nz });
    await work.pause();
  }
  copySculptMask(source, next);
  copySculptPaint(source, next);
  return next;
}
// The worker client and the executing backend must agree on the clipped,
// mirrored row streams, including the three-sample reconstruction halo.
export function movePlan(
  surface: Group | readonly Mesh[],
  next: VolumeStore,
  field: RadialMoveField,
  compact: boolean,
) {
  const objects = surface instanceof Group ? surface.children : surface;
  let vertices = 0;
  for (const object of objects)
    if (object instanceof Mesh) vertices += meshCornerCount(object.geometry);
  if (vertices % 3 || !vertices) throw new Error("Move source has no complete triangles.");
  const dims = next.dimensions,
    origin = next.bounds.min,
    halo = 3 * next.step;
  field.assertSeparatedMirror(halo + next.step);
  const regions = field.affectedRegions().map((box) => ({
    lo: box.min.map((v, a) => Math.max(0, Math.floor((v - halo - origin[a]) / next.step))),
    hi: box.max.map((v, a) => Math.min(dims[a] - 1, Math.ceil((v + halo - origin[a]) / next.step))),
  }));
  const total = regions.reduce(
    (sum, { lo, hi }) => sum + lo.reduce((n, v, a) => n * Math.max(0, hi[a] - v + 1), 1),
    0,
  );
  // The three full-capacity arrays remain live while history copies the changes.
  const bytes = (compact ? compactIndexBudget(vertices / 3) : vertices * 48) + total * 24;
  return { vertices, regions, total, bytes };
}
export async function reconstructMove(
  surface: Group | readonly Mesh[],
  next: VolumeStore,
  field: RadialMoveField,
  work: MoveWork,
  maxBytes: number,
  progress: (p: MoveProgress) => void,
  // Only a transferred, expanded worker snapshot may be deformed in place.
  ownedPositions?: Float32Array,
): Promise<{ patch: MovePatch; indexBytes: number; sampled: number }> {
  const objects = surface instanceof Group ? surface.children : surface,
    compact = work.compact,
    dims = next.dimensions,
    { vertices, regions, total, bytes } = movePlan(surface, next, field, compact);
  work.check();
  if (bytes > maxBytes)
    throw new Error(
      "Move exceeds available reconstruction memory. Reduce scene detail or influence.",
    );
  work.reserve(bytes);
  const positions = ownedPositions ?? new Float32Array(vertices * 3),
    mask = sculptMask(next),
    masked = !mask.empty,
    skipOutside = compact && field.interaction === "translate" && !field.mirror,
    radiusSquared = field.radius * field.radius,
    changed = new Uint8Array(vertices / 3),
    p = new Vector3(),
    q = new Vector3();
  let at = 0,
    hasDeformation = false;
  for (const object of objects)
    if (object instanceof Mesh) {
      const source = object.geometry.getAttribute("position");
      const index = object.geometry.index,
        corners = meshCornerCount(object.geometry);
      for (let i = 0; i < corners; i++) {
        p.fromBufferAttribute(source, index?.getX(i) ?? i);
        // Both translation profiles have exact compact support. Most vertices
        // of a detailed layer are already in their final worker positions.
        if (skipOutside && p.distanceToSquared(field.center) >= radiusSquared) {
          if (!ownedPositions) p.toArray(positions, at * 3);
        } else {
          field.position(p, q);
          if (masked && !q.equals(p)) q.lerp(p, mask.sample(p));
          q.toArray(positions, at * 3);
          if (q.distanceToSquared(p) > 1e-24) {
            changed[Math.floor(at / 3)] = 1;
            hasDeformation = true;
          }
        }
        at++;
        if (at % 2048 === 0) {
          progress({ stage: "indexing", completed: at, total: vertices });
          await work.pause();
        }
      }
    }
  if (!hasDeformation)
    return {
      patch: {
        indices: new Uint32Array(),
        before: new Float32Array(),
        after: new Float32Array(),
        bounds: null,
      },
      indexBytes: 0,
      sampled: 0,
    };
  const index = await TriangleDistanceIndex.build(positions, changed, () => work.pause(), compact);
  progress({ stage: "indexing", completed: vertices, total: vertices });
  // Preallocate bounded patch storage once; subarray views retain owned buffers.
  if (index.bytes + total * 24 > maxBytes)
    throw new Error(
      "Move patch exceeds available reconstruction/history memory. Reduce influence or pull distance.",
    );
  const indices = new Uint32Array(total),
    before = new Float32Array(total),
    after = new Float32Array(total),
    bounds: Bounds = { min: [...dims], max: [0, 0, 0] };
  let count = 0,
    sampled = 0;
  function* rows({ lo, hi }: (typeof regions)[number]) {
    for (let z = lo[2]; z <= hi[2]; z++)
      for (let y = lo[1]; y <= hi[1]; y++) yield { y, z, x0: lo[0], x1: hi[0] };
  }
  // Merge the two disjoint row streams in lattice-index order for history.
  function* orderedRows() {
    const primary = rows(regions[0]);
    if (regions.length === 1) {
      yield* primary;
      return;
    }
    const reflected = rows(regions[1]);
    let a = primary.next(),
      b = reflected.next();
    while (!a.done || !b.done) {
      if (
        !a.done &&
        (b.done ||
          next.index(a.value.x0, a.value.y, a.value.z) <
            next.index(b.value.x0, b.value.y, b.value.z))
      ) {
        yield a.value;
        a = primary.next();
      } else if (!b.done) {
        yield b.value;
        b = reflected.next();
      }
    }
  }
  for (const { x0, x1, y, z } of orderedRows())
    for (let x = x0; x <= x1; x++) {
      p.set(next.coordinate(x, 0), next.coordinate(y, 1), next.coordinate(z, 2));
      const id = next.index(x, y, z),
        old = next.readVoxel(id),
        weight = field.weight(p);
      sampled++;
      // Material outside the original compact influence is never removed, including
      // another component overlapped by the dragged surface.
      if (!(weight === 0 && old <= 0)) {
        index.beginQuery(p, next.step * 1e-6);
        while (!index.stepQuery(work.dedicatedWorker ? Infinity : 64)) await work.pause();
        const distance = index.distance;
        // Preserve exact values around unchanged components when sign and nearest
        // triangle agree. Moved/removed material still reconstructs consistently.
        if (!(weight === 0 && !index.nearestChanged && old < 0 === distance < 0)) {
          const value = mask.blend(
            id,
            old,
            Math.max(-next.extent * 4, Math.min(next.extent * 4, distance)),
          );
          if (
            !Number.isFinite(value) ||
            ((x === 0 ||
              y === 0 ||
              z === 0 ||
              x === dims[0] - 1 ||
              y === dims[1] - 1 ||
              z === dims[2] - 1) &&
              value <= 0)
          )
            throw new Error("Move reconstruction would clip the positive volume boundary.");
          if (value !== old) {
            indices[count] = id;
            before[count] = old;
            after[count] = value;
            count++;
            for (let a = 0; a < 3; a++) {
              const v = a === 0 ? x : a === 1 ? y : z;
              bounds.min[a] = Math.min(bounds.min[a], v);
              bounds.max[a] = Math.max(bounds.max[a], v);
            }
          }
        }
      }
      if (sampled % 128 === 0) {
        progress({ stage: "reconstruction", completed: sampled, total });
        await work.pause();
      }
    }
  progress({ stage: "reconstruction", completed: total, total });
  return {
    patch: {
      indices: indices.subarray(0, count),
      before: before.subarray(0, count),
      after: after.subarray(0, count),
      bounds: count ? bounds : null,
    },
    indexBytes: index.bytes,
    sampled,
  };
}
