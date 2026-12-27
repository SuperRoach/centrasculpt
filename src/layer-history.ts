import type { Mesh } from "three";
import { type AdaptiveRecord, recordBytes } from "./adaptive-record";
import type { SurfaceView } from "./bake";
import type { ComponentReference } from "./component-references";
import type { LayerRuntime } from "./independent-layers";
import type { HierarchyState } from "./layer-hierarchy";
import type { AssemblyPart, LayerOperation } from "./layers";
import type { BooleanModifier } from "./live-boolean";
import type { ArrayDefinition } from "./object-array";
import type { PrimitiveSource } from "./parametric-primitive";
import type { TubeSource } from "./procedural-tube";
import { type MaskSnapshot, maskSnapshotBytes, sculptMask } from "./sculpt-mask";
import { type PaintSnapshot, paintSnapshotBytes, sculptPaint } from "./sculpt-paint";
import type { SemanticIntent } from "./semantic-intent";
import { SparseSDFVolume } from "./sparse-sdf";
import type { Vec3, VolumeTransform } from "./transform";
import { type VolumeStore, volumeSampleCount } from "./volume-store";

export type BakeState = {
  hierarchy?: HierarchyState;
  selectedGroup?: string | null;
  ids: string[];
  orders: Record<string, number>;
  visibility: Record<string, boolean>;
  activeId: string;
  view: SurfaceView;
};
export type BakeEntry = {
  reference?: { id: string; visible: boolean };
  kind: "bake";
  layerId: string;
  runtime: LayerRuntime;
  before: BakeState;
  after: BakeState;
  index: number;
};
export type CutEntry = {
  kind: "cut";
  layerId: string;
  original: LayerRuntime;
  negative: LayerRuntime;
  positive: LayerRuntime;
  originalVolume: VolumeStore;
  before: HierarchyState;
  after: HierarchyState;
  activeBefore: string;
  activeAfter: string;
  selectedBefore: string | null;
  selectedAfter: string | null;
};
type CutBatchEntry = { kind: "cut-batch"; layerId: string; entries: CutEntry[] };
type SourceState = {
  overlayPositions?: { id: string; position: Vec3 }[];
  source: TubeSource | PrimitiveSource;
  volume: VolumeStore;
  primitiveOriginal?: PrimitiveSource;
  localPose?: VolumeTransform;
};
type TubeEntry = { kind: "tube"; layerId: string; before: SourceState; after: SourceState };
type MaskEntry = { kind: "mask"; layerId: string; before: MaskSnapshot; after: MaskSnapshot };
export type HierarchyEntry = {
  kind: "hierarchy";
  layerId: string;
  before: HierarchyState;
  after: HierarchyState;
  removed: LayerRuntime[];
  bytes: number;
  activeBefore: string;
  activeAfter: string;
  selectedBefore: string | null;
  selectedAfter: string | null;
  booleans?: { layerId: string; before?: BooleanModifier[]; after: BooleanModifier[] }[];
};
type PaintEntry = { kind: "paint"; layerId: string; before: PaintSnapshot; after: PaintSnapshot };
export type TimelineEntry =
  | { kind: "adaptive"; layerId: string; before?: AdaptiveRecord; after?: AdaptiveRecord }
  | {
      kind: "components";
      layerId: string;
      before: ComponentReference[];
      after: ComponentReference[];
    }
  | {
      kind: "assembly-batch";
      layerId: string;
      entries: TimelineEntry[];
      activeBefore: string;
      activeAfter: string;
      selectedBefore: string | null;
      selectedAfter: string | null;
    }
  | { kind: "assembly"; layerId: string; before?: AssemblyPart; after?: AssemblyPart }
  | { kind: "semantics"; layerId: string; before?: SemanticIntent; after?: SemanticIntent }
  | {
      kind: "boolean";
      layerId: string;
      before: BooleanModifier[] | undefined;
      after: BooleanModifier[];
    }
  | {
      kind: "array";
      layerId: string;
      before: ArrayDefinition | undefined;
      after: ArrayDefinition | undefined;
    }
  | { kind: "colour"; layerId: string; before: string; after: string }
  | { kind: "name"; layerId: string; before: string; after: string }
  | PaintEntry
  | HierarchyEntry
  | MaskEntry
  | TubeEntry
  | BakeEntry
  | CutEntry
  | CutBatchEntry
  | { kind: "voxels"; layerId: string; paintBefore?: PaintSnapshot; paintAfter?: PaintSnapshot }
  | {
      kind: "transform";
      layerId: string;
      before: VolumeTransform;
      after: VolumeTransform;
      localBefore: VolumeTransform;
      localAfter: VolumeTransform;
    }
  | { kind: "operation"; layerId: string; before: LayerOperation; after: LayerOperation }
  | { kind: "order"; layerId: string; before: string[]; after: string[] };

