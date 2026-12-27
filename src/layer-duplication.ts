import { yieldBake } from "./bake";
import { type LayerMetadata, newId, SdfLayer } from "./layers";
import { copySculptMask, sculptMask } from "./sculpt-mask";
import { copySculptPaint, sculptPaint } from "./sculpt-paint";
import { SDFVolume } from "./sdf";
import { SparseSDFVolume } from "./sparse-sdf";
import { type VolumeStore, volumeSampleCount } from "./volume-store";

export function duplicateStorageBytes(original: VolumeStore, haloBytes: number) {
  return (
    (original instanceof SparseSDFVolume
      ? original.pageMemoryBytes + haloBytes
      : volumeSampleCount(original) * 8) +
    sculptMask(original).memoryBytes +
    sculptPaint(original).memoryBytes
  );
}

function denseCopyTarget(original: VolumeStore) {
  return new SDFVolume(original.resolution, original.extent, false, {
    dimensions: original.dimensions,
    latticeMin: original.latticeMin ?? [0, 0, 0],
  });
}

export function copyLayerVolume(original: VolumeStore): VolumeStore {
  if (original instanceof SparseSDFVolume) return original.copyResident();
  const dense = denseCopyTarget(original);
  dense.values.set(
    original.getDenseView() ??
      original.readRegion({
        min: [0, 0, 0],
        max: original.dimensions.map((n) => n - 1) as [number, number, number],
      }).values,
  );
  return dense;
}

export async function copyLayerVolumeAsync(
  original: VolumeStore,
  check: () => void,
  progress?: (text: string) => void,
): Promise<VolumeStore> {
  if (original instanceof SparseSDFVolume)
    return original.copyResidentAsync(async () => {
      progress?.("Copying layer…");
      await yieldBake();
      check();
    });
  const dense = denseCopyTarget(original);
  const samples = original.getDenseView();
  for (let i = 0; i < dense.values.length; i += 16384) {
    check();
    const end = Math.min(dense.values.length, i + 16384);
    if (samples) dense.values.set(samples.subarray(i, end), i);
    else for (let j = i; j < end; j++) dense.values[j] = original.readVoxel(j);
    if (i % 65536 === 0) {
      progress?.("Copying layer…");
      await yieldBake();
    }
  }
  return dense;
}

/** Keep references to Boolean operands, but give the duplicate its own modifier and array IDs. */
export function createLayerCopy(
  { id: _sourceId, ...metadata }: LayerMetadata,
  volume: VolumeStore,
  name: string,
  copyChannelsFrom?: VolumeStore,
) {
  if (copyChannelsFrom) {
    copySculptMask(copyChannelsFrom, volume);
    copySculptPaint(copyChannelsFrom, volume);
  }
  return new SdfLayer(volume, {
    ...metadata,
    booleanModifiers: metadata.booleanModifiers?.map((m) => ({ ...m, id: newId() })),
    array: metadata.array ? { ...structuredClone(metadata.array), id: newId() } : undefined,
    name,
  });
}
