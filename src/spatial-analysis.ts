import { Ray, Vector3 } from "three";
import type { FitReport } from "./assembly";
import { type ExportProgress, ExportWork } from "./export-mesh";
import type { IndependentLayers } from "./independent-layers";
import { type SpatialField, spatialField, spatialGradient } from "./spatial-field";
import type { Vec3 } from "./transform";

type Pair = { type: "spatial.pair"; id: string; otherId: string; clearanceMM?: number };
type Surface = {
  type: "spatial.surface";
  id: string;
  originMM: Vec3;
  direction: Vec3;
  alignTo?: Vec3;
};
export type SpatialRequest = Pair | Surface;

export type SpatialPairReport = FitReport & {
  type: "spatial.pair";
  id: string;
  otherId: string;
  relation: "intersecting" | "touching" | "separated" | "unknown";
  closestPointsMM: [Vec3, Vec3] | null;
};

// Numerical zero is distinct from the (much larger) sampling uncertainty.
const epsilon = 1e-7;
const gridCells = 32;

function at(field: SpatialField, p: Vector3) {
  return field.sample(p.x, p.y, p.z);
}

// A completely subtracted Boolean can retain a zero set with no solid
// behind it. Accept a projected witness only when it separates inside and out.
export function boundaryNormal(field: SpatialField, point: Vector3, h: number) {
  const normal = spatialGradient(field, point, h).normalize();
  const inside = point.clone().addScaledVector(normal, -h);
  const outside = point.clone().addScaledVector(normal, h);
  return field.sample(inside.x, inside.y, inside.z) < 0 &&
    field.sample(outside.x, outside.y, outside.z) > 0
    ? normal
    : null;
}

// A sculpt or composite field need not be a true Euclidean distance field.
// Accept projection only on the evaluated zero set and measure between witnesses.
export function project(field: SpatialField, seed: Vector3, h: number) {
  const point = seed.clone();
  for (let i = 0; i < 12; i++) {
    const d = at(field, point);
    if (Math.abs(d) < epsilon * 0.1) return point;
    const g = spatialGradient(field, point, h);
    if (g.lengthSq() < 1e-12) break;
    point.addScaledVector(g, -d / g.lengthSq());
  }
  return null;
}

// Near tangency, alternating projections can converge arbitrarily slowly.
// Descend the other field in this surface's tangent plane, projecting each
// trial back to the surface. Reject uphill moves at CSG seams.
function refine(own: SpatialField, other: SpatialField, seed: Vector3, h: number) {
  let p = seed;
  let step = own.bounds.getSize(new Vector3()).length() / 8;
  for (let i = 0; i < 16; i++) {
    const d = at(other, p);
    if (d < epsilon) break;
    const normal = spatialGradient(own, p, h).normalize();
    const tangent = spatialGradient(other, p, h).projectOnPlane(normal);
    if (tangent.lengthSq() < 1e-12) break;
    const candidate = project(own, p.clone().addScaledVector(tangent, -step), h);
    if (candidate && at(other, candidate) < d) {
      p = candidate;
      step *= 1.5;
    } else step *= 0.5;
  }
  return p;
}

/** Bisect a bracket with one known inside and one outside sample. */
export function boundary(field: SpatialField, inside: Vector3, outside: Vector3) {
  const a = inside.clone(),
    b = outside.clone(),
    mid = new Vector3();
  for (let i = 0; i < 48; i++) {
    mid.lerpVectors(a, b, 0.5);
    (at(field, mid) < 0 ? a : b).copy(mid);
    if (a.distanceToSquared(b) < epsilon ** 2 * 0.01) break;
  }
  return mid;
}

