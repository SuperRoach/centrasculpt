import { partOwner } from "./assembly";
import type { AssemblyControls } from "./assembly-controls";
import { exportNeedsEvaluation, exportResolution } from "./boolean-export";
import { requiredElement } from "./dom";
import {
  type AccuracyReport,
  clearanceSummary,
  describeAccuracy,
  describeSlots,
} from "./export-accuracy";
import type { ExportMemoryChoice } from "./export-budget";
import { exportGlbAsync } from "./export-client";
import type { CurvedReductionOptions } from "./export-decimation";
import { CURVED_TOLERANCES } from "./export-decimation";
import { mountExportDialog } from "./export-dialog";
import { exportCountEstimate } from "./export-estimate";
import { createExportFeedback } from "./export-feedback";
import { exportFilename } from "./export-filename";
import type { ExportQuality } from "./export-mesh";
import { EXPORT_MEMORY_MAX, ExportWork, exportMemoryBudget } from "./export-mesh";
import { exportSculpture } from "./export-sculpture";
import type { IndependentLayers } from "./independent-layers";
import { selectionDimensions } from "./precision-tools";
import type { PlateOrientation } from "./print-plate";
import { mountPrintPlate, type PlateEntry, plateEntry } from "./print-plate-ui";
import type { Directory } from "./project-folders";
import { folderExport } from "./project-workspace";
import type { RecoveryController } from "./recovery";
import type { createUI } from "./ui";

interface DesktopExportPort {
  readonly layers: IndependentLayers;
  readonly directory?: Directory;
  readonly recovery?: RecoveryController;
  busy: boolean;
  ui: Pick<ReturnType<typeof createUI>, "activity" | "projectBusy">;
  stop(): void;
  xrBlocked(): boolean;
  paint(): Promise<void>;
  refresh(): void;
  syncTools(): void;
  syncView(): void;
  syncTransformUI(): void;
  download(data: Blob, name: string): void;
  message(error: unknown): string;
}

