import type { ExportProgress } from "./export-mesh";

export const FULL_RECEIPT_LIMIT = 16;
export const AGENT_OPERATION_TIMEOUT_MS = 300_000;

export type AgentJobSummary = {
  id: string;
  kind: "transaction" | "proposal" | "diagnostics" | "artifact";
  operation: string;
  state: string;
  revision: string;
  startedAt: number;
  finishedAt?: number;
  progress?: { completed: number; total: number };
  stageProgress?: ExportProgress;
  cancellationRequested?: boolean;
  compacted?: boolean;
  result?: unknown;
};

/** Keep the authoritative outcome and identifiers when discarding bulky reports. */
export function compactResult(result: unknown, marker = true) {
  if (!result || typeof result !== "object" || !("ok" in result) || !result.ok) return result;
  const receipt = result as { ok: true; revision: string; value?: Record<string, unknown> };
  const keys = [
    "transactionId",
    "id",
    "partId",
    "partIds",
    "changes",
    ...(marker ? ["aliases", "results"] : []),
    "regionIds",
    "dryRun",
    "status",
    "name",
    "projectId",
    "filename",
    "fileName",
    "bytes",
    "mimeType",
    "width",
    "height",
    "current",
    "saved",
    "libraryId",
    "action",
    "physicalFit",
    "refittedAttachmentIds",
    "limits",
  ];
  const original = receipt.value ?? {};
  const value = Object.fromEntries(
    keys.filter((key) => Object.hasOwn(original, key)).map((key) => [key, original[key]]),
  );
  return {
    ok: true,
    revision: receipt.revision,
    value: { ...value, ...(marker ? { compacted: true } : {}) },
  };
}

/** Full reports for the newest terminal jobs, compact receipts for the rest. */
export function compactOlder<T extends { finishedAt?: number; compacted?: boolean }>(
  records: Iterable<T>,
  compact: (item: T) => void,
) {
  const finished = [...records]
    .reverse()
    .filter((item) => item.finishedAt !== undefined && !item.compacted);
  finished.sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0));
  for (const item of finished.slice(FULL_RECEIPT_LIMIT)) {
    compact(item);
    item.compacted = true;
  }
}

export function summarizeJobs(jobs: AgentJobSummary[], limit: number) {
  const byNewest = (a: AgentJobSummary, b: AgentJobSummary) =>
    (b.finishedAt ?? b.startedAt) - (a.finishedAt ?? a.startedAt);
  return {
    active: jobs.filter((item) => item.finishedAt === undefined).sort(byNewest),
    recent: jobs
      .filter((item) => item.finishedAt !== undefined)
      .sort(byNewest)
      .slice(0, limit),
    recentLimit: limit,
  };
}
