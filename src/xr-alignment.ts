import { Matrix4, Quaternion, Vector3 } from "three";

const key = "pliant.ar.alignment.v1";
const up = new Vector3(0, 1, 0);

export type SurfacePose = { point: Vector3; rotation: Quaternion };
// The local point touched by the anchor remains stable when the project's
// bounds change. It is meaningful only for the project that was placed.
export type ModelPin = {
  project: string;
  foot: number[];
  scale: number;
  actual: boolean;
  // Model orientation relative to the surface, in x, y, z, w order.
  // Older placements use the surface orientation directly.
  rotation?: number[];
  // Slide in metres along the anchor's local X and Z axes. Older pins
  // sit directly on the anchor.
  offset?: number[];
};
type Alignment = {
  span: number;
  offset: number[];
  rotation: number[];
  wall: boolean;
  pin?: ModelPin;
};

function tuple(values: number[], size: number) {
  return Array.isArray(values) && values.length === size && values.every(Number.isFinite);
}

function unitQuaternion(values: number[]) {
  return tuple(values, 4) && Math.abs(1 - Math.hypot(...values)) < 1e-5;
}

export function copyPin({ project, foot, scale, actual, rotation, offset }: ModelPin): ModelPin {
  const pin: ModelPin = { project, foot: [...foot], scale, actual };
  if (rotation) pin.rotation = [...rotation];
  if (offset) pin.offset = [...offset];
  return pin;
}

export function validPin(pin: ModelPin): boolean {
  return (
    !!pin &&
    typeof pin.project === "string" &&
    pin.project.length > 0 &&
    pin.project.length <= 256 &&
    tuple(pin.foot, 3) &&
    Math.hypot(...pin.foot) <= 1e7 &&
    (pin.rotation === undefined || unitQuaternion(pin.rotation)) &&
    (pin.offset === undefined || (tuple(pin.offset, 2) && Math.hypot(...pin.offset) <= 30)) &&
    Number.isFinite(pin.scale) &&
    pin.scale > 1e-10 &&
    pin.scale <= 1e6 &&
    typeof pin.actual === "boolean"
  );
}

function basis(first: SurfacePose, second: SurfacePose) {
  const y = up.clone().applyQuaternion(first.rotation).normalize();
  const other = up.clone().applyQuaternion(second.rotation).normalize();
  const x = second.point.clone().sub(first.point);
  if (y.dot(other) < 0.96 || Math.abs(x.dot(y)) > 0.05)
    throw Error("Use two marks on the same flat surface.");
  x.projectOnPlane(y);
  const span = x.length();
  if (!(span >= 0.15 && span <= 10)) throw Error("Pick marks 15 cm to 10 m apart.");
  const z = new Vector3().crossVectors(x.normalize(), y);
  const rotation = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, z));
  return { span, rotation, wall: Math.abs(y.y) < 0.5 };
}

function valid(data: Alignment) {
  return (
    data &&
    (data.pin === undefined || validPin(data.pin)) &&
    Number.isFinite(data.span) &&
    data.span >= 0.15 &&
    data.span <= 10 &&
    typeof data.wall === "boolean" &&
    tuple(data.offset, 3) &&
    Math.hypot(...data.offset) < 30 &&
    unitQuaternion(data.rotation)
  );
}

/** XR reference spaces need not agree between visits. Only retain the
 * placement relative to a physical pair of marks the user can find again. */
export function encodeAlignment(
  surface: SurfacePose,
  first: SurfacePose,
  second: SurfacePose,
  pin?: ModelPin,
): Alignment {
  const { span, rotation, wall } = basis(first, second);
  const inverse = rotation.invert();
  const data = {
    span,
    wall,
    pin,
    offset: surface.point.clone().sub(first.point).applyQuaternion(inverse).toArray(),
    rotation: inverse.multiply(surface.rotation).toArray(),
  };
  if (!valid(data)) throw Error("Choose marks closer to the model.");
  if (pin) data.pin = copyPin(pin);
  return data;
}

export function alignPlacement(
  saved: Alignment,
  first: SurfacePose,
  second: SurfacePose,
): SurfacePose {
  const { span, rotation, wall } = basis(first, second);
  if (
    !valid(saved) ||
    wall !== saved.wall ||
    Math.abs(saved.span - span) > Math.max(0.04, 0.1 * saved.span)
  )
    throw Error("Those marks don’t match. Try the original two marks in order.");
  const point = new Vector3().fromArray(saved.offset).applyQuaternion(rotation).add(first.point);
  return {
    point,
    rotation: rotation.multiply(new Quaternion().fromArray(saved.rotation)).normalize(),
  };
}

export function savedAlignment(): Alignment | undefined {
  try {
    const text = localStorage.getItem(key);
    if (!text || text.length > 1024) return;
    const saved = JSON.parse(text);
    if (valid(saved)) return saved;
  } catch {
    /* Storage can be disabled for this site. */
  }
}

export function storeAlignment(data?: Alignment) {
  try {
    if (data) localStorage.setItem(key, JSON.stringify(data));
    else localStorage.removeItem(key);
  } catch {
    throw Error("Browser storage is unavailable. Check this site’s permissions.");
  }
}
