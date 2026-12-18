/** STL-only reduction. Values are physical millimetres after sizing. */
export const CURVED_TOLERANCES = [0.01, 0.025, 0.05, 0.1] as const;
export const CURVED_TRIANGLE_LIMIT = 300_000;
export type CurvedReductionOptions = { toleranceMM: number; method?: "detail" };
export function curvedWorkspaceBytes(triangles: number, method?: CurvedReductionOptions["method"]) {
  if (triangles > CURVED_TRIANGLE_LIMIT) return 0;
  // Detail reuses the STL index instead of copying coordinates into a second WASM mesh.
  return triangles * (method === "detail" ? 768 : 1024) + 16 * 1024 ** 2;
}
export type CurvedReductionReport = {
  method?: "detail";
  status: "applied" | "kept-original";
  reason: string;
  toleranceMM: number;
  inputTriangles: number;
  outputTriangles: number;
  sampledMaxMM?: number;
  sectionMaxMM?: number;
  accumulatedDepthMM?: number;
  workspaceBytes?: number;
};
export function validateCurvedReduction(options: CurvedReductionOptions): void {
  if (options.method !== undefined && options.method !== "detail")
    throw new Error("Unknown curved reduction method.");
  if (
    !Number.isFinite(options.toleranceMM) ||
    options.toleranceMM < 0.01 ||
    options.toleranceMM > 0.1
  )
    throw new Error("Curved reduction tolerance must be 0.01–0.1 mm.");
}
export function curvedReductionSummary(report: CurvedReductionReport): string {
  if (report.method === "detail" && report.status === "kept-original")
    return `Curved surfaces unchanged · ${report.reason}`;
  if (report.status === "applied" && report.accumulatedDepthMM !== undefined)
    return `✓ Local depth checks passed · ${report.inputTriangles.toLocaleString()} → ${report.outputTriangles.toLocaleString()} triangles · sampled surface change up to ${report.sampledMaxMM?.toFixed(4)} mm · section change up to ${report.sectionMaxMM?.toFixed(4)} mm.`;
  return report.status === "applied"
    ? `✓ Curved reduction applied: ${((1 - report.outputTriangles / report.inputTriangles) * 100).toFixed(1)}% fewer triangles · sampled surface change up to ${report.sampledMaxMM?.toFixed(4)} mm.`
    : `Curved reduction: ✕ ${report.reason}`;
}