// Assembly transactions occupy one undo slot, but retain all their child resources.
export function flattenEntries(entries: readonly TimelineEntry[]): TimelineEntry[] {
  return entries.flatMap((e) => (e.kind === "assembly-batch" ? flattenEntries(e.entries) : [e]));
}

export function retainCutRuntimes(held: Set<LayerRuntime>, entry: CutEntry | CutBatchEntry) {
  if (entry.kind === "cut-batch") {
    for (const cut of entry.entries) retainCutRuntimes(held, cut);
    return;
  }
  held.add(entry.original);
  held.add(entry.negative);
  held.add(entry.positive);
}

/** A cut can keep several runtimes for one layer ID. Deduplicate by object identity. */
export function retainedRuntimes(live: Iterable<LayerRuntime>, timeline: readonly TimelineEntry[]) {
  const held = new Set(live);
  for (const entry of timeline) {
    if (entry.kind === "bake") held.add(entry.runtime);
    else if (entry.kind === "hierarchy") for (const r of entry.removed) held.add(r);
    else if (entry.kind === "cut" || entry.kind === "cut-batch") retainCutRuntimes(held, entry);
  }
  return held;
}

export function voxelStorageBytes(r: LayerRuntime) {
  return r.volume instanceof SparseSDFVolume
    ? r.volume.pageMemoryBytes +
        r.volume.scratchBytes +
        r.mesher.haloBytes +
        r.mesher.allocatedChunks * 512
    : volumeSampleCount(r.volume) * 8;
}

export function channelHistoryBytes(entry: MaskEntry | PaintEntry) {
  return entry.kind === "mask"
    ? maskSnapshotBytes(entry.before) + maskSnapshotBytes(entry.after)
    : paintSnapshotBytes(entry.before) + paintSnapshotBytes(entry.after);
}

/** Memory reserved by the current layers and any layers reachable through undo and redo. */
export function retainedLayerBytes(
  live: Iterable<LayerRuntime>,
  timeline: readonly TimelineEntry[],
  resident: boolean,
  localDetailBefore?: AdaptiveRecord,
) {
  const held = retainedRuntimes(live, timeline);
  let bytes = 0;
  const details = new Set<AdaptiveRecord>();
  for (const r of held) {
    if (r.layer.adaptive) details.add(r.layer.adaptive);
    bytes +=
      voxelStorageBytes(r) +
      (resident ? r.history.pendingMemoryEstimate : 0) +
      (r.primitiveSource ? r.mesher.ownedGeometryBytes : 0) +
      r.surface.batchBytes +
      r.mesher.liveMeshBytes +
      r.mesher.undoRestoreBytes +
      r.history.memoryBytes +
      sculptMask(r.volume).memoryBytes +
      sculptPaint(r.volume).memoryBytes;
    // The parent stays in the mesher during local editing. Count all of
    // it once, then charge only the owned replacement blocks separately.
    if (r.adaptiveSurface) bytes += r.adaptiveSurface.ownedBytes;
    for (const mesh of r.adaptiveSurface ? r.mesher.snapshotUpdates() : r.surface.group.children) {
      const geometry = (mesh as Mesh).geometry;
      if (geometry) {
        // Reserve logical colour capacity even while base arrays share
        // storage, so a repaint can always detach. Avoid per-chunk arrays.
        for (const name in geometry.attributes) bytes += geometry.attributes[name].array.byteLength;
        if (geometry.index) bytes += geometry.index.array.byteLength;
      }
    }
  }
  const caches = new Set<VolumeStore>();
  for (const entry of timeline) {
    switch (entry.kind) {
      case "adaptive":
        if (entry.before) details.add(entry.before);
        if (entry.after) details.add(entry.after);
        break;
      case "tube":
        caches.add(entry.before.volume);
        caches.add(entry.after.volume);
        break;
      case "hierarchy":
        bytes += entry.bytes;
        break;
      case "name":
        bytes += (entry.before.length + entry.after.length) * 2;
        break;
      case "mask":
      case "paint":
        bytes += channelHistoryBytes(entry);
        break;
      case "voxels":
        if (entry.paintBefore && entry.paintAfter)
          bytes += paintSnapshotBytes(entry.paintBefore) + paintSnapshotBytes(entry.paintAfter);
        break;
    }
  }
  if (localDetailBefore) details.add(localDetailBefore);
  for (const d of details) bytes += recordBytes(d);
  if (caches.size) {
    for (const r of held) caches.delete(r.volume);
    for (const v of caches) bytes += volumeSampleCount(v) * 8;
  }
  return bytes;
}
