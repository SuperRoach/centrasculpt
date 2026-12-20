import { z } from "zod";
import { componentOpening } from "./component-openings";
import { type ComponentReference, functionalFeatures } from "./component-references";
import { type ComponentHost, refitMounting } from "./component-view";
import {
  type DesignInspection,
  type DesignIssue,
  designInspectionSchema,
  inspectDesignIssues,
} from "./design-issues";
import type { EnclosureFeatureChange, FeatureDefinition } from "./enclosure-features";
import type { EnclosureParameters } from "./enclosure-recipe";
import type { IndependentLayers } from "./independent-layers";
import type { BatchOptions, BatchReport, ModellingAPI, ModellingResult } from "./modelling-api";
import { type PostEvidence, type PostVerification, verifyPosts } from "./post-verification";

export const correctionSchema = z.strictObject({
  type: z.literal("correction"),
  input: designInspectionSchema,
  candidateId: z.string().min(1).max(256),
});
export type CorrectionRecipe = z.infer<typeof correctionSchema>;
export type CorrectionOptions = BatchOptions & { crossCheckSTL?: boolean };
type Inspection = Awaited<ReturnType<typeof inspectDesignIssues>>;
export type CorrectionCandidate = {
  recipe: CorrectionRecipe;
  title: string;
  changes: string[];
  resolved: string[];
  introduced: string[];
  remaining: string[];
  confidence: "high" | "low";
  intentChanges: number;
  dimensionalChangeMM: number;
  minimumPostWallMM: number | null;
  minimumRadialClearanceMM: number | null;
};
export type CorrectionVerification = {
  status: "verified" | "remaining_issues" | "insufficient_evidence" | "mesh_mismatch";
  scope: "model" | "model_and_stl";
  issues: DesignIssue[];
  warnings: string[];
  posts: PostVerification | null;
  marginsMM: Inspection["marginsMM"];
  nominalWallMM: number;
  components: Inspection["components"];
  coverage: Inspection["coverage"];
  access: Inspection["access"];
};
export type CorrectionResult = BatchReport & {
  correction: CorrectionCandidate;
  verification: CorrectionVerification;
  partIds: { base: string; lid: string };
};
type Alternative = {
  id: string;
  title: string;
  changes: string[];
  intentChanges: number;
  dimensionalChangeMM: number;
  resolves: DesignIssue["kind"][];
  parameters?: EnclosureParameters;
  edits?: EnclosureFeatureChange[];
  position?: [number, number];
};
type Rejection = { id: string; reason: string };
const round = (v: number) => Number(v.toFixed(6));
const ceil = (v: number) => Math.ceil(v * 1000 - 1e-8) / 1000;

function projectPort(board: ComponentReference, host: ComponentHost, prior: FeatureDefinition) {
  if (prior.kind !== "cutout" || !prior.association) throw new Error("Select a linked port.");
  const link = prior.association;
  if (
    link.partId !== host.id ||
    link.printableIds ||
    link.measurements.plunger ||
    link.measurements.travel !== undefined
  )
    throw new Error("Review button assemblies and cross-part links separately.");
  const nominal = functionalFeatures(board.preset).find((f) => f.id === link.featureId);
  const feature = {
    ...(nominal ?? {
      id: link.featureId,
      name: link.featureId,
      type: "port" as const,
      confidence: "user-measured" as const,
    }),
    ...link.axes,
  };
  const { opening } = componentOpening(board, host, feature, link.measurements);
  return { ...opening, name: prior.name };
}

/** Alternatives contain only internally generated edits. The external recipe
 * chooses a stable key, never arbitrary geometry, scores or verification data. */
