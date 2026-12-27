import { PerspectiveCamera, Quaternion, Raycaster, Vector2, Vector3 } from "three";
import type { CameraEffects } from "./camera-effects";
import { ClayPathControls } from "./clay-path";
import { CLAY_MESH_BUDGET_MS, CLAY_MESH_CHUNKS, ClayStrokeSession } from "./clay-stroke-session";
import type { EditorToolState } from "./editor-tool-state";
import { visibleLayerHit } from "./layer-picking";
import type { SdfLayer } from "./layers";
import { sculptTarget, selectionAdvice } from "./sculpt-guide";
import { projectHistoryShortcuts } from "./xr-history-shortcuts";
import { phoneViewCentre, type XRSceneRig } from "./xr-scene";
import { isTouchMode, type TouchMode, XRScreenControls } from "./xr-screen-controls";
import { moveHints, type ScreenMoveMode, ScreenMovePreview, XRScreenMove } from "./xr-screen-move";
import { releaseXRResources } from "./xr-session";

type SurfaceGesture = {
  hint: string;
  update(a: Vector2, b: Vector2): void;
};

export interface ScreenTracking {
  readonly aiming: boolean;
  start(session: XRSession): void;
  stop(): void;
  frame(camera: PerspectiveCamera): void;
  tap(point: Vector2): boolean;
  dismissSearch(): void;
  covers(point: Vector3, camera: PerspectiveCamera): boolean;
  reset(): void;
  navigate(pinch: boolean): boolean;
  beginSurfaceGesture(a: Vector2, b: Vector2): SurfaceGesture | undefined;
  rotated(): void;
  editing(): void;
  suspend(): void;
}
const inspectHint = "Tap to select · Drag to rotate · Pinch to zoom";

/** A handheld AR view has no grip pose. Use the runtime's actual projection
 * (including an off-centre lens) and keep view gestures on the workspace root. */
export class XRScreenInput {
  readonly root = document.createElement("div");
  private readonly camera = new PerspectiveCamera();
  private readonly ray = new Raycaster();
  private readonly viewPoint = new Vector2();
  private readonly pointers = new Map<number, Vector2>();
  private readonly contacts = new Set<number>();
  private readonly pressPoint = new Vector2();
  private readonly stroke: ClayStrokeSession;
  private readonly path = new ClayPathControls();
  private readonly status = document.createElement("output");
  private mode: TouchMode = "inspect";
  private moveMode: ScreenMoveMode = "drag";
  private move?: XRScreenMove;
  private moveDisplay?: ScreenMovePreview;
  private readonly controls: XRScreenControls;
  private readonly history: ReturnType<typeof projectHistoryShortcuts>;
  private touchStart = 0;
  private readonly origins = new Map<number, Vector2>();
  private multi = false;
  private surfaceGesture?: SurfaceGesture;
  private tap = false;
  private restorePreview = false;
  private scanEdit?: AbortController;
  tracking?: ScreenTracking;
  cameraEffects?: CameraEffects;
  private session?: XRSession;
  private screenOverlay = false;
  private cameraView = false;
  private tracked = false;
  private placed = false;
  private dragged = false;
  private backgroundDrag = false;
  private lastSample = 0;
  private clock = 0;
  outlineUntil = 0;

