import { Vector3 } from "three";
import { z } from "zod";
import { type ExportProgress, ExportWork } from "./export-mesh";
import type { IndependentLayers } from "./independent-layers";
import { sampleGrid, surface } from "./printability-analysis";
import {
  boundary,
  boundaryNormal,
  inspectSpatial,
  project as projectSurface,
  type SpatialPairReport,
} from "./spatial-analysis";
import { type SpatialField, spatialField, spatialGradient } from "./spatial-field";
import type { Vec3 } from "./transform";

const id = z.string().min(1).max(128);
export const inspectionSchema = z.strictObject({
  type: z.literal("visual"),
  mode: z.enum(["thickness", "clearance", "section"]),
  id,
  otherId: id.optional(),
  thresholdMM: z.number().min(0).max(1000),
  axis: z.enum(["x", "y", "z"]).optional(),
  position: z.number().min(0).max(1).optional(),
});
export type InspectionRequest = z.infer<typeof inspectionSchema>;

export type InspectionSample = {
  pointMM: Vec3;
  /** Outward surface normal, or marker orientation for sections and interior hits. */
  normal: Vec3;
  oppositeMM?: Vec3;
  valueMM: number | null;
  status: "ok" | "below" | "collision" | "unknown" | "solid" | "other";
};

export type InspectionReport = InspectionRequest & {
  units: "mm";
  approximate: true;
  effectiveResolutionMM: number;
  /** Section cell pitch or nominal spacing of the retained surface points. */
  spacingMM: number;
  minimumMM: number | null;
  belowCount: number;
  collisionCount: number;
  unknownCount: number;
  samples: InspectionSample[];
  warnings: string[];
  boundsMM: { min: Vec3; max: Vec3 };
  plane?: { axis: "x" | "y" | "z"; coordinateMM: number };
};

// Bound the result as well as the work. The same samples can cross the MCP bridge.
const surfaceBudget = 1280;
const sectionCells = 44;
const epsilon = 1e-7;

async function section(
  report: InspectionReport,
  field: SpatialField,
  other: SpatialField | undefined,
  work: ExportWork,
) {
  const axis = report.axis ?? "y",
    position = report.position ?? 0.5;
  const a = "xyz".indexOf(axis),
    u = (a + 1) % 3,
    v = (a + 2) % 3;
  const size = field.bounds.getSize(new Vector3()).toArray();
  const pitch = Math.max(size[u], size[v]) / sectionCells;
  if (!(pitch > 0 && Number.isFinite(pitch))) throw new Error("Invalid inspection bounds.");
  const count = (dim: number) => Math.min(sectionCells, Math.ceil(size[dim] / pitch));
  const width = count(u),
    height = count(v);
  const center = field.bounds.getCenter(new Vector3()).toArray();
  const coordinateMM = report.boundsMM.min[a] + size[a] * position;
  report.axis = axis;
  report.position = position;
  report.plane = { axis, coordinateMM };
  report.spacingMM = pitch;
  report.effectiveResolutionMM = Math.max(pitch, report.effectiveResolutionMM);
  const normal: Vec3 = [0, 0, 0];
  normal[a] = 1;
  for (let j = 0; j < height; j++) {
    await work.pause("Sampling section", j, height);
    for (let i = 0; i < width; i++) {
      const p: Vec3 = [0, 0, 0];
      p[a] = coordinateMM;
      p[u] = center[u] + (i - (width - 1) / 2) * pitch;
      p[v] = center[v] + (j - (height - 1) / 2) * pitch;
      const primary = field.sample(...p) < -epsilon;
      const secondary = other && other.sample(...p) < -epsilon;
      if (!primary && !secondary) continue;
      report.samples.push({
        pointMM: p,
        normal,
        valueMM: null,
        status: primary ? (secondary ? "collision" : "solid") : "other",
      });
    }
  }
}

