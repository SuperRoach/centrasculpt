import type { LiveMeshRegion, LiveMeshReply, LiveMeshRequest } from "./live-mesh-snapshot";

type Batch = {
  owner: object;
  selection: Set<number>;
  regions?: Map<number, LiveMeshRegion>;
  timeout: ReturnType<typeof setTimeout>;
  sentAt: number;
  reservedBytes: number;
};

export class LiveMeshWorker {
  private worker?: Worker;
  private batch?: Batch;
  private failed = false;
  readonly metrics = {
    batches: 0,
    snapshotMs: 0,
    postMs: 0,
    deliveryMs: 0,
    inboundMs: 0,
    extractionMs: 0,
    peakReservedBytes: 0,
    requestBytes: 0,
    peakCompletedBytes: 0,
    resultBytes: 0,
    staleChunks: 0,
    failures: 0,
  };

  bytesFor(owner: object): number {
    const batch = this.batch;
    if (batch?.owner !== owner) return 0;
    if (!batch.regions) return batch.reservedBytes;
    let bytes = 0;
    for (const region of batch.regions.values()) bytes += this.regionBytes(region);
    return bytes;
  }

  discard(owner: object): void {
    if (this.batch?.owner !== owner) return;
    this.batch.selection.clear();
    if (this.batch.regions) this.batch = undefined;
  }

  private fail(): void {
    this.failed = true;
    this.metrics.failures++;
    if (this.batch) clearTimeout(this.batch.timeout);
    this.worker?.terminate();
    this.worker = undefined;
    this.batch = undefined;
  }

  private receive({ regions, extractionMs, receivedAt, sentAt }: LiveMeshReply): void {
    const batch = this.batch;
    if (!batch) return;
    clearTimeout(batch.timeout);
    this.metrics.extractionMs += extractionMs;
    this.metrics.inboundMs += receivedAt - batch.sentAt;
    this.metrics.deliveryMs += performance.timeOrigin + performance.now() - sentAt;
    batch.regions = new Map();
    let completedBytes = 0;
    for (const { id, region } of regions) {
      completedBytes += this.regionBytes(region);
      if (batch.selection.has(id)) batch.regions.set(id, region);
      else this.metrics.staleChunks++;
    }
    this.metrics.resultBytes += completedBytes;
    this.metrics.peakCompletedBytes = Math.max(this.metrics.peakCompletedBytes, completedBytes);
    if (!batch.regions.size) this.batch = undefined;
  }

  private regionBytes(region: LiveMeshRegion): number {
    return (
      region.positions.byteLength + region.normals.byteLength + (region.indices?.byteLength ?? 0)
    );
  }

  ready(owner: object): Map<number, LiveMeshRegion> | undefined {
    const batch = this.batch;
    if (!batch?.regions || batch.owner !== owner) return;
    for (const id of batch.regions.keys())
      if (!batch.selection.has(id)) {
        batch.regions.delete(id);
        this.metrics.staleChunks++;
      }
    return batch.regions;
  }

  submit(
    owner: object,
    prepare: () => { selection: Set<number>; request: LiveMeshRequest },
  ): "fallback" | "busy" | "sent" {
    if (this.failed || typeof Worker === "undefined") return "fallback";
    const existing = this.batch;
    if (existing) {
      if (existing.regions) {
        if (existing.owner === owner && existing.regions.size) return "busy";
        this.batch = undefined;
      } else if (existing.owner !== owner) {
        // A brush on another layer can still make synchronous progress.
        return "fallback";
      } else return "busy";
    }
    try {
      if (!this.worker) {
        this.worker = new Worker(new URL("./live-mesh-worker.ts", import.meta.url), {
          type: "module",
        });
        this.worker.onmessage = ({ data }: MessageEvent<LiveMeshReply>) => this.receive(data);
        this.worker.onerror = (event) => {
          event.preventDefault();
          this.fail();
        };
        this.worker.onmessageerror = () => this.fail();
      }
      const started = performance.now();
      const { selection, request } = prepare();
      const transfer = request.chunks.map(({ samples }) => samples.buffer as ArrayBuffer);
      const bytes = transfer.reduce((sum, buffer) => sum + buffer.byteLength, 0);
      // Six tetrahedra, at most two triangles each, three corners per triangle.
      const corners = 16 ** 3 * 36;
      const regionBytes = request.indexed ? 7 * 17 ** 3 * 24 + corners * 2 : corners * 24;
      const reservedBytes = bytes + request.chunks.length * regionBytes;
      const timeout = setTimeout(() => this.fail(), 2000);
      const postStart = performance.now();
      this.batch = {
        owner,
        selection,
        timeout,
        reservedBytes,
        sentAt: performance.timeOrigin + postStart,
      };
      this.worker.postMessage(request, transfer);
      this.metrics.postMs += performance.now() - postStart;
      this.metrics.snapshotMs += postStart - started;
      this.metrics.batches++;
      this.metrics.requestBytes += bytes;
      this.metrics.peakReservedBytes = Math.max(this.metrics.peakReservedBytes, reservedBytes);
      return "sent";
    } catch {
      this.fail();
      return "fallback";
    }
  }
}

export const liveMeshWorker = new LiveMeshWorker();
