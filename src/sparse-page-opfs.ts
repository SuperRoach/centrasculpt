import type {
  OpenPages,
  PageChange,
  PageCheckpoint,
  PageLibraryBinding,
  PageRequest,
  PageScope,
  PageStorage,
} from "./sparse-page-checkpoint";

export class OPFSPageStorage implements PageStorage {
  private readonly worker = new Worker(new URL("./sparse-page-worker.ts", import.meta.url), {
    type: "module",
  });
  private nextId = 0;
  private failure?: Error;
  private pending = new Map<
    number,
    { resolve: (value: never) => void; reject: (e: Error) => void }
  >();
  constructor() {
    this.worker.onmessage = ({ data }) => {
      const request = this.pending.get(data.id);
      if (!request) return;
      this.pending.delete(data.id);
      if (data.error !== undefined) request.reject(new Error(data.error));
      else request.resolve(data.result as never);
    };
    this.worker.onerror = () => this.fail("Sparse page storage worker stopped.");
    this.worker.onmessageerror = () => this.fail("Sparse page storage reply could not be read.");
  }
  private fail(message: string): void {
    this.failure = new Error(message);
    for (const { reject } of this.pending.values()) reject(this.failure);
    this.pending.clear();
    this.worker.terminate();
  }
  close(): void {
    this.fail("Sparse page storage closed.");
  }
  private async request<T>(request: PageRequest, signal?: AbortSignal): Promise<T> {
    signal?.throwIfAborted();
    if (this.failure) throw this.failure;
    const id = ++this.nextId;
    const abort = () => this.worker.postMessage({ abort: id });
    signal?.addEventListener("abort", abort, { once: true });
    try {
      return await new Promise<T>((resolve, reject) => {
        this.pending.set(id, { resolve, reject });
        try {
          this.worker.postMessage(
            { id, request },
            request.kind === "commit" ? request.changes.map(({ values }) => values.buffer) : [],
          );
        } catch (error) {
          this.pending.delete(id);
          reject(error);
        }
      });
    } finally {
      signal?.removeEventListener("abort", abort);
    }
  }
  open(scope: PageScope): Promise<OpenPages> {
    return this.request({ kind: "open", scope });
  }
  read(
    scope: PageScope,
    records: import("./sparse-page-checkpoint").PageRecord[],
  ): Promise<Float32Array[]> {
    return this.request({ kind: "read", scope, records });
  }
  commit(
    scope: PageScope,
    changes: PageChange[],
    parent?: string,
    signal?: AbortSignal,
    library?: PageLibraryBinding,
  ): Promise<PageCheckpoint> {
    return this.request({ kind: "commit", scope, parent, changes, library }, signal);
  }
}
