import { detailLayout, nativeScratch } from "./adaptive-record";
import { analyticRecord } from "./analytic-cache";
import { validateAssembly } from "./assembly";
import { type ProjectDisplayPreferences, validateProjectDisplay } from "./display-preferences";
import { validateHierarchy } from "./layer-hierarchy";
import {
  assertIndependentLayerVolumes,
  LayerStack,
  SculptProject,
  SdfLayer,
  validateId,
  validateName,
} from "./layers";
import { validateBooleanGraph } from "./live-boolean";
import { validatePrimitiveCache } from "./parametric-primitive";
import { descriptor as adaptiveDescriptor } from "./project-adaptive";
import {
  ADAPTIVE_PROJECT_VERSION,
  assertLayerCapacity,
  CONSTRAINT_PROJECT_VERSION,
  DETAIL_PROJECT_VERSION,
  MAGIC,
  MAX_ANALYTIC_SAMPLES,
  MAX_METADATA_BYTES,
  MAX_NATIVE_DECODE_BYTES,
  MAX_PROJECT_BYTES,
  MAX_PROJECT_RESOLUTION,
  MAX_PROJECT_TRIANGLES,
  MAX_PROJECT_VOXELS,
  MOUNTING_PROJECT_VERSION,
  PROJECT_VERSION,
  type ProjectSettings,
  SEMANTIC_PROJECT_VERSION,
  SPARSE_PROJECT_VERSION,
  SURFACE_PROJECT_VERSION,
  validateSettings,
} from "./project-format";
import { SDF_PAGE_WORDS, sparseDescriptor, writeSparsePages } from "./project-sparse-pages";
import {
  nativeDetailTriangles,
  projectTriangleBudgetError,
  validateConstraintLinks,
  validateSparseVoxels,
  validateVoxels,
} from "./project-validation";
import { MAX_SPARSE_RESOLUTION } from "./resolution";
import { sculptMask } from "./sculpt-mask";
import { sculptPaint } from "./sculpt-paint";
import type { SDFVolume } from "./sdf";
import { SparseSDFVolume, sparsePageCoordinates } from "./sparse-sdf";
import { validateToolPreferences } from "./tool-preferences";
import { requireLegacyCubicGrid, volumeSampleCount } from "./volume-store";

/** Write the oldest canonical version that can preserve every editable feature. */
function nativeVersion(layers: readonly SdfLayer[], hasAdaptive: boolean) {
  if (layers.some((l) => l.semantics !== undefined)) return SEMANTIC_PROJECT_VERSION;
  if (layers.some((l) => l.assemblyPart?.enclosure?.constraints)) return CONSTRAINT_PROJECT_VERSION;
  if (layers.some((l) => l.detail?.normal)) return SURFACE_PROJECT_VERSION;
  if (
    layers.some((l) =>
      l.assemblyPart?.enclosure?.features?.some(
        ({ definition: d }) => d.kind === "mounting" && d.association,
      ),
    )
  )
    return MOUNTING_PROJECT_VERSION;
  if (hasAdaptive) return ADAPTIVE_PROJECT_VERSION;
  if (layers.some((l) => l.detail)) return DETAIL_PROJECT_VERSION;
  if (layers.some(({ volume }) => volume instanceof SparseSDFVolume)) return SPARSE_PROJECT_VERSION;
  return PROJECT_VERSION;
}

