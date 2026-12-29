import { sculptMask } from "./sculpt-mask";
import { sculptPaint } from "./sculpt-paint";
import { SDFVolume } from "./sdf";
import { MAX_SPARSE_AXIS, SparseSDFVolume, sparsePageCoordinates } from "./sparse-sdf";
import type { Vec3 } from "./transform";
import type { VolumeStore } from "./volume-store";
import { requireLegacyCubicGrid } from "./volume-store";
export const DEFAULT_RESOLUTION = 64;
export const MAX_RESOLUTION = 192;
// A sparse copy inserts midpoints without reserving every sample in the enclosing cube.
// Keep dense, resampling, page, and archive byte limits independent of this finer lattice.
export const MAX_SPARSE_RESOLUTION = MAX_RESOLUTION * 2 - 1;
export function canRefineSparse(volume: VolumeStore): boolean {
  return (
    volume instanceof SparseSDFVolume &&
    volume.resolution * 2 - 1 <= MAX_SPARSE_RESOLUTION &&
    volume.dimensions.every((n) => 2 * n - 1 <= MAX_SPARSE_AXIS) &&
    volume.latticeMin.every((i) => 2 * i >= -MAX_SPARSE_AXIS)
  );
}
/** Trilinear resampling in unchanged world bounds. This changes topology/detail and starts new history. */
export function resampleVolume(
  source: VolumeStore,
  resolution: number,
): SDFVolume | SparseSDFVolume {
  requireLegacyCubicGrid(source, "Resolution resampling");
  if (!Number.isInteger(resolution) || resolution < 3 || resolution > MAX_RESOLUTION)
    throw new Error("Resolution must be an integer from 3 to 192.");
  const sparse = source instanceof SparseSDFVolume,
    target = sparse
      ? new SparseSDFVolume(resolution, source.extent)
      : new SDFVolume(resolution, source.extent, false),
    n = source.resolution;
  const samples = source.getDenseView(),
    read = sparse
      ? source.prepareSampleReader()
      : (x: number, y: number, z: number) => {
          const index = source.index(x, y, z);
          return samples ? samples[index] : source.readVoxel(index);
        };
  for (let z = 0; z < resolution; z++)
    for (let y = 0; y < resolution; y++)
      for (let x = 0; x < resolution; x++) {
        const gx = (x * (n - 1)) / (resolution - 1),
          gy = (y * (n - 1)) / (resolution - 1),
          gz = (z * (n - 1)) / (resolution - 1);
        const ix = Math.min(n - 2, Math.floor(gx)),
          iy = Math.min(n - 2, Math.floor(gy)),
          iz = Math.min(n - 2, Math.floor(gz));
        const tx = gx - ix,
          ty = gy - iy,
          tz = gz - iz;
        let value = 0;
        for (let dz = 0; dz < 2; dz++)
          for (let dy = 0; dy < 2; dy++)
            for (let dx = 0; dx < 2; dx++)
              value +=
                read(ix + dx, iy + dy, iz + dz) *
                (dx ? tx : 1 - tx) *
                (dy ? ty : 1 - ty) *
                (dz ? tz : 1 - tz);
        target.writeVoxel(target.index(x, y, z), value);
      }
  const mask = sculptMask(source),
    nextMask = sculptMask(target);
  if (!mask.empty)
    for (let z = 0; z < resolution; z++)
      for (let y = 0; y < resolution; y++)
        for (let x = 0; x < resolution; x++)
          nextMask.write(
            target.index(x, y, z),
            mask.sample({
              x: target.coordinate(x, 0),
              y: target.coordinate(y, 1),
              z: target.coordinate(z, 2),
            }),
          );
  const paint = sculptPaint(source),
    nextPaint = sculptPaint(target);
  if (!paint.empty)
    for (let z = 0; z < resolution; z++)
      for (let y = 0; y < resolution; y++)
        for (let x = 0; x < resolution; x++) {
          const p = {
              x: target.coordinate(x, 0),
              y: target.coordinate(y, 1),
              z: target.coordinate(z, 2),
            },
            id = target.index(x, y, z);
          paint.channels.forEach((c, k) => {
            nextPaint.channels[k].write(id, c.sample(p));
          });
        }
  return target;
}

