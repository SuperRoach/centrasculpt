import { compositeLayout, prepareComposite } from "./compositor";
import { type SculptProject, SdfLayer, validateName } from "./layers";
import { layerCapacity, MAX_PROJECT_LAYERS, MAX_PROJECT_VOXELS } from "./project";
import { SDFVolume } from "./sdf";
import { SparseSDFVolume } from "./sparse-sdf";
import type { Vec3 } from "./transform";
import { volumeSampleCount } from "./volume-store";
export type SurfaceView = "separate" | "boolean";
export type BakeOptions = {
  name: string;
  resolution: number;
  hideSources: boolean;
  sourceIds?: string[];
  storage?: "dense" | "sparse";
};
export type BakePlan = {
  resolution: number;
  center: Vec3;
  extent: number;
  scale: number;
  min: Vec3;
  max: Vec3;
  worldStep: number;
  sourceIds: string[];
  gridBytes: number;
  projectGridBytes: number;
  detailLimited: boolean;
  merge?: boolean;
  requestedSourceIds?: string[];
  storage?: BakeOptions["storage"];
};
export type BakeProgress = { stage: "sampling" | "meshing"; completed: number; total: number };
export type BakeStats = {
  samplingMs: number;
  meshingMs: number;
  totalMs: number;
  resolution: number;
  triangles: number;
  worldStep: number;
  gridBytes: number;
};
export function bakeSources(project: SculptProject, ids?: readonly string[]) {
  if (!ids) return project.layerStack.compositionLayers;
  if (
    ids.length === 1 &&
    (project.layerStack.get(ids[0]).booleanModifiers?.length ||
      project.layerStack.get(ids[0]).array?.enabled)
  ) {
    const composition = project.layerStack.compositionLayers;
    const needed = new Set<string>();
    const visit = (id: string) => {
      if (needed.has(id)) return;
      needed.add(id);
      for (const m of composition.find((l) => l.id === id)?.booleanModifiers ?? [])
        visit(m.sourceId);
    };
    visit(ids[0]);
    return composition
      .filter((l) => needed.has(l.id))
      .map((l) => {
        const result = new SdfLayer(l.volume, {
          ...l.metadata(),
          transform: l.transform,
          visible: l.id === ids[0],
          operation: "union",
        });
        result.detailContext = l.detailContext;
        return result;
      });
  }
  if (ids.length !== 2 || new Set(ids).size !== 2 || ids.some((id) => typeof id !== "string"))
    throw new Error("Choose two different layers to merge.");
  return ids.map((id) => {
    const l = project.layerStack.get(id);
    return new SdfLayer(l.volume, {
      ...l.metadata(),
      transform: l.transform,
      visible: true,
      operation: "union",
    });
  });
}
export function planBake(
  project: SculptProject,
  resolution: number,
  sourceIds?: string[],
): BakePlan {
  if (![64, 128, 192].includes(resolution))
    throw new Error("Bake resolution must be 64³, 128³ or 192³.");
  const layers = project.layerStack.compositionLayers,
    sources = bakeSources(project, sourceIds),
    visible = sources.filter((l) => l.visible);
  if (!visible.length) throw new Error("Show at least one source layer before baking.");
  if (layerCapacity(project.layerStack.layers).layers >= MAX_PROJECT_LAYERS)
    throw new Error(
      `Bake needs room for a new layer (maximum ${MAX_PROJECT_LAYERS}). Original layers are never deleted.`,
    );
  if (!Number.isSafeInteger(Math.max(...layers.map((l) => l.order)) + 1))
    throw new Error(
      "Layer ordering is outside the supported Bake range. Reorder sources before baking.",
    );
  const count = layers.reduce((sum, l) => sum + volumeSampleCount(l.volume), 0) + resolution ** 3;
  if (count > MAX_PROJECT_VOXELS)
    throw new Error(
      "Bake exceeds the project voxel budget, including hidden sources. Choose a lower output resolution; sources were kept.",
    );
  const layout = compositeLayout(sources, resolution),
    scale = layout.extent / 1.6;
  if (
    !Number.isFinite(scale) ||
    scale < 0.001 ||
    scale > 1000 ||
    layout.center.some((v) => !Number.isFinite(v) || Math.abs(v) > 1000)
  )
    throw new Error(
      "Bake bounds exceed supported transform limits. Move/scale sources closer together before baking.",
    );
  return {
    ...(sourceIds ? { merge: sourceIds.length === 2, requestedSourceIds: [...sourceIds] } : {}),
    resolution,
    center: layout.center,
    extent: layout.extent,
    scale,
    min: layout.center.map((v) => v - layout.extent) as Vec3,
    max: layout.center.map((v) => v + layout.extent) as Vec3,
    worldStep: (2 * layout.extent) / (resolution - 1),
    sourceIds: sources
      .filter(
        (l) =>
          l.visible || sources.some((s) => s.booleanModifiers?.some((m) => m.sourceId === l.id)),
      )
      .map((l) => l.id),
    gridBytes: resolution ** 3 * 8,
    projectGridBytes: count * 8,
    detailLimited: (2 * layout.extent) / (resolution - 1) > layout.desiredStep * 1.001,
  };
}
export function validateBakeOptions(options: BakeOptions): BakeOptions {
  if (typeof options.hideSources !== "boolean")
    throw new Error("Choose whether to hide the sources.");
  if (options.storage !== undefined && options.storage !== "dense" && options.storage !== "sparse")
    throw new Error("Unknown Bake storage backend.");
  return {
    ...(options.sourceIds ? { sourceIds: [...options.sourceIds] } : {}),
    name: validateName(options.name).trim(),
    resolution: options.resolution,
    hideSources: options.hideSources,
    storage: options.storage,
  };
}
export const yieldBake = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
export function checkBakeCancelled(signal?: AbortSignal): void {
  if (signal?.aborted) throw new Error("Bake cancelled. Source layers were kept.");
}
/** Samples the ordered WORLD field, storing local distances in a normalized editable grid.
 * Normalized local bounds preserve native v3 compatibility; uniform TRS restores world size.
 */
