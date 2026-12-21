import { PerspectiveCamera, Quaternion, Raycaster, Vector2, Vector3 } from "three";
import { ClayPathControls } from "./clay-path";
import { CLAY_MESH_BUDGET_MS, CLAY_MESH_CHUNKS, ClayStrokeSession } from "./clay-stroke-session";
import type { EditorToolState } from "./editor-tool-state";
import { visibleLayerHit } from "./layer-picking";
import { sculptTarget, selectionAdvice } from "./sculpt-guide";
import { projectHistoryShortcuts } from "./xr-history-shortcuts";
import type { XRSceneRig } from "./xr-scene";

type Mode = "inspect" | "add" | "subtract";
const inspectHint = "Tap to select · Drag to rotate · Pinch to zoom";

/** A handheld AR view has no grip pose. Use the runtime's actual projection
 * (including an off-centre lens) and keep view gestures on the workspace root. */
export class XRScreenInput {
  readonly root = document.createElement("div");
  private readonly camera = new PerspectiveCamera();
  private readonly ray = new Raycaster();
  private readonly pointers = new Map<number, Vector2>();
  private readonly pressPoint = new Vector2();
  private readonly stroke: ClayStrokeSession;
  private readonly path = new ClayPathControls();
  private readonly status = document.createElement("output");
  private mode: Mode = "inspect";
  private session?: XRSession;
  private tracked = false;
  private placed = false;
  private dragged = false;
  private lastSample = 0;
  private clock = 0;
  outlineUntil = 0;

  constructor(
    private readonly rig: XRSceneRig,
    private readonly tools: EditorToolState,
    private readonly reference: () => XRReferenceSpace | null,
    changed: (reason?: "brush") => void,
    exit: () => void,
  ) {
    const layers = () => tools.port.layers();
    this.stroke = new ClayStrokeSession(layers, () => changed("brush"));
    const history = projectHistoryShortcuts(layers, changed);
    this.root.id = "xr-screen";
    this.root.hidden = true;
    this.root.innerHTML = `
      <div class="xr-screen-bar" role="group" aria-label="Passthrough view">
        <button type="button" data-action="reset">Recenter</button>
        <button type="button" data-action="exit">Exit AR</button>
      </div>
      <div class="xr-screen-tools">
        <div class="xr-screen-bar" role="group" aria-label="Touch tools">
          <button type="button" data-mode="inspect">Inspect</button>
          <button type="button" data-mode="add">Add</button>
          <button type="button" data-mode="subtract">Subtract</button>
          <button type="button" data-action="undo">Undo</button>
        </div>
      </div>`;
    this.status.setAttribute("aria-live", "polite");
    this.root.querySelector(".xr-screen-tools")?.prepend(this.status);
    this.root.addEventListener("beforexrselect", (event) => {
      if (this.overlay) event.preventDefault();
    });
    this.root.addEventListener("click", (event) => {
      const button = (event.target as Element).closest("button");
      if (
        !button ||
        !this.overlay ||
        this.pointers.size ||
        this.session?.visibilityState !== "visible"
      )
        return;
      const { mode, action } = button.dataset;
      if (action === "exit") exit();
      else if (action === "reset") this.placed = false;
      else if (action === "undo") this.status.textContent = history.undo().message;
      else if (mode === "inspect" || mode === "add" || mode === "subtract") this.setMode(mode);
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
    return this.session?.domOverlayState?.type === "screen";
  }
  start(session: XRSession) {
    if (this.session === session) return;
    this.session = session;
    this.root.hidden = !this.overlay;
    if (this.overlay) this.setMode("inspect");
    else session.addEventListener("select", this.select);
  }
  stop() {
    this.session?.removeEventListener("select", this.select);
    this.session = undefined;
    this.root.hidden = true;
    this.placed = false;
    this.suspend();
  }
  suspend() {
    this.tracked = false;
    this.outlineUntil = 0;
    this.cancel();
  }
  private cancel() {
    this.pointers.clear();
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
    this.hint();
  }
  private hint() {
    this.status.textContent =
      this.mode === "inspect" ? inspectHint : "Tap or drag on the selected clay";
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
      this.status.textContent = inspectHint;
      return;
    }
    if (layers.selectedGroupId || target.id !== layers.project.activeLayerId)
      this.tools.selectLayer(target.id);
    this.outlineUntil = performance.now() + 1200;
    const layer = layers.active.layer;
    this.status.textContent = `Selected ${layer.name}${layer.locked ? " · Locked" : ""}`;
  }

  private paint(point: Vector2) {
    if (this.mode === "inspect") return;
    const layers = this.tools.port.layers();
    this.aim(point);
    const target = visibleLayerHit(this.ray, layers);
    const now = performance.now();
    if (!this.stroke.active) {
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
    if (!this.overlay || !this.tracked || this.session?.visibilityState !== "visible") return;
    const id = event.pointerId,
      point = new Vector2(event.clientX, event.clientY);
    if (event.type === "pointerdown") {
      if (event.target !== this.root || event.button !== 0 || this.pointers.size >= 2) return;
      this.root.setPointerCapture(id);
      this.pointers.set(id, point);
      if (this.pointers.size === 2) {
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
    } else if (this.mode === "inspect") {
      if (!this.dragged && point.distanceTo(this.pressPoint) > 7) this.dragged = true;
      if (this.dragged) this.navigate(previous, point);
      else if (end) {
        this.aim(point);
        this.pick();
      }
    } else if (this.stroke.active) {
      if (!previous.equals(point)) this.paint(point);
      if (end) {
        this.stroke.end();
        this.hint();
      }
    }
    if (end) {
      this.pointers.delete(id);
      if (!this.pointers.size && this.dragged) this.hint();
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
