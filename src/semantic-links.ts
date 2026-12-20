import type { OpeningAssociation } from "./component-opening-association";
import { componentOpening, type OpeningPiece, openingIsStale } from "./component-openings";
import {
  type ComponentReference,
  componentHoles,
  functionalFeatures,
} from "./component-references";
import { mountingIsStale } from "./component-view";
import { type EnclosureFeature, featurePlan, featureWorldPose } from "./enclosure-features";
import type { IndependentLayers } from "./independent-layers";
import type { SdfLayer } from "./layers";
import type { PrimitiveSource } from "./parametric-primitive";
import { transformMatrix, type Vec3 } from "./transform";

export type FeatureLinkState = {
  status: "current" | "stale" | "unlinked" | "missing" | "manual";
  reasons: string[];
  sources: { id: string; current: boolean; reasons: string[] }[];
  printableIds?: string[];
};

const eps = 1e-6;

// Compare the dimensions that actually define the field. A frustum's two
// endpoint diameters can differ from its stored nominal cylinder diameter.
function profile(source: PrimitiveSource) {
  switch (source.kind) {
    case "box":
      return [source.width, source.height, source.depth, source.cornerRadius ?? 0];
    case "tapered-box":
      return [
        source.bottomWidth,
        source.bottomDepth,
        source.topWidth,
        source.topDepth,
        source.height,
      ];
    case "cylinder":
      return [
        source.topDiameter ?? source.diameter,
        source.bottomDiameter ?? source.diameter,
        source.height,
      ];
    default:
      return [];
  }
}

function geometryChanges(
  node: SdfLayer,
  def: OpeningPiece,
  base: SdfLayer,
  mm: number,
  label: string,
) {
  const reasons: string[] = [];
  if (node.array?.enabled) reasons.push(`${label} is arrayed.`);
  if (node.primitive?.kind !== def.source.kind) reasons.push(`${label} primitive changed.`);
  else {
    const dimensions = profile(node.primitive);
    if (profile(def.source).some((n, k) => Math.abs(n - dimensions[k] * mm) > eps))
      reasons.push(`${label} dimensions changed.`);
  }
  // Compare world matrices so equivalent Euler rotations remain current.
  const expected = transformMatrix(featureWorldPose(def, base.transform, mm));
  const actual = transformMatrix({
    ...node.transform,
    position: node.transform.position.map((n) => n * mm) as Vec3,
  });
  if (actual.elements.some((v, k) => Math.abs(v - expected.elements[k]) > eps))
    reasons.push(`${label} pose changed.`);
  return reasons;
}

// Only a complete, independently printable pair can claim button roles.
// A real pair may still need refitting after a pose or source edit.
function buttonParts(
  editor: IndependentLayers,
  base: SdfLayer,
  board: ComponentReference,
  attachmentId: string,
  link: OpeningAssociation,
  stale: string[],
  missing: string[],
): string[] | undefined {
  const ids = link.printableIds;
  const specification = link.measurements.plunger;
  if (!ids && !specification) return;
  if (!ids) {
    missing.push("Printable button IDs are missing.");
    return;
  }
  const feature = functionalFeatures(board.preset).find((f) => f.id === link.featureId);
  if (
    !specification ||
    feature?.type !== "button" ||
    ids.length !== (specification.retainer ? 4 : 2) ||
    new Set(ids).size !== ids.length
  ) {
    stale.push("Invalid printable button association.");
    return;
  }
  const stack = editor.project.layerStack;
  const layers = ids
    .map((id) => stack.layers.find((l) => l.id === id))
    .filter((l): l is SdfLayer => l !== undefined);
  if (layers.length !== ids.length) {
    missing.push("Linked printable button part is missing.");
    return;
  }
  // IDs for another feature must never reclassify its layers as this button.
  const owners = stack.layers.flatMap((l) =>
    (l.assemblyPart?.enclosure?.features ?? []).filter(
      ({ definition: d }) =>
        d.kind === "cutout" &&
        Array.isArray(d.association?.printableIds) &&
        d.association.printableIds.some((id) => ids.includes(id)),
    ),
  );
  const owner = owners[0];
  const saved = owner?.definition.kind === "cutout" ? owner.definition.association : undefined;
  if (
    owners.length !== 1 ||
    owner.sourceIds[0] !== attachmentId ||
    saved?.componentId !== board.id ||
    saved.featureId !== link.featureId ||
    saved.printableIds?.length !== ids.length ||
    ids.some((id, i) => saved.printableIds?.[i] !== id) ||
    stack.hierarchy.parent(attachmentId) !== base.id
  ) {
    stale.push("Printable button parts do not belong to this opening.");
    return;
  }
  for (let i = 0; i < ids.length; i += 2) {
    const root = layers[i],
      child = layers[i + 1];
    const modifier = root.booleanModifiers?.[0];
    if (
      !root.assemblyPart ||
      root.assemblyPart.enclosure ||
      child.assemblyPart ||
      root.primitive?.kind !== "cylinder" ||
      child.primitive?.kind !== "cylinder" ||
      root.booleanModifiers?.length !== 1 ||
      modifier?.sourceId !== child.id ||
      modifier.operation !== (i === 0 ? "union" : "difference") ||
      stack.hierarchy.parent(child.id) !== root.id
    ) {
      stale.push("Printable button part, parent or Boolean operation changed.");
      return;
    }
    if (!modifier.enabled) stale.push(`Button ${modifier.operation} is disabled.`);
  }
  try {
    const { plunger } = componentOpening(
      { ...board, visible: true },
      base,
      { ...feature, ...link.axes },
      link.measurements,
    );
    if (!plunger) throw new Error("Missing printable plunger geometry.");
    const labels = ["Button plunger", "Button shaft", "Button retainer", "Retainer socket"];
    const mm = editor.display.precision.millimetresPerUnit;
    for (const [i, piece] of [...plunger.pieces, ...(plunger.retainer ?? [])].entries())
      stale.push(...geometryChanges(layers[i], piece, base, mm, labels[i]));
    return [...ids];
  } catch (error) {
    stale.push(error instanceof Error ? error.message : "Invalid printable button geometry.");
  }
}

