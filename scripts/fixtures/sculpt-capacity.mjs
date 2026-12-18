// Same bounded tile as the original VR capacity test. Repeat along each axis.
export function fillSpheres(volume, radius) {
  const side = volume.resolution;
  for (let z = 0; z < 64; z++)
    for (let y = 0; y < 64; y++)
      for (let x = 0; x < 64; x++) {
        const d = Math.hypot(x - 31.5, y - 31.5, z - 31.5) - radius;
        if (d >= 4) continue;
        for (let k = z; k < side; k += 64)
          for (let j = y; j < side; j += 64)
            for (let i = x; i < side; i += 64)
              volume.writeVoxel(volume.index(i, j, k), d * volume.step);
      }
}
