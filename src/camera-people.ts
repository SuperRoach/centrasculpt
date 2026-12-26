import type { CameraPeopleReply, CameraPeopleRequest } from "./camera-people-worker";

export class CameraPeople {
  constructor(private readonly kind: "people" | "depth" = "people") {}
  private worker?: Worker;
  private loading = false;
  private pending?: number;
  private since = 0;
  private validFrom = 0;
  private latest?: Extract<CameraPeopleReply, { type: "mask" }>;
  failed = false;
  get enabled() {
    return !!this.worker;
  }
  get ready() {
    return !!this.worker && !this.loading && this.pending === undefined;
  }
  start() {
    this.stop();
    this.since = performance.now();
    this.loading = true;
    try {
      const worker =
        this.kind === "depth"
          ? new Worker(new URL("./camera-depth-worker.ts", import.meta.url), { type: "module" })
          : new Worker(new URL("./camera-people-worker.ts", import.meta.url), {
              type: "module",
            });
      this.worker = worker;
      worker.onmessage = ({ data }: MessageEvent<CameraPeopleReply>) => {
        if (worker !== this.worker) return;
        if (data.type === "error") return this.stop(true);
        if (data.type === "ready") this.loading = false;
        else if (data.time === this.pending) {
          this.pending = undefined;
          if (data.time >= this.validFrom) this.latest = data;
        }
      };
      worker.onerror = (event) => {
        event.preventDefault();
        if (worker === this.worker) this.stop(true);
      };
      worker.onmessageerror = () => {
        if (worker === this.worker) this.stop(true);
      };
      const base = new URL(import.meta.env.BASE_URL + "camera-ai", document.baseURI).href;
      worker.postMessage({ type: "init", base } satisfies CameraPeopleRequest);
    } catch {
      this.stop(true);
    }
  }
  submit(image: ImageData, time: number) {
    if (!this.ready) return;
    // Only one frame in flight. Never queue pixels while inference is busy.
    this.pending = time;
    try {
      // Lighting, hands and depth may share this sample.
      this.worker!.postMessage({ type: "frame", image, time } satisfies CameraPeopleRequest);
    } catch {
      this.stop(true);
    }
  }
  current(now: number, width: number, height: number, frozen = false) {
    if (
      (this.loading && now - this.since > 60000) ||
      (this.pending !== undefined && now - this.pending > 5000)
    )
      this.stop(true);
    const result = this.latest;
    const maxAge = this.kind === "depth" ? 1350 : 400;
    if (
      result &&
      (frozen || now - result.time <= maxAge) &&
      result.width === width &&
      result.height === height
    )
      return result.confidence;
  }
  get waiting() {
    return this.loading || !this.latest;
  }
  invalidate() {
    this.validFrom = performance.now();
    this.latest = undefined;
  }
  stop(failed = false) {
    this.worker?.terminate();
    this.worker = undefined;
    this.loading = false;
    this.pending = undefined;
    this.latest = undefined;
    this.failed = failed;
  }
}
