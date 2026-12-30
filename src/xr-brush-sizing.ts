import { BRUSH_RADIUS_LIMITS } from "./brush-settings";
import type { EditorToolState } from "./editor-tool-state";
import { toolAllowsLiveBrushSizing, toolSizingBinding } from "./editor-tool-state";
import type { XRControllerState } from "./xr-input";
import type { XRSizeRulerState } from "./xr-size-ruler";

export type XRLiveSizing =
  | "clay-radius"
  | "tube-radius"
  | "move-falloff"
  | { setMoveRadius(radius: number): boolean };

export interface XRAnalogToolControl {
  ruler?(time: number): XRSizeRulerState | null;
  readonly feedback: string;
  update(
    tool: XRControllerState | undefined,
    states: readonly XRControllerState[],
    time: number,
    enabled: boolean,
    busy: boolean,
    alternateActive?: boolean,
    liveSizing?: XRLiveSizing | null,
  ): boolean;
  reset(): void;
}
/** Consumes logical Tool stick values after hardware dead-zone parsing. No source edits.
 * Positive Y is down in WebXR, hence the negative exponent for up-to-grow. */
export class XRBrushSizing implements XRAnalogToolControl {
  changing = false;
  feedback = "";
  private until = 0;
  private owner = 0;
  private mode = "";
  private lastTime: number | null = null;
  private armed = false;
  private shownRadius = "";
  private rulerPosition = 0;
  private rulerUntil = 0;
  readonly rate = 0.9;
  readonly axisDeadZone = 0.08;
  constructor(private readonly tools: EditorToolState) {}
  reset(): void {
    this.changing = false;
    this.feedback = "";
    this.until = 0;
    this.owner = 0;
    this.mode = "";
    this.lastTime = null;
    this.armed = false;
    this.shownRadius = "";
    this.rulerUntil = 0;
  }
  ruler(time: number): XRSizeRulerState | null {
    if (time >= this.rulerUntil) return null;
    return { position: this.rulerPosition, opacity: Math.min(1, (this.rulerUntil - time) / 250) };
  }
  private showRadius(value: number, min: number, max: number, time: number): void {
    this.rulerPosition = Math.max(0, Math.min(1, Math.log(value / min) / Math.log(max / min)));
    this.rulerUntil = time + 900;
  }
  update(
    tool: XRControllerState | undefined,
    states: readonly XRControllerState[],
    time: number,
    enabled: boolean,
    busy: boolean,
    alternateActive = false,
    liveSizing: XRLiveSizing | null = null,
  ): boolean {
    this.changing = false;
    if (!Number.isFinite(time)) {
      this.reset();
      return false;
    }
    if (time >= this.until) this.feedback = "";
    const mode = this.tools.active,
      binding = toolSizingBinding(mode);
    if (
      !tool?.connected ||
      tool.role !== "tool" ||
      !tool.tracked ||
      !tool.gripTracked ||
      !tool.stick.available ||
      !Number.isFinite(tool.stick.x) ||
      !Number.isFinite(tool.stick.y) ||
      (binding !== "brush-radius" && binding !== "shape-scale")
    ) {
      this.reset();
      return false;
    }
    // Opposite and Move variants can change the operation without changing
    // the tool id. Re-centre before applying a held axis to the other brush.
    const sizingMode = alternateActive ? `alternate:${mode}` : mode;
    if (this.owner !== tool.connectionId || this.mode !== sizingMode) {
      this.reset();
      this.owner = tool.connectionId;
      this.mode = sizingMode;
    }
    const dt =
      this.lastTime === null ? 0 : Math.max(0, Math.min(0.05, (time - this.lastTime) / 1000));
    this.lastTime = time;
    // Only the active alternate brush reserves Support trigger for its hold.
    // Tool trigger, every grip and all higher-priority owners still block sizing.
    const moveRadius =
      mode === "move" && liveSizing && typeof liveSizing === "object" ? liveSizing : null;
    const live =
      !!moveRadius ||
      (liveSizing === "tube-radius" && mode === "tube") ||
      (liveSizing === "clay-radius" && toolAllowsLiveBrushSizing(mode)) ||
      (liveSizing === "move-falloff" && mode === "move");
    const blocked =
      !enabled ||
      (!live && (busy || this.tools.busy)) ||
      states.some(
        (s) =>
          s.connected &&
          (s.buttons.grip.pressed ||
            s.buttons.grip.rawValue >= 0.45 ||
            (!(
              (live && s.role === "tool") ||
              (alternateActive &&
                binding === "brush-radius" &&
                s.role === "support" &&
                s.tracked &&
                s.gripTracked)
            ) &&
              (s.buttons.trigger.pressed || s.buttons.trigger.rawValue >= 0.45))),
      );
    if (blocked) {
      this.armed = false;
      this.feedback = "";
      this.rulerUntil = 0;
      return false;
    }
    const x = Math.max(-1, Math.min(1, tool.stick.x)),
      y = Math.max(-1, Math.min(1, tool.stick.y)),
      magnitude = Math.hypot(x, y);
    if (magnitude <= 0.12) {
      this.armed = true;
      return false;
    }
    if (
      !this.armed ||
      Math.abs(y) <= this.axisDeadZone ||
      Math.abs(x) > Math.abs(y) * 0.75 ||
      dt === 0
    )
      return false;
    const axis = (Math.sign(y) * (Math.abs(y) - this.axisDeadZone)) / (1 - this.axisDeadZone),
      settings = this.tools.port.settings(),
      current = this.tools.brushRadius;
    if (binding === "shape-scale") {
      const current = this.tools.port.shape.definition.transform.scale[0],
        scale = Math.max(0.02, Math.min(10, current * Math.exp(-axis * this.rate * dt)));
      if (!this.tools.setStampScale(scale)) return false;
      this.showRadius(scale, 0.02, 10, time);
      this.feedback = `Stamp scale ${scale.toFixed(3)}×`;
      this.until = time + 900;
      return true;
    }
    if (liveSizing === "move-falloff") {
      if (!this.tools.setLiveMoveFalloff(this.tools.move.falloff + axis * 2 * dt)) return false;
      this.feedback = `Elastic edge softness ${this.tools.move.falloff.toFixed(2)} · up softer / down firmer`;
      this.until = time + 900;
      return true;
    }
    const minimum = this.tools.minimumRadius ?? BRUSH_RADIUS_LIMITS.min;
    // Feather small changes on a refined layer. Full stick travel keeps
    // its usual speed so it is still easy to return to a broad brush.
    const fine =
      minimum <= 0.08 &&
      current <= 0.14 &&
      (mode === "move" || mode === "clay" || mode === "smooth");
    const amount = fine ? axis * (0.35 + 0.65 * Math.abs(axis)) : axis;
    const radius = Math.max(
      minimum,
      Math.min(BRUSH_RADIUS_LIMITS.max, current * Math.exp(-amount * this.rate * dt)),
    );
    const changed = moveRadius
      ? moveRadius.setMoveRadius(radius)
      : liveSizing === "tube-radius"
        ? this.tools.setLiveTubeRadius(radius)
        : liveSizing === "clay-radius"
          ? this.tools.setLiveClayRadius(radius)
          : this.tools.setBrushRadius(radius, settings);
    if (!changed && !moveRadius && radius !== current) return false;
    this.changing = changed;
    const effective = this.tools.brushRadius;
    this.showRadius(effective, minimum, BRUSH_RADIUS_LIMITS.max, time);
    const layers = this.tools.port.layers();
    const mm = layers.display.precision.millimetresPerUnit;
    const spacing = layers.active.volume.step * layers.active.layer.transform.scale[0];
    const shown =
      (effective * mm).toPrecision(3) +
      " mm · Ø " +
      (2 * effective * mm).toPrecision(3) +
      " mm" +
      (effective < 2 * spacing ? " · Undersampled" : fine ? " · Fine" : "");
    if (shown !== this.shownRadius || !this.feedback) {
      this.feedback = `${mode === "move" ? "Move influence" : "Radius"} ${shown}`;
      this.shownRadius = shown;
    }
    this.until = time + 900;
    return changed;
  }
}
