import type { BufferGeometry } from "three";
import { type LiveMeshRegion, meshSampleReader, meshSamplingBounds } from "./live-mesh-snapshot";
import { extractRegion } from "./mesh-extraction";
import type { Bounds } from "./sdf";
import type { SparseSDFVolume } from "./sparse-sdf";

// Positions/normals are already owned by the installed geometry. Keep only
// offsets and the exact input bits, including the clipped two-sample halo.
type Entry = { samples: Uint32Array; offsets: Uint32Array };
const limit = 32;
export const LOCAL_CLAY_MAX_BYTES = limit * (21 ** 3 + 4 * 16 ** 2 + 1) * 4;

function changedRows(
  bounds: Bounds,
  halo: Bounds,
  before: Uint32Array,
  after: Uint32Array,
  span: number,
  runs: number,
) {
  const width = halo.max[0] - halo.min[0] + 1;
  const height = bounds.max[1] - bounds.min[1];
  const depth = bounds.max[2] - bounds.min[2];
  const dirty = new Uint8Array(height * depth * runs);
  let offset = 0;
  for (let z = halo.min[2]; z <= halo.max[2]; z++)
    for (let y = halo.min[1]; y <= halo.max[1]; y++, offset += width) {
      for (let i = offset; i < offset + width; i++) {
        if (before[i] === after[i]) continue;
        // A cell row samples both endpoints and up to two further samples
        // on either side for normals. Diff against the last published halo,
        // so repeated edits while the chunk waits cannot lose invalidations.
        const dy = y - bounds.min[1],
          dz = z - bounds.min[2];
        const lo = Math.max(0, dy - 3),
          hi = Math.min(height, dy + 3);
        // Mark the enclosing interval even if edits leave holes in the row.
        let last = offset + width - 1;
        if (runs > 1) while (last > i && before[last] === after[last]) last--;
        const dx = halo.min[0] - bounds.min[0] - offset,
          left = Math.max(0, Math.floor((dx + i - 3) / span)),
          right = Math.min(runs, Math.ceil((dx + last + 3) / span));
        for (let k = Math.max(0, dz - 3); k < Math.min(depth, dz + 3); k++) {
          if (left === 0 && right === runs)
            dirty.fill(1, (k * height + lo) * runs, (k * height + hi) * runs);
          else
            for (let j = lo; j < hi; j++) {
              const start = (k * height + j) * runs;
              dirty.fill(1, start + left, start + right);
            }
        }
        break;
      }
    }
  let count = 0;
  for (const value of dirty) count += value;
  return count * 4 < dirty.length * 3 ? dirty : undefined;
}

/** Merge consecutive runs in original Z/Y/X order without mutating the
 * published arrays (an Undo snapshot may still own those exact arrays). */
function mergeRows(
  prior: Entry,
  geometry: BufferGeometry,
  dirty: Uint8Array,
  offsets: Uint32Array,
  partial: ReturnType<typeof extractRegion>,
) {
  const oldPositions = geometry.getAttribute("position").array as Float32Array;
  const oldNormals = geometry.getAttribute("normal").array as Float32Array;
  let size = partial.positions.length;
  for (let i = 0; i < dirty.length; i++)
    if (!dirty[i]) size += prior.offsets[i + 1] - prior.offsets[i];
  const positions = new Float32Array(size),
    normals = new Float32Array(size);
  let write = 0;
  for (let i = 0; i < dirty.length; ) {
    const changed = dirty[i],
      source = changed ? offsets : prior.offsets;
    const begin = source[i],
      start = write;
    do {
      offsets[i] = start + source[i] - begin;
      i++;
    } while (i < dirty.length && dirty[i] === changed);
    const end = source[i];
    if (changed) {
      for (let j = begin; j < end; j++, write++) {
        positions[write] = partial.positions[j];
        normals[write] = partial.normals[j];
      }
    } else if (end > begin) {
      positions.set(oldPositions.subarray(begin, end), write);
      normals.set(oldNormals.subarray(begin, end), write);
      write += end - begin;
    }
  }
  offsets[dirty.length] = write;
  return { positions, normals, mixedSigns: true };
}

