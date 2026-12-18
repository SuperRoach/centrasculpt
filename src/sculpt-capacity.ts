import { type DenseGrowthLimits, growthLayout } from "./dense-growth";
import { MAX_PROJECT_TRIANGLES } from "./project-format";
import { MAX_SPARSE_AXIS, type SparseSDFVolume } from "./sparse-sdf";
import type { VolumeBounds } from "./volume-store";

/** Spare blocks reduce future rebinding. Near a hard limit retry without
 * them. Keep the entire footprint, lattice spacing, alignment and halo. */
export function sparseBrushLayout(
  source: SparseSDFVolume,
  footprint: VolumeBounds,
  limits: Partial<DenseGrowthLimits>,
) {
  const layout = growthLayout(source, footprint, limits);
  if (
    layout &&
    (layout.dimensions.some((n) => n > (limits.maxAxisSamples ?? MAX_SPARSE_AXIS)) ||
      layout.latticeMin.some((v) => v < -MAX_SPARSE_AXIS) ||
      (limits.maxSamples !== undefined &&
        layout.dimensions.reduce((n, d) => n * d, 1) > limits.maxSamples))
  )
    return growthLayout(source, footprint, { ...limits, paddingBlocks: 0 });
  return layout;
}

// Published mesh counts include hidden sources. Native sign counting can
// differ for degenerate cells and pending meshes. It remains authoritative.
export function workingArea(
  volume: SparseSDFVolume,
  limits: Partial<DenseGrowthLimits>,
  memoryLimit: number,
  used: number,
  publishedTriangles: number,
) {
  const axisLimit = Math.min(limits.maxAxisSamples ?? MAX_SPARSE_AXIS, MAX_SPARSE_AXIS);
  const dimensions = volume.dimensions,
    longest = Math.max(...dimensions);
  const remainingAxisSamples = Math.max(0, axisLimit - longest);
  const remainingPages = volume.pageLimit - volume.allocatedPages;
  const remainingNegativeSamples = MAX_SPARSE_AXIS + Math.min(...volume.latticeMin);
  const remainingLogicalSamples =
    limits.maxSamples === undefined
      ? undefined
      : Math.max(0, limits.maxSamples - dimensions.reduce((n, d) => n * d, 1));
  const remainingBytes = Math.max(0, memoryLimit - used);
  const remainingTriangles = Math.max(0, MAX_PROJECT_TRIANGLES - publishedTriangles);
  const room = {
    remainingAxisSamples,
    remainingPages,
    remainingNegativeSamples,
    remainingLogicalSamples,
    remainingBytes,
    publishedTriangles,
    remainingTriangles,
  };
  const local = "Use a separate clay layer for local detail if capacity allows.";
  const notice = (capacityWarning?: string, capacityDetail = "", capacityAdvice?: string) => ({
    ...room,
    capacityWarning,
    capacityAdvice,
    capacityDetail,
    desktopWarning: capacityWarning
      ? [
          capacityWarning + ".",
          capacityDetail,
          capacityAdvice === local
            ? "Use Place detail sphere in Sculpt if a layer slot and memory are available."
            : capacityAdvice,
        ].join(" ")
      : "",
  });
  if (remainingBytes <= memoryLimit * 0.15)
    return notice(
      "Project memory limit approaching",
      `${(remainingBytes / 1024 ** 2).toFixed(1)} MiB estimated free.`,
      "Save a copy and reopen to release session Undo history.",
    );
  if (remainingTriangles <= MAX_PROJECT_TRIANGLES * 0.15)
    return notice(
      "Project triangle limit approaching",
      `${publishedTriangles.toLocaleString()} mesh triangles including hidden sources. Native limit ${MAX_PROJECT_TRIANGLES.toLocaleString()}.`,
      publishedTriangles >= MAX_PROJECT_TRIANGLES
        ? "If saving fails, undo recent additions and save again."
        : "Save a copy now. Split further work into another project.",
    );
  if (
    remainingAxisSamples <= axisLimit * 0.15 ||
    remainingNegativeSamples <= MAX_SPARSE_AXIS * 0.15
  )
    return notice(
      "Sparse axis limit approaching",
      remainingNegativeSamples < remainingAxisSamples
        ? `${remainingNegativeSamples} negative-axis samples left before block alignment.`
        : `${remainingAxisSamples} samples left along ${"XYZ"[dimensions.indexOf(longest)]} before block alignment.`,
      local,
    );
  if (
    limits.maxSamples !== undefined &&
    remainingLogicalSamples !== undefined &&
    remainingLogicalSamples <= limits.maxSamples * 0.15
  )
    return notice(
      "Logical sample limit approaching",
      `${remainingLogicalSamples.toLocaleString()} samples left.`,
      local,
    );
  if (remainingPages <= volume.pageLimit * 0.15)
    return notice("Resident page limit approaching", `${remainingPages} pages left.`, local);
  return notice();
}
