import { XRMenuModel } from "./xr-menu-model";
import type { XRPractice } from "./xr-practice";
import type { XRPracticeLesson } from "./xr-practice-lesson";

/** Use the editor's sector positions and ray targets, with no path to project commands. */
export class XRPracticeWheel extends XRMenuModel {
  constructor(
    private readonly practice: XRPractice,
    private readonly lesson: XRPracticeLesson,
  ) {
    super(practice.tools);
  }

  override content() {
    const content = super.content();
    const smoothing = this.tools.active === "smooth";
    content.title = smoothing ? "Smooth selected" : "Choose Smooth";
    content.subtitle = smoothing
      ? "Release the Support stick to sculpt."
      : "Point at Smooth and press the Tool trigger.";
    content.buttons = content.buttons.filter((button) => button.sector !== undefined);
    for (const button of content.buttons) {
      button.disabled ||= button.id !== "tool:smooth" && !(smoothing && button.id === "tool:clay");
      button.selected = !button.disabled && button.selected;
    }
    return content;
  }

  override activate(id: string) {
    if (this.request !== "tool-wheel" || this.tools.busy || !this.lesson.allowsWheel) return;
    if (id === "tool:smooth") {
      this.practice.select("smooth");
      this.lesson.selectSmooth();
    } else if (id === "tool:clay" && this.tools.active === "smooth") {
      this.practice.select("clay");
      this.lesson.leaveSmooth();
    }
  }
}
