import {
  type BufferGeometry,
  CylinderGeometry,
  Group,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  type PerspectiveCamera,
  Quaternion,
  SphereGeometry,
  type Vector2,
  Vector3,
} from "three";

import type { SurfacePose } from "./xr-alignment";
import type { DepthSample } from "./xr-depth-sample";

type Point = { x: number; y: number; z: number };
export type SurfaceMode = "auto" | "horizontal" | "wall";
const up = new Vector3(0, 1, 0);

function finite(point: Point) {
  return Number.isFinite(point.x) && Number.isFinite(point.y) && Number.isFinite(point.z);
}

/** Filter hand shake without delaying a new hit, deliberate move or surface change.
 * Measurement and alignment use raw poses. */
export function aimSurface(
  reticle: { position: Vector3; quaternion: Quaternion },
  hit: SurfacePose,
  elapsed: number,
) {
  const { position, quaternion } = reticle;
  const distance = position.distanceTo(hit.point);
  const angle = quaternion.angleTo(hit.rotation);
  if (!(elapsed > 0 && elapsed < 180) || distance >= 0.04 || angle >= 0.24) {
    position.copy(hit.point);
    quaternion.copy(hit.rotation);
    return;
  }
  const follow = Math.max(distance / 0.04, angle / 0.24);
  const gain = 1 - Math.exp(-elapsed / 65) * (1 - follow * follow);
  position.lerp(hit.point, gain);
  quaternion.slerp(hit.rotation, gain);
}

export class PlacementPulses {
  private ready = false;
  signal(event: "ready" | "placed", host = window) {
    if (event === "ready" && this.ready) return;
    this.ready = true;
    try {
      if (!host.matchMedia?.("(prefers-reduced-motion: reduce)").matches)
        host.navigator.vibrate?.(event === "ready" ? 9 : 18);
    } catch {
      // Placement still works when the browser blocks vibration.
    }
  }
}

/** Require solid support at the start of a slide and a measured drop at the
 * destination. Missing samples, a hand in front or a wall don't count. */
export function pastTableEdge(depth: DepthSample, start: Vector3, surface: SurfacePlacement) {
  const pixels = Math.min(depth.width, depth.height);
  const normal = up.clone().applyQuaternion(surface.rotation);
  if (pixels < 24 || normal.y < 0.9 || start.distanceToSquared(surface.contact) < 0.04 ** 2)
    return false;
  const uv = new Vector3();
  const point = new Vector3();
  const step = 1.5 / pixels;
  const patch = (target: Vector3, drop: boolean) => {
    if (!depth.project(target, uv) || uv.z > 3) return false;
    let matches = 0;
    for (let i = 0; i < 5; i++) {
      const u = uv.x + (i === 1 ? step : i === 2 ? -step : 0);
      const v = uv.y + (i === 3 ? step : i === 4 ? -step : 0);
      if (depth.worldPoint(u, v, point)) {
        const height = normal.dot(point.sub(surface.contact));
        if (drop ? height < -0.09 : Math.abs(height) <= 0.035) matches++;
      }
      if (i === 0 && !matches) return false;
    }
    return matches >= 4;
  };
  return patch(start, false) && patch(surface.contact, true);
}

/** Keep the physical anchor at its original point. Slides change only the
 * contact point, expressed in metres on the anchor's local XZ plane. */
export class SurfacePlacement {
  readonly point = new Vector3();
  readonly rotation = new Quaternion();
  readonly contact = new Vector3();
  private readonly shift = new Vector3();
  private lostAt?: number;
  private recovery?: { start: number; from: SurfacePose; target: SurfacePose };

  interrupt(now: number) {
    this.lostAt ??= now;
    this.recovery = undefined;
  }

