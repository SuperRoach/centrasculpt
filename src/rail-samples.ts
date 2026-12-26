import { ExtrudeGeometry, Shape } from "three";
import { type EnclosureParameters, enclosurePlan, validateEnclosure } from "./enclosure-recipe";
import type { PlatePart, PrintBed } from "./print-plate";
import type { PlateReply, PlateRequest } from "./print-plate-worker";
import { encodeSTL } from "./stl-export";
import { identityTransform } from "./transform";

export const RAIL_GAPS_MM = [0.1, 0.15, 0.2] as const;
const budget = 8 * 1024 ** 2;

// Reproduce the straight run of both rails at the full design span. At the
// upper end of the taper the cavity takes over from the slot cutter.
function profiles(p: EnclosureParameters, marks: number) {
  const { sources, mating, outerDimensionsMm } = enclosurePlan(p);
  const slot = sources.railSlot;
  const lid = sources.lid.source;
  if (slot?.source.kind !== "tapered-box" || lid.kind !== "tapered-box")
    throw new Error("Choose a slide-on lid to print rail samples.");
  const { bottomWidth, topWidth, height } = slot.source;
  const inside = p.innerWidthMm / 2;
  const outside = outerDimensionsMm[0] / 2;
  const bottom = slot.y - height / 2;
  const shoulder = bottom + (height * (bottomWidth - p.innerWidthMm)) / (bottomWidth - topWidth);
  const rim = mating.rimYmm;
  // Shorten only the wall below the channel and its connecting floor.
  const floor = Math.max(rim - p.innerHeightMm, bottom - 2);
  const underside = floor - Math.min(p.floorThicknessMm, 2);

  // Matching V grooves remain visible on both printed pieces, clear of
  // their mating edges. The flat underside of each piece sits on the bed.
  function label(shape: Shape, y: number, width: number, thickness: number) {
    const pitch = Math.min(2.4, width / 4);
    const depth = Math.min(0.6, thickness / 3);
    for (let i = 0; i < marks; i++) {
      const x = ((marks - 1) / 2 - i) * pitch;
      shape.lineTo(x + pitch / 4, y);
      shape.lineTo(x, y - depth);
      shape.lineTo(x - pitch / 4, y);
    }
  }
  const rail = new Shape();
  rail.moveTo(-outside, underside);
  rail.lineTo(outside, underside);
  rail.lineTo(outside, rim);
  rail.lineTo(inside, rim);
  rail.lineTo(inside, shoulder);
  rail.lineTo(bottomWidth / 2, bottom);
  rail.lineTo(inside, bottom);
  rail.lineTo(inside, floor);
  label(rail, floor, p.innerWidthMm, floor - underside);
  rail.lineTo(-inside, floor);
  rail.lineTo(-inside, bottom);
  rail.lineTo(-bottomWidth / 2, bottom);
  rail.lineTo(-inside, shoulder);
  rail.lineTo(-inside, rim);
  rail.lineTo(-outside, rim);

  const slider = new Shape();
  slider.moveTo(-lid.bottomWidth / 2, 0);
  slider.lineTo(lid.bottomWidth / 2, 0);
  slider.lineTo(lid.topWidth / 2, lid.height);
  label(slider, lid.height, lid.topWidth, lid.height);
  slider.lineTo(-lid.topWidth / 2, lid.height);
  return { Rail: rail, Lid: slider };
}

/** Exact extrusions avoid blurring a 0.05 mm difference on a sampled grid. */
export async function railSampleParts(parameters: EnclosureParameters): Promise<PlatePart[]> {
  const p = validateEnclosure(parameters);
  const depth = Math.min(12, p.innerDepthMm);
  const parts: PlatePart[] = [];
  for (const [index, clearanceMm] of RAIL_GAPS_MM.entries()) {
    const marks = index + 1;
    const pair = profiles({ ...p, lid: { ...p.lid, clearanceMm } }, marks);
    for (const [role, shape] of Object.entries(pair)) {
      const name = `${role} ${clearanceMm.toFixed(2)} mm · ${marks} groove${marks === 1 ? "" : "s"}`;
      const mesh = new ExtrudeGeometry(shape, { depth, bevelEnabled: false });
      mesh.computeBoundingBox();
      if (!mesh.boundingBox) throw new Error("Could not measure this sample.");
      const { min, max } = mesh.boundingBox;
      const longest = Math.max(max.x - min.x, max.y - min.y, max.z - min.z);
      const chunk = {
        positions: mesh.attributes.position.array as Float32Array,
        normals: mesh.attributes.normal.array as Float32Array,
      };
      mesh.dispose();
      const { data, report } = await encodeSTL(
        [{ name, transform: identityTransform(), step: 1, chunks: [chunk] }],
        "fast",
        budget,
        longest,
      );
      if (report.blocking.length || report.warnings.length)
        throw new Error(`${name} failed the mesh check. Review the enclosure dimensions.`);
      parts.push({ name, data, up: [0, 1, 0], right: [1, 0, 0] });
    }
  }
  return parts;
}

export async function railSamplePlate(p: EnclosureParameters, bed: PrintBed) {
  const sources = await railSampleParts(p);
  const worker = new Worker(new URL("./print-plate-worker.ts", import.meta.url), {
    type: "module",
  });
  try {
    return await new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) => {
      worker.onerror = () => reject(new Error("Could not prepare the rail samples. Try again."));
      worker.onmessage = ({ data }: MessageEvent<PlateReply>) => {
        if (data.result) resolve(data.result.archive);
        else reject(new Error(data.error ?? "Could not arrange the rail samples."));
      };
      const job: PlateRequest = {
        id: 1,
        sources,
        choices: sources.map(() => "upright"),
        bed,
        budget,
      };
      worker.postMessage(
        job,
        sources.map((part) => part.data),
      );
    });
  } finally {
    worker.terminate();
  }
}
