import { Vector3 } from "three";
import { type DetailFace, detailFaces, type SdfLayer, validateName } from "./layers";
import { primitiveDimensions } from "./parametric-primitive";
import { SDF_PAGE_MEMORY } from "./sparse-sdf";
import { transformMatrix, uniformScale, type Vec3, validateTransform } from "./transform";

export type DetailRegion = {
  face: DetailFace;
  name: string;
  operation: "union" | "difference";
  sizeMm: number;
  resolution: 64 | 128 | 192;
  /** Tangents in ascending local axis order, measured from the face centre. */
  offsetMm?: [number, number];
};
export function detailAxis(face: DetailFace) {
  const index = detailFaces.indexOf(face);
  if (index < 0) throw new Error("Choose a face of the enclosure.");
  return { axis: Math.floor(index / 2), sign: index % 2 ? 1 : -1 };
}
export function planRegion(host: SdfLayer, region: DetailRegion, mm: number) {
  host.assertEditable();
  if (!host.assemblyPart?.enclosure || !host.primitive)
    throw new Error("Select an editable enclosure base or lid.");
  const { face, operation, sizeMm, resolution, offsetMm = [0, 0] } = region;
  const { axis, sign } = detailAxis(face);
  const intent = host.assemblyPart.enclosure;
  if (intent.role === "base" ? face === "+Y" : face === "-Y")
    throw new Error("This face is reserved for the lid fit. Choose an exterior face.");
  if (
    !["difference", "union"].includes(operation) ||
    ![64, 128, 192].includes(resolution) ||
    !Number.isFinite(sizeMm) ||
    sizeMm < 1 ||
    sizeMm > 200 ||
    !Array.isArray(offsetMm) ||
    offsetMm.length !== 2 ||
    !offsetMm.every(Number.isFinite)
  )
    throw new Error("Choose Union or Difference, a 1–200 mm region and 64, 128 or 192 samples.");
  const pose = host.transform,
    scale = uniformScale(pose),
    dimensions = primitiveDimensions(host.primitive);
  let t = 0;
  const position = dimensions.map((d, i) => {
    if (i === axis) return (sign * d) / 2;
    const value = offsetMm[t++] / (mm * scale);
    if (Math.abs(value) > d / 2) throw new Error("The centre must lie on the chosen face.");
    return value;
  }) as Vec3;
  const p = intent.parameters;
  const rim =
    dimensions[1] *
    (0.5 -
      (p.lid.type === "slide-on"
        ? p.wallThicknessMm / 2 + p.lid.clearanceMm + p.lid.thicknessMm
        : p.lid.lipDepthMm) /
        (p.innerHeightMm + p.floorThicknessMm));
  if (intent.role === "base" ? position[1] >= rim : position[1] < 0)
    throw new Error("Move the region away from the reserved lid band.");
  const s = sizeMm / (3.2 * mm);
  const world = validateTransform({
    position: new Vector3(...position).applyMatrix4(transformMatrix(pose)).toArray(),
    rotation: pose.rotation,
    scale: [s, s, s],
  });
  return {
    name: validateName(region.name),
    face,
    operation,
    sizeMm,
    resolution,
    offsetMm,
    world,
    spacingMm: sizeMm / (resolution - 1),
    fieldBytes: (resolution / 8) ** 3 * SDF_PAGE_MEMORY,
  };
}
