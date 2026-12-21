import type { ProjectBrowser } from "./project-browser";
import {
  assertProjectName,
  type ProjectHandle,
  projectFile,
  suggestedProjectName,
} from "./project-files";
import type { Directory } from "./project-folders";
import { projectWorkspace } from "./project-workspace";
import { updateRecents } from "./recent-files";
import type { ReferenceImage } from "./reference-images";

const types = [
  { description: "Pliant Sculpt project", accept: { "application/x-centra-sculpt": [".form"] } },
];
type FileWindow = Window & {
  showOpenFilePicker?(options: { types: typeof types; multiple: false }): Promise<ProjectHandle[]>;
  showSaveFilePicker?(options: {
    types: typeof types;
    suggestedName: string;
    excludeAcceptAllOption: true;
  }): Promise<ProjectHandle>;
  launchQueue?: { setConsumer(callback: (params: { files: ProjectHandle[] }) => void): void };
};
type FileItem = DataTransferItem & {
  getAsFileSystemHandle?(): Promise<FileSystemHandle | null>;
};
type Port = {
  ready: () => boolean;
  startup: Promise<unknown>;
  open: (file: File) => Promise<boolean>;
  importReference: (file: File) => Promise<boolean>;
  importShapes: (file: File) => void;
  references: () => readonly ReferenceImage[];
  notify: (message: string, error?: boolean) => void;
};

export function desktopFiles(browser: ProjectBrowser, port: Port) {
  const host: FileWindow = window;
  const copy = document.querySelector<HTMLDialogElement>("#file-copy")!;
  const copyName = copy.querySelector("input")!;
  const fallback = document.createElement("input");
  fallback.type = "file";
  fallback.accept = ".form";
  const dropHint = document.createElement("div");
  dropHint.id = "project-drop";
  dropHint.setAttribute("role", "status");
  dropHint.textContent = "Drop a .form project, STL, PNG, JPEG or .cshapes backup";
  dropHint.hidden = true;
  document.body.append(dropHint);
  const controller = new AbortController();
  const { signal } = controller;
  const available = () => {
    if (!browser.busy && port.ready()) return true;
    port.notify("Finish the current action before opening or saving a file.", true);
    return false;
  };
  copy.addEventListener(
    "close",
    async () => {
      if (copy.returnValue !== "save" || !available()) return;
      const name = suggestedProjectName(copyName.value).slice(0, -5);
      await browser.run(() => browser.downloadCopy(name));
      port.notify(browser.status, browser.error);
    },
    { signal },
  );
  const report = (e: unknown) => {
    if (e instanceof DOMException && e.name === "AbortError") return;
    port.notify(e instanceof Error ? e.message : String(e), true);
  };
  const saved = async () => {
    const file = browser.file;
    port.notify(browser.status, browser.error);
    if (file?.handle && !browser.error)
      await updateRecents(file).catch(() => port.notify("File ready. Recent list unavailable."));
  };
  let opening = false;
  async function open(
    source: () => Promise<{ file: File; handle?: ProjectHandle; directory?: Directory }>,
  ) {
    if (opening || !available()) return;
    opening = true;
    try {
      const { file, handle, directory } = await source();
      if (signal.aborted || !available()) return;
      if (/\.(stl|png|jpe?g)$/i.test(file.name)) {
        const imported = await port.importReference(file);
        port.notify(
          imported
            ? "Reference added · " + file.name
            : "Import failed. See References for details.",
          !imported,
        );
        return;
      }
      if (/\.cshapes$/i.test(file.name)) return port.importShapes(file);
      assertProjectName(file.name);
      if (await port.open(file)) {
        browser.file = { ...projectFile(file, browser.port.key(), handle), directory };
        browser.status = "Opened " + file.name;
        browser.error = false;
        browser.port.changed();
        if (handle) void saved();
        else port.notify(browser.status + " · Save As to keep a copy.");
      }
    } catch (error) {
      report(error);
    } finally {
      opening = false;
    }
  }
  const workspace = projectWorkspace(browser, {
    ...port,
    ready: () => !opening && available(),
    saved,
    restore: port.open,
    open: (file, handle, directory) => open(async () => ({ file, handle, directory })),
  });
  const read = async (handles: ProjectHandle[]) => {
    if (handles.length !== 1 || handles[0].kind !== "file")
      throw new Error("Open one file at a time.");
    const handle = handles[0];
    return { file: await handle.getFile(), handle };
  };
  fallback.onchange = () => {
    const file = fallback.files?.[0];
    fallback.value = "";
    if (file) void open(async () => ({ file }));
  };
  // The OS can dispatch a launch before IndexedDB and the scene are ready.
  host.launchQueue?.setConsumer(({ files }) => {
    if (!files?.length) return;
    void port.startup
      .then(() => {
        if (!signal.aborted) return open(() => read(files));
      })
      .catch(report);
  });

  const dragging = (e: DragEvent) =>
    !(e.target instanceof HTMLInputElement && e.target.type === "file" && !e.target.disabled) &&
    e.dataTransfer?.types.includes("Files");
  const drag = (e: DragEvent) => {
    if (!dragging(e)) return;
    e.preventDefault();
    e.dataTransfer!.dropEffect = "copy";
    dropHint.hidden = false;
  };
  const hide = () => {
    dropHint.hidden = true;
  };
  const capture = { signal, capture: true };
  window.addEventListener("dragenter", drag, capture);
  window.addEventListener("dragover", drag, capture);
  window.addEventListener(
    "dragleave",
    (e) => {
      if (!e.relatedTarget) hide();
    },
    capture,
  );
  window.addEventListener("dragend", hide, capture);
  window.addEventListener("blur", hide, { signal });
  window.addEventListener(
    "drop",
    (e) => {
      hide();
      if (!dragging(e)) return;
      e.preventDefault();
      e.stopPropagation();
      const transfer = e.dataTransfer!;
      const items = [...transfer.items].filter((item) => item.kind === "file");
      const file = transfer.files[0];
      if (!file || transfer.files.length !== 1 || items.length > 1) {
        port.notify("Drop one file at a time.", true);
        return;
      }
      // Both getters require the synchronous drop event. Some browsers only
      // provide a read-only File, so keep that path independent of handles.
      void open(async () => {
        const item: FileItem | undefined = items[0];
        const handle = await item?.getAsFileSystemHandle?.().catch(() => null);
        if (handle?.kind === "directory")
          throw new Error("Choose a single .form project inside the folder.");
        return handle?.kind === "file" ? read([handle as ProjectHandle]) : { file };
      });
    },
    capture,
  );

  return {
    workspace: workspace.show,
    open() {
      if (host.showOpenFilePicker)
        void open(async () => read(await host.showOpenFilePicker!({ types, multiple: false })));
      else if (available()) fallback.click();
    },
    async save(asNew = false) {
      if (opening || !available()) return;
      const pick = asNew || !browser.file?.handle?.createWritable;
      if (pick && !host.showSaveFilePicker) {
        copy.returnValue = "";
        copyName.value = suggestedProjectName(browser.file?.name ?? browser.name).slice(0, -5);
        copy.showModal();
        copyName.select();
        return;
      }
      const committed = await browser.saveToFile(
        pick
          ? (suggestedName) =>
              host.showSaveFilePicker!({ types, suggestedName, excludeAcceptAllOption: true })
          : undefined,
      );
      if (committed) await saved();
      else port.notify(browser.status, browser.error);
    },
    dispose() {
      workspace.dispose();
      controller.abort();
      dropHint.remove();
    },
  };
}
