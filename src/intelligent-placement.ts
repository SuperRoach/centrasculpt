import { z } from "zod";
import { checkComponentConstraints } from "./component-constraints";
import {
  COMPONENT_LIMIT,
  type ComponentReference,
  validateComponents,
} from "./component-references";
import { componentEnvelope, componentSurfaceMm } from "./component-view";
import { reservedLidDepthMm } from "./enclosure-features";
import type { IndependentLayers } from "./independent-layers";
import type { SdfLayer } from "./layers";
import { evaluateMeshScope, measuredMeshBounds } from "./mesh-inspection";
import type {
  BatchOptions,
  BatchReport,
  ErrorCode,
  ModellingAPI,
  ModellingResult,
  ModellingStep,
} from "./modelling-api";
import { layerCapacity, MAX_PROJECT_LAYERS } from "./project";
import type { Vec3 } from "./transform";

const id = z.string().min(1).max(128);
const axis = z.enum(["x", "y", "z"]);
const anchor = z.enum(["min", "centre", "max"]);
const target = { componentId: id, targetId: id.optional() };
const requestSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("centre"),
    ...target,
    axes: z.array(axis).min(1).max(3).optional(),
  }),
  z.strictObject({
    type: z.literal("align"),
    ...target,
    axis,
    anchor,
    targetAnchor: anchor.optional(),
    offsetMm: z.number().min(-10000).max(10000).optional(),
  }),
  z.strictObject({
    type: z.literal("distribute"),
    kind: z.enum(["component", "object"]),
    ids: z.array(id).min(2).max(MAX_PROJECT_LAYERS),
    axis,
    intervalMm: z.number().positive().max(10000),
  }),
]);
export type PlacementRequest = z.infer<typeof requestSchema>;
type Distribution = Extract<PlacementRequest, { type: "distribute" }>;
type Bounds = { minMm: Vec3; maxMm: Vec3 };
type Position = Bounds & {
  positionMm: Vec3;
  centreMm: Vec3;
  gapMm?: number;
  baseClearanceMm?: { wall: number; floor: number; lidRegion: number };
};
export type PlacementReport = {
  units: "mm";
  frame: "world" | "host";
  hostId: string | null;
  basis: "component_envelope" | "evaluated_mesh";
  moves: { id: string; before: Position; after: Position; deltaMm: Vec3 }[];
  warnings: string[];
};
type Result = ModellingResult<BatchReport & { placement: PlacementReport }>;

class PlacementError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
  }
}
function at(bounds: Bounds, i: number, edge: z.infer<typeof anchor>) {
  if (edge === "min") return bounds.minMm[i];
  if (edge === "max") return bounds.maxMm[i];
  return (bounds.minMm[i] + bounds.maxMm[i]) / 2;
}
function position({ minMm, maxMm }: Bounds, positionMm: Vec3, gapMm?: number): Position {
  const centreMm = minMm.map((v, i) => (v + maxMm[i]) / 2) as Vec3;
  return { minMm, maxMm, positionMm, centreMm, ...(gapMm === undefined ? {} : { gapMm }) };
}
function targetBounds(host?: SdfLayer): Bounds {
  const intent = host?.assemblyPart?.enclosure;
  if (!host || !intent) return { minMm: [0, 0, 0], maxMm: [0, 0, 0] };
  const p = intent.parameters;
  const x = p.innerWidthMm / 2,
    z = p.innerDepthMm / 2;
  const y = componentSurfaceMm(host);
  const height = p.innerHeightMm - reservedLidDepthMm(p);
  const floor = intent.role === "base" ? y : y - height;
  return { minMm: [-x, floor, -z], maxMm: [x, floor + height, z] };
}

/** Keep the first centre fixed. Never sort by current position or selection order. */
function distribute(request: Distribution, first: Position, item: Position, index: number) {
  const i = "xyz".indexOf(request.axis);
  const delta: Vec3 = [0, 0, 0];
  delta[i] = first.centreMm[i] + request.intervalMm * index - item.centreMm[i];
  return delta;
}
function translate(v: Vec3, delta: Vec3) {
  return v.map((x, i) => x + delta[i]) as Vec3;
}

