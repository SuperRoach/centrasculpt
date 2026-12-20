import { Vector3 } from "three";
import { prepareComposite, previewSourceWork } from "./compositor";
import { enclosureAnchors } from "./enclosure-features";
import { enclosurePlan } from "./enclosure-recipe";
import { type AccuracyReport, measureSections, type Section } from "./export-accuracy";
import type { ExportWork } from "./export-mesh";
import type { SlotReport } from "./export-slots";
import type { DetailFace, SdfLayer } from "./layers";
import { primitiveDimensions } from "./parametric-primitive";
import { detailAxis } from "./sculpt-detail";
import { transformMatrix } from "./transform";

const span = (name: string, from = 0, to = 1) => ({ name, from, to });
const pair = (width: number) => [-width / 2, width / 2];
const ring = (width: number, inner: number) => [-width / 2, ...pair(inner), width / 2];
const vector = (axis: number) => new Vector3().setComponent(axis, 1);

export async function inspectEnclosureSTL(
  root: SdfLayer,
  sources: SdfLayer[],
  details: SdfLayer[],
  data: ArrayBuffer,
  centreWorld: Vector3,
  dimensionsMM: number[],
  mm: number,
  step: number,
  work: ExportWork,
  slots?: SlotReport,
): Promise<AccuracyReport> {
  const intent = root.assemblyPart!.enclosure!,
    p = intent.parameters;
  const plan = enclosurePlan(p);
  const base = intent.role === "base",
    sliding = p.lid.type === "slide-on";
  const blank = plan.sources[intent.role],
    nominal = base
      ? plan.outerDimensionsMm
      : [
          blank.source.kind === "tapered-box"
            ? blank.source.bottomWidth
            : plan.outerDimensionsMm[0],
          p.lid.thicknessMm,
          sliding ? p.innerDepthMm + p.wallThicknessMm : plan.outerDimensionsMm[2],
        ];
  const actual = root.primitive && primitiveDimensions(root.primitive);
  const scale = ((actual?.[1] ?? nominal[1] / mm) * mm * root.transform.scale[1]) / nominal[1];
  const matrix = transformMatrix(root.transform);
  const clearanceMM = p.lid.clearanceMm * scale;
  const reviewThresholdMM = Math.min(0.05, clearanceMM / 4);
  const report: AccuracyReport = {
    partId: root.id,
    stepMM: step,
    clearanceMM,
    reviewThresholdMM,
    sections: [],
    limitations: [
      "Isolated lines on one part. A matching width cannot certify clearance, minimum thickness or printed fit. Neighbouring cuts can change a section.",
    ],
  };
  if (
    !actual ||
    root.array?.enabled ||
    actual.some(
      (size, i) => Math.abs(size * mm * root.transform.scale[i] - nominal[i] * scale) > 0.0001,
    )
  ) {
    report.limitations.push(
      "Blank differs from the saved recipe. Section positions are uncertain. Check dimensions manually.",
    );
    return report;
  }
  const sections: Section[] = [];
  const offset = new Vector3(...root.transform.position).sub(centreWorld).multiplyScalar(mm);
  const dir = (axis: number[]) => new Vector3(...axis).transformDirection(matrix);
  // Recipe coordinates are in the assembled frame. Each printable STL has
  // its own centre, and the lid may have been moved away independently.
  const add = (
    label: string,
    point: number[],
    axis: number[],
    expected: number[],
    spans: Section["spans"],
    first: Section["first"] = "enter",
    padding = 1,
  ) => {
    const origin = [0, blank.y, "z" in blank ? (blank.z ?? 0) : 0];
    const centre = offset.clone();
    for (let i = 0; i < 3; i++)
      centre.addScaledVector(dir(vector(i).toArray()), scale * (point[i] - origin[i]));
    sections.push({
      label,
      centre: centre.toArray(),
      axis: dir(axis).toArray(),
      halfLength: (Math.max(0, ...expected.map(Math.abs)) + padding) * scale,
      expected: expected.map((v) => v * scale),
      first,
      spans,
    });
  };
  const wall = p.wallThicknessMm,
    floor = p.floorThicknessMm,
    lid = p.lid;
  const w = p.innerWidthMm,
    d = p.innerDepthMm;
  const rim = plan.mating.rimYmm;
  const x = [1, 0, 0],
    z = [0, 0, 1];
  // Extend only the exterior end of the recipe probe. Grips can push
  // the crossing outwards, but the inner end should still stop before
  // any posts or the opposite wall. Keep comparing to the nominal wall.
  const wallSection = (label: string, point: number[], face: DetailFace, width: number) => {
    const { axis, sign } = detailAxis(face);
    const reach = Math.max(
      0,
      ...details
        .filter((l) => l.operation === "union" && l.detail?.face === face)
        .map((l) => (l.volume.extent * l.transform.scale[0] * mm) / scale),
    );
    const shift = (sign * reach) / 2;
    point[axis] += shift;
    add(
      label,
      point,
      vector(axis).toArray(),
      pair(width).map((v) => v - shift),
      [span("thickness")],
    );
  };
  if (base) {
    wallSection("Floor", [w * 0.11, -rim + floor / 2, d * 0.09], "-Y", floor);
    for (const side of [-1, 1]) {
      wallSection(
        side < 0 ? "Left wall" : "Right wall",
        [(side * (w + wall)) / 2, floor / 2, d * 0.29],
        side < 0 ? "-X" : "+X",
        wall,
      );
      wallSection(
        side < 0 ? "Back wall" : "Front wall",
        [w * 0.28, floor / 2, (side * (d + wall)) / 2],
        side < 0 ? "-Z" : "+Z",
        wall,
      );
    }
  } else wallSection("Lid plate", [w * 0.13, blank.y, 0], "+Y", lid.thicknessMm);

  if (sliding) {
    const taper = plan.sources.lid.source;
    if (taper.kind === "tapered-box") {
      for (const t of [0.2, 0.5, 0.8]) {
        const width = taper.bottomWidth + t * (taper.topWidth - taper.bottomWidth);
        const point = [0, plan.sources.lid.y + (t - 0.5) * lid.thicknessMm, 0];
        if (base)
          add("Rail " + t * 100 + "%", point, x, ring(w + 2 * wall, width + 2 * lid.clearanceMm), [
            span("channel", 1, 2),
            span("left web"),
            span("right web", 2, 3),
          ]);
        else add("Slide " + t * 100 + "%", point, x, pair(width), [span("width")]);
        sections[sections.length - 1].mating = "Rail " + t * 100 + "%";
      }
    }
  } else {
    for (const [axis, width, label] of [
      [x, w, "X"],
      [z, d, "Z"],
    ] as const) {
      const point = [0, rim - lid.lipDepthMm / 2, 0];
      if (base)
        add("Cavity " + label, point, axis, ring(width + 2 * wall, width), [span("width", 1, 2)]);
      else {
        const outer = width - 2 * lid.clearanceMm;
        add("Lip " + label, point, axis, ring(outer, outer - 2 * wall), [
          span("width", 0, 3),
          span("web"),
        ]);
      }
      sections[sections.length - 1].mating = label;
    }
  }

  for (const { definition: f, sourceIds } of intent.features ?? []) {
    if (f.kind === "cutout") {
      const a = enclosureAnchors(p).find((a) => a.id === f.anchor)!;
      const origin = new Vector3(...a.originMm)
        .addScaledVector(new Vector3(...a.u), f.uMm)
        .addScaledVector(new Vector3(...a.v), f.vMm);
      // Enter from beyond the exported bounds. Even a disabled cutter
      // published as solid material can surround the whole intended opening.
      const reach = (Math.hypot(...dimensionsMM) + offset.length()) / scale + 1;
      const inside = wall + Math.min(wall * 0.1, 0.2);
      add(
        f.name + " · through centre",
        origin
          .clone()
          .addScaledVector(new Vector3(...a.normal), (reach - inside) / 2)
          .toArray(),
        a.normal.map((n) => -n),
        [],
        [],
        "enter",
        (reach + inside) / 2,
      );
      // A clear centre can still have flared or pinched ends near the wall faces.
      const localized = slots?.patches.find((p) => sourceIds.includes(p.cutterId));
      const depths = localized ? [0.05, 0.5, 0.85, 0.95] : [0.5, 0.85];
      // Probe nearer the faces as well when local depth samples were used.
      // Never measure on the planes themselves (coplanar triangles).
      if (localized?.faces) depths.push(0.0005, 0.9995);
      for (const depth of depths) {
        const point = origin.clone().addScaledVector(new Vector3(...a.normal), -depth * wall);
        const flare = 2 * (f.outsideFlareMm ?? 0) * (1 - depth);
        const label = f.name + " · " + Number((depth * 100).toFixed(3)) + "% into wall";
        add(
          label + " U",
          point.toArray(),
          a.u,
          pair(f.widthMm + flare),
          [span("width")],
          "exit",
          0.5,
        );
        add(
          label + " V",
          point.toArray(),
          a.v,
          pair(f.heightMm + flare),
          [span("height")],
          "exit",
          0.5,
        );
      }
    } else {
      for (const [index, [cx, cz]] of f.centresMm.entries()) {
        const point = [cx, -rim + floor + f.floorOffsetMm + f.heightMm / 2, cz];
        for (const axis of [x, z])
          add(
            f.name + " " + (index + 1) + (axis === x ? " X" : " Z"),
            point,
            axis,
            ring(f.outerDiameterMm, f.boreDiameterMm),
            [span("post", 0, 3), span("bore", 1, 2), span("web")],
            "enter",
            0.25,
          );
      }
    }
  }

  if (details.length) {
    const field = prepareComposite(sources);
    const cost = Math.max(1, previewSourceWork(sources));
    let remaining = 2_000_000;
    report.limitations.push(
      "Sculpt sections compare material thickness with the ordered source field on a sparse set of lines. Marks elsewhere can be missed.",
    );
    for (const detail of details) {
      const { axis, sign } = detailAxis(detail.detail!.face);
      const normal = dir(detail.detail!.normal ?? vector(axis).multiplyScalar(sign).toArray());
      const u = dir(vector((axis + 1) % 3).toArray())
        .cross(normal)
        .normalize();
      const v = normal.clone().cross(u);
      const size =
        detail.volume.step * (detail.volume.resolution - 1) * detail.transform.scale[0] * mm;
      const thickness = (base ? (axis === 1 ? floor : wall) : lid.thicknessMm) * scale;
      const halfLength = thickness + size / 2 + step;
      // A broad region may span the entire case. Start just inside this
      // wall instead of probing through the cavity into the far wall.
      const inward = Math.min(halfLength, 2 * thickness + step);
      const sample = new Vector3();
      let best: Section | undefined;
      // Pick the largest relief relative to the face plane. Require a single
      // material interval, so a perforated or crowded region stays uncertain.
      for (const du of [0, -0.2, 0.2])
        for (const dv of [0, -0.2, 0.2]) {
          const centre = new Vector3(...detail.transform.position)
            .multiplyScalar(mm)
            .addScaledVector(u, du * size)
            .addScaledVector(v, dv * size);
          const inside = (s: number) => {
            sample
              .copy(centre)
              .addScaledVector(normal, s)
              .multiplyScalar(1 / mm);
            return field(sample.x, sample.y, sample.z) < 0;
          };
          const count = Math.min(
            1024,
            Math.ceil((halfLength + inward) / Math.min(size / 128, thickness / 8)),
          );
          remaining -= (count + 1 + 3 * 16) * cost;
          if (remaining < 0) break;
          const expected: number[] = [];
          let left = -inward,
            occupied = inside(left);
          if (occupied) continue;
          for (let i = 1; i <= count; i++) {
            if (i % 128 === 0) await work.pause("Locating sculpt relief", i, count);
            const right = (halfLength + inward) * (i / count) - inward,
              next = inside(right);
            if (next !== occupied) {
              let lo = left,
                hi = right;
              for (let n = 0; n < 16; n++) {
                const mid = (lo + hi) / 2;
                if (inside(mid) === occupied) lo = mid;
                else hi = mid;
              }
              expected.push((lo + hi) / 2);
              if (expected.length > 2) break;
            }
            occupied = next;
            left = right;
          }
          if (
            expected.length !== 2 ||
            Math.abs(expected[1]) <= Math.abs(best?.expected[1] ?? 0.001)
          )
            continue;
          best = {
            label: detail.name,
            centre: centre.addScaledVector(centreWorld, -mm).toArray(),
            axis: normal.toArray(),
            first: "enter",
            expected,
            halfLength: Math.max(...expected.map(Math.abs)) + step,
            source: "field",
            spans: [span("material")],
          };
        }
      if (best) sections.push(best);
      else
        report.limitations.push(
          detail.name +
            " · No distinct relief isolated within the probe budget. Inspect the sculpted surface manually.",
        );
    }
  }
  if (sections.length > 64)
    report.limitations.push(
      "Only the first 64 lines were checked. Inspect additional features manually.",
    );
  report.sections = await measureSections(
    data,
    sections.slice(0, 64),
    step,
    reviewThresholdMM,
    work,
  );
  return report;
}
