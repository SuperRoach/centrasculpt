import { Vector3 } from "three";
import { z } from "zod";
import { analyseAssembly } from "./assembly-analysis";
import { componentHoles } from "./component-references";
import { componentSurfaceMm } from "./component-view";
import { insideFields, suggestEnclosure } from "./enclosure-sizing";
import type { IndependentLayers } from "./independent-layers";
import { inspectPrintability } from "./printability-analysis";
import { featureLinkState } from "./semantic-links";
import { transformMatrix, type Vec3 } from "./transform";

const id = z.string().min(1).max(128);
const length = z.number().positive().max(1000);
export const designInspectionSchema = z.strictObject({
  baseId: id,
  lidId: id,
  componentId: id,
  featureId: id.optional(),
  screwDiameterMM: length.optional(),
  clearanceMM: z.number().min(0).max(1000),
  minPostWallMM: length,
  minWallMM: length,
});
export type DesignInspection = z.infer<typeof designInspectionSchema>;
export type DesignIssue = {
  id: string;
  kind:
    | "pcb_hole_clearance"
    | "undersized_bore"
    | "thin_post_wall"
    | "thin_wall"
    | "insufficient_height"
    | "stale_posts"
    | "stale_opening"
    | "board_fit"
    | "component_collision"
    | "obstructed_access"
    | "disconnected_geometry"
    | "local_thinning";
  targetId: string;
  attachmentId?: string;
  featureId?: string;
  obstacleId?: string;
  witnessMM?: Vec3;
  effectiveResolutionMM?: number;
  message: string;
  measuredMM: number | null;
  requiredMM: number | null;
  confidence: "high" | "low";
};
const eps = 1e-6;

/** Revision-scoped evidence only. Stable IDs are tied to the source being
 * checked, so a second scan can distinguish residual and newly found issues. */