// Follow the inward normal to the first sampled exit. Bounded increments and
// sign brackets work for sparse clay and Boolean fields without exact distances.
function opposite(field: SpatialField, p: Vector3, normal: Vector3, step: number) {
  const inside = p.clone().addScaledVector(normal, -Math.max(epsilon, step * 1e-5));
  if (field.sample(inside.x, inside.y, inside.z) >= 0) return null;
  const next = new Vector3();
  const limit = Math.ceil(field.bounds.getSize(next).length() / step) + 1;
  for (let i = 1; i <= limit; i++) {
    next.copy(p).addScaledVector(normal, -i * step);
    if (field.sample(next.x, next.y, next.z) >= 0) {
      const exit = boundary(field, inside, next);
      const outward = boundaryNormal(field, exit, Math.max(epsilon * 4, step * 0.001));
      // Grazing a corner can give arbitrarily small, misleading wall widths.
      return outward && outward.dot(normal) <= -0.5 ? exit : null;
    }
    inside.copy(next);
  }
  return null;
}

function measurement(
  pointMM: Vec3,
  normal: Vector3,
  field: SpatialField,
  other: SpatialField | undefined,
  step: number,
  thresholdMM: number,
): InspectionSample {
  const sample: InspectionSample = {
    pointMM,
    normal: normal.toArray(),
    valueMM: null,
    status: "unknown",
  };
  if (!normal.lengthSq() || Math.abs(field.sample(...pointMM)) > step * 1e-6) return sample;
  const p = new Vector3(...pointMM);
  if (other) {
    const distance = other.sample(...pointMM);
    if (distance <= epsilon) {
      // Distinguish shared interior from coincident or touching boundaries.
      const inside = p
        .clone()
        .addScaledVector(normal, -Math.max(epsilon * 4, step * 1e-5))
        .toArray();
      if (field.sample(...inside) < -epsilon && other.sample(...inside) < -epsilon)
        return { ...sample, pointMM: inside, valueMM: 0, status: "collision" };
      if (distance < -epsilon) return sample;
    }
  }
  const target = other
    ? projectSurface(other, p, Math.max(epsilon, step * 0.0001))
    : opposite(field, p, normal, step / 4);
  if (!target || (other && !boundaryNormal(other, target, Math.max(epsilon * 4, step * 1e-5))))
    return sample;
  const valueMM = p.distanceTo(target);
  return {
    pointMM,
    normal: sample.normal,
    oppositeMM: target.toArray(),
    valueMM,
    status: valueMM + epsilon < thresholdMM ? "below" : "ok",
  };
}

// Include the independent pair search. A small object can be entirely inside
// the first one, with no overlap visible at any of its surface samples.
function pairEvidence(
  report: InspectionReport,
  field: SpatialField,
  other: SpatialField,
  pair: SpatialPairReport,
) {
  report.effectiveResolutionMM = Math.max(report.effectiveResolutionMM, pair.effectiveResolutionMM);
  const h = Math.max(epsilon * 4, pair.effectiveResolutionMM * 1e-5);
  for (const pointMM of pair.collisionRegionsMM) {
    const gradient = spatialGradient(field, new Vector3(...pointMM), h);
    const normal: Vec3 = gradient.lengthSq() ? gradient.normalize().toArray() : [0, 1, 0];
    report.samples.push({ pointMM, normal, valueMM: 0, status: "collision" });
  }
  if (pair.closestPointsMM && pair.minimumSeparationMM !== null) {
    const [pointMM, oppositeMM] = pair.closestPointsMM;
    const normal = boundaryNormal(field, new Vector3(...pointMM), h);
    if (normal && boundaryNormal(other, new Vector3(...oppositeMM), h)) {
      report.samples.push({
        pointMM,
        normal: normal.toArray(),
        oppositeMM,
        valueMM: pair.minimumSeparationMM,
        status: pair.clearanceViolation ? "below" : "ok",
      });
      return;
    }
  }
  if (!pair.sampledOverlap)
    report.warnings.push("The pair search could not resolve the minimum gap.");
}

