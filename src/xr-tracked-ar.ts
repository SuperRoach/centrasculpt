import {
  Box3,
  DoubleSide,
  type Group,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  type Object3D,
  type PerspectiveCamera,
  Quaternion,
  RingGeometry,
  type Vector2,
  Vector3,
  type WebGLRenderer,
} from "three";
import { partOwner } from "./assembly";
import type { IndependentLayers } from "./independent-layers";
import type { ModelPin, SurfacePose } from "./xr-alignment";
import { XRAnchorPanel } from "./xr-anchor-panel";
import { settleRotation } from "./xr-contacts";
import { depthSurface } from "./xr-depth-surface";
import { XRDepthTools } from "./xr-depth-tools";
import type { XROcclusion } from "./xr-occlusion";
import { XRRoomLight } from "./xr-room-light";
import { scanClay } from "./xr-scan-clay";
import { phoneViewCentre, type XRSceneRig } from "./xr-scene";
import type { ScreenTracking, XRScreenInput } from "./xr-screen-input";
import {
  aimSurface,
  PlacementPulses,
  pastTableEdge,
  type SurfaceMode,
  SurfacePlacement,
  snapSurface,
  XRMeasure,
} from "./xr-surface-tools";

export function presentationSize(
  rig: XRSceneRig,
  camera: PerspectiveCamera,
  millimetres?: number,
  surface?: Vector3,
) {
  if (millimetres !== undefined) return millimetres / 1000;
  const p = camera.projectionMatrix.elements;
  // A close wall can otherwise put the viewer inside a front-sided mesh.
  const nearFit = surface ? Math.min(1, camera.position.distanceTo(surface) / 1.2) : 1;
  return rig.presentationScale * Math.min(1, 2 / Math.max(p[0], p[5])) * nearFit;
}

export function anchorModel(rig: XRSceneRig, surface: Vector3, rotation: Quaternion) {
  const bounds = rig.visibleBounds();
  if (bounds.isEmpty()) return false;
  const foot = bounds.getCenter(new Vector3());
  foot.y = bounds.min.y;
  pinModel(rig, foot, surface, rotation);
  return true;
}

