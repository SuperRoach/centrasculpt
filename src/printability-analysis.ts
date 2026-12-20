import { Vector3 } from "three";
import { type ExportProgress, ExportWork } from "./export-mesh";
import type { IndependentLayers } from "./independent-layers";
import { inspectSpatial, type SpatialPairReport } from "./spatial-analysis";
import { type SpatialField, spatialField, spatialGradient } from "./spatial-field";
import type { Vec3 } from "./transform";

export type PrintabilityRequest = {
  id: string;
  otherId?: string;
  minWallMM: number;
  minFeatureMM: number;
  minClearanceMM: number;
};

type Section = {
  material: "solid" | "void";
  startMM: Vec3;
  endMM: Vec3;
  widthMM: number;
};

type PrintabilityIssue =
  | { kind: "disconnected_geometry"; components: number; firstSamplesMM: Vec3[] }
  | {
      kind: "thin_wall" | "small_feature" | "insufficient_clearance";
      thresholdMM: number;
      section: Section;
    }
  | {
      kind: "insufficient_clearance";
      thresholdMM: number;
      otherId: string;
      minimumSeparationMM: number;
    };

export type PrintabilityReport = PrintabilityRequest & {
  units: "mm";
  approximate: true;
  gridSpacingMM: number;
  effectiveResolutionMM: number;
  belowResolution: boolean;
  gridSamples: number;
  solidSamples: number;
  components: number;
  minimumWallMM: number | null;
  minimumGapMM: number | null;
  minimumFeatureMM: number | null;
  fit?: SpatialPairReport;
  issues: PrintabilityIssue[];
  warnings: string[];
};

// Keep an outside guard sample on every face. The field grid and flood queue
// occupy at most 99³ × 12 bytes, independent of model units or requested limits.
const INTERIOR = 97;
const SECTION_BUDGET = 65536;
const isSolid = (distance: number) => distance < 0;

export async function sampleGrid(field: SpatialField, work: ExportWork) {
  const size = field.bounds.getSize(new Vector3()).toArray();
  const step = Math.max(...size) / INTERIOR;
  if (!(step > 0 && Number.isFinite(step))) throw new Error("Invalid inspection bounds.");
  const counts = size.map((v) => Math.min(INTERIOR, 2 * Math.ceil((v / step - 1) / 2) + 1) + 2);
  const [nx, ny, nz] = counts;
  const strides = [1, nx, nx * ny];
  const origin = field.bounds
    .getCenter(new Vector3())
    .toArray()
    .map((v, i) => v - ((counts[i] - 1) / 2) * step);
  const values = new Float64Array(nx * ny * nz);
  let solidSamples = 0,
    crossings = 0;
  for (let z = 0, index = 0; z < nz; z++) {
    for (let y = 0; y < ny; y++) {
      await work.pause("Sampling printable solid", index, values.length);
      for (let x = 0; x < nx; x++, index++) {
        const d = field.sample(origin[0] + x * step, origin[1] + y * step, origin[2] + z * step);
        if (!Number.isFinite(d)) throw new Error("Invalid distance while inspecting printability.");
        values[index] = d;
        const inside = isSolid(d);
        if (inside) {
          if (!x || !y || !z || x === nx - 1 || y === ny - 1 || z === nz - 1)
            throw new Error("Inspection bounds truncate the solid.");
          solidSamples++;
        }
        if (x && inside !== isSolid(values[index - 1])) crossings++;
        if (y && inside !== isSolid(values[index - nx])) crossings++;
        if (z && inside !== isSolid(values[index - nx * ny])) crossings++;
      }
    }
  }
  const point = (index: number): Vec3 => [
    origin[0] + (index % nx) * step,
    origin[1] + (Math.floor(index / nx) % ny) * step,
    origin[2] + Math.floor(index / (nx * ny)) * step,
  ];
  return { values, counts, strides, point, step, solidSamples, crossings };
}
export type Grid = Awaited<ReturnType<typeof sampleGrid>>;

// Refine a bracketed zero crossing. In a CSG stack the field need not be an
// exact distance, especially near the midpoint of a thin wall.
export function surface(field: SpatialField, grid: Grid, axis: number, index: number) {
  const { values, point, strides, step } = grid;
  const p = point(index);
  let lo = p[axis],
    hi = lo + step;
  let a = values[index],
    b = values[index + strides[axis]];
  for (let iteration = 0; iteration < 21; iteration++) {
    p[axis] = iteration % 2 === 0 ? lo + ((hi - lo) * a) / (a - b) : (lo + hi) / 2;
    const d = field.sample(...p);
    if (Math.abs(d) < step * 1e-7) break;
    if (isSolid(d) === isSolid(a)) {
      lo = p[axis];
      a = d;
    } else {
      hi = p[axis];
      b = d;
    }
  }
  const normal = spatialGradient(field, new Vector3(...p), step * 0.001).normalize();
  return { p, normal };
}

