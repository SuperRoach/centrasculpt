import { type AdaptiveRecord, detailLayout, interpolate } from "./adaptive-record";
import { extractTransition, outside, padded } from "./adaptive-transition";
import type { SdfLayer } from "./layers";
import { MAX_PROJECT_TRIANGLES, object } from "./project-format";
import type { Bounds } from "./sdf";
import { SparseSDFVolume } from "./sparse-sdf";
import type { Vec3 } from "./transform";

const encoding = "dyadic-overrides-f32-le";
function invalid(): never {
  throw Error("Invalid or damaged local detail record.");
}
function parent(layer: SdfLayer) {
  if (
    !(layer.volume instanceof SparseSDFVolume) ||
    layer.detail ||
    layer.assemblyPart ||
    layer.procedural ||
    layer.primitive ||
    layer.array ||
    layer.operation !== "union" ||
    layer.booleanModifiers?.length
  )
    invalid();
  return layer.volume;
}

// Hash the parent stencil and the exact little-endian override words. Stable
// project/layer IDs are deliberately excluded so Library duplication is safe.
function fingerprint(volume: SparseSDFVolume, detail: AdaptiveRecord) {
  let hash = 2166136261;
  const add = (word: number) => {
    hash = Math.imul(hash ^ word, 16777619);
  };
  const f = new Float32Array(1),
    u = new Uint32Array(f.buffer);
  const { box, factor, words } = detail;
  for (const n of [
    factor,
    ...box.min,
    ...box.max,
    volume.resolution,
    ...volume.latticeMin,
    ...volume.dimensions,
  ])
    add(n);
  f[0] = volume.extent;
  add(u[0]);
  const region = padded(box, 3),
    dims = volume.dimensions,
    read = volume.prepareSampleReader();
  for (let z = Math.max(0, region.min[2]); z <= Math.min(dims[2] - 1, region.max[2]); z++)
    for (let y = Math.max(0, region.min[1]); y <= Math.min(dims[1] - 1, region.max[1]); y++)
      for (let x = Math.max(0, region.min[0]); x <= Math.min(dims[0] - 1, region.max[0]); x++) {
        f[0] = read(x, y, z);
        add(u[0]);
      }
  for (const word of words) add(word);
  return hash >>> 0;
}

export function descriptor(layer: SdfLayer, byteOffset: number) {
  const d = layer.adaptive;
  if (!d) return;
  return {
    encoding,
    box: d.box,
    factor: d.factor,
    byteOffset,
    count: d.words.length / 2,
    checksum: fingerprint(parent(layer), d),
  };
}
export function parseDetail(
  value: unknown,
  dimensions: Vec3,
  latticeMin: Vec3,
  byteOffset: number,
  available: number,
) {
  const r = object(value),
    box = r.box as Bounds;
  if (
    r.encoding !== encoding ||
    typeof r.factor !== "number" ||
    r.byteOffset !== byteOffset ||
    typeof r.count !== "number" ||
    !Number.isSafeInteger(r.count) ||
    r.count < 1 ||
    r.count * 8 > available
  )
    invalid();
  const { samples } = detailLayout({ dimensions, latticeMin }, box, r.factor);
  if (r.count > samples) invalid();
  return {
    box: { min: box.min, max: box.max },
    factor: r.factor,
    bytes: r.count * 8,
    checksum: r.checksum,
    samples,
  };
}
export function readDetail(
  layer: SdfLayer,
  view: DataView,
  start: number,
  plan: ReturnType<typeof parseDetail>,
) {
  const words = new Uint32Array(plan.bytes / 4);
  for (let i = 0; i < words.length; i++) words[i] = view.getUint32(start + 4 * i, true);
  const record = { box: plan.box, factor: plan.factor, words };
  if (plan.checksum !== fingerprint(parent(layer), record)) invalid();
  layer.adaptive = record;
}

