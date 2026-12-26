import { BRUSH_RADIUS_LIMITS } from "./brush-settings";
import type { EditorToolState } from "./editor-tool-state";
import { setFluidCaption } from "./fluid-interface";
import { PAINT_SWATCHES } from "./sculpt-paint";
import { viewIcon } from "./view-controls";
import { toolIcon } from "./viewport-tools";
import type { ScreenMoveMode } from "./xr-screen-move";

const modes = {
  inspect: ["Inspect", viewIcon("view")],
  add: ["Add", toolIcon("add")],
  subtract: ["Subtract", toolIcon("subtract")],
  smooth: ["Smooth", toolIcon("smooth")],
  paint: ["Paint", toolIcon("paint")],
  move: ["Move", toolIcon("translate")],
};
export type TouchMode = keyof typeof modes;
export function isTouchMode(value?: string): value is TouchMode {
  return !!value && Object.hasOwn(modes, value);
}

// A room-sized scan can have samples farther apart than the standard brush
// radius. Keep the whole slider useful on coarse clay, including after reopen.
// The project's saved brush preference stays in its normal range.
export function touchRadius(radius: number, spacing: number) {
  const { min, max } = BRUSH_RADIUS_LIMITS;
  if (spacing * 2 <= min) return radius;
  const fraction = Math.max(0, Math.min(1, (radius - min) / (max - min)));
  return 2 * spacing + fraction * (Math.max(max, 6 * spacing) - 2 * spacing);
}

const swatches = [
  "Red",
  "Orange",
  "Yellow",
  "Green",
  "Blue",
  "Purple",
  "Pink",
  "White",
  "Black",
  "Sage",
];
const slider = (name: string, label: string) =>
  `<label class="xr-slider"><span>${label}</span><input type="range" data-field="${name}" aria-label="${label}" min="0.01" max="1" step="0.01"><span></span></label>`;

/** Shared by tracked AR, camera view and the plain full-screen canvas. */
export class XRScreenControls {
  readonly settingsPanel: HTMLDivElement;
  private readonly settings: HTMLButtonElement;
  private readonly picker: HTMLButtonElement;
  private readonly wheel: HTMLDivElement;
  private readonly radius: HTMLInputElement;
  private readonly strength: HTMLInputElement;
  private readonly colour: HTMLInputElement;
  private mode: TouchMode = "inspect";
  private moveSize = 0.3;
  private drag?: { id: number; x: number; y: number; moving: boolean; over?: HTMLButtonElement };