  constructor(
    private readonly rig: XRSceneRig,
    private readonly tools: EditorToolState,
    private readonly reference: () => XRReferenceSpace | null,
    private readonly changed: (reason?: "brush") => void,
    exit: () => void,
  ) {
    const layers = () => tools.port.layers();
    this.stroke = new ClayStrokeSession(layers, () => changed("brush"));
    this.history = projectHistoryShortcuts(layers, changed);
    this.root.id = "xr-screen";
    this.root.hidden = true;
    this.controls = new XRScreenControls(
      this.root,
      tools,
      () => this.overlay && this.visible && !this.pointers.size && !this.processing,
      (mode) => this.setMode(mode),
      (action) => this.guard(action),
    );
    this.status.setAttribute("aria-live", "polite");
    this.root.querySelector(".xr-actions")?.after(this.status);
    this.root.addEventListener("beforexrselect", (event) => {
      if (this.overlay) event.preventDefault();
    });
    // Include touches on controls and the slider, which never enter the clay
    // gesture map. Mobile browsers may delay :active until a tap is released.
    for (const type of ["pointerdown", "pointerup", "pointercancel"] as const)
      this.root.addEventListener(type, (event) => {
        if (type === "pointerdown") this.contacts.add(event.pointerId);
        else this.contacts.delete(event.pointerId);
        this.root.setAttribute("data-touching", String(this.contacts.size > 0));
      });
    this.root.addEventListener("click", (event) => {
      const button = (event.target as Element).closest("button");
      if (!button || !this.overlay || this.pointers.size || !this.visible) return;
      const { mode, action, move, colour } = button.dataset;
      if (this.processing && action !== "exit") {
        if (action === "undo") this.cancel();
        return;
      }
      this.guard(() => {
        if (action === "exit") exit();
        else if (action === "settings" || action === "tools") {
          if (this.trackedAR) this.tracking?.dismissSearch();
          this.controls.toggle(action);
        } else if (button.dataset.camera) this.cameraEffects?.toggle(button.dataset.camera);
        else if (action === "reset") {
          this.closeSettings();
          this.cameraEffects?.recenter();
          if (this.trackedAR) this.tracking?.reset();
          this.placed = false;
        } else if (action === "separate") {
          this.closeSettings();
          if (this.tools.busy) return;
          if (this.trackedAR) this.tracking?.editing();
          this.restorePreview = true;
          layers().viewMode = "separate";
          layers().syncPresentation();
          this.changed();
          this.inspect();
        } else if (action === "undo" || action === "redo") {
          this.closeSettings();
          this.status.textContent = this.history[action]().message;
        } else if (colour && !this.tools.busy) this.controls.setColour(colour);
        else if (move === "drag" || move === "depth" || move === "elastic" || move === "twist") {
          this.moveMode = move;
          this.setMode("move");
        } else if (isTouchMode(mode)) this.setMode(mode);
      });
    });
    for (const type of ["pointerdown", "pointermove", "pointerup"] as const)
      this.root.addEventListener(type, (event) => this.guard(() => this.pointer(event)));
    for (const type of ["pointercancel", "lostpointercapture"] as const)
      this.root.addEventListener(type, (event) => {
        if (this.pointers.has(event.pointerId)) this.cancel();
      });
    document.body.append(this.root);
  }

