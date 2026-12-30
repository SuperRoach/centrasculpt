import type { EditorToolState } from "./editor-tool-state";
import type { LightRig } from "./light-rig";
import {
  ambientIntensity,
  defaultLighting,
  LIGHT_COLOURS,
  LIGHT_IDS,
  type LightId,
} from "./lighting";
import type { BuildDestination, PrecisionTools } from "./precision-tools";
import { libraryModifiedLabel } from "./project-library";
import type { ReferenceImage } from "./reference-images";
import type { ReferenceView } from "./reference-view";
import type { Turntable } from "./turntable";
import { mirrorGuideSettings, STUDIO_BACKGROUNDS, turntableSettings } from "./world-settings";
import type { MenuButton, MenuContent } from "./xr-menu-model";
import type { XRSessionController } from "./xr-session";
import { inspectionContent, type XRInspectionPort } from "./xr-visual-inspection";
export type ProjectAction = "new" | "open" | "save" | "export" | "print" | "recover" | "shapes";
export type WorldSection =
  | "build"
  | "visual"
  | "precision"
  | "project"
  | "ambient"
  | "lighting"
  | "light"
  | "light-colour"
  | "light-position"
  | "inspection"
  | "home"
  | "environment"
  | "background"
  | "guides"
  | "preferences"
  | "mirror-guide"
  | "turntable"
  | "pivot"
  | "references"
  | "reference"
  | "reference-pose"
  | "reference-delete"
  | "reference-more";
export const buildSections = [
  [
    "measure",
    "Measure",
    undefined,
    "Pick points to measure a distance or angle, or check the selected size.",
  ],
  [
    "transform",
    "Exact transforms",
    "Position, angle & size",
    "Enter precise values for the selection.",
  ],
  ["shapes", "Basic shapes", undefined, "Create an editable shape or adjust its dimensions."],
  [
    "array",
    "Array & repeat",
    "Line or circle",
    "Repeat the selection in a line or around a pivot.",
  ],
  ["enclosure", "Enclosure", "Base & lid", "Make a case and preview the fit of its lid."],
  [
    "assembly",
    "Assembly & fit",
    "Check two layers",
    "Check the fit, align parts or add a peg and socket.",
  ],
  [
    "visual",
    "Visual inspection",
    "Walls & gaps",
    "Probe the model for thin walls and gaps between parts.",
  ],
  [
    "settings",
    "Precision settings",
    "Units & snapping",
    "Set units, calibrate the scale and adjust snapping.",
  ],
] as const satisfies ReadonlyArray<
  readonly [BuildDestination | "visual", string, string | undefined, string]