export async function inspectDesignIssues(
  editor: IndependentLayers,
  input: DesignInspection,
  signal?: AbortSignal,
  assertCurrent?: () => void,
) {
  const {
    baseId,
    lidId,
    componentId,
    featureId,
    screwDiameterMM,
    clearanceMM,
    minPostWallMM,
    minWallMM,
  } = designInspectionSchema.parse(input);
  const revision = editor.modellingRevision;
  const check = () => {
    if (signal?.aborted) throw new Error("Design inspection cancelled.");
    assertCurrent?.();
    if (!editor.recoveryReady || editor.modellingBusy || editor.modellingRevision !== revision)
      throw new Error("Editor is busy or changed during design inspection.");
  };
  check();
  const base = editor.project.layerStack.get(baseId);
  const intent = base.assemblyPart?.enclosure;
  const record = editor.display.components.find((c) => c.id === componentId);
  if (intent?.role !== "base" || !record?.visible || record.hostId !== baseId)
    throw new Error("Select a visible component attached to the enclosure base.");
  const p = intent.parameters;
  const others = editor.display.components.filter(
    (c) => c.hostId === baseId && c.id !== componentId && c.visible,
  );
  const sizing = suggestEnclosure(editor, {
    baseId,
    componentIds: [componentId, ...others.map((c) => c.id)],
    parameters: p,
    marginMm: clearanceMM,
    keep: [...insideFields],
  });
  const [bounds] = sizing.current.bounds;
  const marginsMM = { wall: bounds.wallMm, floor: bounds.floorMm, lid: bounds.lidMm };
  const [board, ...neighbours] = sizing.current.bounds.map(({ id, minMm, maxMm }) => ({
    id,
    minMM: minMm,
    maxMM: maxMm,
  }));
  const issues: DesignIssue[] = [];
  const warnings = [
    "Nominal dimensions and conservative reference envelopes are in base-local mm. Sample witnesses are in sculpture-world mm.",
    "Sampled clearances, wall sections and connectivity can miss small features. Confirm dimensions and fit before printing.",
  ];
  const issue = (value: Omit<DesignIssue, "id">) => {
    issues.push({ ...value, id: `${value.kind}:${value.targetId}` });
  };
  const nominalWallMM = p.wallThicknessMm;
  if (nominalWallMM + eps < minWallMM)
    issue({
      kind: "thin_wall",
      targetId: baseId,
      measuredMM: nominalWallMM,
      requiredMM: minWallMM,
      confidence: "high",
      message: "Nominal enclosure side wall is thinner than the specified minimum.",
    });
  const holes = componentHoles(record);
  if (screwDiameterMM !== undefined && holes.length) {
    const measuredMM = Math.min(...holes.map((h) => h.diameter));
    const requiredMM = screwDiameterMM + 2 * clearanceMM;
    if (measuredMM + eps < requiredMM)
      issue({
        kind: "pcb_hole_clearance",
        targetId: componentId,
        measuredMM,
        requiredMM,
        confidence: "high",
        message:
          "The smallest PCB hole cannot admit the requested screw and radial clearance. Enlarging a post bore alone cannot resolve this fit.",
      });
  }
  let minimumPostWallMM: number | null = null;
  let matchedPort = false;
  for (const feature of intent.features ?? []) {
    const { definition: d, sourceIds } = feature;
    if (d.association?.componentId !== componentId) continue;
    const [attachmentId] = sourceIds;
    const changed = featureLinkState(editor, baseId, feature).status !== "current";
    const target = { attachmentId, targetId: attachmentId, confidence: "high" as const };
    if (d.kind === "cutout") {
      if (featureId !== undefined && d.association.featureId !== featureId) continue;
      matchedPort = true;
      if (changed)
        issue({
          ...target,
          kind: "stale_opening",
          featureId: d.association.featureId,
          measuredMM: null,
          requiredMM: null,
          message: `${d.name} is inactive or no longer matches its linked component and opening dimensions.`,
        });
      continue;
    }
    if (changed)
      issue({
        ...target,
        kind: "stale_posts",
        measuredMM: null,
        requiredMM: null,
        message: `The post pattern “${d.name}” is inactive or no longer matches the linked holes, board height or mounting dimensions.`,
      });
    const wall = (d.outerDiameterMm - d.boreDiameterMm) / 2;
    minimumPostWallMM = Math.min(minimumPostWallMM ?? Infinity, wall);
    if (wall + eps < minPostWallMM)
      issue({
        ...target,
        kind: "thin_post_wall",
        measuredMM: wall,
        requiredMM: minPostWallMM,
        message: `The post pattern “${d.name}” has too little material around each bore.`,
      });
    if (screwDiameterMM !== undefined) {
      const requiredMM = screwDiameterMM + 2 * clearanceMM;
      if (d.boreDiameterMm + eps < requiredMM)
        issue({
          ...target,
          kind: "undersized_bore",
          measuredMM: d.boreDiameterMm,
          requiredMM,
          message: `The bores in “${d.name}” are too small for the screw and the requested radial clearance.`,
        });
    }
  }
  if (featureId !== undefined && !matchedPort)
    warnings.push("No linked opening matches the requested feature ID.");
  if (minimumPostWallMM === null)
    warnings.push("No linked mounting pattern. Post walls and bores are unknown.");
  else if (screwDiameterMM === undefined)
    warnings.push("No screw diameter supplied. Bore fit is unknown.");

  // Free references stay in place when a resize moves both cavity faces.
  // Snapped references move with the floor, gaining the full height delta.
  if (marginsMM.lid + eps < clearanceMM)
    issue({
      kind: "insufficient_height",
      targetId: baseId,
      measuredMM: p.innerHeightMm,
      requiredMM: p.innerHeightMm + (clearanceMM - marginsMM.lid) * (bounds.snapped ? 1 : 2),
      confidence: "high",
      message: "The component envelope leaves insufficient headroom below the reserved lid region.",
    });
  const fit = Math.min(marginsMM.wall, marginsMM.floor);
  if (fit + eps < clearanceMM)
    issue({
      kind: "board_fit",
      targetId: componentId,
      measuredMM: fit,
      requiredMM: clearanceMM,
      confidence: "high",
      message: `The component envelope leaves insufficient clearance to the ${marginsMM.floor < marginsMM.wall ? "floor" : "side wall"}.`,
    });

  const assembly = await analyseAssembly(
    editor,
    { type: "assembly", baseId, lidId, componentId, featureId, screwDiameterMM, clearanceMM },
    signal,
    check,
  );
  check();
  // Check the static position and insertion path independently. Use the
  // deepest observed conflict, never the overlap of two conservative boxes.
  const collision = assembly.checks
    .filter(
      (c) =>
        (c.kind === "component_keepout" || c.kind === "pcb_insertion") &&
        (c.status === "blocked" || c.status === "insufficient_clearance") &&
        others.some((other) => other.id === c.obstacleId),
    )
    .sort((a, b) => (a.minimumFieldMM ?? Infinity) - (b.minimumFieldMM ?? Infinity))[0];
  if (collision)
    issue({
      kind: "component_collision",
      targetId: componentId,
      obstacleId: collision.obstacleId ?? undefined,
      measuredMM: collision.minimumFieldMM,
      requiredMM: clearanceMM,
      confidence: "low",
      witnessMM: collision.witnessMM ?? undefined,
      effectiveResolutionMM: collision.effectiveResolutionMM ?? undefined,
      message:
        collision.kind === "component_keepout"
          ? "Another component interferes with the board or its keep-outs."
          : "Another component obstructs straight board insertion.",
    });

  // A keep-out can intersect a post even when the board fits in the cavity.
  // Keep the path measurements even when a nominal dimension explains them.
  const access = assembly.checks.filter(
    (c) =>
      c.kind === "component_keepout" ||
      c.kind === "pcb_insertion" ||
      (screwDiameterMM !== undefined && c.kind === "screw_insertion"),
  );
  const obstructions = access
    .filter((c) => {
      if (c.status !== "blocked" && c.status !== "insufficient_clearance") return false;
      if (c.kind === "screw_insertion") {
        // A tight bore can coexist with an unrelated obstacle farther up
        // the same path. Only suppress the matching nominal shortfall.
        const nominal = issues.find(
          (i) =>
            (i.kind === "undersized_bore" && c.obstacleId === baseId) ||
            (i.kind === "pcb_hole_clearance" && c.envelope === "PCB hole"),
        );
        if (nominal?.measuredMM == null || screwDiameterMM === undefined) return true;
        return (c.minimumFieldMM ?? -Infinity) + eps < (nominal.measuredMM - screwDiameterMM) / 2;
      }
      return (
        (c.obstacleId === baseId || c.obstacleId === lidId) &&
        !(c.status === "insufficient_clearance" && issues.some((i) => i.kind === "stale_posts")) &&
        !issues.some((i) => i.kind === "insufficient_height" || i.kind === "board_fit")
      );
    })
    .sort((a, b) => (a.minimumFieldMM ?? Infinity) - (b.minimumFieldMM ?? Infinity));
  for (const screw of [false, true]) {
    const obstruction = obstructions.find((c) => (c.kind === "screw_insertion") === screw);
    if (!obstruction) continue;
    issue({
      kind: "obstructed_access",
      targetId: screw ? baseId : componentId,
      obstacleId: obstruction.obstacleId ?? undefined,
      measuredMM: obstruction.minimumFieldMM,
      requiredMM: clearanceMM,
      confidence: "low",
      witnessMM: obstruction.witnessMM ?? undefined,
      effectiveResolutionMM: obstruction.effectiveResolutionMM ?? undefined,
      message:
        obstruction.kind === "screw_insertion"
          ? "A sampled screw insertion path lacks clearance."
          : "Enclosure material obstructs the board, its keep-outs or straight insertion.",
    });
  }
  const inverse = transformMatrix(base.transform).invert();
  const fromPost = (world: Vec3) => {
    const local = new Vector3(...world)
      .divideScalar(sizing.millimetresPerModelUnit)
      .applyMatrix4(inverse)
      .multiplyScalar(sizing.millimetresPerModelUnit);
    const y = local.y - componentSurfaceMm(base);
    return intent.features?.some(
      ({ definition: d }) =>
        d.kind === "mounting" &&
        y >= d.floorOffsetMm - eps &&
        y <= d.floorOffsetMm + d.heightMm + eps &&
        d.centresMm.some(
          ([x, z]) => Math.hypot(local.x - x, local.z - z) <= d.outerDiameterMm / 2 + eps,
        ),
    );
  };
  const components = { base: 0, lid: 0 };
  let wallCoverage = true;
  for (const [role, targetId] of [
    ["base", baseId],
    ["lid", lidId],
  ] as const) {
    const report = await inspectPrintability(
      editor,
      {
        id: targetId,
        minWallMM,
        minFeatureMM: minWallMM,
        // Only connectivity and wall evidence is consumed from this scan.
        minClearanceMM: Math.max(clearanceMM, Number.EPSILON),
      },
      signal,
      check,
    );
    check();
    components[role] = report.components;
    const effectiveResolutionMM = report.effectiveResolutionMM;
    if (!report.components)
      warnings.push(`No solid samples in the ${role}. Connectivity is unknown.`);
    if (report.minimumWallMM === null) {
      wallCoverage = false;
      warnings.push(`No opposite surfaces resolved in the ${role}. Local thickness is unknown.`);
    }
    for (const found of report.issues) {
      if (found.kind === "disconnected_geometry")
        issue({
          kind: found.kind,
          targetId,
          confidence: "low",
          effectiveResolutionMM,
          measuredMM: null,
          requiredMM: null,
          witnessMM: found.firstSamplesMM[1],
          message: `The ${role} contains ${found.components} sampled islands of material.`,
        });
      if (found.kind !== "thin_wall") continue;
      const { startMM, endMM, widthMM } = found.section;
      const witnessMM = new Vector3(...startMM).lerp(new Vector3(...endMM), 0.5).toArray();
      // A valid bored post may be thinner than its supporting enclosure.
      // Use its own wall test. Ignore interpolation noise and duplicates
      // of a nominal side-wall violation.
      if (role === "base" && fromPost(witnessMM)) continue;
      const limit = role === "base" ? Math.min(nominalWallMM, minWallMM) : minWallMM;
      if (widthMM + Math.max(eps, 0.001 * effectiveResolutionMM) < limit)
        issue({
          kind: "local_thinning",
          targetId,
          confidence: "low",
          measuredMM: widthMM,
          requiredMM: minWallMM,
          effectiveResolutionMM,
          witnessMM,
          message: `A sampled ${role} section is below the requested wall thickness.`,
        });
    }
    // A thinner post section can be the only sampled minimum. The nominal
    // floor still has its own minimum, independent of the post wall rule.
    if (
      role === "base" &&
      p.floorThicknessMm + eps < minWallMM &&
      !issues.some((i) => i.kind === "local_thinning" && i.targetId === baseId)
    )
      issue({
        kind: "local_thinning",
        targetId: baseId,
        measuredMM: p.floorThicknessMm,
        requiredMM: minWallMM,
        confidence: "high",
        message: "The nominal enclosure floor is thinner than the requested minimum wall.",
      });
  }
  return {
    revision,
    units: "mm" as const,
    nominalWallMM,
    minimumPostWallMM,
    marginsMM,
    board,
    others: neighbours,
    components,
    access,
    coverage: {
      walls: wallCoverage,
      connectivity: components.base > 0 && components.lid > 0,
      requestedOpening: featureId === undefined || matchedPort,
      screwHoles: screwDiameterMM === undefined || holes.length > 0,
    },
    issues,
    warnings,
  };
}
