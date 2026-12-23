import { type Group, Matrix3, type PerspectiveCamera, type Vector2, Vector3 } from "three";
import type { EditorToolState } from "./editor-tool-state";
import type { IndependentLayers } from "./independent-layers";
import { MoveMeshPreview } from "./move-mesh-preview";
import { SparseSDFVolume } from "./sparse-sdf";
import { uniformScale } from "./transform";
import { XRBrushPreview } from "./xr-brush-preview";

export const moveHints = {
  drag: "Pull clay · Drag empty space to rotate",
  depth: "Drag up to pull clay closer · Down to push",
  elastic: "Drag for a softer, elastic pull",
  twist: "Drag left or right to twist the clay",
};
export type ScreenMoveMode = keyof typeof moveHints;

/** Reuse the shader cache and brush geometry across grabs in one AR session. */
export class ScreenMovePreview {
  readonly mesh = new MoveMeshPreview();
  readonly cursor: XRBrushPreview;
  constructor(root: Group) {
    this.cursor = new XRBrushPreview(root);
  }
  dispose() {
    this.cursor.dispose();
    this.mesh.dispose();
  }
}

/** One surface grab. Freeze the camera basis and depth on press so phone
 * motion cannot deform the clay and a drag can continue beyond its silhouette. */
export class XRScreenMove {
  private readonly abort = new AbortController();
  private readonly basis = new Matrix3();
  private readonly step = new Vector3();
  private readonly axis = new Vector3();
  private readonly delta = new Vector3();
  private readonly layers: IndependentLayers;
  private readonly cursor: XRBrushPreview;
  private readonly preview: MoveMeshPreview;
  private readonly validTarget: () => boolean;
  private dragging = false;
  processing = false;

  constructor(
    private readonly tools: EditorToolState,
    private readonly mode: ScreenMoveMode,
    display: ScreenMovePreview,
    point: Vector3,
    camera: PerspectiveCamera,
    private readonly width: number,
    height: number,
    size: number,
  ) {
    const layers = tools.port.layers();
    this.layers = layers;
    const runtime = layers.active;
    const { surface, volume } = runtime;
    const revision = surface.revision;
    const anchor = surface.group.matrixWorld.clone();
    this.validTarget = () =>
      !this.abort.signal.aborted &&
      tools.port.layers() === layers &&
      layers.active === runtime &&
      runtime.layer.editable &&
      layers.viewMode === "separate" &&
      runtime.volume === volume &&
      runtime.surface === surface &&
      surface.revision === revision &&
      surface.group.matrixWorld.equals(anchor) &&
      this.preview.valid();
    const inverse = anchor.clone().invert();
    const local = point.clone().applyMatrix4(inverse);
    const radius = size / uniformScale(runtime.layer.transform);
    const depth = -point.clone().applyMatrix4(camera.matrixWorld.clone().invert()).z;
    const p = camera.projectionMatrix.elements;
    const vertical = (2 * depth) / (height * p[5]);
    this.step.set((2 * depth) / (width * p[0]), -vertical, -vertical);
    this.basis.setFromMatrix4(inverse.multiply(camera.matrixWorld));
    this.axis.set(0, 0, 1).applyMatrix3(this.basis).normalize();
    this.cursor = display.cursor;
    this.preview = display.mesh;
    try {
      tools.beginPreview(this);
      layers.beginPreview(this);
      const { falloff, strength, stiffness } = tools.move;
      this.preview.begin(
        surface.group,
        local,
        radius,
        falloff,
        strength,
        undefined,
        surface.spatial,
        mode === "elastic" ? "elastic" : "non-elastic",
        stiffness,
        radius,
        volume instanceof SparseSDFVolume ? layers.symmetry : undefined,
      );
      if (mode === "drag" || mode === "depth") this.preview.setRotation(this.axis, 0, "free");
      this.cursor.show(surface.group, local, radius, true);
    } catch (error) {
      this.cancel();
      throw error;
    }
  }

  update(start: Vector2, point: Vector2) {
    if (!this.validTarget()) throw new Error("Clay changed · Move cancelled");
    const dx = point.x - start.x,
      dy = point.y - start.y;
    const travel =
      this.mode === "depth"
        ? Math.abs(dy)
        : this.mode === "twist"
          ? Math.abs(dx)
          : Math.hypot(dx, dy);
    if (!this.dragging && travel < 5) return;
    this.dragging = true;
    if (this.mode === "twist") {
      const limit = (this.tools.move.angleClamp * Math.PI) / 180;
      const angle = (-dx * Math.PI * this.tools.move.angularStrength) / this.width;
      this.preview.setRotation(this.axis, Math.max(-limit, Math.min(limit, angle)), "twist");
    } else {
      if (this.mode === "depth") this.delta.set(0, 0, dy);
      else this.delta.set(dx, dy, 0);
      this.preview.update(this.delta.multiply(this.step).applyMatrix3(this.basis));
    }
  }

  async finish(): Promise<boolean> {
    if (!this.dragging || !this.validTarget()) return false;
    this.processing = true;
    this.cursor.hide();
    return this.layers.commitMove(
      this,
      this.preview.field,
      this.abort.signal,
      undefined,
      () => this.preview.restore(),
      this.validTarget,
    );
  }

  cancel() {
    if (this.abort.signal.aborted) return;
    this.abort.abort();
    this.preview.restore();
    this.cursor.hide();
    this.layers.endPreview(this);
    this.tools.endPreview(this);
  }
}
