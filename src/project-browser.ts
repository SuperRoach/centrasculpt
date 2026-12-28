import { NEW_CLAY_CONTENTS, type NewClayContents } from "./clay-volume";
import { newId } from "./layers";
import { describeNative, renameNative } from "./library-codec";
import { isCanonicalProjectVersion } from "./project";
import { type ProjectFile, type SavePicker, writeProjectFile } from "./project-files";
import type { FolderTarget } from "./project-folders";
import {
  libraryModifiedLabel,
  libraryName,
  type ProjectLibrary,
  type ProjectRecord,
} from "./project-library";
import type { MenuButton, MenuContent } from "./xr-menu-model";
export interface BrowserPort {
  key(): string;
  ready(): boolean;
  /** True only while the initial disposable starter scene is untouched. */
  pristine?(): boolean;
  encode(signal?: AbortSignal): Promise<ArrayBuffer>;
  open(data: ArrayBuffer, name: string): Promise<boolean>;
  saveSignal?(): AbortSignal;
  saved?(entryId: string): void;
  opened?(entryId: string): void;
  thumbnail?(): string | undefined | Promise<string | undefined>;
  create(resolution: number, contents: NewClayContents): Promise<ArrayBuffer>;
  handoff(action: "import" | "export", data?: ArrayBuffer, name?: string): Promise<void>;
  changed(): void;
}
/** Shared desktop / XR state machine. Library identity is independent of the native scene identity. */
export class ProjectBrowser {
  records: ProjectRecord[] = [];
  selected: string | null = null;
  current: ProjectRecord | null = null;
  name = "Untitled";
  savedKey = "";
  file?: ProjectFile;
  busy = false;
  saving = false;
  status = "Browser-local saves · separate from recovery and downloads";
  page = 0;
  error = false;
  form: "new" | "save-as" | "rename" | null = null;
  draft = "";
  resolution = 64;
  contents: NewClayContents = "sphere";
  private pending: (() => Promise<void>) | null = null;
  confirmation: "replace" | "delete" | null = null;
  private deleteTarget: ProjectRecord | null = null;
  constructor(
    readonly store: ProjectLibrary,
    readonly port: BrowserPort,
  ) {}
  get dirty() {
    const key = this.port.key();
    return this.savedKey !== key && this.file?.key !== key;
  }
  adopted(record: ProjectRecord | null, name: string, clean = false) {
    this.file = undefined;
    this.current = record;
    this.name = name;
    this.savedKey = clean ? this.port.key() : "";
    this.port.changed();
  }
  async saveToFile(choose?: SavePicker, folder?: FolderTarget) {
    let committed = false;
    await this.run(async () => {
      if (!this.port.ready()) throw new Error("Finish the current edit before saving.");
      const key = this.port.key();
      this.saving = true;
      this.port.changed();
      try {
        const saved = await writeProjectFile(
          this.file,
          choose,
          this.name,
          key,
          async () => renameNative(await this.port.encode(), this.name),
          () => this.port.ready() && this.port.key() === key,
          folder,
        );
        this.file = saved;
        committed = true;
        this.current = null;
        this.savedKey = "";
        this.status = "Saved to " + saved.name;
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          this.status = "Save cancelled.";
          return;
        }
        if (
          error instanceof DOMException &&
          ["NotAllowedError", "NotFoundError"].includes(error.name)
        )
          throw new Error("Cannot write to this file. Use Save As to choose another file.");
        throw error;
      } finally {
        this.saving = false;
      }
    });
    return committed;
  }
  async refresh() {
    this.records = await this.store.list();
    if (this.selected && !this.records.some((r) => r.id === this.selected)) this.selected = null;
    this.page = Math.min(this.page, Math.max(0, Math.ceil(this.records.length / 3) - 1));
    this.port.changed();
  }
  async run(action: () => Promise<void>) {
    if (this.busy) return;
    this.busy = true;
    this.error = false;
    this.port.changed();
    try {
      await action();
    } catch (e) {
      this.error = true;
      this.status = e instanceof Error ? e.message : String(e);
    } finally {
      this.busy = false;
      this.port.changed();
    }
  }
  lastSave?: { prepareMs: number; storeMs: number; thumbnailMs?: number; bytes: number };
  private async save(
    asNew = false,
    requestedName?: string,
    requestSignal?: AbortSignal,
    current?: () => boolean,
  ) {
    this.saving = true;
    try {
      this.port.changed();
      await this.saveEntry(asNew, requestedName, requestSignal, current);
    } finally {
      this.saving = false;
      this.port.changed();
    }
  }
  private async saveEntry(
    asNew: boolean,
    requestedName?: string,
    requestSignal?: AbortSignal,
    current?: () => boolean,
  ) {
    const started = performance.now();
    if (!this.port.ready()) throw new Error("Finish the current edit before saving.");
    const portSignal = this.port.saveSignal?.();
    const signal =
      portSignal && requestSignal
        ? AbortSignal.any([portSignal, requestSignal])
        : (portSignal ?? requestSignal);
    const key = this.port.key(),
      name = libraryName(requestedName ?? (asNew ? this.draft : this.name)),
      data = renameNative(await this.port.encode(signal), name, asNew);
    if (signal?.aborted || this.port.key() !== key || !this.port.ready() || (current && !current()))
      throw new Error("Save cancelled: current work changed. Previous save kept.");
    const record = describeNative(data, name);
    const legacy = Boolean(this.current && !isCanonicalProjectVersion(this.current.version));
    record.id = asNew || legacy || !this.current ? newId() : this.current.id;
    record.opened = Date.now();
    record.sourceVersion =
      this.current && !asNew ? this.current.sourceVersion : record.sourceVersion;
    if (!asNew && this.current?.thumbnail) record.thumbnail = this.current.thumbnail;
    const prepared = performance.now();
    const stored = await this.store.put(
      record,
      data,
      asNew || legacy ? null : (this.current?.revision ?? null),
      signal,
      asNew || legacy ? undefined : this.current?.writeToken,
      current,
    );
    this.lastSave = {
      prepareMs: prepared - started,
      storeMs: performance.now() - prepared,
      bytes: data.byteLength,
    };
    if (asNew) this.file = undefined;
    this.current = stored;
    this.name = name;
    this.savedKey = key;
    this.port.saved?.(stored.id);
    const preview = () => void this.updateThumbnail(stored, key);
    if (typeof requestIdleCallback === "function") requestIdleCallback(preview, { timeout: 1500 });
    else preview();
    this.status =
      legacy && !asNew
        ? `Saved as a v${record.version} Library entry. The legacy entry remains available.`
        : "Saved in this browser. Download a portable backup from project details.";
    await this.refresh();
  }
  /** Save only the active scene and its bound Library record, regardless of selection. */
  async saveCurrentForAgent(
    name: string | undefined,
    signal: AbortSignal,
    current?: () => boolean,
  ) {
    if (this.busy || !this.port.ready() || signal.aborted)
      throw new Error("Finish the current operation before saving.");
    await this.run(() => this.save(false, name, signal, current));
    if (this.error || !this.current) throw new Error(this.status);
    return {
      id: this.current.id,
      name: this.current.name,
      libraryRevision: this.current.revision,
      bytes: this.current.bytes,
    };
  }
  async exportCurrentForAgent(signal: AbortSignal, current?: () => boolean) {
    if (this.busy || !this.port.ready() || signal.aborted)
      throw new Error("Finish the current operation before exporting.");
    const name = this.name,
      key = this.port.key();
    let bytes = 0;
    await this.run(async () => {
      const data = renameNative(await this.port.encode(signal), name);
      if (
        signal.aborted ||
        this.port.key() !== key ||
        !this.port.ready() ||
        (current && !current())
      )
        throw new Error("Export cancelled: current work changed.");
      bytes = data.byteLength;
      await this.port.handoff("export", data, name);
    });
    if (this.error) throw new Error(this.status);
    return { filename: `${name}.form`, bytes, status: "download_requested" };
  }
  private async updateThumbnail(saved: ProjectRecord, key: string) {
    try {
      if (
        !this.port.thumbnail ||
        this.current?.writeToken !== saved.writeToken ||
        this.port.key() !== key ||
        !this.port.ready()
      )
        return;
      const started = performance.now(),
        timings = this.lastSave;
      const thumbnail = await this.port.thumbnail();
      if (timings) timings.thumbnailMs = performance.now() - started;
      if (!thumbnail || this.port.key() !== key || !this.port.ready()) return;
      if (!(await this.store.attachThumbnail(saved, thumbnail))) return;
      for (const row of [this.current, ...this.records]) {
        if (
          row?.id === saved.id &&
          row.writeToken === saved.writeToken &&
          row.revision === saved.revision
        )
          row.thumbnail = thumbnail;
      }
    } catch {
      // The payload is already safe. A later save can refresh the preview.
    }
  }
  private async replace(action: () => Promise<void>) {
    if (!this.port.ready())
      throw new Error("Finish the current edit before replacing the project.");
    if (this.dirty && !this.port.pristine?.()) {
      this.pending = action;
      this.confirmation = "replace";
    } else await action();
  }
  private async open(record: ProjectRecord) {
    const key = this.port.key(),
      { record: latest, data } = await this.store.read(record.id);
    if (key !== this.port.key() || !this.port.ready())
      throw new Error("Open cancelled: current work changed.");
    if (latest.revision !== record.revision)
      throw new Error("Project changed in another tab. Refresh before opening.");
    if (await this.port.open(data, latest.name)) {
      this.adopted(latest, latest.name, true);
      this.port.opened?.(latest.id);
      this.status = "Opened saved project · fresh Undo history.";
      try {
        this.current = await this.store.metadata(latest.id, latest.revision, {
          opened: Date.now(),
        });
      } catch {
        this.status = "Opened; last-opened timestamp could not be recorded.";
      }
      await this.refresh();
    }
  }
  async downloadCopy(name = this.name) {
    if (!this.port.ready()) throw new Error("Finish the current edit before downloading.");
    const data = renameNative(await this.port.encode(), this.name);
    await this.port.handoff("export", data, name);
  }
  async activate(id: string): Promise<void> {
    if (!id.startsWith("library:") || this.busy) return;
    const action = id.slice(8);
    await this.run(async () => {
      if (action === "refresh" || action === "reload") {
        await this.refresh();
        return;
      }
      if (action === "cancel") {
        this.confirmation = null;
        this.pending = null;
        this.form = null;
        return;
      }
      if (action === "download-current") {
        await this.downloadCopy();
        return;
      }
      if (action === "save") {
        await this.save();
        return;
      }
      if (action === "save-replace" || action === "discard-replace") {
        const pending = this.pending;
        if (!pending) return;
        if (action === "save-replace") await this.save();
        if (!this.port.ready()) throw new Error("Finish the current edit first.");
        this.pending = null;
        this.confirmation = null;
        await pending();
        return;
      }
      if (action === "delete-confirm") {
        const r = this.deleteTarget;
        if (!r) return;
        await this.store.delete(r.id, r.revision);
        if (this.current?.id === r.id) {
          this.current = null;
          this.savedKey = "";
        }
        this.confirmation = null;
        this.selected = null;
        await this.refresh();
        this.status = "Browser-local project deleted. Open work and downloaded files kept.";
        return;
      }
      if (action === "previous" || action === "next") {
        this.page += action === "next" ? 1 : -1;
        return;
      }
      if (action === "clear") {
        this.selected = null;
        return;
      }
      if (action.startsWith("open:")) {
        const record = this.records.find((r) => r.id === action.slice(5));
        if (record) await this.replace(() => this.open(record));
        return;
      }
      if (action.startsWith("select:")) {
        this.selected = action.slice(7);
        return;
      }
      if (action === "new" || action === "save-as" || action === "rename") {
        this.confirmation = null;
        this.pending = null;
        this.form = action;
        if (action === "new") this.contents = "sphere";
        this.draft =
          action === "new"
            ? "Untitled"
            : action === "rename"
              ? (this.records.find((r) => r.id === this.selected)?.name ?? this.name)
              : `${this.name.slice(0, 70)} copy`;
        return;
      }
      if (action === "backspace") {
        this.draft = this.draft.slice(0, -1);
        return;
      }
      if (action.startsWith("key:")) {
        if (this.draft.length < 80) this.draft += action.slice(4);
        return;
      }
      if (action === "clear-name") {
        this.draft = "";
        return;
      }
      if (action === "resolution") {
        this.resolution = ({ 64: 128, 128: 192, 192: 64 } as Record<number, number>)[
          this.resolution
        ];
        return;
      }
      if (action === "contents") {
        const options = Object.keys(NEW_CLAY_CONTENTS) as NewClayContents[];
        this.contents = options[(options.indexOf(this.contents) + 1) % options.length];
        return;
      }
      if (action === "submit") {
        const name = libraryName(this.draft),
          form = this.form;
        if (form === "save-as") {
          await this.save(true);
          this.form = null;
        } else if (form === "rename") {
          const r = this.records.find((r) => r.id === this.selected);
          if (!r) return;
          const next = await this.store.metadata(r.id, r.revision, { name });
          if (this.current?.id === r.id) {
            this.current = next;
            this.name = name;
          }
          this.form = null;
          await this.refresh();
        } else if (form === "new") {
          const resolution = this.resolution,
            contents = this.contents;
          this.form = null;
          await this.replace(async () => {
            const key = this.port.key(),
              data = renameNative(await this.port.create(resolution, contents), name);
            if (key !== this.port.key() || !this.port.ready())
              throw new Error("New project cancelled: current work changed.");
            if (await this.port.open(data, name)) {
              this.adopted(null, name);
              this.selected = null;
              this.status = "New project · save to keep it in this browser.";
            }
          });
        }
        return;
      }
      if (action === "import") {
        await this.port.handoff("import");
        return;
      }
      const record = this.records.find((r) => r.id === this.selected);
      if (!record) return;
      if (action === "open") await this.replace(() => this.open(record));
      else if (action === "delete") {
        this.deleteTarget = record;
        this.confirmation = "delete";
      } else if (action === "duplicate") {
        const { record: latest, data } = await this.store.read(record.id),
          name = `${latest.name.slice(0, 70)} copy`,
          copy = renameNative(data, name, true),
          r = describeNative(copy, name, latest.sourceVersion);
        r.id = newId();
        await this.store.put(r, copy, null);
        this.selected = r.id;
        await this.refresh();
        this.status = "Independent copy saved, including embedded assets.";
      } else if (action === "download") {
        const { record: r, data } = await this.store.read(record.id);
        await this.port.handoff("export", renameNative(data, r.name), r.name);
      }
    });
  }
  content(): MenuContent {
    const buttons: MenuButton[] = [],
      labels: MenuContent["labels"] = [];
    const add = (
      id: string,
      label: string,
      x: number,
      y: number,
      width = 524,
      height = 96,
      detail?: string,
      disabled = false,
    ) =>
      buttons.push({
        id: `library:${id}`,
        label,
        detail,
        disabled: this.busy || disabled,
        rect: { x, y, width, height },
      });
    add("refresh", "Refresh", 40, 140, 240, 74);
    add(
      "save",
      this.dirty ? "Save changes" : "Save",
      300,
      140,
      240,
      74,
      undefined,
      !this.port.ready(),
    );
    add("save-as", "Save As…", 560, 140, 240, 74, undefined, !this.port.ready());
    add("download-current", "Download current", 820, 140, 292, 74, undefined, !this.port.ready());
    if (this.confirmation) {
      labels.push(
        {
          text:
            this.confirmation === "delete"
              ? `Delete “${this.deleteTarget?.name}” from this browser?`
              : "Current work has unsaved changes.",
          x: 56,
          y: 300,
          width: 1040,
          height: 100,
        },
        {
          text: "Recovery checkpoints and downloaded files are separate.",
          x: 56,
          y: 420,
          width: 1040,
          height: 100,
        },
      );
      if (this.confirmation === "replace") {
        add("save-replace", "Save & continue", 40, 600);
        add("discard-replace", "Discard edits & continue", 588, 600);
      } else add("delete-confirm", "Delete saved project", 40, 600, 1072);
      add("cancel", "Cancel · keep current work", 40, 750, 1072);
    } else if (this.form) {
      labels.push({
        text: `${this.form.replace("-", " ").toUpperCase()} · ${this.draft || "Enter a name"}`,
        x: 56,
        y: 240,
        width: 1040,
        height: 80,
      });
      const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 -";
      [...chars].forEach((c, i) => {
        add(
          `key:${c}`,
          c === " " ? "Space" : c,
          40 + (i % 8) * 135,
          340 + Math.floor(i / 8) * 90,
          125,
          80,
        );
      });
      add("backspace", "⌫", 40, 805, 250, 80);
      add("clear-name", "Clear name", 310, 805, 250, 80);
      if (this.form === "new") {
        add("resolution", `${this.resolution}³`, 580, 805, 250, 80);
        add("contents", NEW_CLAY_CONTENTS[this.contents], 850, 805, 262, 80);
      }
      add("submit", "Confirm", 40, 930);
      add("cancel", "Cancel", 588, 930);
    } else if (this.selected) {
      const r = this.records.find((r) => r.id === this.selected);
      if (r) {
        labels.push(
          { text: r.name, x: 56, y: 245, width: 1040, height: 70 },
          {
            text: `${r.layers} ${r.layers === 1 ? "layer" : "layers"}`,
            x: 56,
            y: 325,
            width: 1040,
            height: 70,
          },
          {
            text: `Edited ${libraryModifiedLabel(r.modified)}`,
            x: 56,
            y: 400,
            width: 1040,
            height: 60,
          },
        );
        add("open", "Open project", 40, 560, 524, 100, undefined, !this.port.ready());
        buttons.find((b) => b.id === "library:open")!.thumbnail = r.thumbnail;
        add("rename", "Rename", 588, 560);
        add("duplicate", "Duplicate", 40, 690);
        add("download", "Download .form", 588, 690);
        add("delete", "Delete…", 40, 820);
        add("clear", "‹ Library", 588, 820);
      }
    } else {
      add("new", "New Project…", 40, 240);
      add("import", "Import .form…", 588, 240);
      this.records.slice(this.page * 3, this.page * 3 + 3).forEach((r, i) => {
        add(
          `select:${r.id}`,
          `◇ ${r.name}`,
          40,
          370 + i * 168,
          1072,
          150,
          `${r.layers} ${r.layers === 1 ? "layer" : "layers"} · ${libraryModifiedLabel(r.modified)}`,
        );
        buttons.at(-1)!.thumbnail = r.thumbnail;
      });
      if (!this.records.length)
        labels.push({
          text: "No saved projects yet. Create a project or import a .form file.",
          x: 56,
          y: 450,
          width: 1040,
          height: 160,
        });
      add("previous", "‹ Previous", 40, 900, 340, 90, undefined, this.page === 0);
      add("reload", "Refresh list", 405, 900, 340, 90);
      add(
        "next",
        "Next ›",
        770,
        900,
        342,
        90,
        undefined,
        (this.page + 1) * 3 >= this.records.length,
      );
    }
    return {
      title: "PROJECT LIBRARY",
      subtitle: `${this.name} · ${this.dirty ? "Unsaved changes" : this.file?.key === this.port.key() ? "Saved to file" : "Saved in browser"}`,
      buttons,
      labels,
      footer: this.busy ? "Working… · keep this page open" : this.status,
    };
  }
}
