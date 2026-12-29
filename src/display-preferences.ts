import { type ComponentReference, validateComponents } from "./component-references";
import { type LightingSettings, validateLighting } from "./lighting";
import { defaultPrecision, type PrecisionSettings, validatePrecision } from "./physical-units";
import { type ReferenceImage, validateReferences } from "./reference-images";
import { type RenderStyle, validateRenderStyle } from "./render-style";
import {
  defaultWorldSettings,
  validateWorldSettings,
  type WorldDisplayPreferences,
} from "./world-settings";
import { type VRUIScale, validateVRUIScale } from "./xr-ui-style";
export type ViewportMode = "clay" | "layer-colours";
const palette = [
  "#aabd8d",
  "#d68d70",
  "#86aeca",
  "#c29ac9",
  "#dfc574",
  "#78b7a9",
  "#d293ac",
  "#929fc9",
];
export type ProjectDisplayPreferences = {
  assemblyPreview?: boolean;
  precision?: PrecisionSettings;
  mode: ViewportMode;
  colours: Record<string, string>;
  renderStyle?: RenderStyle;
  vrUiScale?: VRUIScale;
  supportGuide?: boolean;
  world?: WorldDisplayPreferences;
  lighting?: LightingSettings;
  references?: ReferenceImage[];
  components?: ComponentReference[];
};
/** Optional native-project display metadata. GLB uses the layer swatches independently of viewport mode. */
export function validateProjectDisplay(
  value: unknown,
  layerIds: readonly string[],
): ProjectDisplayPreferences {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid project display preferences.");
  const data = value as Record<string, unknown>;
  if (data.mode !== "clay" && data.mode !== "layer-colours")
    throw new Error("Invalid project display mode.");
  if (!data.colours || typeof data.colours !== "object" || Array.isArray(data.colours))
    throw new Error("Invalid project layer colours.");
  const entries = Object.entries(data.colours);
  if (
    entries.some(
      ([id, colour]) =>
        !layerIds.includes(id) || typeof colour !== "string" || !/^#[0-9a-f]{6}$/i.test(colour),
    )
  )
    throw new Error("Invalid project layer colour or target layer.");
  if (data.supportGuide !== undefined && typeof data.supportGuide !== "boolean")
    throw new Error("Invalid support guide preference.");
  if (data.assemblyPreview !== undefined && typeof data.assemblyPreview !== "boolean")
    throw new Error("Invalid assembly preview preference.");
  const renderStyle =
    data.renderStyle === undefined
      ? undefined
      : validateRenderStyle(data.renderStyle === "wireframe" ? "normal" : data.renderStyle);
  const vrUiScale = data.vrUiScale === undefined ? undefined : validateVRUIScale(data.vrUiScale);
  const world = data.world === undefined ? undefined : validateWorldSettings(data.world);
  return {
    ...(data.assemblyPreview === undefined
      ? {}
      : { assemblyPreview: data.assemblyPreview as boolean }),
    ...(data.precision === undefined ? {} : { precision: validatePrecision(data.precision) }),
    ...(data.supportGuide === undefined ? {} : { supportGuide: data.supportGuide as boolean }),
    ...(data.lighting === undefined ? {} : { lighting: validateLighting(data.lighting) }),
    ...(data.components === undefined ? {} : { components: validateComponents(data.components) }),
    ...(data.references === undefined ? {} : { references: validateReferences(data.references) }),
    ...(world === undefined ? {} : { world }),
    ...(vrUiScale === undefined ? {} : { vrUiScale }),
    ...(renderStyle === undefined ? {} : { renderStyle }),
    mode: data.mode,
    colours: Object.fromEntries(
      entries.map(([id, colour]) => [id, (colour as string).toLowerCase()]),
    ),
  };
}
/** Runtime display preferences with an explicit native-project snapshot boundary. */
export class LayerDisplayPreferences {
  assemblyPreview = false;
  precision = defaultPrecision();
  lighting?: LightingSettings;
  references: ReferenceImage[] = [];
  components: ComponentReference[] = [];
  world = defaultWorldSettings();
  vrUiScale: VRUIScale = "normal";
  supportGuide = true;
  mode: ViewportMode = "layer-colours";
  renderStyle: RenderStyle = "normal";
  private readonly colours = new Map<string, string>();
  colour(projectId: string, layerId: string, index: number): string {
    const key = `${projectId}/${layerId}`;
    if (!this.colours.has(key)) {
      const used = new Set(
        [...this.colours]
          .filter(([stored]) => stored.startsWith(`${projectId}/`))
          .map(([, colour]) => colour),
      );
      const preferred = palette[index % palette.length];
      this.colours.set(
        key,
        !used.has(preferred)
          ? preferred
          : (palette.find((colour) => !used.has(colour)) ?? preferred),
      );
    }
    return this.colours.get(key)!;
  }
  setColour(projectId: string, layerId: string, colour: string): void {
    if (!/^#[0-9a-f]{6}$/i.test(colour)) throw new Error("Choose a valid RGB colour.");
    this.colours.set(`${projectId}/${layerId}`, colour.toLowerCase());
  }
  snapshot(
    projectId: string,
    layers: readonly { id: string; order: number }[],
  ): ProjectDisplayPreferences {
    return {
      ...(this.assemblyPreview ? { assemblyPreview: true } : {}),
      precision: structuredClone(this.precision),
      ...(!this.supportGuide ? { supportGuide: false } : {}),
      ...(this.lighting ? { lighting: structuredClone(this.lighting) } : {}),
      ...(this.components.length ? { components: this.components } : {}),
      ...(this.references.length ? { references: this.references } : {}),
      ...(this.world.studioBackground === "neutral-grey" &&
      !this.world.groundGrid &&
      this.world.skybox !== false &&
      !this.world.mirrorGuide &&
      !this.world.turntable
        ? {}
        : { world: structuredClone(this.world) }),
      ...(this.vrUiScale === "normal" ? {} : { vrUiScale: this.vrUiScale }),
      ...(this.renderStyle === "normal" ? {} : { renderStyle: this.renderStyle }),
      mode: this.mode,
      colours: Object.fromEntries(
        layers.map((layer) => [layer.id, this.colour(projectId, layer.id, layer.order)]),
      ),
    };
  }
  restore(
    projectId: string,
    layers: readonly { id: string; order: number }[],
    saved?: ProjectDisplayPreferences,
  ): void {
    const validated =
      saved === undefined
        ? undefined
        : validateProjectDisplay(
            saved,
            layers.map((layer) => layer.id),
          );
    this.precision = validated?.precision ?? defaultPrecision();
    this.assemblyPreview = validated?.assemblyPreview ?? false;
    this.lighting = validated?.lighting;
    this.references = validated?.references ?? [];
    this.components = validated?.components ?? [];
    this.world = validated?.world ?? defaultWorldSettings();
    this.vrUiScale = validated?.vrUiScale ?? "normal";
    this.supportGuide = validated?.supportGuide ?? true;
    this.mode = validated?.mode ?? "layer-colours";
    this.renderStyle = validated?.renderStyle ?? "normal";
    for (const layer of layers) this.remove(projectId, layer.id);
    for (const [id, colour] of Object.entries(validated?.colours ?? {}))
      this.setColour(projectId, id, colour);
    for (const layer of layers) this.colour(projectId, layer.id, layer.order);
  }
  remove(projectId: string, layerId: string): void {
    this.colours.delete(`${projectId}/${layerId}`);
  }
}
