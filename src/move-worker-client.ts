import { Group, Mesh } from "three";
import type { MoveProgress, MoveWork } from "./deformation-reconstruction";
import { movePlan, reconstructMove } from "./deformation-reconstruction";
import { meshCornerCount } from "./mesh";
import type { RadialMoveField } from "./move-field";
import { sculptMask } from "./sculpt-mask";
import type { SDFVolume } from "./sdf";
import { SDF_PAGE_MEMORY, type SparsePageSnapshot, SparseSDFVolume } from "./sparse-sdf";

let generation = 0;
/** Browser worker owns copies only. Node/unsupported environments use the cooperative path.
 * Worker startup/runtime failures reject without retrying expensive work on the render thread. */
export async function reconstructMoveAsync(
  surface: Group | readonly Mesh[],
  next: SDFVolume | SparseSDFVolume,
  field: RadialMoveField,
  work: MoveWork,
  maxBytes: number,
  progress: (p: MoveProgress) => void,
): ReturnType<typeof reconstructMove> {
  const flags = new URLSearchParams(typeof location === "undefined" ? "" : location.search),
    fastMove = flags.get("fastMove") === "1",
    compact = work.compact,
    local = () => reconstructMove(surface, next, field, work, maxBytes, progress);
  if (typeof Worker === "undefined") return local();
  const id = ++generation,
    positions: Float32Array[] = [],
    objects = surface instanceof Group ? surface.children : surface,
    dense = next.getDenseView(),
    { vertices, regions, bytes } = movePlan(surface, next, field, compact);
  // The sparse field is only read at reconstructed samples. Mask interpolation
  // at source vertices still needs the complete mask. Bound signed page spans
  // before making any copies, even when the two regions share a page.
  const origin = next.latticeMin;
  const pageCount = regions.reduce(
    (count, { lo, hi }) =>
      count +
      lo.reduce(
        (n, v, a) =>
          n *
          Math.max(0, Math.floor((hi[a] + origin[a]) / 8) - Math.floor((v + origin[a]) / 8) + 1),
        1,
      ),
    0,
  );
  const fieldBytes =
    next instanceof SparseSDFVolume
      ? Math.min(next.pageMemoryBytes, compact ? pageCount * SDF_PAGE_MEMORY : Infinity)
      : next.values.byteLength;
  // Compact input is transferred as the index's own position buffer.
  const snapshotBytes =
    (fieldBytes + sculptMask(next).memoryBytes) * 2 + (compact ? 0 : vertices * 12);
  if (snapshotBytes + bytes > maxBytes) return local();
  work.check();
  work.reserve(bytes, snapshotBytes);
  const values = dense && new Float32Array(dense.length);
  let sparse: SparsePageSnapshot | undefined;
  const fieldBuffers: ArrayBufferLike[] = [];
  if (dense && values) {
    fieldBuffers.push(values.buffer);
    for (let i = 0; i < values.length; i += 65536) {
      values.set(dense.subarray(i, i + 65536), i);
      await work.pause();
    }
  } else if (next instanceof SparseSDFVolume) {
    sparse = { defaultValue: next.defaultValue, pages: new Map() };
    const needed = (id: number) => {
      const { min, max } = next.pageBounds(id);
      return regions.some(({ lo, hi }) => lo.every((v, a) => max[a] >= v && min[a] <= hi[a]));
    };
    for (const [id, page] of next.residentPages(compact ? needed : undefined)) {
      if (sparse.pages.size % 128 === 0) await work.pause();
      const copy = page.slice();
      sparse.pages.set(id, copy);
      fieldBuffers.push(copy.buffer);
    }
  }
  const owned = compact ? new Float32Array(vertices * 3) : undefined;
  let offset = 0;
  for (const o of objects)
    if (o instanceof Mesh) {
      const a = o.geometry.getAttribute("position"),
        index = o.geometry.index,
        corners = meshCornerCount(o.geometry),
        copy = owned?.subarray(offset, offset + corners * 3) ?? new Float32Array(corners * 3);
      if (
        fastMove &&
        !index &&
        a.itemSize === 3 &&
        !a.normalized &&
        "isBufferAttribute" in a &&
        a.array instanceof Float32Array
      ) {
        copy.set(a.array);
        await work.pause();
      } else
        for (let i = 0; i < corners; i++) {
          const vertex = index?.getX(i) ?? i;
          copy[i * 3] = a.getX(vertex);
          copy[i * 3 + 1] = a.getY(vertex);
          copy[i * 3 + 2] = a.getZ(vertex);
          if (i % 2048 === 2047) await work.pause();
        }
      if (!owned) positions.push(copy);
      offset += copy.length;
    }
  if (owned) positions.push(owned);
  work.check();
  work.backend = "worker";
  const worker = new Worker(new URL("./move-reconstruction-worker.ts", import.meta.url), {
    type: "module",
  });
  let cleanup = () => {};
  try {
    return await work.wait(
      new Promise((resolve, reject) => {
        const abort = () => reject(new Error("Move cancelled · source or session changed."));
        const poll = setInterval(() => {
          try {
            work.check();
          } catch (error) {
            reject(error);
          }
        }, 16);
        cleanup = () => {
          clearInterval(poll);
          work.signal.removeEventListener("abort", abort);
        };
        work.signal.addEventListener("abort", abort, { once: true });
        worker.onerror = (e) => {
          cleanup();
          reject(new Error(`Move worker failed: ${e.message}`));
        };
        worker.onmessage = ({ data: d }) => {
          if (d.id !== id) return;
          try {
            work.check();
            if (d.error) throw new Error(d.error);
            if (d.progress) {
              progress(d.progress);
              return;
            }
            cleanup();
            resolve(d.result);
          } catch (error) {
            cleanup();
            reject(error);
          }
        };
        const transfer = [...fieldBuffers, ...positions.map((p) => p.buffer)];
        work.workerInputBytes = transfer.reduce((bytes, buffer) => bytes + buffer.byteLength, 0);
        const started = performance.now();
        worker.postMessage(
          {
            id,
            fastMove,
            compact,
            positions,
            values,
            sparse,
            mask: sculptMask(next).snapshot(),
            resolution: next.resolution,
            extent: next.extent,
            layout: { dimensions: next.dimensions, latticeMin: next.latticeMin },
            maxBytes: maxBytes - snapshotBytes,
            field: {
              center: field.center.toArray(),
              radius: field.radius,
              falloff: field.falloff,
              mode: field.mode,
              stiffness: field.stiffness,
              delta: field.delta.toArray(),
              interaction: field.interaction,
              axis: field.axis.toArray(),
              angle: field.angle,
              mirror: field.mirror,
            },
          },
          transfer as ArrayBuffer[],
        );
        work.workerPostMs = performance.now() - started;
      }),
    );
  } finally {
    cleanup();
    worker.terminate();
  }
}