// Two planes of signs suffice. Reuse the native tetrahedron table for both
// grids, subtracting exactly the replaced coarse cells, including the shell.
function gridTriangles(
  box: Bounds,
  negative: (x: number, y: number, z: number) => boolean,
  table: number[],
) {
  const [x0, y0, z0] = box.min,
    [x1, y1, z1] = box.max,
    w = x1 - x0 + 1;
  let lower = new Uint8Array(w * (y1 - y0 + 1)),
    upper = new Uint8Array(lower.length),
    count = 0;
  for (let z = z0; z <= z1; z++) {
    let at = 0;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) upper[at++] = +negative(x, y, z);
    if (z !== z0)
      for (let y = y0; y < y1; y++) {
        let i = (y - y0) * w;
        for (let x = x0; x < x1; x++, i++) {
          const mask =
            lower[i] |
            (lower[i + 1] << 1) |
            (lower[i + w + 1] << 2) |
            (lower[i + w] << 3) |
            (upper[i] << 4) |
            (upper[i + 1] << 5) |
            (upper[i + w + 1] << 6) |
            (upper[i + w] << 7);
          count += table[mask];
        }
        if (count > MAX_PROJECT_TRIANGLES) throw Error("Local detail exceeds the triangle limit.");
      }
    [lower, upper] = [upper, lower];
  }
  return count;
}
export function detailTriangleDelta(layer: SdfLayer, table: number[]) {
  const d = layer.adaptive;
  if (!d) return 0;
  const volume = parent(layer),
    { box, factor, words } = d;
  const {
    inner,
    dimensions: [nx, ny],
    samples,
  } = detailLayout(volume, box, factor, volume.pageLimit);
  if (
    !(words instanceof Uint32Array) ||
    !words.length ||
    words.length % 2 ||
    words.length > samples * 2
  )
    invalid();
  const values = new Float32Array(words.buffer, words.byteOffset, words.length);
  for (let i = 0; i < words.length; i += 2) {
    const id = words[i],
      x = id % nx,
      row = Math.floor(id / nx),
      y = row % ny,
      z = Math.floor(row / ny),
      v = values[i + 1];
    if (
      (i && id <= words[i - 2]) ||
      !Number.isFinite(v) ||
      Math.abs(v) > volume.defaultValue ||
      x < inner.min[0] ||
      x > inner.max[0] ||
      y < inner.min[1] ||
      y > inner.max[1] ||
      z < inner.min[2] ||
      z > inner.max[2]
    )
      invalid();
  }
  const read = volume.prepareSampleReader(),
    outer = padded(box, 1);
  const baseline = (x: number, y: number, z: number) =>
    Math.fround(interpolate(read, x / factor, y / factor, z / factor));
  let cursor = 0;
  const fine = gridTriangles(
    inner,
    (x, y, z) => {
      if (words[cursor] === x + nx * (y + ny * z)) {
        cursor += 2;
        return values[cursor - 1] < 0;
      }
      return baseline(x, y, z) < 0;
    },
    table,
  );
  const coarse = gridTriangles(outer, (x, y, z) => read(x, y, z) < 0, table);
  function boundary([x, y, z]: Vec3) {
    const id = x + nx * (y + ny * z);
    let lo = 0,
      hi = words.length / 2;
    while (lo < hi) {
      const m = (lo + hi) >>> 1;
      if (words[2 * m] < id) lo = m + 1;
      else hi = m;
    }
    return words[2 * lo] === id ? values[2 * lo + 1] : baseline(x, y, z);
  }
  let shell = 0;
  // One transition cell at a time bounds validation scratch independently
  // of the input. Count sign configurations without creating mesh buffers.
  for (const slab of outside(outer, box))
    for (let z = slab.min[2]; z < slab.max[2]; z++)
      for (let y = slab.min[1]; y < slab.max[1]; y++)
        for (let x = slab.min[0]; x < slab.max[0]; x++) {
          shell += extractTransition(
            volume,
            volume,
            inner,
            factor,
            { min: [x, y, z], max: [x + 1, y + 1, z + 1] },
            invalid,
            boundary,
          ).count;
        }
  return Math.max(0, fine + shell - coarse);
}
