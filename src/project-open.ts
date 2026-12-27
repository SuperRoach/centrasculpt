import { previewAssembly, restoreAssemblyPreview } from "./assembly-tools";
import { LayerDisplayPreferences } from "./display-preferences";
import { requiredElement } from "./dom";
import { IndependentLayers } from "./independent-layers";
import { prepareLibrary } from "./library-worker-client";
import { MAX_PROJECT_BYTES } from "./project";
import type { ProjectBrowser } from "./project-browser";
import { openMeshPlan, rebuildProjectMeshes, type stagingView } from "./project-staging";
import { hydrateProject } from "./project-transfer";
import { confirmProjectReplacement, type OpenRequest } from "./project-workflow";
import type { RecoveryController } from "./recovery";
import { evictEncodedRecords } from "./recovery-client";
import { SDF_PAGE_MEMORY } from "./sparse-sdf";
import type { createUI } from "./ui";

interface ProjectOpenPort {
  readonly layers: IndependentLayers;
  readonly browser: ProjectBrowser;
  readonly recovery?: RecoveryController;
  readonly signal: AbortSignal;
  busy: boolean;
  ui: Pick<ReturnType<typeof createUI>, "projectBusy" | "projectMessage" | "status">;
  xrBlocked(): boolean;
  suspendEditing(): void;
  syncTools(): void;
  libraryOpen(): boolean;
  stage(): ReturnType<typeof stagingView>;
  clearExport(): void;
  adopt(candidate: IndependentLayers): void;
  refreshProject(): void;
  refresh(): void;
  showProjectBrowser(): void;
  message(error: unknown): string;
}
/** Import adds a library record. Open publishes only after all required meshes are ready. */
export function mountProjectOpen(projectFile: HTMLInputElement, port: ProjectOpenPort) {
  const { ui, xrBlocked, refresh, showProjectBrowser, message } = port;
  let projectLoadAbort: AbortController | undefined;
  function projectLoadFeedback(action: "open" | "import") {
    const operation = new AbortController();
    projectLoadAbort = operation;
    const signal = AbortSignal.any([port.signal, operation.signal]);
    const status = document.createElement("p");
    status.setAttribute("role", "status");
    status.textContent = "Validating project data…";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.textContent = `Cancel project ${action}`;
    cancel.onclick = () => operation.abort();
    const host =
      document.querySelector("dialog[open]:modal") ??
      requiredElement("#project-message").parentElement ??
      document.body;
    status.className = "opening-status";
    cancel.className = "opening-cancel";
    host.append(status, cancel);
    return {
      signal,
      current: () => projectLoadAbort === operation && !signal.aborted,
      progress: (text: string) => {
        status.textContent = text;
      },
      finish: () => {
        status.remove();
        cancel.remove();
        if (projectLoadAbort === operation) projectLoadAbort = undefined;
      },
    };
  }
  let openingView: ReturnType<typeof stagingView> | undefined;
  async function openProjectFile(
    file: File,
    request: OpenRequest = { source: "file" },
  ): Promise<boolean> {
    const { layers, browser: projectBrowser, recovery } = port;
    const libraryOpen = request.source === "library";
    const expectedProjectId = request.source === "recovery" ? request.projectId : undefined;
    const buffer = request.data;
    if (port.busy || projectLoadAbort || (!libraryOpen && xrBlocked()) || !layers.recoveryReady)
      return false;

    if (
      !confirmProjectReplacement(request.source, projectBrowser, () =>
        window.confirm("Replace unsaved work? Cancel and Save first to keep your edits."),
      )
    )
      return false;
    evictEncodedRecords();
    recovery?.cancelJob();

    port.suspendEditing();
    port.busy = true;
    ui.projectBusy(true);
    port.syncTools();
    ui.projectMessage("Validating all layer data…");
    let candidate: IndependentLayers | undefined;
    let releaseDisplayCache: (() => void) | undefined;
    let previewWarning = "";
    let restoreOldMeshes = false,
      restoreOldAssembly = false;
    const oldAssemblyPreview = layers.assemblyPreviewActive;
    const { signal, progress, finish, current } = projectLoadFeedback("open");
    try {
      if (
        libraryOpen &&
        port.libraryOpen() &&
        !xrBlocked() &&
        new URLSearchParams(location.search).get("deferHiddenMeshes") === "1"
      ) {
        openingView = port.stage();
      }
      await recovery?.settle();
      if (file.size > MAX_PROJECT_BYTES)
        throw new Error("Project file exceeds the supported size limit.");
      const prepared = await prepareLibrary(
        { kind: "decode", data: buffer ?? (await file.arrayBuffer()) },
        signal,
        (completed, total) => progress(`Preparing project layers · ${completed}/${total}`),
      );
      const snapshot = prepared.snapshot;
      if (!snapshot) throw new Error("Project decoder returned no layers.");
      if (expectedProjectId && snapshot.id !== expectedProjectId)
        throw new Error("Recovery project identity does not match its record.");
      // The existing Boolean display mesh is rebuildable. Stop its background work and
      // reclaim its allocation while keeping the old project, sources and Undo intact.
      if (prepared.nativeBudget) releaseDisplayCache = await layers.composite.releaseForExport();
      if (!current()) throw new Error("Project open cancelled.");
      const memoryLimit = 256 * 1024 ** 2;
      const availableStagingBytes = () =>
        memoryLimit - layers.trackedBytes - layers.composite.trackedBytes;
      let stagingBudget = prepared.nativeBudget ? availableStagingBytes() : undefined;
      const assertStagingBytes = (bytes: number) => {
        if (stagingBudget === undefined || bytes <= stagingBudget) return;
        if (!restoreOldMeshes && bytes <= memoryLimit) {
          restoreOldMeshes = true;
          layers.releaseProjectDisplayMeshes();
          port.clearExport();
          stagingBudget = availableStagingBytes();
          if (bytes <= stagingBudget) return;
        }
        throw new Error(
          "Opening this project exceeds the editor memory budget. Try opening it from a fresh Pliant tab.",
        );
      };
      if (prepared.nativeBudget)
        assertStagingBytes(
          snapshot.layers.reduce(
            (sum, layer) =>
              sum +
              2 * (layer.values?.byteLength ?? 0) +
              (layer.adaptive?.words.byteLength ?? 0) +
              (layer.sparse?.pages.size ?? 0) * SDF_PAGE_MEMORY,
            0,
          ),
        );
      const project = hydrateProject(snapshot);
      if (libraryOpen) project.name = file.name.replace(/\.form$/i, "");
      candidate = new IndependentLayers(project, new LayerDisplayPreferences(), true);
      const checkStaging = () => {
        if (!current()) throw new Error("Project open cancelled.");
        if (candidate && prepared.nativeBudget)
          assertStagingBytes(candidate.trackedBytes + candidate.composite.trackedBytes);
      };
      checkStaging();
      progress("Rebuilding viewport meshes…");
      const plan = openMeshPlan(project);
      await rebuildProjectMeshes(candidate, checkStaging, plan.required, assertStagingBytes);
      checkStaging();
      if (openingView && (plan.hidden.length || candidate.display.assemblyPreview)) {
        progress("Source preview · Right-drag to orbit while the project opens");
        openingView.preview(candidate);
        openingView.render();
      }
      await rebuildProjectMeshes(candidate, checkStaging, plan.hidden, assertStagingBytes);
      checkStaging();
      // Two evaluated rail assemblies need more than the open budget. Keep
      // both source projects, but only one reconstructible assembly preview.
      if (
        prepared.nativeBudget &&
        candidate.display.assemblyPreview &&
        layers.assemblyPreviewActive
      ) {
        restoreOldAssembly = true;
        layers.clearAssemblyPreview();
        layers.syncPresentation();
        stagingBudget = availableStagingBytes();
      }
      candidate.viewMode = project.layerStack.layers.some((l) => l.visible && l.adaptive)
        ? "separate"
        : project.layerStack.layers.some((l) => l.detail && l.visible)
          ? "boolean"
          : layers.viewMode;
      try {
        await restoreAssemblyPreview(candidate, signal, stagingBudget);
      } catch (error) {
        if (signal.aborted) throw error;
        previewWarning = ` Assembly preview could not be rebuilt: ${message(error)} Use Assembly → Show assembly preview to retry.`;
      }
      checkStaging();

      // The editor now owns the candidate. Release staging responsibility before
      // updating controls, which can invoke other editor callbacks.
      port.adopt(candidate);
      candidate = undefined;
      restoreOldMeshes = restoreOldAssembly = false;
      port.refreshProject();
      ui.projectMessage(
        `Opened ${file.name}: ${project.layerStack.layers.length} independent layers. History starts fresh.`,
      );
      ui.status(previewWarning ? "Project opened · review assembly preview" : "Project opened");
      if (previewWarning) ui.projectMessage(`Project opened.${previewWarning}`, true);
      recovery?.replaceProject();
      if (!libraryOpen) projectBrowser.adopted(null, project.name);
      return true;
    } catch (error) {
      ui.projectMessage(`Open failed: ${message(error)} Current project kept.`, true);
      if (libraryOpen) throw error;
      return false;
    } finally {
      openingView?.dispose();
      openingView = undefined;
      candidate?.dispose();
      releaseDisplayCache?.();
      if (restoreOldMeshes || restoreOldAssembly) {
        progress("Restoring the current project view…");
        try {
          if (restoreOldMeshes) await rebuildProjectMeshes(layers, () => {});
          if (oldAssemblyPreview) await previewAssembly(layers, undefined, undefined, true);
        } catch (error) {
          ui.status(`Current project kept. View rebuild failed: ${message(error)}`);
        }
      }
      finish();
      port.busy = false;
      refresh();
      ui.projectBusy(false);
      projectFile.value = "";
    }
  }
  projectFile.addEventListener("change", () => {
    const file = projectFile.files?.[0];
    projectFile.value = "";
    if (!file || port.busy || projectLoadAbort) return;
    void port.browser.run(async () => {
      const projectBrowser = port.browser;
      if (file.size > MAX_PROJECT_BYTES)
        throw new Error("Project file exceeds the supported size limit.");
      const { signal, progress, finish } = projectLoadFeedback("import");
      try {
        const prepared = await prepareLibrary(
          {
            kind: "import",
            data: await file.arrayBuffer(),
            name: file.name.replace(/\.form$/i, "").slice(0, 80) || "Imported project",
          },
          signal,
          (completed, total) => progress(`Preparing project layers · ${completed}/${total}`),
        );
        if (!prepared.record) throw new Error("Project import returned no library record.");
        await projectBrowser.store.put(prepared.record, prepared.data, null, signal);
        projectBrowser.selected = prepared.record.id;
        await projectBrowser.refresh();
        projectBrowser.status =
          "Imported into this browser. Select Open when ready; current edits are kept.";
        showProjectBrowser();
      } finally {
        finish();
      }
    });
  });

  return {
    open: openProjectFile,
    get pending() {
      return !!projectLoadAbort;
    },
    cancel() {
      projectLoadAbort?.abort();
    },
    render() {
      openingView?.render();
    },
  };
}
