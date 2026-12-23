import { PerspectiveCamera, Quaternion, Raycaster, Vector2, Vector3 } from "three";
import { BRUSH_RADIUS_LIMITS } from "./brush-settings";
import { ClayPathControls } from "./clay-path";
import { CLAY_MESH_BUDGET_MS, CLAY_MESH_CHUNKS, ClayStrokeSession } from "./clay-stroke-session";
import type { EditorToolState } from "./editor-tool-state";
import { setFluidCaption } from "./fluid-interface";
import { visibleLayerHit } from "./layer-picking";
import { sculptTarget, selectionAdvice } from "./sculpt-guide";
import { viewIcon } from "./view-controls";
import { toolIcon } from "./viewport-tools";
import { projectHistoryShortcuts } from "./xr-history-shortcuts";
import type { XRSceneRig } from "./xr-scene";
import { moveHints, type ScreenMoveMode, ScreenMovePreview, XRScreenMove } from "./xr-screen-move";

type Mode = "inspect" | "add" | "subtract" | "move";
// Keep each symbol, bridge and caption inside one stationary touch target.
const control = (key: "mode" | "action", id: string, label: string, icon: string) =>
  `<button type="button" class="fluid-control" data-${key}="${id}">
    <span class="fluid-symbol">${icon}</span>
    <span class="fluid-caption"><span class="fluid-text">${label}</span></span>
  </button>`;
const inspectHint = "Tap to select · Drag to rotate · Pinch to zoom";

/** A handheld AR view has no grip pose. Use the runtime's actual projection
 * (including an off-centre lens) and keep view gestures on the workspace root. */