async function sections(field: SpatialField, grid: Grid, work: ExportWork) {
  let solid: Section | undefined, gap: Section | undefined;
  const { values, counts, strides, crossings } = grid;
  const skip = Math.max(1, Math.ceil(crossings / (SECTION_BUDGET - 1)));
  let solids = 0,
    gaps = 0;
  for (let axis = 0; axis < 3; axis++) {
    const stride = strides[axis],
      u = (axis + 1) % 3,
      v = (axis + 2) % 3;
    for (let i = 1; i < counts[u] - 1; i++) {
      for (let j = 1; j < counts[v] - 1; j++) {
        await work.pause("Inspecting opposing surfaces", solids + gaps, crossings);
        const start = i * strides[u] + j * strides[v];
        let previous = -1;
        for (let k = 0, index = start; k < counts[axis] - 1; k++, index += stride) {
          const inside = isSolid(values[index]);
          if (inside === isSolid(values[index + stride])) continue;
          const left = previous;
          previous = index;
          // Separate the counters so an even stride cannot skip every gap.
          if (left < 0 || (inside ? solids++ : gaps++) % skip) continue;
          const first = surface(field, grid, axis, left);
          const second = surface(field, grid, axis, index);
          // Grazing a rounded edge gives arbitrarily short chords. Require
          // opposing faces and project the chord onto their common normal.
          const direction = inside ? 1 : -1;
          if (
            first.normal.dot(second.normal) > -0.5 ||
            direction * first.normal.getComponent(axis) > -0.5 ||
            direction * second.normal.getComponent(axis) < 0.5
          )
            continue;
          // Project onto the mean inward direction and divide by the cosine
          // of the half-angle between the entry and reversed exit normals.
          // This recovers the radius difference on concentric circular
          // sections and perpendicular thickness for parallel planes.
          const normalDifference = first.normal.sub(second.normal);
          const projection =
            (2 * Math.abs(normalDifference.getComponent(axis))) / normalDifference.lengthSq();
          const widthMM = (second.p[axis] - first.p[axis]) * projection;
          if (
            !Number.isFinite(widthMM) ||
            widthMM <= grid.step * 1e-6 ||
            widthMM >= ((inside ? solid : gap)?.widthMM ?? Infinity)
          )
            continue;
          const section: Section = {
            material: inside ? "solid" : "void",
            startMM: first.p,
            endMM: second.p,
            widthMM,
          };
          if (inside) solid = section;
          else gap = section;
        }
      }
    }
  }
  return { solid, gap, skip };
}

// Count connected material, not surface shells. An enclosed void has two
// surface shells but only one connected body. Reuse the grid for visited flags.
async function connectedSolids(grid: Grid, work: ExportWork) {
  const { values, point, strides, solidSamples } = grid;
  const queue = new Uint32Array(solidSamples);
  const firstSamplesMM: Vec3[] = [];
  let components = 0,
    visited = 0;
  const offsets = strides.flatMap((s) => [s, -s]);
  for (let i = 0; i < values.length; i++) {
    if (!(i % 16384)) await work.pause("Finding disconnected solids", visited, solidSamples);
    if (values[i] >= 0) continue;
    components++;
    if (firstSamplesMM.length < 8) firstSamplesMM.push(point(i));
    queue[0] = i;
    values[i] = 0;
    for (let head = 0, tail = 1; head < tail; head++) {
      if (!(++visited % 4096))
        await work.pause("Finding disconnected solids", visited, solidSamples);
      const current = queue[head];
      for (const offset of offsets) {
        const neighbor = current + offset;
        if (values[neighbor] < 0) {
          values[neighbor] = 0;
          queue[tail++] = neighbor;
        }
      }
    }
  }
  return { components, firstSamplesMM };
}

/** Measure once and release the grid. Optional consumers must run before
 * the connectivity pass reuses the distance buffer as its visited set. */
export async function measurePrintGeometry<T = undefined>(
  field: SpatialField,
  work: ExportWork,
  extra?: (field: SpatialField, grid: Grid, work: ExportWork) => Promise<T>,
) {
  const grid = await sampleGrid(field, work);
  const { solid, gap, skip } = await sections(field, grid, work);
  const additional = await extra?.(field, grid, work);
  const { components, firstSamplesMM } = await connectedSolids(grid, work);
  work.check();
  return {
    solid,
    gap,
    skip,
    components,
    firstSamplesMM,
    additional,
    gridSpacingMM: grid.step,
    gridSamples: grid.values.length,
    solidSamples: grid.solidSamples,
    effectiveResolutionMM: Math.max(grid.step, field.sourceStepMM),
  };
}

