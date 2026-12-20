import { Vector3 } from "three";
import { z } from "zod";
import { mountingIsStale, refitMounting } from "./component-view";
import { mountingWallClearance } from "./enclosure-features";
import type { Section } from "./export-accuracy";
import { ExportWork } from "./export-mesh";
import type { IndependentLayers } from "./independent-layers";
import { inspectExportedSections, traceSection } from "./precision-analysis";
import { spatialField } from "./spatial-field";
import { transformMatrix, type Vec3 } from "./transform";

const id = z.string().min(1).max(128);
const length = z.number().min(0).max(1000);
const requirements = z.object({
  baseId: id,
  componentId: id,
  screwDiameterMM: length.positive().optional(),
  clearanceMM: length,
  minPostWallMM: length,
});
type Requirements = z.infer<typeof requirements>;

export type PostEvidence = {
  pass: boolean | null;
  screwPass: boolean | null;
  wallPass: boolean | null;
  minimumRadialClearanceMM: number | null;
  minimumBoreDiameterMM: number | null;
  minimumPostWallMM: number | null;
  measuredSections: number;
  expectedSections: number;
};
export type PostVerification = {
  source: PostEvidence;
  mesh: PostEvidence | null;
  posts: {
    holeIndex: number;
    sourceId: string;
    centreMM: Vec3;
    source: PostEvidence;
    mesh: PostEvidence | null;
  }[];
  meshStepMM: number | null;
  triangles: number | null;
  warnings: string[];
};

const levels = [0.25, 0.75];
const angles = 8;
const perPost = levels.length * angles;
const epsilon = 1e-7;
type Profile = number[] | null;

// Read the four consecutive crossings from left to right. A diameter alone
// would miss a displaced bore or a non-circular shank obstruction.
function evidence(profiles: Profile[], input: Requirements, uncertainty = 0): PostEvidence {
  const complete = profiles.filter(
    (p): p is number[] =>
      p !== null &&
      p.length === 4 &&
      p[0] < 0 &&
      p[3] > 0 &&
      p.every((v, i) => Number.isFinite(v) && (!i || v > p[i - 1])),
  );
  const min = (measure: (p: number[]) => number) =>
    complete.length ? Math.min(...complete.map(measure)) : null;
  const screw = input.screwDiameterMM;
  const minimumRadialClearanceMM =
    screw === undefined ? null : min(([, left, right]) => Math.min(-left, right) - screw / 2);
  const minimumBoreDiameterMM = min(([, left, right]) => right - left);
  const minimumPostWallMM = min(([a, b, c, d]) => Math.min(b - a, d - c));
  const meets = (value: number | null, target: number, error: number) => {
    if (value === null) return null;
    if (value + error + epsilon < target) return false;
    if (complete.length < profiles.length || value - error + epsilon < target) return null;
    return true;
  };
  const screwPass = meets(minimumRadialClearanceMM, input.clearanceMM, uncertainty);
  const wallPass = meets(minimumPostWallMM, input.minPostWallMM, 2 * uncertainty);
  return {
    pass: screwPass === false || wallPass === false ? false : screwPass && wallPass,
    screwPass,
    wallPass,
    minimumRadialClearanceMM,
    minimumBoreDiameterMM,
    minimumPostWallMM,
    measuredSections: complete.length,
    expectedSections: profiles.length,
  };
}

/** Two cross sections per linked post. Each line is centred on the board hole
 * axis, independent of the actual post/cutter pose and the STL file centre. */
