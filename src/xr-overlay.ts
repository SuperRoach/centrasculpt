import { Group } from "three";

// Three sorts each transparent draw by the nearest Group's renderOrder before
// the mesh's order. Keep panels and rays together, above all scene previews.
// Neither eye needs a depth clear. The sculpture retains the room depth mask.
export const XR_OVERLAY_ORDER = 1e6;
export const XR_OVERLAY_MATERIAL = {
  transparent: true,
  depthTest: false,
  depthWrite: false,
  toneMapped: false,
} as const;

export function xrOverlayGroup(): Group {
  const group = new Group();
  group.renderOrder = XR_OVERLAY_ORDER;
  return group;
}
