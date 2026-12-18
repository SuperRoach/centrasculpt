import { Ray, Vector3 } from "three";
import type { ExportWork } from "./export-mesh";
import type { SlotReport } from "./export-slots";
import type { LayerStack } from "./layers";
import { STL_VALIDATION_MAX_TRIANGLES } from "./stl-export";
import type { Vec3 } from "./transform";

export type Section = {
  label: string;
  /** Centre and direction in the encoded file's frame, in mm. */
  centre: Vec3;
  axis: Vec3;
  halfLength: number;
  /** Increasing signed offsets, from the recipe or the ordered source field. */
  expected: number[];
  first: "enter" | "exit";
  spans: { name: string; from: number; to: number }[];
  source?: "field";
  mating?: string;
};
export type SectionResult = {
  section: Section;
  hits: number[];
  status: "sampled" | "distorted" | "missing" | "uncertain" | "obstructed";
  maxOffsetMM?: number;
  dimensions: { name: string; nominalMM: number; measuredMM: number; errorMM: number }[];
  undersampled: string[];
};
export type AccuracyReport = {
  partId: string;
  stepMM: number;
  clearanceMM: number;
  reviewThresholdMM: number;
  sections: SectionResult[];
  limitations: string[];
};

function compare(
  section: Section,
  hits: number[],
  inconsistent: boolean,
  step: number,
  threshold: number,
): SectionResult {
  const { expected, spans } = section;
  const result: SectionResult = {
    section,
    hits,
    status: "sampled",
    dimensions: [],
    undersampled: [],
  };
  for (const { name, from, to } of spans) {
    const nominalMM = expected[to] - expected[from];
    if (nominalMM < 2 * step) result.undersampled.push(name);
  }
  if (!expected.length) {
    result.status = inconsistent ? "uncertain" : hits.length ? "obstructed" : "sampled";
    return result;
  }
  if (inconsistent || hits.length > expected.length) result.status = "uncertain";
  else if (hits.length < expected.length) result.status = "missing";
  else {
    result.maxOffsetMM = Math.max(...hits.map((hit, i) => Math.abs(hit - expected[i])));
    for (const { name, from, to } of spans) {
      const nominalMM = expected[to] - expected[from],
        measuredMM = hits[to] - hits[from];
      result.dimensions.push({ name, nominalMM, measuredMM, errorMM: measuredMM - nominalMM });
    }
    if (
      result.maxOffsetMM > threshold ||
      result.dimensions.some((d) => Math.abs(d.errorMM) > threshold)
    )
      result.status = "distorted";
  }
  return result;
}

/** Read the final STL directly, including any precision retriangulations.
 * Keep a bounded hit list per line. No mesh copy, acceleration tree or vertex map. */
export async function measureSections(
  data: ArrayBuffer,
  sections: Section[],
  step: number,
  threshold: number,
  work: ExportWork,
) {
  const file = new DataView(data),
    count = file.getUint32(80, true);
  if (
    count > STL_VALIDATION_MAX_TRIANGLES ||
    data.byteLength !== 84 + 50 * count ||
    sections.length > 64
  )
    throw new Error("Invalid or oversized dimensional inspection.");
  const a = new Vector3(),
    b = new Vector3(),
    c = new Vector3(),
    hit = new Vector3();
  const read = (vertex: Vector3, at: number) =>
    vertex.set(
      file.getFloat32(at, true),
      file.getFloat32(at + 4, true),
      file.getFloat32(at + 8, true),
    );
  const results: SectionResult[] = [];
  for (const section of sections) {
    const { halfLength, centre, axis } = section;
    const direction = new Vector3(...axis).normalize();
    const start = new Vector3(...centre).addScaledVector(direction, -halfLength);
    const ray = new Ray(start, direction);
    const crossings: { offset: number; exit: boolean }[] = [];
    let uncertain = false;
    for (let f = 0; f < count; f++) {
      if (f % 4096 === 0)
        await work.pause(
          "Checking exported dimensions",
          results.length * count + f,
          sections.length * count,
        );
      const at = 96 + 50 * f;
      read(a, at);
      read(b, at + 12);
      read(c, at + 24);
      if (!ray.intersectTriangle(a, b, c, false, hit)) continue;
      const offset = hit.sub(start).dot(direction) - halfLength;
      if (offset > halfLength) continue;
      const facing = b.sub(a).cross(c.sub(a)).normalize().dot(direction);
      if (Math.abs(facing) < 1e-5 || crossings.length === 64) {
        uncertain = true;
        break;
      }
      crossings.push({ offset, exit: facing > 0 });
    }
    crossings.sort((a, b) => a.offset - b.offset);
    const hits: number[] = [];
    let lastExit: boolean | undefined;
    for (const { offset, exit } of crossings) {
      // A ray through a shared edge can hit both faces. Opposing signs are ambiguous.
      if (hits.length && offset - hits[hits.length - 1] < 1e-5) {
        uncertain ||= exit !== lastExit;
        continue;
      }
      if (exit === lastExit) uncertain = true;
      if (
        section.expected.length > 0 &&
        hits.length === 0 &&
        exit !== (section.first === "exit") &&
        crossings.length >= section.expected.length
      )
        uncertain = true;
      hits.push(offset);
      lastExit = exit;
    }
    results.push(compare(section, hits, uncertain, step, threshold));
  }
  work.check();
  return results;
}