function pinModel(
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

// Preview the calibrated transform without moving the workspace. Aborted or
// rejected conversions leave the current view, placement and scale untouched.
export function scanTransform(rig: XRSceneRig, scale: number, pivot: Vector3) {
  const factor = rig.workspaceRoot.scale.x / scale;
  const toPreview = new Matrix4()
    .makeScale(factor, factor, factor)
    .setPosition(pivot.clone().multiplyScalar(1 - factor));
  rig.sculptureRoot.updateWorldMatrix(true, false);
  rig.trackingOrigin.updateWorldMatrix(true, false);
  return rig.sculptureRoot.matrixWorld
    .clone()
    .invert()
    .multiply(rig.trackingOrigin.matrixWorld)
    .multiply(toPreview);
}

// Each printable part moves as a unit. Unassigned layers and component references
// are shown individually. Offsets exist only for the duration of the render call.
export function explodedParts(rig: XRSceneRig, layers: IndependentLayers, components: Group) {
  const parts = new Map<string, { objects: Object3D[]; bounds: Box3 }>();
  rig.workspaceRoot.updateWorldMatrix(true, true);
  const inverse = rig.workspaceRoot.matrixWorld.clone().invert();
  const add = (key: string, object: Object3D) => {
    const part = parts.get(key) ?? { objects: [], bounds: new Box3() };
    object.traverseVisible((child) => {
      if (!(child instanceof Mesh)) return;
      if (!child.geometry.boundingBox) child.geometry.computeBoundingBox();
      const box = child.geometry.boundingBox;
      if (box && !box.isEmpty())
        part.bounds.union(
          box.clone().applyMatrix4(new Matrix4().multiplyMatrices(inverse, child.matrixWorld)),
        );
    });
    part.objects.push(object);
    parts.set(key, part);
  };
  if (layers.viewMode === "separate") {
    const stack = layers.project.layerStack;
    layers.group.traverseVisible((obj) => {
      const id = obj.userData.layerId;
      if (id && stack.layers.some((l) => l.id === id)) add(partOwner(stack, id) ?? id, obj);
    });
  } else if (layers.composite.group.visible) add("combined", layers.composite.group);
  if (components.visible)
    for (const object of components.children) if (object.visible) add(object.uuid, object);
  const ordered = [...parts.values()]
    .filter((p) => !p.bounds.isEmpty())
    .sort((a, b) => a.bounds.min.y + a.bounds.max.y - b.bounds.min.y - b.bounds.max.y);
  if (ordered.length < 2) return [];
  const space = 0.09 / rig.presentationScale;
  let top = ordered[0].bounds.max.y;
  return ordered.flatMap(({ bounds, objects }, i) => {
    if (!i) return [];
    const dy = Math.max(0, top + space - bounds.min.y);
    top = bounds.max.y + dy;
    return objects.map((object) => ({
      object,
      dy,
      previous: new Matrix4(),
      auto: object.matrixAutoUpdate,
    }));
  });
}

export function drawSeparated(offsets: ReturnType<typeof explodedParts>, draw: () => void) {
  if (!offsets.length) return draw();
  try {
    for (const entry of offsets) {
      const { object, dy, previous } = entry;
      entry.auto = object.matrixAutoUpdate;
      if (entry.auto) object.updateMatrix();
      previous.copy(object.matrix);
      object.matrixAutoUpdate = false;
      object.matrix.elements[13] += dy;
      object.matrixWorldNeedsUpdate = true;
    }
    draw();
  } finally {
    for (const { object, previous, auto } of offsets) {
      object.matrix.copy(previous);
      object.matrixAutoUpdate = auto;
      object.updateWorldMatrix(false, true);
    }
  }
}

export class TrackedARControls implements ScreenTracking {
  private readonly panel = document.createElement("div");
  private readonly message = document.createElement("span");
  private readonly target = document.createElement("span");
  private readonly projected = new Vector3();
  private quick = false;
  private depthCandidate?: NonNullable<ReturnType<typeof depthSurface>>;
  private depthTime = -Infinity;
  private readonly actual: HTMLButtonElement;
  private readonly fit: HTMLButtonElement;
  private readonly place: HTMLButtonElement;
  private readonly explode: HTMLButtonElement;
  private readonly occlude: HTMLButtonElement;
  private readonly depthState: HTMLElement;
  private readonly measureButton: HTMLButtonElement;
  private readonly mode: HTMLSelectElement;
  private readonly surfaceTools: HTMLDetailsElement;
  private readonly depthTools: XRDepthTools;
  private readonly anchors: XRAnchorPanel;
  private readonly roomLight: XRRoomLight;
  private readonly light: HTMLButtonElement;
  private readonly lightState: HTMLElement;
  private layerCount = 0;
  private measure?: XRMeasure;
  private measuring = false;
  private reference?: XRReferenceSpace;
  private instruction = "";
  private readonly reticle = new Mesh(
    new RingGeometry(0.027, 0.032, 48).rotateX(-Math.PI / 2),
    new MeshBasicMaterial({
      color: 0xd8f1bf,
      side: DoubleSide,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  private source?: XRHitTestSource;
  private floatingOnly = false;
  private placing = false;
  private preview?: PlacementPreview;
  private lastHit = -Infinity;
  private pulses?: PlacementPulses;
  private slide?: { from: Vector3; expires: number; drops: number };
  private canPlace = false;
  private autoOcclude = true;
  private fitted = true;
  private generation = 0;
  private session?: XRSession;
  private camera?: PerspectiveCamera;
  private surface?: SurfacePlacement;
  private foot?: Vector3;
  // The real plane stays fixed while the model turns relative to it.
  private readonly modelRotation = new Quaternion();
  private returning = false;
  private realSize = false;
  private offsets: ReturnType<typeof explodedParts> = [];
  private undoCount = 0;
  private redoCount = 0;
  private noticeTimeout?: number;
  constructor(
    private readonly rig: XRSceneRig,
    private readonly screen: XRScreenInput,
    private readonly layers: () => IndependentLayers,
    components: Group,
    private readonly depth: XROcclusion,
    renderer?: WebGLRenderer,
  ) {
    this.panel.hidden = true;
    this.panel.className = "ar-presentation";
    this.panel.innerHTML = `<div class="ar-sizing" role="group" aria-label="AR scale"><button type="button" data-ar="fit">Fit</button><button type="button" data-ar="actual">Actual size</button></div>
      <button type="button" data-ar="place">Place on surface</button>
      <button type="button" data-ar="explode">Exploded view</button>
      <button type="button" data-ar="occlude">Occlusion <small></small></button>
      <button type="button" data-ar="light">Match room lighting <small></small></button>
      <details name="ar-tools">
        <summary>Surfaces &amp; measurements</summary>
        <label>Snap to <select data-ar="surface">
          <option value="auto">Automatic</option>
          <option value="horizontal">Table or floor</option>
          <option value="wall">Wall</option>
        </select></label>
        <p>Choose Place on surface, then aim the ring where the base should sit.</p>
        <button type="button" data-ar="measure">Measure distance</button>
        <p>Tap two spots with the ring to estimate the straight-line distance. Model size has no effect.</p>
      </details>`;
    const find = (id: string) => this.panel.querySelector<HTMLButtonElement>(`[data-ar="${id}"]`)!;
    this.actual = find("actual");
    this.fit = find("fit");
    this.place = find("place");
    this.explode = find("explode");
    this.occlude = find("occlude");
    this.surfaceTools = this.panel.querySelector("details")!;
    this.mode = this.panel.querySelector("select")!;
    this.mode.onchange = () => {
      this.clearTarget();
    };
    this.measureButton = find("measure");
    this.measureButton.onclick = () => {
      if (this.measuring || this.measure?.complete) this.cancelPlacement();
      else void this.requestPlacement("measure");
    };
    this.roomLight = new XRRoomLight(rig, renderer);
    this.light = find("light");
    this.lightState = this.light.querySelector("small")!;
    this.light.onclick = () => {
      void this.roomLight.toggle().then(() => this.syncLighting());
      this.syncLighting();
    };
    this.anchors = new XRAnchorPanel(
      () => {
        this.editing();
        this.detach();
        this.returning = true;
        this.screen.inspect();
      },
      () => void this.requestPlacement("marks"),
      () =>
        this.foot && {
          project: this.layers().project.id,
          foot: this.foot.toArray(),
          rotation: this.modelRotation.toArray(),
          offset: this.surface?.offset,
          scale: this.rig.workspaceRoot.scale.x,
          actual: this.realSize,
        },
    );
    this.depthTools = new XRDepthTools(
      rig,
      screen,
      depth,
      () => this.editing(),
      (points) => this.addClay(points),
    );
    this.panel.append(this.anchors.panel, this.depthTools.panel);
    this.depthState = this.occlude.querySelector("small")!;
    screen.settingsPanel.append(this.panel);
    this.message.className = "ar-message";
    this.message.setAttribute("role", "status");
    this.message.hidden = true;
    this.target.className = "ar-target";
    this.target.setAttribute("aria-hidden", "true");
    this.target.hidden = true;
    screen.root.append(this.message, this.target);
    this.reticle.visible = false;
    this.reticle.renderOrder = 10000;
    this.reticle.raycast = () => {};
    this.fit.onclick = () => this.resize(false);
    this.actual.onclick = () => this.resize(true);
    this.place.onclick = () => {
      if (this.placing && !this.measuring) this.cancelPlacement();
      else void this.requestPlacement();
    };
    this.occlude.onclick = () => {
      this.autoOcclude = false;
      depth.enabled = !depth.enabled;
      this.sync();
    };
    this.explode.onclick = () => {
      const expanding = !this.offsets.length;
      this.cancelPlacement();
      screen.inspect();
      screen.outlineUntil = 0;
      this.offsets = expanding ? explodedParts(rig, layers(), components) : [];
      this.undoCount = layers().undoCount;
      this.redoCount = layers().redoCount;
      this.notice(
        !expanding
          ? ""
          : this.offsets.length
            ? "Exploded view · Choose a brush to reassemble"
            : "Show two parts in Separate Layers first",
      );
      this.sync();
    };
  }
  private notice(text: string) {
    if (this.instruction === text) return;
    window.clearTimeout(this.noticeTimeout);
    this.instruction = text;
    this.showHint();
    if (text && !this.placing && !this.offsets.length && !this.measure?.complete)
      this.noticeTimeout = window.setTimeout(() => this.notice(""), 3500);
  }
  private showHint() {
    const text = this.depthTools.hint(
      this.slide && this.slide.drops >= 2
        ? "Past the table edge · Slide back"
        : this.instruction || (this.returning ? this.anchors.world.status : ""),
    );
    if (this.message.textContent === text) return;
    this.message.textContent = text;
    this.message.hidden = !text;
  }
  get aiming() {
    return this.placing && !this.measuring && !this.anchors.aiming;
  }
  private surfaceHint() {
    if (this.quick) return "Move slowly over a table · Drag to inspect";
    if (this.anchors.aiming) return this.anchors.instruction;
    if (this.floatingOnly) return "Tap to place in front";
    if (this.measuring)
      return this.measure?.started
        ? "Aim the ring at the second spot"
        : "Aim the ring at the first spot";
    if (this.mode.value === "wall") return "Aim at a wall · Move your phone slowly";
    if (this.mode.value === "horizontal") return "Aim at a table or floor · Move your phone slowly";
    return "Move slowly to find a surface · Tap to place in front";
  }
  private occlusionStatus() {
    if (!this.depth.enabled) return "Off";
    if (this.aiming) return "Paused";
    return this.depth.active ? "On" : "Waiting for depth";
  }
  private sync() {
    this.anchors.sync(!!this.surface);
    this.actual.setAttribute("aria-pressed", String(this.realSize));
    this.fit.setAttribute("aria-pressed", String(this.fitted));
    this.explode.setAttribute("aria-pressed", String(!!this.offsets.length));
    this.place.textContent =
      this.placing && !this.measuring ? "Cancel placement" : "Place on surface";
    this.measureButton.textContent = this.measure?.complete
      ? "Clear measurement"
      : this.measuring
        ? "Cancel measurement"
        : "Measure distance";
    this.occlude.setAttribute("aria-pressed", String(this.depth.enabled));
    this.depthState.textContent = this.occlusionStatus();
  }
  private syncLighting() {
    const { status, enabled } = this.roomLight;
    if (this.lightState.textContent === status) return;
    this.light.setAttribute("aria-pressed", String(enabled));
    this.lightState.textContent = status;
  }
  start(session: XRSession) {
    this.session = session;
    this.panel.hidden = false;
    this.occlude.hidden = !this.depth.supported;
    this.place.hidden =
      !session.requestHitTestSource ||
      (!!session.enabledFeatures && !session.enabledFeatures.includes("hit-test"));
    this.surfaceTools.hidden = this.place.hidden;
    // Keep the studio lights while the phone finds its first estimate.
    void this.roomLight.start(session).then(() => this.syncLighting());
    this.light.hidden = !this.roomLight.supported;
    this.syncLighting();
    this.anchors.start(session, !this.place.hidden);
    this.layerCount = this.layers().project.layerStack.layers.length;
    this.mode.value = "auto";
    this.depthTools.start(!this.place.hidden);
    this.rig.trackingOrigin.add(this.reticle);
    this.reset();
    if (!this.place.hidden) void this.requestPlacement("entry");
  }
  stop() {
    this.reset();
    this.anchors.stop();
    this.roomLight.stop();
    this.depthTools.stop();
    this.measure?.dispose();
    this.measure = undefined;
    this.surfaceTools.open = false;
    this.reference?.removeEventListener?.("reset", this.onReset);
    this.reference = undefined;
    this.showHint();
    this.session = undefined;
    this.panel.hidden = true;
    this.reticle.removeFromParent();
    this.reticle.geometry.dispose();
    this.reticle.material.dispose();
  }
  reset() {
    this.editing();
    this.detach();
    this.roomLight.suspend();
    this.camera = undefined;
    // The initial model floats in front of the camera. A real tabletop
    // can be closer, including when the first depth reading arrives late.
    this.depth.enabled = false;
    this.autoOcclude = true;
    this.realSize = false;
    this.fitted = true;
    this.canPlace = false;
    this.sync();
  }
  suspend() {
    this.roomLight.suspend();
    this.depthTools.suspend();
    if (this.aiming) {
      this.lostPose();
      return;
    }
    this.editing();
    this.showHint();
  }
  private clearTarget() {
    this.reticle.visible = false;
    this.lastHit = -Infinity;
    this.depthTime = -Infinity;
    this.depthCandidate = undefined;
  }
  private lostPose() {
    this.clearTarget();
    if (this.quick) this.clearPreview();
    this.canPlace = false;
    this.showTarget();
    this.notice("Finding your position · Move your phone slowly");
  }
  // The launch ring is a screen-size target, even for distant or nearly
  // edge-on tables. Only the ring accepts placement. The rest is Inspect.
  private showTarget() {
    const ready = this.reticle.visible && this.canPlace;
    const visible = this.aiming && !this.floatingOnly && (this.quick || !ready);
    if (this.target.hidden === visible) this.target.hidden = !visible;
    if (!visible) return;
    const p = this.projected;
    if (ready && this.camera) {
      p.copy(this.reticle.position).project(this.camera);
      p.set((1 + p.x) / 2, (1 - p.y) / 2, 0);
    } else p.set(0.5, 0.5, 0);
    this.target.classList.toggle("ready", ready);
    this.target.style.left = (p.x * 100).toFixed(2) + "%";
    this.target.style.top = (p.y * 100).toFixed(2) + "%";
  }
  dismissSearch(keepView = false) {
    if (!this.quick) return;
    // Picking and dragging must use the clay that was under the finger.
    // Drop the preview without committing a surface or creating an anchor.
    if (keepView) this.preview = undefined;
    this.cancelPlacement();
  }
  editing() {
    if (this.returning) this.detach();
    this.depthTools.pause();
    this.cancelPlacement();
    this.offsets = [];
    this.sync();
  }
  private onReset = () => {
    const retry = this.aiming;
    const quick = this.quick;
    this.depthTools.suspend(true);
    this.reset();
    this.screen.resetTrackedView();
    if (retry) void this.requestPlacement(quick ? "entry" : "preview");
    else this.notice("Tracking space reset · Start again");
  };
  frame(camera: PerspectiveCamera) {
    const count = this.layers().project.layerStack.layers.length;
    if (count !== this.layerCount) {
      this.clearPreview();
      this.layerCount = count;
      this.rig.refreshPhoneFit();
      this.sync();
    }
    this.camera = camera;
    if (this.aiming) this.showTarget();
    if (this.aiming && this.canPlace) {
      const hit = this.reticle.visible ? this.reticle : undefined;
      // Keep the initial floating view until a shadow can be previewed.
      // A missing depth frame hides the shadow without moving the clay.
      if (this.quick && !hit) this.clearPreview();
      else if (!this.quick || this.preview || this.depthTools.canPreviewShadow) {
        if (!this.preview || this.preview.empty) this.preview = new PlacementPreview(this.rig);
        this.preview.show(camera, this.fitted, hit);
        if (this.preview.empty) this.notice("Show a model before placing it");
      }
      const support = this.preview && !this.preview.empty ? hit : undefined;
      this.depthTools.update(true, support?.position, support?.quaternion);
    }
    // While inspecting a separated assembly, only history actions can change the parts.
    if (
      this.offsets.length &&
      (this.undoCount !== this.layers().undoCount || this.redoCount !== this.layers().redoCount)
    )
      this.editing();
  }
  private async addClay(points: Float32Array) {
    this.editing();
    const scale = this.layers().display.precision.millimetresPerUnit / 1000;
    const transform = scanTransform(this.rig, scale, this.pivot());
    const added = await this.screen.insertScanClay(() => scanClay(points, transform));
    if (added) {
      this.scaleAroundPivot(scale);
      this.realSize = true;
      this.fitted = false;
      this.sync();
      this.notice("Room scan added · Actual size · Undo to remove");
    }
    return added;
  }
  private pivot() {
    return (
      this.surface?.contact ??
      this.rig.workspaceRoot.localToWorld(this.rig.turntable.centre.clone())
    );
  }
  private scaleAroundPivot(scale: number) {
    const root = this.rig.workspaceRoot;
    const centre = this.pivot();
    root.position
      .sub(centre)
      .multiplyScalar(scale / root.scale.x)
      .add(centre);
    root.scale.setScalar(scale);
    root.updateWorldMatrix(true, true);
  }
  private resize(actual: boolean) {
    if (!this.camera) return;
    if (this.aiming) this.clearPreview();
    else this.cancelPlacement();
    const scale = presentationSize(
      this.rig,
      this.camera,
      actual ? this.layers().display.precision.millimetresPerUnit : undefined,
      this.surface?.contact,
    );
    this.scaleAroundPivot(scale);
    this.realSize = actual;
    this.fitted = !actual;
    this.sync();
    this.screen.closeSettings();
    if (this.offsets.length) this.notice("Exploded view · Choose a brush to reassemble");
    else if (actual && !this.aiming) this.notice("Actual size · Choose Fit to zoom");
  }
  get checkingEdge() {
    return !!this.slide;
  }
  beginSurfaceGesture(a: Vector2, b: Vector2) {
    const surface = this.surface;
    if (!surface || this.placing) return;
    const gesture = surface.beginGesture(a, b);
    const slide = { from: surface.contact.clone(), expires: 0, drops: 0 };
    const root = this.rig.workspaceRoot;
    const initial = root.scale.x;
    const fitted = this.fitted;
    const min = Math.min(initial, 0.1 * this.rig.presentationScale);
    const max = Math.max(initial, 4 * this.rig.presentationScale);
    const update = (first: Vector2, second: Vector2) => {
      if (!this.canPlace || !this.camera || !this.foot || this.surface !== surface) return;
      if (this.measure?.complete) this.cancelPlacement();
      const { clientWidth, clientHeight } = this.screen.root;
      const ratio = gesture(first, second, this.camera, clientWidth, clientHeight);
      if (this.depth.supported) {
        slide.expires = performance.now() + 1250;
        this.slide = slide;
      }
      const scale = this.realSize ? initial : Math.min(max, Math.max(min, initial * ratio));
      const fit = fitted && Math.abs(scale / initial - 1) < 1e-6;
      if (this.fitted !== fit) {
        this.fitted = fit;
        this.fit.setAttribute("aria-pressed", String(fit));
      }
      root.scale.setScalar(scale);
      pinModel(this.rig, this.foot, surface.contact, surface.rotation, this.modelRotation);
    };
    return {
      hint: this.realSize
        ? "Slide to move · Choose Fit to resize"
        : "Pinch to resize · Slide to move",
      update,
    };
  }
  navigate(pinch: boolean) {
    this.dismissSearch(true);
    if (this.placing || (pinch && this.surface)) return false;
    if (this.measure?.complete) this.cancelPlacement();
    if (this.realSize && pinch) {
      this.notice("Actual size · Choose Fit to zoom");
      return false;
    }
    if (pinch) {
      this.fitted = false;
      this.fit.setAttribute("aria-pressed", "false");
    }
    if (this.returning) this.detach();
    return true;
  }
  rotated() {
    if (!this.surface || !this.foot) return;
    const root = this.rig.workspaceRoot;
    settleRotation(this.rig, this.surface.contact, this.surface.rotation);
    this.modelRotation.copy(this.surface.rotation).invert().multiply(root.quaternion).normalize();
    root.worldToLocal(this.foot.copy(this.surface.contact));
  }
  private detach() {
    this.returning = false;
    this.surface = this.foot = undefined;
    this.anchors.world.detach();
    this.anchors.sync(false);
  }
  private placeAt({ point, rotation }: SurfacePose, create = true, pin?: ModelPin) {
    // Keep the same project point fixed when the runtime refines a pose.
    // Recomputing the base would shift the model as clay is added or removed.
    if (pin && pin.project === this.layers().project.id) {
      this.surface = new SurfacePlacement(point, rotation, pin.offset);
      this.foot = new Vector3().fromArray(pin.foot);
      if (pin.rotation) this.modelRotation.fromArray(pin.rotation).normalize();
      else this.modelRotation.identity();
      this.realSize = pin.actual;
      this.fitted =
        !pin.actual &&
        !!this.camera &&
        Math.abs(
          pin.scale - presentationSize(this.rig, this.camera, undefined, this.surface.contact),
        ) < 1e-6;
      this.rig.workspaceRoot.scale.setScalar(
        pin.actual ? this.layers().display.precision.millimetresPerUnit / 1000 : pin.scale,
      );
      pinModel(this.rig, this.foot, this.surface.contact, rotation, this.modelRotation);
    } else if (!create && this.foot && this.surface) {
      this.surface.refine(point, rotation);
      pinModel(this.rig, this.foot, this.surface.contact, rotation, this.modelRotation);
      return true;
    } else {
      if (!anchorModel(this.rig, point, rotation)) return false;
      this.surface = new SurfacePlacement(point, rotation);
      this.modelRotation.identity();
      this.foot = this.rig.workspaceRoot.worldToLocal(point.clone());
    }
    if (create) this.anchors.world.place(point, rotation);
    this.sync();
    return true;
  }
  private clearPreview() {
    this.preview?.restore();
    this.preview = undefined;
  }
  private cancelPlacement(keepDistance = false) {
    this.clearPreview();
    this.pulses = this.slide = undefined;
    this.depth.previewing = false;
    this.floatingOnly = false;
    this.quick = false;
    this.target.hidden = true;
    this.reticle.material.visible = true;
    this.clearTarget();
    ++this.generation;
    this.anchors.cancel();
    this.placing = false;
    this.measuring = false;
    if (!keepDistance) this.measure?.reset();
    this.releaseSource();
    this.notice(keepDistance ? (this.measure?.label ?? "") : "");
    this.sync();
  }
  private releaseSource() {
    const source = this.source;
    this.source = undefined;
    try {
      source?.cancel();
    } catch {
      /* The runtime may have ended first. */
    }
  }
  private async requestPlacement(mode: "entry" | "preview" | "marks" | "measure" = "preview") {
    const session = this.session;
    if (!session) return;
    this.editing();
    this.screen.inspect();
    this.placing = true;
    this.quick = mode === "entry";
    this.reticle.material.visible = !this.quick;
    this.measuring = mode === "measure";
    this.depth.previewing = mode === "entry" || mode === "preview";
    if (mode === "entry" || mode === "preview") this.pulses = new PlacementPulses();
    if (this.measuring && !this.measure) {
      this.measure = new XRMeasure();
      this.rig.trackingOrigin.add(this.measure.group);
    }
    const generation = this.generation;
    this.sync();
    if (mode === "entry" || mode === "preview") this.showTarget();
    if (!session.requestHitTestSource || this.place.hidden) {
      this.unavailable();
      return;
    }
    this.notice(mode === "marks" ? this.anchors.instruction : this.surfaceHint());
    try {
      const space = await session.requestReferenceSpace("viewer");
      if (generation !== this.generation) return;
      const source = await session.requestHitTestSource({ space });
      if (!source) throw new Error("No hit tests");
      if (generation !== this.generation) source.cancel();
      else this.source = source;
    } catch {
      if (generation !== this.generation) return;
      this.unavailable();
    }
  }
  private unavailable() {
    if (this.aiming && (this.depth.supported || this.mode.value === "auto")) {
      this.clearTarget();
      if (this.quick && !this.depth.supported) {
        this.cancelPlacement();
        this.notice("Surface detection unavailable · Drag to inspect");
        return;
      }
      this.floatingOnly = !this.depth.supported;
      this.releaseSource();
      this.notice(this.surfaceHint());
    } else {
      this.cancelPlacement();
      this.notice("Surface detection unavailable · Recenter to reset");
    }
  }
  private estimateSurface(now: number, viewer: DOMPointReadOnly) {
    // Only assist placement. Measurements and saved marks need native hits.
    if (!this.aiming || now - this.depthTime < 60) return null;
    const previous = now - this.depthTime < 240 ? this.depthCandidate : undefined;
    const depth = this.depth.sample;
    const next = depth && depthSurface(depth, viewer, this.mode.value as SurfaceMode);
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
  update(frame: XRFrame, reference: XRReferenceSpace | null, pose: XRViewerPose | null) {
    if (!this.session) return;
    if (reference && reference !== this.reference) {
      if (this.reference) this.onReset();
      this.reference?.removeEventListener?.("reset", this.onReset);
      this.reference = reference;
      reference.addEventListener?.("reset", this.onReset);
    }
    const tracked = !!pose && !pose.emulatedPosition && frame.session.visibilityState === "visible";
    this.canPlace = tracked && !!reference;
    const now = performance.now();
    this.roomLight.update(frame, reference, tracked, now);
    this.depthTools.light = this.roomLight.shadowLight;
    if (!this.screen.settingsPanel.hidden) this.syncLighting();
    if (!this.screen.editingWorkspace && !this.aiming) {
      const world = this.anchors.world;
      const located = world.tracking;
      let anchor = world.update(frame, reference, tracked);
      if (this.surface) {
        if (world.tracking) anchor = this.surface.resume(anchor, now);
        else if (located) this.surface.interrupt(now);
      }
      if (anchor) {
        const applied = this.placeAt(anchor, false, this.foot ? undefined : world.restoredPin);
        if (this.returning) {
          this.returning = false;
          this.notice(applied ? "Returned to anchor" : "Show a model before placing it");
        }
      } else if (this.returning && !world.busy && !world.hasAnchor) {
        this.returning = false;
        this.notice(world.status);
      }
    }
    // Aiming needs the current hit and its preview transform, both available
    // later in frame(). On tracking loss clear the previous shadow immediately.
    if (!this.aiming || !this.canPlace)
      this.depthTools.update(
        this.canPlace,
        this.aiming ? undefined : this.surface?.contact,
        this.surface?.rotation ?? this.rig.workspaceRoot.quaternion,
        !!this.offsets.length,
      );
    // Touch events arrive between XR frames. Wait for two live readings
    // before warning and leave the slide under the user's control.
    if (this.slide) {
      const sample = this.depth.sample;
      if (!this.canPlace || !this.surface || now > this.slide.expires) this.slide = undefined;
      else if (sample && pastTableEdge(sample, this.slide.from, this.surface)) this.slide.drops++;
      else this.slide.drops = 0;
    }
    this.showHint();
    if (this.actual.disabled !== !tracked)
      this.actual.disabled = this.place.disabled = this.measureButton.disabled = !tracked;
    if (!tracked && this.measure?.started) this.cancelPlacement();
    if (!tracked && this.placing) this.reticle.visible = false;
    if (!this.screen.settingsPanel.hidden && this.depth.supported) {
      const state = this.occlusionStatus();
      if (this.depthState.textContent !== state) this.depthState.textContent = state;
    }
    if (!tracked || !reference || !pose) {
      if (this.aiming) this.lostPose();
      return;
    }
    if (!this.source && !this.aiming) return;
    // Briefly tolerate absent hit results during touch-down. Never reuse
    // a hit across tracking loss, reference resets, or a change of filter.
    this.reticle.visible = this.aiming && now - this.lastHit < 180;
    let surface: ReturnType<typeof snapSurface> = null;
    try {
      for (const hit of this.source ? frame.getHitTestResults(this.source) : []) {
        const target = hit.getPose(reference);
        if (!target) continue;
        const snap = snapSurface(
          target.transform,
          pose.transform.position,
          this.measuring || this.anchors.aiming ? "auto" : (this.mode.value as SurfaceMode),
        );
        if (!snap) continue;
        if (this.aiming && snap.point.distanceTo(pose.transform.position) < 0.08) continue;
        surface = snap;
        this.depthCandidate = undefined;
        break;
      }
    } catch (error) {
      // An interrupted frame doesn't invalidate a session's hit-test source.
      if (!(error instanceof DOMException && error.name === "InvalidStateError")) {
        this.unavailable();
        return;
      }
    }
    surface ??= this.estimateSurface(now, pose.transform.position);
    if (surface) {
      if (this.aiming) {
        aimSurface(this.reticle, surface, now - this.lastHit);
        if (this.screen.settingsPanel.hidden) this.pulses?.signal("ready");
      } else {
        this.reticle.position.copy(surface.point);
        this.reticle.quaternion.copy(surface.rotation);
      }
      this.reticle.visible = true;
      this.lastHit = now;
    }
    if (this.measuring)
      this.measure?.preview(this.reticle.visible ? this.reticle.position : undefined);
    this.notice(
      !this.reticle.visible || this.anchors.aiming
        ? this.surfaceHint()
        : this.quick
          ? "Tap the ring to place · Drag to inspect"
          : !this.measuring
            ? "Tap anywhere to place on the ring"
            : !this.measure?.started
              ? "Tap to mark the first spot"
              : this.measure.label
                ? this.measure.label + " · Tap to finish"
                : "Move the ring to the second spot",
    );
  }
  tap(point: Vector2) {
    if (this.quick) {
      const { clientWidth, clientHeight } = this.screen.root;
      const distance = Math.hypot(
        (point.x - this.projected.x) * clientWidth,
        (point.y - this.projected.y) * clientHeight,
      );
      if (distance > 33) {
        this.dismissSearch(true);
        return false;
      }
      // A tap on the dashed ring is not a request to abandon the search.
      if (
        !this.reticle.visible ||
        !this.canPlace ||
        !this.camera ||
        performance.now() - this.lastHit > 180
      )
        return true;
      if (!this.preview) {
        this.preview = new PlacementPreview(this.rig);
        this.preview.show(this.camera, this.fitted, this.reticle);
      }
      if (this.preview.empty) {
        this.dismissSearch();
        this.notice("Show a model before placing it");
        return true;
      }
    }
    if (!this.placing) {
      // Let the next selection replace the placement confirmation immediately.
      if (!this.offsets.length && !this.measure?.complete) this.notice("");
      return !!this.offsets.length;
    }
    if (this.aiming) {
      if (!this.canPlace || !this.preview || this.preview.empty) return true;
      if (!this.reticle.visible && !this.floatingOnly && this.mode.value !== "auto") {
        this.notice(this.surfaceHint());
        return true;
      }
      const hit = this.reticle.visible;
      // Automatic occlusion requires a real surface and current depth.
      // Keep a manual Off choice through subsequent placement attempts.
      const checkDepth = (this.autoOcclude && hit) || this.depth.enabled;
      const centre = this.rig.workspaceRoot.localToWorld(this.preview.centre.clone());
      this.depth.enabled = !!(
        checkDepth &&
        hit &&
        this.camera &&
        this.depth.clearAt(centre, this.camera)
      );
      // Keep the exact transform the user saw. Other ways out of placement
      // restore the previous transform instead.
      this.preview = undefined;
      if (hit) {
        this.surface = new SurfacePlacement(this.reticle.position, this.reticle.quaternion);
        this.modelRotation.identity();
        this.foot = this.rig.workspaceRoot.worldToLocal(this.surface.contact.clone());
        // Depth is read before the next update. Arm the shadow on this tap.
        this.depthTools.setGrounded(true);
        this.anchors.world.place(this.surface.point, this.surface.rotation);
        this.pulses?.signal("placed");
      } else this.detach();
      this.cancelPlacement();
      const where = hit ? "Placed on surface" : "Placed in front";
      this.notice(
        checkDepth && this.depth.supported && !this.depth.enabled
          ? where + " · Occlusion off"
          : where,
      );
      return true;
    }
    if (this.reticle.visible) {
      const point = this.reticle.position.clone();
      if (this.measuring && this.measure) {
        if (this.measure.tap(point) && this.measure.complete) this.cancelPlacement(true);
        return true;
      }
      const pose = { point, rotation: this.reticle.quaternion.clone() };
      if (this.anchors.aiming) {
        const result = this.anchors.tap(pose, this.surface);
        if (!result) this.notice(this.anchors.instruction);
        else {
          this.cancelPlacement();
          this.notice(
            result.pose && !this.placeAt(result.pose, true, result.pin)
              ? "Show a model before placing it"
              : result.message,
          );
        }
        return true;
      }
    }
    return true;
  }
  covers(point: Vector3, camera: PerspectiveCamera) {
    return this.depth.covers(point, camera);
  }
  render(draw: () => void) {
    this.roomLight.render(() => drawSeparated(this.offsets, draw));
  }
}
