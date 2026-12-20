import { Vector3 } from "three";
import { z } from "zod";
import { exportPartSTL } from "./assembly-tools";
import { enclosureAnchors } from "./enclosure-features";
import { measureSections, type Section } from "./export-accuracy";
import { ExportWork } from "./export-mesh";
import type { IndependentLayers } from "./independent-layers";
import { measuredMeshBounds } from "./mesh-inspection";
import { type SpatialField, spatialField } from "./spatial-field";
import { encodeSTL } from "./stl-export";
import { transformMatrix, type Vec3 } from "./transform";

const id = z.string().min(1).max(128);
const vector = z.array(z.number().min(-1e9).max(1e9)).length(3);
export const precisionSchema = z.strictObject({
  type: z.literal("spatial.precision"),
  id,
  otherId: id.optional(),
  scope: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("lid") }),
    z.strictObject({ kind: z.literal("face"), face: z.enum(["+X", "-X", "+Y", "-Y", "+Z", "-Z"]) }),
    z.strictObject({
      kind: z.literal("region"),
      centreMM: vector,
      normal: vector.refine((v) => Math.hypot(...v) > 1e-12),
      radiusMM: z.number().positive().max(1000),
    }),
    z.strictObject({ kind: z.literal("feature"), sourceId: id }),
  ]),
  clearanceMM: z.number().min(0).max(1000).optional(),
  toleranceMM: z.number().min(0.001).max(1).optional(),
  crossCheckSTL: z.boolean().optional(),
});
export type PrecisionRequest = z.infer<typeof precisionSchema>;

type Line = {
  label: string;
  kind: "clearance" | "seat" | "thickness" | "opening" | "bore";
  centreMM: Vec3;
  axis: Vec3;
  halfLength: number;
};
const unit = (axis: number, sign = 1) => new Vector3().setComponent(axis, sign);

/** Recipe coordinates locate stations only. All crossings use current, independently
 * transformed solids, so displacing the lid changes the measured gap. */
