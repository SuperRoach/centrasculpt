import { Group } from "three";
import { newClayVolume } from "./clay-volume";
import { EditorToolState } from "./editor-tool-state";
import { IndependentLayers } from "./independent-layers";
import { createBaseProject, newId } from "./layers";
import { describeNative } from "./library-codec";
import type { ProjectBrowser } from "./project-browser";
import { LibraryError, type ProjectRecord } from "./project-library";
import { encodeManualProject } from "./project-snapshot";
import { ShapePreviewModel } from "./shape-preview";

/** A disposable sculpting workspace. Only the Library store is shared with the editor. */
export class XRPractice {
  readonly group = new Group();
  readonly layers: IndependentLayers;
  readonly tools: EditorToolState;
  private readonly lifetime = new AbortController();
  private pending?: Promise<ProjectRecord>;
  private saved?: ProjectRecord;

  constructor(private readonly browser?: ProjectBrowser) {
    const project = createBaseProject(newClayVolume(64), {
      mode: "add",
      radius: 0.18,
      strength: 0.75,
      hardness: 0.4,
      camera: { position: [0, 0, 3.2], target: [0, 0, 0] },
    });
    project.name = "Practice face";
    const names = new Set(browser?.records.map((record) => record.name));
    for (let i = 2; names.has(project.name); i++) project.name = `Practice face ${i}`;
    this.group.name = "VR practice";
    this.layers = new IndependentLayers(project);
    this.layers.symmetry.enabled = false;
    this.group.add(this.layers.group);
    this.tools = new EditorToolState({
      layers: () => this.layers,
      shape: new ShapePreviewModel(project.activeLayerId),
      settings: () => project.settings,
      setSettings: (value) => {
        Object.assign(project.settings, value);
      },
      mode: () => "sculpt",
      selectTool: (tool) => {
        project.settings.mode = tool === "smooth" ? "smooth" : "add";
      },
      selectTransform() {},
      busy: () => this.saving || this.lifetime.signal.aborted,
      changed() {},
    });
    this.tools.path.placement = "surface";
  }

  select(tool: "clay" | "smooth") {
    this.tools.select(tool);
  }

  update() {
    if (this.layers.pendingChunks) this.layers.drainSparseMeshes(3);
  }

  undo(): boolean {
    return !this.tools.busy && this.layers.undo() !== null;
  }

  get saving(): boolean {
    return !!this.pending;
  }

  save(): Promise<ProjectRecord> {
    if (this.lifetime.signal.aborted)
      return Promise.reject(new LibraryError("cancelled", "Practice has ended."));
    if (this.saved) return Promise.resolve(this.saved);
    if (!this.pending)
      this.pending = this.write().finally(() => {
        this.pending = undefined;
      });
    return this.pending;
  }

  private async write() {
    if (!this.browser) throw new LibraryError("storage", "Library unavailable.");
    const { project, display } = this.layers;
    if (!this.tools.busy && this.layers.pendingChunks)
      this.layers.active.rebuild(Infinity, Infinity);
    const data = encodeManualProject(
      this.layers,
      project.settings,
      display.snapshot(project.id, project.layerStack.layers),
      this.tools.snapshotPreferences(),
    );
    // A new entry, never a Save As that would adopt the practice scene or mark work clean.
    const record = describeNative(data, project.name);
    record.id = newId();
    this.saved = await this.browser.store.put(record, data, null, this.lifetime.signal);
    // The transaction is durable even if a subsequent Library listing fails.
    await this.browser.refresh().catch(() => {});
    return this.saved;
  }

  dispose() {
    if (this.lifetime.signal.aborted) return;
    this.lifetime.abort();
    this.group.removeFromParent();
    this.layers.dispose();
    this.group.clear();
  }
}
