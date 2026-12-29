// Same bounded tile as the original VR capacity test. Repeat along each axis.
export function fillSpheres(volume, radius, innerRadius = 0) {
  const side = volume.resolution;
  for (let z = 0; z < 64; z++)
    for (let y = 0; y < 64; y++)
      for (let x = 0; x < 64; x++) {
        const r = Math.hypot(x - 31.5, y - 31.5, z - 31.5);
        const d = innerRadius ? Math.max(r - radius, innerRadius - r) : r - radius;
        if (d >= 4) continue;
        for (let k = z; k < side; k += 64)
          for (let j = y; j < side; j += 64)
            for (let i = x; i < side; i += 64)
              volume.writeVoxel(volume.index(i, j, k), d * volume.step);
      }
}

// Every isolated negative sample touches 24 tetrahedra.
export function fillIsolated(clay, side, count) {
  for (let i = 0; i < count; i++) {
    const x = i % side,
      y = Math.floor(i / side) % side,
      z = Math.floor(i / (side * side));
    clay.writeVoxel(clay.index(2 * x + 1, 2 * y + 1, 2 * z + 1), -0.1);
  }
}

// Six adjacent samples contribute 128 triangles.
function fillCluster(clay, zOffset) {
  for (const x of [1, 2])
    for (const [y, z] of [
      [1, 1],
      [2, 1],
      [1, 2],
    ])
      clay.writeVoxel(clay.index(x, y, z + zOffset), -0.1);
}

export function fillTwoMillion(clay, tail = clay) {
  fillIsolated(clay, 44, 83_328);
  fillCluster(tail, tail === clay ? 88 : 0);
}

// A 97³ or larger grid fits 104,163 isolated samples and an 88-triangle square.
// The square can also live in a separate hidden layer to test aggregate limits.
export function fillTwoAndHalfMillion(clay, tail = clay) {
  fillIsolated(clay, 48, 104_163);
  for (const x of [1, 2])
    for (const y of [1, 2]) tail.writeVoxel(tail.index(x, y, tail === clay ? 94 : 1), -0.1);
}

// A 101³ or larger grid fits exactly 50³ isolated samples. Move the final
// sample to a hidden layer when checking the project-wide limit.
export function fillThreeMillion(clay, tail = clay) {
  fillIsolated(clay, 50, 50 ** 3 - 1);
  const n = tail === clay ? 99 : 1;
  tail.writeVoxel(tail.index(n, n, n), -0.1);
}

// A 109³ grid holds 145,828 isolated samples plus the 128-triangle cluster.
// Reserve the last isolated sample for a hidden layer when testing aggregate limits.
export function fillThreeAndHalfMillion(clay, tail = clay) {
  fillIsolated(clay, 53, 145_828 - 1);
  fillCluster(clay, 104);
  const n = tail === clay ? 107 : 1;
  tail.writeVoxel(tail.index(n, n, n), -0.1);
}