  get settingsPanel() {
    return this.controls.settingsPanel;
  }
  get cameraGesturesAllowed() {
    return (
      this.cameraView &&
      this.visible &&
      !this.contacts.size &&
      !this.pointers.size &&
      !this.processing &&
      this.settingsPanel.hidden &&
      !!this.root.querySelector("#xr-wheel[hidden]")
    );
  }
  get cameraMillimetres() {
    return this.tools.port.layers().display.precision.millimetresPerUnit;
  }
  closeSettings() {
    return this.controls.close();
  }
  get trackedAR() {
    return this.screenOverlay;
  }
  private get processing() {
    return !!this.scanEdit || this.move?.processing || this.stroke.phase === "committing";
  }
  get editingWorkspace() {
    // Live move previews require a stable world transform throughout a stroke.
    return !!this.scanEdit || !!this.move || this.stroke.active;
  }
  async insertScanClay(build: () => SdfLayer) {
    if (!this.trackedAR || !this.tracked || !this.visible || this.processing || this.pointers.size)
      return false;
    this.inspect();
    if (this.tools.busy) {
      this.status.textContent = "Finish the current edit before converting";
      return false;
    }
    const controller = new AbortController();
    this.scanEdit = controller;
    this.controls.cancelling(true);
    this.status.textContent = "Building scan clay…";
    try {
      await this.tools.port.layers().insertPersonalShape(build(), 1, controller.signal);
      this.restorePreview = false;
      this.changed();
      this.hint();
      return true;
    } catch (error) {
      if (!controller.signal.aborted)
        this.status.textContent =
          error instanceof Error ? error.message : "Couldn’t make scan clay";
      return false;
    } finally {
      if (this.scanEdit === controller) {
        this.scanEdit = undefined;
        this.controls.cancelling(false);
      }
    }
  }
  inspect() {
    this.setMode("inspect");
  }
  get overlay() {
    return this.cameraView || this.trackedAR;
  }
  private get visible() {
    return this.cameraView
      ? document.visibilityState === "visible"
      : this.session?.visibilityState === "visible";
  }
  private showTools(exit: string) {
    this.moveMode = "drag";
    this.controls.start(exit);
    this.inspect();
  }
  startCamera(video = true) {
    this.cameraView = true;
    this.root.hidden = false;
    this.showTools(video ? "Exit" : "Exit full screen");
  }
  interruptCameraGesture(refit = false) {
    if (!this.cameraView) return;
    if (this.pointers.size && !this.processing) this.cancel();
    if (refit) this.placed = false;
  }
  resetTrackedView() {
    if (!this.trackedAR) return;
    if (!this.processing || this.scanEdit) this.cancel();
    this.placed = false;
  }
  cameraFrame(camera: PerspectiveCamera) {
    if (!this.cameraView || !this.visible) return;
    if (this.cameraEffects?.paused) this.interruptCameraGesture();
    camera.updateWorldMatrix(true, false);
    this.camera.matrixWorld.copy(camera.matrixWorld);
    this.camera.matrixWorld.decompose(
      this.camera.position,
      this.camera.quaternion,
      this.camera.scale,
    );
    this.camera.projectionMatrix.copy(camera.projectionMatrix);
    this.camera.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
    this.updateOverlay();
  }
  start(session: XRSession) {
    if (this.session === session) return;
    this.session = session;
    // Some runtimes clear domOverlayState before dispatching end.
    this.screenOverlay = session.domOverlayState?.type === "screen";
    this.root.hidden = !this.overlay;
    if (this.overlay) {
      this.showTools("Exit AR");
      this.tracking?.start(session);
    } else session.addEventListener("select", this.select);
  }
  stop() {
    this.root.hidden = true;
    try {
      releaseXRResources(
        () => this.closeSettings(),
        () => this.suspend(),
        () => this.cameraEffects?.dispose(),
        () => {
          if (this.trackedAR) this.tracking?.stop();
        },
        () => this.session?.removeEventListener("select", this.select),
        () => this.moveDisplay?.dispose(),
      );
    } finally {
      this.cameraEffects = undefined;
      this.session = undefined;
      this.screenOverlay = false;
      this.cameraView = false;
      this.placed = false;
      this.moveDisplay = undefined;
      this.restoreViewMode();
    }
  }
  private restoreViewMode() {
    if (this.restorePreview) {
      const layers = this.tools.port.layers();
      this.restorePreview = false;
      if (!layers.project.layerStack.layers.some((l) => l.visible && l.adaptive)) {
        layers.viewMode = "boolean";
        layers.syncPresentation();
        this.changed();
      }
    }
  }
  suspend() {
    if (this.contacts.size) {
      this.contacts.clear();
      this.root.setAttribute("data-touching", "false");
    }
    try {
      if (this.tracked && this.trackedAR) this.tracking?.suspend();
    } finally {
      this.tracked = false;
      this.outlineUntil = 0;
      this.cancel();
    }
  }
  private cancel() {
    if (this.scanEdit) {
      this.scanEdit.abort();
      this.scanEdit = undefined;
      this.controls.cancelling(false);
      this.status.textContent = "Scan conversion cancelled";
    }
    this.pointers.clear();
    this.origins.clear();
    this.surfaceGesture = undefined;
    this.releaseMove("Move cancelled");
    if (this.stroke.active) {
      this.stroke.cancel();
      this.controls.cancelling(false);
      this.status.textContent = "Stroke cancelled";
    }
  }
  private guard(action: () => void) {
    try {
      action();
    } catch (error) {
      this.cancel();
      this.status.textContent = error instanceof Error ? error.message : "Touch interrupted";
    }
  }
  private setMode(mode: TouchMode) {
    if (mode !== "inspect") this.cameraEffects?.cancelPlacement();
    this.closeSettings();
    if (this.trackedAR && mode !== "inspect") this.tracking?.editing();
    this.mode = mode;
    this.outlineUntil = 0;
    this.controls.modeChanged(mode, this.moveMode);
    this.hint();
  }
  private hint() {
    if (this.tools.port.layers().viewMode !== "separate") {
      this.status.textContent = "To sculpt, choose Settings → Edit separate layers";
      return;
    }
    const hint =
      this.mode === "inspect"
        ? inspectHint
        : this.mode === "move"
          ? moveHints[this.moveMode]
          : "Tap or drag clay · Drag empty space to rotate";
    // Only these fixed gesture hints fade. Feedback and errors stay visible.
    this.status.innerHTML = `<span>${hint}</span>`;
  }