/** Insert one midpoint per interval. Even indices retain the exact original
 * values and both ends of each expanded axis stay in the same place. */
export async function refineSparse(
  source: SparseSDFVolume,
  reserve: (bytes: number) => void,
  pause: () => Promise<void>,
) {
  const n = source.resolution * 2 - 1;
  if (!canRefineSparse(source))
    throw new Error(
      "Doubling detail would exceed the sparse grid limit. Use a separate detail layer.",
    );
  const origin = source.latticeMin;
  const dimensions = source.dimensions.map((d) => 2 * d - 1) as Vec3;
  const target = new SparseSDFVolume(n, source.extent, undefined, {
    dimensions,
    latticeMin: origin.map((i) => 2 * i) as Vec3,
  });
  target.admitAllocation = reserve;
  const read = source.prepareSampleReader();
  let deadline = performance.now() + 4;
  function midpoint(x: number, y: number, z: number, sample: typeof read) {
    const i = x >> 1,
      j = y >> 1,
      k = z >> 1;
    if (!((x | y | z) & 1)) return sample(i, j, k);
    let sum = 0;
    for (let dz = 0; dz <= (z & 1); dz++)
      for (let dy = 0; dy <= (y & 1); dy++)
        for (let dx = 0; dx <= (x & 1); dx++) sum += sample(i + dx, j + dy, k + dz);
    return sum / (1 << ((x & 1) + (y & 1) + (z & 1)));
  }
  for (const key of source.pageIds()) {
    const start = sparsePageCoordinates(key).map((v, a) => (v * 8 - origin[a]) * 2);
    const end = start.map((v, a) => Math.min(v + 15, dimensions[a] - 1));
    for (let z = Math.max(start[2] - 1, 0); z <= end[2]; z++)
      for (let y = Math.max(start[1] - 1, 0); y <= end[1]; y++)
        for (let x = Math.max(start[0] - 1, 0); x <= end[0]; x++) {
          const value = midpoint(x, y, z, read);
          if (value !== source.defaultValue) target.writeVoxel(target.index(x, y, z), value);
        }
    if (performance.now() >= deadline) {
      await pause();
      deadline = performance.now() + 4;
    }
  }
  target.admitAllocation = undefined;
  // Paint and mask can extend beyond stored SDF pages. Visit their own
  // support, including the interpolation halo of each non-default sample.
  const [nx, ny, nz] = source.dimensions;
  const channels = [sculptMask(source), ...sculptPaint(source).channels];
  const outputs = [sculptMask(target), ...sculptPaint(target).channels];
  for (const [c, channel] of channels.entries()) {
    const out = outputs[c],
      snapshot = channel.snapshot();
    out.restore({ ...snapshot, pages: new Map(), minimum: target.latticeMin, dimensions });
    const sample = (x: number, y: number, z: number) => channel.read(source.index(x, y, z));
    for (const [id, page] of snapshot.pages) {
      for (let i = 0; i < page.length; i++) {
        const index = id * page.length + i;
        if (index >= nx * ny * nz || page[i] === snapshot.base) continue;
        const a = 2 * (index % nx),
          b = 2 * (Math.floor(index / nx) % ny),
          d = 2 * Math.floor(index / (nx * ny));
        for (let z = Math.max(0, d - 1); z <= Math.min(d + 1, dimensions[2] - 1); z++)
          for (let y = Math.max(0, b - 1); y <= Math.min(b + 1, dimensions[1] - 1); y++)
            for (let x = Math.max(0, a - 1); x <= Math.min(a + 1, dimensions[0] - 1); x++)
              out.write(target.index(x, y, z), midpoint(x, y, z, sample), reserve);
      }
      if (performance.now() >= deadline) {
        await pause();
        deadline = performance.now() + 4;
      }
    }
  }
  return target;
}