export class XRScreenInput {
  readonly root = document.createElement("div");
  private readonly camera = new PerspectiveCamera();
  private readonly ray = new Raycaster();
  private readonly pointers = new Map<number, Vector2>();
  private readonly contacts = new Set<number>();
  private readonly pressPoint = new Vector2();
  private readonly stroke: ClayStrokeSession;
  private readonly path = new ClayPathControls();
  private readonly status = document.createElement("output");
  private mode: Mode = "inspect";
  private moveMode: ScreenMoveMode = "drag";
  private move?: XRScreenMove;
  private moveDisplay?: ScreenMovePreview;
  private readonly size = document.createElement("input");
  private session?: XRSession;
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
    const history = projectHistoryShortcuts(layers, changed);
    this.root.id = "xr-screen";
    this.root.hidden = true;
    this.root.innerHTML = `
      <div class="xr-screen-bar xr-actions" role="group" aria-label="Passthrough view">
        ${control("action", "undo", "Undo", viewIcon("undo"))}
        ${control("action", "reset", "Recenter", viewIcon("selected"))}
        ${control("action", "exit", "Exit AR", viewIcon("close"))}
      </div>
      <div class="xr-screen-tools">
        <div class="xr-screen-bar xr-move-options" role="group" aria-label="Move brush" hidden>
          <div>
            <button type="button" data-move="drag">Drag</button>
            <button type="button" data-move="depth">Depth</button>
            <button type="button" data-move="elastic">Elastic</button>
            <button type="button" data-move="twist">Twist</button>
          </div>
          <label>Size</label>
        </div>
        <div class="xr-screen-bar xr-tools" role="group" aria-label="Touch tools">
          ${control("mode", "inspect", "Inspect", viewIcon("view"))}
          ${control("mode", "add", "Add", toolIcon("add"))}
          ${control("mode", "subtract", "Subtract", toolIcon("subtract"))}
          ${control("mode", "move", "Move", toolIcon("translate"))}
        </div>
      </div>`;
    this.size.type = "range";
    this.size.min = String(BRUSH_RADIUS_LIMITS.min);
    this.size.max = String(BRUSH_RADIUS_LIMITS.max);
    this.size.step = "0.005";
    this.size.setAttribute("aria-label", "Move brush size");
    this.root.querySelector(".xr-move-options label")?.append(this.size);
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
      const { mode, action, move } = button.dataset;
      if (this.move?.processing && action !== "exit") {
        if (action === "undo") this.cancel();
        return;
      }
      if (action === "exit") exit();
      else if (action === "reset") this.placed = false;
      else if (action === "undo") this.status.textContent = history.undo().message;
      else if (move === "drag" || move === "depth" || move === "elastic" || move === "twist") {
        this.moveMode = move;
        this.setMode("move");
      } else if (mode === "inspect" || mode === "add" || mode === "subtract" || mode === "move")
        this.setMode(mode);
    });
    for (const type of ["pointerdown", "pointermove", "pointerup"] as const)
      this.root.addEventListener(type, (event) => this.guard(() => this.pointer(event)));
    for (const type of ["pointercancel", "lostpointercapture"] as const)
      this.root.addEventListener(type, (event) => {
        if (this.pointers.has(event.pointerId)) this.cancel();
      });
    document.body.append(this.root);
  }

  get overlay() {
    return this.cameraView || this.session?.domOverlayState?.type === "screen";
  }
  private get visible() {
    return this.cameraView
      ? document.visibilityState === "visible"
      : this.session?.visibilityState === "visible";
  }
  private showTools() {
    this.moveMode = "drag";
    this.size.value = String(this.tools.move.radius);
    this.setMode("inspect");
  }
  startCamera() {
    this.cameraView = true;
    this.root.hidden = false;
    this.showTools();
    this.root.querySelector<HTMLElement>('[data-action="exit"] .fluid-text')!.textContent = "Exit";
  }
  cameraFrame(camera: PerspectiveCamera) {
    if (!this.cameraView || !this.visible) return;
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
    this.root.hidden = !this.overlay;
    if (this.overlay) this.showTools();
    else session.addEventListener("select", this.select);
  }
  stop() {
    this.session?.removeEventListener("select", this.select);
    this.session = undefined;
    if (this.cameraView) {
      this.cameraView = false;
      this.root.querySelector<HTMLElement>('[data-action="exit"] .fluid-text')!.textContent =
        "Exit AR";
    }
    this.root.hidden = true;
    this.placed = false;
    this.suspend();
    this.moveDisplay?.dispose();
    this.moveDisplay = undefined;
  }
  suspend() {
    if (this.contacts.size) {
      this.contacts.clear();
      this.root.setAttribute("data-touching", "false");
    }
    this.tracked = false;
    this.outlineUntil = 0;
    this.cancel();
  }
  private cancel() {
    this.pointers.clear();
    this.releaseMove("Move cancelled");
    if (this.stroke.active) {
      this.stroke.cancel();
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
  private setMode(mode: Mode) {
    this.mode = mode;
    this.outlineUntil = 0;
    for (const button of this.root.querySelectorAll("button[data-mode]"))
      button.setAttribute("aria-pressed", String(button.getAttribute("data-mode") === mode));
    const options = this.root.querySelector<HTMLElement>(".xr-move-options");
    if (options) options.hidden = mode !== "move";
    for (const button of this.root.querySelectorAll("button[data-move]"))
      button.setAttribute(
        "aria-pressed",
        String(mode === "move" && button.getAttribute("data-move") === this.moveMode),
      );
    this.hint();
  }
  private hint() {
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

  frame(view?: XRView) {
    if (!this.overlay) return;
    if (!view || this.session?.visibilityState !== "visible") {
      this.suspend();
      return;
    }
    const camera = this.camera;
    camera.matrixWorld.fromArray(view.transform.matrix);
    camera.matrixWorld.decompose(camera.position, camera.quaternion, camera.scale);
    camera.projectionMatrix.fromArray(view.projectionMatrix);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    this.updateOverlay();
  }
  private updateOverlay() {
    const camera = this.camera;
    this.tracked = true;
    if (!this.placed) {
      const root = this.rig.workspaceRoot;
      root.quaternion.copy(camera.quaternion);
      // The headset fit spans 65 cm. Leave room for the controls on narrow phone views.
      const p = camera.projectionMatrix.elements;
      const fit = Math.min(1, 2 / Math.max(p[0], p[5]));
      root.scale.setScalar(this.rig.presentationScale * fit);
      root.position
        .set(0, 0, -0.95)
        .applyMatrix4(camera.matrixWorld)
        .sub(
          this.rig.turntable.centre
            .clone()
            .multiplyScalar(root.scale.x)
            .applyQuaternion(root.quaternion),
        );
      root.updateWorldMatrix(true, true);
      this.placed = true;
    }
    if (this.stroke.active)
      this.guard(() => {
        const point = this.pointers.values().next().value;
        if (point && performance.now() - this.lastSample >= 10) this.paint(point);
        this.tools.port.layers().active.rebuildLive(CLAY_MESH_CHUNKS, CLAY_MESH_BUDGET_MS);
      });
  }

  private aim(point: Vector2) {
    const rect = this.root.getBoundingClientRect();
    this.ray.setFromCamera(
      new Vector2(
        (2 * (point.x - rect.left)) / rect.width - 1,
        1 - (2 * (point.y - rect.top)) / rect.height,
      ),
      this.camera,
    );
  }
  private pick() {
    const layers = this.tools.port.layers();
    if (this.tools.busy) return;
    if (layers.viewMode !== "separate") {
      this.status.textContent = "Choose Separate Layers before entering AR";
      return;
    }
    const target = visibleLayerHit(this.ray, layers);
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

  private setCancelling(available: boolean) {
    const button = this.root.querySelector<HTMLButtonElement>('[data-action="undo"]');
    const caption = button?.querySelector<HTMLElement>(".fluid-caption");
    const symbol = button?.querySelector(".fluid-symbol");
    if (!button || !caption || !symbol) return;
    const label = available ? "Cancel" : "Undo";
    if (caption.textContent === label) return;
    symbol.innerHTML = viewIcon(available ? "close" : "undo");
    setFluidCaption(caption, label);
  }

  private releaseMove(message: string) {
    if (!this.move) return;
    this.move.cancel();
    this.move = undefined;
    this.size.disabled = false;
    this.setCancelling(false);
    this.status.textContent = message;
  }

  private async finishMove(move: XRScreenMove) {
    try {
      const result = move.finish();
      if (move.processing) {
        this.status.textContent = "Applying move…";
        this.setCancelling(true);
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
    const target = visibleLayerHit(this.ray, layers);
    const now = performance.now();
    if (!this.stroke.active) {
      // Decide once at touch-down. Crossing the silhouette must never switch
      // between orbiting the workspace and changing the clay.
      if (!target && layers.viewMode === "separate") {
        this.backgroundDrag = true;
        return;
      }
      if (this.tools.busy) return;
      const advice = selectionAdvice(sculptTarget(layers, true));
      if (
        advice ||
        layers.viewMode !== "separate" ||
        !target ||
        target.id !== layers.project.activeLayerId
      ) {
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
          Number(this.size.value),
        );
        this.size.disabled = true;
        this.hint();
        return;
      }
      this.lastSample = this.clock = now;
      this.stroke.begin(
        { ...this.tools.port.settings(), mode: this.mode },
        this.path,
        now - 1000 / 90,
      );
      this.status.textContent = this.mode === "add" ? "Adding clay" : "Subtracting clay";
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
      if (
        this.move?.processing ||
        event.target !== this.root ||
        event.button !== 0 ||
        this.pointers.size >= 2
      )
        return;
      this.root.setPointerCapture(id);
      this.pointers.set(id, point);
      this.backgroundDrag = false;
      if (this.pointers.size === 2) {
        this.releaseMove("Move cancelled");
        if (this.stroke.active) this.stroke.cancel();
        this.dragged = true;
        this.status.textContent = "Pinch to zoom · Slide to move";
      } else {
        this.pressPoint.copy(point);
        this.dragged = false;
        this.paint(point);
      }
      return;
    }
    const previous = this.pointers.get(id);
    if (!previous) return;
    const end = event.type === "pointerup";
    if (this.pointers.size === 2) {
      const [a, b] = this.pointers.values();
      this.navigate(previous, point, previous === a ? b : a);
    } else if (this.mode === "inspect" || this.backgroundDrag) {
      if (!this.dragged && point.distanceTo(this.pressPoint) > 7) this.dragged = true;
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
        this.hint();
      }
    }
    if (end) {
      this.pointers.delete(id);
      if (!this.pointers.size && this.dragged && !this.backgroundDrag) this.hint();
    } else previous.copy(point);
  }

  private navigate(from: Vector2, to: Vector2, other?: Vector2) {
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
  }
}