>;
export const worldSections = [
  [
    "environment",
    "Environment",
    "Switching ends this session. Select Enter in the browser to return.",
  ],
  ["background", "Background & grid", "Set the Studio colour, sky and ground grid."],
  ["lighting", "Lighting", "Adjust scene lights or use a moving light to inspect the surface."],
  ["guides", "Mirror & snap", "Mirror strokes or snap straight lines and rotations to 15°."],
  ["turntable", "Turntable", "Rotate the model. Set speed, direction and pivot."],
  ["preferences", "Preferences", "Change menu size and hints, or replay the sculpting tutorial."],
] as const satisfies ReadonlyArray<readonly [WorldSection, string, string]>;
const sectionTitles: Partial<Record<WorldSection, string>> = {
  project: "PROJECT",
  build: "BUILD",
  references: "REFERENCES",
  reference: "REFERENCE IMAGE",
  "reference-more": "REFERENCE SETTINGS",
  "reference-pose": "PLACEMENT",
  "reference-delete": "DELETE REFERENCE",
  lighting: "LIGHTING",
  inspection: "INSPECTION LIGHT",
  ambient: "AMBIENT LIGHT",
  light: "LIGHT SETTINGS",
  "light-colour": "LIGHT COLOUR",
  "light-position": "LIGHT POSITION",
  environment: "ENVIRONMENT",
  background: "BACKGROUND & GRID",
  guides: "MIRROR & SNAP",
  "mirror-guide": "MIRROR GUIDE",
  turntable: "TURNTABLE",
  pivot: "PIVOT",
  preferences: "PREFERENCES",
};
const finishEdit = "Finish or cancel the current edit first.";
const referenceTitle = (r: ReferenceImage) => `${r.locked ? "Locked" : "Unlocked"} · ${r.name}`;
function placementBlock(r?: ReferenceImage): string | undefined {
  if (!r) return "Choose a reference first";
  if (r.locked) return "Choose Unlock on the reference to move it";
  if (!r.visible) return "Show the reference to move it";
}
const placeHint = "Point at the reference, hold the Tool trigger and move or turn your hand.";
export interface XRWorldMenuPort {
  startPractice?: () => void;
  inspection?: XRInspectionPort;
  precision?: PrecisionTools;
  projectBrowser?: import("./project-browser").ProjectBrowser;
  projectAction?: (action: ProjectAction) => Promise<void>;
  projectStatus?: () => string;
  lighting?: LightRig;
  references?: ReferenceView;
  importReferences?: () => void;
  turntable?: () => Turntable;
  centreTurntable?: () => void;
  session: () => XRSessionController;
  diagnostics: () => boolean;
  toggleDiagnostics: () => void;
  performance: () => boolean;
  togglePerformance: () => void;
}
/** Dedicated world navigation reuses the existing menu canvas, scale, ray and trigger owner. */
export class XRWorldMenu {
  section: WorldSection = "home";
  private inspectionPage = 0;
  private light: LightId = "key";
  private projectError = "";
  private personalLibraryPending = false;
  private conversion?: AbortController;
  private conversionStatus = "";
  private clayResolution: 64 | 128 | 192 = 128;
  constructor(
    private readonly tools: EditorToolState,
    private readonly port?: XRWorldMenuPort,
  ) {}
  get referencesAvailable(): boolean {
    return !!this.port?.references;
  }
  get projectActionError(): string {
    return this.projectError;
  }
  clearProjectActionError(): void {
    this.projectError = "";
  }
  stopPrecision(): void {
    this.port?.precision?.start(0);
  }
  get buildDestination(): BuildDestination | "visual" | undefined {
    if (this.section === "visual") return "visual";
    return this.section === "precision" ? this.port?.precision?.buildDestination : undefined;
  }
  buildUnavailable(destination: BuildDestination | "visual"): string | undefined {
    if (destination === "visual" ? !this.port?.inspection : !this.port?.precision)
      return "Unavailable in this session";
    if (destination !== "visual" && !this.tools.port.layers().recoveryReady) return finishEdit;
  }
  openBuild(destination: BuildDestination | "visual"): void {
    if (this.tools.busy || this.buildUnavailable(destination)) return;
    if (destination === "visual") {
      const inspection = this.port?.inspection;
      inspection?.open();
      if (inspection?.active) {
        this.inspectionPage = 0;
        this.section = "visual";
      }
    } else {
      this.port?.precision?.openBuild(destination);
      this.section = "precision";
    }
  }
  get inspection(): XRInspectionPort | undefined {
    return this.section === "visual" ? this.port?.inspection : undefined;
  }
  closeInspection(): void {
    const inspection = this.inspection;
    if (!inspection) return;
    this.section = "build";
    if (inspection.active) inspection.close();
  }
  content(): MenuContent {
    const inspection = this.inspection;
    if (inspection?.active)
      return inspectionContent(inspection.controls(), this.inspectionPage, this.tools.busy);
    if (inspection) this.closeInspection();
    if (this.section === "precision" && this.port?.precision) return this.port.precision.content();
    const layers = this.tools.port.layers(),
      world = layers.display.world,
      busy = this.tools.busy;
    const buttons: MenuButton[] = [
      { id: "tools", label: "‹ Tools", rect: { x: 40, y: 140, width: 172, height: 74 } },
    ];
    const labels: MenuContent["labels"] = [];
    const add = (
      id: string,
      label: string,
      y: number,
      detail?: string,
      selected = false,
      disabled = busy,
      hint?: string,
      disabledReason?: string,
    ) =>
      buttons.push({
        id,
        label,
        detail,
        selected,
        disabled,
        hint,
        disabledReason: disabled
          ? busy
            ? finishEdit
            : (disabledReason ?? "Unavailable in this session")
          : undefined,
        rect: { x: 40, y, width: 1072, height: 136 },
      });
    if (!["home", "build", "references", "project"].includes(this.section))
      buttons.push({
        id: this.section.startsWith("reference") ? "world:references" : "world:home",
        label: this.section.startsWith("reference") ? "‹ References" : "‹ World",
        rect: { x: 224, y: 140, width: 296, height: 74 },
      });
    let title = sectionTitles[this.section] ?? "WORLD SETTINGS";
    let subtitle = "Set up your workspace";
    if (this.section === "project" && this.port?.projectBrowser) {
      const content = this.port.projectBrowser.content();
      const browser = this.port.projectBrowser;
      const listing = !browser.form && !browser.confirmation && !browser.selected;
      content.buttons = content.buttons.filter(
        (b) =>
          !["library:reload", "library:previous", "library:next", "library:refresh"].includes(
            b.id,
          ) && !(listing && b.id.startsWith("library:select:")),
      );
      content.buttons.push({ ...buttons[0], rect: { x: 40, y: 140, width: 172, height: 84 } });
      if (browser.dirty) content.subtitle = `Unsaved changes · ${browser.name}`;
      const icons: Record<string, string> = {
        "save-as": "＋",
        rename: "✎",
        duplicate: "⧉",
        delete: "×",
        clear: "‹",
      };
      // The browser's import and both .form download actions also end an XR session.
      const handoffs: Record<string, string> = {
        import: "Choose a .form file in the browser.",
        "download-current": "Download this project as a .form file.",
        download: "Download the selected saved project as a .form file.",
      };
      for (const b of content.buttons) {
        const action = b.id.slice(8);
        if (icons[action]) b.icon = icons[action];
        if (action === "save") {
          b.label = "Save";
          b.hint = "Save this project in the library.";
          b.rect = { x: 228, y: 140, width: 204, height: 84 };
        }
        if (action === "save-as") {
          b.label = "Save as";
          b.hint = "Save a new copy in the library.";
          b.rect = { x: 448, y: 140, width: 184, height: 84 };
        }
        if (action === "download-current") {
          b.label = "Download";
          b.rect = { x: 648, y: 140, width: 262, height: 84 };
        }
        if (handoffs[action]) {
          b.detail = "Exits VR";
          b.hint = handoffs[action];
          b.disabled ||= busy;
        }
        if (b.disabled)
          b.disabledReason = browser.busy ? "Wait for the library to finish." : finishEdit;
      }
      if (!browser.form && !browser.confirmation) {
        content.buttons.push({
          id: "library:refresh",
          label: "Refresh",
          icon: "↻",
          disabled: browser.busy,
          disabledReason: browser.busy ? "Wait for the library to finish." : undefined,
          rect: { x: 926, y: 140, width: 186, height: 84 },
        });
        const exits = [
          ["export", "Export GLB…", "Export the model for use in other apps."],
          ["print", "Print STL…", "Prepare an STL for 3D printing."],
          ["recover", "Recovery…", "Review recovery checkpoints in the browser."],
          ["shapes", "My Shapes", "Open your saved shapes in the browser."],
        ] as const;
        for (const [i, [action, label, hint]] of exits.entries()) {
          const reason = busy
            ? finishEdit
            : browser.busy
              ? "Wait for the library to finish."
              : !this.port.projectAction
                ? "Unavailable in this session"
                : action === "shapes" && this.personalLibraryPending
                  ? "Opening My Shapes…"
                  : undefined;
          content.buttons.push({
            id: `project:${action}`,
            label,
            hint,
            detail: "Exits VR",
            disabled: !!reason,
            disabledReason: reason,
            rect: { x: 40 + i * 274, y: 940, width: 250, height: 96 },
          });
        }
      }
      if (listing) {
        const clip = { x: 32, y: 360, width: 1088, height: 564 };
        const rowStride = 194,
          rowGap = 18;
        for (const [i, record] of browser.records.entries())
          content.buttons.push({
            id: `library:select:${record.id}`,
            label: record.name,
            hint: record.name,
            detail: `${record.layers} ${record.layers === 1 ? "layer" : "layers"} · ${libraryModifiedLabel(record.modified)}`,
            thumbnail: record.thumbnail,
            disabled: browser.busy,
            rect: {
              x: 40 + (i % 2) * 548,
              y: clip.y + Math.floor(i / 2) * rowStride,
              width: 524,
              height: rowStride - rowGap,
            },
            clip,
          });
        content.scroll = {
          offset: 0,
          max: Math.max(
            0,
            Math.ceil(browser.records.length / 2) * rowStride - rowGap - clip.height,
          ),
        };
        if (content.scroll.max && !browser.busy && !browser.error)
          content.footer = "Use the Tool stick to scroll";
      }
      return content;
    }
    if (this.section === "project") {
      subtitle =
        this.projectError ||
        this.port?.projectStatus?.() ||
        (this.port?.projectAction
          ? "Continue in the browser"
          : "Project commands unavailable in this preview");
      for (const [i, action] of (
        ["new", "open", "save", "export", "print", "recover", "shapes"] as const
      ).entries()) {
        const labels = {
          new: "New Project…",
          open: "Open Project…",
          save: "Save Project…",
          export: "Export GLB…",
          print: "3D Print / Export STL…",
          recover: "Recover Project…",
          shapes: "My Shapes",
        };
        buttons.push({
          id: `project:${action}`,
          label: labels[action],
          detail: "Exits VR · continue in browser",
          disabled:
            busy ||
            !this.port?.projectAction ||
            (action === "shapes" && this.personalLibraryPending),
          rect: { x: 40, y: 244 + i * 113, width: 1072, height: 100 },
        });
      }
    } else if (this.section === "build") {
      subtitle = "Create, measure and inspect your model";
      for (const [i, [key, label, detail, hint]] of buildSections.entries()) {
        const reason = this.buildUnavailable(key);
        buttons.push({
          id: `build:${key}`,
          label,
          detail: reason ?? detail,
          hint,
          disabledReason: busy ? finishEdit : reason,
          disabled: busy || !!reason,
          rect: {
            x: 40 + (i % 2) * 548,
            y: 244 + Math.floor(i / 2) * 200,
            width: 524,
            height: 176,
          },
        });
      }
    } else if (this.section === "home") {
      const session = this.port?.session?.(),
        environment = session?.activeEnvironment ?? session?.environment,
        background = STUDIO_BACKGROUNDS.find((p) => p.id === world.studioBackground),
        table = this.port?.turntable?.();
      const state = {
        environment:
          environment === "passthrough"
            ? "Passthrough"
            : environment === "studio"
              ? "Studio"
              : "Studio or Passthrough",
        background: `${background?.label ?? "Studio"} · Grid ${world.groundGrid ? "on" : "off"}`,
        lighting: this.port?.lighting?.inspection.enabled
          ? "Inspection light"
          : layers.display.lighting?.enabled
            ? "Three-point"
            : "Studio",
        guides: `Mirror ${layers.symmetry.enabled ? layers.symmetry.axis.toUpperCase() : "off"} · Snap ${this.tools.path.snap ? "15°" : "off"}`,
        turntable: !table?.enabled
          ? "Off"
          : table.paused
            ? "Paused"
            : `On · ${turntableSettings(world).rpm} RPM`,
        preferences: "Menu size & hints",
      };
      for (const [i, [key, label, hint]] of worldSections.entries())
        buttons.push({
          id: `world:${key}`,
          label,
          detail: state[key],
          hint,
          disabled: busy,
          disabledReason: busy ? finishEdit : undefined,
          rect: {
            x: 40 + (i % 2) * 548,
            y: 244 + Math.floor(i / 2) * 266,
            width: 524,
            height: 242,
          },
        });
    } else if (
      ["lighting", "ambient", "light", "light-colour", "light-position", "inspection"].includes(
        this.section,
      )
    ) {
      const rig = this.port?.lighting,
        s = layers.display.lighting ?? defaultLighting(),
        p = s.lights[this.light];
      subtitle = rig?.inspection.enabled
        ? "Inspection light overrides the scene lights"
        : "Light the scene or inspect the surface";
      if (this.section === "lighting") {
        add(
          "lighting-enable",
          `Three-Point Lighting · ${s.enabled ? "On" : "Off"}`,
          244,
          undefined,
          s.enabled,
          busy,
          "Switch off to restore Studio lights. Ambient light stays adjustable.",
        );
        LIGHT_IDS.forEach((id, i) => {
          buttons.push({
            id: `lighting-select:${id}`,
            label: `${id[0].toUpperCase() + id.slice(1)} Light`,
            detail: `${s.lights[id].enabled ? "On" : "Off"} · ${s.lights[id].intensity.toFixed(1)}`,
            disabled: busy,
            rect: { x: 40 + i * 364, y: 404, width: 344, height: 136 },
          });
        });
        const blocked = !rig
          ? "Unavailable in this session"
          : rig.inspection.enabled
            ? "Turn off the inspection light first"
            : !s.enabled
              ? "Turn on three-point lighting first"
              : undefined;
        add(
          "lighting-edit",
          `Edit Lights · ${rig?.editing ? "On" : "Off"}`,
          564,
          blocked,
          !!rig?.editing,
          busy || !!blocked,
          "Hold the Tool trigger and move or turn your hand to aim a light.",
          blocked,
        );
        add(
          "world:inspection",
          "Inspection Light",
          724,
          rig?.inspection.enabled ? (rig.inspection.paused ? "Paused" : "On") : "Off",
          false,
          busy,
          "Move a light around the model to reveal surface detail.",
        );
        add("world:ambient", "Ambient light", 884, `${Math.round(ambientIntensity(s) * 100)}%`);
      } else if (this.section === "ambient") {
        subtitle = "Lower the fill to reveal stronger shadows";
        labels.push({
          text: `Fill · ${Math.round(ambientIntensity(s) * 100)}%`,
          x: 56,
          y: 244,
          width: 1040,
          height: 90,
        });
        for (const [index, direction] of ["dimmer", "brighter"].entries())
          buttons.push({
            id: `lighting-ambient-${direction}`,
            label: direction === "dimmer" ? "−" : "+",
            disabled:
              busy ||
              (direction === "dimmer" ? ambientIntensity(s) <= 0 : ambientIntensity(s) >= 2),
            disabledReason: busy
              ? finishEdit
              : direction === "dimmer"
                ? "Minimum brightness"
                : "Maximum brightness",
            rect: { x: 40 + index * 548, y: 394, width: 524, height: 136 },
          });
        add(
          "lighting-ambient-auto",
          "Automatic ambient",
          544,
          s.enabled ? "10% with three-point lighting" : "100% with Studio lights",
          s.ambientIntensity === undefined,
        );
        add(
          "lighting-reset",
          "Reset all lights",
          694,
          undefined,
          false,
          busy,
          "Restore scene lights and automatic ambient light.",
        );
        add("world:lighting", "‹ Lighting", 844);
      } else if (this.section === "inspection") {
        const i = rig?.inspection;
        subtitle = "Temporary lighting for checking the surface";
        add(
          "inspection-enable",
          `Inspection Light · ${i?.enabled ? "On" : "Off"}`,
          244,
          rig ? "Replaces scene lights until switched off" : "Unavailable in this session",
          !!i?.enabled,
          busy || !rig,
        );
        add(
          "inspection-pause",
          i?.paused ? "Resume" : "Pause",
          394,
          undefined,
          !!i?.paused,
          busy || !rig,
        );
        add(
          "inspection-reverse",
          "Reverse direction",
          544,
          `${i?.speed ?? 6}° per second`,
          false,
          busy || !rig,
        );
        buttons.push(
          {
            id: "inspection-slower",
            label: "Slower",
            disabled: busy || !i || i.speed <= 1,
            disabledReason: busy
              ? finishEdit
              : i
                ? "Minimum speed"
                : "No inspection light available",
            rect: { x: 40, y: 694, width: 524, height: 136 },
          },
          {
            id: "inspection-faster",
            label: "Faster",
            disabled: busy || !i || i.speed >= 30,
            disabledReason: busy
              ? finishEdit
              : i
                ? "Maximum speed"
                : "No inspection light available",
            rect: { x: 588, y: 694, width: 524, height: 136 },
          },
        );
        add("inspection-reset", "Reset angle", 844, undefined, false, busy || !rig);
      } else if (this.section === "light-colour") {
        subtitle = `${this.light.toUpperCase()} · Colour`;
        LIGHT_COLOURS.forEach((c, i) => {
          buttons.push({
            id: `lighting-colour:${c}`,
            label: ["Warm white", "Cool white", "White", "Amber", "Cyan", "Violet"][i],
            colour: c,
            swatch: true,
            selected: p.colour === c,
            disabled: busy,
            rect: {
              x: 40 + (i % 2) * 548,
              y: 244 + Math.floor(i / 2) * 150,
              width: 524,
              height: 136,
            },
          });
        });
        add("world:light", "‹ Light settings", 844);
      } else if (this.section === "light-position") {
        subtitle = `${this.light.toUpperCase()} · Aims at the saved target`;
        for (let i = 0; i < 3; i++) {
          const y = 244 + i * 150;
          labels.push({
            text: `${"XYZ"[i]} · ${p.position[i].toFixed(2)}`,
            x: 56,
            y,
            width: 650,
            height: 90,
          });
          for (const [j, sign] of [-1, 1].entries())
            buttons.push({
              id: `lighting-position:${i}:${sign}`,
              label: sign < 0 ? "−" : "+",
              disabled: busy,
              rect: { x: 760 + j * 180, y, width: 160, height: 110 },
            });
        }
        add("world:light", "‹ Light settings", 844);
      } else {
        subtitle = `${this.light.toUpperCase()} LIGHT · Use intensity to change brightness`;
        add(
          "lighting-individual",
          `Enabled · ${p.enabled ? "On" : "Off"}`,
          244,
          undefined,
          p.enabled,
        );
        add("world:light-colour", "Colour", 394, p.colour);
        labels.push({
          text: `Intensity · ${p.intensity.toFixed(1)}`,
          x: 300,
          y: 560,
          width: 550,
          height: 90,
        });
        buttons.push(
          {
            id: "lighting-dimmer",
            label: "−",
            disabled: busy || p.intensity <= 0,
            disabledReason: busy ? finishEdit : "Minimum intensity",
            rect: { x: 40, y: 544, width: 240, height: 110 },
          },
          {
            id: "lighting-brighter",
            label: "+",
            disabled: busy || p.intensity >= 6,
            disabledReason: busy ? finishEdit : "Maximum intensity",
            rect: { x: 872, y: 544, width: 240, height: 110 },
          },
        );
        add(
          "world:light-position",
          "Position & direction",
          694,
          undefined,
          false,
          busy,
          "For hand placement, choose Edit Lights in Lighting.",
        );
        if (this.light === "key") {
          buttons.push({
            id: "lighting-shadows",
            label: `Cast shadows · ${s.shadows?.enabled ? "On" : "Off"}`,
            selected: !!s.shadows?.enabled,
            disabled: busy,
            rect: { x: 40, y: 844, width: 524, height: 136 },
          });
        }
        buttons.push({
          id: "lighting-reset-one",
          label: "Reset this light",
          disabled: busy,
          rect: { x: 588, y: 844, width: 524, height: 136 },
        });
      }
    } else if (this.section === "references") {
      const selected = layers.display.references.find(
        (r) => r.id === this.port?.references?.selected,
      );
      const editing = !!this.port?.references?.editing;
      const reason = editing ? undefined : placementBlock(selected);
      subtitle = selected ? referenceTitle(selected) : "Choose an image or STL";
      add(
        "reference-import",
        "Import image or STL…",
        244,
        "Exits VR",
        false,
        busy || !this.port?.importReferences,
        "Choose a PNG, JPEG or STL file in the browser.",
        "Import is unavailable in this session.",
      );
      const records = layers.display.references;
      const rows = Math.max(1, Math.ceil(records.length / 2));
      // Keep the two actions stationary even as the last pair fills the grid.
      const top = 398,
        gap = 20,
        height = Math.floor((480 - gap * (rows - 1)) / rows);
      records.forEach((r, i) => {
        const panel = this.port?.references?.panels?.get(r.id);
        buttons.push({
          id: `reference-select:${r.id}`,
          referenceImage:
            panel?.record === r && panel.bitmap && panel.texture
              ? { bitmap: panel.bitmap, textureId: panel.texture.id, flipX: !!r.flipX }
              : undefined,
          label: r.name,
          detail: `${r.locked ? "Locked" : "Unlocked"} · ${r.visible ? "Visible" : "Hidden"}`,
          hint: r.name,
          selected: this.port?.references?.selected === r.id,
          disabled: busy,
          rect: {
            x: 40 + (i % 2) * 548,
            y: top + Math.floor(i / 2) * (height + gap),
            width: 524,
            height,
          },
        });
      });
      add(
        "reference-edit",
        editing ? "Finish placing" : "Place reference",
        900,
        reason,
        editing,
        busy || !!reason,
        editing ? "Return to the current tool." : placeHint,
        reason,
      );
    } else if (
      this.section === "reference" ||
      this.section === "reference-pose" ||
      this.section === "reference-delete" ||
      this.section === "reference-more"
    ) {
      const r = layers.display.references.find((r) => r.id === this.port?.references?.selected);
      if (this.section === "reference" && r?.mime === "model/stl") title = "REFERENCE MESH";
      subtitle = r ? referenceTitle(r) : "Choose a reference";
      const unlock = "Choose Unlock on the reference to adjust it.";
      if (r && this.section === "reference-delete") {
        add("reference-delete-confirm", "Delete this reference", 394, r.name);
        add("world:reference", "Cancel", 544);
      } else if (r && this.section === "reference-pose") {
        for (let i = 0; i < 3; i++) {
          const y = 244 + i * 150;
          labels.push({
            text: `${"XYZ"[i]} · ${r.position[i].toFixed(2)}`,
            x: 56,
            y,
            width: 500,
            height: 90,
          });
          for (const [j, sign] of [-1, 1].entries())
            buttons.push({
              id: `ref-pos:${i}:${sign}`,
              label: sign < 0 ? "−" : "+",
              disabled: busy || r.locked,
              disabledReason: busy ? finishEdit : r.locked ? unlock : undefined,
              rect: { x: 760 + j * 180, y, width: 160, height: 110 },
            });
        }
        add(
          "reference-face",
          "Face opposite direction",
          694,
          undefined,
          false,
          busy || r.locked,
          "Rotate 180° around the vertical axis.",
          unlock,
        );
        add(
          "reference-reset",
          "Reset transform",
          844,
          undefined,
          false,
          busy || r.locked,
          undefined,
          unlock,
        );
      } else if (r && this.section === "reference-more") {
        add("world:reference", "‹ Reference controls", 244);
        add(
          "world:reference-pose",
          "Precise placement",
          394,
          r.locked ? "Choose Unlock in Reference controls" : "Position & direction",
        );
        add(
          "reference-side",
          r.twoSided ? "Two-sided · On" : "Two-sided · Off",
          544,
          undefined,
          r.twoSided,
          busy,
          "Show the reference from either side.",
        );
        if (r.mime === "model/stl") {
          buttons.push(
            {
              id: "reference-resolution",
              label: `Clay resolution · ${this.clayResolution}³`,
              hint: "Choose 64³, 128³ or 192³ for the new clay layer.",
              disabled: busy,
              rect: { x: 40, y: 694, width: 524, height: 136 },
            },
            {
              id: this.conversion ? "reference-cancel" : "reference-convert",
              label: this.conversion ? "Cancel conversion" : "Convert to Clay",
              detail: this.conversionStatus || "Keeps the original hidden",
              hint: this.conversionStatus || "Create a clay layer with this placement and size.",
              disabled: !this.conversion && busy,
              rect: { x: 588, y: 694, width: 524, height: 136 },
            },
          );
        }
        add(
          "world:reference-delete",
          "Delete reference…",
          844,
          undefined,
          false,
          busy,
          "Review before deleting this reference.",
        );
      } else if (r) {
        const cell = (
          id: string,
          label: string,
          x: number,
          y: number,
          detail?: string,
          selected = false,
          disabled = busy,
          hint?: string,
        ) =>
          buttons.push({
            id,
            label,
            detail,
            selected,
            disabled,
            hint,
            disabledReason: disabled ? (busy ? finishEdit : unlock) : undefined,
            rect: { x, y, width: 524, height: 112 },
          });
        cell(
          "reference-visible",
          r.visible ? "Visible" : "Hidden",
          40,
          244,
          undefined,
          r.visible,
          busy,
          r.visible ? "Hide the reference." : "Show the reference.",
        );
        cell(
          "reference-lock",
          r.locked ? "Unlock" : "Lock",
          588,
          244,
          undefined,
          false,
          busy,
          r.locked
            ? "Unlock to move or resize this reference."
            : "Lock to prevent accidental movement.",
        );
        const editing = !!this.port?.references?.editing;
        const reason = editing ? undefined : placementBlock(r);
        add(
          "reference-edit",
          editing ? "Finish placing" : "Place reference",
          384,
          reason,
          editing,
          busy || !!reason,
          editing ? "Return to the current tool." : placeHint,
          reason,
        );
        labels.push({
          text: `Size · ${r.size.toFixed(2)}`,
          x: 340,
          y: 576,
          width: 460,
          height: 90,
        });
        buttons.push(
          {
            id: "reference-smaller",
            label: "−",
            disabled: busy || r.locked || r.size <= 0.05,
            disabledReason: busy ? finishEdit : r.locked ? unlock : "Minimum size",
            rect: { x: 40, y: 554, width: 250, height: 112 },
          },
          {
            id: "reference-larger",
            label: "+",
            disabled: busy || r.locked || r.size >= 10,
            disabledReason: busy ? finishEdit : r.locked ? unlock : "Maximum size",
            rect: { x: 862, y: 554, width: 250, height: 112 },
          },
        );
        cell(
          "reference-flip-x",
          r.mime === "model/stl" ? (r.wireframe ? "Wireframe" : "Solid") : "Flip X",
          40,
          704,
          undefined,
          r.mime === "model/stl" ? !!r.wireframe : !!r.flipX,
          busy,
          r.mime === "model/stl"
            ? "Switch between wireframe and solid."
            : "Mirror the image horizontally.",
        );
        cell(
          "reference-opacity",
          `Opacity · ${Math.round(r.opacity * 100)}%`,
          588,
          704,
          undefined,
          false,
          busy || r.locked,
        );
        cell(
          "reference-space",
          r.space === "workspace" ? "Workspace anchor" : "Sculpture anchor",
          40,
          864,
          r.space === "workspace" ? "Stays still" : "Follows turntable",
        );
        cell(
          "world:reference-more",
          "More settings…",
          588,
          864,
          r.mime === "model/stl" ? "Convert to clay & delete" : "Placement & delete",
        );
      }
    } else if (this.section === "environment") {
      subtitle = "Switching ends this VR session";
      const session = this.port?.session?.(),
        changing =
          session?.state === "checking" ||
          session?.state === "requesting" ||
          session?.state === "ending";
      for (const [i, env] of (["studio", "passthrough"] as const).entries()) {
        const selected = (session?.activeEnvironment ?? session?.environment) === env,
          availability = session?.availability?.[env],
          label = env === "studio" ? "Studio" : "Passthrough",
          reason = selected
            ? "Current environment"
            : changing
              ? "Changing session…"
              : !availability?.supported
                ? `${label} unavailable`
                : undefined;
        add(
          `environment:${env}`,
          label,
          244 + i * 150,
          reason ?? "Exits VR",
          selected,
          busy || !!reason,
          env === "studio"
            ? "Use your saved Studio background."
            : "See the room around your model.",
          !selected && !changing
            ? (availability?.reason ?? "Session controls unavailable")
            : reason,
        );
      }
      labels.push({
        text: "Your project stays open. Select Enter in the browser to return to VR.",
        x: 56,
        y: 586,
        width: 1040,
        height: 110,
      });
    } else if (this.section === "background") {
      subtitle = "Studio settings are saved in Passthrough";
      STUDIO_BACKGROUNDS.forEach((preset, i) => {
        buttons.push({
          id: `background:${preset.id}`,
          label: preset.label,
          colour: preset.colour,
          swatch: true,
          selected: world.studioBackground === preset.id,
          disabled: busy,
          rect: {
            x: 40 + (i % 2) * 548,
            y: 244 + Math.floor(i / 2) * 150,
            width: 524,
            height: 136,
          },
        });
      });
      add(
        "ground-grid",
        `Ground grid · ${world.groundGrid ? "On" : "Off"}`,
        714,
        undefined,
        world.groundGrid,
        busy,
        "Show a grid on the Studio floor.",
      );
      add(
        "skybox",
        `Skybox · ${(world.skybox ?? true) ? "On" : "Off"}`,
        864,
        undefined,
        world.skybox ?? true,
        busy,
        "Show the Studio sky above the horizon.",
      );
    } else if (this.section === "guides") {
      subtitle = "Mirror strokes on the selected layer";
      const symmetry = layers.symmetry,
        locked = busy || !layers.active.layer.editable,
        reason = busy
          ? finishEdit
          : !layers.active.layer.editable
            ? "Select an editable layer in Layers."
            : undefined;
      add(
        "world-mirror",
        `Mirror symmetry · ${symmetry.enabled ? "On" : "Off"}`,
        244,
        reason,
        symmetry.enabled,
        locked,
        "Mirror the brush across the selected plane.",
        reason,
      );
      add(
        "world-axis",
        `Mirror axis · ${symmetry.axis.toUpperCase()}`,
        394,
        undefined,
        false,
        locked,
        "Cycle through X, Y and Z.",
        reason,
      );
      labels.push({
        text: `Mirror offset · ${symmetry.offset.toFixed(2)}`,
        x: 56,
        y: 564,
        width: 700,
        height: 90,
      });
      buttons.push(
        {
          id: "world-offset-minus",
          label: "-",
          disabled: locked || symmetry.offset <= -100,
          disabledReason: reason ?? "Minimum offset",
          rect: { x: 812, y: 566, width: 140, height: 92 },
        },
        {
          id: "world-offset-plus",
          label: "+",
          disabled: locked || symmetry.offset >= 100,
          disabledReason: reason ?? "Maximum offset",
          rect: { x: 972, y: 566, width: 140, height: 92 },
        },
      );
      add(
        "world:mirror-guide",
        "Mirror guide",
        844,
        mirrorGuideSettings(world).mode,
        false,
        busy,
        "Choose a grid or outline, or hide the guide.",
      );
      add(
        "snap-toggle",
        `Angle snap · ${this.tools.path.snap ? "15°" : "Off"}`,
        694,
        undefined,
        !!this.tools.path.snap,
        busy,
        "Snap straight lines and Move rotations to 15°.",
      );
    } else if (this.section === "mirror-guide") {
      const guide = mirrorGuideSettings(world);
      subtitle = "Hiding the guide keeps symmetry active";
      for (const [i, mode] of (["grid", "outline", "hidden"] as const).entries())
        add(
          `mirror-guide:${mode}`,
          mode[0].toUpperCase() + mode.slice(1),
          244 + i * 150,
          undefined,
          guide.mode === mode,
        );
      add(
        "mirror-spacing",
        `Grid spacing · ${guide.spacing.toFixed(2)}`,
        694,
        undefined,
        false,
        busy,
        "Cycle through five grid spacings.",
      );
      add(
        "mirror-opacity",
        `Grid opacity · ${Math.round(guide.opacity * 100)}%`,
        844,
        undefined,
        false,
        busy,
        "Cycle through five opacity levels.",
      );
    } else if (this.section === "turntable") {
      const table = this.port?.turntable?.(),
        pref = turntableSettings(world);
      subtitle = "Rotation pauses while you grab the model";
      add(
        "turntable-enable",
        `Turntable · ${table?.enabled ? "On" : "Off"}`,
        244,
        !table
          ? "Unavailable in this session"
          : table.enabled && table.paused
            ? "Paused"
            : undefined,
        !!table?.enabled,
        busy || !table,
        "The turntable starts off in each new VR session.",
        "Turntable unavailable in this session.",
      );
      add(
        "turntable-direction",
        `Direction · ${pref.direction}`,
        394,
        undefined,
        false,
        busy,
        "Reverse the rotation as viewed from above.",
      );
      buttons.push(
        {
          id: "turntable-slower",
          label: "− RPM",
          disabled: busy || pref.rpm <= 0,
          disabledReason: busy ? finishEdit : "Minimum speed",
          rect: { x: 40, y: 544, width: 250, height: 110 },
        },
        {
          id: "turntable-faster",
          label: "+ RPM",
          disabled: busy || pref.rpm >= 12,
          disabledReason: busy ? finishEdit : "Maximum speed",
          rect: { x: 862, y: 544, width: 250, height: 110 },
        },
      );
      labels.push({ text: `${pref.rpm.toFixed(1)} RPM`, x: 330, y: 555, width: 480, height: 90 });
      add(
        "turntable-pause",
        table?.paused ? "Resume rotation" : "Pause rotation",
        694,
        undefined,
        !!table?.paused,
        busy || !table,
        "Pause without resetting the angle.",
        "Turntable unavailable in this session.",
      );
      buttons.push(
        {
          id: "turntable-reset",
          label: "Reset angle",
          disabled: busy || !table,
          disabledReason: busy ? finishEdit : "Turntable unavailable in this session.",
          rect: { x: 40, y: 844, width: 510, height: 136 },
        },
        {
          id: "world:pivot",
          label: "Pivot",
          detail: pref.pivot ? "Custom" : "Model centre",
          hint: "Choose the point the turntable rotates around.",
          disabled: busy,
          rect: { x: 574, y: 844, width: 538, height: 136 },
        },
      );
    } else if (this.section === "pivot") {
      const pref = turntableSettings(world);
      subtitle = "Choose the centre of rotation";
      add(
        "pivot-centre",
        "Sculpture centre",
        244,
        undefined,
        pref.pivot === null,
        busy,
        "Use the centre of the whole model.",
      );
      for (const [i, axis] of ["X", "Y", "Z"].entries()) {
        const y = 394 + i * 150;
        labels.push({
          text: `${axis} · ${(pref.pivot?.[i] ?? this.port?.turntable?.().centre.getComponent(i) ?? 0).toFixed(2)}`,
          x: 56,
          y,
          width: 650,
          height: 90,
        });
        for (const [j, sign] of ["minus", "plus"].entries())
          buttons.push({
            id: `pivot-${i}-${sign}`,
            label: sign === "minus" ? "−" : "+",
            disabled: busy,
            rect: { x: 812 + j * 160, y, width: 140, height: 100 },
          });
      }
    } else {
      subtitle = "Display, hints and practice";
      add(
        "world-ui-scale",
        `Large UI · ${layers.display.vrUiScale === "large" ? "On" : "Off"}`,
        244,
        undefined,
        layers.display.vrUiScale === "large",
        busy,
        "Switch between standard and large menus.",
      );
      add(
        "world-diagnostics",
        `In-headset diagnostics · ${this.port?.diagnostics() ? "On" : "Off"}`,
        394,
        undefined,
        !!this.port?.diagnostics(),
        busy || !this.port,
        "Show controller status and control hints.",
        "Diagnostics are unavailable in this preview.",
      );
      add(
        "world-performance",
        `VR performance · ${this.port?.performance() ? "On" : "Off"}`,
        544,
        undefined,
        !!this.port?.performance(),
        busy || !this.port,
        "Show the frame rate and rendering time.",
        "Performance data is unavailable in this preview.",
      );
      add(
        "world-support-guide",
        `Support shortcut guide · ${layers.display.supportGuide ? "On" : "Off"}`,
        694,
        undefined,
        layers.display.supportGuide,
        busy,
        "Show shortcuts on the Support controller.",
      );
      add(
        "world-sculpt-tips",
        "Start sculpting tutorial",
        844,
        this.port?.startPractice ? "Practise on a separate sphere" : "Unavailable in this preview",
        false,
        busy || !this.port?.startPractice,
        "Try both hands without changing the current project.",
        "Start the tutorial in a headset.",
      );
    }
    const referenceError = this.section.startsWith("reference") && this.port?.references?.error;
    return {
      title,
      subtitle,
      buttons,
      labels,
      footer: referenceError || "Hold Support stick · Tool trigger selects · release to close",
    };
  }
  activate(id: string): boolean {
    if (id === "build:back") {
      if (this.section === "visual") this.closeInspection();
      else if (this.section === "precision") this.section = "build";
      return true;
    }
    if (id.startsWith("build:")) {
      const destination = buildSections.find(([key]) => id === `build:${key}`);
      if (destination && this.section === "build") this.openBuild(destination[0]);
      return true;
    }
    const inspection = this.inspection;
    if (inspection) {
      if (id.startsWith("visual-page:"))
        this.inspectionPage = Number(id.slice("visual-page:".length));
      else if (id.startsWith("visual-action:")) {
        // A menu texture can be up to 100 ms old. Recheck the live action before dispatch.
        if (inspection.active && !this.tools.busy) {
          const actionId = id.slice("visual-action:".length);
          const action = inspection.controls().actions.find((item) => item.id === actionId);
          if (action && !action.disabled) inspection.activate(action.id);
        }
      } else return false;
      return true;
    }
    if (id === "world-sculpt-tips") {
      if (!this.tools.busy) this.port?.startPractice?.();
      return true;
    }
    if (this.section === "precision" && this.port?.precision?.activate(id)) {
      this.tools.port.changed();
      return true;
    }
    if (this.section === "project" && id.startsWith("library:") && this.port?.projectBrowser) {
      if (
        this.tools.busy &&
        ["library:import", "library:download", "library:download-current"].includes(id)
      )
        return true;
      void this.port.projectBrowser.activate(id);
      return true;
    }
    if (this.section === "project" && id.startsWith("project:")) {
      this.projectError = "";
      const action = id.slice(8) as ProjectAction;
      if (
        !this.tools.busy &&
        !this.port?.projectBrowser?.busy &&
        !this.port?.projectBrowser?.form &&
        !this.port?.projectBrowser?.confirmation &&
        this.port?.projectAction &&
        (action !== "shapes" || !this.personalLibraryPending)
      ) {
        if (action === "shapes") this.personalLibraryPending = true;
        void this.port
          .projectAction(action)
          .catch((error) => {
            this.projectError = error instanceof Error ? error.message : "Project action failed";
          })
          .finally(() => {
            if (action === "shapes") this.personalLibraryPending = false;
          });
      }
      return true;
    }

    if (id.startsWith("lighting-") || id.startsWith("inspection-")) {
      if (this.tools.busy) return true;
      const display = this.tools.port.layers().display,
        rig = this.port?.lighting;
      // biome-ignore lint/suspicious/noAssignInExpressions: Persist the resolved default preset for later menu edits.
      const s = (display.lighting ??= rig?.preset() ?? defaultLighting()),
        p = s.lights[this.light];
      if (id.startsWith("lighting-select:")) {
        this.light = id.slice(16) as LightId;
        this.section = "light";
      } else if (id === "lighting-enable") {
        s.enabled = !s.enabled;
        if (!s.enabled && rig) rig.editing = false;
      } else if (id === "lighting-shadows") {
        s.shadows = { enabled: !s.shadows?.enabled };
      } else if (id === "lighting-ambient-auto") delete s.ambientIntensity;
      else if (id === "lighting-ambient-dimmer" || id === "lighting-ambient-brighter") {
        s.ambientIntensity = Math.max(
          0,
          Math.min(
            2,
            Math.round(
              (ambientIntensity(s) + (id === "lighting-ambient-brighter" ? 0.1 : -0.1)) * 10,
            ) / 10,
          ),
        );
      } else if (id === "lighting-edit" && rig) {
        rig.sync();
        rig.editing = !rig.editing;
        rig.cancel();
        if (rig.editing && this.port?.references) {
          this.port.references.editing = false;
          this.port.references.cancel();
        }
      } else if (id === "lighting-individual") p.enabled = !p.enabled;
      else if (id.startsWith("lighting-colour:")) p.colour = id.slice(16);
      else if (id === "lighting-dimmer" || id === "lighting-brighter")
        p.intensity = Math.max(
          0,
          Math.min(
            6,
            Math.round((p.intensity + (id === "lighting-brighter" ? 0.2 : -0.2)) * 10) / 10,
          ),
        );
      else if (id.startsWith("lighting-position:")) {
        const [, axis, sign] = id.split(":");
        const a = Number(axis),
          v = Math.max(-1000, Math.min(1000, p.position[a] + Number(sign) * 0.1));
        if (p.position.some((n, i) => Math.abs((i === a ? v : n) - p.target[i]) >= 0.001))
          p.position[a] = v;
      } else if (id === "lighting-reset") {
        s.lights = (rig?.preset() ?? defaultLighting()).lights;
        delete s.ambientIntensity;
      } else if (id === "lighting-reset-one")
        s.lights[this.light] = (rig?.preset() ?? defaultLighting()).lights[this.light];
      else if (rig) {
        const i = rig.inspection;
        if (id === "inspection-enable") {
          rig.sync();
          i.enabled = !i.enabled;
          rig.editing = false;
        } else if (id === "inspection-pause") i.paused = !i.paused;
        else if (id === "inspection-reverse") i.direction *= -1;
        else if (id === "inspection-reset") rig.resetInspection();
        else if (id === "inspection-slower" || id === "inspection-faster")
          i.speed = Math.max(1, Math.min(30, i.speed + (id === "inspection-faster" ? 1 : -1)));
      }
      rig?.cancel();
      this.tools.port.changed();
      return true;
    }

    const refs = this.port?.references,
      records = this.tools.port.layers().display.references,
      r = records.find((r) => r.id === refs?.selected);
    if (id.startsWith("reference-select:")) {
      if (refs) refs.selected = id.slice(17);
      if (!this.conversion) this.conversionStatus = "";
      this.section = "reference";
      return true;
    }
    if (id === "reference-import") {
      if (this.section === "references" && !this.tools.busy) this.port?.importReferences?.();
      return true;
    }
    if (id === "reference-cancel") {
      this.conversion?.abort();
      return true;
    }
    if (id === "reference-resolution") {
      this.clayResolution =
        this.clayResolution === 128 ? 192 : this.clayResolution === 192 ? 64 : 128;
      return true;
    }
    if (
      id === "reference-convert" &&
      refs &&
      r?.mime === "model/stl" &&
      !this.conversion &&
      !this.tools.busy
    ) {
      refs.editing = false;
      refs.cancel();
      const controller = new AbortController();
      this.conversion = controller;
      const editor = this.tools.port.layers();
      this.conversionStatus = "Preparing clay…";
      void editor
        .convertReference(refs, r.id, this.clayResolution, controller.signal, (msg) => {
          this.conversionStatus = msg;
        })
        .then(() => {
          this.conversionStatus = "Clay selected · Layers → Sculpt overlay";
          this.tools.port.shape.sync(editor.project.layerStack);
          this.tools.port.changed();
        })
        .catch((e) => {
          this.conversionStatus = e instanceof Error ? e.message : String(e);
        })
        .finally(() => {
          this.conversion = undefined;
        });
      return true;
    }
    if (id === "reference-edit") {
      if (this.tools.busy || (!refs?.editing && placementBlock(r))) return true;
      if (this.port?.lighting) {
        this.port.lighting.editing = false;
        this.port.lighting.cancel();
      }
      if (refs) {
        refs.editing = !refs.editing;
        refs.cancel();
      }
      return true;
    }
    if (id.startsWith("reference-") || id.startsWith("ref-pos:")) {
      if (!r) return false;
      if (id === "reference-visible") r.visible = !r.visible;
      else if (id === "reference-lock") r.locked = !r.locked;
      else if (id === "reference-space") refs?.switchSpace(r);
      else if (id === "reference-delete-confirm") {
        this.tools.port.layers().display.references = records.filter((v) => v !== r);
        this.section = "references";
      } else if (id === "reference-flip-x") {
        if (r.mime === "model/stl") r.wireframe = !r.wireframe;
        else r.flipX = !r.flipX;
      } else if (id === "reference-side") r.twoSided = !r.twoSided;
      else if (!r.locked) {
        if (id === "reference-smaller") r.size = Math.max(0.05, r.size / 1.1);
        else if (id === "reference-larger") r.size = Math.min(10, r.size * 1.1);
        else if (id === "reference-opacity")
          r.opacity = r.opacity <= 0.25 ? 1 : Math.max(0.05, r.opacity - 0.25);
        else if (id === "reference-face") r.rotation[1] = (r.rotation[1] + Math.PI) % (Math.PI * 2);
        else if (id === "reference-reset") {
          r.position = [1, 0, 0];
          r.rotation = [0, 0, 0];
          r.size = 1;
        } else if (id.startsWith("ref-pos:")) {
          const [, axis, sign] = id.split(":");
          r.position[Number(axis)] = Math.max(
            -1000,
            Math.min(1000, r.position[Number(axis)] + Number(sign) * 0.05),
          );
        }
      }
      refs?.cancel();
      this.tools.port.changed();
      return true;
    }
    if (id.startsWith("world:")) {
      this.section = id.slice(6) as WorldSection;
      return true;
    }
    const layers = this.tools.port.layers();
    const worldGuide = () =>
      (layers.display.world.mirrorGuide ??= mirrorGuideSettings(layers.display.world));
    const tablePrefs = () =>
      (layers.display.world.turntable ??= turntableSettings(layers.display.world));
    if (id.startsWith("background:")) {
      const preset = STUDIO_BACKGROUNDS.find((p) => `background:${p.id}` === id);
      if (preset) layers.display.world.studioBackground = preset.id;
    } else if (id.startsWith("mirror-guide:"))
      worldGuide().mode = id.slice(13) as "grid" | "outline" | "hidden";
    else if (id === "mirror-spacing") {
      const g = worldGuide(),
        steps = [0.05, 0.1, 0.2, 0.5, 1];
      g.spacing = steps[(steps.indexOf(g.spacing) + 1) % steps.length];
    } else if (id === "mirror-opacity") {
      const g = worldGuide(),
        steps = [0.1, 0.22, 0.35, 0.5, 0.8];
      g.opacity = steps[(steps.indexOf(g.opacity) + 1) % steps.length];
    } else if (id === "turntable-enable") {
      const t = this.port?.turntable?.();
      if (t) {
        t.enabled = !t.enabled;
        t.paused = false;
      }
    } else if (id === "turntable-pause") {
      const t = this.port?.turntable?.();
      if (t) t.paused = !t.paused;
    } else if (id === "turntable-reset") this.port?.turntable?.().reset();
    else if (id === "turntable-direction") {
      const p = tablePrefs();
      p.direction = p.direction === "clockwise" ? "counterclockwise" : "clockwise";
    } else if (id === "turntable-slower" || id === "turntable-faster") {
      const p = tablePrefs();
      p.rpm = Math.max(0, Math.min(12, p.rpm + (id.endsWith("faster") ? 0.5 : -0.5)));
    } else if (id === "pivot-centre") {
      tablePrefs().pivot = null;
      this.port?.centreTurntable?.();
    } else if (/^pivot-[012]-(plus|minus)$/.test(id)) {
      const p = tablePrefs();
      p.pivot ??= this.port?.turntable?.().centre.toArray() ?? [0, 0, 0];
      const i = Number(id[6]);
      p.pivot[i] = Math.max(
        -1000,
        Math.min(1000, Math.round((p.pivot[i] + (id.endsWith("plus") ? 0.05 : -0.05)) * 100) / 100),
      );
    } else if (id === "skybox")
      layers.display.world.skybox = !(layers.display.world.skybox ?? true);
    else if (id === "ground-grid")
      layers.display.world.groundGrid = !layers.display.world.groundGrid;
    else if (id.startsWith("environment:")) {
      if (this.section === "environment" && !this.tools.busy)
        void this.port?.session?.().select(id.slice(12) as "studio" | "passthrough");
      return true;
    } else if (id === "world-mirror") layers.symmetry.enabled = !layers.symmetry.enabled;
    else if (id === "world-axis") {
      const axes = ["x", "y", "z"] as const;
      layers.symmetry.axis = axes[(axes.indexOf(layers.symmetry.axis) + 1) % 3];
    } else if (id === "world-offset-minus" || id === "world-offset-plus")
      layers.symmetry.offset = Math.max(
        -100,
        Math.min(
          100,
          Math.round((layers.symmetry.offset + (id.endsWith("plus") ? 0.05 : -0.05)) * 100) / 100,
        ),
      );
    else if (id === "world-support-guide")
      layers.display.supportGuide = !layers.display.supportGuide;
    else if (id === "world-diagnostics") this.port?.toggleDiagnostics();
    else if (id === "world-performance") this.port?.togglePerformance();
    else return false;
    this.tools.port.changed();
    return true;
  }
}
