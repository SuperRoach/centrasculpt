import { z } from "zod";
import { type ExportProgress, ExportWork } from "./export-mesh";
import type { IndependentLayers } from "./independent-layers";
import { type ManufacturingFit, measureManufacturingFit } from "./manufacturing-fit";
import { measureSupports, type SupportMeasurements } from "./manufacturing-support";
import { measurePrintGeometry } from "./printability-analysis";
import { spatialField } from "./spatial-field";
import type { Vec3 } from "./transform";

const dimension = z.number().positive().max(10000);
const diameter = dimension.max(1000);
const coupon = z.strictObject({ nominalDiameterMM: diameter, measuredDiameterMM: diameter });
export const manufacturingProfileSchema = z.strictObject({
  name: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .refine((s) => !/\p{Cc}/u.test(s)),
  process: z.enum(["fdm", "resin", "other"]),
  minWallMM: dimension,
  minFeatureMM: dimension,
  minClearanceMM: diameter,
  holeCompensationMM: z.number().min(-10).max(10),
  maxBridgeMM: z.number().min(0).max(10000),
  maxOverhangDeg: z.number().min(0).max(90),
  coupon: coupon
    .refine(
      (c) => Math.abs(c.nominalDiameterMM - c.measuredDiameterMM) <= 10,
      "Coupon compensation must be within ±10 mm.",
    )
    .optional(),
  validationCoupon: coupon.extend({ toleranceMM: diameter.max(10) }).optional(),
});
export type ManufacturingProfile = z.infer<typeof manufacturingProfileSchema>;

// Illustrative screening inputs, deliberately independent of project and export settings.
export const manufacturingPresets = Object.freeze({
  fdm: Object.freeze({
    name: "FDM example",
    process: "fdm",
    minWallMM: 1.2,
    minFeatureMM: 0.8,
    minClearanceMM: 0.35,
    holeCompensationMM: 0.2,
    maxBridgeMM: 20,
    maxOverhangDeg: 45,
  }),
  resin: Object.freeze({
    name: "Resin example",
    process: "resin",
    minWallMM: 0.6,
    minFeatureMM: 0.4,
    minClearanceMM: 0.08,
    holeCompensationMM: 0,
    maxBridgeMM: 5,
    maxOverhangDeg: 35,
  }),
} satisfies Record<string, ManufacturingProfile>);

const id = z.string().min(1).max(128);
const requestSchema = z.strictObject({
  type: z.literal("manufacturing"),
  id,
  otherId: id.optional(),
  screwDiameterMM: diameter.optional(),
  buildAxis: z.enum(["+X", "-X", "+Y", "-Y", "+Z", "-Z"]).default("+Y"),
  profiles: z
    .array(z.union([z.enum(["fdm", "resin"]), manufacturingProfileSchema]))
    .min(1)
    .max(2),
});
export type ManufacturingRequest = z.input<typeof requestSchema>;
type Check = {
  kind:
    | "components"
    | "wall"
    | "feature"
    | "gap"
    | "bridge"
    | "overhang"
    | "fit"
    | "post_wall"
    | "hole"
    | "screw_fit"
    | "coupon";
  status: "issue" | "ok" | "unknown";
  measured: number | null;
  limit: number;
  comparison: "min" | "max";
  unit: "mm" | "deg" | "count";
  message: string;
  sourceId?: string;
  holeIndex?: number;
  witnessMM?: Vec3;
};
type Geometry = Omit<Awaited<ReturnType<typeof measurePrintGeometry>>, "additional">;
type Evidence = Geometry &
  ManufacturingFit & { supports: SupportMeasurements; screwDiameterMM?: number };
const display = (n: number) => Number(n.toFixed(4));

