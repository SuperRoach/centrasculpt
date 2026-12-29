import type { Point3 } from "./sdf";

export type LessonStep =
  | "eye1"
  | "eye2"
  | "subtract"
  | "smile"
  | "turn"
  | "choice"
  | "extras"
  | "pickSmooth"
  | "smooth"
  | "size"
  | "dot"
  | "undo"
  | "finish"
  | "saving"
  | "error";

export type LessonAction =
  | "exit"
  | "more"
  | "finish"
  | "smooth"
  | "size"
  | "undo"
  | "save"
  | "return"
  | "retry";

const prompts: Record<LessonStep, string> = {
  eye1: "Aim at the clay for the first eye.\nHold the Tool trigger briefly.",
  eye2: "One eye down. Aim beside it.\nHold the Tool trigger briefly.",
  subtract: "Release the Tool trigger.\nHold the Support trigger to carve.",
  smile: "Keep holding the Support trigger.\nDrag a smile with the Tool trigger.",
  turn: "Release both triggers.\nHold the Support grip and turn.",
  choice: "You made a face!\nTry a few more moves or finish.",
  extras: "Pick a move to practise.\nFinish whenever you like.",
  size: "Tilt the Tool stick up to grow\nthe brush, or down to shrink it.",
  pickSmooth: "Hold the Support stick up.\nPick Smooth with the Tool trigger.",
  smooth: "Smooth is ready.\nBrush an edge with the Tool trigger.",
  dot: "Tap the Tool trigger to add a dot.\nYou’ll undo it next.",
  undo: "Let go of triggers and grips.\nFlick Support stick left to undo.",
  finish: "Keep your practice face?\nSave a copy in this browser.",
  saving: "Saving your practice face…",
  error: "Couldn’t save the sculpture.\nRetry or leave without saving.",
};

const exit = ["exit"] as const;
const finish = ["finish", "exit"] as const;
const choices = ["more", ...finish] as const;
const save = ["save", "return"] as const;
const retry = ["retry", "return"] as const;
const extras = ["size", "smooth", "undo", ...finish] as const;

/** One lesson per practice sculpture. The caller owns the clay, input and save transaction. */
export class XRPracticeLesson {
  step: LessonStep = "eye1";
  private eye?: Point3 & { radius: number };
  private remaining: readonly LessonAction[] = extras;
  private resumeAfterSmooth?: LessonStep;

  get prompt(): string {
    return prompts[this.step];
  }
  get actions(): readonly LessonAction[] {
    switch (this.step) {
      case "choice":
        return choices;
      case "extras":
        return this.remaining;
      case "pickSmooth":
      case "size":
      case "smooth":
      case "dot":
      case "undo":
        return this.resumeAfterSmooth ? exit : finish;
      case "finish":
        return save;
      case "error":
        return retry;
      default:
        return exit;
    }
  }
  select(action: LessonAction): void {
    if (!this.actions.includes(action)) return;
    if (action === "more") this.step = "extras";
    else if (action === "undo") this.step = "dot";
    else if (action === "smooth") this.step = "pickSmooth";
    else if (action === "finish" || action === "size") this.step = action;
  }
  get allowsWheel(): boolean {
    // Keep the spare dot at the top of the undo stack until the flick.
    return (
      this.step !== "undo" &&
      this.step !== "saving" &&
      this.step !== "finish" &&
      this.step !== "error"
    );
  }
  selectSmooth(): void {
    if (!this.allowsWheel || this.step === "smooth") return;
    // A learner can also find Smooth directly before reaching the extras.
    if (this.step !== "pickSmooth" && this.step !== "choice" && this.step !== "extras")
      this.resumeAfterSmooth = this.step;
    this.step = "smooth";
  }
  leaveSmooth(): void {
    if (this.step !== "smooth") return;
    this.step = this.resumeAfterSmooth ?? "pickSmooth";
    this.resumeAfterSmooth = undefined;
  }
  /** Called only for committed strokes. Two taps in the same place make one eye. */
  stroke(mode: string, point: Point3 | undefined, radius: number): void {
    if (mode === "add" && (this.step === "eye1" || this.step === "eye2")) {
      if (!point || !(radius > 0)) return;
      const { x, y, z } = point;
      if (!this.eye) {
        this.eye = { x, y, z, radius };
        this.step = "eye2";
      } else if (
        Math.hypot(x - this.eye.x, y - this.eye.y, z - this.eye.z) >=
        Math.min(this.eye.radius, radius)
      ) {
        this.step = "subtract";
      }
    } else if (this.step === "smile" && mode === "subtract") this.step = "turn";
    else if (this.step === "smooth" && mode === "smooth") {
      if (this.resumeAfterSmooth) this.leaveSmooth();
      else this.complete("smooth");
    } else if (this.step === "dot" && mode === "add") this.step = "undo";
  }
  subtract(active: boolean): void {
    if (this.step === "subtract" && active) this.step = "smile";
    else if (this.step === "smile" && !active) this.step = "subtract";
  }
  turned(): void {
    if (this.step === "turn") this.step = "choice";
  }
  resized(): void {
    if (this.step === "size") this.complete("size");
  }
  undone(): void {
    if (this.step === "undo") this.complete("undo");
  }
  private complete(action: "size" | "smooth" | "undo"): void {
    this.remaining = this.remaining.filter((item) => item !== action);
    this.step = this.remaining.length === finish.length ? "finish" : "extras";
  }
  saving(): void {
    if (this.step === "finish" || this.step === "error") this.step = "saving";
  }
  failed(): void {
    if (this.step === "saving") this.step = "error";
  }
}