export function accuracyWarnings(report: AccuracyReport, resolution: 192 | 256 = 192) {
  const messages = [];
  for (const { section, status, dimensions, maxOffsetMM, undersampled } of report.sections) {
    const issue =
      status === "obstructed"
        ? "Material crosses the centre of this opening. Inspect both wall faces."
        : status === "missing"
          ? "Expected surfaces missing on this line. Check for a closed opening or lost material."
          : status === "uncertain"
            ? "Ambiguous intersections. Inspect this section in a slicer."
            : status === "distorted"
              ? "Largest difference " +
                Math.max(maxOffsetMM ?? 0, ...dimensions.map((d) => Math.abs(d.errorMM))).toFixed(
                  3,
                ) +
                " mm. Review fit."
              : "";
    const sizes = dimensions
      .map((d) => d.name + " " + d.measuredMM.toFixed(3) + " / " + d.nominalMM.toFixed(3))
      .join(", ");
    const risk = undersampled.length
      ? "Fewer than two grid steps across " + undersampled.join(", ") + " on the global grid."
      : "";
    if (issue || risk)
      messages.push([section.label, issue, sizes, risk].filter(Boolean).join(" · "));
  }
  if (!report.sections.length)
    messages.push("Could not match this blank to the recipe. Inspect dimensions manually.");
  if (report.clearanceMM >= report.stepMM && report.clearanceMM < 2 * report.stepMM)
    messages.push(
      "Nominal clearance spans fewer than two grid steps. Sampled sections can miss local interference.",
    );
  if (messages.length || report.clearanceMM < report.stepMM)
    messages.push(
      (resolution === 192 ? "Compare at 256³ if memory allows. " : "") +
        "Widen unresolved features and print a fit coupon before assembly.",
    );
  return messages;
}

/** Pair only a unique base and lid with equal saved parameters. Compare the
 * actual signed edges in recipe alignment, independent of exploded poses. */
export function clearanceSummary(reports: AccuracyReport[], stack: LayerStack) {
  if (reports.length !== 2) return;
  const [a, b] = reports;
  const first = stack.get(a.partId).assemblyPart?.enclosure;
  const second = stack.get(b.partId).assemblyPart?.enclosure;
  if (
    !first ||
    !second ||
    first.role === second.role ||
    JSON.stringify(first.parameters) !== JSON.stringify(second.parameters) ||
    Math.abs(a.clearanceMM - b.clearanceMM) > 1e-5
  )
    return;
  const [base, lid] = first.role === "base" ? [a, b] : [b, a];
  const lines = [];
  let review = false;
  for (const side of base.sections) {
    const station = side.section.mating;
    if (!station) continue;
    const edge = lid.sections.find((line) => line.section.mating === station);
    if (!side.dimensions.length || !edge?.dimensions.length) {
      lines.push(station + " unresolved");
      review = true;
      continue;
    }
    const gaps = [edge.hits[0] - side.hits[1], side.hits[2] - edge.hits[edge.hits.length - 1]];
    review ||= gaps.some(
      (gap) => gap <= 0 || Math.abs(gap - base.clearanceMM) > base.reviewThresholdMM,
    );
    lines.push(station + " " + gaps.map((g) => g.toFixed(3)).join(" / "));
  }
  if (!lines.length) return;
  return (
    (review ? "Review lid fit. " : "") +
    "Sampled gaps in mm (− / + sides) · " +
    lines.join(" · ") +
    ". Nominal " +
    base.clearanceMM.toFixed(3) +
    " per side in recipe alignment. Check other sections and print a coupon."
  );
}

export function describeSlots(slots: SlotReport, stepMM: number) {
  const text = slots.patches.map(
    (p) =>
      "XYZ"[p.axis] +
      " " +
      (stepMM / p.divisions).toFixed(4) +
      " mm" +
      (p.faces
        ? " · Both wall faces sampled along " + "XYZ"[p.faces.axis]
        : slots.refineFaces
          ? " · Could not isolate both faces. Width only"
          : ""),
  );
  const skipped = slots.skipped ? " Skipped " + slots.skipped + " unsupported narrow cutters." : "";
  return (
    (text.length
      ? "Local slot sampling · " +
        text.join(", ") +
        ". Check both wall faces for distortion." +
        (slots.patches.some((p) => p.faces)
          ? " Very thin triangles can affect slicing. Inspect the slice preview."
          : "")
      : "No eligible narrow slots found. Global sampling retained.") + skipped
  );
}

export function describeAccuracy(report: AccuracyReport) {
  const lines = [
    "Measured / intended in mm · " +
      report.stepMM.toFixed(3) +
      " mm grid · review differences above " +
      report.reviewThresholdMM.toFixed(3) +
      " mm",
    "Nominal lid clearance " +
      report.clearanceMM.toFixed(3) +
      " mm per side. Prepare both parts to compare matching sections.",
  ];
  for (const { section, dimensions, status } of report.sections) {
    lines.push(
      [
        section.label,
        ...dimensions.map(
          (d) => d.name + " " + d.measuredMM.toFixed(3) + " / " + d.nominalMM.toFixed(3),
        ),
        status,
      ].join(" · "),
    );
  }
  return lines.concat(report.limitations).join("\n");
}