async function pair(
  editor: IndependentLayers,
  request: Pair,
  work: ExportWork,
): Promise<SpatialPairReport> {
  const { id, otherId } = request;
  const { hierarchy, layers } = editor.project.layerStack;
  if (
    id === otherId ||
    hierarchy.descendants(id).includes(otherId) ||
    hierarchy.descendants(otherId).includes(id)
  )
    throw new Error("Choose two independent objects.");
  const clearance =
    request.clearanceMM === undefined
      ? Math.max(
          ...[id, otherId].map(
            (key) => layers.find((l) => l.id === key)?.assemblyPart?.clearanceMM ?? 0,
          ),
        )
      : request.clearanceMM;
  if (!Number.isFinite(clearance) || clearance < 0 || clearance > 1000)
    throw new Error("Clearance must be 0–1000 mm.");
  const a = spatialField(editor, id),
    b = spatialField(editor, otherId);
  const collisionRegionsMM: Vec3[] = [];
  let samples = 0,
    effectiveResolutionMM = Math.max(a.sourceStepMM, b.sourceStepMM);

  // Sample each object's domain independently. Widely separated objects
  // and small objects enclosed in another object retain a full search grid.
  async function seed(own: SpatialField, other: SpatialField, side: number) {
    const min = own.bounds.min,
      step = own.bounds.getSize(new Vector3()).divideScalar(gridCells);
    effectiveResolutionMM = Math.max(effectiveResolutionMM, step.x, step.y, step.z);
    let best = Infinity;
    const p = new Vector3();
    for (let z = 0; z <= gridCells; z++) {
      const pz = min.z + step.z * z;
      for (let y = 0; y <= gridCells; y++) {
        await work.pause(
          "Sampling object interiors",
          side * (gridCells + 1) + z,
          2 * (gridCells + 1),
        );
        const py = min.y + step.y * y;
        for (let x = 0; x <= gridCells; x++) {
          const px = min.x + step.x * x;
          samples++;
          if (own.sample(px, py, pz) >= -epsilon) continue;
          const distance = other.sample(px, py, pz);
          if (distance < -epsilon && collisionRegionsMM.length < 32)
            collisionRegionsMM.push([px, py, pz]);
          if (distance < best) {
            best = distance;
            p.set(px, py, pz);
          }
        }
      }
    }
    return Number.isFinite(best) ? p : null;
  }
  const first = await seed(a, b, 0),
    second = await seed(b, a, 1);
  let gap = Infinity,
    closestPointsMM: [Vec3, Vec3] | null = null;
  if (!collisionRegionsMM.length && first && second) {
    const h = Math.max(epsilon, effectiveResolutionMM * 0.0001);
    // A bracketed fallback still yields genuine surface points when a
    // sparse field is flat outside its narrow band.
    const pa = boundary(a, first, second),
      pb = boundary(b, second, first);
    gap = pa.distanceTo(pb);
    closestPointsMM = [pa.toArray(), pb.toArray()];
    for (const reversed of [false, true]) {
      const [own, other, start] = reversed ? ([b, a, pb] as const) : ([a, b, pa] as const);
      let p = refine(own, other, start, h);
      for (let i = 0; i < 24; i++) {
        await work.pause("Refining closest surfaces", i, 24);
        const intoOther = at(other, p);
        if (intoOther < -epsilon) {
          // Confirm an interior witness. A surface alone is not a collision.
          const n = spatialGradient(own, p, h).normalize();
          const inside = p.clone().addScaledVector(n, intoOther * 0.5);
          if (at(own, inside) < -epsilon && at(other, inside) < -epsilon)
            collisionRegionsMM.push(inside.toArray());
        }
        const q = project(other, p, h);
        if (!q) break;
        const d = p.distanceTo(q);
        if (d < gap && boundaryNormal(own, p, h) && boundaryNormal(other, q, h)) {
          gap = d;
          closestPointsMM = reversed ? [q.toArray(), p.toArray()] : [p.toArray(), q.toArray()];
        }
        const next = project(own, q, h);
        if (!next || p.distanceToSquared(next) < epsilon ** 2 || collisionRegionsMM.length) break;
        p = next;
      }
    }
  }
  const overlap = collisionRegionsMM.length > 0;
  const minimum = overlap || gap < epsilon ? 0 : Number.isFinite(gap) ? gap : null;
  const belowResolution = clearance < effectiveResolutionMM;
  const violation = minimum === null ? null : overlap || minimum + epsilon < clearance;
  return {
    type: "spatial.pair",
    id,
    otherId,
    units: "mm",
    approximate: true,
    relation: overlap
      ? "intersecting"
      : minimum === null
        ? "unknown"
        : minimum === 0
          ? "touching"
          : "separated",
    minimumSeparationMM: minimum,
    sampledOverlap: overlap,
    nominalClearanceMM: clearance,
    effectiveResolutionMM,
    belowResolution,
    clearanceViolation: violation,
    collisionRegionsMM,
    closestPointsMM: overlap ? null : closestPointsMM,
    samples,
    warnings: [
      "Sampled interior and local surface search can miss small features, intersections or a closer gap.",
      ...(minimum === null ? ["No reliable interior samples. Separation is unknown."] : []),
      ...(belowResolution
        ? ["Requested clearance is smaller than the effective sample spacing."]
        : []),
      ...(violation ? ["Sampled geometry violates the requested clearance."] : []),
    ],
  };
}

