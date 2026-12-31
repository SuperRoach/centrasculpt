import { type CurvedReductionOptions, curvedWorkspaceBytes } from "./export-decimation";
import {
  compactPlanarSources,
  EXPORT_MEMORY_BUDGETS_MIB,
  EXPORT_MEMORY_LIMIT,
  EXPORT_MEMORY_MAX,
  EXPORT_MEMORY_MAX_MIB,
  ExportAdmissionBudgetError,
  type ExportProgress,
  type ExportQuality,
  type ExportSource,
  ExportWork,
  exportCornerCount,
  exportSourceEstimate,
} from "./export-mesh";
import { MAX_PROJECT_TRIANGLES } from "./triangle-limits";

export type ExportMemoryChoice = number | "auto";

// Keep the established preparation threshold independent of the encoder ceiling.
const HIGH_CHUNK_THRESHOLD = 1_000_000;

/** Committed clay skips Boolean preparation. Give oversized High prints the
 * same bounded cleanup before applying the whole-mesh encoder limits. */
export async function prepareLargeHighSTL(
  sources: readonly ExportSource[],
  budget: ExportBudget,
  retained: () => number,
  signal: AbortSignal,
  progress: (p: ExportProgress) => void,
) {
  let corners = 0,
    total = 0;
  for (const source of sources)
    for (const chunk of source.chunks) {
      corners += exportCornerCount(chunk);
      total++;
    }
  if (corners <= HIGH_CHUNK_THRESHOLD * 3) return;
  if (corners > MAX_PROJECT_TRIANGLES * 3)
    throw new ExportAdmissionBudgetError(
      "Too many triangles for this project. Export fewer layers.",
    );

  const current = () => sources.every((source) => !source.current || source.current());
  const work = new ExportWork(signal, current, undefined, true);
  work.check();
  const editorBytes = retained();
  let completed = 0;
  const compact = await compactPlanarSources(
    sources,
    (required) => budget.available(editorBytes, required),
    work,
    true,
    () => progress({ stage: "Compacting flat regions", completed: completed++, total }),
  );
  work.check();
  return compact;
}

/** One job only. The limit covers retained editor data as well as temporary work.
 * A later stage can need more space, but the reported tier covers the whole job. */
export class ExportBudget {
  private bytes: number;
  readonly automatic: boolean;
  constructor(
    private readonly quality: ExportQuality,
    choice: ExportMemoryChoice,
    private readonly reserved = 0,
  ) {
    this.automatic = choice === "auto";
    this.bytes = choice === "auto" ? EXPORT_MEMORY_LIMIT : choice;
    if (
      !Number.isFinite(this.bytes) ||
      this.bytes <= 0 ||
      this.bytes > EXPORT_MEMORY_MAX ||
      !Number.isSafeInteger(reserved) ||
      reserved < 0
    )
      throw new Error(`Invalid export memory budget. Maximum is ${EXPORT_MEMORY_MAX_MIB} MiB.`);
  }

  get limit() {
    return this.bytes;
  }

  /** Only advance when a stage actually requests the space. Never grant more than the cap. */
  available(retained: number, required = 0) {
    if (!Number.isFinite(retained) || retained < 0 || !Number.isFinite(required) || required < 0)
      throw new Error("Invalid export memory estimate.");
    const used = retained + this.reserved;
    if (this.automatic && used + required > this.bytes) {
      const tier = EXPORT_MEMORY_BUDGETS_MIB.find((mib) => mib * 1024 ** 2 >= used + required);
      this.bytes = (tier ?? EXPORT_MEMORY_MAX_MIB) * 1024 ** 2;
    }
    return this.bytes - used;
  }

  /** Count only the prepared scope. Full buffer validation still runs before snapshot and in the worker. */
  encoderBytes(
    sources: readonly ExportSource[],
    format: "glb" | "stl",
    retained: () => number,
    reclaim?: (shortfall: number) => void,
    curved?: CurvedReductionOptions,
  ) {
    const { corners, meshBytes, estimatedBytes } = exportSourceEstimate(
      sources,
      this.quality,
      format,
    );
    const requested =
      curved && format === "stl"
        ? Math.max(estimatedBytes, meshBytes + curvedWorkspaceBytes(corners / 3, curved.method))
        : estimatedBytes;
    let remaining = this.available(retained(), requested);
    if (reclaim && remaining < estimatedBytes) {
      reclaim(estimatedBytes - remaining);
      remaining = this.available(retained(), requested);
    }
    if (this.automatic && remaining < estimatedBytes)
      throw new ExportAdmissionBudgetError(
        `This ${this.quality} export needs more than ${EXPORT_MEMORY_MAX_MIB} MiB including the open project. ${this.quality === "fast" ? "Export fewer layers or reduce the triangle count." : "Choose Fast or export fewer layers."} Your model is unchanged.`,
      );
    return Math.max(1, remaining);
  }
}