// The old and freshly extracted meshes have independent vertex numbering.
// Copy each referenced vertex once per source, retaining shared edges within
// that source and dropping vertices used only by replaced triangles.
function mergeIndexed(
  prior: Entry,
  geometry: BufferGeometry,
  dirty: Uint8Array,
  offsets: Uint32Array,
  partial: ReturnType<typeof extractRegion>,
): LiveMeshRegion | undefined {
  const oldIndices = geometry.index!.array,
    freshIndices = partial.indices!;
  let length = freshIndices.length;
  for (let i = 0; i < dirty.length; i++)
    if (!dirty[i]) length += prior.offsets[i + 1] - prior.offsets[i];
  const indices = new Uint16Array(length);
  const oldMap = new Uint32Array(geometry.getAttribute("position").count),
    freshMap = new Uint32Array(partial.positions.length / 3);
  let vertices = 0,
    written = 0;
  for (let i = 0; i < dirty.length; i++) {
    const source = dirty[i] ? offsets : prior.offsets;
    const corners = dirty[i] ? freshIndices : oldIndices;
    const map = dirty[i] ? freshMap : oldMap;
    const start = source[i],
      end = source[i + 1];
    offsets[i] = written;
    for (let j = start; j < end; j++) {
      const id = corners[j];
      if (!map[id]) {
        if (vertices === 65536) return;
        map[id] = ++vertices;
      }
      indices[written++] = map[id] - 1;
    }
  }
  offsets[dirty.length] = written;
  const positions = new Float32Array(vertices * 3),
    normals = new Float32Array(vertices * 3);
  function copy(map: Uint32Array, p: ArrayLike<number>, n: ArrayLike<number>) {
    for (let i = 0; i < map.length; i++) {
      if (!map[i]) continue;
      const dest = (map[i] - 1) * 3;
      for (let k = 0; k < 3; k++) {
        positions[dest + k] = p[i * 3 + k];
        normals[dest + k] = n[i * 3 + k];
      }
    }
  }
  copy(oldMap, geometry.getAttribute("position").array, geometry.getAttribute("normal").array);
  copy(freshMap, partial.positions, partial.normals);
  return { positions, normals, indices, mixedSigns: true };
}

/** Session-only cache for foreground sparse clay. */
export class LocalClayMesh {
  constructor(readonly span: 4 | 16 = 16) {}
  private readonly entries = new Map<number, Entry>();
  reusedChunks = 0;
  fullChunks = 0;
  get size() {
    return this.entries.size;
  }
  get bytes() {
    let total = 0;
    for (const e of this.entries.values()) total += e.samples.byteLength + e.offsets.byteLength;
    return total;
  }
  clear() {
    this.entries.clear();
  }
  extract(
    volume: SparseSDFVolume,
    id: number,
    bounds: Bounds,
    geometry: BufferGeometry | null,
    scratch: Float32Array,
    indexed = false,
  ): LiveMeshRegion {
    const halo = meshSamplingBounds(bounds, volume.dimensions);
    const size = halo.max.reduce((n, v, a) => n * (v - halo.min[a] + 1), 1);
    volume.gather(halo, scratch);
    const bits = new Uint32Array(scratch.buffer, scratch.byteOffset, size);
    const prior = this.entries.get(id);
    this.entries.delete(id);
    const runs = Math.ceil((bounds.max[0] - bounds.min[0]) / this.span);
    const dirty =
      prior && geometry && !!geometry.index === indexed
        ? changedRows(bounds, halo, prior.samples, bits, this.span, runs)
        : undefined;
    const offsets = new Uint32Array(
      runs * (bounds.max[1] - bounds.min[1]) * (bounds.max[2] - bounds.min[2]) + 1,
    );
    const extract = (dirty?: Uint8Array) =>
      extractRegion(volume, bounds, undefined, indexed, meshSampleReader(halo, scratch), false, {
        offsets,
        dirty,
        span: this.span,
      });
    let partial = extract(dirty);
    if (!partial.mixedSigns)
      return { positions: new Float32Array(), normals: new Float32Array(), mixedSigns: false };
    let result: LiveMeshRegion | undefined;
    if (dirty && prior && geometry) {
      result = indexed
        ? mergeIndexed(prior, geometry, dirty, offsets, partial)
        : mergeRows(prior, geometry, dirty, offsets, partial);
      if (result) this.reusedChunks++;
      else partial = extract();
    }
    if (!result) {
      result = {
        positions: Float32Array.from(partial.positions),
        normals: Float32Array.from(partial.normals),
        indices: partial.indices && Uint16Array.from(partial.indices),
        mixedSigns: true,
      };
      this.fullChunks++;
    }
    if (this.entries.size === limit) this.entries.delete(this.entries.keys().next().value!);
    const samples = prior?.samples ?? new Uint32Array(size);
    samples.set(bits);
    this.entries.set(id, { samples, offsets });
    return result;
  }
}