  constructor(
    private readonly root: HTMLElement,
    private readonly tools: EditorToolState,
    private readonly available: () => boolean,
    private readonly select: (mode: TouchMode) => void,
    private readonly guard: (action: () => void) => void,
  ) {
    root.innerHTML = `
      <div class="xr-actions" role="group" aria-label="Sculpt controls">
        <div class="xr-history">
          <button type="button" data-action="undo" aria-label="Undo">${viewIcon("undo")}</button>
          <button type="button" data-action="redo" aria-label="Redo">${viewIcon("redo")}</button>
        </div>
        <button type="button" data-action="settings" aria-label="Settings" aria-expanded="false" aria-controls="xr-settings">
          <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 5h3m5 0h10M3 12h10m5 0h3M3 19h3m5 0h10"/><circle cx="8.5" cy="5" r="2.5"/><circle cx="15.5" cy="12" r="2.5"/><circle cx="8.5" cy="19" r="2.5"/></svg>
          ${viewIcon("down")}
        </button>
        <button type="button" data-action="exit" aria-label="Exit AR">${viewIcon("close")}</button>
      </div>
      <div id="xr-settings" role="group" aria-label="Settings" hidden>
        <div class="xr-brush-options" hidden>
          <strong></strong>
          <div class="xr-move-options" role="group" aria-label="Move brush" hidden>
            <button type="button" data-move="drag">Drag</button>
            <button type="button" data-move="depth">Depth</button>
            <button type="button" data-move="elastic">Elastic</button>
            <button type="button" data-move="twist">Twist</button>
          </div>
          ${slider("radius", "Brush size")}${slider("strength", "Strength")}
          <div class="xr-colours" hidden>
            <label>Paint colour<input type="color" aria-label="Paint colour"></label>
            <div>${PAINT_SWATCHES.map((colour, i) => `<button type="button" aria-label="${swatches[i]}" data-colour="${colour}" style="--swatch:${colour}"></button>`).join("")}</div>
          </div>
        </div>
        <button type="button" data-action="reset">${viewIcon("selected")}Recenter</button>
        <button type="button" data-action="separate" hidden>${viewIcon("layers")}Edit separate layers</button>
      </div>
      <div class="xr-tools">
        <button type="button" class="fluid-control" data-action="tools" aria-expanded="false" aria-controls="xr-wheel">
          <span class="fluid-symbol"></span>
          <span class="fluid-caption"><span class="fluid-text"></span>${viewIcon("down")}</span>
        </button>
        <div id="xr-wheel" role="group" aria-label="Sculpt tools" hidden>
          ${Object.entries(modes)
            .map(
              ([id, [label, icon]], index) =>
                `<button type="button" data-mode="${id}" style="--angle:${index * 60}deg">${icon}${label}</button>`,
            )
            .join("")}
          <span aria-hidden="true">Tools</span>
        </div>
      </div>`;
    this.settingsPanel = root.querySelector("#xr-settings")!;
    this.settings = root.querySelector('[data-action="settings"]')!;
    this.picker = root.querySelector('[data-action="tools"]')!;
    this.wheel = root.querySelector("#xr-wheel")!;
    this.radius = root.querySelector('[data-field="radius"]')!;
    this.strength = root.querySelector('[data-field="strength"]')!;
    this.colour = root.querySelector('[type="color"]')!;
    for (const field of [this.radius, this.strength, this.colour]) {
      field.oninput = () =>
        this.guard(() => {
          if (!this.available() || this.tools.busy) return;
          if (field === this.colour) this.setColour(field.value);
          else if (this.mode === "move") this.moveSize = field.valueAsNumber;
          else {
            this.tools.port.setSettings({
              ...this.tools.port.settings(),
              [field === this.radius ? "radius" : "strength"]: field.valueAsNumber,
            });
            this.radius.value = String(this.tools.port.settings().radius);
          }
          this.readouts();
        });
    }
    root.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && this.close()) {
        event.stopPropagation();
        event.preventDefault();
      }
    });
    this.wheel.addEventListener("keydown", (event) => {
      if (!["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp", "Home", "End"].includes(event.key))
        return;
      event.preventDefault();
      event.stopPropagation();
      const buttons = [...this.wheel.querySelectorAll<HTMLButtonElement>("button")];
      const step = event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1;
      const index =
        event.key === "Home"
          ? 0
          : event.key === "End"
            ? buttons.length - 1
            : (buttons.indexOf(event.target as HTMLButtonElement) + step + buttons.length) %
              buttons.length;
      buttons[index].focus({ preventScroll: true });
    });
    // A tap opens the wheel for a second tap. A drag picks in one motion.
    let dragged = false;
    this.picker.addEventListener("click", (event) => {
      if (dragged && event.detail) event.stopPropagation();
      dragged = false;
    });
    this.picker.addEventListener("pointerdown", (event) => {
      if (!this.available() || this.drag || event.button !== 0) return;
      dragged = false;
      this.picker.setPointerCapture(event.pointerId);
      this.drag = { id: event.pointerId, x: event.clientX, y: event.clientY, moving: false };
    });
    this.picker.addEventListener("pointermove", (event) => {
      const drag = this.drag;
      if (!drag || drag.id !== event.pointerId) return;
      if (!drag.moving && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 10) return;
      if (!drag.moving) this.openWheel();
      drag.moving = true;
      drag.over?.removeAttribute("data-hover");
      drag.over =
        document
          .elementFromPoint(event.clientX, event.clientY)
          ?.closest<HTMLButtonElement>("#xr-wheel [data-mode]") ?? undefined;
      drag.over?.setAttribute("data-hover", "true");
    });
    this.picker.addEventListener("pointerup", (event) => {
      const drag = this.drag;
      if (!drag || drag.id !== event.pointerId) return;
      this.drag = undefined;
      if (!drag.moving) return;
      drag.over?.removeAttribute("data-hover");
      // Pointer capture sends a click to the trigger even after dragging.
      dragged = true;
      const mode = drag.over?.dataset.mode;
      if (isTouchMode(mode) && this.available()) this.guard(() => this.select(mode));
    });
    this.picker.addEventListener("lostpointercapture", () => this.cancelDrag());
  }

  private cancelDrag() {
    this.drag?.over?.removeAttribute("data-hover");
    this.drag = undefined;
  }
  private effectiveRadius(value: number) {
    const { volume, layer } = this.tools.port.layers().active;
    return touchRadius(value, volume.step * layer.transform.scale[0]);
  }
  get brushRadius() {
    return this.effectiveRadius(
      this.mode === "move" ? this.moveSize : this.tools.port.settings().radius,
    );
  }
  close() {
    this.cancelDrag();
    const trigger = !this.wheel.hidden
      ? this.picker
      : !this.settingsPanel.hidden
        ? this.settings
        : null;
    if (!trigger) return false;
    this.wheel.hidden = this.settingsPanel.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
    trigger.focus({ preventScroll: true });
    return true;
  }
  private openWheel() {
    this.settingsPanel.hidden = true;
    this.settings.setAttribute("aria-expanded", "false");
    this.picker.setAttribute("aria-expanded", "true");
    this.wheel.hidden = false;
  }
  toggle(action: "settings" | "tools") {
    const shown = action === "settings" ? !this.settingsPanel.hidden : !this.wheel.hidden;
    this.close();
    if (shown) return;
    if (action === "tools") {
      this.openWheel();
      this.wheel
        .querySelector<HTMLButtonElement>('[aria-pressed="true"]')
        ?.focus({ preventScroll: true });
    } else {
      this.syncSettings();
      this.settingsPanel.hidden = false;
      this.settings.setAttribute("aria-expanded", "true");
      this.settingsPanel.scrollTop = 0;
      this.settingsPanel
        .querySelector<HTMLElement>(":is(button,input):enabled:not([hidden]):not([hidden] *)")
        ?.focus({ preventScroll: true });
    }
  }
  start(exit: string) {
    this.close();
    this.moveSize = this.tools.move.radius;
    this.root.querySelector('[data-action="exit"]')!.setAttribute("aria-label", exit);
    this.cancelling(false);
  }
  cancelling(cancel: boolean) {
    const button = this.root.querySelector<HTMLButtonElement>('[data-action="undo"]')!;
    button.setAttribute("aria-label", cancel ? "Cancel" : "Undo");
    button.innerHTML = viewIcon(cancel ? "close" : "undo");
    this.root.querySelector<HTMLButtonElement>('[data-action="redo"]')!.disabled = cancel;
  }
  modeChanged(mode: TouchMode, variant: ScreenMoveMode) {
    this.mode = mode;
    this.picker.setAttribute("data-brush", mode);
    const [label, icon] = modes[mode];
    this.picker.setAttribute("aria-label", `Sculpt tools · ${label}`);
    this.picker.querySelector(".fluid-symbol")!.innerHTML = icon;
    setFluidCaption(this.picker.querySelector(".fluid-caption")!, label);
    for (const button of this.wheel.querySelectorAll<HTMLButtonElement>("[data-mode]"))
      button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
    for (const button of this.root.querySelectorAll<HTMLButtonElement>("[data-move]"))
      button.setAttribute("aria-pressed", String(button.dataset.move === variant));
    this.syncSettings();
  }
  setColour(colour: string) {
    this.tools.setPaintColour(colour);
    this.showColour(colour);
  }
  private showColour(colour: string) {
    this.colour.value = colour;
    this.picker.style.setProperty("--paint", colour);
    for (const button of this.root.querySelectorAll<HTMLButtonElement>("[data-colour]"))
      button.setAttribute("aria-pressed", String(button.dataset.colour === colour));
  }
  private syncSettings() {
    const layers = this.tools.port.layers();
    this.root.querySelector<HTMLButtonElement>('[data-action="separate"]')!.hidden =
      layers.viewMode === "separate";
    this.root.querySelector<HTMLElement>(".xr-brush-options")!.hidden = this.mode === "inspect";
    if (this.mode === "inspect") return;
    const move = this.mode === "move";
    const settings = this.tools.port.settings();
    this.root.querySelector<HTMLElement>(".xr-brush-options strong")!.textContent =
      modes[this.mode][0];
    this.root.querySelector<HTMLElement>(".xr-move-options")!.hidden = !move;
    this.root.querySelector<HTMLElement>(".xr-colours")!.hidden = this.mode !== "paint";
    this.strength.parentElement!.hidden = move;
    this.radius.setAttribute("aria-label", move ? "Move brush size" : "Brush size");
    this.radius.min = String(
      move
        ? BRUSH_RADIUS_LIMITS.min
        : (this.tools.port.minimumRadius?.() ?? BRUSH_RADIUS_LIMITS.min),
    );
    const { layer, volume } = layers.active;
    this.radius.max = String(
      !move && layer.detail
        ? Math.min(BRUSH_RADIUS_LIMITS.max, volume.extent * 0.8 * layer.transform.scale[0])
        : BRUSH_RADIUS_LIMITS.max,
    );
    this.radius.step = move ? "0.005" : "any";
    this.radius.value = String(move ? this.moveSize : settings.radius);
    this.strength.value = String(settings.strength);
    if (this.mode === "paint") this.showColour(layers.paintColour);
    this.readouts();
  }
  private readouts() {
    const size =
      this.effectiveRadius(Number(this.radius.value)) *
      this.tools.port.layers().display.precision.millimetresPerUnit *
      2;
    const diameter = `${Number(size.toPrecision(3))} mm`;
    this.radius.parentElement!.lastElementChild!.textContent = diameter;
    this.radius.setAttribute("aria-valuetext", `${diameter} diameter`);
    this.strength.parentElement!.lastElementChild!.textContent =
      `${Math.round(Number(this.strength.value) * 100)}%`;
  }
}
