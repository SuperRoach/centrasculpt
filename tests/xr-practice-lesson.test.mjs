import assert from "node:assert/strict";
import test from "node:test";
import { XRControllerRoles } from "../work/test-build/xr-controller-roles.mjs";
import { XRPracticeLesson } from "../work/test-build/xr-practice-lesson.mjs";

function check(lesson, step, ...actions) {
  assert.equal(lesson.step, step);
  assert.deepEqual(lesson.actions, actions);
  const lines = lesson.prompt.split("\n");
  assert(lines.length <= 2 && lines.every((line) => line.length > 0 && line.length <= 36));
}

function face() {
  const lesson = new XRPracticeLesson();
  lesson.stroke("add", { x: -0.3, y: 0.2, z: 0.8 }, 0.2);
  lesson.stroke("add", { x: 0.3, y: 0.2, z: 0.8 }, 0.2);
  lesson.subtract(true);
  lesson.stroke("subtract", { x: -0.3, y: -0.2, z: 0.8 }, 0.2);
  lesson.subtract(false);
  lesson.turned();
  return lesson;
}

test("eyes require separate committed dabs and the smile requires the active alternate brush", () => {
  const lesson = new XRPracticeLesson();
  const point = { x: 0, y: 0.2, z: 0.8 };
  lesson.select("finish");
  lesson.saving();
  lesson.subtract(true);
  lesson.turned();
  lesson.stroke("subtract", point, 0.2);
  lesson.stroke("add", undefined, 0.2);
  check(lesson, "eye1", "exit");
  lesson.stroke("add", point, 0.2);
  point.x = 0.04;
  lesson.stroke("add", point, 0.2);
  check(lesson, "eye2", "exit");
  point.x = 0.4;
  lesson.stroke("add", point, 0.2);
  lesson.stroke("subtract", point, 0.2);
  check(lesson, "subtract", "exit");
  lesson.subtract(true);
  lesson.stroke("add", point, 0.2);
  check(lesson, "smile", "exit");
  lesson.subtract(false);
  lesson.stroke("subtract", point, 0.2);
  check(lesson, "subtract", "exit");
  lesson.subtract(true);
  lesson.stroke("subtract", point, 0.2);
  lesson.subtract(false);
  check(lesson, "turn", "exit");
  assert.match(lesson.prompt, /Release both triggers.*\n.*left side grip/);
  lesson.turned();
  check(lesson, "choice", "more", "finish", "exit");
});

test("extras are optional and a failed save permits retry or returning to the original", () => {
  const lesson = face();
  lesson.select("undo");
  check(lesson, "choice", "more", "finish", "exit");
  lesson.select("finish");
  check(lesson, "finish", "save", "return");
  lesson.saving();
  lesson.select("more");
  lesson.undone();
  check(lesson, "saving", "exit");
  lesson.failed();
  check(lesson, "error", "retry", "return");
  lesson.saving();
  check(lesson, "saving", "exit");
});

test("extra lessons count once in any order and Undo always starts with a spare dot", () => {
  const lesson = face();
  const point = { x: 0, y: 0, z: 1 };
  lesson.select("more");
  lesson.resized();
  lesson.undone();
  check(lesson, "extras", "size", "smooth", "undo", "finish", "exit");
  lesson.select("undo");
  lesson.undone();
  lesson.stroke("subtract", point, 0.2);
  check(lesson, "dot", "finish", "exit");
  lesson.stroke("add", point, 0.2);
  check(lesson, "undo", "finish", "exit");
  assert.match(lesson.prompt, /Flick left on the left stick/);
  lesson.undone();
  lesson.select("undo");
  check(lesson, "extras", "size", "smooth", "finish", "exit");
  lesson.select("smooth");
  lesson.stroke("smooth", point, 0.2);
  check(lesson, "pickSmooth", "finish", "exit");
  assert.match(lesson.prompt, /left stick up.*\n.*right trigger/);
  lesson.selectSmooth();
  lesson.stroke("add", point, 0.2);
  check(lesson, "smooth", "finish", "exit");
  lesson.stroke("smooth", point, 0.2);
  check(lesson, "extras", "size", "finish", "exit");
  lesson.select("size");
  check(lesson, "size", "finish", "exit");
  assert.match(lesson.prompt, /right stick up to grow\n.*down to shrink/);
  lesson.resized();
  check(lesson, "finish", "save", "return");
});

test("eye duration, Subtract and every control instruction follow live hand swaps", () => {
  const roles = new XRControllerRoles();
  const lesson = new XRPracticeLesson(roles);
  for (const hand of ["left", "right"]) {
    roles.setDominant(hand);
    const support = roles.support;
    for (const [step, words] of Object.entries({
      eye1: [`${hand} trigger`, "longer hold"],
      eye2: [`${hand} trigger`, "Release"],
      subtract: ["Shortcut · Skip the Tool wheel", `${support} trigger for Subtract`],
      smile: [`holding the ${support} trigger`, `with the ${hand} trigger`],
      turn: [`${support} side grip`],
      size: [`${hand} stick`],
      pickSmooth: [`Tool wheel · Hold the ${support} stick up`, `${hand} trigger`],
      smooth: [`${hand} trigger`],
      dot: [`${hand} trigger`],
      undo: [`Flick left on the ${support} stick`],
    })) {
      lesson.step = step;
      for (const word of words) assert(lesson.prompt.includes(word), lesson.prompt);
      assert(
        lesson.prompt.split("\n").every((line) => line.length <= 36),
        lesson.prompt,
      );
    }
  }
});

test("finding Smooth early resumes the current move and preserves the pending undo", () => {
  const lesson = new XRPracticeLesson();
  lesson.selectSmooth();
  check(lesson, "smooth", "exit");
  lesson.leaveSmooth();
  check(lesson, "eye1", "exit");
  lesson.selectSmooth();
  lesson.stroke("smooth", undefined, 0.2);
  check(lesson, "eye1", "exit");
  const extras = face();
  extras.select("more");
  extras.select("undo");
  extras.stroke("add", { x: 0, y: 0, z: 1 }, 0.2);
  extras.selectSmooth();
  check(extras, "undo", "finish", "exit");
  extras.undone();
  check(extras, "extras", "size", "smooth", "finish", "exit");
});

test("finishing midway through an extra ignores later input and leaves replay fresh", () => {
  const lesson = face();
  lesson.select("more");
  lesson.select("undo");
  lesson.select("finish");
  lesson.stroke("add", { x: 0, y: 0, z: 1 }, 0.2);
  lesson.undone();
  check(lesson, "finish", "save", "return");
  check(new XRPracticeLesson(), "eye1", "exit");
});
