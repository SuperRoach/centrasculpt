/** Existing project/desktop brush-radius bounds, shared by every settings surface. */
export const BRUSH_RADIUS_LIMITS = Object.freeze({ min: 0.12, max: 0.5 });

/** Keep a working radius of at least two samples on fine layers. The native
 * archive retains its original range, so small radii are session settings. */
export function fineBrushMinimum(spacing: number): number {
  return Number.isFinite(spacing) && spacing > 0
    ? Math.min(BRUSH_RADIUS_LIMITS.min, Math.max(0.005, spacing * 2))
    : BRUSH_RADIUS_LIMITS.min;
}
