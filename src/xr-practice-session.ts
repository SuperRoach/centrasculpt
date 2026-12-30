import { DirectionalLight, Group, Matrix4, Quaternion, Vector3 } from "three";
import type { ProjectBrowser } from "./project-browser";
import { WorkspaceNavigation } from "./workspace-navigation";
import { XRAlternateTool } from "./xr-alternate-tool";
import { XRBrushSizing } from "./xr-brush-sizing";
import { XRClayStroke } from "./xr-clay-stroke";
import type { XRControllerRoles } from "./xr-controller-roles";
import type { XRControllers } from "./xr-controllers";
import { XRMenuView } from "./xr-menu-view";
import { xrOverlayGroup } from "./xr-overlay";
import { XRPractice } from "./xr-practice";
import { type LessonAction, XRPracticeLesson } from "./xr-practice-lesson";
import { XRPracticeWheel } from "./xr-practice-wheel";
import type { XRSceneRig } from "./xr-scene";
import { XRSupportShortcuts } from "./xr-support-shortcuts";
import { VR_UI_SCALES } from "./xr-ui-style";

export type HeadsetRig = Pick<
  XRSceneRig,
  "workspaceRoot" | "trackingOrigin" | "controllerTracking"
>;
export type HeadsetPose = {
  position: { x: number; y: number; z: number };
  orientation: { x: number; y: number; z: number; w: number };
};

/** A second, temporary workspace. No editor project swap, selection or history hooks. */
export class XRPracticeSession {
  readonly practice: XRPractice;
  readonly lesson: XRPracticeLesson;
  readonly clay: XRClayStroke;
  private readonly preview = new Group();
  private readonly alternate: XRAlternateTool;
  private readonly navigation: WorkspaceNavigation;
  private readonly sizing: XRBrushSizing;
  private wheel?: XRMenuView;
  private readonly shortcuts = new XRSupportShortcuts({
    interactiveMenus: true,
    commands: {
      undo: () => {
        const ok = this.lesson.step === "undo" && this.practice.undo();
        if (ok) this.lesson.undone();
        return { ok, message: "" };
      },
    },
  });
  private readonly startRotation = new Quaternion();
  private readonly sphereTransform = new Matrix4();
  private readonly radius = new Vector3(0.85, 0.85, 0.85);
  private readonly wasVisible: boolean;
  private sizeChanged = false;
  rewardUntil = 0;

  constructor(
    private readonly rig: HeadsetRig,
    pose: HeadsetPose,
    browser?: ProjectBrowser,
    workspaceLights = false,
    roles?: XRControllerRoles,
  ) {
    this.lesson = new XRPracticeLesson(roles);
    this.practice = new XRPractice(browser);
    const practice = this.practice;
    const { group, tools } = practice;
    const { position, orientation } = pose;
    const forward = new Vector3(0, 0, -1).applyQuaternion(new Quaternion().copy(orientation));
    forward.y = 0;
    if (forward.lengthSq() < 0.001) forward.set(0, 0, -1);
    group.position.copy(position).addScaledVector(forward.normalize(), 0.56);
    group.position.y -= 0.15;
    group.rotation.y = Math.atan2(-forward.x, -forward.z);
    group.scale.setScalar(0.18 / 0.85);
    // Custom lights live under the hidden workspace. Replace them only for
    // practice and leave their targets and the original scene intact.
    if (workspaceLights) {
      const key = new DirectionalLight(0xfff4df, 3.4);
      const fill = new DirectionalLight(0xd6eaff, 1.4);
      for (const light of [key, fill]) {
        light.target.position.copy(group.position);
        light.position
          .set(light === key ? -1 : 1, light === key ? 1 : 0.2, 1)
          .applyQuaternion(group.quaternion)
          .add(group.position);
        this.preview.add(light, light.target);
      }
    }
    this.navigation = new WorkspaceNavigation(group);
    this.alternate = new XRAlternateTool(tools);
    this.sizing = new XRBrushSizing(tools);
    this.clay = new XRClayStroke(
      () => practice.layers,
      tools,
      this.preview,
      undefined,
      undefined,
      () => this.sizing.changing,
      group,
    );
    this.clay.session.onCommit = (mode, point) =>
      this.lesson.stroke(mode, point, this.clay.session.localRadius);
    this.wasVisible = rig.workspaceRoot.visible;
    rig.trackingOrigin.add(group);
    rig.controllerTracking.add(this.preview);
    rig.workspaceRoot.visible = false;
  }

  get sphere(): Matrix4 {
    this.practice.group.updateMatrix();
    return this.sphereTransform.copy(this.practice.group.matrix).scale(this.radius);
  }

  select(action: LessonAction) {
    this.suspend();
    if (this.lesson.step === "undo" && action === "finish") this.practice.undo();
    this.lesson.select(action);
    this.practice.select("clay");
  }

  get paletteActive(): boolean {
    return !!this.wheel?.active;
  }

