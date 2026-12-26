import { Vector3 } from "three";
import type { BuildAxis } from "./manufacturing-support";
import type { PrintFace } from "./print-orientation";
import type { Vec3 } from "./transform";

export type PlatePart = {
  name: string;
  data: ArrayBuffer;
  up: Vec3;
  right: Vec3;
  role?: "base" | "lid";
};
export type PrintBed = { width: number; depth: number };
export type PlateOrientation = { id: string; axis: BuildAxis };

/** The mesh normal points into the bed in sculpture space. The build axis
 * points back out. The part transform has already been applied to the mesh.
 * Accept round-off from a quarter turn, never snap a sloping face. */
export function plateBuildAxis(normal: Vec3): BuildAxis | undefined {
  const axes = ["X", "Y", "Z"] as const;
  for (const [index, axis] of axes.entries()) {
    if (normal.every((v, i) => Math.abs(Math.abs(v) - Number(i === index)) <= 1e-6))
      return `${normal[index] < 0 ? "+" : "-"}${axis}`;
  }
}
export type Placement = {
  transform: number[];
  x: number;
  y: number;
  width: number;
  depth: number;
  height: number;
  contact: number;
  review: boolean;
  normal: Vec3;
  footprint: Uint8Array;
};
type Size = { width: number; depth: number };
type Box = Size & { x: number; y: number };
export const MARGIN = 5,
  GAP = 6;
export const PREVIEW_SIZE = 144;

// The selected outward normal points toward the bed. Project the part's
// right axis onto the bed to preserve a useful heading on rotated assemblies.
function frame(part: PlatePart, normal: Vec3, turn: boolean) {
  const z = new Vector3(...normal).normalize().negate();
  const x = new Vector3(...part.right);
  x.addScaledVector(z, -x.dot(z));
  if (x.lengthSq() < 1e-8) {
    x.set(...part.up);
    x.addScaledVector(z, -x.dot(z));
  }
  if (x.lengthSq() < 1e-8 || !z.lengthSq()) throw Error("Invalid print orientation.");
  x.normalize();
  const y = new Vector3().crossVectors(z, x).normalize();
  return turn ? [y, x.negate(), z] : [x, y, z];
}

export function chosenFace(part: PlatePart, faces: PrintFace[], choice: string): Vec3 {
  if (choice === "auto") return faces[0].normal;
  if (choice === "reverse") return new Vector3(...faces[0].normal).negate().toArray();
  if (choice === "upright") return new Vector3(...part.up).negate().toArray();
  if (choice === "inverted") return part.up;
  const face = faces[Number(choice)];
  if (!face) throw Error("Choose a valid bed face.");
  return face.normal;
}

function bounds(part: PlatePart, normal: Vec3) {
  const [x, y, z] = frame(part, normal, false);
  const min = new Vector3(Infinity, Infinity, Infinity);
  const max = new Vector3(-Infinity, -Infinity, -Infinity);
  const v = new Vector3(),
    view = new DataView(part.data);
  for (let i = 96; i < view.byteLength; i += 50) {
    for (let j = i; j < i + 36; j += 12) {
      v.set(view.getFloat32(j, true), view.getFloat32(j + 4, true), view.getFloat32(j + 8, true));
      v.set(x.dot(v), y.dot(v), z.dot(v));
      min.min(v);
      max.max(v);
    }
  }
  const width = max.x - min.x,
    depth = max.y - min.y,
    height = max.z - min.z;
  if (![width, depth, height].every((n) => Number.isFinite(n) && n > 0))
    throw Error("Invalid printable bounds.");
  return { min, max, width, depth, height };
}

// A conservative rectangular packing keeps even concave parts apart. Try
// multiple orders and quarter turns before asking for a different bed.
function pack(sizes: Size[], bed: PrintBed) {
  const capacity = [bed.width - 2 * MARGIN, bed.depth - 2 * MARGIN];
  const order = sizes.map((_, i) => i);
  for (const score of [
    (s: Size) => s.width * s.depth,
    (s: Size) => Math.max(s.width, s.depth),
    (s: Size) => s.depth,
    (s: Size) => s.width,
  ]) {
    const sorted = order.slice().sort((a, b) => score(sizes[b]) - score(sizes[a]));
    for (const vertical of [false, true]) {
      const placed = new Map<number, Box & { turn: boolean }>();
      let w = 0,
        d = 0;
      for (const i of sorted) {
        const occupied = [...placed.values()];
        const xs = [0, ...occupied.map((p) => p.x + p.width + GAP)];
        const ys = [0, ...occupied.map((p) => p.y + p.depth + GAP)];
        let best: (Box & { turn: boolean }) | undefined,
          bestCost = Infinity;
        for (const turn of [false, true]) {
          const width = turn ? sizes[i].depth : sizes[i].width;
          const depth = turn ? sizes[i].width : sizes[i].depth;
          for (const x of xs)
            for (const y of ys) {
              if (x + width > capacity[0] || y + depth > capacity[1]) continue;
              if (
                occupied.some(
                  (p) =>
                    x < p.x + p.width + GAP &&
                    x + width + GAP > p.x &&
                    y < p.y + p.depth + GAP &&
                    y + depth + GAP > p.y,
                )
              )
                continue;
              const cost = vertical
                ? (x + width) * (bed.depth + 1) + y + depth
                : (y + depth) * (bed.width + 1) + x + width;
              if (cost < bestCost) {
                best = { x, y, width, depth, turn };
                bestCost = cost;
              }
            }
        }
        if (!best) break;
        placed.set(i, best);
        w = Math.max(w, best.x + best.width);
        d = Math.max(d, best.y + best.depth);
      }
      if (placed.size === sizes.length)
        return order.map((i) => {
          const p = placed.get(i)!;
          return { ...p, x: p.x + (bed.width - w) / 2, y: p.y + (bed.depth - d) / 2 };
        });
    }
  }
  throw Error(
    "Parts do not fit this bed with 5 mm margins and 6 mm spacing. Change the bed, orientation or visible parts.",
  );
}

