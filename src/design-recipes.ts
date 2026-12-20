import type { ConstraintRecipe } from "./component-constraints";
import { componentOpening, type OpeningMeasurements } from "./component-openings";
import {
  type ComponentReference,
  type FunctionalFeature,
  functionalFeatures,
  validateComponents,
} from "./component-references";
import { type ComponentHost, componentEnvelope, componentMounting } from "./component-view";
import type { EnclosureFeatureChange, FeatureDefinition, WallAnchor } from "./enclosure-features";
import { type EnclosureParameters, validateEnclosure } from "./enclosure-recipe";
import type { IndependentLayers } from "./independent-layers";
import type { BatchOptions, ModellingAPI } from "./modelling-api";
import { identityTransform, type Vec3 } from "./transform";

export type MeasuredOpening = Omit<
  OpeningMeasurements,
  "centre" | "width" | "height" | "plunger"
> & {
  x?: number;
  y: number;
  z?: number;
  width?: number;
  height?: number;
  plunger?: Omit<NonNullable<OpeningMeasurements["plunger"]>, "length"> & { length?: number };
};

/** Only fill in fields supplied by the selected preset's mechanical drawing. */
export function measuredOpening(
  record: ComponentReference,
  host: ComponentHost,
  feature: FunctionalFeature,
  m: MeasuredOpening,
  wall?: WallAnchor,
) {
  const nominal = feature.measurements;
  return componentOpening(
    record,
    host,
    feature,
    {
      ...m,
      centre: [m.x ?? nominal?.centre[0] ?? NaN, m.y, m.z ?? nominal?.centre[2] ?? NaN],
      width: m.width ?? nominal?.width ?? NaN,
      height: m.height ?? nominal?.height ?? NaN,
      plunger: m.plunger && { ...m.plunger, length: m.plunger.length ?? NaN },
    },
    wall,
  );
}

const directions: Record<string, Vec3> = {
  "+X": [1, 0, 0],
  "-X": [-1, 0, 0],
  "+Z": [0, 0, 1],
  "-Z": [0, 0, -1],
};
export type ConnectorOpening = {
  featureId: string;
  /** Required for user-measured connectors with no preset. Board-local, before rotation. */
  facing?: "+X" | "-X" | "+Z" | "-Z";
  measurements: Omit<MeasuredOpening, "travel" | "usableDepth" | "plunger">;
};
export type DesignRecipe =
  | ConstraintRecipe
  | ({
      componentId: string;
      mounting?: { outerDiameterMm: number; boreDiameterMm: number };
      openings?: ConnectorOpening[];
    } & (
      | { type: "house-component"; parameters: EnclosureParameters; gapMm: number }
      | { type: "mount-component"; baseId: string; lidId: string }
    ));

function connector(record: ComponentReference, input: ConnectorOpening): FunctionalFeature {
  const { featureId, facing } = input;
  const preset = functionalFeatures(record.preset).find((f) => f.id === featureId);
  if (preset) {
    if (facing || preset.type === "button")
      throw new Error("Use the preset connector axis. Buttons require a separate button feature.");
    return preset;
  }
  if (!facing || !Object.hasOwn(directions, facing) || !featureId.trim())
    throw new Error("Provide a measured connector ID and board-local facing direction.");
  return {
    id: featureId,
    name: featureId,
    type: "port",
    outward: directions[facing],
    up: [0, 1, 0],
    confidence: "user-measured",
  };
}