function alternatives(
  editor: IndependentLayers,
  api: ModellingAPI,
  input: DesignInspection,
  before: Inspection,
) {
  const { baseId, lidId, componentId, minPostWallMM, clearanceMM } = input;
  const state = api.enclosure.inspect(baseId, lidId);
  const p = state.parameters;
  const base = editor.project.layerStack.get(baseId);
  const board = editor.display.components.find((r) => r.id === componentId);
  if (!board || board.hostId !== baseId)
    throw new Error("Choose a board hosted by this enclosure.");
  const plans: Alternative[] = [];
  const rejected: Rejection[] = [];
  const found = (kind: DesignIssue["kind"], id?: string) =>
    before.issues.find((i) => i.kind === kind && (!id || i.targetId === id));
  const linked = state.features.filter(
    (f) => f.definition.association?.componentId === componentId,
  );
  const project = (parameters: EnclosureParameters) => {
    const edits: EnclosureFeatureChange[] = [];
    const host: ComponentHost = {
      id: baseId,
      transform: base.transform,
      assemblyPart: {
        clearanceMM: parameters.lid.clearanceMm,
        enclosure: { role: "base", parameters },
      },
    };
    for (const { definition, sourceIds } of state.features) {
      if (definition.kind !== "cutout" || !definition.association) continue;
      const owner = editor.display.components.find(
        (c) => c.id === definition.association?.componentId,
      );
      if (!owner || definition.association.manuallyEdited)
        throw new Error("Review missing or manually edited ports before resizing.");
      edits.push({
        type: "set",
        attachmentId: sourceIds[0],
        definition: projectPort(owner, host, definition),
      });
    }
    return edits;
  };
  for (const {
    definition: d,
    sourceIds: [id],
  } of linked) {
    if (d.kind === "cutout") {
      if (!found("stale_opening", id)) continue;
      try {
        const next = projectPort(board, base, d);
        const changes = [
          `Reproject ${d.name} onto ${next.anchor} at U ${round(next.uMm)}, V ${round(next.vMm)} mm.`,
        ];
        if (d.association?.manuallyEdited)
          changes.push("This replaces manual changes with the saved connector measurements.");
        plans.push({
          id: `port:${id}`,
          title: `Realign ${d.name}`,
          changes,
          resolves: ["stale_opening"],
          intentChanges: d.association?.manuallyEdited ? 2 : 0,
          dimensionalChangeMM:
            Math.hypot(next.uMm - d.uMm, next.vMm - d.vMm) +
            Math.abs(d.widthMm - next.widthMm) +
            Math.abs(d.heightMm - next.heightMm),
          edits: [{ type: "set", attachmentId: id, definition: next }],
        });
      } catch (e) {
        rejected.push({ id, reason: message(e) });
      }
      continue;
    }
    const bore = found("undersized_bore", id);
    const thin = found("thin_post_wall", id);
    const align = found("stale_posts", id);
    const reconnect = found("disconnected_geometry", baseId);
    if (!bore && !thin && !align && !reconnect) continue;
    try {
      const next = refitMounting(d, board, base);
      for (const allowance of bore ? [0, 0.1, 0.2] : [0]) {
        const diameter = bore
          ? ceil((bore.requiredMM ?? d.boreDiameterMm) + allowance)
          : d.boreDiameterMm;
        const outer = Math.max(d.outerDiameterMm, ceil(diameter + 2 * minPostWallMM));
        const changes: string[] = [];
        if (bore)
          changes.push(
            `Bore Ø ${d.boreDiameterMm} → ${diameter} mm. Added diameter beyond target ${allowance} mm.`,
          );
        if (outer !== d.outerDiameterMm) changes.push(`Post Ø ${d.outerDiameterMm} → ${outer} mm.`);
        if (align || reconnect)
          changes.push(
            "Rebuild the linked posts and bores from the board holes and seat them on the floor.",
          );
        changes.push(`Nominal radial post wall ${round((outer - diameter) / 2)} mm.`);
        plans.push({
          id: `mount:${id}:${diameter}:${outer}`,
          title: bore
            ? `Set post bores to ${diameter} mm`
            : thin
              ? `Increase post diameter to ${outer} mm`
              : "Reseat linked posts",
          changes,
          resolves: ["undersized_bore", "thin_post_wall", "stale_posts", "disconnected_geometry"],
          intentChanges: Number(outer !== d.outerDiameterMm) + Number(!!bore),
          dimensionalChangeMM: diameter - d.boreDiameterMm + outer - d.outerDiameterMm,
          edits: [
            {
              type: "set",
              attachmentId: id,
              definition: { ...next, boreDiameterMm: diameter, outerDiameterMm: outer },
            },
          ],
        });
      }
    } catch (e) {
      rejected.push({ id, reason: message(e) });
    }
  }
  const wall = found("thin_wall"),
    height = found("insufficient_height");
  if (wall || height) {
    const next = structuredClone(p);
    const changes: string[] = [];
    if (wall) {
      next.wallThicknessMm = ceil(Math.max(input.minWallMM, state.constraints?.minWallMm ?? 0));
      changes.push(
        `Side wall ${p.wallThicknessMm} → ${next.wallThicknessMm} mm. Keep cavity width and depth.`,
      );
      if (p.cornerRadiusMm) {
        next.cornerRadiusMm = round(p.cornerRadiusMm + next.wallThicknessMm - p.wallThicknessMm);
        changes.push(
          `Outer corner radius ${p.cornerRadiusMm} → ${next.cornerRadiusMm} mm to retain the inner corner.`,
        );
      }
    }
    if (height || (wall && p.lid.type === "slide-on")) {
      const extra = p.lid.type === "slide-on" ? (next.wallThicknessMm - p.wallThicknessMm) / 2 : 0;
      next.innerHeightMm = ceil((height?.requiredMM ?? p.innerHeightMm) + extra);
      if (next.innerHeightMm !== p.innerHeightMm)
        changes.push(`Inside height ${p.innerHeightMm} → ${next.innerHeightMm} mm.`);
    }
    try {
      const edits = project(next);
      if (edits.length)
        changes.push(`Reproject ${edits.length} linked opening(s) on the revised walls.`);
      plans.push({
        id: "resize",
        title: "Resize the enclosure",
        changes,
        parameters: next,
        edits,
        resolves: ["thin_wall", "insufficient_height"],
        intentChanges: changes.length,
        dimensionalChangeMM:
          next.wallThicknessMm - p.wallThicknessMm + next.innerHeightMm - p.innerHeightMm,
      });
    } catch (e) {
      rejected.push({ id: "resize", reason: message(e) });
    }
  }
  const conflict = found("component_collision");
  if (conflict || found("board_fit")) {
    const points = new Map<string, [number, number]>();
    const add = (dx: number, dz: number) => {
      if (Math.hypot(dx, dz) < 1e-6) return;
      const position: [number, number] = [
        round(board.positionMm[0] + dx),
        round(board.positionMm[2] + dz),
      ];
      points.set(position.join(","), position);
    };
    const { minMM, maxMM } = before.board;
    add(-(minMM[0] + maxMM[0]) / 2, -(minMM[2] + maxMM[2]) / 2);
    const obstacle = before.others.find((o) => o.id === conflict?.obstacleId);
    if (obstacle)
      for (const axis of [0, 2]) {
        const offsets = [
          obstacle.minMM[axis] - maxMM[axis] - clearanceMM,
          obstacle.maxMM[axis] - minMM[axis] + clearanceMM,
        ];
        for (const d of offsets) add(axis === 0 ? d : 0, axis === 2 ? d : 0);
      }
    for (const [id, position] of points) {
      plans.push({
        id: `move:${id}`,
        title: `Move board to X/Z ${id} mm`,
        changes: [
          `Set board X/Z to ${id} mm and refit its linked features. Preserve the floor gap.`,
        ],
        resolves: ["board_fit", "component_collision"],
        position,
        intentChanges: 1,
        dimensionalChangeMM: Math.hypot(
          position[0] - board.positionMm[0],
          position[1] - board.positionMm[2],
        ),
      });
    }
    if (!points.size)
      rejected.push({
        id: "move",
        reason:
          "No lateral movement can improve these margins. Review the board gap or enclosure dimensions.",
      });
  }
  for (const issue of before.issues) {
    if (
      issue.kind === "local_thinning" ||
      issue.kind === "obstructed_access" ||
      issue.kind === "pcb_hole_clearance" ||
      (issue.kind === "disconnected_geometry" &&
        !plans.some((p) => p.resolves.includes(issue.kind)))
    )
      rejected.push({
        id: issue.id,
        reason: `${issue.message} Inspect this feature manually. No safe parametric correction was identified.`,
      });
  }
  return { plans, rejected };
}

