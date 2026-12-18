import {
  componentOpening,
  type OpeningMeasurements,
  openingIsStale,
  type Plunger,
  suggestedOpeningWall,
} from "./component-openings";
import {
  COMPONENT_PRESETS,
  type ComponentEnvelopeVolume,
  type ComponentPreset,
  type ComponentReference,
  componentHoles,
  functionalFeatures,
  presetFor,
  validateComponents,
} from "./component-references";
import {
  componentEnvelope,
  componentMounting,
  mountingIsStale,
  refitMounting,
} from "./component-view";
import type { EnclosureFeatureChange, WallAnchor } from "./enclosure-features";
import type { IndependentLayers } from "./independent-layers";
import { newId } from "./layers";

export type ComponentRecipe =
  | {
      type: "component-mounting";
      componentId: string;
      baseId: string;
      lidId: string;
      outerDiameterMm: number;
      boreDiameterMm: number;
    }
  | {
      type: "component-opening";
      componentId: string;
      baseId: string;
      lidId: string;
      featureId: string;
      wall?: WallAnchor;
      measurements: Omit<OpeningMeasurements, "centre" | "width" | "height" | "plunger"> & {
        x?: number;
        y: number;
        z?: number;
        width?: number;
        height?: number;
        plunger?: Omit<NonNullable<OpeningMeasurements["plunger"]>, "length"> & { length?: number };
      };
    }
  | {
      type: "component-update";
      componentId: string;
      baseId: string;
      lidId: string;
      attachmentId: string;
    };

export type ComponentRefitRecipe = {
  type: "component-refit";
  baseId: string;
  lidId: string;
  componentIds: string[];
};

export function inspectComponents(editor: IndependentLayers, componentId?: string) {
  const components = editor.display.components;
  const stack = editor.project.layerStack;
  return {
    presets: Object.keys(COMPONENT_PRESETS).map((preset) => {
      const { name, dimensions, holes, drawing, revision, verified, unspecified } = presetFor(
        preset as ComponentPreset,
      );
      return {
        preset,
        name,
        dimensions,
        holes,
        drawing,
        revision,
        verified,
        unspecified,
        features: functionalFeatures(preset as ComponentPreset),
      };
    }),
    references: components
      .filter(({ id }) => !componentId || id === componentId)
      .map((record) => {
        const host = stack.layers.find(({ id }) => record.hostId === id);
        return {
          ...record,
          holes: componentHoles(record),
          envelope: componentEnvelope(record, host),
          features: functionalFeatures(record.preset).map((feature) => ({
            ...feature,
            suggestedWall: suggestedOpeningWall(record, feature),
          })),
        };
      }),
    mountings: stack.layers.flatMap((part) =>
      (part.assemblyPart?.enclosure?.features ?? []).flatMap(({ definition, sourceIds }) => {
        if (
          definition.kind !== "mounting" ||
          !definition.association ||
          (componentId && definition.association.componentId !== componentId)
        )
          return [];
        const linked = components.find(({ id }) => id === definition.association?.componentId);
        return [
          {
            attachmentId: sourceIds[0],
            definition,
            referenceDeleted: !linked,
            stale: mountingIsStale(definition, linked, part),
          },
        ];
      }),
    ),
    openings: stack.layers.flatMap((part) =>
      (part.assemblyPart?.enclosure?.features ?? []).flatMap(({ definition, sourceIds }) => {
        if (definition.kind !== "cutout" || !definition.association) return [];
        const linked = components.find(({ id }) => id === definition.association?.componentId);
        if (componentId && definition.association.componentId !== componentId) return [];
        return [
          {
            attachmentId: sourceIds[0],
            definition,
            referenceDeleted: !linked,
            stale: openingIsStale(definition.association, linked, part),
          },
        ];
      }),
    ),
  };
}

export type ComponentEdit =
  | {
      type: "insert";
      preset: ComponentPreset;
      dimensions?: ComponentReference["dimensions"];
      holes?: ComponentReference["holes"];
      envelopes?: ComponentEnvelopeVolume[];
      envelopeStyle?: ComponentReference["envelopeStyle"];
      envelopeOpacity?: number;
    }
  | {
      type: "configure";
      componentId: string;
      dimensions?: ComponentReference["dimensions"];
      holes?: ComponentReference["holes"];
      envelopes?: ComponentEnvelopeVolume[];
      envelopeStyle?: ComponentReference["envelopeStyle"];
      envelopeOpacity?: number;
    }
  | {
      type: "place";
      componentId: string;
      hostId: string | null;
      positionMm: ComponentReference["positionMm"];
      rotation: ComponentReference["rotation"];
      gapMm?: number;
    }
  | { type: "delete"; componentId: string };

