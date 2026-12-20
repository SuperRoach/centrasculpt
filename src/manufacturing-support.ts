import type { ExportWork } from "./export-mesh";
import { type Grid, surface } from "./printability-analysis";
import type { SpatialField } from "./spatial-field";
import type { Vec3 } from "./transform";

/** Direction from the build plate towards later layers, in sculpture space. */
export type BuildAxis = "+X" | "-X" | "+Y" | "-Y" | "+Z" | "-Z";
export type SupportMeasurements = {
  buildAxis: BuildAxis;
  maxBridgeMM: number | null;
  maxOverhangDeg: number | null;
  bridgeWitnessMM?: Vec3;
  overhangWitnessMM?: Vec3;
  bridgeSamples: number;
  overhangSamples: number;
  unresolvedSamples: number;
};

// An anchored span needs uninterrupted material on this plane and material
// on the previous plane at BOTH ends. The grid has an empty guard on every
// face. Cache by the left anchor within one slice and direction.
function anchoredSpan(
  field: SpatialField,
  grid: Grid,
  index: number,
  rise: number,
  axis: number,
  cache: Map<number, number>,
) {
  const { values, strides } = grid;
  const step = strides[axis];
  let left = index;
  while (values[left - rise] >= 0) {
    left -= step;
    if (values[left] >= 0) return Infinity;
  }
  const cached = cache.get(left);
  if (cached !== undefined) return cached;
  let right = index;
  while (values[right - rise] >= 0) {
    right += step;
    if (values[right] >= 0) return Infinity;
  }
  const start = surface(field, grid, axis, left - rise).p[axis];
  const end = surface(field, grid, axis, right - rise - step).p[axis];
  const length = end > start ? end - start : Infinity;
  cache.set(left, length);
  return length;
}

/** Read the printability grid before its flood fill. Each new underside
 * above the first occupied plane is a candidate. Only horizontal ceilings
 * can bridge. A slope is measured from vertical (90° for a free shelf).
 * Diagonal anchors, sub-grid features and skipped transitions can be missed.
 * Null means no sample of that kind was resolved. */
export async function measureSupports(
  field: SpatialField,
  grid: Grid,
  work: ExportWork,
  buildAxis: BuildAxis,
): Promise<SupportMeasurements> {
  work.check();
  if (!/^[+-][XYZ]$/.test(buildAxis)) throw new Error("Invalid build axis.");
  const { counts, strides, values } = grid;
  const up = "XYZ".indexOf(buildAxis[1]);
  const sign = buildAxis[0] === "+" ? 1 : -1;
  const rise = sign * strides[up];
  const u = (up + 1) % 3,
    v = (up + 2) % 3;
  const out: SupportMeasurements = {
    buildAxis,
    maxBridgeMM: null,
    maxOverhangDeg: null,
    bridgeSamples: 0,
    overhangSamples: 0,
    unresolvedSamples: 0,
  };
  // Every solid entry has a matching exit. Bound new underside probes to
  // 32,768 and count skipped candidates explicitly in complex solids.
  const skip = Math.max(1, Math.ceil(grid.crossings / (2 * 32768)));
  let candidates = 0,
    abovePlate = false;
  const rows = counts[v] - 2;
  const levels = counts[up] - 2;
  const alongU = new Map<number, number>(),
    alongV = new Map<number, number>();
  for (let level = 0; level < levels; level++) {
    alongU.clear();
    alongV.clear();
    const offset = (sign > 0 ? level + 1 : levels - level) * strides[up];
    let occupied = false;
    for (let j = 1; j <= rows; j++) {
      await work.pause("Checking bridges and overhangs", level * rows + j - 1, levels * rows);
      const row = offset + j * strides[v];
      for (let i = 1; i < counts[u] - 1; i++) {
        const index = row + i * strides[u];
        if (values[index] >= 0) continue;
        occupied = true;
        if (!abovePlate || values[index - rise] < 0) continue;
        if (candidates++ % skip) {
          out.unresolvedSamples++;
          continue;
        }
        const { p, normal } = surface(field, grid, up, Math.min(index, index - rise));
        const down = -sign * normal.getComponent(up);
        if (!(down > 0)) {
          out.unresolvedSamples++;
          continue;
        }
        if (down >= 1 - 1e-8) {
          const span = Math.min(
            anchoredSpan(field, grid, index, rise, u, alongU),
            anchoredSpan(field, grid, index, rise, v, alongV),
          );
          if (Number.isFinite(span)) {
            out.bridgeSamples++;
            if (out.maxBridgeMM === null || span > out.maxBridgeMM) {
              out.maxBridgeMM = span;
              out.bridgeWitnessMM = p;
            }
            continue;
          }
        }
        const angle = (Math.asin(Math.min(1, down)) * 180) / Math.PI;
        out.overhangSamples++;
        if (out.maxOverhangDeg === null || angle > out.maxOverhangDeg) {
          out.maxOverhangDeg = angle;
          out.overhangWitnessMM = p;
        }
      }
    }
    abovePlate ||= occupied;
  }
  work.check();
  return out;
}
