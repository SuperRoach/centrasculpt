import type { Bounds } from "./sdf";
import type { SparseSDFVolume } from "./sparse-sdf";

export function meshSamplingBounds(bounds: Bounds, dimensions: Bounds["min"]): Bounds {
  return {
    min: bounds.min.map((v) => Math.max(0, v - 2)) as Bounds["min"],
    max: bounds.max.map((v, a) => Math.min(dimensions[a] - 1, v + 2)) as Bounds["max"],
  };
}

export function meshSampleReader({ min, max }: Bounds, samples: Float32Array) {
  const width = max[0] - min[0] + 1,
    height = max[1] - min[1] + 1;
  return (x: number, y: number, z: number) =>
    samples[x - min[0] + width * (y - min[1] + height * (z - min[2]))];
}

export function snapshotMeshChunk(volume: SparseSDFVolume, id: number, bounds: Bounds) {
  const halo = meshSamplingBounds(bounds, volume.dimensions);
  const samples = new Float32Array(halo.max.reduce((n, v, a) => n * (v - halo.min[a] + 1), 1));
  volume.gather(halo, samples);
  return { id, bounds, halo, samples };
}

export type LiveMeshRequest = {
  resolution: number;
  extent: number;
  dimensions: Bounds["min"];
  latticeMin: Bounds["min"];
  indexed: boolean;
  chunks: ReturnType<typeof snapshotMeshChunk>[];
};

export type LiveMeshRegion = {
  positions: Float32Array;
  normals: Float32Array;
  mixedSigns: boolean;
  indices?: Uint16Array;
};

export type LiveMeshReply = {
  regions: { id: number; region: LiveMeshRegion }[];
  extractionMs: number;
  receivedAt: number;
  sentAt: number;
};
