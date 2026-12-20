import type { ProjectBrowser } from "./project-browser";
import type { ProjectHandle } from "./project-files";
import {
  type Attachment,
  type Directory,
  grant,
  listFiles,
  safeStem,
  saveAttachments,
  versions,
} from "./project-folders";
import { recentFiles, updateRecents } from "./recent-files";
import type { ReferenceImage } from "./reference-images";
import "./project-workspace.css";

type Picker = Window & {
  showDirectoryPicker?(options: { mode: "readwrite" }): Promise<Directory>;
};
type Port = {
  ready(): boolean;
  open(file: File, handle?: ProjectHandle, directory?: Directory): Promise<void>;
  restore(file: File): Promise<boolean>;
  saved(): Promise<void>;
  notify(text: string, error?: boolean): void;
  references(): readonly ReferenceImage[];
};

const host: Picker = window;
const pick = () => host.showDirectoryPicker!({ mode: "readwrite" });

export function projectWorkspace(browser: ProjectBrowser, port: Port) {
  const dialog = document.createElement("dialog");
  dialog.id = "project-workspace";
  dialog.setAttribute("aria-labelledby", "workspace-title");
  dialog.innerHTML = `
    <form method="dialog"><h2 id="workspace-title">Projects</h2><button autofocus>Close</button></form>
    <section id="folder-actions">
      <h3>Project folder</h3>
      <p id="folder-current"></p>
      <div class="workspace-actions"><button id="open-folder">Open folder…</button>
      <button id="show-versions">View versions</button><button id="copy-assets">Copy preview &amp; references</button></div>
      <div class="workspace-actions"><label><input id="folder-name" maxlength="60" aria-label="New project file name" autocomplete="off">.form</label>
      <button id="save-folder">Save in folder…</button></div>
      <p>Each save keeps the previous file in Versions. Use a new name to create a separate project.</p>
      <div id="folder-files"></div>
    </section>
    <p id="no-folder">For project folders, use a browser with directory access. You can still use the Library and download portable copies.</p>
    <section><div class="workspace-actions"><h3>Recent files</h3><button id="clear-recent">Clear list</button></div><div id="recent-files"></div></section>
    <section><h3>Browser storage</h3><p id="storage-health"></p><button id="storage-protect">Request persistent storage</button></section>
    <p role="status" id="workspace-status"></p>`;
  document.body.append(dialog);
  const el = (id: string) => dialog.querySelector<HTMLElement>("#" + id)!;
  const filename = dialog.querySelector<HTMLInputElement>("#folder-name")!;
  const list = el("folder-files");
  const recent = el("recent-files");
  const status = el("workspace-status");
  el("folder-actions").hidden = !host.showDirectoryPicker;
  el("no-folder").hidden = !!host.showDirectoryPicker;

  let running = false;
  async function run(task: () => Promise<void>) {
    if (running) return;
    running = true;
    status.textContent = "";
    try {
      await task();
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      const message =
        error instanceof Error ? error.message : "File access unavailable. Try opening from disk.";
      if (dialog.open) status.textContent = message;
      else port.notify(message, true);
    } finally {
      running = false;
    }
  }
  const action = (name: string, task: () => Promise<void>) => {
    const button = document.createElement("button");
    button.textContent = name;
    button.onclick = () => void run(task);
    return button;
  };
  function ready() {
    if (!dialog.open) return false;
    dialog.close();
    if (port.ready()) return true;
    port.notify("Finish the current edit first.", true);
    return false;
  }
  function open(handle: ProjectHandle, directory?: Directory, copy = false) {
    const label = copy
      ? "Open copy · " + handle.name
      : (directory ? directory.name + " / " : "") + handle.name;
    return action(label, async () => {
      await grant(directory ?? handle, "read");
      const file = await handle.getFile();
      if (!ready()) return;
      if (copy) {
        if (await port.restore(file))
          port.notify("Version opened as an independent copy. Save As to keep it.");
      } else await port.open(file, handle, directory);
    });
  }
  async function refreshRecent() {
    try {
      const files = await recentFiles();
      el("clear-recent").hidden = !files.length;
      recent.replaceChildren(...files.map((f) => open(f.handle, f.directory)));
      if (!files.length)
        recent.textContent = "Files opened or saved with disk access will appear here.";
    } catch {
      recent.textContent = "Recent files unavailable in this browser.";
      el("clear-recent").hidden = true;
    }
  }
  async function storage() {
    const info = el("storage-health");
    const manager = navigator.storage;
    const persistent = await manager?.persisted?.().catch(() => false);
    el("storage-protect").hidden = !!persistent || !manager?.persist;
    const { usage, quota } =
      (await manager?.estimate?.().catch(() => ({}) as StorageEstimate)) ?? {};
    const label =
      usage !== undefined && quota
        ? Math.round(usage / 1048576) + " of " + Math.round(quota / 1048576) + " MiB used. "
        : "";
    info.textContent =
      label +
      (persistent
        ? "Persistent storage granted. "
        : "The browser may clear local saves under storage pressure. ") +
      "Keep portable backups.";
  }
  el("storage-protect").onclick = () =>
    void run(async () => {
      status.textContent = (await navigator.storage.persist())
        ? "Local storage protected from automatic eviction."
        : "Permission was not granted. Keep backups on disk.";
      await storage();
    });
  el("clear-recent").onclick = () =>
    void run(async () => {
      await updateRecents();
      await refreshRecent();
    });
  el("open-folder").onclick = () =>
    void run(async () => {
      const directory = await pick();
      const files = await listFiles(directory, (n) => /\.form$/i.test(n));
      list.replaceChildren(...files.map((f) => open(f, directory)));
      if (!files.length) list.textContent = "No .form projects in " + directory.name + ".";
    });
  el("show-versions").onclick = () =>
    void run(async () => {
      const file = browser.file;
      if (!file?.directory) return;
      await grant(file.directory, "read");
      const history = await versions(file.directory, file.name);
      list.replaceChildren(...history.map((f) => open(f, undefined, true)));
      if (!history.length) list.textContent = "No previous versions yet.";
    });
  el("save-folder").onclick = () =>
    void run(async () => {
      const name = safeStem(filename.value.replace(/\.form$/i, "")) + ".form";
      const directory = await pick();
      if (!ready()) return;
      if (await browser.saveToFile(undefined, { name, directory })) await port.saved();
      else port.notify(browser.status, browser.error);
    });
  el("copy-assets").onclick = () =>
    void run(async () => {
      const file = browser.file;
      if (!file?.directory) return;
      await grant(file.directory, "readwrite");
      const key = browser.port.key();
      const current = () => browser.file === file && key === browser.port.key() && dialog.open;
      const refs = port.references().map(({ name, bytes, mime }) => ({
        name:
          safeStem(name.replace(/\.(png|jpe?g|stl)$/i, "")) +
          "." +
          (mime === "model/stl" ? "stl" : mime === "image/png" ? "png" : "jpg"),
        data: new Blob([new Uint8Array(bytes)], { type: mime }),
      }));
      const image = await browser.port.thumbnail?.();
      if (refs.length) await saveAttachments(file.directory, "References", refs, current);
      if (image) {
        const data = await (await fetch(image)).blob();
        await saveAttachments(
          file.directory,
          "Previews",
          [{ name: file.name.slice(0, -5) + "." + data.type.split("/")[1], data }],
          current,
        );
      }
      status.textContent =
        refs.length +
        (refs.length === 1 ? " reference file copied. " : " reference files copied. ") +
        (image ? "Preview saved." : "Preview unavailable.");
    });

  return {
    show() {
      if (!port.ready()) return;
      const file = browser.file;
      el("folder-current").textContent = file?.directory
        ? file.directory.name + " / " + file.name
        : "Open a project from a folder or save the current project in one.";
      el("show-versions").hidden = el("copy-assets").hidden = !file?.directory;
      filename.value = safeStem((file?.name ?? browser.name).replace(/\.form$/i, ""));
      list.replaceChildren();
      status.textContent = "";
      dialog.showModal();
      void refreshRecent();
      void storage();
    },
    dispose() {
      dialog.remove();
    },
  };
}

// Reuse exactly the inspected, validated export. No second mesh pass and no
// automatic writes to a slicer's watched directory.
export function folderExport(
  parent: Element,
  directory: Directory | undefined,
  files: Attachment[],
  current: () => boolean,
  report: (text: string, error?: boolean) => void,
) {
  if (!host.showDirectoryPicker && !directory) return;
  const button = document.createElement("button");
  button.className = "save-export-folder";
  button.textContent = directory ? "Save in Exports" : "Save to folder…";
  button.title = directory
    ? "Save in " + directory.name + "/Exports"
    : "Choose a folder for your slicer";
  parent.append(button);
  button.onclick = async () => {
    if (!current()) return report("Source changed. Prepare the export again.", true);
    button.disabled = true;
    try {
      const target = directory ?? (await pick());
      const names = await saveAttachments(target, directory ? "Exports" : null, files, current);
      report(
        "Saved " + names.join(", ") + " in " + target.name + (directory ? "/Exports" : "") + ".",
      );
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError"))
        report(error instanceof Error ? error.message : String(error), true);
    } finally {
      button.disabled = false;
    }
  };
}