/** Write the canonical native format with exact stored or reconstructed voxel fields. */
export function saveSculptProject(
  project: SculptProject,
  display: ProjectDisplayPreferences | undefined = project.displayPreferences,
  maxArchiveBytes = MAX_PROJECT_BYTES,
  cache?: NativeRecordCache,
): ArrayBuffer {
  validateBooleanGraph(project.layerStack.layers);
  const settings = validateSettings(project.settings),
    layers = project.layerStack.layers;
  if (!layers.length) throw new Error("Projects require a layer.");
  assertLayerCapacity(layers);
  let adaptiveBytes = 0,
    adaptiveSamples = 0;
  const hasDetail = layers.some((l) => l.adaptive);
  if (hasDetail && maxArchiveBytes < nativeScratch)
    throw Error("Native archive exceeds the available memory budget.");
  const version = nativeVersion(layers, hasDetail);
  let sparseBytes = 0;
  let offset = 0,
    totalSamples = 0,
    analyticSamples = 0,
    totalTriangles = 0;
  const maskPayloads = layers.map((l) => ({
    base: sculptMask(l.volume).defaultValue,
    count: sculptMask(l.volume).entryCount,
    mask: sculptMask(l.volume),
  }));
  const hasMasks = maskPayloads.some((m) => m.base !== 0 || m.count > 0);
  let maskBytes = 0;
  const hasPaint = layers.some((l) => !sculptPaint(l.volume).empty);
  let paintBytes = 0;
  const reuse = cache?.[records];
  const fields: FieldPlan[] = [];
  const descriptors = layers.map((layer, index) => {
    const metadata = layer.metadata(),
      volume = layer.volume,
      n = volume.resolution,
      sparse = volume instanceof SparseSDFVolume ? volume : undefined;
    if (
      n < 3 ||
      n > (sparse ? MAX_SPARSE_RESOLUTION : MAX_PROJECT_RESOLUTION) ||
      volume.extent <= 0 ||
      volume.extent > 10
    )
      throw new Error("Project grid exceeds supported limits.");
    if (sparse && layer.primitive)
      throw new Error("Sparse native primitive caches are unsupported.");
    // Only the field section and its admission result are reusable. All graph,
    // metadata, channels, reference bytes and section offsets are generated afresh.
    const key = reuse ? fieldKey(layer, version) : "";
    const prior = reuse?.get(layer.id);
    const hit = prior && prior.key === key && sameField(prior, layer) ? prior : undefined;
    const source = hit ? hit.source : analyticRecord(layer);
    if (!hit && !source && layer.primitive) validatePrimitiveCache(layer.primitive, volume);
    const count = volumeSampleCount(volume);
    if (sparse) sparseBytes += sparse.pageMemoryBytes;
    else totalSamples += count;
    if (source) analyticSamples += count;
    if (analyticSamples > MAX_ANALYTIC_SAMPLES)
      throw new Error("Analytic reconstruction sample budget exceeded.");
    if (totalSamples > MAX_PROJECT_VOXELS)
      throw new Error("Aggregate project voxel budget exceeded.");
    let triangles: number;
    if (hit) triangles = hit.triangles;
    else if (sparse) triangles = validateSparseVoxels(sparse);
    else {
      const dense = volume.getDenseView();
      if (!dense) throw new Error("Unsupported native volume storage.");
      triangles = validateVoxels(dense, volume.dimensions, volume.extent, !source);
    }
    // Cache hits attest the base field only. Always recount local overrides.
    totalTriangles += triangles + nativeDetailTriangles(layer);
    const adaptive = adaptiveDescriptor(layer, adaptiveBytes);
    if (layer.adaptive && sparse) {
      adaptiveBytes += layer.adaptive.words.byteLength;
      adaptiveSamples += detailLayout(sparse, layer.adaptive.box, layer.adaptive.factor).samples;
      if (adaptiveSamples > MAX_PROJECT_VOXELS)
        throw Error("Aggregate local detail sample budget exceeded.");
    }
    if (reuse) fields.push({ key, hit, triangles, source });
    if (totalTriangles > MAX_PROJECT_TRIANGLES)
      throw projectTriangleBudgetError(totalTriangles, layer.name);
    const mask = maskPayloads[index],
      maskDescriptor = hasMasks
        ? { encoding: "sparse-f32-le", base: mask.base, count: mask.count, byteOffset: maskBytes }
        : undefined;
    maskBytes += hasMasks ? mask.count * 8 : 0;
    const paint = hasPaint
      ? sculptPaint(volume).channels.map((c) => {
          const count = c.entryCount,
            d = { encoding: "sparse-linear-f32-le", count, byteOffset: paintBytes };
          paintBytes += count * 8;
          return d;
        })
      : undefined;
    const result = {
      ...metadata,
      adaptive,
      source,
      sparse: sparse && sparseDescriptor(sparse),
      paint,
      mask: maskDescriptor,
      grid: {
        dimensions: volume.dimensions,
        extent: volume.extent,
        voxelSize: volume.voxelSize,
        initialResolution: volume.resolution,
        latticeMin: volume.latticeMin ?? [0, 0, 0],
      },
      voxelOffset: offset,
      voxelCount: sparse ? sparse.allocatedPages * SDF_PAGE_WORDS : source ? 0 : count,
    };
    offset += result.voxelCount;
    return result;
  });
  validateAssembly(project.layerStack);
  // Revalidate identity/order/selection after metadata may have been edited by clients.
  assertIndependentLayerVolumes(layers);
  if (
    new Set(layers.map((l) => l.id)).size !== layers.length ||
    new Set(layers.map((l) => l.order)).size !== layers.length
  )
    throw new Error("Layer IDs and ordering must be unique.");
  project.layerStack.get(project.activeLayerId);
  const displayPreferences =
    display === undefined
      ? undefined
      : validateProjectDisplay(
          display,
          layers.map((layer) => layer.id),
        );
  validateConstraintLinks(layers, displayPreferences);
  const assets = displayPreferences?.references ?? [];
  let assetOffset = 0;
  const references = assets.map(({ bytes, ...record }) => {
    const descriptor = { ...record, byteOffset: assetOffset, byteLength: bytes.length };
    assetOffset += bytes.length;
    return descriptor;
  });
  const storedDisplay = displayPreferences
    ? { ...displayPreferences, references: assets.length ? references : undefined }
    : undefined;
  const metadata = new TextEncoder().encode(
    JSON.stringify({
      hierarchy: project.layerStack.hierarchy.enabled
        ? validateHierarchy(
            project.layerStack.hierarchy.snapshot(),
            layers.map((l) => l.id),
          )
        : undefined,
      toolPreferences:
        project.toolPreferences === undefined
          ? undefined
          : validateToolPreferences(project.toolPreferences),
      displayPreferences: storedDisplay,
      id: validateId(project.id),
      name: validateName(project.name),
      activeLayerId: project.activeLayerId,
      settings,
      voxelEncoding: "float32-le",
      layers: descriptors,
    }),
  );
  if (metadata.length > MAX_METADATA_BYTES)
    throw new Error("Project metadata exceeds the supported limit.");
  const fileBytes =
    16 + metadata.length + offset * 4 + maskBytes + paintBytes + adaptiveBytes + assetOffset;
  if (fileBytes > MAX_PROJECT_BYTES)
    throw new Error("Project including paint exceeds the native file size limit.");
  if (fileBytes + (hasDetail ? nativeScratch : 0) > maxArchiveBytes)
    throw Error("Native archive exceeds the available memory budget.");
  if (
    16 +
      MAX_METADATA_BYTES +
      2 * adaptiveBytes +
      (hasDetail ? nativeScratch + layers.length * 256 : 0) +
      offset * 4 +
      maskBytes +
      paintBytes +
      2 * assetOffset +
      totalSamples * 8 +
      sparseBytes +
      layers.reduce(
        (sum, { volume }) => sum + sculptMask(volume).memoryBytes + sculptPaint(volume).memoryBytes,
        0,
      ) >
    MAX_NATIVE_DECODE_BYTES
  )
    throw new Error("Native project reconstruction exceeds the memory budget. Split the project.");
  const buffer = new ArrayBuffer(fileBytes),
    bytes = new Uint8Array(buffer),
    view = new DataView(buffer);
  bytes.set(MAGIC);
  view.setUint32(8, version, true);
  view.setUint32(12, metadata.length, true);
  bytes.set(metadata, 16);
  for (const [a, { volume }] of layers.entries()) {
    const { source, voxelOffset, voxelCount } = descriptors[a];
    if (source) continue;
    const start = 16 + metadata.length + voxelOffset * 4;
    const hit = fields[a]?.hit;
    if (hit) bytes.set(hit.payload, start);
    else if (volume instanceof SparseSDFVolume) writeSparsePages(view, start, volume);
    else
      for (let i = 0; i < voxelCount; i++)
        view.setFloat32(start + i * 4, volume.readVoxel(i), true);
  }
  let maskStart = 16 + metadata.length + offset * 4;
  if (hasMasks)
    for (const mask of maskPayloads)
      for (const [id, value] of mask.mask.entries()) {
        view.setUint32(maskStart, id, true);
        view.setFloat32(maskStart + 4, value, true);
        maskStart += 8;
      }
  if (hasPaint)
    for (const l of layers)
      for (const c of sculptPaint(l.volume).channels)
        for (const [id, value] of c.entries()) {
          view.setUint32(maskStart, id, true);
          view.setFloat32(maskStart + 4, value, true);
          maskStart += 8;
        }
  for (const layer of layers)
    if (layer.adaptive)
      for (const word of layer.adaptive.words) {
        view.setUint32(maskStart, word, true);
        maskStart += 4;
      }
  let assetStart = maskStart;
  for (const asset of assets) {
    bytes.set(asset.bytes, assetStart);
    assetStart += asset.bytes.length;
  }
  if (cache && reuse) {
    try {
      cache[remember](layers, fields, descriptors, bytes, 16 + metadata.length);
    } catch {
      // A failed optional allocation must never cost the completed archive.
      reuse.clear();
      cache.bytes = cache.hits = 0;
    }
  }
  return buffer;
}
/** Compatibility entry point for callers saving a standalone volume. */
export function saveProject(volume: SDFVolume, settings: ProjectSettings): ArrayBuffer {
  requireLegacyCubicGrid(volume, "Standalone volume save");
  const layer = new SdfLayer(volume, { id: "base" });
  return saveSculptProject(
    new SculptProject(new LayerStack([layer]), settings, "Untitled", "base-project"),
  );
}