function componentPlan(editor: IndependentLayers, request: PlacementRequest) {
  const ids = request.type === "distribute" ? request.ids : [request.componentId];
  if (ids.length > COMPONENT_LIMIT)
    throw new PlacementError("invalid_input", "Too many component references.");
  const records = editor.display.components;
  const find = (id: string) => {
    const record = records.find((r) => r.id === id);
    if (!record) throw new PlacementError("not_found", "Unknown component reference.");
    if (!record.visible) throw new PlacementError("permission_denied", "Show the component first.");
    return record;
  };
  const selected = ids.map(find);
  const { hostId } = selected[0];
  const host = editor.project.layerStack.layers.find((l) => l.id === hostId);
  if (hostId && !host?.assemblyPart?.enclosure)
    throw new PlacementError("not_found", "The enclosure host is missing.");
  if (host && !host.editable)
    throw new PlacementError("permission_denied", "The enclosure is hidden or locked.");
  if (host?.transform.scale.some((v) => Math.abs(v - 1) > 1e-8))
    throw new PlacementError("unsupported", "Restore the enclosure to full scale first.");
  const cavity = targetBounds(host);
  const measure = (record: ComponentReference) => {
    if (record.hostId !== hostId)
      throw new PlacementError("invalid_input", "Choose components in the same coordinate frame.");
    const bounds = componentEnvelope(record, host);
    const pose = position(bounds, bounds.positionMm, record.gapMm);
    if (bounds.baseClearanceMm) pose.baseClearanceMm = bounds.baseClearanceMm;
    return pose;
  };

  const before = selected.map(measure);
  const deltas: Vec3[] = [];
  if (request.type === "distribute") {
    for (const [index, item] of before.entries())
      deltas.push(distribute(request, before[0], item, index));
  } else {
    if (request.componentId === request.targetId)
      throw new PlacementError("invalid_input", "Choose a different target.");
    const goal =
      request.targetId && request.targetId !== hostId ? measure(find(request.targetId)) : cavity;
    const delta: Vec3 = [0, 0, 0];
    if (request.type === "centre") {
      const axes = request.axes ?? ["x", "z"];
      if (new Set(axes).size !== axes.length)
        throw new PlacementError("invalid_input", "Choose each axis once.");
      for (const axis of axes) {
        const i = "xyz".indexOf(axis);
        delta[i] = at(goal, i, "centre") - before[0].centreMm[i];
      }
    } else {
      const i = "xyz".indexOf(request.axis);
      delta[i] =
        at(goal, i, request.targetAnchor ?? request.anchor) +
        (request.offsetMm ?? 0) -
        at(before[0], i, request.anchor);
    }
    deltas.push(delta);
  }

  const updated = new Map<string, ComponentReference>();
  const warnings: string[] = [];
  const moves = selected.map((record, index) => {
    const deltaMm = deltas[index].map((v) => (Math.abs(v) < 1e-9 ? 0 : v)) as Vec3;
    const next = { ...record, positionMm: translate(record.positionMm, deltaMm) };
    if (record.gapMm !== undefined) {
      // The snap gap controls displayed Y. Keep the free-placement Y for later unsnapping.
      next.positionMm[1] = record.positionMm[1];
      const sign = host?.assemblyPart?.enclosure?.role === "lid" ? -1 : 1;
      const gap = record.gapMm + sign * deltaMm[1];
      if (gap < -1e-9 || gap > 1000)
        throw new PlacementError("invalid_input", "The resulting snap gap must be 0–1000 mm.");
      next.gapMm = Math.max(0, gap);
    }
    if (deltaMm.some(Boolean)) {
      updated.set(record.id, next);
      if (
        host?.assemblyPart?.enclosure?.features?.some(
          (f) => f.definition.association?.componentId === record.id,
        )
      )
        warnings.push(
          `Check and refit linked features for component ${record.id} after moving it.`,
        );
    }
    const after = measure(next);
    if (after.baseClearanceMm && Math.min(...Object.values(after.baseClearanceMm)) < -1e-6)
      warnings.push(
        `The envelope of ${record.id} crosses a wall, the floor or the reserved lid region.`,
      );
    return { id: record.id, before: before[index], after, deltaMm };
  });
  const placement: PlacementReport = {
    units: "mm",
    frame: hostId ? "host" : "world",
    hostId: hostId ?? null,
    basis: "component_envelope",
    moves,
    warnings,
  };
  return {
    placement,
    modified: [...updated.keys()],
    records: validateComponents(records.map((r) => updated.get(r.id) ?? r)),
  };
}

