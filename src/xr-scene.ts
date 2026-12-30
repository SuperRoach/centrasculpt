import type { ColorRepresentation, Object3D } from "three";
import {
  Box3,
  Color,
  GridHelper,
  Group,
  Matrix4,
  Mesh,
  type PerspectiveCamera,
  Quaternion,
  type Scene,
  Vector3,
} from "three";
import { StudioSkybox } from "./studio-skybox";
import { Turntable } from "./turntable";
import { studioBackgroundColour, type WorldDisplayPreferences } from "./world-settings";
import { xrOverlayGroup } from "./xr-overlay";

type TransformSnapshot = {
  object: Object3D;
  position: Vector3;
  quaternion: Quaternion;
  scale: Vector3;
};
const capture = (object: Object3D): TransformSnapshot => ({
  object,
  position: object.position.clone(),
  quaternion: object.quaternion.clone(),
  scale: object.scale.clone(),
});
const restore = (s: TransformSnapshot) => {
  s.object.position.copy(s.position);
  s.object.quaternion.copy(s.quaternion);
  s.object.scale.copy(s.scale);
  s.object.updateMatrixWorld(true);
};

/** Leave room for controls on narrow phones without enlarging the headset fit. */
export function phoneFitScale(rig: XRSceneRig, camera: PerspectiveCamera) {
  const p = camera.projectionMatrix.elements;
  return rig.presentationScale * Math.min(1, 2 / Math.max(p[0], p[5]));
}

/** The optical axis need not pass through the middle of a phone display. */
export function phoneViewCentre(target: Vector3, camera: PerspectiveCamera) {
  const p = camera.projectionMatrix.elements;
  return target
    .set(p[8] / p[0], p[9] / p[5], -1)
    .multiplyScalar(0.95)
    .applyMatrix4(camera.matrixWorld);
}