  // Without a DOM overlay, even a tap wholly between frames has a target ray.
  private readonly select = (event: XRInputSourceEvent) => {
    if (
      event.inputSource.targetRayMode !== "screen" ||
      this.session?.visibilityState !== "visible" ||
      Array.from(this.session.inputSources).some(
        (source) => source.targetRayMode === "tracked-pointer",
      )
    )
      return;
    const space = this.reference();
    if (!space) return;
    const pose = event.frame.getPose(event.inputSource.targetRaySpace, space);
    if (!pose) return;
    this.camera.matrixWorld.fromArray(pose.transform.matrix);
    this.ray.ray.origin.setFromMatrixPosition(this.camera.matrixWorld);
    this.ray.ray.direction.set(0, 0, -1).transformDirection(this.camera.matrixWorld);
    this.guard(() => this.pick());
  };

  frame(view?: XRView, emulated = false) {
    if (!view || this.session?.visibilityState !== "visible") {
      this.suspend();
      return;
    }
    const camera = this.camera;
    camera.matrixWorld.fromArray(view.transform.matrix);
    camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    camera.matrixWorld.decompose(camera.position, camera.quaternion, camera.scale);
    camera.projectionMatrix.fromArray(view.projectionMatrix);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    this.updateOverlay(emulated);
  }
  private updateOverlay(emulated = false) {
    const camera = this.camera;
    this.tracked = true;
    if (!this.placed) {
      const ready = this.rig.refreshPhoneFit();
      const root = this.rig.workspaceRoot;
      if (this.cameraEffects) root.quaternion.identity();
      else root.quaternion.copy(camera.quaternion);
      // The headset fit spans 65 cm. Leave room for the controls on narrow phone views.
      const p = camera.projectionMatrix.elements;
      const fit = Math.min(1, 2 / Math.max(p[0], p[5]));
      root.scale.setScalar(this.rig.presentationScale * fit);
      // In camera view the reference plane is fixed even if a marker has
      // already moved the virtual camera in this very frame.
      if (this.cameraEffects) root.position.set(0, 0, -0.95);
      else phoneViewCentre(root.position, camera);
      root.position.sub(
        this.rig.turntable.centre
          .clone()
          .multiplyScalar(root.scale.x)
          .applyQuaternion(root.quaternion),
      );
      root.updateWorldMatrix(true, true);
      // Show a preview during orientation-only tracking. Wait for the first
      // spatial pose before fixing it in the room, then let the user walk around.
      this.placed = ready && !emulated;
    }
    if (this.trackedAR) this.tracking?.frame(camera);
    if (this.stroke.active)
      this.guard(() => {
        if (this.stroke.phase === "committing") {
          if (this.stroke.pump(CLAY_MESH_BUDGET_MS)) {
            this.controls.cancelling(false);
            this.hint();
          }
          return;
        }
        const point = this.pointers.values().next().value;
        if (point && performance.now() - this.lastSample >= 10) this.paint(point);
        this.tools.port.layers().active.rebuildLive(CLAY_MESH_CHUNKS, CLAY_MESH_BUDGET_MS);
      });
  }

  private aim(point: Vector2) {
    const rect = this.root.getBoundingClientRect();
    this.viewPoint.set((point.x - rect.left) / rect.width, (point.y - rect.top) / rect.height);
    this.ray.setFromCamera(
      new Vector2(2 * this.viewPoint.x - 1, 1 - 2 * this.viewPoint.y),
      this.camera,
    );
  }
  private hit() {
    if (this.cameraEffects?.covers(this.viewPoint.x, this.viewPoint.y)) return null;
    const target = visibleLayerHit(this.ray, this.tools.port.layers());
    if (target && this.trackedAR && this.tracking?.covers(target.hit.point, this.camera))
      return null;
    return target;
  }
  private pick() {
    const layers = this.tools.port.layers();
    // Positioning only moves the workspace. A pending mesh rebuild must
    // not swallow the tap that confirms an already visible preview.
    if (this.trackedAR && this.tracking?.tap(this.viewPoint)) return;
    if (this.cameraEffects?.tap(this.ray.ray)) return;
    if (this.tools.busy) return;
    if (layers.viewMode !== "separate") {
      this.hint();
      return;
    }
    const target = this.hit();
    if (!target) {
      this.hint();
      return;
    }
    if (layers.selectedGroupId || target.id !== layers.project.activeLayerId)
      this.tools.selectLayer(target.id);
    this.outlineUntil = performance.now() + 1200;
    const layer = layers.active.layer;
    this.status.textContent = `Selected ${layer.name}${layer.locked ? " · Locked" : ""}`;
  }

