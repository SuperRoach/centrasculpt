import { sculptMask } from "./sculpt-mask";
import { sculptPaint } from "./sculpt-paint";
import { SDFVolume } from "./sdf";
import { SparseSDFVolume } from "./sparse-sdf";
import type { VolumeStore } from "./volume-store";
import { requireLegacyCubicGrid } from "./volume-store";
export const DEFAULT_RESOLUTION = 64;
export const MAX_RESOLUTION = 192;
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