function lines(editor: IndependentLayers, input: PrecisionRequest, field: SpatialField): Line[] {
  const { id, otherId, scope } = input;
  const stack = editor.project.layerStack;
  if (scope.kind !== "lid" && (otherId !== undefined || input.clearanceMM !== undefined))
    throw new Error("Only a lid inspection accepts otherId or clearanceMM.");
  if (scope.kind === "face") {
    const i = "XYZ".indexOf(scope.face[1]);
    const direction = unit(i, scope.face[0] === "+" ? -1 : 1);
    return [
      {
        label: scope.face,
        kind: "thickness",
        centreMM: field.bounds.getCenter(new Vector3()).toArray(),
        axis: direction.toArray(),
        halfLength: field.bounds.getSize(new Vector3()).getComponent(i) * 0.55,
      },
    ];
  }
  if (scope.kind === "region") {
    const axis = new Vector3().fromArray(scope.normal).normalize().negate();
    const u = unit(Math.abs(axis.x) < 0.8 ? 0 : 1)
      .cross(axis)
      .normalize();
    const v = axis.clone().cross(u);
    return [new Vector3(), u, u.clone().negate(), v, v.clone().negate()].map((offset, i) => ({
      label: `Region ${i + 1}`,
      kind: "thickness",
      centreMM: new Vector3()
        .fromArray(scope.centreMM)
        .addScaledVector(offset, scope.radiusMM * 0.5)
        .toArray(),
      axis: axis.toArray(),
      halfLength: scope.radiusMM,
    }));
  }

  const root = stack.get(id),
    intent = root.assemblyPart?.enclosure;
  if (intent?.role !== "base") throw new Error("Choose the enclosure base.");
  const p = intent.parameters,
    mm = editor.display.precision.millimetresPerUnit;
  // The scene can be recalibrated after creation. Recover the recipe's local
  // scale from the saved blank before applying today's world-to-mm scale.
  const blank = root.primitive;
  if (blank?.kind !== "box" || root.array?.enabled)
    throw new Error("Choose a single enclosure blank.");
  const localScale = blank.height / (p.innerHeightMm + p.floorThicknessMm);
  const wall = p.wallThicknessMm;
  if (
    Math.abs(blank.width / localScale - p.innerWidthMm - 2 * wall) > 1e-4 ||
    Math.abs(blank.depth / localScale - p.innerDepthMm - 2 * wall) > 1e-4
  )
    throw new Error("Base dimensions differ from the saved recipe. Inspect a region instead.");
  const matrix = transformMatrix(root.transform);
  const world = (point: Vector3) =>
    point.multiplyScalar(localScale).applyMatrix4(matrix).multiplyScalar(mm).toArray();
  const add = (
    label: string,
    kind: Line["kind"],
    point: Vector3,
    direction: Vector3,
    reach: number,
  ): Line => ({
    label,
    kind,
    centreMM: world(point),
    axis: direction.transformDirection(matrix).toArray(),
    halfLength: reach * root.transform.scale[0] * localScale * mm,
  });
  const rim = (p.innerHeightMm + p.floorThicknessMm) / 2;
  if (scope.kind === "lid") {
    const other = otherId ? stack.get(otherId) : undefined;
    const lid = other?.assemblyPart?.enclosure;
    if (
      lid?.role !== "lid" ||
      other?.array?.enabled ||
      p.lid.type !== "friction-fit" ||
      JSON.stringify(lid.parameters) !== JSON.stringify(p)
    )
      throw new Error("Supply a matching friction-fit base and lid.");
    const result: Line[] = [];
    for (const i of [0, 2])
      for (const sign of [-1, 1]) {
        const label = (sign === 1 ? "+" : "-") + "XYZ"[i];
        const side = (i === 0 ? p.innerWidthMm : p.innerDepthMm) / 2;
        const span =
          (i === 0 ? p.innerDepthMm : p.innerWidthMm) / 2 - Math.max(0, p.cornerRadiusMm - wall);
        for (const station of [-0.5, 0, 0.5]) {
          const centre = unit(i, side * sign)
            .setY(rim - p.lid.lipDepthMm / 2)
            .setComponent(2 - i, station * span);
          result.push(
            add(`${label} side ${station}`, "clearance", centre, unit(i, sign), wall * 0.8),
          );
        }
        result.push(
          add(
            `${label} rim`,
            "seat",
            unit(i, (side + wall / 2) * sign).setY(rim),
            unit(1),
            Math.min(p.lid.thicknessMm, rim) * 0.8,
          ),
        );
      }
    return result;
  }
  const feature = intent.features?.find((f) => f.sourceIds.includes(scope.sourceId));
  if (!feature) throw new Error("Choose a mounting or opening source on this base.");
  const d = feature.definition;
  if (d.kind === "cutout") {
    const a = enclosureAnchors(p).find((a) => a.id === d.anchor);
    if (!a) throw new Error("Opening anchor is missing.");
    const centre = new Vector3(...a.originMm)
      .addScaledVector(new Vector3(...a.u), d.uMm)
      .addScaledVector(new Vector3(...a.v), d.vMm)
      .addScaledVector(new Vector3(...a.normal), -wall / 2);
    return [a.u, a.v].map((axis, i) =>
      add(
        i ? "Height" : "Width",
        "opening",
        centre.clone(),
        new Vector3(...axis),
        ((i ? d.heightMm : d.widthMm) + (d.outsideFlareMm ?? 0)) / 2 + Math.min(0.5, wall / 4),
      ),
    );
  }
  const [x, z] = d.centresMm[Math.floor(feature.sourceIds.indexOf(scope.sourceId) / 2)];
  const point = new Vector3(x, -rim + p.floorThicknessMm + d.floorOffsetMm + d.heightMm / 2, z);
  return [0, 2].map((i) =>
    add(
      `Bore ${"XYZ"[i]}`,
      "bore",
      point.clone(),
      unit(i),
      (d.outerDiameterMm + d.boreDiameterMm) / 4,
    ),
  );
}