  private releaseMove(message: string) {
    if (!this.move) return;
    this.move.cancel();
    this.move = undefined;
    this.controls.cancelling(false);
    this.status.textContent = message;
  }

  private async finishMove(move: XRScreenMove) {
    try {
      const result = move.finish();
      if (move.processing) {
        this.status.textContent = "Applying move…";
        this.controls.cancelling(true);
      }
      const committed = await result;
      if (this.move !== move) return;
      this.releaseMove(committed ? "Clay moved · Undo available" : moveHints[this.moveMode]);
      if (committed) this.changed("brush");
    } catch (error) {
      if (this.move === move)
        this.releaseMove(error instanceof Error ? error.message : "Move cancelled");
    }
  }

  private paint(point: Vector2) {
    if (this.mode === "inspect") return;
    const layers = this.tools.port.layers();
    this.aim(point);
    const target = this.hit();
    const now = performance.now();
    if (!this.stroke.active) {
      // Decide once at touch-down. Crossing the silhouette must never switch
      // between orbiting the workspace and changing the clay.
      if (!target && layers.viewMode === "separate") {
        this.backgroundDrag = true;
        return;
      }
      if (this.tools.busy) return;
      if (layers.viewMode !== "separate") return this.hint();
      const advice = selectionAdvice(sculptTarget(layers, true));
      if (advice || !target || target.id !== layers.project.activeLayerId) {
        this.status.textContent = advice || "Use Inspect to select the clay first";
        return;
      }
      if (this.mode === "move") {
        if (layers.active.mesher.pendingChunks) {
          this.status.textContent = "Wait for the clay surface to finish updating";
          return;
        }
        this.moveDisplay ??= new ScreenMovePreview(this.rig.trackingOrigin);
        this.move = new XRScreenMove(
          this.tools,
          this.moveMode,
          this.moveDisplay,
          target.hit.point,
          this.camera,
          this.root.clientWidth,
          this.root.clientHeight,
          this.controls.brushRadius,
        );
        this.hint();
        return;
      }
      this.lastSample = this.clock = now;
      this.stroke.begin(
        { ...this.tools.port.settings(), radius: this.controls.brushRadius, mode: this.mode },
        this.path,
        now - 1000 / 90,
      );
      this.status.textContent = {
        add: "Adding clay",
        subtract: "Subtracting clay",
        smooth: "Smoothing clay",
        paint: "Painting clay",
      }[this.mode];
    } else {
      this.clock += Math.min(50, now - this.lastSample);
      this.lastSample = now;
    }
    if (target?.id === layers.project.activeLayerId)
      this.stroke.sample(layers.active.surface.group.worldToLocal(target.hit.point), this.clock);
    else this.stroke.pauseSurface(this.clock);
  }