function message(e: unknown) {
  return e instanceof Error ? e.message : "Invalid correction.";
}

export async function verifyDesign(
  editor: IndependentLayers,
  input: DesignInspection,
  options: CorrectionOptions,
  assertCurrent?: () => void,
): Promise<CorrectionVerification> {
  const report = await inspectDesignIssues(editor, input, options.signal, assertCurrent);
  const hasPosts = report.minimumPostWallMM !== null;
  const checkMesh = options.crossCheckSTL === true;
  const posts = hasPosts
    ? await verifyPosts(editor, input, checkMesh, options.signal, assertCurrent)
    : null;
  const pass = (e: PostEvidence | null | undefined) =>
    input.screwDiameterMM === undefined ? e?.wallPass : e?.pass;
  const source = pass(posts?.source),
    mesh = pass(posts?.mesh);
  const warnings = [...report.warnings, ...(posts?.warnings ?? [])];
  if (!hasPosts && checkMesh) warnings.push("STL verification requires linked posts.");
  const status =
    report.issues.length || source === false
      ? "remaining_issues"
      : checkMesh && mesh === false
        ? "mesh_mismatch"
        : Object.values(report.coverage).includes(false) ||
            (hasPosts && source !== true) ||
            (!hasPosts && input.screwDiameterMM !== undefined) ||
            (checkMesh && mesh !== true)
          ? "insufficient_evidence"
          : "verified";
  return {
    status,
    scope: checkMesh ? "model_and_stl" : "model",
    issues: report.issues,
    warnings,
    posts,
    marginsMM: report.marginsMM,
    nominalWallMM: report.nominalWallMM,
    components: report.components,
    coverage: report.coverage,
    access: report.access,
  };
}

