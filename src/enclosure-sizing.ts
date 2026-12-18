import { Box3, Matrix4, Vector3 } from "three";
import { openingIsStale } from "./component-openings";
import { type ComponentReference, presetFor } from "./component-references";
import { componentEnvelope, componentRotation, mountingIsStale } from "./component-view";
import { reservedLidDepthMm, roundedWallClearance } from "./enclosure-features";
import { type EnclosureParameters, validateEnclosure } from "./enclosure-recipe";
import type { IndependentLayers } from "./independent-layers";
import type { SdfLayer } from "./layers";

export const insideFields = ["innerWidthMm", "innerDepthMm", "innerHeightMm"] as const;
export type SizingRequest = {
  parameters: EnclosureParameters;
  componentIds: string[];
  baseId?: string;
  marginMm: number;
  keep?: (typeof insideFields)[number][];
};

// Snap follows the displayed board and its preset housings, never a custom keep-out.
// Rotate each extra volume in board space before taking its base-local bounding box.
function placedBounds(record: ComponentReference, host?: SdfLayer) {
  const envelope = componentEnvelope(record, host);
  const box = new Box3(new Vector3(...envelope.minMm), new Vector3(...envelope.maxMm));
  const pose = new Matrix4().compose(
    new Vector3(...envelope.positionMm),
    componentRotation(record),
    new Vector3().setScalar(record.scale),
  );
  for (const e of record.envelopes ?? []) {
    const diameter = e.shape === "frustum" ? Math.max(e.bottomDiameterMm, e.topDiameterMm) : 0;
    const size = new Vector3(
      e.shape === "box" ? e.widthMm : diameter,
      e.heightMm,
      e.shape === "box" ? e.depthMm : diameter,
    );
    const local = new Matrix4()
      .makeRotationFromQuaternion(componentRotation(e))
      .setPosition(...e.centerMm);
    box.union(
      new Box3().setFromCenterAndSize(new Vector3(), size).applyMatrix4(local.premultiply(pose)),
    );
  }
  return box;
}

export function linkedFeatureWarnings(layers: IndependentLayers, base: SdfLayer) {
  const warnings: string[] = [];
  const intent = base.assemblyPart?.enclosure;
  if (!intent) return warnings;
  const top = intent.parameters.innerHeightMm - reservedLidDepthMm(intent.parameters);
  for (const { definition: d } of intent.features ?? []) {
    if (d.kind === "cutout" && d.vMm + d.heightMm / 2 + (d.outsideFlareMm ?? 0) >= top)
      warnings.push(
        `${d.name} reaches the lid region. Lower the opening or increase inside height.`,
      );
    if (!d.association) {
      if (d.kind === "mounting")
        warnings.push(
          `${d.name} uses explicit centres. Check alignment manually after moving the board.`,
        );
      continue;
    }
    const record = layers.display.components.find((r) => r.id === d.association?.componentId);
    if (!record || record.hostId !== base.id || d.association.partId !== base.id)
      warnings.push(
        `${d.name} has a missing or detached reference. Restore its placement or remove the feature.`,
      );
    else if (
      d.kind === "mounting"
        ? mountingIsStale(d, record, base)
        : openingIsStale(d.association, record, base)
    )
      warnings.push(
        `${d.name} is stale. Select ${presetFor(record.preset).name} in Components and preview updated ${d.kind === "mounting" ? "posts" : "opening"}.`,
      );
  }
  return warnings;
}

const extent = (lo: number, hi: number) => Math.max(Math.abs(lo), Math.abs(hi));
const up = (mm: number) => Math.ceil(mm * 10 - 1e-5) / 10;
const show = (mm: number) => Number(mm.toFixed(2));

