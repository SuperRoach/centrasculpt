import { Color } from "three";
import { ExportEdges } from "./export-edges";
import { edgeKey, simplifyPlanarPatches } from "./planar-patches";
import type { VolumeTransform } from "./transform";
import { MAX_PROJECT_TRIANGLES } from "./triangle-limits";
export type ExportQuality = "fast" | "standard" | "high";
export const EXPORT_PRESETS = Object.freeze({
  fast: {
    label: "Fast · existing triangles",
    maxTriangles: MAX_PROJECT_TRIANGLES,
    // Packed position/normal/colour (36) plus 8 bytes of headroom.
    // Charge the actual snapshot separately, including every index buffer.
    bytesPerCorner: 44,
  },
  standard: {
    label: "Standard · welded and cleaned",
    maxTriangles: 2_000_000,
    // Welded attributes (48), indices and two hash tables (20), remap
    // and output (44), typed edges (16), plus 24 bytes of headroom.
    bytesPerCorner: 152,
  },
  high: {
    label: "High · welded + planar optimisation",
    maxTriangles: 1_200_000,
    // Additional space for planar regions, incident lists and triangulation.
    bytesPerCorner: 264,
  },
});
/** Includes coordinate copies, binary packing and bounded typed topology validation. */
export const STL_VALIDATION_BYTES_PER_CORNER = 128;
// Beyond the snapshot, direct Fast STL uses transformed and repaired coordinates
// (12 each), and up to 24 for topology or packing. Those stages run in sequence.
const FAST_STL_BYTES_PER_CORNER = 48;
export const EXPORT_MEMORY_LIMIT = 256 * 1024 * 1024;
/** Temporary export workspace; editing and preview limits remain independent. */
export const EXPORT_MEMORY_BUDGETS_MIB = [256, 384, 768, 1024] as const;
export const EXPORT_MEMORY_MAX_MIB = Math.max(...EXPORT_MEMORY_BUDGETS_MIB);
export const EXPORT_MEMORY_MAX = EXPORT_MEMORY_MAX_MIB * 1024 * 1024;
export function exportMemoryBudget(mib: number): number {
  if (!EXPORT_MEMORY_BUDGETS_MIB.some((choice) => choice === mib))
    throw new Error("Choose an export memory budget of 256, 384, 768 or 1024 MiB.");
  return mib * 1024 * 1024;
}
export type ExportChunk = {
  positions: Float32Array;
  normals: Float32Array;
  colours?: Float32Array;
  indices?: Uint16Array | Uint32Array;
};
export type ExportSource = {
  name: string;
  layerId?: string;
  /** sRGB #rrggbb swatch. Chunk colours already include this base in linear RGB. */
  baseColour?: string;
  transform: VolumeTransform;
  step: number;
  chunks: ExportChunk[];
  current?: () => boolean;
};
const white = [1, 1, 1] as const;
/** Fill chunks without paint in a mixed mesh at the same precision as sampled RGB. */
export function exportVertexBase(source: ExportSource) {
  return source.baseColour ? new Color(source.baseColour).toArray().map(Math.fround) : white;
}
export type ExportMesh = {
  name: string;
  layerId?: string;
  transform: VolumeTransform;
  positions: Float32Array;
  normals: Float32Array;
  colours?: Float32Array;
  indices?: Uint16Array | Uint32Array;
  stats: ExportMeshStats;
};
export type ExportMeshStats = {
  inputTriangles: number;
  triangles: number;
  vertices: number;
  removedDegenerate: number;
  removedDuplicate: number;
  flipped: number;
  planarRemoved: number;
  maxPlanarDeviation: number;
  /** Conservative source-coordinate deviation bound for whole-region reconstruction only. */
  planarPatchDeviationBound: number;
  boundaryEdges: number;
  nonManifoldEdges: number;
  inconsistentEdges: number;
};
export type ExportProgress = { stage: string; completed: number; total: number };
/** Yield a task without Chromium's nested-timer clamp. Each task closes its ports. */
export function yieldExportTask(): Promise<void> {
  const immediate = (
    globalThis as typeof globalThis & {
      setImmediate?: (callback: () => void) => void;
    }
  ).setImmediate;
  if (immediate) return new Promise((resolve) => immediate(resolve));
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      channel.port2.close();
      resolve();
    };
    channel.port2.postMessage(null);
  });
}
export class ExportWork {
  private deadline = performance.now() + 5;
  constructor(
    readonly signal: AbortSignal = new AbortController().signal,
    readonly current: () => boolean = () => true,
    readonly progress: (p: ExportProgress) => void = () => {},
    // Boolean preparation already checks each chunk/pass explicitly. Avoid
    // serialising all source metadata again on every inner loop clock poll.
    private readonly batchRevisionChecks = false,
  ) {}
  check(): void {
    if (this.signal.aborted) throw new Error("Export cancelled.");
    if (!this.current()) throw new Error("Export cancelled: source changed.");
  }
  async pause(stage: string, completed: number, total: number): Promise<void> {
    const due = performance.now() >= this.deadline;
    if (!this.batchRevisionChecks || due || this.signal.aborted) this.check();
    if (due) {
      this.progress({ stage, completed, total });
      await yieldExportTask();
      this.deadline = performance.now() + 5;
      this.check();
    }
  }
}
export class ExportAdmissionBudgetError extends Error {}

