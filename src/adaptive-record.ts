import { padded, scaled } from "./adaptive-transition";
import type { Bounds } from "./sdf";
import { MAX_SDF_PAGES, MAX_SPARSE_AXIS, type SparseSDFVolume } from "./sparse-sdf";
import type { Vec3 } from "./transform";

// Immutable, sorted pairs of global fine-grid indices and exact replacement
// Float32 bits. Untouched samples always come from the original coarse field.
export type AdaptiveRecord = {
  extraTriangles?: number;
  box: Bounds;
  factor: number;
  words: Uint32Array;
};
export const recordBytes = (record?: AdaptiveRecord) =>
  record ? record.words.byteLength + 256 : 0;
export const copyRecord = (record: AdaptiveRecord): AdaptiveRecord => ({
  extraTriangles: record.extraTriangles,
  box: structuredClone(record.box),
  factor: record.factor,
  words: record.words.slice(),
});
export const nativeScratch = 2 * 1024 ** 2;

export function detailLayout(
  source: Pick<SparseSDFVolume, "dimensions" | "latticeMin">,
  box: Bounds,
  factor: number,
  pageLimit = MAX_SDF_PAGES,
) {
  const dims = source.dimensions,
    origin = source.latticeMin;
  if (
    ![2, 4, 8, 16].includes(factor) ||
    !Array.isArray(box?.min) ||
    !Array.isArray(box?.max) ||
    box.min.length !== 3 ||
    box.max.length !== 3 ||
    dims.some(
      (n, a) =>
        !Number.isSafeInteger(box.min[a]) ||
        !Number.isSafeInteger(box.max[a]) ||
        box.min[a] < 1 ||
        box.max[a] > n - 2 ||
        box.max[a] <= box.min[a] ||
        box.max[a] - box.min[a] > 32,
    )
  )
    throw Error("Choose an interior box of at most 32 cells per side.");
  const dimensions = dims.map((n) => (n - 1) * factor + 1) as Vec3;
  if (dimensions.some((n, a) => n > MAX_SPARSE_AXIS || origin[a] * factor < -MAX_SPARSE_AXIS))
    throw Error("Local detail exceeds the logical axis limit. Choose a lower factor.");
  const inner = scaled(box, factor),
    halo = padded(inner, 2);
  const pages = halo.min.reduce(
    (total, n, a) =>
      total *
      (Math.floor((halo.max[a] + origin[a] * factor) / 8) -
        Math.floor((n + origin[a] * factor) / 8) +
        1),
    1,
  );
  if (pages > pageLimit) throw Error("Local detail exceeds the sparse page limit. Shrink the box.");
  const samples = inner.min.reduce((n, x, a) => n * (inner.max[a] - x + 1), 1);
  return { inner, pages, dimensions, samples };
}

/** Direct dyadic interpolation, with no rounding at intermediate levels. */
export function interpolate(
  read: (x: number, y: number, z: number) => number,
  x: number,
  y: number,
  z: number,
) {
  const a = Math.floor(x),
    b = Math.floor(y),
    c = Math.floor(z),
    u = x - a,
    v = y - b,
    w = z - c;
  if (!u && !v && !w) return read(a, b, c);
  let sum = 0;
  for (let k = 0; k <= (w ? 1 : 0); k++)
    for (let j = 0; j <= (v ? 1 : 0); j++)
      for (let i = 0; i <= (u ? 1 : 0); i++)
        sum += read(a + i, b + j, c + k) * (i ? u : 1 - u) * (j ? v : 1 - v) * (k ? w : 1 - w);
  return sum;
}

// Replace just the changed rows of the last immutable edit record. A counting
// pass reserves the exact payload before allocating it. No scan of the full tile.
export function captureDetailEdits(
  source: SparseSDFVolume,
  fine: SparseSDFVolume,
  box: Bounds,
  factor: number,
  dirty: Bounds,
  previous: AdaptiveRecord | undefined,
  admit: (bytes: number) => void,
): AdaptiveRecord | undefined {
  const inner = scaled(box, factor),
    read = source.prepareSampleReader();
  const lo = dirty.min.map((x, a) => Math.max(x, inner.min[a])),
    hi = dirty.max.map((x, a) => Math.min(x, inner.max[a]));
  const old = previous?.words;
  function merge(out?: Uint32Array) {
    const f32 = out && new Float32Array(out.buffer);
    let cursor = 0,
      offset = 0;
    function copyUntil(bound: number) {
      const start = cursor;
      if (!old) return;
      while (cursor < old.length && old[cursor] < bound) cursor += 2;
      if (out && cursor > start) out.set(old.subarray(start, cursor), offset);
      offset += cursor - start;
    }
    for (let z = lo[2]; z <= hi[2]; z++)
      for (let y = lo[1]; y <= hi[1]; y++) {
        const start = fine.index(lo[0], y, z),
          end = fine.index(hi[0], y, z);
        copyUntil(start);
        if (old) while (cursor < old.length && old[cursor] <= end) cursor += 2;
        for (let x = lo[0]; x <= hi[0]; x++) {
          const value = fine.readSample(x, y, z);
          if (Object.is(value, Math.fround(interpolate(read, x / factor, y / factor, z / factor))))
            continue;
          if (!Number.isFinite(value) || Math.abs(value) > source.defaultValue)
            throw Error("Invalid local detail value.");
          if (out && f32) {
            out[offset] = start + x - lo[0];
            f32[offset + 1] = value;
          }
          offset += 2;
        }
      }
    copyUntil(Infinity);
    return offset;
  }
  const length = merge();
  if (!length) return;
  admit(length * 4 + 256);
  const words = new Uint32Array(length);
  merge(words);
  return { box: structuredClone(box), factor, words };
}