function compare(
  input: DesignInspection,
  before: Inspection,
  after: CorrectionVerification,
  plan: Alternative,
): CorrectionCandidate {
  const ids = new Set(before.issues.map((i) => i.id));
  const still = new Set(after.issues.map((i) => i.id));
  const resolved = before.issues.filter((i) => !still.has(i.id));
  const introduced = after.issues.filter((i) => !ids.has(i.id));
  if (introduced.length) throw new Error(`Introduces a new finding. ${introduced[0].message}`);
  for (const issue of after.issues) {
    const previous = before.issues.find((i) => i.id === issue.id);
    if (!previous) continue;
    if (
      previous.obstacleId !== issue.obstacleId ||
      (previous.measuredMM !== null &&
        previous.requiredMM !== null &&
        issue.measuredMM !== null &&
        issue.requiredMM !== null &&
        issue.requiredMM - issue.measuredMM > previous.requiredMM - previous.measuredMM + 1e-6)
    )
      throw new Error(`Worsens or shifts an existing problem. ${issue.message}`);
  }
  if (
    Object.keys(before.coverage).some((key) => {
      const field = key as keyof Inspection["coverage"];
      return before.coverage[field] && !after.coverage[field];
    })
  )
    throw new Error("The proposed change loses measurement coverage.");
  if (!resolved.some((i) => plan.resolves.includes(i.kind)))
    throw new Error("The proposed change did not resolve the target issue.");
  if (plan.id.startsWith("mount:")) {
    const post = after.posts?.source;
    if (post?.wallPass !== true || (input.screwDiameterMM !== undefined && post.screwPass !== true))
      throw new Error("Post sections do not demonstrate the required wall and screw clearance.");
  }
  return {
    recipe: { type: "correction", input, candidateId: plan.id },
    title: plan.title,
    changes: plan.changes,
    resolved: resolved.map((i) => i.id),
    introduced: introduced.map((i) => i.id),
    remaining: [...still],
    confidence:
      resolved.some((i) => i.confidence === "low") ||
      after.status === "insufficient_evidence" ||
      after.status === "mesh_mismatch"
        ? "low"
        : "high",
    intentChanges: plan.intentChanges,
    dimensionalChangeMM: round(plan.dimensionalChangeMM),
    minimumPostWallMM: after.posts?.source.minimumPostWallMM ?? null,
    minimumRadialClearanceMM: after.posts?.source.minimumRadialClearanceMM ?? null,
  };
}

