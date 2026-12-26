import {
  type BufferGeometry,
  CylinderGeometry,
  Group,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Quaternion,
  SphereGeometry,
  Vector3,
} from "three";

type Point = { x: number; y: number; z: number };
export type SurfaceMode = "auto" | "horizontal" | "wall";
const up = new Vector3(0, 1, 0);

function finite(point: Point) {
  return Number.isFinite(point.x) && Number.isFinite(point.y) && Number.isFinite(point.z);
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
