import { Box3, Euler, type Matrix4, Quaternion, Vector3 } from "three";
import { SdfLayer } from "./layers";
import { SDFVolume } from "./sdf";

const more = "Scan a larger patch of the surface. Move slowly and fill in the gaps.";
const spacing = 0.04;
const stride = 4096;
const row = stride * stride;

// Reject isolated depth speckles before choosing the extent. Otherwise one
// stray reading can use most of the clay grid. Keep disconnected surfaces.
function supported(points: Float32Array) {
  if (!(points instanceof Float32Array) || points.length % 3 || points.length > 3 * 64000)
    throw new Error("Invalid room scan size.");
  const counts = new Map<number, number>();
  const cells = new Map<number, number>();
  for (let i = 0; i < points.length; i += 3) {
    const x = points[i],
      y = points[i + 1],
      z = points[i + 2];
    if (!(Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) <= 41))
      throw new Error("Invalid room scan positions.");
    const a = Math.round(x / spacing),
      b = Math.round(y / spacing),
      c = Math.round(z / spacing);
    const key = a + stride * b + row * c;
    if (cells.has(key)) continue;
    cells.set(key, i);
    const bin = (a >> 1) + stride * (b >> 1) + row * (c >> 1);
    counts.set(bin, (counts.get(bin) ?? 0) + 1);
  }
  const chosen: number[] = [];
  const bounds = new Box3(),
    p = new Vector3();
  let longest = 0;
  const first = new Vector3(),
    axis = new Vector3();
  for (const i of cells.values()) {
    p.fromArray(points, i);
    const bin =
      (Math.round(p.x / spacing) >> 1) +
      stride * (Math.round(p.y / spacing) >> 1) +
      row * (Math.round(p.z / spacing) >> 1);
    let nearby = 0;
    for (let z = -1; z <= 1 && nearby < 3; z++)
      for (let y = -1; y <= 1 && nearby < 3; y++)
        for (let x = -1; x <= 1 && nearby < 3; x++)
          nearby += counts.get(bin + x + stride * y + row * z) ?? 0;
    if (nearby < 3) continue;
    if (!chosen.length) first.copy(p);
    chosen.push(i);
    bounds.expandByPoint(p);
    if (p.distanceToSquared(first) > longest) {
      longest = p.distanceToSquared(first);
      axis.subVectors(p, first);
    }
  }
  // Planar samples are useful (for example a shelf). A line isn't a surface.
  if (chosen.length < 12 || longest < spacing ** 2 * 4) throw new Error(more);
  axis.normalize();
  if (!chosen.some((i) => p.fromArray(points, i).sub(first).cross(axis).lengthSq() >= spacing ** 2))
    throw new Error(more);
  return { chosen, bounds };
}

function pose(matrix: Matrix4) {
  const axes = new Vector3(),
    quaternion = new Quaternion();
  matrix.decompose(new Vector3(), quaternion, axes);
  const e = matrix.elements;
  if (
    !e.every(Number.isFinite) ||
    e[3] ||
    e[7] ||
    e[11] ||
    Math.abs(e[15] - 1) > 1e-9 ||
    !(matrix.determinant() > 0) ||
    Math.max(Math.abs(axes.y - axes.x), Math.abs(axes.z - axes.x)) > axes.x * 1e-5 ||
    !Number.isFinite(quaternion.lengthSq()) ||
    Math.abs(quaternion.lengthSq() - 1) > 1e-6
  )
    throw new Error("Recenter the model before making scan clay.");
  const { x, y, z } = new Euler().setFromQuaternion(quaternion.normalize(), "XYZ");
  return { factor: axes.x, rotation: [x, y, z] as [number, number, number] };
}

/** Build a closed, editable shell around measured surfaces. No normals or
 * observations behind the surfaces are available, so don't fill interiors.
 * projectFromTracking includes the current physical scale and orientation. */
export function scanClay(points: Float32Array, projectFromTracking: Matrix4): SdfLayer {
  const { factor, rotation } = pose(projectFromTracking);
  const { chosen, bounds } = supported(points);
  const centre = bounds.getCenter(new Vector3());
  const size = bounds.getSize(new Vector3());
  const longest = Math.max(size.x, size.y, size.z);
  const n = longest > 2.2 ? 96 : 64;
  const step = Math.max(0.012, longest / (n - 11));
  const volume = new SDFVolume(n, 1.6, false);
  const scale = (factor * step) / volume.step;
  const layer = new SdfLayer(volume, {
    name: "Room scan",
    transform: {
      position: centre.clone().applyMatrix4(projectFromTracking).toArray(),
      rotation,
      scale: [scale, scale, scale],
    },
  });

  // A narrow band of squared distances around each sample. Keep a positive
  // border on all six faces and a minimum thickness for the mesher.
  const mid = (n - 1) / 2;
  const radius = Math.max(spacing / step, 1.55);
  const band = radius + 2,
    limit = band * band;
  const field = volume.values;
  field.fill(limit);
  for (const i of chosen) {
    const cx = mid + (points[i] - centre.x) / step;
    const cy = mid + (points[i + 1] - centre.y) / step;
    const cz = mid + (points[i + 2] - centre.z) / step;
    const left = Math.max(0, Math.ceil(cx - band));
    const right = Math.min(n - 1, Math.floor(cx + band));
    const bottom = Math.max(0, Math.ceil(cy - band));
    const top = Math.min(n - 1, Math.floor(cy + band));
    const last = Math.min(n - 1, Math.floor(cz + band));
    for (let z = Math.max(0, Math.ceil(cz - band)); z <= last; z++) {
      const dz = (z - cz) ** 2;
      for (let y = bottom; y <= top; y++) {
        const yz = dz + (y - cy) ** 2;
        if (yz >= limit) continue;
        let k = volume.index(left, y, z);
        for (let x = left; x <= right; x++, k++) {
          const next = yz + (x - cx) ** 2;
          if (next < field[k]) field[k] = next;
        }
      }
    }
  }
  // A short symmetric filter softens individual points without merging
  // separated parts of the scan. Distances are stored in layer-local units.
  for (let i = 0; i < field.length; i++) field[i] = (Math.sqrt(field[i]) - radius) * volume.step;
  const src = field.slice();
  const plane = n * n;
  for (let z = 1; z < n - 1; z++)
    for (let y = 1; y < n - 1; y++) {
      let k = volume.index(1, y, z);
      for (let x = 1; x < n - 1; x++, k++)
        field[k] =
          (2 * src[k] +
            src[k - 1] +
            src[k + 1] +
            src[k - n] +
            src[k + n] +
            src[k - plane] +
            src[k + plane]) /
          8;
    }
  return layer;
}