/** Own the prepared URLs, print plate and cancellation across desktop and Quest exports. */
export function mountDesktopExport(port: DesktopExportPort) {
  const { ui, stop, xrBlocked, paint, refresh, syncView, syncTransformUI, download, message } =
    port;
  let assemblyControls: AssemblyControls | undefined;
  const hasMarkedParts = () => port.layers.project.layerStack.layers.some((l) => l.assemblyPart);
  const qualityControl = requiredElement<HTMLSelectElement>("#export-quality");
  let exportAbort: AbortController | null = null;
  const cancelExport = requiredElement<HTMLButtonElement>("#cancel-export");
  const exportMemory = requiredElement<HTMLSelectElement>("#export-memory");
  const exportResolutionControl = requiredElement<HTMLSelectElement>("#export-resolution");
  exportResolutionControl.addEventListener("change", () => {
    if (assemblyControls)
      assemblyControls.exportResolution = exportResolution(Number(exportResolutionControl.value));
    clearPreparedExport();
    exportSummary.textContent = `Boolean export maximum: ${exportResolutionControl.value}³. Exact dimensions and evaluation resolution appear before encoding.`;
  });
  const selectedExportMemory = (): ExportMemoryChoice =>
    exportMemory.value === "auto" ? "auto" : exportMemoryBudget(Number(exportMemory.value));
  cancelExport.addEventListener("click", () => exportAbort?.abort("user"));
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && exportAbort) {
      event.preventDefault();
      exportAbort.abort("user");
    }
  });
  function exportEstimate(): void {
    const { layers } = port;
    const evaluated = exportNeedsEvaluation(
      layers.project,
      "visible",
      exportFormat.value !== "glb",
    );
    const count = layers.project.layerStack.layers.reduce(
      (n, l) => n + (l.visible ? layers.runtime(l.id).displayTriangles : 0),
      0,
    );
    const quality = qualityControl.value as ExportQuality;
    const estimate = exportCountEstimate(count, quality, evaluated);
    requiredElement("#export-estimate").textContent =
      `${estimate.text} Unified Boolean requires evaluation regardless of source count. No remeshing for estimates. Measured final counts appear after preparation. Memory admission is checked during preparation.`;
  }
  qualityControl.addEventListener("change", () => {
    clearPreparedExport();
    exportEstimate();
  });
  exportMemory.addEventListener("change", () => {
    clearPreparedExport();
    exportMessage("");
    exportEstimate();
  });

  function selectedCurvedReduction(): CurvedReductionOptions | undefined {
    if (exportFormat.value !== "stl") return;
    const local = qualityControl.value === "high" && curveDetail.checked;
    if (!local && !legacyCurve.checked) return;
    const index = Number(curveTolerance.value);
    return {
      toleranceMM: CURVED_TOLERANCES[index],
      ...(local && { method: "detail" as const }),
    };
  }

  async function exportSculpt(scope: "visible" | "selected" | "composite") {
    const plate = exportFormat.value === "3mf";
    // Reuse the calibrated, topology-checked print pipeline before packaging.
    const format = plate ? "stl" : exportFormat.value;
    if (plate && printSizing.value !== "actual")
      return exportMessage("3MF requires actual size.", true);
    if (format !== "stl" && format !== "glb") {
      exportMessage("Choose STL, 3MF or GLB.", true);
      return;
    }
    if (port.busy || xrBlocked()) return;
    const quality = qualityControl.value as ExportQuality;
    const memoryChoice = selectedExportMemory();
    const refineSlots = slotControl.checked;
    const refineSlotFaces = refineSlots && slotFaceControl.checked;
    if (
      refineSlots &&
      (format === "glb" ? scope !== "composite" : scope === "composite" || !hasMarkedParts())
    ) {
      exportMessage(
        "Local slot refinement requires printable STL parts or Unified Boolean GLB. Turn it off for this scope.",
        true,
      );
      return;
    }
    if (refinePartEdges.checked && (scope === "composite" || !hasMarkedParts())) {
      exportMessage(
        "Surface refinement requires printable STL parts. Turn it off for this scope.",
        true,
      );
      return;
    }
    stop();
    if (format === "stl" && scope !== "composite" && hasMarkedParts()) {
      if (printSizing.value !== "actual") {
        exportMessage(
          "Printable parts retain calibrated assembly dimensions. Choose 1:1, or Unified Boolean to scale the whole assembly together.",
          true,
        );
        return;
      }
      if (legacyCurve.checked) {
        exportMessage(
          "Printable parts use calibrated STL. Turn off legacy curved reduction or choose Unified Boolean.",
          true,
        );
        return;
      }
      const assembly = assemblyControls;
      if (!assembly) return;
      assembly.exportQuality = quality;
      assembly.exportMemoryLimit = memoryChoice;
      assembly.exportResolution = exportResolution(Number(exportResolutionControl.value));
      if (scope === "selected") {
        const owner = partOwner(port.layers.project.layerStack, port.layers.project.activeLayerId);
        if (!owner) {
          exportMessage(
            "Select an object in a printable part, or use Assembly / Fit to assign it.",
            true,
          );
          return;
        }
        assembly.partA = owner;
      }
      clearPreparedExport();
      port.busy = true;
      exportAbort = new AbortController();
      exportAbort.signal.addEventListener("abort", () => void assembly.run("cancel"), {
        once: true,
      });
      cancelExport.style.visibility = "visible";
      ui.projectBusy(true, true);
      exportFeedback.start();
      exportMessage(plate ? "Preparing 3MF parts…" : "Preparing STL export…");
      const signal = exportAbort.signal;
      try {
        port.recovery?.cancelJob();
        await port.recovery?.settle();
        await paint();
        if (signal.aborted) throw new Error("Export cancelled.");
        if (plate) plateEntries = [];
        const expected = scope === "selected" ? 1 : assembly.parts.filter((p) => p.visible).length;
        await assembly.run(scope === "selected" ? "export" : "export-all");
        if (plateEntries) {
          if (signal.aborted || !expected || plateEntries.length !== expected)
            throw new Error(signal.aborted ? "3MF export cancelled." : assembly.status);
          preparePlate(plateEntries, port.layers.project.name, memoryChoice);
        } else
          exportMessage(assembly.status, !signal.aborted && !/STLs? ready\./.test(assembly.status));
      } catch (error) {
        exportMessage(message(error), true);
      } finally {
        if (plateEntries && !releasePlate) partDownloadBytes = 0;
        plateEntries = undefined;
        exportFeedback.stop();
        exportAbort = null;
        cancelExport.style.visibility = "hidden";
        port.busy = false;
        ui.projectBusy(false);
        printSize.disabled = printSizing.value === "actual";
        refresh();
      }
      return;
    }
    // Resolve the default only after calibrated assembly exports have returned.
    const curvedReduction = selectedCurvedReduction();
    clearPreparedExport();
    const name =
      scope === "selected"
        ? port.layers.active.layer.name
        : scope === "composite"
          ? `${port.layers.project.name}-boolean`
          : port.layers.project.name;
    const filename = exportFilename(name, format);
    if (port.layers.deforming || port.layers.previewing) {
      exportMessage("Finish or cancel Move before exporting.", true);
      return;
    }
    port.recovery?.cancelJob();
    port.busy = true;
    exportAbort = new AbortController();
    const signal = exportAbort.signal;
    ui.projectBusy(true, true);
    syncTransformUI();
    port.syncTools();
    cancelExport.style.visibility = "visible";
    exportFeedback.start();
    exportMessage("Preparing sculpture…");

    try {
      await exportSculpture(
        {
          layers: port.layers,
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
          resolution: Number(exportResolutionControl.value),
          actualSize: printSizing.value === "actual",
          targetMM: Number(printSize.value),
          signal,
        },
        {
          paint,
          exportMessage,
          exportFeedback,
          exportSummary,
          exportProfile,
          printReport,
          preparePlate,
          prepareExportDownload,
        },
        async () => port.recovery?.settle(),
      );
    } finally {
      exportFeedback.stop();
      exportAbort = null;
      cancelExport.style.visibility = "hidden";
      port.busy = false;
      syncView();
      ui.projectBusy(false);
      printSize.disabled = printSizing.value === "actual";
      syncTransformUI();
    }
  }
  requiredElement("#export").addEventListener("click", () => void exportSculpt("visible"));
  requiredElement("#export-selected").addEventListener(
    "click",
    () => void exportSculpt("selected"),
  );
  requiredElement("#export-boolean").addEventListener(
    "click",
    () => void exportSculpt("composite"),
  );
  const exportFormat = requiredElement<HTMLSelectElement>("#export-format");
  const printPanel = document.createElement("details");
  printPanel.id = "print-panel";
  printPanel.innerHTML =
    "<summary>Print report</summary><p>Review this report before downloading STL. Unsupported checks still require inspection in your slicer.</p>";
  const printSize = document.createElement("input");
  printSize.id = "print-size";
  printSize.type = "number";
  printSize.min = "0.1";
  printSize.max = "10000";
  printSize.value = "200";
  printSize.step = "0.1";
  printSize.addEventListener("input", () => clearPreparedExport());
  const printSizing = document.createElement("select");
  printSizing.id = "export-sizing";
  printSizing.innerHTML =
    '<option value="actual">Actual size (1:1)</option><option value="target">Scale to target</option>';
  printSize.disabled = true;
  const printPhysicalLabel = document.createElement("label");
  printPhysicalLabel.append(document.createTextNode("Physical size "), printSizing);
  const printLabel = document.createElement("label");
  printLabel.textContent = "Target longest side (mm)";
  printLabel.hidden = true;
  printLabel.append(printSize);
  printLabel.title =
    "Aspect ratio stays locked. Target sizing overrides project physical calibration.";
  const projectPrintSize = document.createElement("button");
  projectPrintSize.disabled = true;
  projectPrintSize.textContent = "Use selected physical size";
  projectPrintSize.onclick = () => {
    try {
      if (port.busy || xrBlocked()) return;
      if (port.layers.selectedGroupId)
        throw new Error(
          "Select an individual layer for this shortcut, or use project physical scale with Export all layers.",
        );
      printSize.value = String(
        Math.max(...selectionDimensions(port.layers)) *
          port.layers.display.precision.millimetresPerUnit,
      );
      clearPreparedExport();
      exportMessage(
        "Selected physical longest dimension copied. Export Selected to retain this scale.",
      );
    } catch (error) {
      exportMessage(message(error), true);
    }
  };
  printLabel.append(projectPrintSize);
  printSizing.onchange = () => {
    printSize.disabled = printSizing.value === "actual";
    printLabel.hidden = printSizing.value === "actual";
    projectPrintSize.disabled = printSizing.value === "actual";
    clearPreparedExport();
    exportSummary.textContent = `Sizing: ${printSizing.selectedOptions[0].textContent}. Exact evaluated bounds will be measured before encoding.`;
    exportMessage(
      printSizing.value === "actual"
        ? "Export uses this scope’s calibrated physical dimensions. Target sizing is disabled."
        : "Export uses the target longest dimension, overriding project physical scale.",
    );
  };
  requiredElement("#export-selected").before(printPhysicalLabel, printLabel);
  const exportSummary = document.createElement("p");
  exportSummary.id = "export-summary";
  exportSummary.textContent =
    "Project size is preserved (1:1). Prepare an export to review its dimensions.";
  const exportResult = document.createElement("div");
  exportResult.id = "export-result";
  const exportProfileDetails = document.createElement("details");
  exportProfileDetails.innerHTML = "<summary>Performance and resource report</summary>";
  const exportProfile = document.createElement("pre");
  exportProfile.style.whiteSpace = "pre-wrap";
  exportProfileDetails.append(exportProfile);
  const printableDownloads = document.createElement("div");
  printableDownloads.id = "export-part-downloads";
  let partDownloadURLs: string[] = [];
  let partDownloadBytes = 0;
  const partMeasurements: AccuracyReport[] = [];
  const exportStatus = document.createElement("p");
  exportStatus.setAttribute("role", "status");
  const exportDownloadIcon =
    '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/></svg>';
  const exportTriangleCount = (triangles: number) =>
    `${new Intl.NumberFormat(undefined, { maximumFractionDigits: triangles < 100 ? 3 : 1 }).format(triangles / 1000)}k triangles`;
  const exportDownloadLabel = (name: string) => (name.length <= 24 ? `Download: ${name}` : name);
  const preparedExport = document.createElement("div");
  preparedExport.className = "export-part prepared-export";
  preparedExport.hidden = true;
  preparedExport.innerHTML =
    '<div class="export-part-heading"><p></p></div><details><summary>Extra info</summary></details>';
  const preparedHeading = requiredElement(".export-part-heading", preparedExport);
  const preparedExtra = requiredElement<HTMLDetailsElement>("details", preparedExport);
  const printDownload = document.createElement("a");
  printDownload.id = "export-download";
  printDownload.className = "export-part-download";
  printDownload.innerHTML = `${exportDownloadIcon}<span class="export-download-name"></span>`;
  preparedHeading.prepend(printDownload);
  printDownload.style.visibility = "hidden";
  exportResult.append(
    exportSummary,
    exportStatus,
    preparedExport,
    cancelExport,
    printableDownloads,
    exportProfileDetails,
  );
  const exportFeedback = createExportFeedback(exportResult, (busy) => ui.activity("export", busy));
  requiredElement("#export-boolean").after(exportResult);
  cancelExport.hidden = false;
  cancelExport.style.visibility = "hidden";
  let preparedExportURL: string | null = null;
  function exportMessage(text: string, error = false) {
    exportStatus.textContent = text;
    exportStatus.classList.toggle("error", error);
    exportStatus.setAttribute("role", error ? "alert" : "status");
  }
  let plateEntries: PlateEntry[] | undefined;
  let releasePlate: (() => void) | undefined;
  let plateCheck: PlateOrientation | undefined;
  let profileControls: ReturnType<typeof import("./manufacturing-ui").mountManufacturing>;
  function preparePlate(entries: PlateEntry[], name: string, memory: ExportMemoryChoice) {
    const source = port.layers,
      revision = source.sourceRevision,
      units = port.layers.display.precision.millimetresPerUnit;
    const current = () =>
      port.layers === source &&
      source.sourceRevision === revision &&
      port.layers.display.precision.millimetresPerUnit === units;
    const available =
      (memory === "auto" ? EXPORT_MEMORY_MAX : memory) -
      source.trackedBytes -
      source.composite.trackedBytes;
    const warnings = entries.reduce((n, e) => n + e.report.warnings.length, 0);
    exportSummary.textContent =
      "3MF · " +
      entries.length +
      " " +
      (entries.length === 1 ? "object" : "objects") +
      " · Actual size (1:1)";
    exportMessage(warnings ? "Review the print warnings in the part reports." : "");
    releasePlate = mountPrintPlate(
      printableDownloads,
      entries,
      name,
      port.directory,
      available,
      current,
      {
        select(orientation) {
          plateCheck = orientation;
          if (manufacturing.open) profileControls?.refresh();
          else manufacturing.open = true;
        },
        changed(id, axis, onChecked) {
          if (plateCheck?.id === id && plateCheck.axis !== axis) plateCheck = undefined;
          return profileControls?.faceChanged(id, axis, onChecked) ?? false;
        },
      },
    );
  }
  function clearPreparedExport() {
    plateCheck = undefined;
    releasePlate?.();
    releasePlate = undefined;
    for (const url of partDownloadURLs) URL.revokeObjectURL(url);
    partDownloadURLs = [];
    partDownloadBytes = 0;
    printableDownloads.replaceChildren();
    partMeasurements.length = 0;
    if (preparedExportURL) URL.revokeObjectURL(preparedExportURL);
    preparedExportURL = null;
    preparedExport.hidden = true;
    preparedExport.querySelector(".save-export-folder")?.remove();
    preparedExtra.open = false;
    if (exportSummary.parentElement === preparedExtra) {
      exportResult.prepend(exportSummary);
      exportResult.append(exportProfileDetails);
      exportResult.after(printPanel);
      printReport.before(printReportDownload);
    }
    printDownload.removeAttribute("href");
    printDownload.removeAttribute("download");
    printDownload.onclick = null;
    printDownload.style.visibility = "hidden";
    printReportDownload.hidden = true;
    printReportDownload.onclick = null;
    printReport.textContent = "";
    exportProfile.textContent = "";
  }
  function prepareExportDownload(
    data: ArrayBuffer,
    name: string,
    filename: string,
    format: "stl" | "glb",
    triangles: number,
    report?: { name: string; data: Blob },
  ) {
    const preparationStart = performance.now();
    const blob = new Blob([data], { type: format === "stl" ? "model/stl" : "model/gltf-binary" });
    preparedExportURL = URL.createObjectURL(blob);
    exportProfile.textContent += `\nBlob / download URL preparation: ${(performance.now() - preparationStart).toFixed(3)} ms. Browser disk-write timing unavailable.`;
    printDownload.href = preparedExportURL;
    if (report) {
      printReportDownload.hidden = false;
      printReportDownload.onclick = () => download(report.data, report.name);
    }
    printDownload.download = filename;
    const fileType = format.toUpperCase();
    printDownload.setAttribute("aria-label", `Download ${filename}`);
    requiredElement(".export-download-name", printDownload).textContent = exportDownloadLabel(name);
    requiredElement("p", preparedHeading).textContent = exportTriangleCount(triangles);
    preparedExtra.append(printReportDownload, exportSummary, printPanel, exportProfileDetails);
    preparedExport.hidden = false;
    printDownload.style.visibility = "visible";
    const source = port.layers,
      preparedRevision = source.sourceRevision,
      url = preparedExportURL;
    folderExport(
      preparedExport,
      port.directory,
      [{ name: filename, data: blob }, ...(report ? [report] : [])],
      () =>
        port.layers === source &&
        preparedRevision === port.layers.sourceRevision &&
        url === preparedExportURL,
      exportMessage,
    );
    printDownload.onclick = (event) => {
      if (
        source !== port.layers ||
        preparedRevision !== port.layers.sourceRevision ||
        preparedExportURL !== url
      ) {
        event.preventDefault();
        clearPreparedExport();
        exportMessage("Source changed. Prepare this export again before downloading.", true);
        return;
      }
      exportMessage(`${fileType} download requested.`);
    };
  }
  window.addEventListener("pagehide", clearPreparedExport);
  const printReportDownload = document.createElement("button");
  printReportDownload.id = "export-report-download";
  printReportDownload.textContent = "Download optional print report (.json)";
  printReportDownload.hidden = true;
  printPanel.append(printReportDownload);
  const printReport = document.createElement("pre");
  printReport.style.whiteSpace = "pre-wrap";
  printReport.setAttribute("role", "status");
  printPanel.append(printReport);
  const {
    dialog,
    refinePartEdges,
    legacyCurve,
    curveDetail,
    curveTolerance,
    slotControl,
    slotFaceControl,
  } = mountExportDialog(printPanel, exportEstimate, () => port.busy || xrBlocked(), hasMarkedParts);
  const manufacturing = document.createElement("details");
  manufacturing.id = "manufacturing-profiles";
  manufacturing.innerHTML = "<summary>Manufacturing profiles</summary>";
  document.getElementById("export-scopes")?.before(manufacturing);
  manufacturing.ontoggle = async function loadProfiles() {
    if (!manufacturing.open) return;
    manufacturing.ontoggle = null;
    try {
      const { mountManufacturing } = await import("./manufacturing-ui");
      profileControls = mountManufacturing(
        manufacturing,
        () => port.layers,
        () => port.busy || xrBlocked(),
        download,
        () => {
          const selection = plateCheck;
          plateCheck = undefined;
          return selection;
        },
      );
    } catch {
      plateCheck = undefined;
      manufacturing.open = false;
      manufacturing.ontoggle = loadProfiles;
      exportMessage("Unable to load manufacturing profiles. Open the panel to retry.", true);
    }
  };
  for (const control of [
    slotControl,
    slotFaceControl,
    refinePartEdges,
    legacyCurve,
    curveDetail,
    curveTolerance,
  ])
    control.addEventListener("input", clearPreparedExport);
  const markedPartsExport = document.createElement("button");
  markedPartsExport.id = "export-marked-parts";
  markedPartsExport.textContent = "Marked printable parts · STL";
  markedPartsExport.onclick = () => {
    if (port.busy || xrBlocked()) return;
    if (!hasMarkedParts()) {
      exportMessage("Assign printable parts in Assembly / Fit first.", true);
      return;
    }
    if (exportFormat.value !== "stl") {
      exportMessage("Marked printable parts require STL. Choose STL and 1:1 sizing.", true);
      return;
    }
    void exportSculpt("visible");
  };
  requiredElement("#export-boolean").after(markedPartsExport);
  dialog.addEventListener("close", () => {
    if (releasePlate) clearPreparedExport();
  });
  function syncExportFormat() {
    const plate = exportFormat.value === "3mf";
    markedPartsExport.hidden = plate;
    if (plate && printSizing.value !== "actual") {
      printSizing.value = "actual";
      printSizing.dispatchEvent(new Event("change"));
    }
    printLabel.hidden = printSizing.value === "actual";
    printPhysicalLabel.hidden = true;
    printPanel.hidden = exportFormat.value !== "stl";
    clearPreparedExport();
  }
  exportFormat.addEventListener("change", () => {
    syncExportFormat();
    exportEstimate();
    exportMessage("");
  });
  syncExportFormat();

  function connectAssembly(assembly: AssemblyControls) {
    assemblyControls = assembly;
    assembly.exportOptions = {
      retainedDownloadBytes: () => partDownloadBytes,
      get refineSlotFaces() {
        return slotFaceControl.checked && this.refineSlots;
      },
      get refineSlots() {
        return slotControl.checked && dialog.open;
      },
      get refineEdges() {
        return refinePartEdges.checked && dialog.open;
      },
      encode: async (sources, quality, maxBytes, stlMM, work = new ExportWork()) => {
        const result = await exportGlbAsync(sources, quality, {
          maxBytes,
          stlMM,
          signal: work.signal,
          progress: work.progress,
        });
        work.check();
        if (!result.report) throw new Error("Export worker did not return an STL print report.");
        return { ...result, report: result.report };
      },
      progress: (p) => {
        if (!exportAbort) return;
        exportFeedback.progress(p);
        exportMessage(
          p.stage +
            " · " +
            Math.round((100 * p.completed) / Math.max(1, p.total)) +
            "% · Cancel available",
        );
      },
    };
    assembly.exportSummary = async (dimensions) => {
      const bounds = dimensions.map((n) => n.toFixed(3)).join(" × ");
      exportSummary.textContent = `Printable part · Actual size (1:1) · Actual ${bounds} mm → Export ${bounds} mm · 1.000000× · ${assembly.exportQuality} · max ${assembly.exportResolution}³`;
      await paint();
    };
    assembly.onExport = (result, partId) => {
      if (plateEntries) {
        partDownloadBytes += result.data.byteLength;
        if (partDownloadBytes + port.layers.trackedBytes > result.profile.memoryBudgetBytes)
          throw new Error(
            "Prepared parts exceed the export memory budget. Choose fewer parts or increase memory.",
          );
        plateEntries.push(
          plateEntry(
            result.name,
            result.data,
            result.report,
            port.layers.project.layerStack.get(partId),
          ),
        );
        return;
      }
      const preparationStart = performance.now();
      const name = result.name.replace(/[^a-zA-Z0-9._-]/g, "_");
      if (dialog.open) {
        if (
          partDownloadBytes + result.data.byteLength >
          Math.min(
            32 * 1048576,
            Math.max(0, result.profile.memoryBudgetBytes - port.layers.trackedBytes),
          )
        )
          throw new Error(
            "Prepared part downloads exceed their 32 MiB/available memory budget. Export one part at a time; source kept.",
          );
        const source = port.layers;
        const revision = source.sourceRevision;
        const { report } = result;
        const row = document.createElement("div");
        row.className = "export-part";
        row.innerHTML = `<div class="export-part-heading">
      <a class="export-part-download">
        ${exportDownloadIcon}
        <span class="export-download-name"></span>
      </a>
      <p></p>
    </div>
    <details><summary>Extra info</summary><p></p><ul></ul><a>Download print report (.json)</a></details>`;
        requiredElement(".export-download-name", row).textContent = exportDownloadLabel(
          result.name,
        );
        requiredElement("p", row).textContent = exportTriangleCount(report.triangles);
        const details = requiredElement<HTMLDetailsElement>("details", row);
        const dimensions = report.dimensions.map((n) => n.toFixed(3)).join(" × ");
        const description = requiredElement("p", details);
        description.textContent = `${dimensions} mm · ${result.profile.automaticMemory ? "Auto memory" : "Memory"} ${result.profile.memoryBudgetBytes / 1048576} MiB · ${report.components} ${report.components === 1 ? "surface" : "surfaces"} · ${report.boundaryEdges} open edges · ${report.nonManifoldEdges} non-manifold edges · ${report.inconsistentEdges} winding issues`;
        if (report.refinement?.slots && report.effectiveResolutionMM !== undefined)
          description.textContent +=
            " · " + describeSlots(report.refinement.slots, report.effectiveResolutionMM);
        if (report.refinement && refinePartEdges.checked)
          description.textContent += " · Experimental surface refinement";
        if (report.accuracy) {
          const summary = requiredElement("summary", details);
          summary.textContent = report.warnings.length
            ? "Dimensions and warnings · Review fit"
            : "Dimensions and print checks";
          const measurements = document.createElement("p");
          measurements.style.whiteSpace = "pre-line";
          measurements.textContent = describeAccuracy(report.accuracy);
          requiredElement<HTMLAnchorElement>("a", details).before(measurements);
        }
        const warnings = requiredElement("ul", details);
        warnings.hidden = !report.warnings.length;
        for (const warning of report.warnings) {
          const item = document.createElement("li");
          item.textContent = warning;
          warnings.append(item);
        }
        const stl = requiredElement(".export-part-download", row);
        stl.setAttribute("aria-label", `Download ${result.name} STL`);
        const attachments = [];
        for (const [link, blob, filename] of [
          [stl, new Blob([result.data], { type: "model/stl" }), `${name}.stl`],
          [
            requiredElement<HTMLAnchorElement>("a", details),
            new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }),
            `${name}-print-report.json`,
          ],
        ] as const) {
          const url = URL.createObjectURL(blob);
          attachments.push({ name: filename, data: blob });
          partDownloadURLs.push(url);
          link.setAttribute("href", url);
          link.setAttribute("download", filename);
          link.addEventListener("click", (event) => {
            if (source !== port.layers || revision !== port.layers.sourceRevision) {
              event.preventDefault();
              clearPreparedExport();
              exportMessage("Source changed. Prepare printable parts again.", true);
            }
          });
        }
        folderExport(
          row,
          port.directory,
          attachments,
          () =>
            row.isConnected && source === port.layers && revision === port.layers.sourceRevision,
          exportMessage,
        );
        partDownloadBytes += result.data.byteLength;
        printableDownloads.append(row);
        if (report.accuracy) {
          partMeasurements.push(report.accuracy);
          printableDownloads.querySelector(".lid-clearance")?.remove();
          const gaps = clearanceSummary(partMeasurements, port.layers.project.layerStack);
          if (gaps) {
            const message = document.createElement("p");
            message.className = "lid-clearance";
            message.textContent = gaps;
            printableDownloads.prepend(message);
          }
        }
        exportProfile.textContent +=
          JSON.stringify(
            {
              part: result.name,
              backend: result.backend,
              ...result.profile,
              encoding: result.timings,
              downloadPreparationMs: performance.now() - preparationStart,
            },
            null,
            2,
          ) + "\n";
        return;
      }
      download(new Blob([result.data], { type: "model/stl" }), `${name}.stl`);
      download(
        new Blob([JSON.stringify(result.report, null, 2)], { type: "application/json" }),
        `${name}-print-report.json`,
      );
    };
  }
  return {
    estimate: exportEstimate,
    clear: clearPreparedExport,
    connectAssembly,
    get active() {
      return !!exportAbort;
    },
    get blocksViewport() {
      return !!exportAbort && dialog.open;
    },
    abort(reason: Error) {
      exportAbort?.abort(reason);
    },
    selectFormat(format: "stl" | "glb") {
      exportFormat.value = format;
      syncExportFormat();
    },
  };
}