  // The runtime can stop reporting changes as soon as a pose steadies.
  // Finish the correction from its last known update while located.
  resume(pose: SurfacePose | undefined, now: number): SurfacePose | undefined {
    if (this.lostAt !== undefined) {
      if (pose && now - this.lostAt < 1200)
        this.recovery = {
          start: now,
          from: { point: this.point.clone(), rotation: this.rotation.clone() },
          target: pose,
        };
      this.lostAt = undefined;
    }
    const recovery = this.recovery;
    if (!recovery) return pose;
    if (pose) recovery.target = pose;
    const { from, target } = recovery;
    const t = (now - recovery.start) / 140;
    if (
      t >= 1 ||
      t < 0 ||
      from.point.distanceToSquared(target.point) > 0.1 ** 2 ||
      from.rotation.angleTo(target.rotation) > 0.3
    ) {
      this.recovery = undefined;
      return target;
    }
    const gain = t * t * (3 - 2 * t);
    return {
      point: new Vector3().lerpVectors(from.point, target.point, gain),
      rotation: new Quaternion().slerpQuaternions(from.rotation, target.rotation, gain),
    };
  }

  constructor(point: Vector3, rotation: Quaternion, offset?: number[]) {
    if (offset) this.shift.set(offset[0], 0, offset[1]);
    this.refine(point, rotation);
  }

  get offset() {
    return [this.shift.x, this.shift.z];
  }

  refine(point: Vector3, rotation: Quaternion) {
    this.point.copy(point);
    this.rotation.copy(rotation);
    this.contact.copy(this.shift).applyQuaternion(rotation).add(point);
  }

  // Use both original touches as the baseline. Browsers deliver one finger
  // at a time, even for a centred pinch or a perfectly parallel slide.
  beginGesture(a: Vector2, b: Vector2) {
    const start = a.clone().add(b).multiplyScalar(0.5);
    const initial = this.shift.clone();
    const span = Math.max(12, a.distanceTo(b));
    const ray = new Vector3();
    const eye = new Vector3();
    const inverse = new Quaternion();
    return (
      first: Vector2,
      second: Vector2,
      camera: PerspectiveCamera,
      width: number,
      height: number,
    ) => {
      const dx = (first.x + second.x) / 2 - start.x;
      const dy = (first.y + second.y) / 2 - start.y;
      const ratio = Math.max(12, first.distanceTo(second)) / span;
      if (dx === 0 && dy === 0) {
        this.shift.copy(initial);
      } else {
        // Project the base, rather than the fingers, so touching the top of
        // tall clay doesn't send the model racing towards the horizon.
        const projected = ray
          .copy(initial)
          .applyQuaternion(this.rotation)
          .add(this.point)
          .project(camera);
        if (projected.z < -1 || projected.z > 1 || !(width > 0 && height > 0)) return ratio;
        inverse.copy(this.rotation).invert();
        eye.copy(camera.position).sub(this.point).applyQuaternion(inverse);
        ray
          .set(projected.x + (2 * dx) / width, projected.y - (2 * dy) / height, 0)
          .unproject(camera)
          .sub(camera.position)
          .normalize()
          .applyQuaternion(inverse);
        // Keep the last good position for grazing, behind-camera or invalid rays.
        if (!(eye.y > 0 && ray.y < -0.05)) return ratio;
        const distance = -eye.y / ray.y;
        const target = eye.addScaledVector(ray, distance).setY(0);
        if (!(distance >= 0.08 && target.lengthSq() <= 30 ** 2)) return ratio;
        this.shift.copy(target);
      }
      this.contact.copy(this.shift).applyQuaternion(this.rotation).add(this.point);
      return ratio;
    };
  }
}

/** Keep the hit's surface normal. The runtime's rotation around that normal
 * can change between frames, so build the other two axes from the viewer
 * and gravity. anchorModel rests the model's local -Y face on this plane. */