type Crossings = {
  hits: number[];
  first: Section["first"];
  error: number;
  samples: number;
  refinements: number;
};

/** Seed 16 intervals. Subdivide only near material or sign changes. Never infer
 * numerical accuracy below the spacing of a contributing sculpt lattice. */
export async function traceSection(
  field: SpatialField,
  line: Pick<Line, "centreMM" | "axis" | "halfLength">,
  tolerance: number,
  work: ExportWork,
) {
  const origin = new Vector3(...line.centreMM),
    axis = new Vector3(...line.axis),
    point = new Vector3();
  const target = Math.min(tolerance / 32, line.halfLength / 256);
  let samples = 0,
    refinements = 0;
  const sample = (t: number) => {
    samples++;
    point.copy(origin).addScaledVector(axis, t);
    return field.sample(point.x, point.y, point.z);
  };
  const hits: number[] = [];
  let left = -line.halfLength,
    before = sample(left);
  const first = before < 0 ? "exit" : "enter";
  for (let cell = 0; cell < 16; cell++) {
    const right = line.halfLength * ((cell + 1) / 8 - 1),
      after = sample(right);
    const stack = [[left, right, before, after]];
    while (stack.length) {
      const [lo, hi, a, b] = stack[stack.length - 1];
      stack.pop();
      const crossing = a < 0 !== b < 0;
      const width = hi - lo;
      if (!crossing && Math.min(Math.abs(a), Math.abs(b)) > width) continue;
      if (width <= target) {
        if (crossing) hits.push(lo + width * (a / (a - b)));
        continue;
      }
      if (refinements >= 2048 - 17 || hits.length > 16) return null;
      if (samples % 64 === 0) await work.pause("Refining local sections", samples, 2048);
      const mid = (lo + hi) / 2,
        d = sample(mid);
      refinements++;
      stack.push([mid, hi, d, b], [lo, mid, a, d]);
    }
    left = right;
    before = after;
  }
  return {
    hits,
    first,
    error: Math.max(field.sourceStepMM, target),
    samples,
    refinements,
  } satisfies Crossings;
}

function valid(line: Line, side: number, reading: Crossings | null): reading is Crossings {
  if (!reading) return false;
  const { first, hits } = reading;
  if (line.kind === "clearance" || line.kind === "seat") {
    const entering = line.kind === "clearance" ? side === 0 : side === 1;
    return hits.length === 1 && first === (entering ? "enter" : "exit");
  }
  if (line.kind === "thickness")
    return first === "enter" && hits.length >= 2 && hits.length % 2 === 0;
  return first === "exit" && hits.length === 2;
}
function width(line: Line, a: number[], b?: number[]) {
  if (b && line.kind === "clearance") return a[0] - b[0];
  if (b && line.kind === "seat") return b[0] - a[0];
  return a[1] - a[0];
}

type MeshEvidence = {
  id: string;
  stepMM: number;
  triangles: number;
  hits: (number[] | null)[];
  offsets: number[];
};
/** Rebase each world-space line into the independently centred STL frame.
 * Read the final encoded triangles, including any topology or precision repairs. */
export async function inspectExportedSections(
  editor: IndependentLayers,
  id: string,
  worldSections: Section[],
  tolerance: number,
  work: ExportWork,
) {
  const centre = new Vector3();
  const mm = editor.display.precision.millimetresPerUnit;
  const exported = await exportPartSTL(editor, id, work.signal, "fast", undefined, undefined, 192, {
    async encode(sources, ...args) {
      const box = await measuredMeshBounds(sources, mm, work.signal, work.current);
      if (!box.min || !box.max) throw new Error("No exported geometry.");
      centre.fromArray(box.min).lerp(new Vector3().fromArray(box.max), 0.5);
      return encodeSTL(sources, ...args);
    },
  });
  work.check();
  const stepMM = exported.report.effectiveResolutionMM;
  if (stepMM === undefined) throw new Error("Missing mesh sampling step.");
  const sections = worldSections.map((section) => ({
    ...section,
    centre: new Vector3(...section.centre).sub(centre).toArray(),
  }));
  const results = await measureSections(exported.data, sections, stepMM, tolerance, work);
  return { results, stepMM, triangles: exported.report.triangles };
}

