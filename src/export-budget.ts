import { type CurvedReductionOptions, curvedWorkspaceBytes } from "./export-decimation";
import {
  EXPORT_MEMORY_BUDGETS_MIB,
  EXPORT_MEMORY_LIMIT,
  EXPORT_MEMORY_MAX,
  EXPORT_MEMORY_MAX_MIB,
  ExportAdmissionBudgetError,
  type ExportQuality,
  type ExportSource,
  exportCornerCount,
  exportMemoryEstimate,
} from "./export-mesh";

export type ExportMemoryChoice = number | "auto";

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
    let corners = 0;
    for (const source of sources)
      for (const chunk of source.chunks) corners += exportCornerCount(chunk);
    const { meshBytes, estimatedBytes } = exportMemoryEstimate(
      corners,
      sources.length,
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