export function exportAdmission(
  sources: readonly ExportSource[],
  quality: ExportQuality,
  maxBytes = EXPORT_MEMORY_LIMIT,
  format: "glb" | "stl" = "glb",
): { corners: number; meshBytes: number; estimatedBytes: number } {
  if (!Object.hasOwn(EXPORT_PRESETS, quality) || !Number.isFinite(maxBytes) || maxBytes <= 0)
    throw new Error("Invalid export quality or memory limit.");
  for (const source of sources) {
    if (source.baseColour !== undefined && !/^#[0-9a-f]{6}$/i.test(source.baseColour))
      throw new Error("Invalid export layer colour.");
    if (!(source.step > 0 && Number.isFinite(source.step)))
      throw new Error("Invalid export voxel spacing.");
    for (const c of source.chunks) {
      if (
        c.positions.length % 3 ||
        exportCornerCount(c) % 3 ||
        c.indices?.some((index) => index >= c.positions.length / 3) ||
        c.normals.length !== c.positions.length ||
        (c.colours &&
          (c.colours.length !== c.positions.length ||
            !c.colours.every((v) => Number.isFinite(v) && v >= 0 && v <= 1)))
      )
        throw new Error("Invalid source triangle buffers.");
    }
  }
  const { corners, meshBytes, estimatedBytes } = exportSourceEstimate(sources, quality, format);
  if (estimatedBytes > maxBytes)
    throw new ExportAdmissionBudgetError(
      `Not enough memory for ${quality} export. Needs about ${Math.ceil(estimatedBytes / 1048576)} MiB; ${Math.floor(maxBytes / 1048576)} MiB available. ${quality === "fast" ? "Increase export memory in Advanced settings or export fewer layers." : "Increase export memory or choose Fast."} Your model is unchanged.`,
    );
  return { corners, meshBytes, estimatedBytes };
}
/** Same byte check before the browser snapshot and again in the worker. */
export function exportSourceEstimate(
  sources: readonly ExportSource[],
  quality: ExportQuality,
  format: "glb" | "stl",
) {
  let corners = 0,
    snapshotBytes = 0,
    indexedBytes = 0;
  for (const source of sources) {
    const vertexBytes = source.chunks.some((c) => c.colours) ? 36 : 24;
    for (const c of source.chunks) {
      const count = exportCornerCount(c);
      corners += count;
      // exportGlbAsync copies each view once, then transfers its buffer to
      // the worker. Include unused indexed vertices and chunk bookkeeping.
      snapshotBytes +=
        c.positions.byteLength +
        c.normals.byteLength +
        (c.colours?.byteLength ?? 0) +
        (c.indices?.byteLength ?? 0) +
        1024;
      indexedBytes += count * 4 + Math.min(count, c.positions.length / 3) * vertexBytes;
    }
  }
  const { meshBytes, estimatedBytes } = exportMemoryEstimate(
    corners,
    sources.length,
    quality,
    format,
    snapshotBytes,
    indexedBytes,
  );
  return { corners, meshBytes, estimatedBytes };
}
export function exportMemoryEstimate(
  corners: number,
  sourceCount: number,
  quality: ExportQuality,
  format: "glb" | "stl",
  // Count-only callers assume full position, normal, colour and Uint32 index.
  snapshotBytes = corners * 40,
  indexedBytes = corners * 40,
) {
  if (!corners) throw new Error("No surface to export.");
  // Check the same peak before snapshotting and again in the encoder.
  const overhead = snapshotBytes + sourceCount * 4096;
  const meshBytes = corners * EXPORT_PRESETS[quality].bytesPerCorner + overhead;
  const stlBytesPerCorner =
    quality === "fast" ? FAST_STL_BYTES_PER_CORNER : STL_VALIDATION_BYTES_PER_CORNER;
  const estimatedBytes = Math.max(
    meshBytes,
    format === "stl" ? corners * stlBytesPerCorner + overhead : 0,
    // GLTFExporter retains attributes, buffer views and two Blob/read pairs.
    // Fast writes directly into its final binary instead.
    format === "glb" && quality !== "fast" ? indexedBytes * 6 + overhead : 0,
  );
  if (corners / 3 > EXPORT_PRESETS[quality].maxTriangles)
    throw new ExportAdmissionBudgetError(
      `Too many triangles for ${quality} export (${corners / 3}; limit ${EXPORT_PRESETS[quality].maxTriangles}). ${quality === "fast" ? "Export fewer layers or reduce the triangle count." : "Choose Fast or export fewer layers."} Your model is unchanged.`,
    );
  return { meshBytes, estimatedBytes };
}
export function exportCornerCount(chunk: ExportChunk): number {
  return chunk.indices?.length ?? chunk.positions.length / 3;
}

export function initialMeshStats(corners: number, quality: ExportQuality): ExportMeshStats {
  return {
    inputTriangles: corners / 3,
    triangles: quality === "fast" ? corners / 3 : 0,
    vertices: quality === "fast" ? corners : 0,
    removedDegenerate: 0,
    removedDuplicate: 0,
    flipped: 0,
    planarRemoved: 0,
    maxPlanarDeviation: 0,
    planarPatchDeviationBound: 0,
    boundaryEdges: 0,
    nonManifoldEdges: 0,
    inconsistentEdges: 0,
  };
}

const cross = (p: readonly number[] | Float32Array, a: number, b: number, c: number): number[] => {
  const ux = p[b * 3] - p[a * 3],
    uy = p[b * 3 + 1] - p[a * 3 + 1],
    uz = p[b * 3 + 2] - p[a * 3 + 2],
    vx = p[c * 3] - p[a * 3],
    vy = p[c * 3 + 1] - p[a * 3 + 1],
    vz = p[c * 3 + 2] - p[a * 3 + 2];
  return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
};

// Both tables are at most two-thirds full. A slot holds an offset plus one,
// leaving zero for an empty slot. Compare the full key on every collision.
function weldTable(capacity: number) {
  return new Uint32Array(2 ** Math.ceil(Math.log2(Math.max(1, capacity * 1.5))));
}

function bucket(hash: number, mask: number) {
  const mixed = Math.imul(hash ^ (hash >>> 16), 0x7feb352d);
  return (mixed ^ (mixed >>> 15)) & mask;
}

/** Attribute equality, accumulation order and the first face's winding are
 * independent of hash order. Release the tables before orientation. */
async function weldMesh(
  source: ExportSource,
  corners: number,
  base: readonly number[],
  painted: boolean,
  stats: ExportMeshStats,
  work: ExportWork,
) {
  const capacity = source.chunks.reduce(
    (n, c) => n + Math.min(exportCornerCount(c), c.positions.length / 3),
    0,
  );
  const positions = new Float32Array(capacity * 3),
    normals = new Float64Array(capacity * 3),
    colours = painted ? new Float32Array(capacity * 3) : undefined,
    indices = new Uint32Array(corners),
    vertices = weldTable(capacity),
    faces = weldTable(corners / 3),
    vertexMask = vertices.length - 1,
    faceMask = faces.length - 1;
  let cursor = 0,
    vertexCount = 0,
    used = 0;
  const ids = [0, 0, 0];
  for (const chunk of source.chunks) {
    const bits = new Uint32Array(
      chunk.positions.buffer,
      chunk.positions.byteOffset,
      chunk.positions.length,
    );
    for (let i = 0, count = exportCornerCount(chunk); i < count; i += 3) {
      if (cursor % 1024 === 0) await work.pause("Welding / cleaning", cursor, corners / 3);
      cursor++;
      for (let k = 0; k < 3; k++) {
        const offset = (chunk.indices?.[i + k] ?? i + k) * 3,
          x = chunk.positions[offset],
          y = chunk.positions[offset + 1],
          z = chunk.positions[offset + 2],
          nx = chunk.normals[offset],
          ny = chunk.normals[offset + 1],
          nz = chunk.normals[offset + 2];
        if (
          !Number.isFinite(x) ||
          !Number.isFinite(y) ||
          !Number.isFinite(z) ||
          !Number.isFinite(nx) ||
          !Number.isFinite(ny) ||
          !Number.isFinite(nz)
        )
          throw new Error("Export source contains non-finite positions or normals.");
        const r = chunk.colours?.[offset] ?? base[0],
          g = chunk.colours?.[offset + 1] ?? base[1],
          blue = chunk.colours?.[offset + 2] ?? base[2];
        if (painted && !(r >= 0 && r <= 1 && g >= 0 && g <= 1 && blue >= 0 && blue <= 1))
          throw new Error("Invalid export colour.");
        // Signed zero must hash identically. Include paint in the bucket
        // choice to keep many colour seams at one position inexpensive.
        let hash =
          Math.imul(x === 0 ? 0 : bits[offset], 73856093) ^
          Math.imul(y === 0 ? 0 : bits[offset + 1], 19349663) ^
          Math.imul(z === 0 ? 0 : bits[offset + 2], 83492791);
        if (painted)
          hash ^=
            Math.imul(r * 0xffffff, 31) ^
            Math.imul(g * 0xffffff, 131) ^
            Math.imul(blue * 0xffffff, 8191);
        let slot = bucket(hash, vertexMask);
        while (vertices[slot]) {
          const j = (vertices[slot] - 1) * 3;
          if (
            positions[j] === x &&
            positions[j + 1] === y &&
            positions[j + 2] === z &&
            (!colours || (colours[j] === r && colours[j + 1] === g && colours[j + 2] === blue))
          )
            break;
          slot = (slot + 1) & vertexMask;
        }
        if (!vertices[slot]) {
          const j = vertexCount * 3;
          vertices[slot] = ++vertexCount;
          positions[j] = x;
          positions[j + 1] = y;
          positions[j + 2] = z;
          if (colours) {
            colours[j] = r;
            colours[j + 1] = g;
            colours[j + 2] = blue;
          }
          normals[j] = nx;
          normals[j + 1] = ny;
          normals[j + 2] = nz;
        } else {
          const j = (vertices[slot] - 1) * 3;
          normals[j] += nx;
          normals[j + 1] += ny;
          normals[j + 2] += nz;
        }
        ids[k] = vertices[slot] - 1;
      }
      const [a, b, c] = ids,
        n = cross(positions, a, b, c),
        area = Math.hypot(...n);
      if (a === b || b === c || c === a || area <= source.step * source.step * 1e-12) {
        stats.removedDegenerate++;
        continue;
      }
      const lo = Math.min(a, b, c),
        hi = Math.max(a, b, c),
        mid = a + b + c - lo - hi;
      let slot = bucket(
        Math.imul(lo, 73856093) ^ Math.imul(mid, 19349663) ^ Math.imul(hi, 83492791),
        faceMask,
      );
      while (faces[slot]) {
        const j = faces[slot] - 1,
          u = indices[j],
          v = indices[j + 1],
          w = indices[j + 2];
        if (Math.min(u, v, w) === lo && Math.max(u, v, w) === hi && u + v + w === a + b + c) break;
        slot = (slot + 1) & faceMask;
      }
      if (faces[slot]) {
        stats.removedDuplicate++;
        continue;
      }
      faces[slot] = used + 1;
      indices[used++] = a;
      indices[used++] = b;
      indices[used++] = c;
    }
  }
  return {
    positions: positions.subarray(0, vertexCount * 3),
    normals: normals.subarray(0, vertexCount * 3),
    colours: colours?.subarray(0, vertexCount * 3),
    indices: indices.subarray(0, used),
  };
}
/** Exact-position weld only. Never quantise nearby thin features or change source samples. */
export async function optimiseExportMesh(
  source: ExportSource,
  quality: ExportQuality,
  work = new ExportWork(),
  options: { preserveWinding?: boolean } = {},
): Promise<ExportMesh> {
  return optimiseMesh(source, quality, work, options);
}

// The chunk-only caller consumes geometry and planar deviation, never the local
// continuity counts. Public mesh reports always calculate their edge statistics.
async function optimiseMesh(
  source: ExportSource,
  quality: ExportQuality,
  work: ExportWork,
  options: { preserveWinding?: boolean; optimisedChunks?: boolean },
): Promise<ExportMesh> {
  const painted = source.chunks.some((c) => c.colours),
    base = painted ? exportVertexBase(source) : white,
    corners = source.chunks.reduce((n, c) => n + exportCornerCount(c), 0),
    stats = initialMeshStats(corners, quality);
  if (quality === "fast") {
    const positions = new Float32Array(corners * 3),
      normals = new Float32Array(corners * 3),
      colours = painted ? new Float32Array(corners * 3) : undefined;
    let offset = 0;
    for (const c of source.chunks)
      for (let i = 0, count = exportCornerCount(c); i < count; i += 5461) {
        await work.pause("Copying existing triangles", offset, corners * 3);
        const end = Math.min(count, i + 5461);
        for (let corner = i; corner < end; corner++) {
          const vertex = (c.indices?.[corner] ?? corner) * 3;
          for (let axis = 0; axis < 3; axis++, offset++) {
            const position = c.positions[vertex + axis],
              normal = c.normals[vertex + axis];
            if (!Number.isFinite(position) || !Number.isFinite(normal))
              throw new Error("Non-finite export attributes.");
            positions[offset] = position;
            normals[offset] = normal;
            if (colours) colours[offset] = c.colours?.[vertex + axis] ?? base[axis];
          }
        }
      }
    return {
      name: source.name,
      layerId: source.layerId,
      transform: source.transform,
      positions,
      normals,
      colours,
      stats,
    };
  }
  const { positions, normals, colours, indices } = await weldMesh(
    source,
    corners,
    base,
    painted,
    stats,
    work,
  );
  // A chunk is an open patch of a larger surface. Its gradient vote cannot choose
  // the sign of the whole surface: small seam patches can have opposing normals.
  // Boolean precompaction preserves the mesher's winding across chunk boundaries.
  let triangles: Uint32Array | number[] = options.preserveWinding
    ? indices
    : await orientMesh(indices, positions, normals, stats, work);
  if (quality === "high" && !painted) {
    if (!options.preserveWinding) {
      const patches = await simplifyPlanarPatches(positions, normals, triangles, work, {
        step: source.step,
        transform: source.transform,
      });
      triangles = patches.triangles;
      stats.planarRemoved += patches.removed;
      stats.planarPatchDeviationBound = patches.maxDeviation;
    }
    for (let pass = 0; pass < 3; pass++) {
      const previousCount = triangles.length;
      triangles = await simplifyPlanar(positions, normals, triangles, source.step, stats, work);
      // Every accepted one-ring removes two faces. Equal counts mean identical
      // triangles and unchanged positions/normals: another pass cannot help.
      if (triangles.length === previousCount) break;
    }
  }
  // Compact unused vertices and normalise a single consistent normal per welded position.
  const remap = new Int32Array(positions.length / 3);
  remap.fill(-1);
  const outI = new Uint32Array(triangles.length);
  let vertexCount = 0;
  for (let i = 0; i < triangles.length; i++) {
    if (i % 6144 === 0) await work.pause("Compacting mesh", i, triangles.length);
    const old = triangles[i];
    if (remap[old] < 0) remap[old] = vertexCount++;
    outI[i] = remap[old];
  }
  const outP = new Float32Array(vertexCount * 3),
    outN = new Float32Array(vertexCount * 3),
    outC = colours ? new Float32Array(vertexCount * 3) : undefined;
  for (let old = 0; old < remap.length; old++) {
    if (old % 2048 === 0) await work.pause("Normalising welded vertices", old, remap.length);
    if (remap[old] < 0) continue;
    const from = old * 3,
      to = remap[old] * 3;
    const length = Math.hypot(normals[from], normals[from + 1], normals[from + 2]);
    if (length < 1e-12) throw new Error("Export source has an undefined surface normal.");
    for (let k = 0; k < 3; k++) {
      outP[to + k] = positions[from + k];
      outN[to + k] = normals[from + k] / length;
      if (colours && outC) outC[to + k] = colours[from + k];
    }
  }
  if (!options.optimisedChunks) {
    const edges = new ExportEdges(outI);
    for (let i = 0; i < outI.length; i++) {
      if (i % 6144 === 0) await work.pause("Checking continuity", i, outI.length);
      edges.add(i);
    }
    for (let i = 0; i < outI.length; i++) {
      const other = edges.other[i];
      if (other === ExportEdges.boundary) stats.boundaryEdges++;
      else if (other === ExportEdges.nonManifold) stats.nonManifoldEdges++;
      else if (other >= 0 && outI[i] === outI[other]) stats.inconsistentEdges++;
    }
  }
  stats.triangles = outI.length / 3;
  stats.vertices = outP.length / 3;
  work.check();
  return {
    name: source.name,
    layerId: source.layerId,
    transform: source.transform,
    positions: outP,
    normals: outN,
    colours: outC,
    indices: quality === "high" && outP.length / 3 <= 65536 ? new Uint16Array(outI) : outI,
    stats,
  };
}
/** Orient whole connected components with shared-edge parity, then choose their
 * outward sign from the SDF normals. A noisy gradient at one tiny apex triangle
 * must never flip that triangle away from its correctly oriented neighbours. */
async function orientMesh(
  tri: Uint32Array,
  p: Float32Array,
  normals: Float64Array,
  stats: ExportMeshStats,
  work: ExportWork,
): Promise<Uint32Array> {
  const faces = tri.length / 3,
    neighbors = new Int32Array(tri.length);
  neighbors.fill(-1);
  const parity = new Int8Array(tri.length),
    edges = new ExportEdges(tri);
  for (let i = 0; i < tri.length; i++) {
    if (i % 6144 === 0) await work.pause("Orienting connected surfaces", i / 3, faces);
    const first = edges.add(i);
    if (first === i) continue;
    if (edges.other[first] === ExportEdges.nonManifold)
      throw new Error(
        "Export surface has a non-manifold edge with more than two faces. Use Fast for the original geometry or repair the source.",
      );
    neighbors[i] = Math.floor(first / 3);
    neighbors[first] = Math.floor(i / 3);
    parity[i] = parity[first] = tri[first] === tri[i] ? -1 : 1;
  }
  const orientation = new Int8Array(faces),
    queue = new Int32Array(faces);
  for (let seed = 0; seed < faces; seed++)
    if (!orientation[seed]) {
      let read = 0,
        write = 1,
        score = 0;
      queue[0] = seed;
      orientation[seed] = 1;
      while (read < write) {
        const f = queue[read++],
          sign = orientation[f],
          a = tri[f * 3],
          b = tri[f * 3 + 1],
          c = tri[f * 3 + 2],
          n = cross(p, a, b, c);
        score +=
          sign *
          n.reduce(
            (s, v, k) => s + v * (normals[a * 3 + k] + normals[b * 3 + k] + normals[c * 3 + k]),
            0,
          );
        if (read % 2048 === 0) await work.pause("Following surface winding", read, faces);
        for (let k = 0; k < 3; k++) {
          const next = neighbors[f * 3 + k];
          if (next < 0) continue;
          const required = sign * parity[f * 3 + k];
          if (orientation[next] && orientation[next] !== required)
            throw new Error(
              "Export surface cannot be oriented consistently; inspect non-manifold source geometry.",
            );
          if (!orientation[next]) {
            orientation[next] = required;
            queue[write++] = next;
          }
        }
      }
      for (let i = 0; i < write; i++) {
        const f = queue[i];
        if (orientation[f] * (score < 0 ? -1 : 1) < 0) {
          [tri[f * 3 + 1], tri[f * 3 + 2]] = [tri[f * 3 + 2], tri[f * 3 + 1]];
          stats.flipped++;
        }
        if (i % 2048 === 0) await work.pause("Applying consistent winding", i, write);
      }
    }
  return tri;
}
/** Remove only convex, closed, planar one-rings. Lock shared stars per pass, reject
 * existing diagonals and boundary/crease vertices. No vertex displacement, no QEM
 * collapse of small curved features, no triangle-target-driven quality loss. */
async function simplifyPlanar(
  p: Float32Array,
  normals: Float64Array,
  tri: ArrayLike<number>,
  step: number,
  stats: ExportMeshStats,
  work: ExportWork,
): Promise<number[]> {
  const count = p.length / 3,
    head = new Int32Array(count).fill(-1),
    link = new Int32Array(tri.length),
    degree = new Uint32Array(count),
    successor = new Int32Array(count),
    owner = new Int32Array(count).fill(-1);
  // Prepend in reverse order to keep the original first face and ear order.
  let largeFan = false;
  for (let i = tri.length - 3; i >= 0; i -= 3) {
    if (i % 6144 === 0) await work.pause("Indexing planar regions", tri.length - i, tri.length);
    for (let k = 0; k < 3; k++) {
      const v = tri[i + k];
      link[i + k] = head[v];
      head[v] = i + k;
      if (++degree[v] > 128) largeFan = true;
    }
  }
  // A new diagonal must not already occur anywhere in the mesh. Keep the
  // search bounded even for a large fan produced by patch reconstruction.
  const hubs = new Set<number>();
  if (largeFan)
    for (let i = 0; i < tri.length; i++) {
      if (i % 8192 === 0) await work.pause("Indexing large planar fans", i, tri.length);
      const a = tri[i],
        b = tri[i % 3 === 2 ? i - 2 : i + 1];
      if (degree[a] > 128 && degree[b] > 128) hubs.add(edgeKey(a, b));
    }
  const hasEdge = (a: number, b: number) => {
    if (degree[a] > degree[b]) [a, b] = [b, a];
    if (degree[a] > 128) return hubs.has(edgeKey(a, b));
    for (let i = head[a]; i >= 0; i = link[i]) {
      const f = i - (i % 3);
      if (tri[f] === b || tri[f + 1] === b || tri[f + 2] === b) return true;
    }
    return false;
  };
  const blocked = new Uint8Array(count),
    removed = new Uint8Array(tri.length / 3),
    added: number[] = [],
    epsilon = step * 1e-6;
  for (let v = 0; v < count; v++) {
    if (v % 128 === 0) await work.pause("Optimising planar regions", v, count);
    if (blocked[v] || degree[v] < 3 || degree[v] > 64) continue;
    const first = head[v];
    let valid = true;
    // A single directed cycle visiting every neighbour once implies exactly
    // two incident faces per spoke, one in each direction.
    for (let corner = first; corner >= 0; corner = link[corner]) {
      const k = corner % 3,
        i = corner - k,
        a = tri[i + ((k + 1) % 3)],
        b = tri[i + ((k + 2) % 3)];
      if (owner[a] === v || blocked[a] || blocked[b]) {
        valid = false;
        break;
      }
      owner[a] = v;
      successor[a] = b;
    }
    if (!valid) continue;
    const ring = [tri[first - (first % 3) + ((first + 1) % 3)]];
    while (ring.length < degree[v]) {
      const n = successor[ring[ring.length - 1]];
      if (owner[n] !== v || ring.includes(n)) {
        valid = false;
        break;
      }
      ring.push(n);
    }
    if (!valid || successor[ring[ring.length - 1]] !== ring[0]) continue;
    let base = cross(p, ring[0], ring[1], ring[2]),
      length = Math.hypot(...base);
    for (let j = 2; length <= step * step * 1e-12 && j < ring.length - 1; j++) {
      base = cross(p, ring[0], ring[j], ring[j + 1]);
      length = Math.hypot(...base);
    }
    if (length <= step * step * 1e-12) continue;
    const n = [base[0] / length, base[1] / length, base[2] / length];
    let maxDeviation = 0;
    const origin = ring[0] * 3;
    for (let j = -1; j < ring.length; j++) {
      const i = (j < 0 ? v : ring[j]) * 3;
      const distance = Math.abs(
        n[0] * (p[i] - p[origin]) +
          n[1] * (p[i + 1] - p[origin + 1]) +
          n[2] * (p[i + 2] - p[origin + 2]),
      );
      maxDeviation = Math.max(maxDeviation, distance);
      if (distance > epsilon) {
        valid = false;
        break;
      }
    }
    if (!valid) continue;
    for (let j = -1; j < ring.length; j++) {
      const i = (j < 0 ? v : ring[j]) * 3;
      const length = Math.hypot(normals[i], normals[i + 1], normals[i + 2]);
      if (
        length === 0 ||
        (n[0] * normals[i]) / length +
          (n[1] * normals[i + 1]) / length +
          (n[2] * normals[i + 2]) / length <
          0.99999
      ) {
        valid = false;
        break;
      }
    }
    if (!valid) continue;
    // Convex ring and center inside it guarantee that replacing the fan preserves
    // its geometric footprint. Creases and concave/folded neighborhoods are kept.
    for (let j = 0; j < ring.length; j++) {
      const a = ring[j],
        b = ring[(j + 1) % ring.length],
        c = ring[(j + 2) % ring.length],
        turn = cross(p, a, b, c),
        inside = cross(p, a, b, v);
      if (
        turn.reduce((s, x, k) => s + x * n[k], 0) < -step * step * 1e-12 ||
        inside.reduce((s, x, k) => s + x * n[k], 0) < -step * step * 1e-12
      ) {
        valid = false;
        break;
      }
    }
    if (!valid) continue;
    const polygon = [...ring],
      replacement: number[] = [];
    const area = (a: number, b: number, c: number) =>
      cross(p, a, b, c).reduce((sum, value, k) => sum + value * n[k], 0);
    while (polygon.length > 3 && valid) {
      let clipped = false;
      for (let j = 0; j < polygon.length; j++) {
        const a = polygon[(j + polygon.length - 1) % polygon.length],
          b = polygon[j],
          c = polygon[(j + 1) % polygon.length];
        if (
          area(a, b, c) <= step * step * 1e-6 ||
          (successor[a] !== c && successor[c] !== a && hasEdge(a, c))
        )
          continue;
        // Keep every boundary vertex, including collinear points on a proposed diagonal.
        if (
          polygon.some(
            (id) =>
              id !== a &&
              id !== b &&
              id !== c &&
              area(a, b, id) >= -step * step * 1e-12 &&
              area(b, c, id) >= -step * step * 1e-12 &&
              area(c, a, id) >= -step * step * 1e-12,
          )
        )
          continue;
        replacement.push(a, b, c);
        polygon.splice(j, 1);
        clipped = true;
        break;
      }
      if (!clipped) valid = false;
    }
    if (valid && area(polygon[0], polygon[1], polygon[2]) > step * step * 1e-6)
      replacement.push(...polygon);
    else valid = false;
    // Preserve the original orientation and reject pathological normal fields.
    const f = first - (first % 3);
    const original = cross(p, tri[f], tri[f + 1], tri[f + 2]);
    if (original.reduce((s, x, k) => s + x * n[k], 0) <= 0) valid = false;
    if (!valid) continue;
    for (let i = first; i >= 0; i = link[i]) removed[Math.floor(i / 3)] = 1;
    for (const id of [v, ...ring]) blocked[id] = 1;
    added.push(...replacement);
    stats.planarRemoved += 2;
    stats.maxPlanarDeviation = Math.max(stats.maxPlanarDeviation, maxDeviation);
  }
  const result: number[] = [];
  for (let i = 0; i < tri.length; i += 3) {
    if (i % 6144 === 0) await work.pause("Publishing planar mesh", i, tri.length);
    if (!removed[i / 3]) result.push(tri[i], tri[i + 1], tri[i + 2]);
  }
  for (let i = 0; i < added.length; i += 3) result.push(added[i], added[i + 1], added[i + 2]);
  return result;
}

/** Bound planar cleanup to one chunk at a time before whole-model STL admission.
 * Closed planar one-rings only: curved features and all chunk boundaries stay fixed. */
export async function compactPlanarSources(
  sources: readonly ExportSource[],
  maxBytes: number | ((required: number) => number),
  work = new ExportWork(),
  optimisedChunks = true,
  onChunk?: () => void,
) {
  const output: ExportSource[] = [];
  const reductions: {
    removedTriangles: number;
    maxPlanarDeviation: number;
    removedDuplicate: number;
    removedDegenerate: number;
  }[] = [];
  let bytes = 0,
    removedTriangles = 0,
    maxPlanarDeviation = 0;
  for (const source of sources) {
    const chunks: ExportChunk[] = [];
    const reduction = {
      removedTriangles: 0,
      maxPlanarDeviation: 0,
      removedDuplicate: 0,
      removedDegenerate: 0,
    };
    for (const original of source.chunks) {
      onChunk?.();
      if (!exportCornerCount(original)) continue;
      let chunk: ExportChunk = {
        positions: original.positions,
        normals: original.normals,
        indices: original.indices,
      };
      for (let pass = 0; pass < 12; pass++) {
        work.check();
        const limit =
          typeof maxBytes === "number"
            ? maxBytes
            : maxBytes(
                bytes +
                  exportSourceEstimate([{ ...source, chunks: [chunk] }], "high", "stl")
                    .estimatedBytes,
              );
        // An exhausted budget is a memory refusal, even when the editor alone fills it.
        exportAdmission(
          [{ ...source, chunks: [chunk] }],
          "high",
          Math.max(1, limit - bytes),
          "stl",
        );
        const mesh = await optimiseMesh({ ...source, chunks: [chunk] }, "high", work, {
            preserveWinding: true,
            optimisedChunks,
          }),
          count = mesh.indices?.length ?? mesh.positions.length / 3,
          positions = new Float32Array(count * 3),
          normals = new Float32Array(count * 3);
        for (let i = 0; i < count; i++) {
          if (i % 2048 === 0) await work.pause("Preparing compact surface", i, count);
          const index = (mesh.indices?.[i] ?? i) * 3;
          if (optimisedChunks) {
            for (let axis = 0; axis < 3; axis++) {
              positions[i * 3 + axis] = mesh.positions[index + axis];
              normals[i * 3 + axis] = mesh.normals[index + axis];
            }
            continue;
          }
          positions.set(mesh.positions.subarray(index, index + 3), i * 3);
          normals.set(mesh.normals.subarray(index, index + 3), i * 3);
        }
        let stable = true;
        for (let i = 0; i < positions.length; i += 9)
          if (
            Math.hypot(...cross(positions, i / 3, i / 3 + 1, i / 3 + 2)) <=
            source.step * source.step * 1e-6
          ) {
            stable = false;
            break;
          }
        // A new sliver could collapse after physical-unit Float32 conversion. Keep the last stable chunk.
        if (!stable) break;
        reduction.removedDuplicate += mesh.stats.removedDuplicate;
        reduction.removedDegenerate += mesh.stats.removedDegenerate;
        reduction.maxPlanarDeviation = Math.max(
          reduction.maxPlanarDeviation,
          mesh.stats.maxPlanarDeviation,
        );
        const unchanged = positions.length >= exportCornerCount(chunk) * 3;
        chunk = { positions, normals };
        if (!count || unchanged) break;
      }
      reduction.removedTriangles += (exportCornerCount(original) - exportCornerCount(chunk)) / 3;
      if (!exportCornerCount(chunk)) continue;
      bytes +=
        chunk.positions.byteLength + chunk.normals.byteLength + (chunk.indices?.byteLength ?? 0);
      if (bytes > (typeof maxBytes === "number" ? maxBytes : maxBytes(bytes)))
        throw new Error("Compact surface exceeds the export memory budget. Export fewer parts.");
      chunks.push(chunk);
    }
    reductions.push(reduction);
    removedTriangles += reduction.removedTriangles;
    maxPlanarDeviation = Math.max(maxPlanarDeviation, reduction.maxPlanarDeviation);
    output.push({ ...source, chunks });
  }
  return { sources: output, removedTriangles, maxPlanarDeviation, reductions, bytes };
}