export async function sampleBake(
  project: SculptProject,
  plan: BakePlan,
  signal?: AbortSignal,
  progress?: (p: BakeProgress) => void,
): Promise<{ volume: SDFVolume | SparseSDFVolume; samplingMs: number }> {
  checkBakeCancelled(signal);
  const volume =
      plan.storage === "sparse"
        ? new SparseSDFVolume(plan.resolution)
        : new SDFVolume(plan.resolution, 1.6, false),
    dense = volume.getDenseView(),
    sample = prepareComposite(bakeSources(project, plan.requestedSourceIds)),
    n = plan.resolution;
  let samplingMs = 0,
    start = performance.now(),
    negative = false;
  for (let z = 0; z < n; z++) {
    const wz = volume.coordinate(z) * plan.scale + plan.center[2];
    for (let y = 0; y < n; y++) {
      const wy = volume.coordinate(y) * plan.scale + plan.center[1];
      for (let x = 0; x < n; x++) {
        const value =
          sample(volume.coordinate(x) * plan.scale + plan.center[0], wy, wz) / plan.scale;
        if (!Number.isFinite(value))
          throw new Error("Bake produced invalid SDF samples. Source layers were kept.");
        // Saturate far-field magnitudes to existing native/sculpt stability bounds, preserving zeros.
        const next = Math.fround(Math.max(-6.4, Math.min(6.4, value)));
        if (
          (x === 0 || y === 0 || z === 0 || x === n - 1 || y === n - 1 || z === n - 1) &&
          next <= 0
        )
          throw new Error("Bake boundary would clip the result. Source layers were kept.");
        const index = volume.index(x, y, z);
        if (dense) dense[index] = next;
        else volume.writeVoxel(index, next);
        if (next < 0) negative = true;
      }
      const elapsed = performance.now() - start;
      if (elapsed >= 3 || (y === n - 1 && (z % 4 === 3 || z === n - 1))) {
        samplingMs += elapsed;
        progress?.({ stage: "sampling", completed: z + Number(y === n - 1), total: n });
        await yieldBake();
        checkBakeCancelled(signal);
        start = performance.now();
      }
    }
  }
  if (!negative)
    throw new Error(
      "Boolean result is empty at this resolution. No layer was created. Try a higher resolution if the result has tiny features.",
    );
  return { volume, samplingMs };
}