function evaluate(profile: ManufacturingProfile, evidence: Evidence) {
  const { solid, gap, components, supports, fit, screwDiameterMM } = evidence;
  const checks: Check[] = [];
  const { minWallMM, minFeatureMM, minClearanceMM, coupon, validationCoupon } = profile;
  // A hole printed too small needs a positive *diameter* allowance. At an
  // existing surface each side sees only half of the measured bias.
  const offset = coupon
    ? coupon.nominalDiameterMM - coupon.measuredDiameterMM
    : profile.holeCompensationMM;
  const check = (
    kind: Check["kind"],
    label: string,
    measured: number | null,
    limit: number,
    {
      comparison = "min",
      unit = "mm",
      witnessMM,
      hole,
      unknown,
    }: {
      comparison?: Check["comparison"];
      unit?: Check["unit"];
      witnessMM?: Vec3;
      hole?: ManufacturingFit["holes"][number];
      unknown?: string;
    } = {},
  ) => {
    const margin =
      measured === null ? null : comparison === "min" ? measured - limit : limit - measured;
    const status = margin === null || unknown ? "unknown" : margin < -1e-6 ? "issue" : "ok";
    const suffix = unit === "mm" ? " mm" : unit === "deg" ? "°" : "";
    const threshold = `${comparison === "min" ? "minimum" : "maximum"} ${display(limit)}${suffix}`;
    const reading = measured === null ? "unresolved" : `${display(measured)}${suffix}`;
    const message = [`${label} · ${reading}, ${threshold}.`, unknown].filter(Boolean).join(" ");
    const result: Check = {
      kind,
      status,
      measured,
      limit,
      comparison,
      unit,
      message,
      ...(witnessMM && { witnessMM }),
      ...(hole && { sourceId: hole.sourceId, holeIndex: hole.holeIndex }),
    };
    checks.push(result);
    return result;
  };
  let calibrationWarning: string | undefined;
  if (validationCoupon) {
    const { nominalDiameterMM, measuredDiameterMM, toleranceMM } = validationCoupon;
    const error = Math.abs(Math.max(0, nominalDiameterMM - offset) - measuredDiameterMM);
    if (
      check("coupon", "Validation coupon diameter error", error, toleranceMM, { comparison: "max" })
        .status === "issue"
    )
      calibrationWarning = "Validation coupon exceeds tolerance. Recheck the hole compensation.";
  }
  check("components", "Connected bodies", components || null, 1, {
    comparison: "max",
    unit: "count",
    witnessMM: evidence.firstSamplesMM[1],
  });
  check("wall", "Wall thickness", solid?.widthMM ?? null, minWallMM, { witnessMM: solid?.startMM });
  const feature = !solid || (gap && gap.widthMM < solid.widthMM) ? gap : solid;
  check("feature", "Smallest solid or void", feature?.widthMM ?? null, minFeatureMM, {
    witnessMM: feature?.startMM,
  });
  check("gap", "Internal gap", gap?.widthMM ?? null, minClearanceMM, { witnessMM: gap?.startMM });
  check("bridge", "Unsupported bridge span", supports.maxBridgeMM, profile.maxBridgeMM, {
    comparison: "max",
    witnessMM: supports.bridgeWitnessMM,
  });
  check("overhang", "Overhang from vertical", supports.maxOverhangDeg, profile.maxOverhangDeg, {
    comparison: "max",
    unit: "deg",
    witnessMM: supports.overhangWitnessMM,
  });
  if (fit) {
    const gapMM = fit.minimumClearanceMM;
    const uncertain =
      gapMM !== null &&
      gapMM > 0 &&
      !fit.sampledPenetration &&
      (fit.uncertaintyMM === null || Math.abs(gapMM - minClearanceMM) <= fit.uncertaintyMM);
    check("fit", fit.kind === "lid" ? "Lid fit" : "Part separation", gapMM, minClearanceMM, {
      unknown: uncertain ? "Within measurement uncertainty." : undefined,
    });
  }
  const holes = evidence.holes.map((hole) => {
    const { diameterMM, radialClearanceMM, wallMM, centreMM } = hole;
    const predictedDiameterMM = diameterMM === null ? null : Math.max(0, diameterMM - offset);
    const predictedRadialClearanceMM =
      radialClearanceMM === null || screwDiameterMM === undefined
        ? null
        : Math.max(-screwDiameterMM / 2, radialClearanceMM - offset / 2);
    const minimumModelDiameterMM = Math.max(
      0,
      Math.max(
        minFeatureMM,
        screwDiameterMM === undefined ? 0 : screwDiameterMM + 2 * minClearanceMM,
      ) + offset,
    );
    const label = `Post ${hole.holeIndex + 1}`;
    const location = { witnessMM: centreMM, hole };
    check("post_wall", `${label} wall`, wallMM, minWallMM, location);
    check("hole", `${label} predicted bore`, predictedDiameterMM, minFeatureMM, {
      ...location,
      unknown: calibrationWarning,
    });
    if (screwDiameterMM !== undefined)
      check(
        "screw_fit",
        `${label} predicted radial clearance`,
        predictedRadialClearanceMM,
        minClearanceMM,
        { ...location, unknown: calibrationWarning },
      );
    return {
      sourceId: hole.sourceId,
      holeIndex: hole.holeIndex,
      predictedDiameterMM,
      predictedRadialClearanceMM,
      minimumModelDiameterMM,
    };
  });
  if (!holes.length && screwDiameterMM !== undefined)
    check("screw_fit", "Predicted screw clearance", null, minClearanceMM);
  const belowResolution =
    Math.min(minWallMM, minFeatureMM, minClearanceMM) < evidence.effectiveResolutionMM;
  return {
    profile,
    effectiveHoleCompensationMM: offset,
    belowResolution,
    checks,
    holes,
    issueCount: checks.filter((c) => c.status === "issue").length,
    unknownCount: checks.filter((c) => c.status === "unknown").length,
  };
}

