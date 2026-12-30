import type { XRInteractionState } from "./workspace-grab";
import type { XRControllerState } from "./xr-input";
import type { StickDirection, StickDirectionOptions } from "./xr-stick-directions";
import { FourDirectionStick } from "./xr-stick-directions";
import { XRToolButton } from "./xr-tool-button";
export type XRMenuRequest = "tool-wheel" | "layers" | "tool-options" | "world";
export type XRShortcutBinding =
  | { kind: "command"; action: string }
  | { kind: "menu"; menu: XRMenuRequest };
export type XRShortcutResult = { ok: boolean; message: string };
export type XRShortcutOptions = {
  interactiveMenus?: boolean;
  bindings?: Readonly<Record<StickDirection, XRShortcutBinding>>;
  commands?: Readonly<Record<string, () => XRShortcutResult>>;
  requestMenu?: (menu: XRMenuRequest | null) => void;
  recognizer?: StickDirectionOptions;
};
export const SUPPORT_STICK_BINDINGS: Readonly<Record<StickDirection, XRShortcutBinding>> =
  Object.freeze({
    left: Object.freeze({ kind: "command", action: "undo" }),
    right: Object.freeze({ kind: "command", action: "redo" }),
    up: Object.freeze({ kind: "menu", menu: "tool-wheel" }),
    down: Object.freeze({ kind: "menu", menu: "layers" }),
  });
/** Semantic action router, independent of WebXR polling and scene rendering.
 * Command registry and menu requests are replaceable by future tools/palettes. */
export class XRSupportShortcuts {
  readonly stick: FourDirectionStick;
  readonly toolButton = new XRToolButton();
  private latched = false;
  toggleOptions(): void {
    this.stick.reset();
    this.latched = !this.latched;
    this.setMenu(this.latched ? "tool-options" : null);
    this.message = "";
    this.until = 0;
  }
  menu: XRMenuRequest | null = null;
  message = "";
  until = 0;
  successful = false;
  private owner = 0;
  constructor(private readonly options: XRShortcutOptions = {}) {
    this.stick = new FourDirectionStick(options.recognizer);
  }
  private setMenu(menu: XRMenuRequest | null): void {
    if (this.menu === menu) return;
    this.menu = menu;
    this.options.requestMenu?.(menu);
  }
  reset(): void {
    this.stick.reset();
    this.toolButton.reset();
    this.owner = 0;
    this.latched = false;
    this.setMenu(null);
    this.message = "";
    this.until = 0;
    this.successful = false;
  }
  step(
    support: XRControllerState | undefined,
    states: readonly XRControllerState[],
    interaction: XRInteractionState,
    time: number,
    active = true,
    menuBusy = false,
    acceptsAlternate = false,
  ): void {
    const valid =
      active &&
      support?.connected &&
      support.role === "support" &&
      support.tracked &&
      support.gripTracked &&
      support.stick.available;
    if (
      !active ||
      (support && (!support.tracked || !support.gripTracked)) ||
      (this.latched &&
        !states.some((s) => s.role === "tool" && s.connected && s.tracked && s.gripTracked))
    ) {
      this.reset();
      return;
    }
    if (support && this.owner !== support.connectionId) {
      this.reset();
      this.owner = support.connectionId;
    }
    // A held/rejected grip or trigger also reserves input, even without a valid target.
    const blocked =
      menuBusy ||
      (interaction !== "idle" && interaction !== "menu") ||
      states.some(
        (s) =>
          s.connected &&
          (s.buttons.grip.pressed ||
            s.buttons.grip.rawValue >= 0.45 ||
            ((!this.menu ||
              !this.options.interactiveMenus ||
              (s.role !== "tool" && !(s.role === "support" && acceptsAlternate))) &&
              (s.buttons.trigger.pressed || s.buttons.trigger.rawValue >= 0.45))),
      );
    if (blocked || (!valid && !this.latched)) {
      this.stick.reset();
      this.latched = false;
      this.setMenu(null);
      this.message = "";
      this.until = 0;
      return;
    }
    if (this.latched || !valid) return;
    const direction = this.stick.update(support.stick.x, support.stick.y);
    if (this.menu && !this.stick.held) this.setMenu(null);
    if (!direction) return;
    const binding = (this.options.bindings ?? SUPPORT_STICK_BINDINGS)[direction];
    if (binding.kind === "menu") {
      this.setMenu(binding.menu);
      this.message = "";
      this.until = 0;
      return;
    }
    let result: XRShortcutResult;
    try {
      result = this.options.commands?.[binding.action]?.() ?? {
        ok: false,
        message: "Action unavailable",
      };
    } catch {
      result = { ok: false, message: "Action unavailable — check layer locks" };
    }
    this.message = result.message;
    this.successful = result.ok;
    this.until = time + 1100;
  }
}