async function objectPlan(editor: IndependentLayers, request: Distribution, options: BatchOptions) {
  const stack = editor.project.layerStack;
  const hierarchy = stack.hierarchy;
  const mm = editor.display.precision.millimetresPerUnit;
  const ready = () => editor.recoveryReady && editor.modellingRevision === options.expectedRevision;
  const nodes = request.ids.map((id) => {
    const node = [...stack.layers, ...hierarchy.groups].find((item) => item.id === id);
    if (!node) throw new PlacementError("not_found", "Unknown modelling object.");
    if (!node.editable)
      throw new PlacementError("permission_denied", "An object or ancestor is hidden or locked.");
    const members = new Set([id, ...hierarchy.descendants(id)]);
    if (request.ids.some((other) => other !== id && members.has(other)))
      throw new PlacementError(
        "invalid_input",
        "Select independent objects. A parent already includes its descendants.",
      );
    // A fixed world pivot or a cutter left behind changes the shape during translation.
    for (const layer of stack.layers) {
      if (members.has(layer.id) && layer.array?.enabled && layer.array.kind === "radial")
        throw new PlacementError("unsupported", "Radial arrays have a fixed world pivot.");
      if (
        layer.booleanModifiers?.some(
          (m) => m.enabled && members.has(m.sourceId) !== members.has(layer.id),
        )
      )
        throw new PlacementError(
          "unsupported",
          "Group the object and its live Boolean operands first.",
        );
    }
    return node;
  });

  const moves: PlacementReport["moves"] = [];
  const steps: ModellingStep[] = [];
  for (const [index, node] of nodes.entries()) {
    const { id, transform } = node;
    const scope = await evaluateMeshScope(
      editor,
      { objectId: id },
      options.signal,
      ready,
      options.onStageProgress,
    );
    try {
      const bounds = await measuredMeshBounds(scope.sources, mm, options.signal, ready);
      if (!bounds.min || !bounds.max)
        throw new PlacementError("invalid_input", "Choose objects with visible geometry.");
      const before = position(
        { minMm: bounds.min as Vec3, maxMm: bounds.max as Vec3 },
        transform.position.map((v) => v * mm) as Vec3,
      );
      const deltaMm = distribute(request, moves[0]?.before ?? before, before, index);
      const after = position(
        {
          minMm: translate(before.minMm, deltaMm),
          maxMm: translate(before.maxMm, deltaMm),
        },
        translate(before.positionMm, deltaMm),
      );
      moves.push({ id, before, after, deltaMm });
      if (index > 0)
        steps.push({
          command: {
            type: "object.transform",
            unit: "mm",
            id,
            transform: { ...transform, position: after.positionMm },
          },
        });
    } finally {
      scope.dispose();
    }
  }
  const placement: PlacementReport = {
    units: "mm",
    frame: "world",
    hostId: null,
    basis: "evaluated_mesh",
    moves,
    warnings: ["Centres use evaluated mesh bounds. Sampling can affect fine geometry."],
  };
  return { placement, steps };
}

/** Preview and apply use the same revision-bound measurements and native history paths. */
export async function place(
  editor: IndependentLayers,
  api: ModellingAPI,
  request: PlacementRequest,
  input: BatchOptions,
  canEdit: () => boolean,
): Promise<Result> {
  // Preserve the requested preview mode and revision through asynchronous mesh measurements.
  const options = { ...input };
  const fail = (code: ErrorCode, message: string): Result => ({
    ok: false,
    revision: api.revision,
    error: { code, message },
  });
  try {
    if (!canEdit()) return fail("permission_denied", "Editing is not permitted.");
    if (!editor.recoveryReady || editor.modellingBusy)
      return fail("busy", "Finish the current operation.");
    if (api.revision !== options.expectedRevision)
      return fail("revision_conflict", "Scene changed.");
    if (options.signal?.aborted) return fail("cancelled", "Placement cancelled.");
    const mm = editor.display.precision.millimetresPerUnit;
    if (!Number.isFinite(mm) || mm <= 0)
      return fail("invalid_input", "Set a positive physical scale.");
    const parsed = requestSchema.safeParse(request);
    if (!parsed.success) return fail("invalid_input", parsed.error.issues[0].message);
    const plan = parsed.data;
    if (plan.type === "distribute") {
      if (new Set(plan.ids).size !== plan.ids.length)
        return fail("invalid_input", "Choose each object once.");
      if (plan.kind === "object") {
        const { steps, placement } = await objectPlan(editor, plan, options);
        const result = await api.batch(steps, { ...options, preserveSelection: true });
        return result.ok ? { ...result, value: { ...result.value, placement } } : result;
      }
    }

    const { records, placement, modified } = componentPlan(editor, plan);
    checkComponentConstraints(editor, records);
    const value: BatchReport & { placement: PlacementReport } = {
      placement,
      dryRun: !!options.dryRun,
      results: modified.map((id) => ({ id })),
      aliases: {},
      objects: [],
      changes: { created: [], modified, deleted: [] },
      limits: { commands: 1, ...layerCapacity(editor.project.layerStack.layers), memoryBytes: 0 },
      geometryValidation: "source_caches_only",
      limitations: [
        "Reference bounds include preset housings and exclude custom keep-outs. Check fit separately.",
        ...placement.warnings,
      ],
    };
    if (!options.dryRun && modified.length) editor.replaceComponentReferences(records);
    return { ok: true, revision: api.revision, value };
  } catch (e) {
    if (options.signal?.aborted) return fail("cancelled", "Placement cancelled.");
    if (api.revision !== options.expectedRevision)
      return fail("revision_conflict", "Scene changed.");
    if (!editor.recoveryReady) return fail("busy", "Finish the current operation.");
    return fail(
      e instanceof PlacementError ? e.code : "invalid_input",
      e instanceof Error ? e.message : String(e),
    );
  }
}
