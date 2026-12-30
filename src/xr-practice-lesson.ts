import type { Point3 } from "./sdf";
import { type ToolHand, XRControllerRoles } from "./xr-controller-roles";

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

function promptsFor(tool: ToolHand, support: ToolHand): Record<LessonStep, string> {
  return {
    eye1: `First eye · Hold the ${tool} trigger.\nA longer hold makes a taller eye.`,
    eye2: `Second eye · Hold the ${tool} trigger.\nRelease at the height you want.`,
    subtract: `Shortcut · Skip the Tool wheel.\nHold the ${support} trigger for Subtract.`,
    smile: `Keep holding the ${support} trigger.\nDrag a smile with the ${tool} trigger.`,
    turn: `Release both triggers.\nHold the ${support} side grip and turn.`,
    choice: "You made a face!\nTry a few more moves or finish.",
    extras: "Pick a move to practise.\nFinish whenever you like.",
    size: `Tilt the ${tool} stick up to grow\nthe brush, or down to shrink it.`,
    pickSmooth: `Tool wheel · Hold the ${support} stick up\nPick Smooth with the ${tool} trigger.`,
    smooth: `Smooth is ready.\nHold the ${tool} trigger and brush.`,
    dot: `Tap the ${tool} trigger to add a dot.\nYou’ll undo it next.`,
    undo: `Undo · Release triggers and grips.\nFlick left on the ${support} stick.`,
    finish: "Keep your practice face?\nSave a copy in this browser.",
    saving: "Saving your practice face…",
    error: "Couldn’t save the sculpture.\nRetry or leave without saving.",
  };
}
const prompts = { left: promptsFor("left", "right"), right: promptsFor("right", "left") };

const exit = ["exit"] as const;
const finish = ["finish", "exit"] as const;
const choices = ["more", ...finish] as const;
const save = ["save", "return"] as const;
const retry = ["retry", "return"] as const;
const extras = ["size", "smooth", "undo", ...finish] as const;

/** One lesson per practice sculpture. The caller owns the clay, input and save transaction. */
export class XRPracticeLesson {
  constructor(readonly roles = new XRControllerRoles()) {}
  step: LessonStep = "eye1";
  private eye?: Point3 & { radius: number };
  private remaining: readonly LessonAction[] = extras;
  private resumeAfterSmooth?: LessonStep;

  get prompt(): string {
    return prompts[this.roles.dominant][this.step];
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
  get allowsSmooth(): boolean {
    return this.allowsWheel && this.step !== "subtract" && this.step !== "smile";
  }
  selectSmooth(): void {
    if (!this.allowsSmooth || this.step === "smooth") return;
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