/** Expand the same design against a new base frame or a committed editable pair. */
export async function buildDesign(
  editor: IndependentLayers,
  api: ModellingAPI,
  recipe: DesignRecipe,
  options: BatchOptions,
) {
  if (recipe.type === "constrain-component") return api.enclosure.constrain(recipe, options);
  const { componentId, mounting, openings = [] } = recipe;
  if (
    !Array.isArray(openings) ||
    openings.length + Number(!!mounting) > 10 ||
    new Set(openings.map((o) => o.featureId)).size !== openings.length
  )
    throw new Error("Use at most ten features and distinct connector IDs.");
  const reference = editor.display.components.find((c) => c.id === componentId);
  if (!reference?.visible || reference.scale !== 1)
    throw new Error("Select a visible, full-size component reference.");

  let host: ComponentHost;
  let record = reference;
  if (recipe.type === "house-component") {
    if (reference.hostId) throw new Error("Choose an unattached board for a new enclosure.");
    const parameters = validateEnclosure(recipe.parameters);
    host = {
      id: "$base",
      transform: identityTransform(),
      assemblyPart: {
        clearanceMM: parameters.lid.clearanceMm,
        enclosure: { role: "base", parameters },
      },
    };
    [record] = validateComponents([{ ...reference, hostId: host.id, gapMm: recipe.gapMm }]);
    if (record.gapMm === undefined) throw new Error("Specify the board gap in mm.");
  } else if (recipe.type === "mount-component") {
    if (!mounting && !openings.length)
      throw new Error("Choose mounting posts or connector openings.");
    host = editor.project.layerStack.get(recipe.baseId);
    if (
      reference.hostId !== host.id ||
      host.assemblyPart?.enclosure?.role !== "base" ||
      host.transform.scale.some((v) => Math.abs(v - 1) > 1e-8)
    )
      throw new Error("Attach the component to this unscaled enclosure base first.");
  } else throw new Error("Unknown design recipe.");

  const definitions: FeatureDefinition[] = [];
  if (mounting)
    definitions.push(
      componentMounting(record, host, mounting.outerDiameterMm, mounting.boreDiameterMm),
    );
  const connectors = openings.map((input) => {
    const fit = measuredOpening(record, host, connector(record, input), input.measurements);
    definitions.push(fit.opening);
    return {
      featureId: input.featureId,
      wall: fit.opening.anchor,
      depthToWallMm: fit.depth,
      widthMm: fit.opening.widthMm,
      heightMm: fit.opening.heightMm,
      horizontalMm: fit.horizontal,
      verticalMm: fit.vertical,
      cableMm: fit.cable,
    };
  });
  const envelope = componentEnvelope(record, host);
  const clearance = envelope.baseClearanceMm;
  const warnings: string[] = [];
  if (clearance && Math.min(clearance.wall, clearance.floor, clearance.lidRegion) < -1e-6)
    warnings.push(
      "The reference envelope crosses a wall, the floor or the reserved lid region. Review placement and openings before printing.",
    );
  const component = { id: componentId, envelope, connectors, warnings };
  // Match only explicit associations. Never infer a link from coincident geometry.
  const changes = definitions.map((definition): EnclosureFeatureChange => {
    const linked =
      host.assemblyPart?.enclosure?.features?.filter(
        ({ definition: old }) =>
          old.association?.componentId === componentId &&
          (definition.kind === "mounting"
            ? old.kind === "mounting"
            : old.kind === "cutout" &&
              old.association.featureId === definition.association?.featureId),
      ) ?? [];
    const previous = linked[0]?.definition;
    if (
      linked.length > 1 ||
      (previous && previous.association?.partId !== host.id) ||
      (previous?.kind === "cutout" &&
        (previous.association?.manuallyEdited || previous.association?.printableIds))
    )
      throw new Error("Resolve ambiguous, manually edited or button links before rebuilding.");
    if (previous) definition.name = previous.name;
    return { type: "set", definition, attachmentId: linked[0]?.sourceIds[0] };
  });
  const result =
    recipe.type === "house-component"
      ? await api.enclosure.createWithFeatures(recipe.parameters, definitions, options, {
          componentId,
          gapMm: recipe.gapMm,
        })
      : await api.enclosure.updateWithFeatures(
          recipe.baseId,
          recipe.lidId,
          undefined,
          changes,
          options,
        );
  if (!result.ok) return result;
  if (recipe.type === "house-component") result.value.changes.modified.push(componentId);
  return { ...result, value: { ...result.value, component } };
}