type FieldRecord = {
  key: string;
  source: ReturnType<typeof analyticRecord>;
  triangles: number;
  payload: Uint8Array;
};
type FieldPlan = Omit<FieldRecord, "payload"> & { hit?: FieldRecord };

// No revision or hash can prove equality after Undo and a divergent edit.
// Compare all Float32 bits, including signed zero, against owned little-endian
// records. Analytic layers retain their exact input as a witness instead.
function sameField(record: FieldRecord, { volume }: SdfLayer) {
  const view = new DataView(
    record.payload.buffer,
    record.payload.byteOffset,
    record.payload.byteLength,
  );
  let at = 0;
  function equal(values: Float32Array) {
    for (let i = 0; i < values.length; i++, at += 4)
      if (!Object.is(view.getFloat32(at, true), values[i])) return false;
    return true;
  }
  if (volume instanceof SparseSDFVolume) {
    if (volume.allocatedPages * SDF_PAGE_WORDS * 4 !== view.byteLength) return false;
    for (const [id, values] of volume.orderedResidentPages()) {
      for (const coordinate of sparsePageCoordinates(id)) {
        if (view.getInt32(at, true) !== coordinate) return false;
        at += 4;
      }
      if (!equal(values)) return false;
    }
    return at === view.byteLength;
  }
  const dense = volume.getDenseView();
  return !!dense && dense.byteLength === view.byteLength && equal(dense);
}