export function rankCorrections(a: CorrectionCandidate, b: CorrectionCandidate) {
  return (
    a.introduced.length - b.introduced.length ||
    b.resolved.length - a.resolved.length ||
    Number(a.confidence === "low") - Number(b.confidence === "low") ||
    a.intentChanges - b.intentChanges ||
    a.dimensionalChangeMM - b.dimensionalChangeMM ||
    (a.recipe.candidateId < b.recipe.candidateId
      ? -1
      : a.recipe.candidateId > b.recipe.candidateId
        ? 1
        : 0)
  );
}

function meshPassed(input: DesignInspection, result: CorrectionVerification) {
  const mesh = result.posts?.mesh;
  return input.screwDiameterMM === undefined ? mesh?.wallPass === true : mesh?.pass === true;
}

async function evaluate(
  api: ModellingAPI,
  input: DesignInspection,
  before: Inspection,
  plan: Alternative,
  options: CorrectionOptions,
): Promise<ModellingResult<CorrectionResult>> {
  const { baseId, lidId, componentId } = input;
  let verification: CorrectionVerification | undefined;
  let correction: CorrectionCandidate | undefined;
  const stage: BatchOptions = {
    ...options,
    preserveSelection: true,
    validateDraft: async (snapshot) => {
      verification = await verifyDesign(snapshot, input, options);
      correction = compare(input, before, verification, plan);
      if (!options.dryRun && options.crossCheckSTL && !meshPassed(input, verification))
        throw new Error(
          "The requested STL post check did not pass. Review a different correction.",
        );
      await options.validateDraft?.(snapshot);
    },
  };
  const result = plan.position
    ? await api.enclosure.repositionBoard(baseId, lidId, componentId, plan.position, stage)
    : await api.enclosure.updateWithFeatures(
        baseId,
        lidId,
        plan.parameters,
        plan.edits ?? [],
        stage,
      );
  if (!result.ok) return result;
  if (!verification || !correction) throw new Error("Missing correction verification.");
  return { ...result, value: { ...result.value, correction, verification } };
}

export async function suggestDesignCorrections(
  editor: IndependentLayers,
  api: ModellingAPI,
  raw: DesignInspection,
  options: BatchOptions,
  check: () => void,
) {
  const input = designInspectionSchema.parse(raw);
  const before = await inspectDesignIssues(editor, input, options.signal, check);
  const { plans, rejected } = alternatives(editor, api, input, before);
  const candidates: CorrectionCandidate[] = [];
  for (const plan of plans) {
    check();
    const result = await evaluate(api, input, before, plan, {
      ...options,
      dryRun: true,
      crossCheckSTL: false,
    });
    check();
    if (result.ok) candidates.push(result.value.correction);
    else rejected.push({ id: plan.id, reason: result.error.message });
  }
  candidates.sort(rankCorrections);
  return { before, candidates, rejected };
}

// Only an explicit preview can authorize the same local host to apply the
// same request at this revision. MCP separately retains browser-only approval.
const previews = new WeakMap<IndependentLayers, { revision: string; recipes: Set<string> }>();
export async function reviewCorrection(
  editor: IndependentLayers,
  api: ModellingAPI,
  raw: CorrectionRecipe,
  options: CorrectionOptions,
  preview: boolean,
  check: () => void,
) {
  const recipe = correctionSchema.parse(raw);
  const key = JSON.stringify(recipe);
  let retained = previews.get(editor);
  if (!retained || retained.revision !== options.expectedRevision) {
    retained = { revision: options.expectedRevision, recipes: new Set() };
    previews.set(editor, retained);
  }
  if (!preview && !retained.recipes.has(key))
    throw new Error("Preview this exact correction before applying it.");
  const before = await inspectDesignIssues(editor, recipe.input, options.signal, check);
  check();
  const { plans } = alternatives(editor, api, recipe.input, before);
  const plan = plans.find((item) => item.id === recipe.candidateId);
  if (!plan) throw new Error("This candidate no longer matches a current design issue.");
  const result = await evaluate(api, recipe.input, before, plan, { ...options, dryRun: preview });
  if (result.ok && preview) {
    check();
    if (options.crossCheckSTL && !meshPassed(recipe.input, result.value.verification))
      retained.recipes.delete(key);
    else retained.recipes.add(key);
  }
  if (result.ok && !preview) previews.delete(editor);
  return result;
}
