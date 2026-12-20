import { z } from "zod";
import { componentOpening } from "./component-openings";
import {
  type ComponentReference,
  functionalFeatures,
  validateComponents,
} from "./component-references";
import { type ComponentHost, componentEnvelope, refitMounting } from "./component-view";
import type { EnclosureFeature } from "./enclosure-features";
import type { EnclosureParameters } from "./enclosure-recipe";
import type { IndependentLayers } from "./independent-layers";

const id = z.string().min(1).max(128);
export const constraintSchema = z.strictObject({
  componentId: id,
  centreXZ: z.boolean(),
  gapMm: z.number().min(0).max(1000),
  minWallMm: z.number().min(0.05).max(1000),
});
export type ComponentConstraints = z.infer<typeof constraintSchema>;
const offset = z.number().min(-10000).max(10000);
export const constraintRecipeSchema = z.strictObject({
  type: z.literal("constrain-component"),
  baseId: id,
  lidId: id,
  componentId: id,
  constraints: constraintSchema.omit({ componentId: true }).nullable(),
  positionXZMm: z.tuple([offset, offset]).optional(),
  rotationYDegrees: z.number().min(-360).max(360).optional(),
  // Validated by enclosurePlan together with the other enclosure entry points.
  parameters: z.custom<EnclosureParameters>((p) => !!p && typeof p === "object").optional(),
});
export type ConstraintRecipe = z.infer<typeof constraintRecipeSchema>;

/** Evaluate the one-way dependency chain in base coordinates. Only the detached
 * recipe features are updated here. The caller owns the assembly checkpoint. */
export function solveConstraints(
  editor: IndependentLayers,
  baseId: string,
  parameters: EnclosureParameters,
  constraints: ComponentConstraints,
  features: EnclosureFeature[],
  request?: ConstraintRecipe,
  preserveGap = false,
) {
  const { componentId, centreXZ, gapMm, minWallMm } = constraints;
  const base = editor.project.layerStack.get(baseId);
  const current = editor.display.components.find((r) => r.id === componentId);
  if (
    !current ||
    current.preset === "tactile" ||
    current.hostId !== baseId ||
    current.scale !== 1 ||
    current.rotation[0] !== 0 ||
    current.rotation[2] !== 0 ||
    base.transform.scale.some((v) => Math.abs(v - 1) > 1e-8)
  )
    throw new Error("Constraints need an upright full-size board on an unscaled enclosure base.");
  if (parameters.wallThicknessMm < minWallMm)
    throw new Error(
      `Use a nominal side wall of at least ${minWallMm} mm or revise the constraint.`,
    );
  if (centreXZ && request?.positionXZMm)
    throw new Error("Choose either X/Z centring or an explicit X/Z position.");
  const host: ComponentHost = {
    id: baseId,
    transform: base.transform,
    assemblyPart: {
      clearanceMM: parameters.lid.clearanceMm,
      enclosure: { role: "base", parameters },
    },
  };
  const next = structuredClone(current);
  if (!preserveGap) next.gapMm = gapMm;
  if (request?.rotationYDegrees !== undefined) next.rotation[1] = request.rotationYDegrees;
  if (request?.positionXZMm) [next.positionMm[0], next.positionMm[2]] = request.positionXZMm;
  if (centreXZ) {
    // Always solve from the origin to avoid accumulating floating point drift.
    next.positionMm[0] = next.positionMm[2] = 0;
    const { minMm, maxMm } = componentEnvelope(next, host);
    for (const axis of [0, 2]) next.positionMm[axis] = -(minMm[axis] + maxMm[axis]) / 2 || 0;
  }
  const [record] = validateComponents([next]);
  const envelope = componentEnvelope(record, host);
  const margins = envelope.baseClearanceMm;
  if (!margins || Math.min(margins.wall, margins.floor, margins.lidRegion) < -1e-6)
    throw new Error(
      "The constrained component envelope crosses a wall, floor or reserved lid region. Increase the cavity or change placement.",
    );
  const refitted: string[] = [];
  const seen = new Set<string>();
  for (const feature of features) {
    const prior = feature.definition;
    if (prior.association?.componentId !== componentId) continue;
    if (prior.association.partId !== baseId)
      throw new Error("The linked feature belongs to another base.");
    const key = prior.kind === "mounting" ? "posts" : `port:${prior.association?.featureId}`;
    if (seen.has(key)) throw new Error("Resolve duplicate links before constraining this board.");
    seen.add(key);
    if (prior.kind === "mounting") {
      feature.definition = refitMounting(prior, record, host);
    } else {
      const a = prior.association;
      if (
        !a ||
        a.manuallyEdited ||
        a.printableIds ||
        a.measurements.plunger ||
        a.measurements.travel !== undefined
      )
        throw new Error(
          "Remove the constraint before editing a linked cutout manually or fitting a button.",
        );
      const nominal = functionalFeatures(record.preset).find((f) => f.id === a.featureId);
      const connector = {
        ...(nominal ?? {
          id: a.featureId,
          name: a.featureId,
          type: "port" as const,
          confidence: "user-measured" as const,
        }),
        ...a.axes,
      };
      // Visibility affects presentation, not the mechanical link.
      const { opening } = componentOpening(
        { ...record, visible: true },
        host,
        connector,
        a.measurements,
      );
      feature.definition = { ...opening, name: prior.name };
    }
    refitted.push(feature.sourceIds[0]);
  }
  return {
    record,
    changed: JSON.stringify(current) !== JSON.stringify(record),
    report: {
      constraints,
      refitted,
      envelope: { ...envelope, baseClearanceMm: margins },
      previous: componentEnvelope(current, base),
      rotationYDegrees: record.rotation[1],
      nominalWallMm: parameters.wallThicknessMm,
    },
  };
}

/** The board, cavity and associative sources belong to one parametric edit.
 * Keep independent references and unrelated machining operations editable. */
export function constrainedSource(editor: IndependentLayers, id: string) {
  for (const layer of editor.project.layerStack.layers) {
    const intent = layer.assemblyPart?.enclosure;
    const rules = intent?.constraints;
    if (!rules) continue;
    if (layer.id === id) return "base";
    if (layer.booleanModifiers?.[0]?.sourceId === id) return "cavity";
    if (
      intent?.features?.some(
        (f) =>
          f.definition.association?.componentId === rules.componentId && f.sourceIds.includes(id),
      )
    )
      return "linked";
  }
  return null;
}

/** Standalone reference edits cannot atomically rebuild cutters or posts.
 * Presentation-only changes remain available without unlocking the board. */
export function checkComponentConstraints(
  editor: IndependentLayers,
  records: ComponentReference[],
) {
  for (const layer of editor.project.layerStack.layers) {
    const rules = layer.assemblyPart?.enclosure?.constraints;
    if (!rules) continue;
    const before = editor.display.components.find((r) => r.id === rules.componentId);
    const after = records.find((r) => r.id === rules.componentId);
    if (
      !before ||
      !after ||
      (
        [
          "hostId",
          "positionMm",
          "rotation",
          "gapMm",
          "scale",
          "preset",
          "dimensions",
          "holes",
        ] as const
      ).some((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]))
    )
      throw new Error(
        "Use the board constraints to change placement or release them before editing or deleting this board.",
      );
  }
}