/** Millimetres in the recipe frame. Never move, snap or resize a reference. */
export function suggestEnclosure(layers: IndependentLayers, request: SizingRequest) {
  const { parameters: p, componentIds, baseId, marginMm: gap, keep = [] } = request;
  const mm = layers.display.precision.millimetresPerUnit;
  if (!Number.isFinite(mm) || mm <= 0)
    throw new Error("Set a positive physical scale in Precision first.");
  if (!Number.isFinite(gap) || gap < 0 || gap > 1000)
    throw new Error("Enter a component margin from 0 to 1000 mm.");
  if (!componentIds.length || new Set(componentIds).size !== componentIds.length)
    throw new Error("Choose at least one component, each only once.");
  const host = baseId ? layers.project.layerStack.get(baseId) : undefined;
  if (
    host &&
    (host.assemblyPart?.enclosure?.role !== "base" ||
      host.transform.scale.some((v) => Math.abs(v - 1) > 1e-8))
  )
    throw new Error("Choose an unscaled enclosure base. Restore full size before sizing.");
  const wall = p.wallThicknessMm,
    floor = p.floorThicknessMm;
  const corner = Math.max(0, p.cornerRadiusMm - wall);
  // Reserve the lower edge of the entire rail slot, including both clearances.
  const reserve = reservedLidDepthMm(p);
  const oldFloor = host
    ? (host.assemblyPart!.enclosure!.parameters.floorThicknessMm -
        host.assemblyPart!.enclosure!.parameters.innerHeightMm) /
      2
    : 0;
  // The most distant corner of the envelope must clear the rounded wall by gap.
  const side = gap + Math.max(0, corner - gap) * (1 - Math.SQRT1_2);
  const ring = 2 * (wall + p.lid.clearanceMm) + 0.1;
  let width = Math.max(ring, 2 * corner),
    depth = width,
    height = reserve + 0.1;
  const warnings: string[] = [];
  const items = componentIds.map((id) => {
    const index = layers.display.components.findIndex((r) => r.id === id);
    const r = layers.display.components[index];
    if (!r || r.hostId !== baseId)
      throw new Error(
        host
          ? "Choose references attached to this base. Apply placement in Components first."
          : "Choose unattached references for a new enclosure.",
      );
    const name = `${presetFor(r.preset).name} · ${index + 1}`;
    const box = placedBounds(r, host);
    const { min, max } = box;
    width = Math.max(width, 2 * (extent(min.x, max.x) + side));
    depth = Math.max(depth, 2 * (extent(min.z, max.z) + side));
    const snapped = r.gapMm !== undefined;
    // A free reference keeps its Y. Increasing height shifts each face by half the delta.
    // A snapped reference follows the floor, so only its headroom grows.
    if (snapped) {
      height = Math.max(height, max.y - oldFloor + gap + reserve);
      if (min.y - oldFloor < gap - 1e-6)
        warnings.push(
          `${name} needs a larger floor gap. Increase Snap clearance by ${show(gap - min.y + oldFloor)} mm and refit posts.`,
        );
    } else
      height = Math.max(height, floor + 2 * (gap - min.y), 2 * (max.y + gap + reserve) - floor);
    return {
      id,
      name,
      box,
      snapped,
      rotationDegrees: [...r.rotation],
      scale: r.scale,
      extraVolumes: r.envelopes?.length ?? 0,
    };
  });
  const minimum = { innerWidthMm: up(width), innerDepthMm: up(depth), innerHeightMm: up(height) };
  const proposed = { ...p, ...minimum };
  for (const key of keep) proposed[key] = p[key];
  const parameters = validateEnclosure(proposed);
  function review(h: number, w: number, d: number) {
    const floorAt = (floor - h) / 2;
    const boxes = items.map((item) =>
      item.box.clone().translate(new Vector3(0, item.snapped ? floorAt - oldFloor : 0, 0)),
    );
    const issues: string[] = [];
    const bounds = boxes.map(({ min, max }, i) => {
      const { name, box: _, ...detail } = items[i];
      const wallMm = roundedWallClearance(
        extent(min.x, max.x),
        extent(min.z, max.z),
        0,
        w,
        d,
        corner,
      );
      const floorMm = min.y - floorAt,
        lidMm = floorAt + h - reserve - max.y;
      if (wallMm < gap - 1e-6)
        issues.push(
          `${name} has ${show(wallMm)} mm to wall/corner. Increase width or depth, or move inward.`,
        );
      if (floorMm < gap - 1e-6 && !detail.snapped)
        issues.push(`${name} has ${show(floorMm)} mm to floor. Raise it or increase height.`);
      if (lidMm < gap - 1e-6)
        issues.push(`${name} has ${show(lidMm)} mm to lid region. Increase height or lower it.`);
      for (let j = 0; j < i; j++) {
        const intersection = boxes[j].clone().intersect(boxes[i]);
        if (
          !intersection.isEmpty() &&
          Math.min(...intersection.getSize(new Vector3()).toArray()) > 1e-6
        )
          issues.push(
            `${name} and ${items[j].name} envelopes overlap. Check placement and offset or separate them.`,
          );
      }
      return {
        ...detail,
        name,
        minMm: min.toArray(),
        maxMm: max.toArray(),
        wallMm,
        floorMm,
        lidMm,
      };
    });
    return { bounds, issues };
  }
  return {
    parameters,
    minimum,
    marginMm: gap,
    sideAllowanceMm: side,
    lidReserveMm: reserve,
    millimetresPerModelUnit: mm,
    current: review(p.innerHeightMm, p.innerWidthMm, p.innerDepthMm),
    suggested: review(parameters.innerHeightMm, parameters.innerWidthMm, parameters.innerDepthMm),
    warnings,
    accuracy:
      "Conservative reference boxes in mm. Preset housings are illustrative. Check cables, posts, cuts and sculpted walls separately.",
  };
}