/** Read-only screening of one evaluated object or part, optionally against a second object. */
export async function inspectPrintability(
  editor: IndependentLayers,
  request: PrintabilityRequest,
  signal?: AbortSignal,
  progress?: (p: ExportProgress) => void,
): Promise<PrintabilityReport> {
  const { id, otherId, minWallMM, minFeatureMM, minClearanceMM } = request;
  for (const name of otherId === undefined ? [id] : [id, otherId])
    if (typeof name !== "string" || !name.trim())
      throw new Error("Choose an object or printable part.");
  if (id === otherId) throw new Error("Choose two different objects.");
  if (
    ![minWallMM, minFeatureMM, minClearanceMM].every(
      (n) => Number.isFinite(n) && n > 0 && n <= 10000,
    ) ||
    minClearanceMM > 1000
  )
    throw new Error(
      "Use positive thresholds up to 10000 mm for walls and features and 1000 mm for clearance.",
    );
  if (!editor.recoveryReady || editor.modellingBusy)
    throw new Error("Finish the current edit first.");
  const revision = editor.modellingRevision;
  const work = new ExportWork(
    signal,
    () => editor.recoveryReady && !editor.modellingBusy && editor.modellingRevision === revision,
    progress,
    true,
  );
  work.check();
  const field = spatialField(editor, id);
  const fit =
    otherId === undefined
      ? undefined
      : await inspectSpatial(
          editor,
          { type: "spatial.pair", id, otherId, clearanceMM: minClearanceMM },
          signal,
          progress,
        );
  work.check();
  const {
    solid,
    gap,
    skip,
    components,
    firstSamplesMM,
    gridSpacingMM,
    gridSamples,
    solidSamples,
    effectiveResolutionMM,
  } = await measurePrintGeometry(field, work);

  const issues: PrintabilityIssue[] = [];
  const belowResolution =
    Math.min(minWallMM, minFeatureMM, minClearanceMM) < effectiveResolutionMM ||
    !!fit?.belowResolution;
  const warnings = [
    "Sampled screening only. Narrow, oblique or curved features and contacts can be missed. Check the final mesh and physical fit separately.",
    ...(fit?.warnings ?? []),
  ];
  if (belowResolution)
    warnings.push("One or more thresholds are below the effective sampling resolution.");
  if (skip > 1) warnings.push(`High surface complexity. Evaluated one in every ${skip} sections.`);
  if (!components) warnings.push("No solid samples. Connectivity and dimensions are unknown.");
  if (components > 1) issues.push({ kind: "disconnected_geometry", components, firstSamplesMM });
  const feature = !solid || (gap && gap.widthMM < solid.widthMM) ? gap : solid;
  const check = (
    kind: "thin_wall" | "small_feature" | "insufficient_clearance",
    section: Section | undefined,
    thresholdMM: number,
  ) => {
    if (section && section.widthMM < thresholdMM - gridSpacingMM * 1e-6)
      issues.push({ kind, section, thresholdMM });
  };
  check("thin_wall", solid, minWallMM);
  check("small_feature", feature, minFeatureMM);
  check("insufficient_clearance", gap, minClearanceMM);
  if (!solid) warnings.push("No opposing solid faces resolved. Wall thickness is unknown.");
  if (!gap) warnings.push("No opposing void faces resolved. Internal gap is unknown.");
  if (fit && otherId) {
    if (fit.minimumSeparationMM === null)
      warnings.push("Separation from the other object is unknown.");
    else if (fit.clearanceViolation) {
      issues.push({
        kind: "insufficient_clearance",
        otherId,
        minimumSeparationMM: fit.minimumSeparationMM,
        thresholdMM: minClearanceMM,
      });
      warnings.push("Sampled clearance to the other object is below the requested minimum.");
    }
  }
  return {
    id,
    ...(otherId ? { otherId, fit } : {}),
    minWallMM,
    minFeatureMM,
    minClearanceMM,
    units: "mm",
    approximate: true,
    gridSpacingMM,
    effectiveResolutionMM,
    belowResolution,
    gridSamples,
    solidSamples,
    components,
    minimumWallMM: solid?.widthMM ?? null,
    minimumGapMM: gap?.widthMM ?? null,
    minimumFeatureMM: feature?.widthMM ?? null,
    issues,
    warnings,
  };
}