  /** The wheel owns the ray until the stick is released, including the closing frame. */
  updateShortcuts(
    controllers: XRControllers,
    time: number,
    pose: HeadsetPose,
    scale: number,
  ): number | null {
    const { input, roles, slots } = controllers;
    const tool = input.byHand(roles.dominant);
    const support = input.byHand(roles.support);
    const enabled =
      !!tool?.tracked &&
      tool.gripTracked &&
      (this.lesson.allowsWheel || this.lesson.step === "undo") &&
      !this.clay.active &&
      !this.alternate.active &&
      !this.navigation.active &&
      !this.sizing.changing;
    const step = this.lesson.step;
    this.shortcuts.step(support, input.states, "idle", time, enabled);
    if (step !== this.lesson.step) this.rewardUntil = time + 420;
    if (this.shortcuts.menu !== "tool-wheel" || !this.lesson.allowsWheel || !tool) {
      if (!this.wheel?.active) return null;
      this.wheel.close();
      input.suspend();
      return 0;
    }
    if (!this.wheel) {
      this.wheel = new XRMenuView(new XRPracticeWheel(this.practice, this.lesson));
      this.preview.add(xrOverlayGroup().add(this.wheel.mesh));
    }
    if (!this.wheel.active) {
      this.clay.cancel();
      this.practice.layers.display.vrUiScale = scale === VR_UI_SCALES.large ? "large" : "normal";
    }
    this.wheel.place(pose.position, pose.orientation);
    return (
      this.wheel.update(
        "tool-wheel",
        tool,
        slots[tool.slot].ray.matrixWorld,
        time,
        true,
        support,
        support ? slots[support.slot].grip.matrixWorld : undefined,
      ) ?? 1.5
    );
  }

  update(controllers: XRControllers, time: number) {
    const { input, roles, slots } = controllers;
    const tool = input.byHand(roles.dominant);
    const support = input.byHand(roles.support);
    const { lesson, practice, alternate, clay, navigation } = this;
    const { step } = lesson;
    practice.update();
    if (
      !tool?.tracked ||
      !tool.gripTracked ||
      ((step === "smile" || step === "turn") && (!support?.tracked || !support.gripTracked))
    ) {
      this.suspend();
      return;
    }
    const grip = input.states.some(
      (s) => s.buttons.grip.pressed || s.buttons.grip.rawValue >= 0.45,
    );
    const trigger = input.states.some(
      (s) => s.buttons.trigger.pressed || s.buttons.trigger.rawValue >= 0.45,
    );
    const carving = step === "subtract" || step === "smile";
    if (carving) {
      alternate.update(support, tool, !grip, clay.active);
      lesson.subtract(alternate.active);
    }
    if (step === "turn") {
      const turning = navigation.active;
      if (!turning) this.startRotation.copy(practice.group.quaternion);
      const interrupted = navigation.step(
        support,
        support ? slots[support.slot].grip.matrixWorld : undefined,
        undefined,
        undefined,
        !trigger,
      );
      if (
        turning &&
        !interrupted &&
        !navigation.active &&
        this.startRotation.angleTo(practice.group.quaternion) > 0.08
      )
        lesson.turned();
    }
    if (step === "size") {
      this.sizing.update(tool, input.states, time, true, false);
      this.sizeChanged ||= this.sizing.changing;
      if (this.sizeChanged && Math.hypot(tool.stick.x, tool.stick.y) < 0.12) lesson.resized();
    }
    // Permit preview/arming between steps. A premature Tool press can never add
    // clay while waiting for the actual Support-trigger alternate to engage.
    const drawing =
      step === "eye1" ||
      step === "eye2" ||
      step === "dot" ||
      step === "smooth" ||
      carving ||
      step === "size";
    const enabled =
      drawing &&
      !grip &&
      (!(lesson.step === "subtract" || step === "size") || !tool.buttons.trigger.pressed);
    const slot = slots[tool.slot];
    clay.update(tool, slot.ray.matrixWorld, time, enabled, slot.grip.matrixWorld);
    if (step !== lesson.step) {
      if (step === "smooth") practice.select("clay");
      if (step !== "smile" || lesson.step !== "subtract") this.rewardUntil = time + 420;
      if (lesson.step === "turn") alternate.cancel();
      if (
        !clay.active &&
        (lesson.step === "turn" ||
          lesson.step === "undo" ||
          lesson.step === "extras" ||
          lesson.step === "finish")
      )
        clay.cancel();
    }
  }

  suspend() {
    this.clay.cancel();
    this.alternate.cancel();
    this.lesson.subtract(false);
    this.navigation.cancel();
    this.sizing.reset();
    this.sizeChanged = false;
    this.shortcuts.reset();
    this.wheel?.close();
  }

  dispose() {
    this.rig.workspaceRoot.visible = this.wasVisible;
    this.preview.removeFromParent();
    this.suspend();
    this.wheel?.dispose();
    this.clay.dispose();
    this.practice.dispose();
  }
}