async function crossCheck(
  editor: IndependentLayers,
  id: string,
  probes: Line[],
  readings: (Crossings | null)[],
  side: number,
  tolerance: number,
  work: ExportWork,
): Promise<MeshEvidence> {
  const sections: Section[] = probes.map((line, i) => ({
    label: line.label,
    centre: line.centreMM,
    axis: line.axis,
    halfLength: line.halfLength,
    expected: readings[i]?.hits ?? [],
    first: readings[i]?.first ?? "enter",
    spans: [],
    source: "field",
  }));
  const { results, stepMM, triangles } = await inspectExportedSections(
    editor,
    id,
    sections,
    tolerance,
    work,
  );
  return {
    id,
    stepMM,
    triangles,
    offsets: results.map((r) => r.maxOffsetMM ?? 0),
    hits: results.map((r, i) =>
      valid(probes[i], side, readings[i]) && (r.status === "sampled" || r.status === "distorted")
        ? r.hits
        : null,
    ),
  };
}

export async function analysePrecision(
  editor: IndependentLayers,
  request: PrecisionRequest,
  signal?: AbortSignal,
  assertCurrent?: () => void,
) {
  if (editor.modellingBusy || !editor.recoveryReady)
    throw new Error("Finish editing before precision inspection.");
  const input = precisionSchema.parse(request);
  const revision = editor.modellingRevision;
  const work = new ExportWork(
    signal,
    () => {
      assertCurrent?.();
      return editor.recoveryReady && revision === editor.modellingRevision;
    },
    undefined,
    true,
  );
  work.check();
  const tolerance = input.toleranceMM ?? 0.01;
  const ids = input.otherId === undefined ? [input.id] : [input.id, input.otherId];
  const fields = ids.map((id) => spatialField(editor, id));
  const probes = lines(editor, input, fields[0]);
  const stack = editor.project.layerStack;
  const target =
    input.scope.kind === "lid"
      ? (input.clearanceMM ?? stack.get(input.id).assemblyPart?.clearanceMM ?? 0)
      : null;
  const records: (Crossings | null)[][] = [];
  for (const field of fields) {
    const rows = [];
    for (const line of probes) {
      rows.push(await traceSection(field, line, tolerance, work));
      await work.pause("Inspecting selected sections", rows.length, probes.length);
    }
    records.push(rows);
  }
  const meshes: MeshEvidence[] = [];
  const warnings = [
    "Local sampled sections only. Uncertainty covers boundary bracketing and voxel spacing. Features between probes and physical tolerances remain unverified.",
  ];
  if (input.crossCheckSTL) {
    if (ids.some((id) => !stack.layers.find((l) => l.id === id)?.assemblyPart))
      throw new Error("STL comparisons require marked printable parts.");
    for (let i = 0; i < ids.length; i++) {
      work.check();
      meshes.push(await crossCheck(editor, ids[i], probes, records[i], i, tolerance, work));
    }
  }
  work.check();
  const measurements = probes.map((line, i) => {
    const a = records[0][i],
      b = records[1]?.[i];
    const verified =
      valid(line, 0, a) &&
      (ids.length === 1 || valid(line, 1, b)) &&
      (input.scope.kind !== "face" || a.hits[0] < 0);
    const valueMM = verified ? width(line, a.hits, b?.hits) : null;
    const uncertaintyMM = verified ? a.error + (b ?? a).error : null;
    const x = meshes[0]?.hits[i],
      y = meshes[1]?.hits[i];
    const meshMM = x && (ids.length === 1 || y) ? width(line, x, y ?? undefined) : null;
    const meshErrorMM = meshMM !== null && valueMM !== null ? Math.abs(meshMM - valueMM) : null;
    return {
      ...line,
      valueMM,
      uncertaintyMM,
      meshMM,
      meshErrorMM,
      meshBoundaryErrorMM:
        meshErrorMM === null ? null : Math.max(...meshes.map((m) => m.offsets[i])),
      samples: (a?.samples ?? 0) + (b?.samples ?? 0),
      refinements: (a?.refinements ?? 0) + (b?.refinements ?? 0),
    };
  });
  const sides = measurements.filter((l) => l.kind === "clearance");
  const seats = measurements.filter((l) => l.kind === "seat");
  const missing = measurements.some(
    (l) => l.valueMM === null || (input.crossCheckSTL && l.meshMM === null),
  );
  const uncertaintyMM = missing ? null : Math.max(...measurements.map((r) => r.uncertaintyMM ?? 0));
  const low = uncertaintyMM === null || uncertaintyMM > tolerance;
  const mismatch = measurements.some(
    (r) => Math.max(r.meshErrorMM ?? 0, r.meshBoundaryErrorMM ?? 0) > tolerance,
  );
  const gaps = sides.flatMap((r) => (r.valueMM === null ? [] : [r.valueMM]));
  const minimumClearanceMM = gaps.length && gaps.length === sides.length ? Math.min(...gaps) : null;
  const intentionalContact =
    !!seats.length &&
    seats.every(
      (r) =>
        r.valueMM !== null &&
        r.uncertaintyMM !== null &&
        Math.abs(r.valueMM) <= r.uncertaintyMM &&
        Math.abs(r.valueMM) + r.uncertaintyMM <= tolerance,
    );
  // An axial seat may touch. A negative gap outside the numerical bracket is
  // always penetration, even when the user requests a loose tolerance.
  const penetration =
    target !== null &&
    measurements.some(
      (r) => r.valueMM !== null && r.uncertaintyMM !== null && r.valueMM + r.uncertaintyMM < 0,
    );
  const violation =
    penetration ||
    (target !== null &&
      sides.some(
        (r) =>
          r.valueMM !== null &&
          r.uncertaintyMM !== null &&
          r.valueMM + r.uncertaintyMM < target - tolerance,
      ));
  const ambiguous =
    target !== null &&
    sides.some(
      (r) =>
        r.valueMM === null ||
        r.uncertaintyMM === null ||
        r.valueMM - r.uncertaintyMM < Math.max(0, target - tolerance),
    );
  const clearanceViolation =
    target === null ? null : violation ? true : low || mismatch || ambiguous ? null : false;
  if (missing)
    warnings.push(
      "Missing or ambiguous crossings. Check the section location, reach and part poses.",
    );
  if (low && !missing) warnings.push("Requested tolerance is finer than the source spacing.");
  if (mismatch)
    warnings.push("The exported STL and evaluated field disagree beyond the requested tolerance.");
  if (meshes.some((m) => m.stepMM > tolerance))
    warnings.push(
      "STL grid spacing exceeds the requested tolerance. Matching sections do not certify the whole mesh.",
    );
  return {
    type: "spatial.precision" as const,
    id: input.id,
    otherId: input.otherId,
    scope: input.scope,
    units: "mm" as const,
    approximate: true as const,
    status: violation
      ? "violation"
      : mismatch
        ? "mesh_mismatch"
        : low || (target !== null && clearanceViolation === null)
          ? "insufficient_evidence"
          : "measured",
    confidence: missing
      ? "insufficient"
      : low || mismatch || (ambiguous && !violation)
        ? "low"
        : "high",
    uncertaintyMM,
    toleranceMM: tolerance,
    requestedClearanceMM: target,
    minimumClearanceMM,
    intentionalContact,
    sampledPenetration:
      target === null ? null : penetration ? true : low || mismatch ? null : false,
    clearanceViolation,
    measurements,
    crossCheckSTL: meshes.map(({ id, stepMM, triangles }) => ({ id, stepMM, triangles })),
    warnings,
  };
}
