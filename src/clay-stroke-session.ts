import type { ClayPathControls, PathPoint } from "./clay-path";
import { clayReplay, filterClayPath, snapClayPoint } from "./clay-path";
import type { IndependentLayers } from "./independent-layers";
import type { SculptSettings } from "./project";
import type { Bounds, Point3 } from "./sdf";
import { SparseSDFVolume } from "./sparse-sdf";
import { uniformScale } from "./transform";
// A time slice may contain several cheap or completely empty chunks.
export const CLAY_MESH_CHUNKS = 8;
export const CLAY_MESH_BUDGET_MS = 3;
/** One existing sparse history transaction. Buffered paths have no source edits until release.
 * Partial replay or live freehand edits can be rolled back without consuming redo. */
export class ClayStrokeSession {
  readonly raw: PathPoint[] = [];
  preview: readonly PathPoint[] = [];
  phase: "idle" | "drawing" | "committing" = "idle";
  private breakPending = false;
  private previousSampleCPU = 0;
  private axis: "free" | "x" | "y" | "z" = "free";
  private freeSpace = false;
  private snap = 0;
  private rollingSamples = false;
  private id = "";
  private settings!: SculptSettings;
  private steady = 0;
  private straight = false;
  private radius = 1;
  private started = 0;
  private last = 0;
  private previewTime = -Infinity;
  private pending: Generator<void, Bounds | null> | null = null;
  private stagedDeformation = false;
  private queue: PathPoint[] = [];
  private cursor = 0;
  private commitMeshChunks = 0;
  private replayTime = 0;
  onCommit?: (mode: SculptSettings["mode"], start: Point3 | undefined) => void;
  constructor(
    private readonly layers: () => IndependentLayers,
    private readonly changed: () => void = () => {},
    private readonly stagedMesh = false,
  ) {}
  setRadius(worldRadius: number): void {
    if (
      this.phase === "drawing" &&
      this.settings.mode !== "smooth" &&
      Number.isFinite(worldRadius) &&
      worldRadius > 0
    )
      this.radius = worldRadius / uniformScale(this.layers().active.layer.transform);
  }
  /** Include XR meshing/preview work outside sample() when judging the next pose gap. */
  accountFrameCPU(ms: number): void {
    if (this.phase === "drawing" && Number.isFinite(ms) && ms >= 0)
      this.previousSampleCPU = Math.max(this.previousSampleCPU, ms);
  }
  get snapGuide(): { origin: Point3; end: Point3 } | null {
    if (
      this.phase !== "drawing" ||
      !this.straight ||
      !this.snap ||
      this.axis !== "free" ||
      this.breakPending ||
      this.raw.length < 2
    )
      return null;
    let origin = this.raw[0];
    for (let i = this.raw.length - 1; i >= 0; i--)
      if (this.raw[i].breakBefore) {
        origin = this.raw[i];
        break;
      }
    return { origin, end: this.raw[this.raw.length - 1] };
  }
  get localRadius(): number {
    return this.radius;
  }
  get active(): boolean {
    return this.phase !== "idle";
  }
  get replayRemaining(): number {
    return this.phase === "committing" || (this.stagedDeformation && this.phase === "drawing")
      ? Math.max(0, this.queue.length - this.cursor) + (this.pending ? 1 : 0)
      : 0;
  }
  get buffered(): boolean {
    return this.steady > 0 || this.straight;
  }
  begin(
    settings: SculptSettings,
    controls: ClayPathControls,
    time: number,
    freeSpace = false,
    rollingSamples = false,
  ): void {
    if (this.active) throw new Error("Finish the current Clay stroke.");
    this.breakPending = false;
    this.pending = null;
    this.stagedDeformation =
      settings.mode === "paint" ||
      settings.mode === "paint-erase" ||
      settings.mode === "pinch" ||
      settings.mode === "crease" ||
      settings.mode === "mask" ||
      settings.mode === "mask-erase";
    this.rollingSamples = rollingSamples;
    this.axis = controls.axis;
    this.snap = controls.snap;
    this.freeSpace = freeSpace;
    this.previousSampleCPU = 0;
    const layers = this.layers();
    this.radius = settings.radius / uniformScale(layers.active.layer.transform);
    const smooth = settings.mode === "smooth";
    filterClayPath(
      [],
      smooth ? 0 : controls.steady,
      this.radius,
      smooth ? false : controls.straightLine,
    );
    layers.beginStroke(
      settings.mode === "paint" || settings.mode === "paint-erase"
        ? "paint"
        : settings.mode === "mask" || settings.mode === "mask-erase",
    );
    this.settings = { ...settings };
    this.steady = smooth ? 0 : controls.steady;
    this.straight = !smooth && controls.straightLine;
    this.started = this.last = time;
    this.id = layers.active.layer.id;
    this.raw.length = 0;
    this.preview = [];
    this.previewTime = -Infinity;
    this.phase = "drawing";
    this.queue = [];
    this.cursor = 0;
    this.replayTime = 0;
  }
  valid(): boolean {
    const layers = this.layers();
    return (
      layers.project.activeLayerId === this.id && layers.drawing && layers.active.layer.editable
    );
  }
  projectPoint(point: Point3): Point3 {
    if (this.breakPending) return point;
    let origin = this.raw[0];
    if (this.straight)
      for (let i = this.raw.length - 1; i >= 0; i--)
        if (this.raw[i].breakBefore) {
          origin = this.raw[i];
          break;
        }
    if (this.straight && this.axis !== "free" && this.raw.length) {
      const first = origin;
      point = {
        x: this.axis === "x" ? point.x : first.x,
        y: this.axis === "y" ? point.y : first.y,
        z: this.axis === "z" ? point.z : first.z,
      };
    }
    if (this.straight && this.axis === "free" && this.raw.length && this.snap)
      point = snapClayPoint(origin, point, this.snap);
    return point;
  }
  /** A valid pointer miss pauses deposition without rolling back the transaction. */
  pauseSurface(time: number): void {
    if (this.phase !== "drawing") return;
    this.started += Math.max(0, time - this.last);
    this.last = time;
    this.breakPending = true;
    this.pump();
    if (!this.stagedDeformation && !this.buffered) this.layers().breakStrokePath();
  }
  sample(point: Point3, time: number): void {
    if (this.phase !== "drawing") return;
    if (!this.valid()) throw new Error("Clay target changed.");
    const processingStart = performance.now(),
      dt = (time - this.last) / 1000;
    // Long slow lathe holds keep every source application, but compact only the
    // display trail. Buffered trajectories and staged deformation retain their limits.
    if (
      this.raw.length >= 8192 &&
      this.rollingSamples &&
      !this.buffered &&
      !this.stagedDeformation
    ) {
      let write = 1;
      for (let i = 2; i < this.raw.length; i += 2) this.raw[write++] = this.raw[i];
      this.raw.length = write;
    }
    if (
      ![point.x, point.y, point.z, time].every(Number.isFinite) ||
      dt < 0 ||
      dt > 0.15 + this.previousSampleCPU / 1000 ||
      this.raw.length >= 8192
    )
      throw new Error("Clay tracking/sample budget interrupted.");
    point = this.projectPoint(point);
    const p = {
      ...point,
      t: (time - this.started) / 1000,
      radius: this.radius,
      ...(this.breakPending ? { breakBefore: true } : {}),
    };
    this.breakPending = false;
    this.raw.push(p);
    this.last = time;
    if (!this.buffered && this.stagedDeformation) {
      this.queue.push(p);
      this.pump();
    } else if (!this.buffered)
      this.layers().applyStrokeLocal(
        point,
        this.radius,
        this.settings.mode,
        this.settings.strength,
        dt,
        this.settings.hardness,
        this.freeSpace,
      );
    if (this.buffered && time - this.previewTime >= 33) {
      const start = this.layers().metrics.enabled ? performance.now() : 0;
      this.preview = filterClayPath(this.raw, this.steady, this.radius, this.straight);
      if (this.layers().metrics.enabled)
        this.layers().metrics.record("path", performance.now() - start);
      this.previewTime = time;
    }
    this.previousSampleCPU = performance.now() - processingStart;
  }
  end(display: "session" | "frame-loop" = "session"): void {
    if (this.phase !== "drawing") return;
    if (!this.valid()) throw new Error("Clay target changed.");
    this.commitMeshChunks = 0;
    if (!this.buffered) {
      this.preview = this.raw;
      // Free-space tools read the field directly. Once the final dab has been
      // written, the next press does not depend on the displayed mesh.
      // A rolling turntable sweep keeps its staged reconstruction contract.
      const releaseLive =
        display === "frame-loop" &&
        this.stagedMesh &&
        this.freeSpace &&
        !this.rollingSamples &&
        (this.settings.mode === "add" ||
          this.settings.mode === "subtract" ||
          this.settings.mode === "smooth");
      if ((this.stagedMesh && !releaseLive) || this.stagedDeformation) {
        this.phase = "committing";
        return;
      }
      if (this.layers().finishStroke(releaseLive)) this.onCommit?.(this.settings.mode, this.raw[0]);
      this.phase = "idle";
      this.changed();
      return;
    }
    const start = this.layers().metrics.enabled ? performance.now() : 0;
    this.preview = filterClayPath(this.raw, this.steady, this.radius, this.straight);
    this.queue = clayReplay(this.preview);
    if (this.layers().metrics.enabled)
      this.layers().metrics.record("path", performance.now() - start);
    this.phase = "committing";
  }
  get commitProgress(): number {
    const remaining = this.layers().active.mesher.pendingChunks;
    const meshProgress = this.commitMeshChunks ? 1 - remaining / this.commitMeshChunks : 0;
    if (!this.queue.length) return 0.96 * meshProgress;
    return (0.8 * (this.cursor - Number(!!this.pending))) / this.queue.length + 0.16 * meshProgress;
  }
  pump(budgetMs = 4): boolean {
    if (
      this.phase !== "committing" &&
      !(this.phase === "drawing" && this.stagedDeformation && !this.buffered)
    )
      return false;
    if (!this.valid()) throw new Error("Clay target changed during replay.");
    const started = performance.now();
    let dabs = 0;
    while (
      (this.pending || this.cursor < this.queue.length) &&
      dabs < (this.stagedDeformation ? 2048 : 64) &&
      (dabs === 0 || performance.now() - started < budgetMs)
    ) {
      if (this.stagedDeformation) {
        if (!this.pending) {
          const point = this.queue[this.cursor++],
            dt = point.t - this.replayTime;
          this.replayTime = point.t;
          if (point.breakBefore) this.layers().breakStrokePath();
          this.pending = this.layers().applyResamplingSteps(
            this.settings.mode as
              | "pinch"
              | "crease"
              | "mask"
              | "mask-erase"
              | "paint"
              | "paint-erase",
            point,
            point.radius ?? this.radius,
            this.settings.strength,
            dt,
            this.settings.hardness,
          );
        }
        const next = this.pending.next();
        dabs++;
        if (next.done) this.pending = null;
      } else {
        const point = this.queue[this.cursor++],
          dt = point.t - this.replayTime;
        if (point.breakBefore) this.layers().breakStrokePath();
        this.layers().applyStrokeLocal(
          point,
          point.radius ?? this.radius,
          this.settings.mode,
          this.settings.strength,
          dt,
          this.settings.hardness,
          this.freeSpace,
        );
        this.replayTime = point.t;
        dabs++;
      }
    }
    if (this.phase === "drawing") return false;
    if (this.stagedMesh || this.stagedDeformation) {
      const runtime = this.layers().active,
        replayComplete = !this.pending && this.cursor === this.queue.length,
        remainingMs = Math.max(0, budgetMs - (performance.now() - started));
      if (replayComplete && !this.commitMeshChunks)
        this.commitMeshChunks = runtime.mesher.pendingChunks;
      if (replayComplete && runtime.volume instanceof SparseSDFVolume) {
        runtime.brushMeshFocus = undefined;
        runtime.drainReleasedMesh(remainingMs);
      } else runtime.rebuildClayFrame(remainingMs);
      if (runtime.mesher.pendingChunks) return false;
    }
    if (!this.pending && this.cursor === this.queue.length) {
      if (this.layers().finishStroke()) this.onCommit?.(this.settings.mode, this.raw[0]);
      this.phase = "idle";
      this.queue = [];
      this.changed();
      return true;
    }
    return false;
  }
  cancel(): void {
    this.pending = null;
    if (this.active) this.layers().cancelStroke();
    this.phase = "idle";
    this.queue = [];
    this.raw.length = 0;
    this.preview = [];
    this.id = "";
    this.changed();
  }
}
