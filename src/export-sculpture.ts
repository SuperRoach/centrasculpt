import { withExportMemory } from "./assembly-tools";
import {
  exportNeedsEvaluation,
  exportResolution,
  prepareBooleanExport,
  selectedOverlayProject,
} from "./boolean-export";
import { describeSlots } from "./export-accuracy";
import { ExportBudget, type ExportMemoryChoice, prepareLargeHighSTL } from "./export-budget";
import { exportGlbAsync } from "./export-client";
import type { CurvedReductionOptions } from "./export-decimation";
import { curvedReductionSummary } from "./export-decimation";
import type { createExportFeedback } from "./export-feedback";
import type { ExportProgress, ExportQuality, ExportSource } from "./export-mesh";
import { exportFailure } from "./export-outcome";
import type { IndependentLayers } from "./independent-layers";
import { exportSizing, physicalExportDimensionsMM, physicalGLBSources } from "./physical-units";
import { type PlateEntry, plateEntry } from "./print-plate-ui";

interface SculptureExport {
  layers: IndependentLayers;
  scope: "visible" | "selected" | "composite";
  format: "stl" | "glb";
  plate: boolean;
  name: string;
  filename: string;
  quality: ExportQuality;
  memoryChoice: ExportMemoryChoice;
  curvedReduction?: CurvedReductionOptions;
  refineSlots: boolean;
  refineSlotFaces: boolean;
  resolution: number;
  actualSize: boolean;
  targetMM: number;
  signal: AbortSignal;
}
interface ExportOutput {
  paint(): Promise<void>;
  exportMessage(text: string, error?: boolean): void;
  exportFeedback: Pick<ReturnType<typeof createExportFeedback>, "progress">;
  exportSummary: HTMLElement;
  exportProfile: HTMLElement;
  printReport: HTMLElement;
  preparePlate(entries: PlateEntry[], name: string, memory: ExportMemoryChoice): void;
  prepareExportDownload(
    data: ArrayBuffer,
    name: string,
    filename: string,
    format: "stl" | "glb",
    triangles: number,
    report?: { name: string; data: Blob },
  ): void;
}
/** Encode one evaluated sculpture. The caller owns the busy state, cancellation and downloads. */
export async function exportSculpture(
  {
    layers,
    scope,
    format,
    plate,
    name,
    filename,
    quality,
    memoryChoice,
    curvedReduction,
    refineSlots,
    refineSlotFaces,
    resolution,
    actualSize,
    targetMM,
    signal,
  }: SculptureExport,
  {
    paint,
    exportMessage,
    exportFeedback,
    exportSummary,
    exportProfile,
    printReport,
    preparePlate,
    prepareExportDownload,
  }: ExportOutput,
  settle: () => Promise<unknown>,
) {
  const { display } = layers;
  let stlMM = format === "stl" ? targetMM : undefined;
  let exportStage = "preparation";
  try {
    const budget = new ExportBudget(quality, memoryChoice);
    await settle();
    if (signal.aborted) throw new Error("Export cancelled.");
    await paint();
    await withExportMemory(
      layers,
      async () => {
        let prepared: Awaited<ReturnType<typeof prepareBooleanExport>> | undefined;
        try {
          let sources: ExportSource[];
          const selected =
            scope === "selected" && stlMM !== undefined
              ? selectedOverlayProject(layers.project)
              : undefined;
          if (
            !selected &&
            scope === "selected" &&
            layers.project.layerStack.layers.some(
              (l) => l.booleanModifiers?.length || l.array?.enabled,
            )
          )
            throw new Error("Choose visible Boolean result export for scenes with live modifiers.");
          if (selected || exportNeedsEvaluation(layers.project, scope, stlMM !== undefined)) {
            exportMessage("Preparing a memory-bounded Boolean export…");
            prepared = await prepareBooleanExport(
              layers,
              selected ?? layers.project,
              signal,
              stlMM !== undefined,
              (p) => {
                exportStage = p.stage;
                exportFeedback.progress(p);
                exportMessage(
                  `${p.stage} · ${Math.round((100 * p.completed) / Math.max(1, p.total))}% of stage`,
                );
              },
              budget,
              exportResolution(resolution),
              true,
              undefined,
              undefined,
              { refineSlots, refineSlotFaces },
            );
            sources = prepared.sources;
          } else
            sources = layers.exportSources(
              scope === "selected" ? "selected" : "visible",
              stlMM === undefined,
            );
          const progress = (p: ExportProgress) => {
            exportStage = p.stage;
            exportFeedback.progress(p);
            exportMessage(
              `${p.stage} · ${Math.round((100 * p.completed) / Math.max(1, p.total))}% of stage · Cancel available`,
            );
          };
          const compact =
            !prepared && format === "stl" && quality === "high"
              ? await prepareLargeHighSTL(
                  sources,
                  budget,
                  () => layers.trackedBytes,
                  signal,
                  progress,
                )
              : undefined;
          // Measure the surviving geometry, excluding empty or collapsed chunks.
          if (compact) sources = compact.sources;
          const actualDimensions = physicalExportDimensionsMM(
            sources,
            display.precision.millimetresPerUnit,
          );
          const calibratedLongestMM = Math.max(...actualDimensions);
          const sizing = exportSizing(actualDimensions, actualSize ? "actual" : "target", targetMM);
          exportSummary.textContent = `${scope === "composite" && prepared ? "Unified evaluated SDF" : prepared ? `${scope} · evaluated SDF` : scope} · ${actualSize ? "Actual size (1:1)" : "Scale to target"} · Actual ${actualDimensions.map((n) => n.toFixed(3)).join(" × ")} mm → Export ${sizing.dimensionsMM.map((n) => n.toFixed(3)).join(" × ")} mm · ${sizing.scale.toFixed(6)}× · ${quality}${prepared ? ` · evaluated ${prepared.resolution}³ · max ${resolution}³${prepared.profile.evaluation.capped ? " · Warning: sample target capped at selected maximum; inspect spacing in print report" : ""}` : " · committed surface"}`;
          if (compact)
            exportSummary.textContent += ` · Removed ${compact.removedTriangles.toLocaleString()} triangles before encoding`;
          await paint();
          if (stlMM !== undefined) stlMM = sizing.longestMM;
          else
            sources = physicalGLBSources(
              sources,
              display.precision.millimetresPerUnit * sizing.scale,
            );
          exportStage = "mesh encoding";
          // Direct GLB sources sample fresh paint arrays outside the live mesh.
          // They stay resident alongside the private snapshot sent to the worker.
          let directPaintBytes = 0;
          if (!prepared && format === "glb")
            for (const source of sources)
              for (const chunk of source.chunks) directPaintBytes += chunk.colours?.byteLength ?? 0;
          const maxBytes = budget.encoderBytes(
            sources,
            format,
            prepared?.retainedBytes ??
              (() => layers.trackedBytes + directPaintBytes + (compact?.bytes ?? 0)),
            prepared ? (shortfall) => layers.reclaimExportDisplayBytes(shortfall) : undefined,
            curvedReduction,
          );
          exportSummary.textContent += ` · ${budget.automatic ? "Auto memory" : "Memory"} ${budget.limit / 1048576} MiB`;
          const result = await exportGlbAsync(sources, quality, {
            signal,
            stlMM,
            curvedReduction,
            maxBytes,
            progress,
          });
          const actualTriangles =
            result.report?.triangles ?? result.stats.reduce((n, stat) => n + stat.triangles, 0);
          exportSummary.textContent += ` · ${format.toUpperCase()} · Actual generated ${actualTriangles.toLocaleString()} triangles · ${Math.ceil(result.estimatedBytes / 1048576)} MiB encoder admission estimate`;
          const slots = prepared?.profile.refinement?.slots;
          if (slots && prepared)
            exportSummary.textContent +=
              " · " +
              describeSlots(
                slots,
                prepared.sources[0].step * display.precision.millimetresPerUnit * sizing.scale,
              );
          for (const [index, stats] of result.stats.entries()) {
            const reduction = compact?.reductions[index] ?? (index === 0 ? prepared : undefined);
            if (!reduction) continue;
            stats.inputTriangles += reduction.removedTriangles;
            const { removedDegenerate = 0, removedDuplicate = 0 } =
              compact?.reductions[index] ?? {};
            stats.removedDuplicate += removedDuplicate;
            stats.removedDegenerate += removedDegenerate;
            stats.planarRemoved +=
              reduction.removedTriangles - removedDuplicate - removedDegenerate;
            stats.maxPlanarDeviation = Math.max(
              stats.maxPlanarDeviation,
              reduction.maxPlanarDeviation,
            );
          }
          if (prepared && result.report && stlMM !== undefined)
            result.report.effectiveResolutionMM =
              (Math.max(...prepared.sources.map((source) => source.step)) *
                stlMM *
                display.precision.millimetresPerUnit) /
              calibratedLongestMM;
          if (signal.aborted) throw new Error("Export cancelled.");
          exportProfile.textContent = JSON.stringify(
            {
              scope,
              format,
              quality,
              backend: result.backend,
              memoryBudgetBytes: budget.limit,
              automaticMemory: budget.automatic,
              encoderAdmissionBytes: result.estimatedBytes,
              geometryBytes: result.geometryBytes,
              outputBytes: result.data.byteLength,
              preparation: prepared?.profile,
              encodingWallMs: result.milliseconds,
              stagesWallMs: result.timings,
              note: "Sampling/meshing are compositor compute times. Other stages are elapsed wall time including cooperative waits. Worker round trip overlaps encoding; do not sum. Admission/derived bytes are not process RSS. Download preparation excludes browser disk write.",
            },
            null,
            2,
          );
          const encodedView = new DataView(result.data);
          if (stlMM !== undefined) {
            const report = result.report;
            if (
              !report ||
              result.data.byteLength < 84 ||
              84 + encodedView.getUint32(80, true) * 50 !== result.data.byteLength
            )
              throw new Error("Export format mismatch. No file downloaded.");
            printReport.textContent = [
              `${actualSize ? "Project physical scale" : "Target size override"} · calibrated scope longest ${calibratedLongestMM.toFixed(3)} mm · export ${(stlMM / calibratedLongestMM).toFixed(6)}× project scale`,
              `Physical size: ${report.dimensions.map((n) => n.toFixed(3)).join(" × ")} mm`,
              ...(report.effectiveResolutionMM === undefined
                ? []
                : [`Boolean evaluation spacing: ${report.effectiveResolutionMM.toFixed(4)} mm`]),
              ...(report.planarPatchDeviationMM === undefined
                ? []
                : [
                    `Whole-region pass round-off bound: ${report.planarPatchDeviationMM.toPrecision(3)} mm (sampling and local cleanup excluded)`,
                  ]),
              `${report.triangles.toLocaleString()} triangles · ${report.components} connected surfaces`,
              ...(report.curvedReduction ? [curvedReductionSummary(report.curvedReduction)] : []),
              `Open edges: ${report.boundaryEdges} · Non-manifold edges: ${report.nonManifoldEdges} · Winding conflicts: ${report.inconsistentEdges}`,
              `Degenerate triangles: ${report.degenerateTriangles} · Inward surfaces: ${report.invertedComponents}`,
              ...report.blocking.map((s) => "BLOCKED: " + s),
              ...report.warnings.map((s) => "WARNING: " + s),
              ...report.unsupported.map((s) => "NOT CHECKED / LIMIT: " + s),
            ].join("\n");
            if (report.blocking.length)
              throw new Error("STL blocked: " + report.blocking.join(" "));
            if (plate) {
              preparePlate(
                [
                  plateEntry(
                    name,
                    result.data,
                    report,
                    scope === "selected"
                      ? layers.project.layerStack.get(
                          selected?.activeLayerId ?? layers.project.activeLayerId,
                        )
                      : sources.length === 1 && sources[0].layerId
                        ? layers.project.layerStack.get(sources[0].layerId)
                        : undefined,
                  ),
                ],
                name,
                memoryChoice,
              );
              return;
            }
            const attachment = {
              name: filename.replace(/\.stl$/i, "-print-report.json"),
              data: new Blob(
                [
                  JSON.stringify(
                    { ...report, scope, targetLongestMM: stlMM, quality, repairs: result.stats },
                    null,
                    2,
                  ),
                ],
                { type: "application/json" },
              ),
            };
            prepareExportDownload(result.data, name, filename, "stl", actualTriangles, attachment);
            if (report.curvedReduction)
              exportSummary.textContent += ` · ${curvedReductionSummary(report.curvedReduction)}`;
            if (report.warnings.length) {
              exportMessage("Print warnings in Extra info.");
            } else {
              exportMessage("");
            }
            return;
          }
          if (result.data.byteLength < 12 || encodedView.getUint32(0, true) !== 0x46546c67)
            throw new Error("Export format mismatch. No file downloaded.");
          prepareExportDownload(result.data, name, filename, "glb", actualTriangles);
          exportMessage("");
        } finally {
          prepared?.dispose();
        }
      },
      (warning) => exportMessage(warning, true),
    );
  } catch (error) {
    const failure = exportFailure(error, exportStage, signal.aborted, signal.reason);
    exportMessage(failure.text, failure.error);
  }
}
