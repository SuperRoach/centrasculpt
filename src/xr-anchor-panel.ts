import {
  alignPlacement,
  encodeAlignment,
  type ModelPin,
  type SurfacePose,
  savedAlignment,
  storeAlignment,
} from "./xr-alignment";
import { XRWorldAnchor } from "./xr-world-anchor";

type MarkAction = "save" | "restore";
type MarkResult = { pose?: SurfacePose; pin?: ModelPin; message: string };

/** Native handles and two-mark alignment are separate slots. A pair of marks
 * can be re-located by the user when the runtime can't persist an anchor. */
export class XRAnchorPanel {
  readonly panel = document.createElement("details");
  readonly world = new XRWorldAnchor(() => this.sync());
  private readonly controls: Record<string, HTMLButtonElement> = {};
  private readonly status: HTMLElement;
  private readonly marks: HTMLElement;
  private readonly alignmentStatus: HTMLElement;
  private saved = savedAlignment();
  private mode?: MarkAction;
  private first?: SurfacePose;
  private placed = false;
  private hits = false;

  constructor(
    private prepare: () => void,
    private startAiming: () => void,
    private pin: () => ModelPin | undefined,
  ) {
    this.panel.name = "ar-tools";
    this.panel.innerHTML = `
      <summary>Anchors</summary>
      <p data-anchor-state role="status"></p>
      <button type="button" data-ar="save-anchor">Save anchor</button>
      <button type="button" data-ar="restore-anchor">Return to anchor</button>
      <button type="button" data-ar="forget-anchor">Forget anchor</button>
      <div data-marks>
        <p>For manual alignment, place your model first. Pick two fixed marks on one flat surface, at least 15 cm apart. Use the same marks in the same order next time.</p>
        <button type="button" data-ar="save-marks">Save with two marks</button>
        <button type="button" data-ar="restore-marks">Align to marks</button>
        <button type="button" data-ar="forget-marks">Forget marks</button>
        <p data-mark-status role="status"></p>
      </div>
      <p>Save the project separately. This browser remembers placement, without photos or a copy of the model.</p>`;
    this.status = this.panel.querySelector("[data-anchor-state]")!;
    this.marks = this.panel.querySelector("[data-marks]")!;
    this.alignmentStatus = this.panel.querySelector("[data-mark-status]")!;
    for (const button of this.panel.querySelectorAll("button")) {
      const key = button.dataset.ar!;
      this.controls[key] = button;
      button.onclick = () => this.action(key);
    }
  }
  private action(key: string) {
    this.alignmentStatus.textContent = "";
    if (key === "save-anchor") void this.world.save(this.pin());
    if (key === "restore-anchor") {
      this.prepare();
      void this.world.restore();
    }
    if (key === "forget-anchor") void this.world.forget();
    if (key === "forget-marks") {
      try {
        storeAlignment();
        this.saved = undefined;
        this.alignmentStatus.textContent = "Marks removed.";
      } catch {
        this.alignmentStatus.textContent = "Couldn’t remove marks. Check site storage.";
      }
    }
    if (key === "save-marks" || key === "restore-marks") {
      this.startAiming();
      this.mode = key === "save-marks" ? "save" : "restore";
      this.first = undefined;
    }
    this.sync();
  }
  get aiming() {
    return this.mode !== undefined;
  }
  get instruction() {
    return this.first ? "Tap the second mark" : "Tap the first mark";
  }
  cancel() {
    this.first = this.mode = undefined;
  }
  tap(point: SurfacePose, surface?: SurfacePose): MarkResult | undefined {
    if (!this.first) {
      this.first = point;
      return;
    }
    try {
      if (this.mode === "save" && surface) {
        const record = encodeAlignment(surface, this.first, point, this.pin());
        storeAlignment(record);
        this.saved = record;
        return { message: "Marks saved on this device" };
      }
      if (this.mode === "restore" && this.saved)
        return {
          pose: alignPlacement(this.saved, this.first, point),
          pin: this.saved.pin,
          message: "Aligned to marks",
        };
      return { message: "Place the model first" };
    } catch (error) {
      return { message: error instanceof Error ? error.message : "Try those marks again." };
    } finally {
      this.cancel();
      this.sync();
    }
  }
  start(session: XRSession, hits: boolean) {
    this.hits = hits;
    this.saved = savedAlignment();
    this.alignmentStatus.textContent = "";
    this.world.start(session);
    this.sync();
  }
  sync(placed = this.placed) {
    this.placed = placed;
    const { persistent, saved, status, busy, canSave } = this.world;
    this.panel.hidden = !this.hits && !saved;
    this.status.textContent = status;
    this.marks.hidden = !this.hits;
    const keys = this.controls;
    keys["save-anchor"].hidden = !persistent || saved || !this.hits;
    keys["save-anchor"].disabled = !canSave || busy;
    keys["restore-anchor"].hidden = keys["forget-anchor"].hidden = !persistent || !saved;
    keys["restore-anchor"].disabled = keys["forget-anchor"].disabled = busy;
    keys["save-marks"].hidden = !!this.saved;
    keys["save-marks"].disabled = !placed || busy;
    keys["restore-marks"].hidden = keys["forget-marks"].hidden = !this.saved;
    keys["restore-marks"].disabled = busy;
  }
  stop() {
    this.cancel();
    this.world.stop();
    this.panel.open = false;
  }
}
