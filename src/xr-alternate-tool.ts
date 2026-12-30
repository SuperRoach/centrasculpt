import type { EditorToolState } from "./editor-tool-state";
import type { XRControllerState } from "./xr-input";
/** Transitions wait for Tool release and the whole transaction, including
 * buffered clay replay and Move reconstruction. Neither edge splits a stroke. */
export class XRAlternateTool {
  private armed = false;
  private owner = 0;
  private toolOwner = 0;
  private wanted = false;
  constructor(readonly tools: EditorToolState) {}
  get active(): boolean {
    return this.tools.alternateActive;
  }
  get feedback(): string {
    if (!this.active) return this.wanted ? "Alternate queued · release Tool trigger" : "";
    const mode = this.tools.port.settings().mode,
      name =
        this.tools.active === "clay"
          ? `Clay ${mode === "subtract" ? "SUBTRACT" : "ADD"}`
          : this.tools.active === "paint"
            ? mode === "paint-erase"
              ? "Erase"
              : "Paint"
            : this.tools.contextLabel;
    return `Alternate ${name} · release Support trigger to restore${this.wanted ? "" : " after Tool stroke"}`;
  }
  update(
    support: XRControllerState | undefined,
    tool: XRControllerState | undefined,
    enabled: boolean,
    strokeActive: boolean,
  ): void {
    const valid =
      enabled &&
      support?.connected &&
      support.tracked &&
      support.gripTracked &&
      support.role === "support" &&
      tool &&
      tool.tracked !== false &&
      tool.gripTracked !== false;
    if (!valid || support.connectionId !== this.owner || tool.connectionId !== this.toolOwner) {
      this.armed = false;
      this.wanted = false;
      this.owner = valid ? support.connectionId : 0;
      this.toolOwner = valid ? tool.connectionId : 0;
    }
    if (valid) {
      const b = support.buttons.trigger;
      if (!b.pressed && b.rawValue < 0.45) {
        this.armed = true;
        this.wanted = false;
      } else if (this.armed && b.justPressed && b.pressed) {
        this.wanted = this.active || !!this.tools.alternateTarget;
        this.armed = false;
      }
    }
    if (
      this.active === this.wanted ||
      strokeActive ||
      this.tools.busy ||
      tool?.buttons.trigger.pressed ||
      (tool?.buttons.trigger.rawValue ?? 0) >= 0.45
    )
      return;
    if (this.wanted) this.wanted = this.tools.beginAlternate();
    else this.tools.endAlternate();
  }
  /** Caller cancels the transaction first on interruptions, then restores settings. */
  cancel(): void {
    this.wanted = false;
    this.armed = false;
    this.owner = 0;
    this.toolOwner = 0;
    this.tools.endAlternate();
  }
}