/** Tracking and presentation are scene transforms, never SDF/layer metadata. */
export class XRSceneRig {
  readonly trackingOrigin = new Group();
  readonly controllerTracking = new Group();
  readonly overlays = xrOverlayGroup();
  readonly workspaceRoot = new Group();
  readonly sculptureRoot = new Group();
  readonly turntable = new Turntable();
  readonly skybox = new StudioSkybox();
  private skyboxEnabled = true;
  private studioColour: Color | null = null;
  readonly groundGrid = new GridHelper(4, 20, "#b5c4c9", "#b5c4c9");
  private environment: "studio" | "passthrough" | null = null;
  private gridEnabled = false;
  private snapshot: {
    background: Scene["background"];
    transforms: TransformSnapshot[];
    projection: Matrix4;
    inverseProjection: Matrix4;
    fov: number;
    aspect: number;
    near: number;
    far: number;
    zoom: number;
    visibility: { object: Object3D; visible: boolean }[];
  } | null = null;
  private pendingPlacement = false;
  private hasHome = false;
  private readonly home = new Matrix4();
  private readonly center = new Vector3();
  presentationScale = 1;
  constructor(
    private readonly scene: Scene,
    readonly camera: PerspectiveCamera,
    readonly preferences: { background: ColorRepresentation } = { background: "#808080" },
  ) {
    this.trackingOrigin.name = "XR Tracking Origin";
    this.controllerTracking.name = "Controller Tracking · foundation";
    this.overlays.name = "XR menu overlays";
    this.workspaceRoot.name = "Workspace Root";
    this.sculptureRoot.name = "Sculpture Root";
    this.groundGrid.name = "Studio ground guide · workspace local";
    this.groundGrid.visible = false;
    this.groundGrid.raycast = () => {};
    this.groundGrid.material.transparent = true;
    this.groundGrid.material.opacity = 0.16;
    this.groundGrid.material.depthWrite = false;
    this.groundGrid.material.toneMapped = false;
    this.workspaceRoot.add(this.groundGrid);
    this.trackingOrigin.add(camera, this.controllerTracking);
    this.controllerTracking.add(this.overlays);
    this.workspaceRoot.add(this.turntable.group);
    this.turntable.group.add(this.sculptureRoot);
    scene.add(this.trackingOrigin, this.workspaceRoot, this.skybox.mesh);
  }
  /** Presentation-only background and guides; no sculpture traversal or GPU allocation per frame. */
  applyWorldSettings(settings: WorldDisplayPreferences): void {
    const colour = studioBackgroundColour(settings.studioBackground);
    this.preferences.background = colour;
    this.gridEnabled = settings.groundGrid;
    this.skyboxEnabled = settings.skybox ?? true;
    this.skybox.setGround(colour);
    this.skybox.mesh.visible = this.environment !== "passthrough" && this.skyboxEnabled;
    // One shared preset colour for desktop and XR; AR always keeps a transparent background.
    if (!this.studioColour) this.studioColour = new Color(colour);
    else if (this.studioColour.getHexString() !== colour.slice(1).toLowerCase())
      this.studioColour.set(colour);
    this.scene.background = this.environment === "passthrough" ? null : this.studioColour;
    this.groundGrid.visible = this.active && this.environment === "studio" && this.gridEnabled;
  }
  dispose(): void {
    this.skybox.dispose();
    this.groundGrid.removeFromParent();
    this.groundGrid.geometry.dispose();
    this.groundGrid.material.dispose();
  }
  get active(): boolean {
    return this.snapshot !== null;
  }
  /** Only visible source/result meshes contribute; ghost/gizmos never live under Sculpture Root. */
  visibleBounds(): Box3 {
    const bounds = new Box3(),
      inverse = new Matrix4(),
      matrix = new Matrix4();
    this.sculptureRoot.updateWorldMatrix(true, true);
    inverse.copy(this.sculptureRoot.matrixWorld).invert();
    this.sculptureRoot.traverseVisible((object) => {
      if (object instanceof Mesh) {
        const geometry = object.geometry;
        if (!geometry.boundingBox) geometry.computeBoundingBox();
        if (geometry.boundingBox && !geometry.boundingBox.isEmpty()) {
          matrix.multiplyMatrices(inverse, object.matrixWorld);
          bounds.union(geometry.boundingBox.clone().applyMatrix4(matrix));
        }
      }
    });
    return bounds;
  }
  /** A mobile session can start before the first mesh has finished building. */
  refreshPhoneFit() {
    const bounds = this.visibleBounds();
    if (bounds.isEmpty()) return false;
    bounds.getCenter(this.turntable.centre);
    const size = bounds.getSize(new Vector3());
    this.presentationScale = 0.65 / Math.max(0.000001, size.x, size.y, size.z);
    return true;
  }
  enter(hidden: readonly Object3D[] = [], environment: "studio" | "passthrough" = "studio"): void {
    if (this.active) return;
    const camera = this.camera;
    this.snapshot = {
      background: this.scene.background,
      transforms: [capture(camera), capture(this.trackingOrigin), capture(this.workspaceRoot)],
      projection: camera.projectionMatrix.clone(),
      inverseProjection: camera.projectionMatrixInverse.clone(),
      fov: camera.fov,
      aspect: camera.aspect,
      near: camera.near,
      far: camera.far,
      zoom: camera.zoom,
      visibility: hidden.map((object) => ({ object, visible: object.visible })),
    };
    this.environment = environment;
    this.skybox.mesh.visible = environment === "studio" && this.skyboxEnabled;
    this.groundGrid.visible = environment === "studio" && this.gridEnabled;
    this.scene.background =
      environment === "passthrough"
        ? null
        : (this.studioColour ?? new Color(this.preferences.background));
    const bounds = this.visibleBounds();
    if (bounds.isEmpty()) bounds.set(new Vector3(-0.5, -0.5, -0.5), new Vector3(0.5, 0.5, 0.5));
    bounds.getCenter(this.center);
    this.turntable.centre.copy(this.center);
    this.turntable.stop();
    this.groundGrid.position.set(this.center.x, bounds.min.y - 0.002, this.center.z);
    const size = bounds.getSize(new Vector3()),
      diameter = Math.max(size.x, size.y, size.z);
    this.presentationScale = 0.65 / Math.max(diameter, 0.000001);
    this.trackingOrigin.position.set(0, 0, 0);
    this.trackingOrigin.quaternion.identity();
    this.trackingOrigin.scale.setScalar(1);
    camera.position.set(0, 0, 0);
    camera.quaternion.identity();
    camera.scale.setScalar(1);
    for (const object of hidden) object.visible = false;
    this.hasHome = false;
    this.pendingPlacement = true;
    this.place(new Vector3(), new Quaternion());
  }
  /** Place once relative to the first tracked head pose. Subsequent head motion never moves the workspace. */
  placeFirstView(
    position: { x: number; y: number; z: number },
    orientation: { x: number; y: number; z: number; w: number },
  ): void {
    if (!this.active || !this.pendingPlacement) return;
    this.place(
      new Vector3(position.x, position.y, position.z),
      new Quaternion(orientation.x, orientation.y, orientation.z, orientation.w),
    );
    this.pendingPlacement = false;
    this.home.copy(this.workspaceRoot.matrix);
    this.hasHome = true;
  }
  /** Restore the first tracked entry fit, never follow the current head or modify sculpture metadata. */
  resetWorkspaceView(): boolean {
    if (!this.active || !this.hasHome) return false;
    this.home.decompose(
      this.workspaceRoot.position,
      this.workspaceRoot.quaternion,
      this.workspaceRoot.scale,
    );
    this.workspaceRoot.updateWorldMatrix(false, false);
    return true;
  }
  private place(eye: Vector3, head: Quaternion): void {
    const forward = new Vector3(0, 0, -1).applyQuaternion(head);
    forward.y = 0;
    if (forward.lengthSq() < 0.001) forward.set(0, 0, -1);
    else forward.normalize();
    this.workspaceRoot.rotation.set(0, Math.atan2(-forward.x, -forward.z), 0);
    this.workspaceRoot.scale.setScalar(this.presentationScale);
    const offset = this.center
        .clone()
        .multiplyScalar(this.presentationScale)
        .applyQuaternion(this.workspaceRoot.quaternion),
      target = eye.addScaledVector(forward, 0.9);
    target.y -= 0.12;
    this.workspaceRoot.position.copy(target.sub(offset));
    this.workspaceRoot.updateWorldMatrix(true, true);
  }
  exit(): void {
    this.turntable.stop();
    const s = this.snapshot;
    if (!s) return;
    this.snapshot = null;
    this.environment = null;
    this.skybox.mesh.visible = this.skyboxEnabled;
    this.groundGrid.visible = false;
    this.pendingPlacement = false;
    this.hasHome = false;
    this.scene.background = this.studioColour ?? s.background;
    for (const value of s.transforms) restore(value);
    Object.assign(this.camera, {
      fov: s.fov,
      aspect: s.aspect,
      near: s.near,
      far: s.far,
      zoom: s.zoom,
    });
    this.camera.projectionMatrix.copy(s.projection);
    this.camera.projectionMatrixInverse.copy(s.inverseProjection);
    for (const value of s.visibility) value.object.visible = value.visible;
  }
}