export function snapSurface(
  hit: { position: Point; orientation: Point & { w: number } },
  viewer: Point,
  mode: SurfaceMode = "auto",
) {
  const { position, orientation } = hit;
  if (
    !finite(position) ||
    !finite(viewer) ||
    !finite(orientation) ||
    !Number.isFinite(orientation.w)
  )
    return null;
  const rotation = new Quaternion().copy(orientation);
  const length = rotation.length();
  if (!(length > 1e-6 && Number.isFinite(length))) return null;
  const normal = up.clone().applyQuaternion(rotation.normalize());
  const point = new Vector3().copy(position);
  const towardViewer = new Vector3().subVectors(viewer, point);
  const range = towardViewer.length();
  if (!Number.isFinite(range) || range < 0.01) return null;

  let kind: Exclude<SurfaceMode, "auto">;
  const front = new Vector3();
  if (normal.y >= 0.9 && mode !== "wall") {
    kind = "horizontal";
    front.copy(towardViewer).projectOnPlane(normal);
    // Looking straight down gives us no usable heading.
    if (front.lengthSq() < 0.02 ** 2) front.set(0, 0, 1).projectOnPlane(normal);
  } else if (Math.abs(normal.y) <= 0.25 && mode !== "horizontal") {
    kind = "wall";
    if (normal.dot(towardViewer) < 0) normal.negate();
    // Looking at the mounted model, its right stays right and -Z points up.
    front.set(0, -1, 0).projectOnPlane(normal);
  } else return null;

  front.normalize();
  const right = new Vector3().crossVectors(normal, front).normalize();
  rotation.setFromRotationMatrix(new Matrix4().makeBasis(right, normal, front)).normalize();
  return { point, rotation, kind };
}

// A dark rim keeps the readout legible over a bright background. Draw the
// guide over the model without writing depth or intercepting a brush ray.
function guideMaterial(color: number) {
  return new MeshBasicMaterial({
    color,
    depthWrite: false,
    depthTest: false,
    transparent: true,
    toneMapped: false,
  });
}

/** A straight-line distance in XR reference-space metres. Parent the group
 * to trackingOrigin so model rotation, scale and edits cannot change it. */
export class XRMeasure {
  readonly group = new Group();
  private readonly core = guideMaterial(0xd4edb0);
  private readonly rim = guideMaterial(0x233c3a);
  private readonly sphere = new SphereGeometry(0.006, 12, 8);
  private readonly cylinder = new CylinderGeometry(0.0018, 0.0018, 1, 8);
  private readonly first = this.mark(this.sphere);
  private readonly second = this.mark(this.sphere);
  private readonly line = this.mark(this.cylinder);
  private readonly delta = new Vector3();
  private state: "empty" | "aiming" | "complete" = "empty";

  constructor() {
    this.group.name = "AR measurement";
    this.group.renderOrder = 11000;
    this.reset();
  }

  private mark(geometry: BufferGeometry) {
    const body = new Mesh(geometry, this.core);
    const outline = new Mesh(geometry, this.rim);
    outline.scale.set(1.5, geometry === this.cylinder ? 1 : 1.5, 1.5);
    body.add(outline);
    body.renderOrder = 1;
    body.raycast = outline.raycast = () => {};
    this.group.add(body);
    return body;
  }

  get started() {
    return this.state !== "empty";
  }
  get complete() {
    return this.state === "complete";
  }
  get label() {
    if (!this.line.visible) return "";
    const cm = Math.round(this.line.scale.y * 100);
    return cm < 100 ? `≈ ${cm} cm` : `≈ ${(cm / 100).toFixed(2)} m`;
  }

  preview(point?: Vector3) {
    if (this.state !== "aiming") return;
    this.line.visible = this.second.visible = false;
    if (!point || !finite(point)) return;
    const start = this.first.position;
    this.delta.subVectors(point, start);
    const distance = this.delta.length();
    if (distance < 0.01 || !Number.isFinite(distance)) return;
    this.second.position.copy(point);
    this.line.position.lerpVectors(start, point, 0.5);
    this.line.scale.y = distance;
    this.line.quaternion.setFromUnitVectors(up, this.delta.normalize());
    this.line.visible = this.second.visible = true;
  }

  tap(point: Vector3) {
    if (this.complete) return false;
    if (!this.started) {
      if (!finite(point)) return false;
      this.first.position.copy(point);
      this.group.visible = true;
      this.state = "aiming";
    } else {
      this.preview(point);
      if (!this.line.visible) return false;
      this.state = "complete";
    }
    return true;
  }

  reset() {
    this.group.visible = this.line.visible = this.second.visible = false;
    this.state = "empty";
  }

  dispose() {
    this.reset();
    this.group.removeFromParent();
    this.sphere.dispose();
    this.cylinder.dispose();
    this.core.dispose();
    this.rim.dispose();
  }
}
