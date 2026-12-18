import { LayerStack, SculptProject, SdfLayer } from "./layers";
import { PackedSdfPage, type PackedSdfPageData } from "./packed-sdf-page";
import type { ProjectSnapshot } from "./project-snapshot";
import { sculptMask } from "./sculpt-mask";
import { sculptPaint } from "./sculpt-paint";
import { SDFVolume } from "./sdf";
import { MAX_SDF_PAGES, type ResidentPage, SparseSDFVolume } from "./sparse-sdf";
export type ProjectTransferSnapshot = ProjectSnapshot<Float32Array | PackedSdfPageData>;

/** Structured-clone boundary after native validation in a worker. */
export function projectTransfer(p: SculptProject): ProjectSnapshot;
export function projectTransfer(p: SculptProject, packed: true): ProjectTransferSnapshot;
export function projectTransfer(p: SculptProject, packed = false): ProjectTransferSnapshot {
  return {
    id: p.id,
    name: p.name,
    activeLayerId: p.activeLayerId,
    settings: p.settings,
    displayPreferences: p.displayPreferences,
    toolPreferences: p.toolPreferences,
    hierarchy: p.layerStack.hierarchy.enabled ? p.layerStack.hierarchy.snapshot() : undefined,
    layers: p.layerStack.layers.map((l) => ({
      metadata: l.metadata(),
      adaptive: l.adaptive,
      resolution: l.volume.resolution,
      extent: l.volume.extent,
      dimensions: l.volume.dimensions,
      latticeMin: l.volume.latticeMin ?? [0, 0, 0],
      values: l.volume.getDenseView(),
      sparse:
        l.volume instanceof SparseSDFVolume
          ? {
              defaultValue: l.volume.defaultValue,
              pages: new Map(packed ? l.volume.transferPages() : l.volume.residentPages()),
            }
          : undefined,
      mask: sculptMask(l.volume).snapshot(),
      paint: sculptPaint(l.volume).snapshot(),
    })),
  };
}
export function hydrateProject(s: ProjectTransferSnapshot): SculptProject {
  const layers = s.layers.map((l) => {
    let first = true;
    const v = l.sparse
      ? new SparseSDFVolume(
          l.resolution,
          l.extent,
          MAX_SDF_PAGES,
          { dimensions: l.dimensions, latticeMin: l.latticeMin },
          {
            defaultValue: l.sparse.defaultValue,
            pages: new Map<number, ResidentPage>(
              Array.from(l.sparse.pages, ([id, page]) => [
                id,
                page instanceof Float32Array ? page : PackedSdfPage.fromTransfer(page),
              ]),
            ),
          },
        )
      : new SDFVolume(
          l.resolution,
          l.extent,
          false,
          { dimensions: l.dimensions, latticeMin: l.latticeMin },
          (n) => {
            if (first) {
              first = false;
              if (!l.values) throw new Error("Missing snapshot voxel values.");
              return l.values;
            }
            return new Float32Array(n);
          },
        );
    if (l.mask) sculptMask(v).restore(l.mask);
    if (l.paint) sculptPaint(v).restore(l.paint);
    const layer = new SdfLayer(v, l.metadata);
    layer.adaptive = l.adaptive;
    return layer;
  });
  const p = new SculptProject(new LayerStack(layers, s.activeLayerId), s.settings, s.name, s.id);
  if (s.hierarchy) p.layerStack.hierarchy.restore(s.hierarchy);
  p.displayPreferences = s.displayPreferences;
  p.toolPreferences = s.toolPreferences;
  return p;
}

/** Transfer only owned voxel buffers. Recovery captures independent copies first. */
export function projectFieldBuffers(snapshot: ProjectTransferSnapshot): ArrayBuffer[] {
  const fields = snapshot.layers.flatMap(({ values, sparse }) =>
    values
      ? [values.buffer as ArrayBuffer]
      : [...(sparse?.pages.values() ?? [])].flatMap((page) =>
          page instanceof Float32Array
            ? [page.buffer as ArrayBuffer]
            : [
                page.codes.buffer as ArrayBuffer,
                ...(page.palette ? [page.palette.buffer as ArrayBuffer] : []),
              ],
        ),
  );
  for (const l of snapshot.layers)
    if (l.adaptive) fields.push(l.adaptive.words.buffer as ArrayBuffer);
  return fields;
}