function differences(results: ReturnType<typeof evaluate>[]) {
  const [a, b] = results;
  if (!b) return [];
  return a.checks.flatMap((first) => {
    const second = b.checks.find((c) => c.kind === first.kind && c.sourceId === first.sourceId);
    if (!second || first.status === second.status) return [];
    return [
      {
        kind: first.kind,
        sourceId: first.sourceId,
        first: first.status,
        second: second.status,
        message: `${a.profile.name} (${first.status}) ${first.message} ${b.profile.name} (${second.status}) ${second.message}`,
      },
    ];
  });
}

/** One read at project scale. Every profile sees exactly the same samples. */
export async function analyseManufacturing(
  editor: IndependentLayers,
  request: ManufacturingRequest,
  signal?: AbortSignal,
  progress?: (p: ExportProgress) => void,
  assertCurrent?: () => void,
) {
  const input = requestSchema.parse(request);
  if (input.id === input.otherId) throw new Error("Choose two different objects.");
  const profiles = input.profiles.map((p) =>
    typeof p === "string" ? { ...manufacturingPresets[p] } : p,
  );
  const revision = editor.modellingRevision;
  const work = new ExportWork(
    signal,
    () => {
      assertCurrent?.();
      return !editor.modellingBusy && editor.recoveryReady && editor.modellingRevision === revision;
    },
    progress,
    true,
  );
  work.check();
  const { additional: supports, ...geometry } = await measurePrintGeometry(
    spatialField(editor, input.id),
    work,
    (field, grid, task) => measureSupports(field, grid, task, input.buildAxis),
  );
  if (!supports) throw new Error("Could not measure supports.");
  const fit = await measureManufacturingFit(editor, input, signal, () => work.check());
  work.check();
  const evidence = { ...geometry, ...fit, supports, screwDiameterMM: input.screwDiameterMM };
  const results = profiles.map((p) => evaluate(p, evidence));
  const warnings = [
    "Sampled model at 1:1 project scale. Check the sliced part and measure printed coupons before relying on fit.",
    "Bridges use horizontal spans with supports on both ends. Diagonal, curved or narrow regions can be missed. Unresolved means no measurement.",
    ...fit.warnings,
  ];
  if (!geometry.components)
    warnings.push("No solid samples. Connectivity and dimensions are unknown.");
  if (geometry.skip > 1 || supports.unresolvedSamples)
    warnings.push("Some surface samples were skipped or could not be resolved.");
  if (results.some((r) => r.belowResolution))
    warnings.push("One or more limits are below the effective grid resolution.");
  if (results.some((r) => !r.profile.validationCoupon))
    warnings.push(
      "Some hole allowances have no independent coupon check. Presets are illustrative.",
    );
  if (results.some((r) => r.checks.some((c) => c.kind === "coupon" && c.status === "issue")))
    warnings.push(
      "A validation coupon exceeded tolerance. Affected bore predictions are unverified.",
    );
  return {
    type: "manufacturing" as const,
    id: input.id,
    otherId: input.otherId,
    units: "mm" as const,
    approximate: true as const,
    ...evidence,
    results,
    differences: differences(results),
    warnings,
  };
}
