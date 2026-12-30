import type { XRControllerState } from "./xr-input";

const DOUBLE_TAP_MS = 300;
const MAX_TAP_MS = 450;

/** Poll alongside the other XR actions. Never let a timeout open a panel during
 * another gesture, after a controller handoff, or in a different project. */
export class XRToolButton {
  private owner = 0;
  private project?: object;
  private context = "";
  private downAt?: number;
  private singleAt?: number;
  private ready = false;

  reset(): void {
    this.owner = 0;
    this.project = undefined;
    this.ready = false;
    this.downAt = this.singleAt = undefined;
  }

  step(
    tool: XRControllerState | undefined,
    time: number,
    enabled: boolean,
    project: object,
    context: string,
  ): "settings" | "mode" | undefined {
    const button = tool?.buttons.primary;
    if (
      !enabled ||
      !tool?.connected ||
      tool.role !== "tool" ||
      !tool.tracked ||
      !tool.gripTracked ||
      !button?.available ||
      !Number.isFinite(time)
    ) {
      this.reset();
      return;
    }
    if (tool.connectionId !== this.owner || this.project !== project || this.context !== context) {
      this.reset();
      this.owner = tool.connectionId;
      this.project = project;
      this.context = context;
    }
    if (this.downAt === undefined && this.singleAt !== undefined && time >= this.singleAt) {
      this.singleAt = undefined;
      this.ready = !button.pressed;
      return "settings";
    }
    if (button.pressed) {
      if (this.ready && button.justPressed) this.downAt = time;
      this.ready = false;
      return;
    }
    this.ready = button.rawValue < 0.45;
    if (this.downAt === undefined) return;
    const duration = time - this.downAt;
    this.downAt = undefined;
    if (!button.justReleased || duration < 0 || duration > MAX_TAP_MS) {
      this.singleAt = undefined;
      return;
    }
    if (this.singleAt !== undefined) {
      this.singleAt = undefined;
      return "mode";
    }
    this.singleAt = time + DOUBLE_TAP_MS;
  }
}
