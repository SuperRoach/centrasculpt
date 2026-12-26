import { Quaternion, Vector3 } from "three";
import type { DepthSample } from "./xr-depth-sample";
import { type SurfaceMode, snapSurface } from "./xr-surface-tools";

const up = new Vector3(0, 1, 0);
// All samples are relative to the viewer. A zero vector marks a missing pixel.
const patch = Array.from({ length: 25 }, () => new Vector3());

/** Estimate the surface under the view centre when the runtime has no hit.
 * One synchronous pass over the current CPU depth map, with no retained pose. */
export function depthSurface(
  depth: DepthSample,
  viewer: { x: number; y: number; z: number },
  mode: SurfaceMode = "auto",
): ReturnType<typeof snapSurface> {
  const pixels = Math.min(depth.width, depth.height);
  if (!Number.isFinite(pixels) || pixels < 24) return null;
  const eye = new Vector3().copy(viewer);
  const mean = new Vector3();
  // Five percent keeps neighbours distinct even on a rotated 24 px map.
  const step = 0.05;
  let count = 0;
  for (let i = 0; i < patch.length; i++) {
    const u = 0.5 + ((i % 5) - 2) * step;
    const v = 0.5 + (Math.floor(i / 5) - 2) * step;
    const point = patch[i];
    if (!depth.worldPoint(u, v, point)) {
      point.set(0, 0, 0);
      continue;
    }
    point.sub(eye);
    const lengthSq = point.lengthSq();
    if (!(lengthSq > 0) || !Number.isFinite(lengthSq)) return null;
    mean.add(point);
    count++;
  }
  const centre = patch[12];
  const range = centre.length();
  if (count < 22 || range < 0.18 || range > 4) return null;
  mean.divideScalar(count);

  // Average opposing chords rather than differentiating adjacent noisy pixels.
  const right = new Vector3();
  const top = new Vector3();
  for (let i = 0; i < 5; i++) {
    const a = patch[5 * i],
      b = patch[5 * i + 4];
    const c = patch[i + 20],
      d = patch[i];
    if (a.lengthSq() && b.lengthSq()) right.add(b).sub(a);
    if (c.lengthSq() && d.lengthSq()) top.add(d).sub(c);
  }
  const normal = right.cross(top).normalize();
  const ray = centre.clone().normalize();
  if (normal.dot(ray) > 0) normal.negate();
  if (!(normal.dot(ray) < -0.3)) return null;

  // Reject depth steps, corners and foreground objects even if their average
  // normal happens to look horizontal. Coarser pixels need a little more room.
  const offset = normal.dot(mean);
  const tolerance = Math.min(0.035, Math.max(0.012, range * (0.012 + 0.4 / pixels)));
  let error = 0;
  for (const point of patch) {
    if (!point.lengthSq()) continue;
    const distance = normal.dot(point) - offset;
    if (Math.abs(distance) > tolerance) return null;
    error += distance * distance;
  }
  if (error > count * (0.6 * tolerance) ** 2) return null;

  // Intersect the fitted plane with the centre ray to damp depth quantisation.
  const distance = offset / normal.dot(ray);
  if (!(distance >= 0.18 && distance <= 4)) return null;
  const position = ray.multiplyScalar(distance).add(eye);
  if (normal.y > 0.995) normal.copy(up);
  else if (Math.abs(normal.y) < 0.07) normal.setY(0).normalize();
  const orientation = new Quaternion().setFromUnitVectors(up, normal);
  return snapSurface({ position, orientation }, viewer, mode);
}
