import { Euler, Vector3 } from "three";
import { land } from "./clay-audio";
import type { EditorTool, EditorToolState } from "./editor-tool-state";
import { MOVE_VARIANT_LABELS, VR_WHEEL_TOOLS } from "./editor-tool-state";
import { LayerPaletteModel } from "./layer-palette";
import { PAINT_SWATCH_NAMES, PAINT_SWATCHES } from "./sculpt-paint";
import { MOVE_VARIANTS, type MoveVariant } from "./tool-preferences";
import { XRFavourites } from "./xr-favourites";
import type { XRMenuRequest } from "./xr-support-shortcuts";
import { addVRPagination } from "./xr-ui-style";
import { XRWorldMenu, type XRWorldMenuPort } from "./xr-world-menu";
export type MenuRect = { x: number; y: number; width: number; height: number };
export type MenuButton = {
  id: string;
  label: string;
  detail?: string;
  /** Extra help shown in the hint area while aiming, never over the control. */
  hint?: string;
  disabledReason?: string;
  /** A locked ancestor controls this item's lock, even if the item also has its own. */
  inheritedLock?: "group" | "layer";
  colour?: string;
  thumbnail?: string;
  /** Borrowed from ReferenceView, which owns and releases the texture. */
  referenceImage?: { bitmap: ImageBitmap; textureId: number; flipX: boolean };
  icon?: string;
  glyph?:
    | "layers"
    | "world"
    | "build"
    | "references"
    | "mask"
    | "paint"
    | "project"
    | "pin"
    | "snap"
    | "options"
    | "resize";
  alternate?: boolean;
  alternateLabel?: string;
  pinTarget?: string;
  muted?: boolean;
  swatch?: boolean;
  selected?: boolean;
  disabled?: boolean;
  rect?: MenuRect;
  sector?: number;
  clip?: MenuRect;
  layerInfo?: {
    resolution?: number;
    operation?: string;
    tube: boolean;
    primitive?: string;
    children: number;
    collapsed: boolean;
  };
  slider?: { value: number; min: number; max: number };
};
export type MenuContent = {
  /** Reject presses from a previous visit to a pinned layer, even after a project swap. */
  layerVisit?: symbol;
  title: string;
  subtitle: string;
  buttons: MenuButton[];
  labels: {
    text: string;
    x: number;
    y: number;
    small?: boolean;
    width?: number;
    height?: number;
    value?: boolean;
    centered?: boolean;
  }[];
  footer: string;
  scroll?: { offset: number; max: number };
};
export const MENU_SIZE = 1152;
export const OPTIONS_PER_PAGE = 5;
export const WHEEL = Object.freeze({ x: 576, y: 590, inner: 185, outer: 430, labelRadius: 328 });
// The row has its own stable plane in XR. Keep the same logical targets in the flat preview.
function shortcut(slot: number): MenuRect {
  return { x: 8 + slot * 104, y: 1038, width: 96, height: 96 };
}
function paintName(colour: string): string {
  return PAINT_SWATCH_NAMES[PAINT_SWATCHES.indexOf(colour.toLowerCase())] ?? colour;
}
const optionHints: Record<string, string> = {
  "mask-invert": "Swap protected and unprotected areas",
  "mask-clear": "Remove protection from the whole layer",
  "mask-all": "Protect the whole layer from sculpting",
  "paint-clear": "Remove all paint on this layer · Undo restores it",
  "mask-overlay": "Show protection without changing the mask",
  "mask-mode": "Choose whether strokes add or remove protection",
  "paint-mode": "Paint a colour or erase to the layer colour",
  placement: "Choose the surface or free space",
  steady: "Higher values smooth out hand movements",
  "line-axis": "Constrain straight strokes to a layer axis",
  "global-snap": "Snap straight strokes and Move rotations to 15°",
  "alternate-tool": "Hold the Support trigger to switch temporarily",
};
/** Screen-independent menu state, hit targets and application command dispatch. */
export class XRMenuModel {
  request: XRMenuRequest | null = null;
  page: XRMenuRequest | "cut" | "cut-confirm" | "favourites" = "tool-wheel";
  optionPage = 0;
  hover: string | null = null;
  feedback = "";
  private merge: { project: unknown; id: string; other?: string; resolution: number } | null = null;
  private mergeAbort: AbortController | null = null;
  private resetTarget: { project: unknown; id: string } | null = null;
  private moveVariants = false;
  private cutAxis: "x" | "y" | "z" = "x";
  private cutOffset = 0;
  private cutTilt: [number, number] = [0, 0];
  private cutAbort: AbortController | null = null;
  private cutScope: "active" | "all-editable" = "active";
  readonly world: XRWorldMenu;
  readonly palette: LayerPaletteModel;
  private readonly favourites: XRFavourites;
  private fromPin = false;
  private pinnedLayer?: { project: unknown; target: unknown; visit: symbol };
  constructor(
    readonly tools: EditorToolState,
    worldPort?: XRWorldMenuPort,
    favouriteStorageKey?: string,
  ) {
    this.world = new XRWorldMenu(tools, worldPort);
    this.palette = new LayerPaletteModel(tools);
    this.favourites = new XRFavourites(this.world, favouriteStorageKey);
  }
  setRequest(request: XRMenuRequest | null): void {
    if (request === this.request) return;
    this.leavePanel(request ?? "tool-wheel");
    this.mergeAbort?.abort();
    this.mergeAbort = null;
    this.cutAbort?.abort();
    this.cutAbort = null;
    this.merge = null;
    this.resetTarget = null;
    this.request = request;
    this.moveVariants = false;
    this.world.section = "home";
    this.world.clearProjectActionError();
    this.hover = null;
    this.feedback = "";
  }
  get layerSelectionActive(): boolean {
    return this.request !== null && this.page === "layers" && !this.merge && !this.resetTarget;
  }
  private checkPinnedLayer(): boolean {
    const pin = this.pinnedLayer;
    if (!pin) return true;
    if (this.palette.view === "list") {
      this.pinnedLayer = undefined;
      this.fromPin = false;
      return true;
    }
    const layers = this.tools.port.layers();
    if (layers.project === pin.project && layers.transformNode === pin.target) return true;
    this.leavePanel("layers");
    this.hover = null;
    this.feedback = "Selection changed · Choose a layer or group";
    return false;
  }
  private leavePanel(page: XRMenuRequest | "favourites"): void {
    this.world.closeInspection();
    this.palette.close();
    this.fromPin = false;
    this.pinnedLayer = undefined;
    this.optionPage = 0;
    this.moveVariants = false;
    this.page = page;
  }
  private openFavourite(): void {
    const pin = this.favourites.pinned;
    if (!pin) return;
    if (pin.kind === "layers") {
      const layers = this.tools.port.layers();
      const target = layers.transformNode;
      this.palette.close();
      this.palette.activate(`hier:node:${target.id}`);
      this.pinnedLayer = { project: layers.project, target, visit: Symbol() };
      this.page = "layers";
    } else {
      if (pin.kind === "world") this.world.section = pin.key;
      else {
        this.world.openBuild(pin.key);
        if (this.world.buildDestination !== pin.key) {
          this.leavePanel("favourites");
          this.feedback = "Unavailable in this session · Choose another shortcut";
          return;
        }
      }
      this.page = "world";
    }
    this.fromPin = true;
  }
  content(list: "pages" | "scroll" = "pages"): MenuContent {
    this.checkPinnedLayer();
    const content = this.buildContent(list);
    if (this.pinnedLayer) content.layerVisit = this.pinnedLayer.visit;
    const layerOptions =
      this.page === "layers" &&
      this.palette.view === "node" &&
      content.buttons.some((b) => b.id === "hier:list");
    if (this.page === "world" || layerOptions)
      this.favourites.panel(content, layerOptions, this.fromPin, this.tools.busy);
    for (const button of content.buttons)
      if (button.id === "snap-toggle" && this.page !== "world") {
        button.muted = !this.tools.snapApplicable;
        button.hint = optionHints["global-snap"];
      }
    const notice = this.feedback || this.world.projectActionError;
    if (notice) {
      content.footer = notice;
      if (this.page === "tool-wheel") content.subtitle = notice;
    } else if (this.tools.busy) content.footer = "Working… · Finish or cancel the current edit";
    const layerNav = this.page === "layers" && !this.merge && this.palette.view === "list",
      worldNav =
        this.page === "world" && ["home", "build", "references"].includes(this.world.section);
    if (layerNav || worldNav || this.page === "tool-wheel") {
      const busy = this.tools.busy || !!this.palette.dragged;

      const entries = [
        ["nav:layers", "Layers", "layers", "#8acaff", "Show the layer palette", layerNav, busy],
        [
          "nav:references",
          "References",
          "references",
          "#ffd287",
          this.world.referencesAvailable
            ? "Place and inspect references in VR"
            : "Reference tools unavailable",
          worldNav && this.world.section === "references",
          busy || !this.world.referencesAvailable,
        ],
        [
          "world",
          "World",
          "world",
          "#79e4bc",
          "Open World settings",
          worldNav && this.world.section === "home",
          busy,
        ],
        [
          "build",
          "Build",
          "build",
          "#d7b3ff",
          "Make, measure and inspect",
          worldNav && this.world.section === "build",
          busy,
        ],
      ] as const;
      entries.forEach(([id, label, glyph, colour, detail, selected, disabled], i) => {
        content.buttons.push({
          id,
          label,
          glyph,
          colour,
          detail,
          selected,
          disabled,
          rect: layerNav
            ? { x: 40 + i * 274, y: 1050, width: 250, height: 76 }
            : worldNav
              ? { x: 224 + i * 225, y: 140, width: 213, height: 74 }
              : shortcut([3, 4, 6, 7][i]),
        });
      });
    }
    const large = this.tools.port.layers().display.vrUiScale === "large";
    content.buttons.push({
      id: "ui-scale",
      label: "Menu size",
      detail: large ? "Large" : "Standard",
      hint: large ? "Switch to standard menus" : "Switch to large menus",
      glyph: this.page === "tool-wheel" ? "resize" : undefined,
      rect: this.page === "tool-wheel" ? shortcut(9) : { x: 848, y: 42, width: 264, height: 76 },
      disabled: this.tools.busy,
    });
    if (this.tools.busy) {
      for (const b of content.buttons)
        if (b.disabled) b.disabledReason = "Finish or cancel the current edit";
    }
    return content;
  }
  private optionStatus(): string {
    const { tools } = this;
    const layers = tools.port.layers();
    const status = tools.workflowDetail;
    if (tools.active === "paint") return `${status} · ${paintName(layers.paintColour)}`;
    if (tools.active === "mask")
      return `${status} · Overlay ${layers.maskOverlayVisible ? "on" : "off"}`;
    return status || layers.transformNode.name;
  }
  private optionBlocker(id: string): string {
    const layer = this.tools.port.layers().transformNode;
    if (id === "line-axis") return "Turn on Straight Line to choose an axis";
    if (id === "steady" && this.tools.path.straightLine)
      return "Turn off Straight Line to use Steady";
    if (layer.locked) return "Unlock the layer or its parent in Layers";
    if (!layer.visible) return "Show the layer and its parents in Layers";
    if (id.startsWith("mask-") || id === "paint-clear")
      return "Bake the shape to a sculpt layer first";
    if (id.startsWith("dimension-")) return "This dimension follows the first dimension";
    if (id.startsWith("surface-snap-")) return "Check surface snapping and the selected target";
    if (id.startsWith("tube-")) return "Select an editable tube in Layers";
    return "Unavailable for the current selection";
  }
  private buildContent(list: "pages" | "scroll"): MenuContent {
    if (this.page === "favourites") return this.favourites.picker(this.tools.busy);
    if (this.page === "cut-confirm") {
      const layer = this.tools.port.layers().active.layer,
        normal = new Vector3(
          this.cutAxis === "x" ? 1 : 0,
          this.cutAxis === "y" ? 1 : 0,
          this.cutAxis === "z" ? 1 : 0,
        )
          .applyEuler(
            new Euler(
              (this.cutTilt[0] * Math.PI) / 180,
              (this.cutTilt[1] * Math.PI) / 180,
              0,
              "XYZ",
            ),
          )
          .normalize();
      return {
        title: "REVIEW PLANE CUT",
        subtitle: `${layer.name} · preview before apply`,
        buttons: [
          {
            id: "cut-back",
            label: "Adjust plane",
            rect: { x: 40, y: 820, width: 400, height: 100 },
          },
          { id: "cut-cancel", label: "Cancel", rect: { x: 40, y: 940, width: 400, height: 90 } },
          {
            id: "cut-apply",
            label: this.cutAbort ? "Cutting…" : "Apply Cut · create new layer",
            rect: { x: 600, y: 940, width: 512, height: 90 },
            disabled: !!this.cutAbort || this.tools.busy,
          },
        ],
        labels: [
          {
            text: `Plane through ${normal
              .clone()
              .multiplyScalar(this.cutOffset)
              .toArray()
              .map((n) => n.toFixed(2))
              .join(", ")} · normal ${normal
              .toArray()
              .map((n) => n.toFixed(3))
              .join(", ")}`,
            x: 60,
            y: 300,
            width: 1040,
            height: 84,
            value: true,
          },
          {
            text: `${this.cutScope === "active" ? "Active layer only" : "All visible, unlocked SDF layers"} · Offset ${this.cutOffset.toFixed(2)} · tilt ${this.cutTilt[0]}° / ${this.cutTilt[1]}°`,
            x: 60,
            y: 420,
            width: 1040,
            height: 74,
          },
          {
            text: "The field will be intersected with both half-spaces to form closed caps. Both pieces keep their paint and mask; the new cut face inherits paint from nearby surface samples.",
            x: 60,
            y: 530,
            width: 1040,
            height: 180,
          },
        ],
        footer: this.feedback || "Review the plane, then apply or adjust it",
      };
    }
    if (this.page === "cut") {
      const layer = this.tools.port.layers().active.layer,
        buttons: MenuButton[] = [
          { id: "tools", label: "‹ Tool Wheel", rect: { x: 40, y: 140, width: 300, height: 74 } },
          {
            id: "cut-axis:x",
            label: "X",
            selected: this.cutAxis === "x",
            rect: { x: 40, y: 270, width: 330, height: 90 },
          },
          {
            id: "cut-axis:y",
            label: "Y",
            selected: this.cutAxis === "y",
            rect: { x: 410, y: 270, width: 330, height: 90 },
          },
          {
            id: "cut-axis:z",
            label: "Z",
            selected: this.cutAxis === "z",
            rect: { x: 780, y: 270, width: 332, height: 90 },
          },
          { id: "cut-offset-dec", label: "−", rect: { x: 40, y: 420, width: 220, height: 100 } },
          { id: "cut-offset-inc", label: "+", rect: { x: 892, y: 420, width: 220, height: 100 } },
          {
            id: "cut-scope",
            label:
              this.cutScope === "active"
                ? "Affected · Active layer"
                : "Affected · All visible editable layers",
            rect: { x: 300, y: 500, width: 552, height: 72 },
          },
          {
            id: "cut-tilt-x-dec",
            label: "Tilt X −15°",
            rect: { x: 40, y: 590, width: 320, height: 88 },
          },
          {
            id: "cut-tilt-x-inc",
            label: "Tilt X +15°",
            rect: { x: 410, y: 590, width: 330, height: 88 },
          },
          {
            id: "cut-tilt-y-dec",
            label: "Tilt Y −15°",
            rect: { x: 40, y: 700, width: 320, height: 88 },
          },
          {
            id: "cut-tilt-y-inc",
            label: "Tilt Y +15°",
            rect: { x: 410, y: 700, width: 330, height: 88 },
          },
          {
            id: "cut-cancel",
            label: "‹ Tool Wheel",
            rect: { x: 40, y: 900, width: 330, height: 86 },
          },
          {
            id: "cut-preview",
            label: "Preview Plane",
            rect: { x: 780, y: 900, width: 332, height: 86 },
            disabled: this.tools.busy,
          },
        ];
      return {
        title: "PLANE CUT",
        subtitle: `${layer.name} · Separate into a new layer`,
        buttons,
        labels: [
          {
            text: `Plane normal ${this.cutAxis.toUpperCase()} · offset ${this.cutOffset.toFixed(2)} · tilt ${this.cutTilt[0]}° / ${this.cutTilt[1]}°`,
            x: 280,
            y: 434,
            width: 600,
            height: 72,
            value: true,
          },
          {
            text: "Closed SDF pieces · new face colour inherits nearby paint",
            x: 60,
            y: 820,
            width: 1040,
            height: 56,
          },
        ],
        footer: this.feedback || "Set plane orientation and position, then preview before applying",
      };
    }
    if (this.page === "world") return this.world.content();
    if (this.page === "layers" && !this.merge) return this.palette.content(list);
    if (
      this.resetTarget &&
      (this.tools.active !== "transform" ||
        this.tools.busy ||
        this.tools.port.layers().project !== this.resetTarget.project ||
        this.tools.port.layers().transformNode.id !== this.resetTarget.id)
    ) {
      this.resetTarget = null;
      this.feedback = "Reset cancelled: selection or interaction changed";
    }
    if (this.resetTarget) {
      const l = this.tools.port.layers().transformNode;
      return {
        title: "RESET LAYER TRANSFORM?",
        subtitle: l.name,
        labels: [
          { text: "Position 0 · rotation 0 · uniform scale 1", x: 60, y: 320 },
          { text: "Permanent layer edit · one Undo action", x: 60, y: 390 },
          { text: "Workspace navigation stays unchanged", x: 60, y: 460 },
        ],
        buttons: [
          { id: "cancel-reset", label: "Cancel", rect: { x: 60, y: 600, width: 480, height: 110 } },
          {
            id: "confirm-reset",
            label: "Reset layer",
            disabled: !l.editable,
            rect: { x: 600, y: 600, width: 480, height: 110 },
          },
        ],
        footer: "Release trigger, then confirm or cancel",
      };
    }
    if (this.merge) {
      const state = this.merge,
        l = this.tools.port.layers();
      if (
        l.project !== state.project ||
        (l.project.activeLayerId !== state.id && !this.mergeAbort)
      ) {
        this.merge = null;
        this.feedback = "Merge cancelled: selected layer changed";
        return this.buildContent(list);
      }
      const running = !!this.mergeAbort,
        buttons: MenuButton[] = [
          {
            id: "cancel-merge",
            label: running ? "Cancel merge" : "‹ Back to Layers",
            rect: { x: 40, y: 150, width: 1072, height: 68 },
          },
        ];
      if (!state.other) {
        l.project.layerStack.layers
          .filter((x) => x.id !== state.id)
          .forEach((layer, i) => {
            buttons.push({
              id: `merge-target:${layer.id}`,
              label: layer.name,
              rect: { x: 40, y: 240 + i * 100, width: 1072, height: 82 },
              clip: { x: 32, y: 232, width: 1088, height: 802 },
              hint: layer.name,
              disabled: this.tools.busy,
            });
          });
      } else {
        buttons.push(
          {
            id: "merge-resolution",
            label: `Output ${state.resolution}³ · tap to change`,
            rect: { x: 40, y: 440, width: 1072, height: 100 },
            disabled: running,
          },
          {
            id: "confirm-merge",
            label: "Merge these two layers",
            rect: { x: 40, y: 640, width: 1072, height: 100 },
            disabled: this.tools.busy || running,
          },
        );
      }
      return {
        title: running ? "MERGING…" : state.other ? "MERGE TWO LAYERS?" : "CHOOSE LAYER TO MERGE",
        scroll: !state.other
          ? { offset: 0, max: Math.max(0, buttons.length - 1 - 8) * 100 }
          : undefined,
        subtitle: l.project.layerStack.get(state.id).name,
        buttons,
        labels: state.other
          ? [
              { text: l.project.layerStack.get(state.other).name, x: 52, y: 310 },
              { text: "Union · originals kept hidden · one Undo", x: 52, y: 370 },
              { text: "Lower resolution can lose fine detail", x: 52, y: 590 },
            ]
          : [],
        footer: this.feedback || "Hold Support stick · release cancels",
      };
    }
    // A face-button visit has no held stick to release on another page.
    const exitSettings =
      this.request === "tool-options"
        ? { id: "close-options", label: "Close" }
        : { id: "tools", label: "‹ Tools" };
    if (this.page === "tool-options" && this.tools.moveFamily && this.moveVariants) {
      const buttons: MenuButton[] = [
        { ...exitSettings, rect: { x: 40, y: 140, width: 240, height: 74 } },
        {
          id: "variant-settings",
          label: "Variant settings",
          detail: this.tools.contextLabel,
          disabled: this.tools.busy,
          rect: { x: 40, y: 844, width: 1072, height: 136 },
        },
      ];
      MOVE_VARIANTS.forEach((variant, i) => {
        buttons.push({
          id: `move-variant:${variant}`,
          label: MOVE_VARIANT_LABELS[variant],
          selected: this.tools.lastMoveVariant === variant,
          alternate: this.tools.isAlternate("move", variant),
          disabled: this.tools.busy,
          rect: {
            x: 40 + (i % 2) * 548,
            y: 244 + Math.floor(i / 2) * 145,
            width: 524,
            height: 128,
          },
        });
      });
      return {
        title: "MOVE VARIANTS",
        subtitle: `Current · ${this.tools.contextLabel}`,
        buttons,
        labels: [],
        footer: this.feedback || "Tool trigger selects · Support trigger assigns an alternate",
      };
    }
    const buttons: MenuButton[] = [],
      labels: MenuContent["labels"] = [],
      title =
        this.page === "tool-wheel"
          ? "TOOL WHEEL"
          : this.page === "layers"
            ? "LAYERS"
            : this.tools.moveFamily
              ? this.tools.contextLabel.toUpperCase()
              : `${this.tools.contextLabel.toUpperCase()} OPTIONS`;
    const add = (
      id: string,
      label: string,
      x: number,
      y: number,
      width: number,
      height: number,
      selected = false,
      disabled = false,
      detail?: string,
    ) => buttons.push({ id, label, rect: { x, y, width, height }, selected, disabled, detail });
    if (this.page === "tool-wheel") {
      buttons.push(
        {
          id: "tool:mask",
          label: "Mask",
          glyph: "mask",
          colour: "#8acaff",
          detail: "Paint or erase protection",
          selected: this.tools.active === "mask",
          disabled: this.tools.busy,
          rect: shortcut(0),
        },
        {
          id: "tool:paint",
          label: "Paint",
          glyph: "paint",
          colour: "#f5b4ca",
          detail: "Paint or erase colour",
          selected: this.tools.active === "paint",
          disabled: this.tools.busy,
          alternate: this.tools.isAlternate("paint"),
          rect: shortcut(1),
        },
        {
          id: "project",
          label: "Project",
          glyph: "project",
          colour: "#ffd287",
          detail: "Save, open or find My Shapes",
          disabled: this.tools.busy,
          rect: shortcut(8),
        },
        this.favourites.wheelButton(shortcut(10), this.tools.busy),
        {
          id: "snap-toggle",
          label: this.tools.path.snap ? "Snap 15° · On" : "Snap 15° · Off",
          glyph: "snap",
          colour: "#ffd287",
          selected: !!this.tools.path.snap,
          disabled: this.tools.busy,
          rect: shortcut(2),
        },
        {
          id: "options",
          label: "Options",
          glyph: "options",
          colour: "#b2e5ce",
          detail: this.tools.contextLabel,
          disabled: this.tools.busy,
          rect: shortcut(5),
        },
      );
      VR_WHEEL_TOOLS.forEach((tool, i) => {
        buttons.push({
          id: `tool:${tool.id}`,
          label: tool.label,
          detail: tool.id === "move" ? this.moveLabel : tool.detail,
          alternateLabel:
            tool.id === "move" && this.tools.isAlternate("move")
              ? this.tools.alternateLabel
              : undefined,
          sector: i,
          alternate: this.tools.isAlternate(tool.id),
          selected: tool.id === "move" ? this.tools.moveFamily : this.tools.active === tool.id,
          disabled: !tool.enabled || this.tools.busy,
        });
      });
    } else {
      add(exitSettings.id, exitSettings.label, 40, 140, 206, 78);
      add(
        "snap-toggle",
        this.tools.path.snap ? "Snap 15° · On" : "Snap 15° · Off",
        264,
        140,
        312,
        78,
        !!this.tools.path.snap,
        this.tools.busy,
      );
      const all = this.tools.options(),
        pages = Math.max(1, Math.ceil(all.length / OPTIONS_PER_PAGE));
      this.optionPage = Math.min(this.optionPage, pages - 1);

      addVRPagination(buttons, labels, this.optionPage, pages, "prev", "next");
      all
        .slice(
          this.optionPage * OPTIONS_PER_PAGE,
          this.optionPage * OPTIONS_PER_PAGE + OPTIONS_PER_PAGE,
        )
        .forEach((option, i) => {
          const y = 244 + i * 150;
          if (option.id === "paint-colour") {
            labels.push({
              text: "Colour",
              x: 56,
              y,
              small: true,
              width: 1000,
              height: 40,
            });
            PAINT_SWATCHES.forEach((colour, j) => {
              buttons.push({
                id: `paint-swatch:${colour}`,
                label: PAINT_SWATCH_NAMES[j],
                hint: `${PAINT_SWATCH_NAMES[j]} · ${colour}`,
                colour,
                disabled: option.disabled,
                selected: option.value.toLowerCase() === colour,
                rect: { x: 40 + j * 108, y: y + 42, width: 96, height: 88 },
              });
            });
            return;
          }
          const hint = optionHints[option.id];
          const blocked =
            option.disabled && !option.readOnly ? this.optionBlocker(option.id) : undefined;
          if (option.action) {
            add(
              option.action,
              option.label,
              40,
              y,
              1072,
              136,
              false,
              option.disabled,
              option.value === "One Undo action" ? undefined : option.value,
            );
            const button = buttons[buttons.length - 1];
            button.hint = hint;
            button.disabledReason = blocked;
            return;
          }
          const rowWidth = option.readOnly ? 1040 : 724;
          labels.push(
            { text: option.label, x: 56, y: y + 16, small: true, width: rowWidth, height: 40 },
            {
              text: option.value,
              x: 56,
              y: y + 60,
              width: option.slider ? 280 : rowWidth,
              height: 76,
              value: true,
            },
          );
          if (option.readOnly) return;
          if (option.slider)
            buttons.push({
              id: `slider:${option.id}`,
              label: "",
              hint: hint ?? `Hold the trigger and drag to adjust ${option.label.toLowerCase()}`,
              disabledReason: blocked,
              rect: { x: 380, y: y + 44, width: 380, height: 84 },
              disabled: option.disabled,
              slider: option.slider,
            });
          for (const step of ["decrease", "increase"] as const) {
            const more = step === "increase";
            buttons.push({
              id: option.stepActions?.[step] ?? `${more ? "inc" : "dec"}:${option.id}`,
              label: more ? "+" : "-",
              hint: hint ?? `${option.label} · ${option.value}`,
              disabledReason:
                blocked ?? `${option.label} · ${more ? "Maximum" : "Minimum"} reached`,
              rect: { x: more ? 972 : 812, y: y + 22, width: 140, height: 92 },
              disabled: !option[step],
            });
          }
        });
    }
    return {
      title,
      subtitle:
        this.page === "tool-options"
          ? this.optionStatus()
          : this.page === "layers"
            ? "Point with Tool Hand · trigger to select / toggle"
            : this.tools.workflowStatus,
      buttons,
      labels,
      footer:
        this.feedback ||
        (this.request === "tool-options"
          ? "Tap A or X on the Tool hand to close"
          : "Hold Support stick · release to close"),
    };
  }
  hit(x: number, y: number, content = this.content()): string | null {
    if (
      !this.request ||
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      x < 0 ||
      y < 0 ||
      x > MENU_SIZE ||
      y > MENU_SIZE
    )
      return null;
    for (const b of content.buttons)
      if (
        (!b.clip || (y >= b.clip.y && y <= b.clip.y + b.clip.height)) &&
        b.rect &&
        x >= b.rect.x &&
        x <= b.rect.x + b.rect.width &&
        y >= b.rect.y &&
        y <= b.rect.y + b.rect.height
      )
        return b.id;
    if (this.page === "tool-wheel") {
      const dx = x - WHEEL.x,
        dy = y - WHEEL.y,
        r = Math.hypot(dx, dy);
      if (r < WHEEL.inner || r > WHEEL.outer) return null;
      const angle =
          (((Math.atan2(dy, dx) + Math.PI / 2 + Math.PI / VR_WHEEL_TOOLS.length) % (2 * Math.PI)) +
            2 * Math.PI) %
          (2 * Math.PI),
        sector = Math.floor(angle / ((2 * Math.PI) / VR_WHEEL_TOOLS.length));
      return content.buttons.find((b) => b.sector === sector)?.id ?? null;
    }
    return null;
  }
  private get moveLabel(): string {
    if (this.tools.lastMoveVariant !== "rotate-twist")
      return MOVE_VARIANT_LABELS[this.tools.lastMoveVariant];
    return this.tools.move.interaction === "twist" ? "Twist" : "Rotate";
  }
  get acceptsToolButton(): boolean {
    return (
      !this.request ||
      ((this.page === "tool-options" || this.page === "tool-wheel") && !this.resetTarget)
    );
  }
  get acceptsAlternate(): boolean {
    return (
      !!this.request &&
      (this.page === "tool-wheel" ||
        (this.page === "tool-options" &&
          this.moveVariants &&
          this.tools.moveFamily &&
          !this.resetTarget))
    );
  }
  assignAlternate(id: string, rendered?: MenuContent): boolean {
    if (!this.acceptsAlternate || this.tools.busy) return false;
    const current = this.content().buttons.find((b) => b.id === id);
    const aimed = rendered ? rendered.buttons.find((b) => b.id === id) : current;
    if (!current || current.disabled || !aimed || aimed.disabled || aimed.detail !== current.detail)
      return false;
    if (id.startsWith("move-variant:"))
      return this.tools.assignAlternate("move", id.slice("move-variant:".length) as MoveVariant);
    return id.startsWith("tool:") && this.tools.assignAlternate(id.slice("tool:".length));
  }
  setSlider(id: string, ratio: number): void {
    if (!this.request) return;
    const option = this.tools.options().find((o) => `slider:${o.id}` === id);
    if (!option?.slider || option.disabled) return;
    this.tools.setValue(
      option.id,
      option.slider.min + Math.max(0, Math.min(1, ratio)) * (option.slider.max - option.slider.min),
    );
  }
  activate(id: string, rendered?: MenuContent): void {
    if (!this.request || !this.checkPinnedLayer()) return;
    if (rendered && rendered.layerVisit !== this.pinnedLayer?.visit) return;
    // The ray can refer to an older frame. Recheck availability, selection and locks.
    const favouriteAction = id.startsWith("favourite:");
    const current =
      favouriteAction || this.pinnedLayer ? this.content() : (rendered ?? this.content());
    const button = current.buttons.find((b) => b.id === id);
    if ((favouriteAction || this.pinnedLayer) && rendered) {
      const aimed = rendered.buttons.find((b) => b.id === id);
      if (!aimed || aimed.disabled || aimed.pinTarget !== button?.pinTarget) return;
    }
    if (
      !button ||
      button.disabled ||
      ((button.glyph || button.sector !== undefined || id.startsWith("move-variant:")) &&
        (this.tools.busy || this.palette.dragged))
    ) {
      this.feedback =
        button?.glyph && this.tools.busy
          ? "Finish or cancel the current edit"
          : button?.disabled && button.glyph
            ? (button.detail ?? "Unavailable")
            : "Unavailable";
      return;
    }
    try {
      if (favouriteAction) {
        this.feedback = "";
        this.hover = null;
        if (id === "favourite:open") this.openFavourite();
        else if (id === "favourite:edit") this.leavePanel("favourites");
        else if (id === "favourite:pin" && button.pinTarget) this.favourites.save(button.pinTarget);
        else if (id === "favourite:remove" || id.startsWith("favourite:pick:")) {
          this.favourites.save(
            id === "favourite:remove" ? null : id.slice("favourite:pick:".length),
          );
          this.leavePanel("tool-wheel");
        }
        return;
      }
      const separator = id.indexOf(":"),
        action = separator < 0 ? id : id.slice(0, separator),
        value = id.slice(separator + 1);
      if (this.palette.activate(id)) {
      } else if (id === "nav:layers") {
        this.fromPin = false;
        this.page = "layers";
        this.palette.close();
      } else if (id === "world" || id === "build" || id === "project" || id === "nav:references") {
        this.fromPin = false;
        this.page = "world";
        this.world.section = id === "world" ? "home" : id === "nav:references" ? "references" : id;
      } else if (this.page === "world" && this.world.activate(id)) {
      } else if (id === "ui-scale" || id === "world-ui-scale") {
        const l = this.tools.port.layers();
        l.display.vrUiScale = l.display.vrUiScale === "large" ? "normal" : "large";
        this.tools.port.changed();
      } else if (action === "paint-swatch") {
        this.tools.setPaintColour(value);
      } else if (id === "paint-clear") this.tools.paintAction();
      else if (id.startsWith("mask-")) this.tools.maskAction(id);
      else if (id.startsWith("tube-")) {
        void this.tools.splineAction(id).catch((error) => {
          this.feedback = error instanceof Error ? error.message : "Spline action failed";
        });
      } else if (id === "snap-toggle") this.tools.adjust("global-snap", 1);
      else if (id === "merge-layers") {
        const l = this.tools.port.layers();
        this.merge = { project: l.project, id: l.project.activeLayerId, resolution: 128 };
      } else if (action === "merge-target" && this.merge) this.merge.other = value;
      else if (id === "merge-resolution" && this.merge)
        this.merge.resolution =
          this.merge.resolution === 64 ? 128 : this.merge.resolution === 128 ? 192 : 64;
      else if (id === "cancel-merge") {
        this.mergeAbort?.abort();
        this.mergeAbort = null;
        this.merge = null;
      } else if (id === "confirm-merge" && this.merge?.other) {
        const state = this.merge,
          l = this.tools.port.layers(),
          abort = new AbortController();
        this.mergeAbort = abort;
        void l
          .bake(
            {
              name: "Merged sculpture",
              resolution: state.resolution,
              hideSources: true,
              sourceIds: [state.id, state.other!],
            },
            abort.signal,
            (p) => {
              this.feedback = `${p.stage} ${p.completed}/${p.total}`;
            },
          )
          .then(() => {
            if (this.mergeAbort !== abort) return;
            this.mergeAbort = null;
            this.merge = null;
            land("merge");
            this.feedback = "Merged · originals hidden · Undo restores";
            this.tools.port.shape.sync(l.project.layerStack);
            this.tools.port.changed();
          })
          .catch((error) => {
            if (this.mergeAbort !== abort) return;
            this.mergeAbort = null;
            this.feedback = error instanceof Error ? error.message : "Merge failed; sources kept";
          });
      } else if (id === "reset-stamp-offset") this.tools.resetStampOffset();
      else if (id === "reset-layer") {
        const l = this.tools.port.layers();
        this.resetTarget = { project: l.project, id: l.transformNode.id };
      } else if (id === "cancel-reset") this.resetTarget = null;
      else if (id === "confirm-reset") {
        const target = this.resetTarget;
        this.resetTarget = null;
        if (target && this.tools.port.layers().project === target.project)
          this.tools.resetLayerTransform(target.id);
      } else if (id === "move-variants") {
        this.moveVariants = true;
      } else if (id === "variant-settings") {
        this.moveVariants = false;
        this.optionPage = 0;
      } else if (action === "move-variant") {
        this.tools.selectMoveVariant(value as MoveVariant);
        this.moveVariants = false;
        this.optionPage = 0;
      } else if (action === "tool") {
        this.world.stopPrecision();
        if (value === "cut") {
          this.page = "cut";
          this.cutOffset = 0;
          this.cutTilt = [0, 0];
        } else {
          if (value === "move") this.tools.selectMoveGroup();
          else this.tools.select(value as EditorTool);
          this.moveVariants = false;
          this.optionPage = 0;
        }
      } else if (id === "options") {
        this.moveVariants = false;
        this.page = "tool-options";
        this.optionPage = 0;
      } else if (id === "cut-cancel") {
        if (this.cutAbort) this.cutAbort.abort();
        else this.page = "tool-wheel";
      } else if (id === "cut-back") this.page = "cut";
      else if (id === "cut-preview") this.page = "cut-confirm";
      else if (id === "cut-scope")
        this.cutScope = this.cutScope === "active" ? "all-editable" : "active";
      else if (action === "cut-axis") {
        this.cutAxis = value as "x" | "y" | "z";
      } else if (id === "cut-offset-inc" || id === "cut-offset-dec")
        this.cutOffset = Math.max(
          -1.4,
          Math.min(1.4, this.cutOffset + (id.endsWith("inc") ? 0.1 : -0.1)),
        );
      else if (id === "cut-tilt-x-inc" || id === "cut-tilt-x-dec")
        this.cutTilt[0] = Math.max(
          -90,
          Math.min(90, this.cutTilt[0] + (id.endsWith("inc") ? 15 : -15)),
        );
      else if (id === "cut-tilt-y-inc" || id === "cut-tilt-y-dec")
        this.cutTilt[1] = Math.max(
          -90,
          Math.min(90, this.cutTilt[1] + (id.endsWith("inc") ? 15 : -15)),
        );
      else if (id === "cut-apply") {
        const layers = this.tools.port.layers(),
          normal = new Vector3(
            this.cutAxis === "x" ? 1 : 0,
            this.cutAxis === "y" ? 1 : 0,
            this.cutAxis === "z" ? 1 : 0,
          )
            .applyEuler(
              new Euler(
                (this.cutTilt[0] * Math.PI) / 180,
                (this.cutTilt[1] * Math.PI) / 180,
                0,
                "XYZ",
              ),
            )
            .normalize(),
          plane = {
            normal: normal.toArray() as [number, number, number],
            point: normal.clone().multiplyScalar(this.cutOffset).toArray() as [
              number,
              number,
              number,
            ],
          },
          abort = new AbortController();
        this.cutAbort = abort;
        void layers
          .cutByPlane(
            plane,
            abort.signal,
            (stage) => {
              this.feedback = stage;
            },
            this.cutScope,
          )
          .then(() => {
            if (this.cutAbort !== abort) return;
            this.cutAbort = null;
            this.feedback =
              this.cutScope === "active"
                ? "Cut complete · second piece is a new layer"
                : "All editable layers cut · changes share one Undo action";
            this.tools.port.shape.sync(layers.project.layerStack);
            this.tools.port.changed();
          })
          .catch((error) => {
            if (this.cutAbort !== abort) return;
            this.cutAbort = null;
            this.feedback = error instanceof Error ? error.message : "Cut cancelled; source kept";
            this.tools.port.changed();
          });
      } else if (id === "close-options" && this.request === "tool-options") {
        this.setRequest(null);
      } else if (id === "tools") {
        this.leavePanel("tool-wheel");
      } else if (id === "next") this.optionPage++;
      else if (id === "prev") this.optionPage--;
      else if (id === "new-layer") this.tools.createLayer();
      else if (action === "select") this.tools.selectLayer(value);
      else if (action === "visible" || action === "locked") this.tools.toggleLayer(value, action);
      else if (action === "inc" || action === "dec")
        this.tools.adjust(value, action === "inc" ? 1 : -1);
      this.feedback = "";
      this.hover = null;
    } catch (error) {
      this.feedback = error instanceof Error ? error.message : "Action unavailable";
    }
  }
}
