import type { CameraFrame } from "./camera-perspective";
import type { XRSceneRig } from "./xr-scene";

const key = "sculpt.camera-spot.v1";
const maxSide = 320;

type Placement = {
  centre: number[];
  rotation: number[];
  scale: number;
};
type StoredSpot = Placement & { width: number; height: number; pixels: string };

function validSide(n: number) {
  return Number.isInteger(n) && n >= 48 && n <= maxSide;
}

function validPlacement({ centre, rotation, scale }: Placement) {
  return (
    Array.isArray(centre) &&
    centre.length === 3 &&
    centre.every((n) => Number.isFinite(n) && Math.abs(n) < 100) &&
    Array.isArray(rotation) &&
    rotation.length === 4 &&
    rotation.every(Number.isFinite) &&
    Math.abs(Math.hypot(...rotation) - 1) < 1e-4 &&
    Number.isFinite(scale) &&
    scale >= 0.01 &&
    scale <= 5
  );
}

/** Save only the low-resolution tracking luminance and presentation pose. A
 * single replacement write leaves the last spot intact on a quota failure. */
export function saveSpot({ data, width, height }: CameraFrame, rig: XRSceneRig): void {
  const n = width * height;
  if (!validSide(width) || !validSide(height) || (data.length !== n && data.length !== 4 * n))
    throw new Error("The camera reference is unavailable.");
  const root = rig.workspaceRoot;
  const placement: Placement = {
    centre: rig.turntable.centre
      .clone()
      .multiplyScalar(root.scale.x)
      .applyQuaternion(root.quaternion)
      .add(root.position)
      .toArray(),
    rotation: root.quaternion.toArray(),
    scale: root.scale.x / rig.presentationScale,
  };
  if (!validPlacement(placement)) throw new Error("Recenter the model before saving this spot.");
  let bytes = "";
  for (let i = 0; i < n; i++) {
    const value =
      data.length === n
        ? data[i]
        : (77 * data[4 * i] + 150 * data[4 * i + 1] + 29 * data[4 * i + 2]) >> 8;
    bytes += String.fromCharCode(value);
  }
  const spot: StoredSpot = { width, height, pixels: btoa(bytes), ...placement };
  try {
    localStorage.setItem(key, JSON.stringify(spot));
  } catch {
    throw new Error("Could not save this spot. Check browser storage access and free space.");
  }
}

export function readSpot(): { image: CameraFrame; apply(rig: XRSceneRig): void } | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw || raw.length > 4 * Math.ceil(maxSide ** 2 / 3) + 512) return null;
    const spot = JSON.parse(raw) as StoredSpot;
    if (!spot || !validPlacement(spot)) return null;
    const { width, height, pixels, rotation, scale, centre } = spot;
    if (
      !validSide(width) ||
      !validSide(height) ||
      typeof pixels !== "string" ||
      pixels.length !== 4 * Math.ceil((width * height) / 3)
    )
      return null;
    const decoded = atob(pixels);
    if (decoded.length !== width * height) return null;
    const data = new Uint8ClampedArray(decoded.length);
    for (let i = 0; i < data.length; i++) data[i] = decoded.charCodeAt(i);
    return {
      image: { width, height, data },
      apply(rig) {
        // Preserve the apparent fit even if the newly opened sculpture has
        // a different centre or diameter. No model transforms are changed.
        const root = rig.workspaceRoot;
        root.scale.setScalar(scale * rig.presentationScale);
        root.quaternion.fromArray(rotation).normalize();
        root.position
          .fromArray(centre)
          .sub(
            rig.turntable.centre
              .clone()
              .multiplyScalar(root.scale.x)
              .applyQuaternion(root.quaternion),
          );
        root.updateWorldMatrix(true, true);
      },
    };
  } catch {
    return null;
  }
}

export function forgetSpot(): void {
  try {
    localStorage.removeItem(key);
  } catch {
    throw new Error("Could not remove this spot. Check browser storage access.");
  }
}
