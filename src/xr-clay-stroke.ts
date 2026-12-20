import type { Intersection, Object3D } from "three";
import {
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Raycaster,
  Uint16BufferAttribute,
  Vector3,
} from "three";
import { quietClay, spray } from "./clay-audio";
import { CLAY_TIP_REACH_METRES } from "./clay-path";
import { CLAY_MESH_BUDGET_MS, CLAY_MESH_CHUNKS, ClayStrokeSession } from "./clay-stroke-session";
import {
  type EditorTool,
  type EditorToolState,
  toolAllowsLiveBrushSizing,
} from "./editor-tool-state";
import type { IndependentLayers } from "./independent-layers";
import { pickOverlay } from "./sculpt-detail";
import { reflectPoint } from "./sdf";
import { sdfSurfaceHit } from "./sdf-surface-hit";
import { SparseSDFVolume } from "./sparse-sdf";
import { uniformScale } from "./transform";
import {
  hasTurntable,
  RotatingStrokeSampler,
  stableSculptMatrix,
  turntablePivotWorld,
} from "./turntable";
import type { VolumeBounds, VolumeStore } from "./volume-store";
import { XRBrushPreview } from "./xr-brush-preview";
import type { XRControllerState } from "./xr-input";
import { XRSnapGuide } from "./xr-snap-guide";
export interface XRStrokeInteraction {
  readonly active: boolean;
  readonly processing?: boolean;
  readonly processingProgress?: number;
  readonly feedback?: string;
  readonly liveSizing?: import("./xr-brush-sizing").XRLiveSizing | null;
  update(
    tool: XRControllerState | undefined,
    pose: Matrix4 | undefined,
    time: number,
    enabled: boolean,
    gripPose?: Matrix4,
    supportWorkspaceGrab?: boolean,
  ): void;
  cancel(): void;
}
/** Grip-relative free-space Clay/Smooth by default; optional surface follow. All path filtering/transaction work is device-independent. */
export class XRClayStroke implements XRStrokeInteraction {
  readonly controllerRaw: { position: number[]; direction: number[]; time: number }[] = [];
  readonly cursor: XRBrushPreview;
  readonly mirrorCursor: XRBrushPreview;
  readonly snapGuide: XRSnapGuide;
  readonly session: ClayStrokeSession;
  readonly preview = new Group();
  message = "";
  private readonly geometry = new BufferGeometry();
  private readonly positions = new Float32BufferAttribute(new Float32Array(16384 * 3), 3);
  private readonly segments = new Uint16BufferAttribute(new Uint16Array(16384 * 2), 1);
  private readonly material = new LineBasicMaterial({
    color: "#9de6cf",
    depthTest: false,
    transparent: true,
    opacity: 0.9,
    toneMapped: false,
  });
  private readonly hits: Intersection<Object3D>[] = [];
  private readonly line: LineSegments;
  private readonly mirrorLine: LineSegments;
  private readonly raycaster = new Raycaster();
  private readonly direction = new Vector3();
  private readonly local = new Vector3();
  private readonly inverse = new Matrix4();
  private readonly parentInverse = new Matrix4();
  private readonly anchor = new Matrix4();
  private readonly workspaceAnchor = new Matrix4();
  private readonly workspaceInverse = new Matrix4();
  private readonly samplingMatrix = new Matrix4();
  private readonly stableTarget = new Matrix4();
  private boundsVolume: VolumeStore | null = null;
  private bounds: VolumeBounds | null = null;
  private placementNote = "";
  private capturedPlacement: "free" | "surface" = "free";
  private rollingPath = false;
  private pausedForNavigation = false;
  private readonly rotatingSampler = new RotatingStrokeSampler();
  private readonly stableAnchor = new Matrix4();
  private processingMs = 0;
  private processingMeasured = false;
  private capturedTool: EditorTool = "clay";
  private owner = 0;
  private armed = false;
  private lastFrame: number | null = null;
  private lastPreview: unknown = null;
  private previewLength = 0;
  constructor(
    private readonly layers: () => IndependentLayers,
    private readonly tools: EditorToolState,
    root: Group,
    changed: () => void = () => {},
    private readonly issue: (event: "cancel" | "error") => void = () => {},
    private readonly paintSizing: () => boolean = () => false,
    private readonly workspace?: Object3D,
  ) {
    this.snapGuide = new XRSnapGuide(root);
    this.cursor = new XRBrushPreview(root);
    this.mirrorCursor = new XRBrushPreview(root);
    this.session = new ClayStrokeSession(layers, changed, true);
    this.geometry.setAttribute("position", this.positions);
    this.geometry.setIndex(this.segments);
    this.line = new LineSegments(this.geometry, this.material);
    this.mirrorLine = new LineSegments(this.geometry, this.material);
    this.mirrorLine.frustumCulled = false;
    this.preview.add(this.mirrorLine);
    this.line.frustumCulled = false;
    this.preview.add(this.line);
    this.preview.name = "Clay trajectory preview · not project data";
    this.preview.matrixAutoUpdate = false;
    this.preview.visible = false;
    this.line.renderOrder = 25;
    root.add(this.preview);
  }
  get liveSizing() {
    return this.session.phase === "drawing" && toolAllowsLiveBrushSizing(this.capturedTool)
      ? ("clay-radius" as const)
      : null;
  }
  get processingProgress(): number {
    return this.session.commitProgress;
  }
  get processing(): boolean {
    return this.session.phase === "committing";
  }
  get active(): boolean {
    return this.session.active;
  }
  get feedback(): string {
    if (this.placementNote) return this.placementNote;
    if (this.pausedForNavigation) return this.message;
    const label =
      this.tools.active === "smooth"
        ? "Smooth"
        : this.tools.active === "clay"
          ? "Clay"
          : this.tools.active[0].toUpperCase() + this.tools.active.slice(1);
    return this.session.phase === "committing"
      ? `${label}: applying the preview · one undo action`
      : this.session.phase === "drawing"
        ? this.session.buffered
          ? `${label} preview · release trigger to apply`
          : `${label}: freehand`
        : this.message;
  }
  cancel(): void {
    this.snapGuide.hide();
    if (this.active) quietClay();
    if (this.active) this.issue("cancel");
    this.rotatingSampler.reset();
    this.pausedForNavigation = false;
    this.message = "";
    this.placementNote = "";
    this.cursor.hide();
    this.mirrorCursor.hide();
    if (this.active) this.session.cancel();
    this.controllerRaw.length = 0;
    this.preview.visible = false;
    this.lastPreview = null;
    this.owner = 0;
    this.armed = false;
  }
  update(
    tool: XRControllerState | undefined,
    pose: Matrix4 | undefined,
    time: number,
    enabled: boolean,
    gripPose?: Matrix4,
    supportWorkspaceGrab = false,
  ): void {
    const metrics = this.layers().metrics,
      wasActive = this.active,
      start = performance.now();
    if (!wasActive) {
      this.processingMs = 0;
      this.processingMeasured = metrics.enabled;
    }
    if (!metrics.enabled) this.processingMeasured = false;
    try {
      this.step(tool, pose, time, enabled, gripPose, supportWorkspaceGrab);
    } finally {
      if (
        this.session.phase === "drawing" &&
        this.capturedTool === "clay" &&
        !this.pausedForNavigation &&
        tool?.buttons.trigger.pressed
      )
        spray(this.tools.brushRadius, tool.buttons.trigger.value);
      else quietClay();
      this.session.accountFrameCPU(performance.now() - start);
      if (metrics.enabled && this.processingMeasured && (wasActive || this.active)) {
        this.processingMs += performance.now() - start;
        if (!this.active) metrics.xrStroke.add(this.processingMs);
      }
    }
  }
  private step(
    tool: XRControllerState | undefined,
    pose: Matrix4 | undefined,
    time: number,
    enabled: boolean,
    gripPose: Matrix4 | undefined,
    supportWorkspaceGrab: boolean,
  ): void {
    const dt =
      this.lastFrame !== null
        ? Math.min(0.05, Math.max(0, (time - this.lastFrame) / 1000))
        : 1 / 90;
    this.lastFrame = time;
    const mode = this.tools.active,
      layers = this.layers(),
      pick = this.tools.overlayPick,
      placement = mode === "paint" || pick ? "surface" : this.tools.path.placement,
      canGrow = this.tools.port.settings().mode === "add" && !layers.active.layer.detail;
    if (placement === "free" && gripPose) pose = gripPose;
    const valid =
      enabled &&
      (mode === "paint" ||
        mode === "mask" ||
        mode === "clay" ||
        mode === "smooth" ||
        mode === "flatten" ||
        mode === "inflate" ||
        mode === "scrape" ||
        mode === "pinch" ||
        mode === "crease") &&
      tool?.role === "tool" &&
      tool.connected &&
      tool.tracked &&
      tool.gripTracked &&
      pose &&
      pose.elements.every(Number.isFinite) &&
      Math.abs(pose.determinant()) > 1e-10 &&
      (pick ||
        layers.viewMode === "separate" ||
        (!!layers.active.layer.detail && mode !== "paint")) &&
      layers.project.layerStack.layers.some((l) => l.id === layers.project.activeLayerId) &&
      layers.active.layer.editable;
    if (
      !valid ||
      (this.active &&
        (tool!.connectionId !== this.owner ||
          mode !== this.capturedTool ||
          placement !== this.capturedPlacement))
    ) {
      this.cancel();
      return;
    }
    const runtime = layers.active;
    runtime.surface.group.updateWorldMatrix(true, true);
    // Navigation moves the whole workspace. Compare the target and interpolate
    // turntable samples in workspace coordinates so only relative motion counts.
    const workspace = mode === "clay" ? this.workspace : undefined;
    if (workspace) this.workspaceInverse.copy(workspace.matrixWorld).invert();
    if (this.active || tool!.buttons.trigger.justPressed) {
      stableSculptMatrix(runtime.surface.group, this.stableTarget);
      if (workspace) this.stableTarget.premultiply(this.workspaceInverse);
    }
    if (
      this.active &&
      (this.stableTarget.elements.some(
        (v, i) => Math.abs(v - this.stableAnchor.elements[i]) > 1e-9,
      ) ||
        (workspace &&
          !supportWorkspaceGrab &&
          workspace.matrixWorld.elements.some(
            (v, i) => Math.abs(v - this.workspaceAnchor.elements[i]) > 1e-9,
          )))
    ) {
      this.cancel();
      this.message = "Stroke cancelled: target/workspace moved";
      return;
    }
    if (workspace) this.workspaceAnchor.copy(workspace.matrixWorld);
    this.anchor.copy(runtime.surface.group.matrixWorld);
    try {
      if (this.liveSizing) this.session.setRadius(this.tools.port.settings().radius);
      const radius = this.active
        ? this.session.localRadius
        : this.tools.port.settings().radius / uniformScale(runtime.layer.transform);
      if (this.session.phase === "committing") {
        this.cursor.show(
          runtime.surface.group,
          this.local,
          radius,
          mode === "smooth",
          true,
          this.tools.port.settings().mode === "subtract",
        );
        this.session.pump(runtime.volume instanceof SparseSDFVolume ? 5.5 : 4);
        if (mode === "paint") {
          this.cursor.hide();
          this.mirrorCursor.hide();
        }
        this.paint();
        return;
      }
      this.raycaster.ray.origin.setFromMatrixPosition(pose!);
      this.direction.set(0, 0, -1).transformDirection(pose!);
      this.raycaster.ray.direction.copy(this.direction);
      this.raycaster.far = 3;
      if (pick) {
        this.placementNote = "";
        this.mirrorCursor.hide();
        if (mode !== "clay" || pick.hostId !== runtime.layer.id || layers.selectedGroupId) {
          this.tools.overlayPick = undefined;
          this.cancel();
          return;
        }
        const trigger = tool!.buttons.trigger;
        const place = this.armed && trigger.pressed && trigger.justPressed;
        this.armed = !trigger.pressed;
        try {
          const region = pickOverlay(runtime.surface.group, this.raycaster, pick.settings);
          const edge = region.sizeMm / layers.display.precision.millimetresPerUnit;
          this.cursor.show(
            runtime.surface.group,
            this.local.fromArray(region.point),
            edge / 10 / uniformScale(runtime.layer.transform),
            false,
            true,
            region.operation === "difference",
          );
          this.message =
            "Trigger to place " + region.sizeMm + " mm overlay on " + runtime.layer.name;
          if (place) {
            layers.sculptRegions(pick.hostId, [region], {
              expectedRevision: pick.expectedRevision,
            });
            this.tools.overlayPick = undefined;
            this.cursor.hide();
            this.tools.port.shape.sync(layers.project.layerStack);
            this.tools.port.changed();
            this.tools.port.setSettings({
              ...this.tools.port.settings(),
              mode: "add",
              radius: Math.min(0.5, edge / 10),
            });
            this.tools.port.changed();
            this.message =
              region.operation === "difference"
                ? "Add carves · Subtract erases"
                : "Add raises clay · Subtract erases";
          }
        } catch (e) {
          this.cursor.hide();
          this.message = e instanceof Error ? e.message : String(e);
          if (place && layers.modellingRevision !== pick.expectedRevision)
            this.tools.overlayPick = undefined;
        }
        return;
      }
      this.inverse.copy(runtime.surface.group.matrixWorld).invert();
      const canPauseForNavigation =
        mode === "clay" && this.active && (supportWorkspaceGrab || this.pausedForNavigation);
      let hasTarget = false;
      this.placementNote = "";
      if (placement === "free") {
        this.local
          .copy(this.raycaster.ray.origin)
          .addScaledVector(this.direction, CLAY_TIP_REACH_METRES)
          .applyMatrix4(this.inverse);
        hasTarget = true;
        if (this.boundsVolume !== runtime.volume) {
          this.boundsVolume = runtime.volume;
          this.bounds = runtime.volume.bounds;
        }
        const b = this.bounds!;
        if (
          !canGrow &&
          (this.local.x < b.min[0] ||
            this.local.x > b.max[0] ||
            this.local.y < b.min[1] ||
            this.local.y > b.max[1] ||
            this.local.z < b.min[2] ||
            this.local.z > b.max[2])
        ) {
          if (!canPauseForNavigation) {
            this.cancel();
            this.cursor.show(runtime.surface.group, this.local, radius, false, false);
          }
          this.placementNote = "Outside layer volume · move the brush inside";
          if (!canPauseForNavigation) return;
          hasTarget = false;
        }
      } else {
        this.hits.length = 0;
        this.raycaster.intersectObject(
          runtime.layer.detail
            ? layers.viewMode === "boolean" &&
              layers.composite.group.visible &&
              layers.composite.stats
              ? layers.composite.group
              : layers.runtime(runtime.layer.detail.hostId).surface.group
            : runtime.surface.group,
          true,
          this.hits,
        );
        const hit = this.hits[0];
        if (hit) {
          this.local.copy(hit.point).applyMatrix4(this.inverse);
          hasTarget = true;
        } else if (this.active && (mode === "pinch" || mode === "crease")) {
          const origin = this.raycaster.ray.origin.clone().applyMatrix4(this.inverse),
            direction = this.direction.clone().transformDirection(this.inverse),
            end = this.raycaster.ray.at(3, new Vector3()).applyMatrix4(this.inverse),
            fieldHit = sdfSurfaceHit(runtime.volume, origin, direction, origin.distanceTo(end));
          if (fieldHit) {
            this.local.set(fieldHit.x, fieldHit.y, fieldHit.z);
            hasTarget = true;
          }
        }
      }
      if (hasTarget && this.active) {
        const projected = this.session.projectPoint(this.local);
        this.local.set(projected.x, projected.y, projected.z);
      }
      const nearBounds =
        !canGrow &&
        placement === "free" &&
        this.bounds &&
        [this.local.x, this.local.y, this.local.z].some(
          (v, i) =>
            v - radius < this.bounds!.min[i] + runtime.volume.step ||
            v + radius > this.bounds!.max[i] - runtime.volume.step,
        );
      if (nearBounds) this.placementNote = "Near layer bounds · brush will be clipped";
      if (hasTarget)
        this.cursor.show(
          runtime.surface.group,
          this.local,
          radius,
          mode === "smooth",
          !nearBounds,
          this.tools.port.settings().mode === "subtract",
        );
      else this.cursor.hide();
      if (hasTarget && layers.symmetry.enabled)
        this.mirrorCursor.show(
          runtime.surface.group,
          reflectPoint(this.local, layers.symmetry),
          radius,
          mode === "smooth",
          !nearBounds,
          this.tools.port.settings().mode === "subtract",
        );
      else this.mirrorCursor.hide();
      if (mode === "paint") {
        this.cursor.mesh.material.color.set(layers.paintColour);
        this.mirrorCursor.mesh.material.color.set(layers.paintColour);
      }
      this.cursor.showField(runtime.volume, this.local, mode);
      this.mirrorCursor.showField(runtime.volume, reflectPoint(this.local, layers.symmetry), mode);
      if (mode === "paint" && !this.paintSizing()) {
        this.cursor.hide();
        this.mirrorCursor.hide();
      }
      if (!this.active && !tool!.buttons.trigger.pressed) {
        this.armed = true;
        return;
      }
      if (
        !this.active &&
        (!this.armed || !tool!.buttons.trigger.justPressed || !tool!.buttons.trigger.pressed)
      )
        return;
      if (this.active && !tool!.buttons.trigger.pressed) {
        if (this.session.buffered && hasTarget) {
          this.recordController(time);
          this.session.sample(this.local, time);
        }
        this.session.end("frame-loop");
        if (this.processing && runtime.volume instanceof SparseSDFVolume) this.session.pump(3);
        this.pausedForNavigation = false;
        this.armed = true;
        this.paint();
        return;
      }
      if (!hasTarget && (mode === "paint" || canPauseForNavigation)) {
        if (this.active) {
          this.session.pauseSurface(time);
          this.rotatingSampler.reset();
          if (mode === "paint") {
            this.preview.visible = false;
            this.snapGuide.hide();
          } else this.paint();
        }
        this.pausedForNavigation = mode === "clay";
        this.message =
          mode === "paint"
            ? "Move pointer onto the surface to paint"
            : "Move pointer back onto the surface";
        return;
      }
      if (mode === "paint" || this.pausedForNavigation) this.message = "";
      this.pausedForNavigation = false;
      if (!hasTarget) {
        this.cancel();
        this.message = "Stroke cancelled: surface no longer under pointer";
        return;
      }
      if (!this.active) {
        this.controllerRaw.length = 0;
        this.capturedTool = mode;
        this.capturedPlacement = placement;
        this.anchor.copy(runtime.surface.group.matrixWorld);
        this.stableAnchor.copy(this.stableTarget);
        this.rotatingSampler.reset();
        this.rollingPath = hasTurntable(runtime.surface.group);
        this.session.begin(
          this.tools.port.settings(),
          this.tools.path,
          time - dt * 1000,
          placement === "free",
          this.rollingPath,
        );
        this.owner = tool!.connectionId;
        this.armed = false;
        this.message = "";
      }
      this.recordController(time);
      if (hasTurntable(runtime.surface.group)) {
        const working = this.local.clone().applyMatrix4(runtime.surface.group.matrixWorld);
        const pivot = turntablePivotWorld(runtime.surface.group);
        this.samplingMatrix.copy(runtime.surface.group.matrixWorld);
        if (workspace) {
          working.applyMatrix4(this.workspaceInverse);
          pivot?.applyMatrix4(this.workspaceInverse);
          this.samplingMatrix.premultiply(this.workspaceInverse);
        }
        this.rotatingSampler.sample(
          working,
          this.samplingMatrix,
          time,
          this.session.localRadius,
          (p, t) => this.session.sample(p, t),
          pivot,
        );
        this.anchor.copy(runtime.surface.group.matrixWorld);
      } else this.session.sample(this.local, time);
      if (!this.session.buffered) runtime.rebuildLive(CLAY_MESH_CHUNKS, CLAY_MESH_BUDGET_MS);
      this.paint();
    } catch (error) {
      this.cancel();
      this.issue("error");
      this.message = error instanceof Error ? error.message : "Stroke cancelled";
    }
  }
  private recordController(time: number): void {
    if (this.rollingPath && this.controllerRaw.length >= 8192) {
      let write = 1;
      for (let i = 2; i < this.controllerRaw.length; i += 2)
        this.controllerRaw[write++] = this.controllerRaw[i];
      this.controllerRaw.length = write;
    }
    this.controllerRaw.push({
      position: this.raycaster.ray.origin.toArray(),
      direction: this.raycaster.ray.direction.toArray(),
      time,
    });
  }
  private paint(): void {
    const guide = this.session.snapGuide;
    if (guide)
      this.snapGuide.show(this.anchor, guide.origin, guide.end, this.session.localRadius * 4);
    else this.snapGuide.hide();
    this.material.color.set(
      this.tools.active === "paint"
        ? this.layers().paintColour
        : this.tools.port.settings().mode === "subtract"
          ? "#a04b36"
          : this.tools.active === "smooth"
            ? "#a8c9ee"
            : "#9de6cf",
    );
    this.preview.visible = this.active && this.session.preview.length > 0;
    if (!this.preview.visible) return;
    if (
      this.lastPreview !== this.session.preview ||
      this.previewLength !== this.session.preview.length
    ) {
      this.lastPreview = this.session.preview;
      this.previewLength = this.session.preview.length;
      let indexCount = 0;
      this.session.preview.forEach((p, i) => {
        this.positions.setXYZ(i, p.x, p.y, p.z);
        if (i > 0 && !p.breakBefore) {
          this.segments.setX(indexCount++, i - 1);
          this.segments.setX(indexCount++, i);
        }
      });
      this.positions.needsUpdate = true;
      this.segments.needsUpdate = true;
      this.geometry.setDrawRange(0, indexCount);
    }
    const mirror = this.layers().symmetry;
    this.mirrorLine.visible = mirror.enabled;
    this.mirrorLine.scale.set(1, 1, 1);
    this.mirrorLine.position.set(0, 0, 0);
    if (mirror.enabled) {
      this.mirrorLine.scale[mirror.axis] = -1;
      this.mirrorLine.position[mirror.axis] = 2 * mirror.offset;
    }
    this.preview.matrix.copy(this.anchor);
    if (this.preview.parent) {
      this.preview.parent.updateWorldMatrix(true, false);
      this.parentInverse.copy(this.preview.parent.matrixWorld).invert();
      this.preview.matrix.premultiply(this.parentInverse);
    }
    this.preview.matrixWorldNeedsUpdate = true;
    this.preview.updateWorldMatrix(false, false);
  }
  dispose(): void {
    this.cancel();
    this.snapGuide.dispose();
    this.cursor.dispose();
    this.mirrorCursor.dispose();
    this.preview.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}