export async function verifyPosts(
  editor: IndependentLayers,
  request: Requirements,
  crossCheckSTL: boolean,
  signal?: AbortSignal,
  assertCurrent?: () => void,
): Promise<PostVerification> {
  const input = requirements.parse(request);
  if (editor.modellingBusy || !editor.recoveryReady)
    throw new Error("Finish editing before post verification.");
  const revision = editor.modellingRevision;
  const work = new ExportWork(
    signal,
    () => {
      assertCurrent?.();
      return editor.recoveryReady && !editor.modellingBusy && revision === editor.modellingRevision;
    },
    undefined,
    true,
  );
  work.check();
  const { baseId, componentId } = input;
  const base = editor.project.layerStack.get(baseId);
  const intent = base.assemblyPart?.enclosure;
  if (intent?.role !== "base") throw new Error("Choose an enclosure base.");
  const record = editor.display.components.find((c) => c.id === componentId);
  const links =
    intent.features?.filter(
      (f) =>
        f.definition.kind === "mounting" && f.definition.association?.componentId === componentId,
    ) ?? [];
  const link = links[0],
    mounting = link?.definition;
  const report: PostVerification = {
    source: evidence([], input),
    mesh: null,
    posts: [],
    meshStepMM: null,
    triangles: null,
    warnings: [],
  };
  if (
    !record ||
    links.length !== 1 ||
    mounting?.kind !== "mounting" ||
    mountingIsStale(mounting, record, base)
  ) {
    report.warnings.push("Attach or refit one current post pattern for this board.");
    return report;
  }
  const p = intent.parameters,
    mm = editor.display.precision.millimetresPerUnit;
  if (
    base.array?.enabled ||
    base.transform.scale.some((v) => Math.abs(v - 1) > epsilon) ||
    base.primitive?.kind !== "box" ||
    Math.abs(base.primitive.height * mm - p.innerHeightMm - p.floorThicknessMm) > epsilon
  ) {
    report.warnings.push(
      "Post verification needs a single, full-size base in the original calibration.",
    );
    return report;
  }
  // Recalculate from current board holes, never from the post geometry.
  const pattern = refitMounting(mounting, record, base);
  const frame = transformMatrix(base.transform).setPosition(
    new Vector3(...base.transform.position).multiplyScalar(mm),
  );
  const floor = (p.floorThicknessMm - p.innerHeightMm) / 2;
  const limits = mountingWallClearance(p, pattern);
  const field = spatialField(editor, baseId);
  const sections: Section[] = [];
  const source: Profile[] = [];
  const outer = pattern.outerDiameterMm / 2,
    bore = pattern.boreDiameterMm / 2;
  for (const [holeIndex, [x, z]] of pattern.centresMm.entries()) {
    const centre = (fraction: number) =>
      new Vector3(x, floor + fraction * pattern.heightMm, z).applyMatrix4(frame).toArray();
    const otherGaps = pattern.centresMm.map(([u, v], i) =>
      i === holeIndex ? Infinity : Math.hypot(u - x, v - z) - 2 * outer,
    );
    const halfLength = outer + Math.min(0.5, Math.min(limits[holeIndex], ...otherGaps) / 2);
    for (const fraction of levels) {
      for (let i = 0; i < angles; i++) {
        const angle = (Math.PI * i) / angles;
        const axis = new Vector3(Math.cos(angle), 0, Math.sin(angle))
          .transformDirection(frame)
          .toArray();
        const centreMM = centre(fraction);
        const reading = await traceSection(field, { centreMM, axis, halfLength }, 0.000001, work);
        source.push(reading?.first === "enter" ? reading.hits : null);
        sections.push({
          label: `Post ${holeIndex + 1} at ${fraction * 100}% and ${(i * 180) / angles}°`,
          centre: centreMM,
          axis,
          halfLength,
          expected: [-outer, -bore, bore, outer],
          first: "enter",
          spans: [],
        });
        await work.pause(
          "Verifying post sections",
          sections.length,
          pattern.centresMm.length * perPost,
        );
      }
    }
    report.posts.push({
      holeIndex,
      sourceId: link.sourceIds[holeIndex * 2],
      centreMM: centre(0.5),
      source: evidence(source.slice(-perPost), input, field.sourceStepMM),
      mesh: null,
    });
  }
  work.check();
  report.source = evidence(source, input, field.sourceStepMM);
  if (crossCheckSTL) {
    try {
      const { results, stepMM, triangles } = await inspectExportedSections(
        editor,
        baseId,
        sections,
        0.001,
        work,
      );
      const mesh = results.map((r) =>
        r.status === "sampled" || r.status === "distorted" ? r.hits : null,
      );
      report.meshStepMM = stepMM;
      report.triangles = triangles;
      report.mesh = evidence(mesh, input);
      for (const post of report.posts) {
        const first = post.holeIndex * perPost;
        post.mesh = evidence(mesh.slice(first, first + perPost), input);
      }
    } catch (error) {
      work.check();
      report.warnings.push(
        error instanceof Error ? error.message : "STL post sections unavailable.",
      );
    }
  }
  work.check();
  if (input.screwDiameterMM === undefined)
    report.warnings.push("Supply screwDiameterMM to evaluate shank clearance.");
  if ([report.source, report.mesh].some((v) => v && v.measuredSections !== v.expectedSections))
    report.warnings.push("Missing or ambiguous annular sections prevent a complete post check.");
  report.warnings.push(
    "Eight diameters at 25% and 75% of each post height. Sections between samples, PCB holes, threads, screw heads, bottoming and printing tolerances are unchecked.",
  );
  return report;
}
