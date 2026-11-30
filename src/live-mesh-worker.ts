import type { LiveMeshReply, LiveMeshRequest } from "./live-mesh-snapshot";
import { meshSampleReader } from "./live-mesh-snapshot";
import { extractRegion } from "./mesh-extraction";
import { SparseSDFVolume } from "./sparse-sdf";

self.onmessage = ({ data }: MessageEvent<LiveMeshRequest>) => {
  const start = performance.now();
  const volume = new SparseSDFVolume(data.resolution, data.extent, 0, {
    dimensions: data.dimensions,
    latticeMin: data.latticeMin,
  });
  const transfer: ArrayBuffer[] = [];
  const regions = data.chunks.map(({ id, bounds, halo, samples }) => {
    const { positions, normals, indices, mixedSigns } = extractRegion(
      volume,
      bounds,
      undefined,
      data.indexed,
      meshSampleReader(halo, samples),
    );
    const p = Float32Array.from(positions),
      n = Float32Array.from(normals),
      i = indices && Uint16Array.from(indices);
    transfer.push(p.buffer, n.buffer);
    if (i) transfer.push(i.buffer);
    return { id, region: { positions: p, normals: n, indices: i, mixedSigns } };
  });
  const reply = {
    regions,
    extractionMs: performance.now() - start,
    receivedAt: performance.timeOrigin + start,
    sentAt: performance.timeOrigin + performance.now(),
  } satisfies LiveMeshReply;
  self.postMessage(reply, { transfer });
};
