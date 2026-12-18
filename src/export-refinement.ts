import type { SlotEdgeRefiner, SlotReport } from "./export-slots";
import type { Vec3 } from "./transform";
export type RefinementStats = { samples: number; improved: number; slots?: SlotReport };
export type RefinementOptions = {
  refineEdges?: boolean;
  refineSlots?: boolean;
  refineSlotFaces?: boolean;
};

/** The crossing solver and slot sampler share the remaining field-work quota.
 * The solver takes canonical endpoints shared by neighbouring cells and chunks.
 * Keep the bracket open, never move a lattice zero, never change cell signs.
 * A crossing is not necessarily unique. No inference about uncut edges. */
export function exportRefiner(
  evaluate: (x: number, y: number, z: number) => number,
  center: Vec3,
  step: number,
  gridSamples: number,
  sourceWork: number,
  stats: RefinementStats,
) {
  const remaining = Math.min(64_000_000, 256_000_000 - gridSamples * sourceWork);
  const limit = Math.floor(remaining / Math.max(sourceWork, 1));
  const threshold = step * 1e-5;
  const sample = (x: number, y: number, z: number) => {
    if (stats.samples >= limit)
      throw new Error(
        "Surface refinement exceeds the remaining source-sample budget. Turn refinement off or export fewer sources.",
      );
    stats.samples++;
    const value = evaluate(x + center[0], y + center[1], z + center[2]);
    if (!Number.isFinite(value)) throw new Error("Non-finite export refinement sample.");
    return value;
  };
  const refine: SlotEdgeRefiner = (a, b, loValue, hiValue, linear, bisect = false) => {
    const startsInside = loValue < 0;
    let lo = 0,
      hi = 1,
      best = linear,
      error = Infinity,
      t = linear;
    // Secant steps within a sign bracket, keeping the smallest sampled residual.
    for (let i = 0; i < 5; i++) {
      const value = sample(
        a[0] + t * (b[0] - a[0]),
        a[1] + t * (b[1] - a[1]),
        a[2] + t * (b[2] - a[2]),
      );
      // Equal residuals on a flat interval must keep the earlier crossing.
      // Roundoff alone can otherwise move a vertex between JS runtimes.
      if (Math.abs(value) + step * 1e-9 < error) {
        best = t;
        error = Math.abs(value);
        if (error <= threshold) break;
      }
      const negative = value < 0;
      if (startsInside === negative) {
        lo = t;
        loValue = value;
      } else {
        hi = t;
        hiValue = value;
      }
      t = lo + (hi - lo) * (loValue / (loValue - hiValue));
      if (!(lo < t && t < hi) || Math.abs(t - linear) > 0.45) break;
    }
    // A shallow depth band can clip the distance along a long edge to
    // almost zero on one side. Secant steps then stall far from the corner.
    // For local face patches only, finish in the original sign bracket.
    if (bisect && error > threshold) {
      lo = 0;
      hi = 1;
      for (let i = 0; i < 16; i++) {
        best = (lo + hi) / 2;
        const value = sample(
          a[0] + best * (b[0] - a[0]),
          a[1] + best * (b[1] - a[1]),
          a[2] + best * (b[2] - a[2]),
        );
        if (Math.abs(value) <= threshold) break;
        const negative = value < 0;
        if (negative === startsInside) lo = best;
        else hi = best;
      }
    }
    if (best !== linear) stats.improved++;
    return best;
  };
  return Object.assign(refine, { sample });
}
