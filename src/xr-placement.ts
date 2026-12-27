import {
  type Matrix4,
  type Object3D,
  type PerspectiveCamera,
  type Quaternion,
  Vector3,
} from "three";
import type { SurfacePose } from "./xr-alignment";
import type { DepthSample } from "./xr-depth-sample";
import { depthSurface } from "./xr-depth-surface";
import { phoneFitScale, phoneViewCentre, type XRSceneRig } from "./xr-scene";
import { aimSurface, PlacementPulses, type SurfaceMode } from "./xr-surface-tools";

export function presentationSize(
  rig: XRSceneRig,
  camera: PerspectiveCamera,
  millimetres?: number,
  surface?: Vector3,
) {
  if (millimetres !== undefined) return millimetres / 1000;
  // A close wall can otherwise put the viewer inside a front-sided mesh.
  const nearFit = surface ? Math.min(1, camera.position.distanceTo(surface) / 1.2) : 1;
  return phoneFitScale(rig, camera) * nearFit;
}

export function anchorModel(rig: XRSceneRig, surface: Vector3, rotation: Quaternion) {
  const bounds = rig.visibleBounds();
  if (bounds.isEmpty()) return false;
  const foot = bounds.getCenter(new Vector3());
  foot.y = bounds.min.y;
  pinModel(rig, foot, surface, rotation);
  return true;
}

export function pinModel(
  rig: XRSceneRig,
  foot: Vector3,
  surface: Vector3,
  rotation: Quaternion,
  relative?: Quaternion,
) {
  const root = rig.workspaceRoot;
  root.quaternion.copy(rotation);
  if (relative) root.quaternion.multiply(relative);
  root.position
    .copy(foot)
    .multiplyScalar(-root.scale.x)
    .applyQuaternion(root.quaternion)
    .add(surface);
  root.updateWorldMatrix(true, true);
}

/** Only the presentation root moves while aiming. Cache the two pivots once
 * per attempt so an empty hit frame never needs a full mesh traversal. */
export class PlacementPreview {
  readonly centre = new Vector3();
  readonly foot = new Vector3();
  readonly empty: boolean;
  private readonly original: Matrix4;
  private readonly target = new Vector3();
  constructor(private rig: XRSceneRig) {
    const bounds = rig.visibleBounds();
    this.empty = bounds.isEmpty();
    bounds.getCenter(this.centre);
    this.foot.copy(this.centre);
    if (!this.empty) this.foot.y = bounds.min.y;
    rig.workspaceRoot.updateMatrix();
    this.original = rig.workspaceRoot.matrix.clone();
  }
  show(
    camera: PerspectiveCamera,
    fit: boolean,
    hit?: { position: Vector3; quaternion: Quaternion },
  ) {
    if (this.empty) return;
    if (fit)
      this.rig.workspaceRoot.scale.setScalar(
        presentationSize(this.rig, camera, undefined, hit?.position),
      );
    if (hit) pinModel(this.rig, this.foot, hit.position, hit.quaternion);
    else {
      phoneViewCentre(this.target, camera);
      pinModel(this.rig, this.centre, this.target, camera.quaternion);
    }
  }
  restore() {
    const root = this.rig.workspaceRoot;
    this.original.decompose(root.position, root.quaternion, root.scale);
    root.updateWorldMatrix(true, true);
  }
}

export type PlacementMode = "entry" | "preview" | "measure" | "marks";
type Reticle = Pick<Object3D, "position" | "quaternion" | "visible">;
const hitGraceMs = 180;

/** A single search owns its hits and tentative transform. A new search must
 * never inherit a candidate, vibration or preview from the previous one. */
export class PlacementAttempt {
  readonly aiming: boolean;
  readonly pulses?: PlacementPulses;
  floatingOnly = false;
  private preview?: PlacementPreview;
  private lastHit = -Infinity;
  private depthTime = -Infinity;
  private depthCandidate?: NonNullable<ReturnType<typeof depthSurface>>;

  constructor(
    readonly mode: PlacementMode,
    private readonly rig: XRSceneRig,
    private readonly reticle: Reticle,
  ) {
    this.reticle.visible = false;
    this.aiming = mode === "entry" || mode === "preview";
    if (this.aiming) this.pulses = new PlacementPulses();
  }

  clearTarget() {
    this.reticle.visible = false;
    this.lastHit = this.depthTime = -Infinity;
    this.depthCandidate = undefined;
  }

  lostPose() {
    this.clearTarget();
    if (this.mode === "entry") this.restorePreview();
  }

  restorePreview() {
    this.preview?.restore();
    this.preview = undefined;
  }

  private estimateSurface(
    now: number,
    viewer: DOMPointReadOnly,
    mode: SurfaceMode,
    depth?: DepthSample,
  ) {
    // Only assist placement. Measurements and saved marks need native hits.
    if (!this.aiming || now - this.depthTime < 60) return null;
    const previous = now - this.depthTime < 240 ? this.depthCandidate : undefined;
    const next = depth && depthSurface(depth, viewer, mode);
    this.depthTime = now;
    this.depthCandidate = next ?? undefined;
    if (
      !previous ||
      !next ||
      previous.kind !== next.kind ||
      previous.point.distanceToSquared(next.point) > 0.06 ** 2 ||
      previous.rotation.angleTo(next.rotation) > 0.25
    )
      return null;
    return next;
  }

  updateTarget(
    now: number,
    hit: SurfacePose | null,
    viewer: DOMPointReadOnly,
    mode: SurfaceMode,
    depth?: DepthSample,
  ) {
    if (hit) this.depthCandidate = undefined;
    const surface = hit ?? this.estimateSurface(now, viewer, mode, depth);
    const elapsed = now - this.lastHit;
    if (!surface) {
      // Tolerate missed hits during touch-down only for model placement.
      this.reticle.visible = this.aiming && elapsed < hitGraceMs;
      return false;
    }
    if (this.aiming) aimSurface(this.reticle, surface, elapsed);
    else {
      this.reticle.position.copy(surface.point);
      this.reticle.quaternion.copy(surface.rotation);
    }
    this.reticle.visible = true;
    this.lastHit = now;
    return true;
  }

  /** Return the support plane only when the model has a matching preview. */
  frame(camera: PerspectiveCamera, fit: boolean, canPreviewShadow: boolean) {
    if (!this.aiming) return;
    const hit = this.reticle.visible ? this.reticle : undefined;
    if (this.mode === "entry") {
      if (!hit) {
        this.restorePreview();
        return;
      }
      // Keep the initial floating view until a shadow can be previewed.
      // A missing depth frame hides the shadow without moving the clay.
      if (!this.preview && !canPreviewShadow) return;
    }
    if (!this.preview || this.preview.empty) this.preview = new PlacementPreview(this.rig);
    this.preview.show(camera, fit, hit);
    return this.preview.empty ? undefined : hit;
  }

  get empty() {
    return !!this.preview?.empty;
  }

  previewForTap(camera: PerspectiveCamera | undefined, fit: boolean, now: number) {
    if (this.mode === "entry") {
      // A dashed ring keeps searching. Without shadows the first preview
      // transform is applied only when the user taps the solid ring.
      if (!this.reticle.visible || !camera || now - this.lastHit > hitGraceMs) return;
      if (!this.preview) {
        this.preview = new PlacementPreview(this.rig);
        this.preview.show(camera, fit, this.reticle);
      }
    }
    return this.preview;
  }
}