// Project the actual triangles at a bounded display resolution. Dark pixels
// denote triangles on the bed, pale pixels the remainder of the footprint.
function bedView(
  part: PlatePart,
  transform: number[],
  width: number,
  depth: number,
  height: number,
) {
  const size = PREVIEW_SIZE;
  const footprint = new Uint8Array(size * size),
    p = new Float64Array(9);
  const view = new DataView(part.data);
  const tolerance = Math.max(width, depth, height) * 2e-6;
  let contact = 0;
  for (let i = 96; i < view.byteLength; i += 50) {
    for (let j = 0; j < 9; j += 3) {
      const offset = i + 4 * j;
      const x = view.getFloat32(offset, true),
        y = view.getFloat32(offset + 4, true),
        z = view.getFloat32(offset + 8, true);
      for (let k = 0; k < 3; k++)
        p[j + k] =
          x * transform[k] + y * transform[k + 3] + z * transform[k + 6] + transform[k + 9];
    }
    const atBed = Math.max(p[2], p[5], p[8]) <= tolerance;
    const u = p[3] - p[0],
      v = p[4] - p[1],
      r = p[6] - p[0],
      s = p[7] - p[1],
      det = u * s - r * v;
    if (det >= 0) continue; // Only downward-facing surfaces contribute.
    if (atBed) contact -= det / 2;
    const left = Math.max(0, Math.ceil((Math.min(p[0], p[3], p[6]) * size) / width - 0.5));
    const right = Math.min(size - 1, Math.floor((Math.max(p[0], p[3], p[6]) * size) / width - 0.5));
    const bottom = Math.max(0, Math.ceil((Math.min(p[1], p[4], p[7]) * size) / depth - 0.5));
    const top = Math.min(size - 1, Math.floor((Math.max(p[1], p[4], p[7]) * size) / depth - 0.5));
    for (let row = bottom; row <= top; row++) {
      const y = ((row + 0.5) * depth) / size - p[1];
      for (let col = left; col <= right; col++) {
        const x = ((col + 0.5) * width) / size - p[0];
        const a = x * s - y * r,
          b = y * u - x * v;
        if (a <= 0 && b <= 0 && a + b >= det) {
          const at = (size - 1 - row) * size + col;
          if (atBed || !footprint[at]) footprint[at] = atBed ? 2 : 1;
        }
      }
    }
  }
  return { contact, footprint };
}

export function layoutPlate(parts: PlatePart[], normals: Vec3[], bed: PrintBed): Placement[] {
  if (!parts.length || normals.length !== parts.length)
    throw Error("Choose at least one printable part.");
  if (![bed.width, bed.depth].every((n) => Number.isFinite(n) && n >= 20 && n <= 5000))
    throw Error("Enter bed dimensions from 20 to 5,000 mm.");
  const sizes = parts.map((p, i) => bounds(p, normals[i]));
  const boxes = pack(sizes, bed);
  return parts.map((part, i) => {
    const { x, y, width, depth, turn } = boxes[i];
    const { min, max, height } = sizes[i];
    const [a, b, c] = frame(part, normals[i], turn);
    // 3MF uses a right-handed Z-up frame with a 4×3 row-vector transform.
    const transform = [
      a.x,
      b.x,
      c.x,
      a.y,
      b.y,
      c.y,
      a.z,
      b.z,
      c.z,
      turn ? -min.y : -min.x,
      turn ? max.x : -min.y,
      -min.z,
    ];
    const { contact, footprint } = bedView(part, transform, width, depth, height);
    transform[9] += x;
    transform[10] += y;
    return {
      x,
      y,
      width,
      depth,
      height,
      normal: normals[i],
      transform,
      contact,
      footprint,
      review: contact < 0.15 * width * depth,
    };
  });
}