  private pointer(event: PointerEvent) {
    if (!this.overlay || !this.tracked || !this.visible) return;
    const id = event.pointerId,
      point = new Vector2(event.clientX, event.clientY);
    if (event.type === "pointerdown") {
      if (this.processing || event.target !== this.root || event.button !== 0) return;
      // A contact on a control or dismissing a popup owns this gesture.
      // Its second finger mustn't start an independent brush stroke.
      if (!this.pointers.size && this.contacts.size > 1) return;
      if (this.closeSettings() || this.cameraEffects?.paused) return;
      if (this.pointers.size >= 2) {
        this.tap = false;
        return;
      }
      this.root.setPointerCapture(id);
      this.origins.set(id, point.clone());
      this.pointers.set(id, point);
      this.backgroundDrag = false;
      if (this.pointers.size === 2) {
        if (this.multi) this.tap = false;
        this.multi = true;
        this.releaseMove("Move cancelled");
        if (this.stroke.active) this.stroke.cancel();
        if (this.trackedAR) {
          const [a, b] = this.pointers.values();
          this.surfaceGesture = this.tracking?.beginSurfaceGesture(a, b);
        }
        this.dragged = true;
        this.status.textContent = this.surfaceGesture?.hint ?? "Pinch to zoom · Slide to move";
      } else {
        this.multi = false;
        this.tap = true;
        this.touchStart = event.timeStamp;
        this.pressPoint.copy(point);
        this.dragged = false;
        this.paint(point);
      }
      return;
    }
    const previous = this.pointers.get(id);
    if (!previous) return;
    const end = event.type === "pointerup";
    if (
      event.timeStamp - this.touchStart > 300 ||
      point.distanceToSquared(this.origins.get(id)!) > 64
    )
      this.tap = false;
    if (this.multi) {
      if (this.pointers.size === 2 && !this.tap) {
        const [a, b] = this.pointers.values();
        if (this.surfaceGesture)
          this.surfaceGesture.update(previous === a ? point : a, previous === b ? point : b);
        else this.navigate(previous, point, previous === a ? b : a);
      }
    } else if (this.mode === "inspect" || this.backgroundDrag) {
      const tapTolerance = this.trackedAR && this.tracking?.aiming ? 20 : 8;
      if (!this.dragged && point.distanceToSquared(this.pressPoint) > tapTolerance * tapTolerance)
        this.dragged = true;
      if (this.dragged) this.navigate(previous, point);
      else if (end && this.mode === "inspect") {
        this.aim(point);
        this.pick();
      } else if (end) this.status.innerHTML = "<span>Drag empty space to rotate</span>";
    } else if (this.move) {
      this.move.update(this.pressPoint, point);
      if (end) void this.finishMove(this.move);
    } else if (this.stroke.active) {
      if (!previous.equals(point)) this.paint(point);
      if (end) {
        this.stroke.end();
        if (this.stroke.phase === "committing") {
          this.controls.cancelling(true);
          this.status.textContent = "Applying brush…";
        } else this.hint();
      }
    }
    if (end) {
      this.surfaceGesture = undefined;
      this.pointers.delete(id);
      this.origins.delete(id);
      if (!this.pointers.size && this.multi && this.tap)
        this.status.textContent = this.history.undo().message;
      else if (!this.pointers.size && this.dragged && !this.backgroundDrag) this.hint();
    } else previous.copy(point);
  }

  private navigate(from: Vector2, to: Vector2, other?: Vector2) {
    if (this.trackedAR && this.tracking && !this.tracking.navigate(!!other)) return;
    const root = this.rig.workspaceRoot,
      camera = this.camera;
    const centre = root.localToWorld(this.rig.turntable.centre.clone());
    const delta = to.clone().sub(from);
    root.position.sub(centre);
    if (other) {
      const ratio = Math.max(12, to.distanceTo(other)) / Math.max(12, from.distanceTo(other));
      const scale = this.rig.presentationScale;
      const next = Math.min(4 * scale, Math.max(0.1 * scale, root.scale.x * ratio));
      root.position.multiplyScalar(next / root.scale.x);
      root.scale.setScalar(next);
      const depth = camera.position
        .clone()
        .sub(centre)
        .dot(new Vector3(0, 0, 1).applyQuaternion(camera.quaternion));
      const p = camera.projectionMatrix.elements;
      centre.add(
        new Vector3(
          delta.x / (this.root.clientWidth * p[0]),
          -delta.y / (this.root.clientHeight * p[5]),
          0,
        )
          .multiplyScalar(depth)
          .applyQuaternion(camera.quaternion),
      );
    } else if (delta.lengthSq()) {
      const axis = new Vector3(delta.y, delta.x, 0).normalize().applyQuaternion(camera.quaternion);
      const rotation = new Quaternion().setFromAxisAngle(
        axis,
        (delta.length() * Math.PI) / this.root.clientWidth,
      );
      root.position.applyQuaternion(rotation);
      root.quaternion.premultiply(rotation).normalize();
    }
    root.position.add(centre);
    root.updateWorldMatrix(true, true);
    if (!other && delta.lengthSq() && this.trackedAR) this.tracking?.rotated();
  }
}