function fieldKey({ volume: v, primitive }: SdfLayer, version: number) {
  return JSON.stringify(
    [
      version,
      v.resolution,
      v.dimensions,
      v.latticeMin,
      v.extent,
      v.voxelSize,
      v instanceof SparseSDFVolume ? sparseDescriptor(v) : null,
      primitive,
    ],
    (_, value) => (Object.is(value, -0) ? { negativeZero: true } : value),
  );
}

const remember = Symbol("remember");
const records = Symbol("field records");
export const RECORD_CACHE_BYTES = 12 * 1024 ** 2;

/** One worker, one previous successful generation. No live volumes or transferable
 * output buffers are retained. Oversized records always use the ordinary encoder. */
export class NativeRecordCache {
  readonly [records] = new Map<string, FieldRecord>();
  bytes = 0;
  hits = 0;
  constructor(private readonly limit = RECORD_CACHE_BYTES) {}
  [remember](
    layers: readonly SdfLayer[],
    plans: FieldPlan[],
    descriptors: { voxelOffset: number; voxelCount: number }[],
    bytes: Uint8Array,
    start: number,
  ) {
    this[records].clear();
    this.bytes = this.hits = 0;
    // Charge hits first so even temporarily retained old records fit the cap.
    for (const [i, plan] of plans.entries())
      if (plan.hit) {
        this[records].set(layers[i].id, plan.hit);
        this.bytes += plan.hit.payload.byteLength + plan.key.length * 2 + 512;
        this.hits++;
      }
    for (const [i, plan] of plans.entries()) {
      if (plan.hit) continue;
      const { voxelOffset, voxelCount } = descriptors[i];
      const witness = plan.source ? layers[i].volume.getDenseView() : undefined;
      const size = (witness?.byteLength ?? voxelCount * 4) + plan.key.length * 2 + 512;
      if (this.bytes + size > this.limit) continue;
      const at = start + voxelOffset * 4;
      const payload = witness
        ? new Uint8Array(witness.byteLength)
        : bytes.slice(at, at + voxelCount * 4);
      if (witness) {
        const view = new DataView(payload.buffer);
        for (let j = 0; j < witness.length; j++) view.setFloat32(j * 4, witness[j], true);
      }
      this[records].set(layers[i].id, {
        key: plan.key,
        source: plan.source,
        triangles: plan.triangles,
        payload,
      });
      this.bytes += size;
    }
  }
}
