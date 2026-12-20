import { Vector3 } from "three";
import { recordAgentPerformance } from "./agent-performance";
import { partMembers, partSources } from "./assembly";
import {
  type ComponentConstraints,
  type ConstraintRecipe,
  constraintRecipeSchema,
  constraintSchema,
  solveConstraints,
} from "./component-constraints";
import type { Plunger } from "./component-openings";
import { prepareComposite } from "./compositor";
import {
  type EnclosureFeature,
  type EnclosureFeatureChange,
  enclosureAnchors,
  type FeatureDefinition,
  featurePlan,
  featureWorldPose,
  type MountingDefinition,
  type OpeningEdit,
  planOpeningEdit,
  roundedWallClearance,
  validateFeature,
  validateFeatureLinks,
  validateFeatures,
} from "./enclosure-features";
import type { IndependentLayers } from "./independent-layers";
import type { BaseAttachment, BatchOptions, ModellingAPI, ModellingStep } from "./modelling-api";
import { type PrimitiveSource, primitiveDimensions } from "./parametric-primitive";
import { detailAxis } from "./sculpt-detail";
import { identityTransform, transformMatrix, type Vec3 } from "./transform";

export type EnclosureParameters = {
  units: "mm";
  name: string;
  innerWidthMm: number;
  innerDepthMm: number;
  /** Floor top to open rim. The inserted lip occupies the top lipDepthMm. */
  innerHeightMm: number;
  wallThicknessMm: number;
  floorThicknessMm: number;
  /** Outer vertical-corner radius; horizontal rim/floor edges stay square. */
  cornerRadiusMm: number;
  lid: {
    type: "friction-fit" | "slide-on";
    clearanceMm: number;
    lipDepthMm: number;
    thicknessMm: number;
    retentionBumps?: boolean;
  };
};
export type EnclosureIntent = {
  role: "base" | "lid";
  parameters: EnclosureParameters;
  features?: EnclosureFeature[];
  constraints?: ComponentConstraints;
};
export const DEFAULT_ENCLOSURE: EnclosureParameters = {
  units: "mm",
  name: "Enclosure",
  innerWidthMm: 24,
  innerDepthMm: 20,
  innerHeightMm: 14,
  wallThicknessMm: 3,
  floorThicknessMm: 3,
  cornerRadiusMm: 4,
  lid: { type: "friction-fit", clearanceMm: 0.05, lipDepthMm: 4, thicknessMm: 3 },
};
const retentionBumpKeys = ["leftBump", "rightBump"] as const;
const record = (v: unknown, keys: string[]) => {
  if (
    !v ||
    typeof v !== "object" ||
    Array.isArray(v) ||
    Object.keys(v).some((k) => !keys.includes(k))
  )
    throw new Error("Unsupported enclosure parameters.");
  return v as Record<string, unknown>;
};
export function validateEnclosure(value: unknown): EnclosureParameters {
  const p = record(value, [
    "units",
    "name",
    "innerWidthMm",
    "innerDepthMm",
    "innerHeightMm",
    "wallThicknessMm",
    "floorThicknessMm",
    "cornerRadiusMm",
    "lid",
  ]);
  const lid = record(p.lid, ["type", "clearanceMm", "lipDepthMm", "thicknessMm", "retentionBumps"]);
  if (
    p.units !== "mm" ||
    typeof p.name !== "string" ||
    !p.name.trim() ||
    p.name.length > 90 ||
    (lid.type !== "friction-fit" && lid.type !== "slide-on")
  )
    throw new Error("Use mm, a 1–90 character name and a supported lid style.");
  if (
    lid.retentionBumps !== undefined &&
    (typeof lid.retentionBumps !== "boolean" || (lid.retentionBumps && lid.type !== "slide-on"))
  )
    throw new Error("Retention bumps are available for slide-on lids.");
  for (const [key, n] of [...Object.entries(p), ...Object.entries(lid)]) {
    if (["units", "name", "lid", "type", "retentionBumps"].includes(key)) continue;
    if (
      typeof n !== "number" ||
      !Number.isFinite(n) ||
      n < (key === "cornerRadiusMm" ? 0 : 0.05) ||
      n > 1000
    )
      throw new Error(
        `${key} must be finite, positive and within 0.05–1000 mm (radius may be zero).`,
      );
  }
  for (const key of [
    "innerWidthMm",
    "innerDepthMm",
    "innerHeightMm",
    "wallThicknessMm",
    "floorThicknessMm",
    "cornerRadiusMm",
  ])
    if (!(key in p)) throw new Error(`Missing ${key}.`);
  for (const key of ["clearanceMm", "lipDepthMm", "thicknessMm"])
    if (!(key in lid)) throw new Error(`Missing lid ${key}.`);
  const q = p as unknown as EnclosureParameters;
  const {
    innerWidthMm: w,
    innerDepthMm: d,
    innerHeightMm: h,
    wallThicknessMm: t,
    cornerRadiusMm: r,
  } = q;
  if (r > Math.min(w + 2 * t, d + 2 * t) / 2 || (r !== 0 && r < t + q.lid.clearanceMm))
    throw new Error(
      "Outer radius must be zero or at least wall + clearance, and at most half the outer width/depth.",
    );
  if (
    q.lid.clearanceMm > t / 2 ||
    Math.min(w, d) - 2 * q.lid.clearanceMm <= 2 * t ||
    (q.lid.type === "friction-fit" && q.lid.lipDepthMm >= h)
  )
    throw new Error(
      "Clearance must be at most half the wall; the lip ring must have an opening and stop above the floor.",
    );
  if (
    q.lid.type === "slide-on" &&
    (r !== 0 ||
      q.lid.clearanceMm >= t / 2 ||
      q.lid.thicknessMm + 2 * q.lid.clearanceMm + t / 2 >= h)
  )
    throw new Error(
      "Slide-on lids require square corners, clearance below half the wall thickness and enough height for the rail channel.",
    );
  if (q.lid.retentionBumps && t <= 0.2)
    throw new Error("Retention bumps require rail walls thicker than 0.2 mm.");
  // Reconstruct explicitly: no cyclic/unbounded extension data can enter native metadata.
  return {
    units: "mm",
    name: q.name.trim(),
    innerWidthMm: w,
    innerDepthMm: d,
    innerHeightMm: h,
    wallThicknessMm: t,
    floorThicknessMm: q.floorThicknessMm,
    cornerRadiusMm: r,
    lid: {
      type: q.lid.type,
      clearanceMm: q.lid.clearanceMm,
      lipDepthMm: q.lid.lipDepthMm,
      thicknessMm: q.lid.thicknessMm,
      ...(q.lid.retentionBumps ? { retentionBumps: true } : {}),
    },
  };
}
export function validateEnclosureIntent(value: unknown): EnclosureIntent {
  const p = record(value, ["role", "parameters", "features", "constraints"]);
  if (p.role !== "base" && p.role !== "lid") throw new Error("Invalid enclosure part role.");
  if ((p.features !== undefined || p.constraints !== undefined) && p.role !== "base")
    throw new Error("Attachments belong to the base part.");
  const parameters = validateEnclosure(p.parameters);
  const constraints =
    p.constraints === undefined ? undefined : constraintSchema.parse(p.constraints);
  if (constraints && parameters.wallThicknessMm < constraints.minWallMm)
    throw new Error("Enclosure wall is below the saved minimum.");
  return {
    role: p.role,
    parameters,
    ...(constraints && { constraints }),
    ...(p.features === undefined ? {} : { features: validateFeatures(p.features) }),
  };
}
export function enclosurePlan(value: unknown) {
  const p = validateEnclosure(value),
    w = p.innerWidthMm,
    d = p.innerDepthMm,
    h = p.innerHeightMm,
    wall = p.wallThicknessMm,
    floor = p.floorThicknessMm,
    radius = p.cornerRadiusMm,
    clearance = p.lid.clearanceMm,
    thickness = p.lid.thicknessMm,
    lip = p.lid.lipDepthMm,
    baseHeight = h + floor,
    sliding = p.lid.type === "slide-on",
    extra = Math.max(wall, thickness, sliding ? 0 : lip),
    railTop = baseHeight / 2 - wall / 2,
    lidY = railTop - clearance - thickness / 2,
    slotFront = d / 2 + wall + extra,
    slotBack = -d / 2 - clearance,
    lidDepth = d + wall,
    overlap = Math.min(thickness, wall) / 2,
    innerRadius = Math.max(0, radius - wall),
    lipRadius = Math.max(0, innerRadius - clearance);
  const box = (
    width: number,
    height: number,
    depth: number,
    cornerRadius: number,
  ): PrimitiveSource => ({ kind: "box", width, height, depth, cornerRadius });
  // Narrow the slot as it rises so each printed layer supports the next.
  // Carry the cut through the rim to avoid bridging across the front entry.
  const slotBottom = railTop - thickness - 2 * clearance;
  const slotTop = baseHeight / 2 + 0.05;
  const slope = Math.min(1, wall / (2 * (thickness + 2 * clearance)));
  const slotWidthAt = (y: number) => w + wall - 2 * slope * (y - slotBottom);
  const taperedBox = (
    bottomWidth: number,
    topWidth: number,
    height: number,
    depth: number,
  ): PrimitiveSource => ({
    kind: "tapered-box",
    bottomWidth,
    topWidth,
    height,
    bottomDepth: depth,
    topDepth: depth,
  });
  const bumpHeight = Math.min(thickness * 0.8, 0.5);
  const bumpWidth = clearance + 0.6;
  const bumpLength = Math.min(2, d / 3);
  const bump = (side: number) => ({
    source: box(bumpWidth, bumpHeight, bumpLength, Math.min(bumpWidth / 2, bumpLength / 2)),
    x: side * (slotWidthAt(lidY + bumpHeight / 2) / 2 + 0.1 - bumpWidth / 2),
    y: lidY,
    z: d / 2 + wall - bumpLength / 2 - 0.25,
  });
  return {
    parameters: p,
    outerDimensionsMm: [w + 2 * wall, baseHeight, d + 2 * wall] as Vec3,
    usableHeightUnderLipMm: h - (sliding ? wall / 2 + clearance + thickness : lip),
    nominalWallMm: wall,
    nominalFloorMm: floor,
    mating: {
      radialClearanceMm: clearance,
      rimYmm: baseHeight / 2,
      lipBottomYmm: sliding ? lidY - thickness / 2 : baseHeight / 2 - lip,
      undercut: sliding,
    },
    sources: {
      base: { source: box(w + 2 * wall, baseHeight, d + 2 * wall, radius), y: 0 },
      cavity: { source: box(w, h + extra, d, innerRadius), y: (floor + extra) / 2 },
      ...(sliding
        ? {
            railSlot: {
              source: taperedBox(
                w + wall,
                slotWidthAt(slotTop),
                slotTop - slotBottom,
                slotFront - slotBack,
              ),
              y: (slotTop + slotBottom) / 2,
              z: (slotFront + slotBack) / 2,
            },
          }
        : {}),
      lid: sliding
        ? {
            source: taperedBox(
              slotWidthAt(lidY - thickness / 2) - 2 * clearance,
              slotWidthAt(lidY + thickness / 2) - 2 * clearance,
              thickness,
              lidDepth,
            ),
            y: lidY,
            z: wall / 2,
          }
        : {
            source: box(w + 2 * wall, thickness, d + 2 * wall, radius),
            y: baseHeight / 2 + thickness / 2,
          },
      lip: sliding
        ? {
            source: box(Math.min(w / 2, 16), thickness, 2 * wall, 0),
            y: lidY,
            z: d / 2 + wall,
          }
        : {
            source: box(w - 2 * clearance, lip + overlap, d - 2 * clearance, lipRadius),
            y: baseHeight / 2 - (lip - overlap) / 2,
          },
      ...(p.lid.retentionBumps ? { leftBump: bump(-1), rightBump: bump(1) } : {}),
      lipCavity: sliding
        ? {
            // Recess the underside of the overhang for a fingertip.
            source: box(w, thickness, wall, 0),
            y: lidY - (thickness * 2) / 3,
            z: d / 2 + wall * 2,
          }
        : {
            source: box(
              w - 2 * clearance - 2 * wall,
              lip + overlap + 2 * extra,
              d - 2 * clearance - 2 * wall,
              Math.max(0, lipRadius - wall),
            ),
            y: baseHeight / 2 - (lip - overlap) / 2,
          },
    },
    warnings: [
      "Nominal analytical dimensions; sampled meshes can lose thin walls or gaps. Export can refuse insufficient resolution.",
      "Clearance is per side. Printer, material, shrinkage and physical friction are unknown; print a tolerance coupon.",
      sliding
        ? "The lid slides out through the front rail opening. Allow room in front of the enclosure."
        : "Lip occupies the upper cavity; no snap undercut, seal, board mounting or screw fasteners.",
    ],
  };
}
export class EnclosureRecipes {
  constructor(
    private readonly api: ModellingAPI,
    private readonly layers: IndependentLayers,
  ) {}
  /** Cheap creation estimate. Updates reuse existing IDs and need the exact dry run.
   * Pending display work never changes the authoritative recipe or blocks a proposal. */
  preflight(parameters?: EnclosureParameters, features: readonly FeatureDefinition[] = []) {
    const result = this.api.query({ type: "scene.summary" });
    if (!result.ok) throw new Error(result.error.message);
    const { capacity, reconstruction, millimetresPerModelUnit: mm, busy } = result.value;
    if (busy) throw new Error("Finish or cancel the current edit before previewing.");
    if (!Number.isFinite(mm) || mm <= 0)
      throw new Error("Set a positive physical scale in Precision before previewing.");
    const free = capacity.layerLimit - capacity.layers;
    if (features.length > 10)
      throw new Error("An enclosure supports at most ten feature definitions.");
    const plan = parameters ? enclosurePlan(parameters) : undefined;
    const required = plan
      ? Object.keys(plan.sources).length +
        features.reduce((n, f) => n + featurePlan(plan.parameters, f).length, 0)
      : undefined;
    if (required !== undefined && required > free)
      throw new Error(
        `This enclosure needs ${required} modelling slots. Only ${free} are free. Remove unused layers or start in a new project. Hiding layers keeps their slots.`,
      );
    return {
      revision: result.revision,
      free,
      required,
      millimetresPerModelUnit: mm,
      reconstruction,
      usableHeightMm: plan?.usableHeightUnderLipMm,
    };
  }
  inspect(baseId: string, lidId: string) {
    const stack = this.layers.project.layerStack,
      base = stack.get(baseId),
      lid = stack.get(lidId);
    if (this.layers.modellingBusy || !this.layers.recoveryReady) throw new Error("Editor is busy.");
    const b = base.assemblyPart?.enclosure,
      l = lid.assemblyPart?.enclosure;
    if (
      b?.role !== "base" ||
      l?.role !== "lid" ||
      JSON.stringify(b.parameters) !== JSON.stringify(l.parameters)
    )
      throw new Error("Choose matching enclosure base and lid parts.");
    const cavity = base.booleanModifiers,
      lip = lid.booleanModifiers;
    if (
      !cavity?.length ||
      cavity[0].operation !== "difference" ||
      !cavity[0].enabled ||
      !lip?.length ||
      lip[0].operation !== "union" ||
      !lip[0].enabled
    )
      throw new Error(
        "Enclosure Boolean structure changed; restore the first cavity and lip operations before resizing.",
      );
    const ring = stack.get(lip[0].sourceId),
      cut = ring.booleanModifiers;
    const bumpCount = b.parameters.lid.retentionBumps ? retentionBumpKeys.length : 0;
    if (
      cut?.length !== 1 + bumpCount ||
      cut[0].operation !== "difference" ||
      !cut[0].enabled ||
      cut.slice(1).some((modifier) => modifier.operation !== "union" || !modifier.enabled)
    )
      throw new Error("Lid lip or retention bump structure changed.");
    const cavityNode = stack.get(cavity[0].sourceId);
    const slot = cavityNode.booleanModifiers?.[0];
    const sliding = b.parameters.lid.type === "slide-on";
    if (
      sliding
        ? cavityNode.booleanModifiers?.length !== 1 || slot?.operation !== "union" || !slot.enabled
        : !!cavityNode.booleanModifiers?.length
    )
      throw new Error("Enclosure rail channel structure changed.");
    const ids = {
      base: baseId,
      cavity: cavity[0].sourceId,
      lid: lidId,
      lip: ring.id,
      lipCavity: cut[0].sourceId,
      ...(slot ? { railSlot: slot.sourceId } : {}),
      ...(bumpCount ? { leftBump: cut[1].sourceId, rightBump: cut[2].sourceId } : {}),
    };
    if (new Set(Object.values(ids)).size !== (sliding ? 6 : 5) + bumpCount)
      throw new Error("Enclosure sources must be independent.");
    for (const [role, id] of Object.entries(ids)) {
      const node = stack.get(id);
      const supportedPrimitive =
        (node.primitive?.kind === "box" && node.primitive.cornerRadius !== undefined) ||
        (sliding &&
          (role === "lid" || role === "railSlot") &&
          node.primitive?.kind === "tapered-box");
      if (
        !supportedPrimitive ||
        node.array ||
        (role !== "base" && role !== "lid" && node.assemblyPart)
      )
        throw new Error("Enclosure source changed type or was baked.");
      const parent = stack.hierarchy.parent(id);
      if (
        ((role === "cavity" || role === "railSlot") && parent !== baseId) ||
        (role !== "base" &&
          role !== "lid" &&
          role !== "cavity" &&
          role !== "railSlot" &&
          parent !== lidId)
      )
        throw new Error("Enclosure source membership changed.");
    }
    if (
      (ids.railSlot && stack.get(ids.railSlot).booleanModifiers?.length) ||
      retentionBumpKeys.some((key) => ids[key] && stack.get(ids[key]).booleanModifiers?.length) ||
      stack.get(ids.lipCavity).booleanModifiers?.length
    )
      throw new Error(
        "Enclosure cavity cutters changed; restore their operations before resizing.",
      );
    validateFeatureLinks(stack, baseId);
    const primaryIds = new Set(Object.values(ids));
    const additionalMemberIds = [
      ...partMembers(stack, baseId),
      ...partMembers(stack, lidId),
    ].filter((id) => !primaryIds.has(id));
    return {
      revision: this.api.revision,
      ids,
      additionalMemberIds,
      ...(b.constraints && { constraints: structuredClone(b.constraints) }),
      features: structuredClone(b.features ?? []),
      mountingClearances: (b.features ?? []).flatMap(({ definition, sourceIds }) => {
        if (definition.kind !== "mounting") return [];
        const wallClearancesMM = this.postWallClearance(baseId, ids.cavity, definition);
        return [
          {
            attachmentId: sourceIds[0],
            wallClearancesMM,
            minimumWallClearanceMM: wallClearancesMM ? Math.min(...wallClearancesMM) : null,
          },
        ];
      }),
      anchors: enclosureAnchors(b.parameters).map((anchor) => {
        const ownerId = anchor.id === "enclosure.lid.top" ? lidId : baseId;
        const matrix = transformMatrix(stack.get(ownerId).transform),
          mm = this.layers.display.precision.millimetresPerUnit;
        return {
          ...anchor,
          ownerId,
          units: "mm" as const,
          worldOriginMm: new Vector3(...anchor.originMm)
            .multiplyScalar(1 / mm)
            .applyMatrix4(matrix)
            .multiplyScalar(mm)
            .toArray(),
          worldNormal: new Vector3(...anchor.normal).transformDirection(matrix).toArray(),
          worldU: new Vector3(...anchor.u).transformDirection(matrix).toArray(),
          worldV: new Vector3(...anchor.v).transformDirection(matrix).toArray(),
        };
      }),
      additionalOperations: structuredClone({ base: cavity.slice(1), lid: lip.slice(1) }),
      ...enclosurePlan(b.parameters),
      accuracy: "analytical_intent_not_mesh_validation" as const,
    };
  }
  /** Verify the actual source graph before using exact nominal friction-fit dimensions. */
  nominalFit(first: string, second: string) {
    try {
      const stack = this.layers.project.layerStack;
      const baseId = stack.get(first).assemblyPart?.enclosure?.role === "base" ? first : second;
      const lidId = baseId === first ? second : first;
      const inspected = this.inspect(baseId, lidId);
      const { parameters, ids, features } = inspected;
      if (parameters.lid.type !== "friction-fit") return null;
      const base = stack.get(baseId),
        lid = stack.get(lidId);
      if (
        !base.visible ||
        !lid.visible ||
        base.operation !== "union" ||
        lid.operation !== "union" ||
        base.transform.scale.some((s) => Math.abs(s - 1) > 1e-8)
      )
        return null;
      const mm = this.layers.display.precision.millimetresPerUnit;
      const inverse = transformMatrix(base.transform).invert();
      const near = (a: number, b: number) => Math.abs(a - b) <= 1e-7 * Math.max(1, Math.abs(b));
      const expected = new Map<
        string,
        { source: PrimitiveSource; positionMm: Vec3; rotation: Vec3 }
      >();
      for (const [role, def] of Object.entries(inspected.sources)) {
        if (!def) continue;
        expected.set(ids[role as keyof typeof ids]!, {
          source: def.source,
          positionMm: [("x" in def ? def.x : 0) ?? 0, def.y, ("z" in def ? def.z : 0) ?? 0],
          rotation: [0, 0, 0],
        });
      }
      const modifiers = new Map<string, { sourceId: string; operation: string }[]>();
      const add = (id: string, sourceId: string, operation: string) => {
        const list = modifiers.get(id) ?? [];
        list.push({ sourceId, operation });
        modifiers.set(id, list);
      };
      add(baseId, ids.cavity, "difference");
      add(lidId, ids.lip, "union");
      add(ids.lip, ids.lipCavity, "difference");
      for (const feature of features) {
        for (const [index, def] of featurePlan(parameters, feature.definition).entries()) {
          const id = feature.sourceIds[index];
          expected.set(id, def);
          add(def.target === "base" ? baseId : feature.sourceIds[def.target], id, def.operation);
        }
      }
      const members = [...partMembers(stack, baseId), ...partMembers(stack, lidId)];
      if (members.length !== expected.size || members.some((id) => !expected.has(id))) return null;
      for (const [id, def] of expected) {
        const node = stack.get(id),
          actual = this.api.objectMetadata(id).primitive;
        if (
          !actual ||
          Object.keys(actual).length !== Object.keys(def.source).length ||
          !Object.entries(def.source).every(([key, value]) => {
            const found = (actual as Record<string, unknown>)[key];
            return typeof value === "number" && typeof found === "number"
              ? near(found, value)
              : value === found;
          })
        )
          return null;
        const relative = inverse.clone().multiply(transformMatrix(node.transform));
        const planned = transformMatrix({
          position: def.positionMm.map((v) => v / mm) as Vec3,
          rotation: def.rotation,
          scale: [1, 1, 1],
        });
        if (!relative.elements.every((v, i) => near(v, planned.elements[i]))) return null;
        const actualOps = node.booleanModifiers ?? [];
        const wanted = modifiers.get(id) ?? [];
        if (
          actualOps.length !== wanted.length ||
          actualOps.some(
            (op, index) =>
              !op.enabled ||
              op.sourceId !== wanted[index].sourceId ||
              op.operation !== wanted[index].operation,
          )
        )
          return null;
      }
      return {
        units: "mm" as const,
        nominalClearanceMM: parameters.lid.clearanceMm,
        radialClearanceMM: parameters.lid.clearanceMm,
        intentionalContact: "lid underside seats on the base rim (zero axial gap)",
        designInterference: false,
        physicalFit: "unknown" as const,
        accuracy: "matching_analytic_recipe" as const,
        usableHeightUnderLipMm: inspected.usableHeightUnderLipMm,
      };
    } catch {
      return null;
    }
  }
  /** Sparse sections of the actual evaluated SDF. Does not certify the full surface. */
  samples(baseId: string, lidId: string) {
    const inspected = this.inspect(baseId, lidId),
      p = inspected.parameters,
      mm = this.layers.display.precision.millimetresPerUnit;
    const measure = (id: string, axis: number, centre: Vec3, halfSpan: number) => {
      const root = this.layers.project.layerStack.get(id),
        matrix = transformMatrix(root.transform),
        sdf = prepareComposite(partSources(this.layers.project.layerStack, id));
      let inside = 0;
      const count = 512,
        step = (2 * halfSpan) / count;
      for (let i = 0; i < count; i++) {
        const point = new Vector3(...centre);
        point.setComponent(axis, point.getComponent(axis) - halfSpan + (i + 0.5) * step);
        point.multiplyScalar(1 / mm).applyMatrix4(matrix);
        if (sdf(point.x, point.y, point.z) < 0) inside++;
      }
      const scale = new Vector3().setFromMatrixScale(matrix).getComponent(axis);
      return {
        thicknessMm: inside * step * scale,
        uncertaintyMm: 2 * step * scale,
        samples: count,
      };
    };
    const wall = measure(
        baseId,
        0,
        [p.innerWidthMm / 2 + p.wallThicknessMm / 2, 0, 0],
        p.wallThicknessMm * 1.5,
      ),
      floor = measure(
        baseId,
        1,
        [0, -(p.innerHeightMm + p.floorThicknessMm) / 2 + p.floorThicknessMm / 2, 0],
        p.floorThicknessMm * 1.5,
      ),
      lip =
        p.lid.type === "slide-on"
          ? undefined
          : measure(
              lidId,
              0,
              [
                p.innerWidthMm / 2 - p.lid.clearanceMm - p.wallThicknessMm / 2,
                -p.lid.thicknessMm / 2 - p.lid.lipDepthMm / 2,
                0,
              ],
              p.wallThicknessMm * 1.5,
            ),
      plate = measure(lidId, 1, [0, 0, 0], p.lid.thicknessMm * 1.5);
    return {
      revision: this.api.revision,
      units: "mm" as const,
      approximate: true as const,
      sections: { wall, floor, ...(lip ? { lip } : {}), plate },
      sampledMinimumThicknessMm: Math.min(
        wall.thicknessMm,
        floor.thicknessMm,
        lip?.thicknessMm ?? p.wallThicknessMm / 2,
        plate.thicknessMm,
      ),
      physicalFit: "unknown" as const,
      limitations: [
        "Four centre sections of actual SDF; may miss local thin regions, shifted sources and corner defects. Not a global minimum thickness test.",
        ...inspected.warnings,
      ],
    };
  }
  /** Outer height means base bottom to rim; lid plate height is additional. */
  withOuterDimensions(
    parameters: EnclosureParameters,
    dimensions: { widthMm: number; depthMm: number; heightMm: number },
  ) {
    const p = validateEnclosure(parameters);
    if (
      !dimensions ||
      ![dimensions.widthMm, dimensions.depthMm, dimensions.heightMm].every(
        (n) => typeof n === "number" && Number.isFinite(n) && n > 0,
      )
    )
      throw new Error("Outer dimensions must be positive and finite.");
    return validateEnclosure({
      ...p,
      innerWidthMm: dimensions.widthMm - 2 * p.wallThicknessMm,
      innerDepthMm: dimensions.depthMm - 2 * p.wallThicknessMm,
      innerHeightMm: dimensions.heightMm - p.floorThicknessMm,
    });
  }
  async create(parameters: EnclosureParameters, options: BatchOptions) {
    return this.apply(parameters, options);
  }
  async createWithFeatures(
    parameters: EnclosureParameters,
    definitions: FeatureDefinition[],
    options: BatchOptions,
    attach?: BaseAttachment,
  ) {
    return definitions.length || attach
      ? this.apply(parameters, options, undefined, { definitions, attach })
      : this.create(parameters, options);
  }
  async update(
    baseId: string,
    lidId: string,
    parameters: EnclosureParameters,
    options: BatchOptions,
  ) {
    return this.apply(parameters, options, { baseId, lidId });
  }
  async constrain(input: ConstraintRecipe, options: BatchOptions) {
    try {
      const recipe = constraintRecipeSchema.parse(input);
      const { baseId, lidId, componentId, constraints, parameters } = recipe;
      const old = this.inspect(baseId, lidId);
      if (old.constraints && old.constraints.componentId !== componentId)
        throw new Error("Release the existing board constraints first.");
      if (
        !constraints &&
        (!old.constraints ||
          parameters ||
          recipe.positionXZMm ||
          recipe.rotationYDegrees !== undefined)
      )
        throw new Error("Release an existing constraint separately from placement or resizing.");
      return this.apply(
        parameters ?? old.parameters,
        options,
        { baseId, lidId },
        { binding: recipe, resize: parameters !== undefined },
      );
    } catch (e) {
      return this.invalid(e);
    }
  }
  async updateWithFeatures(
    baseId: string,
    lidId: string,
    parameters: EnclosureParameters | undefined,
    changes: EnclosureFeatureChange[],
    options: BatchOptions,
    plungers?: ReadonlyMap<string, Plunger>,
  ) {
    try {
      if (!Array.isArray(changes) || changes.length > 20 || (!parameters && !changes.length))
        throw new Error("Supply enclosure dimensions or 1–20 feature changes.");
      if (!changes.length) return this.update(baseId, lidId, parameters!, options);
      const old = this.inspect(baseId, lidId);
      // Feature-only changes respect the actual cavity, including manual transforms.
      if (!parameters)
        for (const change of changes) {
          if (change.type !== "set" || change.definition.kind !== "mounting") continue;
          const definition = validateFeature(change.definition) as MountingDefinition;
          const clearances = this.postWallClearance(baseId, old.ids.cavity, definition);
          if (!clearances)
            throw new Error("The cavity is tilted or stretched relative to the mounting posts.");
          for (const [i, gap] of clearances.entries())
            if (gap <= 1e-9)
              throw new Error(
                `Post ${i + 1} intersects the cavity wall/corner boundary (signed clearance ${gap.toFixed(3)} mm).`,
              );
        }
      return this.apply(
        parameters ?? old.parameters,
        options,
        { baseId, lidId },
        { changes, resize: parameters !== undefined, plungers },
      );
    } catch (e) {
      return this.invalid(e);
    }
  }
  /** Reposition a reference and regenerate its linked geometry in one Undo.
   * The temporary projection does not add or replace any persistent rule. */
  async repositionBoard(
    baseId: string,
    lidId: string,
    componentId: string,
    positionXZMm: [number, number],
    options: BatchOptions,
  ) {
    try {
      const old = this.inspect(baseId, lidId);
      if (
        old.constraints &&
        (old.constraints.componentId !== componentId || old.constraints.centreXZ)
      )
        throw new Error("This move conflicts with the saved board constraints.");
      const record = this.layers.display.components.find((r) => r.id === componentId);
      if (!record || record.hostId !== baseId) throw new Error("Choose a board on this base.");
      const binding = constraintRecipeSchema.parse({
        type: "constrain-component",
        baseId,
        lidId,
        componentId,
        positionXZMm,
        constraints: {
          centreXZ: false,
          gapMm: record.gapMm ?? 0,
          minWallMm: old.constraints?.minWallMm ?? 0.05,
        },
      });
      return this.apply(old.parameters, options, { baseId, lidId }, { binding, reposition: true });
    } catch (e) {
      return this.invalid(e);
    }
  }
  anchors(baseId: string, lidId: string) {
    return this.inspect(baseId, lidId).anchors;
  }
  features(baseId: string, lidId: string) {
    return this.inspect(baseId, lidId).features;
  }
  private postWallClearance(baseId: string, cavityId: string, definition: MountingDefinition) {
    const stack = this.layers.project.layerStack;
    const cavity = stack.get(cavityId);
    const source = cavity.primitive;
    if (source?.kind !== "box") throw new Error("Mounting checks require a rounded-box cavity.");
    const relative = transformMatrix(cavity.transform)
      .invert()
      .multiply(transformMatrix(stack.get(baseId).transform));
    const xAxis = new Vector3().setFromMatrixColumn(relative, 0);
    const yAxis = new Vector3().setFromMatrixColumn(relative, 1);
    const zAxis = new Vector3().setFromMatrixColumn(relative, 2);
    const scale = xAxis.length();
    if (
      Math.abs(xAxis.y) > 1e-6 ||
      Math.abs(zAxis.y) > 1e-6 ||
      Math.hypot(yAxis.x, yAxis.z) > 1e-6 ||
      Math.abs(zAxis.length() - scale) > 1e-6 ||
      Math.abs(xAxis.dot(zAxis)) > 1e-6
    )
      return null;
    const mm = this.layers.display.precision.millimetresPerUnit;
    return definition.centresMm.map(([x, z]) => {
      const point = new Vector3(x / mm, 0, z / mm).applyMatrix4(relative);
      return (
        (roundedWallClearance(
          point.x,
          point.z,
          (definition.outerDiameterMm * scale) / (2 * mm),
          source.width,
          source.depth,
          source.cornerRadius ?? 0,
        ) *
          mm) /
        scale
      );
    });
  }
  async editOpening(
    baseId: string,
    lidId: string,
    opening: string,
    edit: OpeningEdit,
    options: BatchOptions,
  ) {
    try {
      const { parameters, features } = this.inspect(baseId, lidId);
      const openingEdit = planOpeningEdit(parameters, features, opening, edit);
      const result = await this.setFeature(
        baseId,
        lidId,
        openingEdit.after,
        options,
        openingEdit.attachmentId,
      );
      return result.ok ? { ...result, value: { ...result.value, openingEdit } } : result;
    } catch (e) {
      return this.invalid(e);
    }
  }
  async setFeature(
    baseId: string,
    lidId: string,
    definition: FeatureDefinition,
    options: BatchOptions,
    attachmentId?: string,
    plunger?: Plunger,
  ) {
    try {
      const old = this.inspect(baseId, lidId);
      const mounting = validateFeature(definition);
      let wallClearancesMM: number[] | undefined;
      if (mounting.kind === "mounting") {
        const clearances = this.postWallClearance(baseId, old.ids.cavity, mounting);
        if (!clearances)
          throw new Error("The cavity is tilted or stretched relative to the mounting posts.");
        wallClearancesMM = clearances;
        for (const [i, gap] of clearances.entries())
          if (gap <= 1e-9)
            throw new Error(
              `Post ${i + 1} intersects the cavity wall/corner boundary (signed clearance ${gap.toFixed(3)} mm).`,
            );
      }
      const result = await this.apply(
        old.parameters,
        options,
        { baseId, lidId },
        { definition: mounting, attachmentId, plunger },
      );
      return result.ok && wallClearancesMM
        ? {
            ...result,
            value: {
              ...result.value,
              wallClearancesMM,
              minimumWallClearanceMM: Math.min(...wallClearancesMM),
            },
          }
        : result;
    } catch (e) {
      return this.invalid(e);
    }
  }
  async removeFeature(baseId: string, lidId: string, attachmentId: string, options: BatchOptions) {
    try {
      const old = this.inspect(baseId, lidId);
      return this.apply(old.parameters, options, { baseId, lidId }, { attachmentId, remove: true });
    } catch (e) {
      return this.invalid(e);
    }
  }
  private invalid(e: unknown) {
    return {
      ok: false as const,
      revision: this.api.revision,
      error: {
        code: "invalid_input" as const,
        message: e instanceof Error ? e.message : "Invalid feature.",
      },
    };
  }
  private async apply(
    parameters: EnclosureParameters,
    options: BatchOptions,
    existing?: { baseId: string; lidId: string },
    edit?: {
      definition?: FeatureDefinition;
      definitions?: FeatureDefinition[];
      attach?: BaseAttachment;
      binding?: ConstraintRecipe;
      reposition?: boolean;
      attachmentId?: string;
      remove?: boolean;
      plunger?: Plunger;
      plungers?: ReadonlyMap<string, Plunger>;
      changes?: EnclosureFeatureChange[];
      resize?: boolean;
    },
  ) {
    const recipeStarted = performance.now();
    try {
      if (!existing) this.preflight(parameters, edit?.definitions);
      const plan = enclosurePlan(parameters),
        p = plan.parameters,
        steps: ModellingStep[] = [];
      const old = existing ? this.inspect(existing.baseId, existing.lidId) : undefined;
      const resize = !edit || edit.resize === true;
      const refs: Record<string, string> = {};
      const mm = this.layers.display.precision.millimetresPerUnit;
      for (const [key, def] of Object.entries(plan.sources)) {
        if (!def) continue;
        const x = ("x" in def ? def.x : 0) ?? 0;
        const z = ("z" in def ? def.z : 0) ?? 0;
        const id = old?.ids[key as keyof typeof old.ids];
        if (!resize && id) {
          refs[key] = id;
          continue;
        }
        steps.push({
          as: key,
          command: id
            ? { type: "primitive.update", id, unit: "mm", source: def.source }
            : { type: "primitive.create", unit: "mm", source: def.source },
        });
        refs[key] = `$${key}`;
        const pose = identityTransform();
        if (old) {
          const owner =
            key === "base" || key === "cavity" || key === "railSlot" ? old.ids.base : old.ids.lid;
          const root = this.layers.project.layerStack.get(owner).transform;
          const oldPlan = enclosurePlan(old.parameters);
          const rootY = owner === old.ids.base ? 0 : oldPlan.sources.lid.y;
          const targetY = def.y - rootY;
          const targetZ = z - (owner === old.ids.lid ? (oldPlan.sources.lid.z ?? 0) : 0);
          // Rebuild children relative to the independently moved root; retain root orientation/scale.
          Object.assign(pose, structuredClone(root));
          pose.position = new Vector3(x / mm, targetY / mm, targetZ / mm)
            .applyMatrix4(transformMatrix(root))
            .multiplyScalar(mm)
            .toArray() as Vec3;
        } else pose.position = [x, def.y, z];
        steps.push({
          command: { type: "object.transform", id: refs[key], unit: "mm", transform: pose },
        });
        if (!id)
          steps.push({
            command: {
              type: "object.rename",
              id: refs[key],
              name: `${p.name} ${key === "base" ? "Base" : key === "lid" ? "Lid" : key}`,
            },
          });
      }
      if (!old) {
        for (const [target, source, operation] of [
          ["base", "cavity", "difference"],
          ["lip", "lipCavity", "difference"],
          ["lid", "lip", "union"],
        ] as const)
          steps.push({
            command: {
              type: "boolean.create",
              id: refs[target],
              sourceId: refs[source],
              operation,
            },
          });
      }
      if ((!old || resize) && refs.railSlot && !old?.ids.railSlot)
        steps.push({
          command: {
            type: "boolean.create",
            id: refs.cavity,
            sourceId: refs.railSlot,
            operation: "union",
          },
        });
      if (old?.ids.railSlot && !refs.railSlot)
        steps.push({ command: { type: "object.delete", id: old.ids.railSlot } });
      for (const key of retentionBumpKeys) {
        const id = old?.ids[key];
        if (refs[key] && !id)
          steps.push({
            command: {
              type: "boolean.create",
              id: refs.lip,
              sourceId: refs[key],
              operation: "union",
            },
          });
        else if (id && !refs[key]) steps.push({ command: { type: "object.delete", id } });
      }
      const features = structuredClone(old?.features ?? []);
      for (const definition of edit?.definitions ?? []) {
        const validated = validateFeatures([
          {
            sourceIds: featurePlan(p, definition).map((_, i) => `$feature${features.length}_${i}`),
            definition,
          },
        ])[0];
        features.push(validated);
      }
      const changes: EnclosureFeatureChange[] =
        edit?.changes ??
        (edit?.remove && edit.attachmentId
          ? [{ type: "remove", attachmentId: edit.attachmentId }]
          : edit?.definition
            ? [{ type: "set", definition: edit.definition, attachmentId: edit.attachmentId }]
            : []);
      const changed = new Set<string>();
      const removed: EnclosureFeature[] = [];
      const replaceableIds: (string | undefined)[] = [old?.ids.lid, old?.ids.railSlot];
      if (!old && features.length) {
        for (const role of ["base", "lid"] as const)
          steps.push({
            command: {
              type: "part.define",
              objectId: refs[role],
              clearanceMM: p.lid.clearanceMm,
              enclosure: { role, parameters: p },
            },
          });
      }
      for (const [changeIndex, change] of changes.entries()) {
        const id = change.attachmentId;
        if (id && changed.has(id))
          throw new Error("Each attachment may be changed only once per transaction.");
        const index = id ? features.findIndex((f) => f.sourceIds[0] === id) : -1;
        if (id && index < 0) throw new Error("Unknown attachment ID.");
        if (id) changed.add(id);
        if (change.type === "remove") {
          if (index < 0) throw new Error("Choose an existing attachment to remove.");
          removed.push(...features.splice(index, 1));
          continue;
        }
        if (change.type !== "set") throw new Error("Unsupported attachment change.");
        const definition = validateFeature(change.definition),
          generated = featurePlan(p, definition);
        if (index >= 0) {
          const before = features[index].definition;
          if (
            old?.constraints &&
            before.association?.componentId === old.constraints.componentId &&
            definition.association &&
            definition.association.componentId !== old.constraints.componentId
          )
            throw new Error(
              "Release the board constraints before reassigning its linked features.",
            );
          if (
            features[index].sourceIds.length !== generated.length ||
            before.kind !== definition.kind
          )
            throw new Error("Changing feature type/count requires removing it first.");
          if (
            before.kind === "cutout" &&
            before.association &&
            definition.kind === "cutout" &&
            !definition.association
          )
            definition.association = { ...before.association, manuallyEdited: true };
          if (
            before.kind === "mounting" &&
            before.association &&
            definition.kind === "mounting" &&
            !definition.association
          )
            definition.association = before.association;
          features[index].definition = definition;
          if (definition.kind === "cutout") replaceableIds.push(id);
        } else {
          features.push({
            sourceIds: generated.map((_, i) =>
              changes.length === 1 ? `$attachment${i}` : `$attachment${changeIndex}_${i}`,
            ),
            definition,
          });
        }
      }
      if (features.length > 10)
        throw new Error("An enclosure supports at most ten feature definitions.");
      const binding = edit?.binding;
      const constraints = binding
        ? binding.constraints && { ...binding.constraints, componentId: binding.componentId }
        : old?.constraints;
      const solved =
        constraints && old
          ? solveConstraints(
              this.layers,
              old.ids.base,
              p,
              constraints,
              features,
              binding,
              edit?.reposition,
            )
          : undefined;
      for (const id of solved?.report.refitted ?? []) changed.add(id);
      validateFeatures(features);
      // Detach the removed intent before deleting sources. This also frees modelling slots
      // before any new sources are generated. Existing links remain valid during the batch.
      if (removed.length && old) {
        const remaining = old.features.filter(
          (f) => !removed.some((r) => r.sourceIds[0] === f.sourceIds[0]),
        );
        steps.unshift(
          {
            command: {
              type: "part.define",
              objectId: old.ids.base,
              clearanceMM: old.parameters.lid.clearanceMm,
              enclosure: {
                role: "base",
                parameters: old.parameters,
                ...(remaining.length ? { features: remaining } : {}),
              },
            },
          },
          ...removed.flatMap((f) =>
            [...f.sourceIds]
              .reverse()
              .map((id) => ({ command: { type: "object.delete" as const, id } })),
          ),
        );
      }
      if (features.length)
        for (const feature of features) {
          const generated = featurePlan(p, feature.definition);
          const creating = feature.sourceIds[0].startsWith("$");
          const root = old
            ? this.layers.project.layerStack.get(old.ids.base).transform
            : identityTransform();
          for (const [i, def] of generated.entries()) {
            const id = feature.sourceIds[i];
            if (!creating) {
              const node = this.layers.project.layerStack.get(id);
              if (
                this.layers.project.layerStack.hierarchy.parent(id) !== old!.ids.base ||
                !node.primitive ||
                node.array
              )
                throw new Error(
                  "Attachment source was baked, arrayed or detached; restore it before editing the recipe.",
                );
              const target =
                def.target === "base"
                  ? this.layers.project.layerStack.get(old!.ids.base)
                  : this.layers.project.layerStack.get(feature.sourceIds[def.target]);
              if (
                !target.booleanModifiers?.some(
                  (m) => m.sourceId === id && m.operation === def.operation,
                )
              )
                throw new Error(
                  "Attachment Boolean was removed or changed; restore it before editing the recipe.",
                );
            }
            // Attachment-only edits leave other generated sources untouched.
            if (!resize && !creating && !changed.has(feature.sourceIds[0])) continue;
            steps.push({
              ...(creating ? { as: id.slice(1) } : {}),
              command: creating
                ? { type: "primitive.create", unit: "mm", source: def.source }
                : { type: "primitive.update", id, unit: "mm", source: def.source },
            });
            steps.push({
              command: {
                type: "object.transform",
                id,
                unit: "mm",
                transform: featureWorldPose(def, root, mm),
              },
            });
            if (creating) {
              steps.push({
                command: { type: "object.rename", id, name: `${feature.definition.name} ${i + 1}` },
              });
              steps.push({
                command: { type: "part.assign", objectId: id, partId: old?.ids.base ?? refs.base },
              });
              steps.push({
                command: {
                  type: "boolean.create",
                  id:
                    def.target === "base"
                      ? (old?.ids.base ?? refs.base)
                      : feature.sourceIds[def.target],
                  sourceId: id,
                  operation: def.operation,
                },
              });
            }
          }
        }
      const buttonUpdates = edit?.plungers
        ? [...edit.plungers]
        : edit?.plunger
          ? [[edit.attachmentId, edit.plunger] as const]
          : [];
      for (const [attachmentId, plunger] of buttonUpdates) {
        if (!existing) throw new Error("Printable buttons require an existing enclosure.");
        const index = attachmentId
          ? features.findIndex((f) => f.sourceIds[0] === attachmentId)
          : -1;
        if (attachmentId && index < 0) throw new Error("Unknown printable button attachment.");
        const base = this.layers.project.layerStack.get(existing.baseId);
        const stack = this.layers.project.layerStack;
        const original = old?.features.find((f) => f.sourceIds[0] === attachmentId)?.definition;
        const previous =
          original?.kind === "cutout" ? original.association?.printableIds : undefined;
        const feature = features[index < 0 ? features.length - 1 : index];
        const association =
          feature.definition.kind === "cutout" ? feature.definition.association : undefined;
        const pieces = [...plunger.pieces, ...(plunger.retainer ?? [])];
        if (index >= 0 && (!previous || previous.length !== pieces.length))
          throw new Error(
            "Restore the original printable button parts before updating the opening.",
          );
        const ids =
          previous ??
          ["$buttonCap", "$buttonShaft", "$buttonRetainer", "$retainerSocket"].slice(
            0,
            pieces.length,
          );
        const names = ["Button plunger", "Button shaft", "Button retainer", "Retainer socket"];
        for (const [i, piece] of pieces.entries()) {
          const id = ids[i];
          if (previous) {
            const layer = stack.layers.find((candidate) => candidate.id === id);
            const root = i % 2 === 0 ? layer : stack.get(ids[i - 1]);
            const modifier = root?.booleanModifiers?.[0];
            if (
              !layer?.primitive ||
              layer.primitive.kind !== piece.source.kind ||
              !root?.assemblyPart ||
              root.booleanModifiers?.length !== 1 ||
              modifier?.sourceId !== ids[i - (i % 2) + 1] ||
              modifier.operation !== (i < 2 ? "union" : "difference") ||
              stack.hierarchy.parent(ids[i - (i % 2) + 1]) !== root.id
            )
              throw new Error(
                "Restore the original printable button parts before updating the opening.",
              );
          }
          steps.push(
            previous
              ? { command: { type: "primitive.update", id, unit: "mm", source: piece.source } }
              : {
                  as: id.slice(1),
                  command: { type: "primitive.create", unit: "mm", source: piece.source },
                },
            {
              command: {
                type: "object.transform",
                id,
                unit: "mm",
                transform: featureWorldPose(piece, base.transform, mm),
              },
            },
          );
          if (!previous) steps.push({ command: { type: "object.rename", id, name: names[i] } });
        }
        if (!previous) {
          for (let i = 0; i < pieces.length; i += 2) {
            const [id, sourceId] = ids.slice(i, i + 2);
            steps.push(
              {
                command: {
                  type: "boolean.create",
                  id,
                  sourceId,
                  operation: i === 0 ? "union" : "difference",
                },
              },
              { command: { type: "part.define", objectId: id, clearanceMM: 0 } },
              { command: { type: "part.assign", objectId: sourceId, partId: id } },
            );
          }
        }
        if (association) association.printableIds = ids;
      }
      for (const role of ["base", "lid"] as const)
        steps.push({
          command: {
            type: "part.define",
            objectId: refs[role],
            clearanceMM: p.lid.clearanceMm,
            enclosure: {
              role,
              parameters: p,
              ...(role === "base" && constraints && (!edit?.reposition || old?.constraints)
                ? { constraints }
                : {}),
              ...(role === "base" && features.length ? { features } : {}),
            },
          },
        });
      if (!old)
        for (const [source, part] of [
          ["cavity", "base"],
          ["lip", "lid"],
          ["lipCavity", "lid"],
        ])
          steps.push({
            command: { type: "part.assign", objectId: refs[source], partId: refs[part] },
          });
      if ((!old || resize) && refs.railSlot && !old?.ids.railSlot)
        steps.push({
          command: { type: "part.assign", objectId: refs.railSlot, partId: refs.base },
        });
      for (const key of retentionBumpKeys)
        if (refs[key] && !old?.ids[key])
          steps.push({ command: { type: "part.assign", objectId: refs[key], partId: refs.lid } });
      // Keep the signed distance from the edited outer face. The lid can
      // also translate relative to its old assembled position.
      if (old && resize) {
        const previous = enclosurePlan(old.parameters);
        for (const layer of this.layers.project.layerStack.layers) {
          // Picked surface anchors already follow primitive regeneration in local space.
          if (!layer.detail || layer.detail.normal) continue;
          const role =
            layer.detail.hostId === old.ids.base
              ? "base"
              : layer.detail.hostId === old.ids.lid
                ? "lid"
                : undefined;
          if (!role) continue;
          const root = this.layers.project.layerStack.get(layer.detail.hostId);
          const { axis, sign } = detailAxis(layer.detail.face);
          const source = plan.sources[role].source;
          if (source.kind !== "box" && source.kind !== "tapered-box")
            throw new Error("Unsupported detail host shape.");
          const dims = [
            source.kind === "box" ? source.width : Math.max(source.bottomWidth, source.topWidth),
            source.height,
            source.kind === "box" ? source.depth : Math.max(source.bottomDepth, source.topDepth),
          ];
          const local = layer.localTransform.position.map((v) => v * mm) as Vec3;
          if (local.some((v, i) => i !== axis && Math.abs(v) > dims[i] / 2 + 1e-6))
            throw new Error(
              "Resize would move sculpt detail off its face. Reposition the region first.",
            );
          local[axis] +=
            (sign * (dims[axis] - primitiveDimensions(root.primitive!)[axis] * mm)) / 2;
          if (role === "lid") {
            local[1] += plan.sources.lid.y - previous.sources.lid.y;
            local[2] += (plan.sources.lid.z ?? 0) - (previous.sources.lid.z ?? 0);
          }
          const transform = structuredClone(layer.transform);
          transform.position = new Vector3(...local)
            .divideScalar(mm)
            .applyMatrix4(transformMatrix(root.transform))
            .multiplyScalar(mm)
            .toArray();
          if (!layer.localVisible)
            steps.push({
              command: { type: "object.flag", id: layer.id, flag: "visible", value: true },
            });
          steps.push({
            command: { type: "object.transform", id: layer.id, unit: "mm", transform },
          });
          if (!layer.localVisible)
            steps.push({
              command: { type: "object.flag", id: layer.id, flag: "visible", value: false },
            });
        }
      }
      // A final no-op rename selects the base through the normal command boundary.
      steps.push({
        command: {
          type: "object.rename",
          id: refs.base,
          name:
            old && p.name === old.parameters.name
              ? this.layers.project.layerStack.get(old.ids.base).name
              : `${p.name} Base`,
        },
      });
      if (old && p.name !== old.parameters.name)
        steps.push({ command: { type: "object.rename", id: refs.lid, name: `${p.name} Lid` } });
      recordAgentPerformance("enclosure.recipe-plan", performance.now() - recipeStarted, {
        old: !!old,
        features: features.length,
        commands: steps.length,
      });
      // Keep part and modifier references when the recipe changes a source profile.
      const result = await this.api.batchEnclosureRecipe(
        steps,
        options,
        replaceableIds.filter((id): id is string => id !== undefined),
        solved?.changed ? { record: solved.record, reposition: edit?.reposition } : edit?.attach,
      );
      if (result.ok && solved?.changed) result.value.changes.modified.push(solved.record.id);
      if (result.ok && edit?.attach) {
        // The persisted intent already uses the resolved alias. Mirror it in the receipt.
        for (const { definition } of features)
          if (definition.association?.partId === "$base")
            definition.association.partId = result.value.aliases.base;
      }
      return result.ok
        ? {
            ...result,
            value: {
              ...result.value,
              plan,
              ...(solved
                ? {
                    constraintReport: {
                      ...solved.report,
                      refitted: solved.report.refitted.map((id) =>
                        id.startsWith("$") ? result.value.aliases[id.slice(1)] : id,
                      ),
                    },
                  }
                : binding
                  ? { constraintReport: null }
                  : {}),
              features: features.map((f) => ({
                ...f,
                definition:
                  f.definition.kind === "cutout" && f.definition.association?.printableIds
                    ? {
                        ...f.definition,
                        association: {
                          ...f.definition.association,
                          printableIds: f.definition.association.printableIds.map((id) =>
                            id.startsWith("$") ? result.value.aliases[id.slice(1)] : id,
                          ),
                        },
                      }
                    : f.definition,
                sourceIds: f.sourceIds.map((id) =>
                  id.startsWith("$") ? result.value.aliases[id.slice(1)] : id,
                ),
              })),
              anchors: enclosureAnchors(p),
              physicalFit: "unknown" as const,
              partIds: {
                base: old?.ids.base ?? result.value.aliases.base,
                lid: old?.ids.lid ?? result.value.aliases.lid,
              },
            },
          }
        : result;
    } catch (e) {
      return {
        ok: false as const,
        revision: this.api.revision,
        error: {
          code: "invalid_input" as const,
          message: e instanceof Error ? e.message : "Invalid enclosure.",
        },
      };
    }
  }
}
