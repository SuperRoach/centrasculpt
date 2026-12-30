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
    const { dominant, support } = this.lesson.roles;
    if (!this.lesson.allowsSmooth) {
      content.title = "Subtract shortcut";
      content.subtitle = `Release the stick. Hold the ${support} trigger.`;
    } else if (smoothing) {
      content.title = "Smooth selected";
      content.subtitle = `Release the ${support} stick to sculpt.`;
    } else {
      content.title = this.lesson.step === "pickSmooth" ? "Choose Smooth" : "Practice tools";
      content.subtitle = `Point and press the ${dominant} trigger to select.`;
    }
    content.buttons = content.buttons.filter((button) => button.sector !== undefined);
    for (const button of content.buttons) {
      button.alternate = false;
      button.disabled ||=
        !this.lesson.allowsSmooth ||
        (button.id !== "tool:smooth" && !(smoothing && button.id === "tool:clay"));
      button.selected = !button.disabled && button.selected;
    }
    return content;
  }

  override assignAlternate() {
    return false;
  }

  override activate(id: string) {
    if (this.request !== "tool-wheel" || this.tools.busy || !this.lesson.allowsSmooth) return;
    if (id === "tool:smooth") {
      this.practice.select("smooth");
      this.lesson.selectSmooth();
    } else if (id === "tool:clay" && this.tools.active === "smooth") {
      this.practice.select("clay");
      this.lesson.leaveSmooth();
    }
  }
}