async function surfaceMap(
  report: InspectionReport,
  field: SpatialField,
  other: SpatialField | undefined,
  work: ExportWork,
) {
  const grid = await sampleGrid(field, work);
  const { step, crossings, values, counts, strides } = grid;
  const keep = Math.min(crossings, surfaceBudget - report.samples.length);
  report.spacingMM = keep ? step * Math.sqrt(crossings / keep) : step;
  report.effectiveResolutionMM = Math.max(step, report.effectiveResolutionMM);
  if (!keep) return;
  // One hit per equal-sized bucket. A fixed golden-ratio offset avoids
  // selecting just one face when a regular stride aliases paired crossings.
  const pick = (i: number) =>
    Math.floor(((i + ((0.5 + i * 0.61803398875) % 1)) * crossings) / keep);
  let ordinal = 0,
    retained = 0,
    next = pick(0);
  for (let axis = 0; axis < 3; axis++) {
    const stride = strides[axis],
      u = (axis + 1) % 3,
      v = (axis + 2) % 3;
    for (let i = 1; i < counts[u] - 1; i++) {
      for (let j = 1; j < counts[v] - 1; j++) {
        await work.pause("Measuring surface samples", retained, keep);
        const start = i * strides[u] + j * strides[v];
        for (let k = 0, index = start; k < counts[axis] - 1; k++, index += stride) {
          const inside = values[index] < 0;
          const adjacent = values[index + stride] < 0;
          if (inside === adjacent) continue;
          if (ordinal++ !== next) continue;
          const { p, normal } = surface(field, grid, axis, index);
          report.samples.push(measurement(p, normal, field, other, step, report.thresholdMM));
          if (++retained === keep) return;
          next = pick(retained);
        }
      }
    }
  }
}

/** Read committed fields on demand. No geometry, editor or undo state is retained. */
export async function inspectSamples(
  editor: IndependentLayers,
  request: InspectionRequest,
  signal?: AbortSignal,
  progress?: (p: ExportProgress) => void,
): Promise<InspectionReport> {
  if (!editor.recoveryReady || editor.modellingBusy)
    throw new Error("Finish editing before inspection.");
  const input = inspectionSchema.parse(request);
  const { id, otherId, mode, thresholdMM } = input;
  if (mode === "clearance" && !otherId) throw new Error("Choose a second object for clearance.");
  if (mode === "thickness" && otherId) throw new Error("Thickness uses only one object.");
  if (mode !== "section" && (input.axis !== undefined || input.position !== undefined))
    throw new Error("Axis and position apply only to sections.");
  const hierarchy = editor.project.layerStack.hierarchy;
  if (
    otherId &&
    (otherId === id ||
      hierarchy.descendants(id).includes(otherId) ||
      hierarchy.descendants(otherId).includes(id))
  )
    throw new Error("Choose two independent objects.");
  const revision = editor.modellingRevision;
  const work = new ExportWork(
    signal,
    () => editor.recoveryReady && !editor.modellingBusy && editor.modellingRevision === revision,
    progress,
    true,
  );
  work.check();
  const field = spatialField(editor, id);
  const other = otherId ? spatialField(editor, otherId) : undefined;
  const report: InspectionReport = {
    ...input,
    units: "mm",
    approximate: true,
    effectiveResolutionMM: Math.max(field.sourceStepMM, other?.sourceStepMM ?? 0),
    spacingMM: 0,
    minimumMM: null,
    belowCount: 0,
    collisionCount: 0,
    unknownCount: 0,
    samples: [],
    boundsMM: { min: field.bounds.min.toArray(), max: field.bounds.max.toArray() },
    warnings: ["Sampled inspection can miss small features, gaps and collisions."],
  };
  if (mode === "section") await section(report, field, other, work);
  else {
    if (otherId && other) {
      const pair = await inspectSpatial(
        editor,
        { type: "spatial.pair", id, otherId, clearanceMM: thresholdMM },
        signal,
        progress,
      );
      work.check();
      pairEvidence(report, field, other, pair);
    }
    await surfaceMap(report, field, other, work);
    if (thresholdMM < report.effectiveResolutionMM)
      report.warnings.push("Threshold is below the effective sampling resolution.");
  }
  work.check();
  for (const { status, valueMM } of report.samples) {
    if (status === "below") report.belowCount++;
    if (status === "collision") report.collisionCount++;
    if (status === "unknown") report.unknownCount++;
    if (valueMM !== null) report.minimumMM = Math.min(report.minimumMM ?? Infinity, valueMM);
  }
  if (!report.samples.length)
    report.warnings.push("No solid samples found. Geometry here is unknown.");
  if (report.unknownCount) report.warnings.push("Some surface measurements could not be resolved.");
  return report;
}
