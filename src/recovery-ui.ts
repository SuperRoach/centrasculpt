import { requiredElement } from "./dom";
import type { IndependentLayers } from "./independent-layers";
import type { ProjectBrowser } from "./project-browser";
import { checksum } from "./project-snapshot";
import type { OpenRequest } from "./project-workflow";
import type { RecoveryController } from "./recovery";
import { SAVE_LABELS, saveState } from "./save-status";
import type { createUI } from "./ui";

interface RecoveryUIPort {
  readonly layers: IndependentLayers;
  readonly busy: boolean;
  ui: Pick<ReturnType<typeof createUI>, "modalOpen" | "projectMessage" | "toast">;
  projectBrowser: ProjectBrowser;
  recoveryKey(): string;
  openProjectFile(file: File, request: OpenRequest): Promise<boolean>;
  xrBlocked(): boolean;
  entryLabel(): string | null;
  enter(): void;
  booleanPreview(): boolean;
  message(error: unknown): string;
}

/** The inline controls and XR entry dialog share the same checkpoint selection and restore guard. */
export function mountRecoveryUI(recovery: RecoveryController, port: RecoveryUIPort) {
  const { ui, projectBrowser, recoveryKey, openProjectFile, xrBlocked, message } = port;
  const saveButton = requiredElement<HTMLButtonElement>("#header-save");
  const recoveryPanel = requiredElement("#recovery-slot");
  recoveryPanel.innerHTML = `
  <section class="recovery-panel">
    <label><input id="autosave-enabled" type="checkbox" checked> LOCAL AUTOSAVE · RECOVERY ONLY</label>
    <p id="recovery-status" role="status">Checking local recovery…</p>
    <details id="recovery-available" hidden>
      <summary>Recovery checkpoints <span id="recovery-info" tabindex="0" role="img" aria-label="Recovery status">ⓘ</span></summary>
      <button id="keep-recovery" type="button" hidden title="Keep these drafts in this browser and continue working on the open project">Keep drafts and continue</button>
      <select id="recovery-selection" aria-label="Recovery checkpoint" title="Restore replaces the current open project. Save current work first. Manual files are never overwritten. Undo history starts fresh." aria-description="Restore replaces the current open project. Save current work first. Manual files are never overwritten. Undo history starts fresh."></select>
      <div class="recovery-actions">
        <button id="discard-recovery" type="button" aria-label="Discard selected checkpoint" title="Discard selected checkpoint"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 3v6m4-6v6"/></svg></button>
        <button id="restore-recovery" type="button" aria-label="Restore selected checkpoint" title="Restore selected checkpoint"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10a8 8 0 1 1 2 7M4 10V4m0 6h6m2-2v5l3 2"/></svg></button>
      </div>
      <div id="recovery-confirm" hidden>
        <p id="recovery-confirm-text"></p>
        <div hidden><label><input id="discard-all-recovery" type="checkbox"> Discard all checkpoints, including kept drafts</label></div>
        <div class="recovery-confirm-actions"><button id="confirm-recovery">Confirm</button><button id="cancel-recovery-action">Cancel</button></div>
      </div>
    </details>
  </section>`;
  const recoveryStatus = requiredElement("#recovery-status"),
    recoveryAvailable = requiredElement<HTMLDetailsElement>("#recovery-available"),
    recoverySelect = requiredElement<HTMLSelectElement>("#recovery-selection"),
    keepRecovery = requiredElement<HTMLButtonElement>("#keep-recovery"),
    discardAll = requiredElement<HTMLInputElement>("#discard-all-recovery"),
    autosaveEnabled = requiredElement<HTMLInputElement>("#autosave-enabled"),
    recoveryConfirm = requiredElement("#recovery-confirm");
  const discardGroup = requiredElement("#recovery-confirm > div");
  const fileLabel = requiredElement("#project-file-name");
  const saveStatus = requiredElement("#header-save-status");
  const info = requiredElement("#recovery-info");
  const confirmButton = requiredElement<HTMLButtonElement>("#confirm-recovery");
  const actionButtons = [
    keepRecovery,
    requiredElement<HTMLButtonElement>("#restore-recovery"),
    requiredElement<HTMLButtonElement>("#discard-recovery"),
    confirmButton,
  ];
  let recoveryAction: "restore" | "discard" | null = null,
    recoveryListKey = "",
    recoveryChoice = "",
    recoveryWasBlocked = false,
    restoringRecovery = false;
  function updateSaveIndicator(): void {
    const button = saveButton;
    const key = recoveryKey(),
      file = projectBrowser.file,
      onDisk = file?.key === key,
      recoveryWarning = !onDisk && projectBrowser.savedKey !== key ? recovery.warning : undefined;
    const state = saveState({
      key,
      manualKey: onDisk ? key : projectBrowser.savedKey,
      autosaveKey: recovery.hasCheckpoint(port.layers.project.id, key) ? key : undefined,
      saving: projectBrowser.saving || !!recovery.active,
      editing: !port.layers.recoveryReady,
      error: projectBrowser.error || !!recoveryWarning,
      recoveryPending: !!recovery.blocked,
    });
    button.disabled =
      port.busy || projectBrowser.busy || xrBlocked() || ui.modalOpen || !port.layers.recoveryReady;
    const label = state === "saved" && onDisk ? "Saved to " + file.name : SAVE_LABELS[state];
    const destination = file
      ? file.handle
        ? "Save to " + file.name
        : "Save a file copy"
      : "Save in browser";
    const title = `${label}${projectBrowser.error ? " · " + projectBrowser.status : recoveryWarning ? " · " + recoveryWarning : ""} · ${destination} · Hold to download .form`;
    const activeName = file?.directory
      ? file.directory.name + " / " + file.name
      : (file?.name ?? "");
    if (fileLabel.textContent !== activeName) {
      fileLabel.textContent = activeName;
      fileLabel.title = activeName;
      document.title = file ? file.name + " — Pliant" : "Pliant";
    }
    if (button.dataset.state !== state || button.title !== title) {
      button.dataset.state = state;
      button.dataset.label = {
        saved: onDisk ? "Saved to file" : "Saved in browser",
        autosaved: "Recovery saved",
        unsaved: "Unsaved changes",
        saving: "Saving…",
        error: "Check save",
        recovery: "Recovery available",
      }[state];
      saveStatus.textContent = label;
    }
    if (button.title !== title) {
      button.title = title;
      button.setAttribute("aria-label", `${destination} — ${label}`);
    }
  }
  function updateRecoveryUI(): void {
    updateSaveIndicator();
    const status = recovery.status();
    const detailStatus = document.getElementById("patch-recovery");
    if (detailStatus) detailStatus.textContent = status;
    if (recoveryStatus.textContent !== status) recoveryStatus.textContent = status;
    recoveryStatus.title = recovery.lastSuccess
      ? `Last local save: ${new Date(recovery.lastSuccess).toLocaleString()}`
      : "";
    recoveryStatus.hidden =
      !recovery.warning &&
      (recovery.blocked ||
        [
          "Autosave off · manual saves are separate.",
          "Autosave on · waiting for completed edits and an idle pause.",
        ].includes(status));
    info.title = status;
    info.setAttribute("aria-label", status);
    autosaveEnabled.checked = recovery.enabled;
    autosaveEnabled.disabled = !recovery.initialized || xrBlocked();
    const key = JSON.stringify(recovery.records.map((r) => [r.id, r.createdAt, r.kept]));
    if (key !== recoveryListKey) {
      const selected = recoverySelect.value;
      recoveryListKey = key;
      recoverySelect.replaceChildren(
        ...recovery.records.map(
          (r) =>
            new Option(
              `${r.kept ? "Kept · " : ""}${r.projectName} · ${recoveryDateLabel(r.createdAt)} · ${(r.bytes / 1048576).toFixed(1)} MiB`,
              r.id,
            ),
        ),
      );
      if (recovery.records.some((r) => r.id === selected)) recoverySelect.value = selected;
    }
    recoveryAvailable.hidden = !recovery.records.length;
    keepRecovery.hidden = !recovery.blocked;
    if (recoveryWasBlocked !== recovery.blocked) {
      recoveryAvailable.open = recovery.blocked;
      recoveryWasBlocked = recovery.blocked;
    }
    recoverySelect.disabled = !!recoveryAction || restoringRecovery;
    const busy = port.busy || restoringRecovery || xrBlocked() || !port.layers.recoveryReady;
    for (const button of actionButtons)
      button.disabled = busy || (!!recoveryAction && button !== confirmButton);
  }
  function recoveryDateLabel(timestamp: number): string {
    const date = new Date(timestamp),
      now = new Date(),
      today = new Date(now.getFullYear(), now.getMonth(), now.getDate()),
      checkpointDay = new Date(date.getFullYear(), date.getMonth(), date.getDate()),
      daysAgo = Math.round((today.getTime() - checkpointDay.getTime()) / 86400000),
      time = date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    if (daysAgo === 0) return `Today · ${time}`;
    if (daysAgo === 1) return `Yesterday · ${time}`;
    if (daysAgo > 1 && daysAgo < 7)
      return `${date.toLocaleDateString(undefined, { weekday: "long" })} · ${time}`;
    return `${date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })} · ${time}`;
  }
  autosaveEnabled.addEventListener(
    "change",
    () => void recovery.setEnabled(autosaveEnabled.checked),
  );
  for (const action of ["restore", "discard"] as const)
    requiredElement(`#${action}-recovery`).addEventListener("click", () => {
      recovery.cancelJob();
      recoveryAction = action;
      recoveryChoice = recoverySelect.value;
      discardAll.checked = false;
      discardGroup.hidden = action !== "discard" || recovery.records.length < 2;
      recoveryConfirm.hidden = false;
      requiredElement("#recovery-confirm-text").textContent =
        action === "restore"
          ? "Replace the currently open project with this checkpoint?"
          : "Permanently discard this checkpoint? Your open project and manual files stay safe.";
      updateRecoveryUI();
    });
  requiredElement("#cancel-recovery-action").addEventListener("click", () => {
    recoveryAction = null;
    recoveryConfirm.hidden = true;
    updateRecoveryUI();
  });
  async function restoreCheckpoint(choice: string): Promise<boolean> {
    const source = port.layers,
      key = port.layers.recoveryKey();
    restoringRecovery = true;
    try {
      const { record, data } = await recovery.store.read(choice);
      if (
        port.layers !== source ||
        port.layers.recoveryKey() !== key ||
        port.busy ||
        xrBlocked() ||
        !port.layers.recoveryReady
      )
        throw new Error("Recovery restore cancelled: current project changed. Current work kept.");
      if (checksum(data) !== record.checksum)
        throw new Error("Recovery checksum failed; checkpoint kept for inspection/discard.");
      const opened = await openProjectFile(
        new File([], `Recovery ${record.projectName}.form`),

        { source: "recovery", data, projectId: record.projectId },
      );
      if (!opened)
        throw new Error(
          "Could not restore checkpoint. Current project kept; review the project message.",
        );
      recovery.restored(record);
      ui.projectMessage(
        "Recovery restored. Geometry, layers and tool preferences kept; Undo starts fresh. Save a manual project when ready.",
      );
      return true;
    } finally {
      restoringRecovery = false;
      updateRecoveryUI();
    }
  }
  async function applyRecoveryChoice(action: "keep" | "restore" | "discard") {
    if (port.busy || restoringRecovery || xrBlocked() || !port.layers.recoveryReady) return;
    recoveryAction = null;
    recoveryConfirm.hidden = true;
    restoringRecovery = true;
    updateRecoveryUI();
    try {
      if (action === "discard")
        await recovery.discard(discardAll.checked ? undefined : recoveryChoice);
      else if (action === "restore") await restoreCheckpoint(recoveryChoice);
      else {
        await recovery.keepDrafts();
        ui.toast("Drafts kept in Recovery checkpoints.");
      }
    } catch (error) {
      recovery.warning = message(error);
    } finally {
      restoringRecovery = false;
      updateRecoveryUI();
    }
  }
  keepRecovery.addEventListener("click", () => void applyRecoveryChoice("keep"));
  confirmButton.addEventListener("click", () => {
    if (recoveryAction) void applyRecoveryChoice(recoveryAction);
  });
  // Recovery choices run before XR entry; a later Enter click supplies a fresh browser gesture.
  const entryRecoveryDialog = document.createElement("dialog");
  entryRecoveryDialog.id = "entry-recovery-dialog";
  entryRecoveryDialog.setAttribute("aria-labelledby", "entry-recovery-title");
  entryRecoveryDialog.innerHTML = `
  <form>
    <h2 id="entry-recovery-title">Pick up where you left off?</h2>
    <p class="recovery-intro">Continue with your open project or restore a saved sculpture.</p>
    <label for="entry-recovery-choice">Saved sculpture</label>
    <select id="entry-recovery-choice"></select>
    <div class="dialog-actions">
      <button class="recovery-primary" value="keep" autofocus>Keep drafts and continue</button>
      <button class="recovery-secondary" value="restore">Restore</button>
      <button class="recovery-cancel" value="cancel">Cancel</button>
    </div>
    <details class="recovery-entry-details">
      <summary>What happens to my work?</summary>
      <p>Keep drafts leaves your project open and resumes autosave. Your drafts stay in Recovery checkpoints in this browser until you discard them.</p>
      <p>Restore replaces the open project and starts fresh Undo history. Save any current work first.</p>
      <p>Discard permanently deletes all local checkpoints, including kept drafts. Your open project and manual files stay safe.</p>
      <button class="recovery-secondary" value="discard">Discard and continue</button>
    </details>
    <p id="entry-recovery-status" role="status"></p>
    <button type="button" id="entry-recovery-enter" hidden>Enter VR</button>
  </form>`;
  document.body.append(entryRecoveryDialog);
  let resumeEntry: (() => void) | undefined;
  function showEntryRecovery(resume?: () => void, label = "Use camera"): void {
    if (
      !recovery.blocked ||
      !recovery.enabled ||
      restoringRecovery ||
      port.busy ||
      ui.modalOpen ||
      !port.layers.recoveryReady
    )
      return;
    recovery.cancelJob();
    // A pending inline choice must not keep autosave paused after this dialog closes.
    recoveryAction = null;
    recoveryConfirm.hidden = true;
    updateRecoveryUI();
    resumeEntry = resume;
    entryRecoveryEnter.textContent = resume ? label : port.entryLabel();
    const select = requiredElement<HTMLSelectElement>("select", entryRecoveryDialog);
    select.replaceChildren(
      ...recovery.records.map(
        (r) =>
          new Option(
            `${r.kept ? "Kept · " : ""}${r.projectName} · ${recoveryDateLabel(r.createdAt)}`,
            r.id,
          ),
      ),
    );
    select.value = recoverySelect.value;
    const details = requiredElement<HTMLDetailsElement>("details", entryRecoveryDialog);
    details.open = false;
    details.hidden = false;
    requiredElement<HTMLElement>(".dialog-actions", entryRecoveryDialog).hidden = false;
    entryRecoveryDialog
      .querySelectorAll<HTMLButtonElement | HTMLSelectElement>("button,select")
      .forEach((control) => {
        control.disabled = false;
      });
    entryRecoveryEnter.hidden = true;
    entryRecoveryStatus.textContent = "";
    entryRecoveryDialog.returnValue = "cancel";
    entryRecoveryDialog.showModal();
  }
  let entryRecoveryBusy = false;
  const entryRecoveryStatus = requiredElement("#entry-recovery-status"),
    entryRecoveryEnter = requiredElement<HTMLButtonElement>("#entry-recovery-enter");
  entryRecoveryDialog.addEventListener("cancel", (event) => {
    if (entryRecoveryBusy) event.preventDefault();
  });
  requiredElement<HTMLFormElement>("form", entryRecoveryDialog).addEventListener(
    "submit",
    (event) => {
      event.preventDefault();
      if (entryRecoveryBusy) return;
      const action = (event as SubmitEvent).submitter?.getAttribute("value");
      if (action === "cancel") {
        entryRecoveryDialog.close();
        return;
      }
      if (action !== "restore" && action !== "discard" && action !== "keep") return;
      void (async () => {
        entryRecoveryBusy = true;
        const controls = entryRecoveryDialog.querySelectorAll<
          HTMLButtonElement | HTMLSelectElement
        >("button,select");
        controls.forEach((control) => {
          control.disabled = true;
        });
        entryRecoveryStatus.textContent =
          action === "restore"
            ? "Restoring saved sculpture…"
            : action === "keep"
              ? "Keeping drafts…"
              : "Discarding recovery checkpoints…";
        try {
          if (!recovery.blocked || port.busy || xrBlocked() || !port.layers.recoveryReady)
            throw new Error("Finish the current edit, then try again.");
          if (action === "restore")
            await restoreCheckpoint(
              requiredElement<HTMLSelectElement>("select", entryRecoveryDialog).value,
            );
          else if (action === "keep") await recovery.keepDrafts();
          else await recovery.discard();
          if (port.booleanPreview()) {
            entryRecoveryStatus.textContent = "Preparing Boolean preview…";
            await port.layers.composite.flush();
          }
          entryRecoveryStatus.textContent =
            action === "restore"
              ? "Saved sculpture restored. Ready to continue."
              : action === "keep"
                ? "Drafts kept. Autosave has resumed for your open project."
                : "Recovery cleared. Your current sculpture is ready.";
          requiredElement<HTMLElement>(".dialog-actions", entryRecoveryDialog).hidden = true;
          requiredElement<HTMLDetailsElement>("details", entryRecoveryDialog).hidden = true;
          entryRecoveryEnter.hidden = false;
          entryRecoveryEnter.disabled = false;
          entryRecoveryEnter.focus();
        } catch (error) {
          entryRecoveryStatus.textContent = message(error);
          controls.forEach((control) => {
            control.disabled = false;
          });
        } finally {
          entryRecoveryBusy = false;
          updateRecoveryUI();
        }
      })();
    },
  );
  entryRecoveryEnter.addEventListener("click", () => {
    if (
      entryRecoveryBusy ||
      port.busy ||
      !port.layers.recoveryReady ||
      (recovery.blocked && recovery.enabled)
    )
      return;
    entryRecoveryDialog.close();
    if (resumeEntry) resumeEntry();
    else port.enter();
  });

  return {
    update: updateRecoveryUI,
    updateSaveIndicator,
    get restoring() {
      return restoringRecovery;
    },
    get pending() {
      return !!recoveryAction || restoringRecovery;
    },
    showEntryRecovery,
    showCheckpoints() {
      updateRecoveryUI();
      recoveryAvailable.open = true;
    },
  };
}