/** The association compares the component with the saved feature. Each
 * source independently compares the generated layer with that saved plan. */
export function featureLinkState(
  editor: IndependentLayers,
  baseId: string,
  { definition: d, sourceIds }: EnclosureFeature,
): FeatureLinkState {
  const stack = editor.project.layerStack;
  const layer = (id: string) => stack.layers.find((node) => node.id === id);
  const base = layer(baseId);
  const intent = base?.assemblyPart?.enclosure;
  const missing: string[] = [];
  const stale: string[] = [];
  const manual = d.kind === "cutout" && d.association?.manuallyEdited;
  const link = d.association;
  let printableIds: string[] | undefined;
  let plan: ReturnType<typeof featurePlan> = [];
  if (!base || intent?.role !== "base") missing.push("Enclosure base is missing.");
  else {
    try {
      plan = featurePlan(intent.parameters, d);
      if (plan.length > sourceIds.length) missing.push("Generated source IDs are missing.");
      if (plan.length < sourceIds.length) stale.push("Unexpected generated sources.");
    } catch (error) {
      stale.push(error instanceof Error ? error.message : "Invalid feature plan.");
    }
  }
  if (link) {
    const board = editor.display.components.find((r) => r.id === link.componentId);
    if (link.partId !== baseId) {
      if (!layer(link.partId)) missing.push("Linked host is missing.");
      else stale.push("Association points to another host.");
    }
    if (!board) missing.push("Linked component is missing.");
    else if (board.hostId !== baseId) stale.push("Component detached from this base.");
    else if (base && plan.length && link.partId === baseId) {
      if (d.kind === "mounting") {
        if (componentHoles(board).length !== d.centresMm.length)
          stale.push("PCB mounting hole count changed.");
        else if (mountingIsStale(d, board, base))
          stale.push("PCB mounting hole positions or board placement changed.");
      } else if (d.association) {
        const a = d.association;
        // Custom measured ports have no entry in the component catalogue.
        if (a.manufacturer) {
          const preset = functionalFeatures(board.preset).find((f) => f.id === a.featureId);
          if (!preset) missing.push("Linked connector feature is missing.");
          else if (preset.measurements?.model !== a.manufacturer.model)
            stale.push("The linked connector belongs to another component model.");
        }
        if (openingIsStale({ ...a, manuallyEdited: undefined }, board, base))
          stale.push("The component or enclosure pose or dimensions changed.");
        printableIds = buttonParts(editor, base, board, sourceIds[0], a, stale, missing);
      }
    }
    if (d.kind === "cutout" && d.association) {
      if (!d.association.featureId?.trim()) missing.push("Connector feature ID is missing.");
    }
  }
  const mm = editor.display.precision.millimetresPerUnit;
  const sources = sourceIds.map((id, i) => {
    const reasons: string[] = [];
    const node = layer(id);
    const def = plan[i];
    if (!node) {
      missing.push("Generated source is missing.");
      reasons.push("Source layer is missing.");
    } else if (!def || !base) reasons.push("No matching source plan.");
    else {
      if (stack.hierarchy.parent(id) !== baseId) reasons.push("Source detached from its base.");
      // Bores cut their own posts, which are then joined to the base.
      const host = def.target === "base" ? base : layer(sourceIds[def.target]);
      const matches = host?.booleanModifiers?.filter(
        (m) => m.sourceId === id && m.operation === def.operation,
      );
      if (!matches?.length) reasons.push("Required Boolean operation is missing or changed.");
      else if (!matches.some((m) => m.enabled)) reasons.push("Boolean operation is disabled.");
      reasons.push(...geometryChanges(node, def, base, mm, "Source"));
    }
    stale.push(...reasons);
    return { id, current: !reasons.length, reasons };
  });
  const reasons = new Set([...missing, ...stale]);
  if (manual) reasons.add("Opening was manually edited.");
  if (!link) reasons.add("No component association.");
  const status = missing.length
    ? "missing"
    : stale.length
      ? "stale"
      : manual
        ? "manual"
        : link
          ? "current"
          : "unlinked";
  return { status, reasons: [...reasons], sources, ...(printableIds && { printableIds }) };
}