function vector(v: Vec3, direction = true) {
  if (
    !Array.isArray(v) ||
    v.length !== 3 ||
    ![v[0], v[1], v[2]].every((n) => Number.isFinite(n) && Math.abs(n) <= 1e9)
  )
    throw new Error("Supply three finite, bounded coordinates.");
  const p = new Vector3(...v);
  if (!direction) return p;
  if (p.lengthSq() < 1e-24) throw new Error("Supply a nonzero direction.");
  return p.normalize();
}

async function surface(editor: IndependentLayers, request: Surface, work: ExportWork) {
  const { id } = request;
  const origin = vector(request.originMM, false),
    direction = vector(request.direction);
  const axis = request.alignTo === undefined ? null : vector(request.alignTo);
  const field = spatialField(editor, id);
  const span = field.bounds.getSize(new Vector3()).length();
  const step = span / 4096;
  const effectiveResolutionMM = Math.max(field.sourceStepMM, step);
  if (at(field, origin) < -epsilon)
    throw new Error("Start the surface probe outside solid material.");
  const domain = field.bounds.clone().expandByScalar(step);
  const start = domain.containsPoint(origin)
    ? origin
    : new Ray(origin, direction).intersectBox(domain, new Vector3());
  let samples = 0;
  async function cross(from: Vector3, along: Vector3, enter: boolean) {
    const previous = from.clone(),
      p = new Vector3();
    for (let i = 1; i <= 4100; i++) {
      if (i % 64 === 0) await work.pause("Inspecting wall", i, 4100);
      p.copy(from).addScaledVector(along, i * step);
      samples++;
      if (at(field, p) < 0 === enter)
        return enter ? boundary(field, p, previous) : boundary(field, previous, p);
      if (!domain.containsPoint(p)) break;
      previous.copy(p);
    }
    return null;
  }
  const point = start && (await cross(start, direction, true));
  if (!point) throw new Error("No entry into the sampled object along this ray.");
  const normal = spatialGradient(field, point, Math.max(epsilon, step * 0.1)).normalize();
  if (!normal.lengthSq()) throw new Error("No reliable surface normal at this point.");
  const inward = normal.clone().negate();
  const inside = point.clone().addScaledVector(inward, epsilon);
  const exit = at(field, inside) < 0 ? await cross(inside, inward, false) : null;
  const thickness = exit ? exit.distanceTo(point) : null;
  return {
    type: "spatial.surface" as const,
    id,
    units: "mm" as const,
    approximate: true as const,
    pointMM: point.toArray(),
    normal: normal.toArray(),
    alignmentDegrees: axis ? (normal.angleTo(axis) * 180) / Math.PI : null,
    wallThicknessMM: thickness,
    oppositePointMM: exit?.toArray() ?? null,
    effectiveResolutionMM,
    samples,
    warnings: [
      "Local thickness along the inward normal. Corners and features below sampling resolution can affect the result.",
      ...(thickness === null
        ? ["No reliable opposite surface."]
        : thickness < effectiveResolutionMM
          ? ["Thickness is below effective sample spacing."]
          : []),
    ],
  };
}

export type SpatialSurfaceReport = Awaited<ReturnType<typeof surface>>;
type InspectArgs<R> = [
  editor: IndependentLayers,
  request: R,
  signal?: AbortSignal,
  progress?: (p: ExportProgress) => void,
];
export function inspectSpatial(...args: InspectArgs<Pair>): Promise<SpatialPairReport>;
export function inspectSpatial(...args: InspectArgs<Surface>): Promise<SpatialSurfaceReport>;
export function inspectSpatial(
  ...args: InspectArgs<SpatialRequest>
): Promise<SpatialPairReport | SpatialSurfaceReport>;
export async function inspectSpatial(
  ...[editor, request, signal, progress]: InspectArgs<SpatialRequest>
) {
  if (!editor.recoveryReady || editor.modellingBusy)
    throw new Error("Finish editing before spatial inspection.");
  const revision = editor.modellingRevision;
  const work = new ExportWork(
    signal,
    () => editor.recoveryReady && editor.modellingRevision === revision,
    progress,
    true,
  );
  work.check();
  if (request.type !== "spatial.pair" && request.type !== "spatial.surface")
    throw new Error("Unknown spatial operation.");
  const result =
    request.type === "spatial.pair"
      ? await pair(editor, request, work)
      : await surface(editor, request, work);
  work.check();
  return result;
}
