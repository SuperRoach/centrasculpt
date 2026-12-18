import type { ExportProgress } from "./export-mesh";
import type { IndependentLayers } from "./independent-layers";

export type ArtifactResult =
  | { ok: true; revision: string; value: Record<string, unknown>; blob?: Blob }
  | { ok: false; revision: string; error: { code: string; message: string } };

type ArtifactJob = {
  owner: IndependentLayers;
  id: string;
  request: string;
  revision: string;
  kind: "preview" | "export" | "save";
  requiresEditing: boolean;
  proposalId?: string;
  state: "running" | "complete" | "failed" | "cancelled";
  controller: AbortController;
  progress: ExportProgress;
  started: number;
  finished?: number;
  result?: ArtifactResult;
  blob?: Blob;
};

/** Session-local, bounded result storage. Images never enter the model or native project. */
export class AgentArtifactJobs {
  private records = new WeakMap<IndependentLayers, Map<string, ArtifactJob>>();
  private active?: ArtifactJob;

  busy() {
    return this.active !== undefined;
  }
  lookup(owner: IndependentLayers, id: string) {
    return this.records.get(owner)?.get(id);
  }
  describe(item: ArtifactJob) {
    return {
      jobId: item.id,
      kind: item.kind,
      state: item.state,
      revision: item.revision,
      current: item.owner.modellingRevision === item.revision,
      progress: item.progress,
      elapsedMs: (item.finished ?? Date.now()) - item.started,
      cancellationRequested: item.state === "running" && item.controller.signal.aborted,
      result: item.result,
      imageAvailable: !!item.blob,
    };
  }
  cancel(item: ArtifactJob) {
    if (item.state === "running") item.controller.abort("Artifact job cancelled by request.");
  }
  cancelActive(message: string) {
    this.active?.controller.abort(message);
  }
  start(
    owner: IndependentLayers,
    spec: Pick<
      ArtifactJob,
      "id" | "request" | "revision" | "kind" | "requiresEditing" | "proposalId"
    >,
    run: (signal: AbortSignal, progress: (p: ExportProgress) => void) => Promise<ArtifactResult>,
  ) {
    let records = this.records.get(owner);
    if (!records) {
      records = new Map();
      this.records.set(owner, records);
    }
    const existing = records.get(spec.id);
    if (existing) {
      if (existing.request !== spec.request)
        throw new Error("Job ID already belongs to a different request.");
      return this.describe(existing);
    }
    if (this.active) throw new Error("Another artifact job is running.");
    // Eight 512 KiB images at most. Keep terminal receipts for the session while
    // releasing the oldest image payload when this cache fills.
    const item: ArtifactJob = {
      ...spec,
      owner,
      state: "running",
      controller: new AbortController(),
      progress: { stage: "Preparing", completed: 0, total: 1 },
      started: Date.now(),
    };
    records.set(item.id, item);
    this.active = item;
    const timer = setTimeout(
      () => item.controller.abort("Artifact job exceeded five minutes."),
      300000,
    );
    const failure = (code: string, message: string): ArtifactResult => ({
      ok: false,
      revision: item.revision,
      error: { code, message },
    });
    void Promise.resolve()
      .then(() =>
        run(item.controller.signal, (p) => {
          item.progress = p;
        }),
      )
      .then((result) => {
        // A successful download/save receipt is authoritative even if cancellation
        // arrives after the browser has already completed its handoff.
        if (item.controller.signal.aborted && (!result.ok || item.kind === "preview"))
          result = failure(
            "cancelled",
            String(item.controller.signal.reason ?? "Artifact job cancelled."),
          );
        if (result.ok && item.kind === "preview") {
          if (owner.modellingRevision !== item.revision)
            result = failure("revision_conflict", "Scene changed during preview.");
          else if (!result.blob || result.blob.size > 524288 || result.blob.type !== "image/png")
            result = failure(
              "resource_limit",
              "Preview image is missing or exceeds its 512 KiB bound.",
            );
          else {
            const { blob, ...metadata } = result;
            const images = [...records.values()].filter((candidate) => !!candidate.blob);
            if (images.length >= 8) images[0].blob = undefined;
            item.blob = blob;
            result = metadata;
          }
        }
        item.result = result;
        item.state = result.ok
          ? "complete"
          : result.error.code === "cancelled"
            ? "cancelled"
            : "failed";
        if (result.ok) item.progress = { stage: "Complete", completed: 1, total: 1 };
      })
      .catch((e) => {
        item.state = item.controller.signal.aborted ? "cancelled" : "failed";
        item.result = failure(
          item.state === "cancelled" ? "cancelled" : "operation_failed",
          item.controller.signal.aborted
            ? String(item.controller.signal.reason ?? "Cancelled")
            : e instanceof Error
              ? e.message
              : String(e),
        );
      })
      .finally(() => {
        clearTimeout(timer);
        item.finished = Date.now();
        if (this.active === item) this.active = undefined;
      });
    return this.describe(item);
  }
}
