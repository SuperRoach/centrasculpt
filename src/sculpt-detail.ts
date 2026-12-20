import { type Object3D, type Raycaster, Vector3 } from "three";
import { type DetailFace, detailFaces, type SdfLayer, validateName } from "./layers";
import {
  type PrimitiveSource,
  primitiveDimensions,
  primitiveDistance,
} from "./parametric-primitive";
import { SDF_PAGE_MEMORY } from "./sparse-sdf";
import {
  transformMatrix,
  uniformScale,
  type Vec3,
  validateTransform,
  validateVector,
} from "./transform";

export type OverlaySettings = {
  operation: "union" | "difference";
  sizeMm: number;
  resolution: 64 | 128 | 192;
};
export type DetailRegion = OverlaySettings & {
  face: DetailFace;
  name: string;
  /** Tangents in ascending local axis order, measured from the face centre. */
  offsetMm?: [number, number];
};
export type SurfaceRegion = OverlaySettings & {
  name: string;
  /** Host-local model units. Neither navigation nor parent scale is baked into the anchor. */
  point: Vec3;
  normal: Vec3;
};
export function detailAxis(face: DetailFace) {
  const index = detailFaces.indexOf(face);
  if (index < 0) throw new Error("Choose a face of the enclosure.");
  return { axis: Math.floor(index / 2), sign: index % 2 ? 1 : -1 };
}

/** Target the chosen source even when the displayed Boolean includes other objects. */
export function pickOverlay(
  surface: Object3D,
  ray: Raycaster,
  settings: OverlaySettings,
): SurfaceRegion {
  surface.updateWorldMatrix(true, true);
  const hit = ray.intersectObject(surface, true).find((h) => h.face);
  if (!hit?.face) throw new Error("Point at the selected object's surface.");
  const normal = hit.face.normal
    .clone()
    .transformDirection(hit.object.matrixWorld)
    .transformDirection(surface.matrixWorld.clone().invert());
  return {
    ...settings,
    name: settings.operation === "union" ? "Raised clay" : "Carved recess",
    point: surface.worldToLocal(hit.point.clone()).toArray(),
    normal: normal.toArray(),
  };
}

export function planRegion(host: SdfLayer, region: DetailRegion | SurfaceRegion, mm: number) {
  host.assertEditable();
  if (host.detail) throw new Error("Choose the parent object for another overlay.");
  const { operation, sizeMm, resolution } = region;
  if (
    !["difference", "union"].includes(operation) ||
    ![64, 128, 192].includes(resolution) ||
    !Number.isFinite(sizeMm) ||
    sizeMm < 1 ||
    sizeMm > 200
  )
    throw new Error("Choose Union or Difference, a 1–200 mm region and 64, 128 or 192 samples.");
  const pose = host.transform,
    scale = uniformScale(pose),
    intent = host.assemblyPart?.enclosure;
  let position: Vec3, face: DetailFace, normal: Vec3 | undefined;
  let offsetMm: [number, number] = [0, 0];
  if ("point" in region) {
    position = validateVector(region.point, "surface point");
    normal = validateVector(region.normal, "surface normal");
    if (Math.abs(Math.hypot(...normal) - 1) > 1e-5) throw new Error("Invalid surface normal.");
    const axis = normal.map(Math.abs).indexOf(Math.max(...normal.map(Math.abs)));
    face = detailFaces[axis * 2 + (normal[axis] > 0 ? 1 : 0)];
    const distance = host.primitive
      ? primitiveDistance(host.primitive, ...position)
      : host.volume.sampleLocal(new Vector3(...position));
    if (!Number.isFinite(distance) || Math.abs(distance) > host.volume.step * 2)
      throw new Error("Pick a point on the parent surface.");
  } else {
    if (!intent || !host.primitive) throw new Error("Select an editable enclosure base or lid.");
    face = region.face;
    offsetMm = region.offsetMm ?? [0, 0];
    if (!Array.isArray(offsetMm) || offsetMm.length !== 2 || !offsetMm.every(Number.isFinite))
      throw new Error("Enter two finite face offsets.");
    const { axis, sign } = detailAxis(face);
    let t = 0;
    position = primitiveDimensions(host.primitive).map((d, i) => {
      if (i === axis) return (sign * d) / 2;
      const value = offsetMm[t++] / (mm * scale);
      if (Math.abs(value) > d / 2) throw new Error("The centre must lie on the chosen face.");
      return value;
    }) as Vec3;
  }
  if (intent) {
    if (intent.role === "base" ? face === "+Y" : face === "-Y")
      throw new Error("This face is reserved for the lid fit. Choose an exterior face.");
    const p = intent.parameters;
    const rim =
      primitiveDimensions(host.primitive!)[1] *
      (0.5 -
        (p.lid.type === "slide-on"
          ? p.wallThicknessMm / 2 + p.lid.clearanceMm + p.lid.thicknessMm
          : p.lid.lipDepthMm) /
          (p.innerHeightMm + p.floorThicknessMm));
    if (intent.role === "base" ? position[1] >= rim : position[1] < 0)
      throw new Error("Move the region away from the reserved lid band.");
  }
  const s = sizeMm / (3.2 * mm);
  const world = validateTransform({
    position: new Vector3(...position).applyMatrix4(transformMatrix(pose)).toArray(),
    rotation: pose.rotation,
    scale: [s, s, s],
  });
  return {
    name: validateName(region.name),
    face,
    ...(normal && { normal }),
    operation,
    sizeMm,
    resolution,
    offsetMm,
    world,
    spacingMm: sizeMm / (resolution - 1),
    fieldBytes: (resolution / 8) ** 3 * SDF_PAGE_MEMORY,
  };
}

/** Preserve the signed offset from the source without resampling the overlay.
 * Flat walls retain physical tangential offsets. Curved surfaces start at the
 * same proportional position and project onto the updated analytic surface. */
export function resizedOverlay(
  layer: SdfLayer,
  before: PrimitiveSource,
  after: PrimitiveSource,
): Vec3 {
  const prev = layer.localTransform.position;
  const a = primitiveDimensions(before),
    b = primitiveDimensions(after);
  const { axis, sign } = detailAxis(layer.detail!.face);
  const flat =
    before.kind === "box" &&
    after.kind === "box" &&
    Math.abs(layer.detail!.normal![axis]) > 0.99999;
  const point = prev.map((v, i) =>
    flat ? (i === axis ? v + (sign * (b[i] - a[i])) / 2 : v) : (v * b[i]) / a[i],
  ) as Vec3;
  if (flat && point.some((v, i) => i !== axis && Math.abs(v) > b[i] / 2 + 1e-7))
    throw new Error("Resize would move sculpt detail off its face. Reposition the region first.");
  const offset = primitiveDistance(before, ...prev);
  const h = Math.min(...b) * 1e-5;
  for (let j = 0; j < 5; j++) {
    const delta = primitiveDistance(after, ...point) - offset;
    if (Math.abs(delta) < h) break;
    const gradient = new Vector3();
    for (let i = 0; i < 3; i++) {
      const v = point[i];
      point[i] = v + h;
      const plus = primitiveDistance(after, ...point);
      point[i] = v - h;
      gradient.setComponent(i, plus - primitiveDistance(after, ...point));
      point[i] = v;
    }
    gradient.normalize().multiplyScalar(delta);
    for (let i = 0; i < 3; i++) point[i] -= gradient.getComponent(i);
  }
  return validateVector(point, "resized overlay position");
}