export function editComponent(editor: IndependentLayers, edit: ComponentEdit) {
  const records = editor.display.components;
  if (edit.type === "insert") {
    const id = newId();
    editor.replaceComponentReferences([
      ...records,
      {
        id,
        preset: edit.preset,
        positionMm: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: 1,
        opacity: 1,
        visible: true,
        dimensions: edit.dimensions,
        holes: edit.holes,
        envelopes: edit.envelopes,
        envelopeStyle: edit.envelopeStyle,
        envelopeOpacity: edit.envelopeOpacity,
      },
    ]);
    return id;
  }
  const record = records.find(({ id }) => id === edit.componentId);
  if (!record) throw new Error("Unknown component reference.");
  if (edit.type === "delete") {
    editor.replaceComponentReferences(records.filter((item) => item !== record));
    return record.id;
  }
  if (edit.type === "configure") {
    const { dimensions, holes, envelopes, envelopeStyle, envelopeOpacity } = edit;
    const next = {
      ...record,
      dimensions: dimensions ?? record.dimensions,
      holes: holes ?? record.holes,
      envelopes: envelopes ?? record.envelopes,
      envelopeStyle: envelopeStyle ?? record.envelopeStyle,
      envelopeOpacity: envelopeOpacity ?? record.envelopeOpacity,
    };
    editor.replaceComponentReferences(records.map((item) => (item === record ? next : item)));
    return record.id;
  }
  if (
    edit.hostId &&
    !editor.project.layerStack.layers.some(
      (layer) => layer.id === edit.hostId && layer.assemblyPart?.enclosure,
    )
  )
    throw new Error("Select an enclosure base or lid in this project.");
  const next = {
    ...record,
    hostId: edit.hostId ?? undefined,
    positionMm: edit.positionMm,
    rotation: edit.rotation,
    gapMm: edit.gapMm,
  };
  editor.replaceComponentReferences(records.map((item) => (item === record ? next : item)));
  return record.id;
}

export function planComponentFeature(editor: IndependentLayers, recipe: ComponentRecipe) {
  const record = editor.display.components.find(({ id }) => id === recipe.componentId);
  const host = editor.project.layerStack.layers.find(({ id }) => id === recipe.baseId);
  if (!record || !host || record.hostId !== host.id)
    throw new Error("Attach the component to the requested enclosure base first.");
  if (recipe.type === "component-mounting")
    return {
      definition: componentMounting(record, host, recipe.outerDiameterMm, recipe.boreDiameterMm),
    };
  const previous =
    recipe.type === "component-update"
      ? host.assemblyPart?.enclosure?.features?.find(
          ({ sourceIds }) => sourceIds[0] === recipe.attachmentId,
        )?.definition
      : undefined;
  const association = previous?.kind === "cutout" ? previous.association : undefined;
  const features = functionalFeatures(record.preset);
  if (recipe.type === "component-update") {
    if (previous?.kind === "mounting")
      return {
        definition: refitMounting(previous, record, host),
        attachmentId: recipe.attachmentId,
      };
    if (
      previous?.kind !== "cutout" ||
      !association ||
      association.componentId !== record.id ||
      association.partId !== host.id
    )
      throw new Error("The opening must belong to this component and enclosure base.");
    const feature = features.find(({ id }) => id === association.featureId) ?? {
      id: association.featureId,
      name: "Generic connector",
      type: "port" as const,
      confidence: "user-measured" as const,
      ...association.axes,
    };
    const fit = componentOpening(
      record,
      host,
      { ...feature, ...association.axes },
      association.measurements,
      undefined,
      true,
    );
    fit.opening.name = previous.name;
    return {
      definition: fit.opening,
      plunger: fit.plunger,
      attachmentId: recipe.attachmentId,
      fit,
    };
  }
  const feature = features.find(({ id }) => id === recipe.featureId);
  if (!feature) throw new Error("Unknown functional feature for this component preset.");
  const m = recipe.measurements;
  const nominal = feature.measurements;
  const fit = componentOpening(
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
    recipe.wall,
  );
  return { definition: fit.opening, plunger: fit.plunger, fit };
}

/** Recalculate every existing link for the selected references from one editor revision. */
export function planComponentRefit(editor: IndependentLayers, recipe: ComponentRefitRecipe) {
  const { baseId, lidId, componentIds } = recipe;
  const host = editor.project.layerStack.layers.find(({ id }) => id === baseId);
  const intent = host?.assemblyPart?.enclosure;
  if (intent?.role !== "base") throw new Error("Choose an enclosure base.");
  const selected = new Set(componentIds);
  if (!selected.size || selected.size !== componentIds.length || selected.size > 10)
    throw new Error("Choose 1–10 distinct component references.");
  const changes: EnclosureFeatureChange[] = [];
  const plungers = new Map<string, Plunger>();
  for (const componentId of selected) {
    const record = editor.display.components.find(({ id }) => id === componentId);
    if (!record || record.hostId !== baseId)
      throw new Error("Attach every selected component to the requested base first.");
    const linked = (intent.features ?? []).filter(
      ({ definition }) => definition.association?.componentId === componentId,
    );
    if (!linked.length) throw new Error(`No linked features for component ${componentId}.`);
    for (const feature of linked) {
      if (feature.definition.association?.partId !== baseId)
        throw new Error("A linked feature belongs to a different enclosure.");
      const attachmentId = feature.sourceIds[0];
      const planned = planComponentFeature(editor, {
        type: "component-update",
        componentId,
        baseId,
        lidId,
        attachmentId,
      });
      changes.push({ type: "set", attachmentId, definition: planned.definition });
      if (planned.plunger) plungers.set(attachmentId, planned.plunger);
    }
  }
  return { changes, plungers };
}
