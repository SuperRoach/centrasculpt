import type { Matrix4 } from "three";
import type { EditorToolState } from "./editor-tool-state";
import type { LightRig } from "./light-rig";
import type { ProjectBrowser } from "./project-browser";
import type { ToolHand, XRControllerRoles } from "./xr-controller-roles";
import type { XRControllers } from "./xr-controllers";
import { type OnboardingAction, XROnboardingView } from "./xr-onboarding-view";
import { type HeadsetPose, type HeadsetRig, XRPracticeSession } from "./xr-practice-session";

const presentedKey = "pliant.xr.handSetup";
const toolKey = "pliant.xr.toolHand";
const menuKey = "pliant.xr.menuOpened";
const menuIdleDelay = 650;
const menuHintDuration = 6000;
const noActions = [] as const;

function read(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // The active page still remembers setup and roles across XR sessions.
  }
}

/** Headset-only prompts. The profile records presentation, not lesson progress. */
export class XROnboarding {
  private presented = read(presentedKey) === "shown";
  private menuSeen = read(menuKey) === "yes";
  private idleSince?: number;
  private hintUntil?: number;
  private prompt?: "choose" | "invite";
  private fadingSince?: number;
  private view?: XROnboardingView;
  private pose?: HeadsetPose;
  private scale = 1.25;
  private readonly motion = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)");
  private replay = false;
  private saved = false;
  private messageUntil = 0;
  private release = false;
  session?: XRPracticeSession;
  readonly beams = [0, 0];

  constructor(
    private readonly rig: HeadsetRig,
    private readonly roles: XRControllerRoles,
    private readonly options: {
      browser?: ProjectBrowser;
      lighting?: LightRig;
      tools?: EditorToolState;
      createView?: () => XROnboardingView;
    } = {},
  ) {
    const hand = read(toolKey);
    if (hand === "left" || hand === "right") roles.setDominant(hand);
  }

  rememberHand(hand: ToolHand) {
    remember(toolKey, hand);
    this.idleSince = this.hintUntil = undefined;
    this.session?.suspend();
  }

  /** One brief invitation per session, only while the workspace can accept a hold. */
  menuHint(controllers: XRControllers, time: number, idle: boolean): ToolHand | undefined {
    if (this.menuSeen || (this.hintUntil !== undefined && time >= this.hintUntil)) return;
    const { shortcuts } = controllers;
    if (
      !idle ||
      !this.pose ||
      this.exclusive ||
      this.replay ||
      this.release ||
      this.beams.some(Boolean) ||
      // The existing router disarms on missing tracking, held input and edits.
      !shortcuts.stick.ready ||
      time < shortcuts.until ||
      this.options.tools?.busy
    ) {
      this.idleSince = undefined;
      return;
    }
    this.idleSince ??= time;
    if (time - this.idleSince < menuIdleDelay) return;
    this.hintUntil ??= time + menuHintDuration;
    return this.roles.support;
  }

  /** Called by the visible workspace menu only. Practice has its own wheel. */
  firstMenuHand(hintsEnabled: boolean): ToolHand | undefined {
    if (this.menuSeen || !this.pose || this.exclusive || this.replay || this.release) return;
    this.menuSeen = true;
    remember(menuKey, "yes");
    return hintsEnabled ? this.roles.dominant : undefined;
  }

  setPose(pose: HeadsetPose | null, scale: number) {
    this.pose = pose ?? undefined;
    this.scale = scale;
  }

  requestPractice() {
    this.replay = true;
  }

  get exclusive() {
    return this.prompt === "choose" || !!this.session;
  }

  confirmation(time: number) {
    if (this.saved) {
      this.saved = false;
      this.messageUntil = time + 2500;
    }
    return time < this.messageUntil ? "Practice face saved in Library" : "";
  }

  suspend() {
    this.idleSince = undefined;
    this.session?.suspend();
    if (this.view) this.view.group.visible = false;
  }

  private close() {
    this.session?.dispose();
    this.session = undefined;
    this.prompt = undefined;
    this.fadingSince = undefined;
    this.view?.group.removeFromParent();
    this.view?.dispose();
    this.view = undefined;
    this.beams.fill(0);
  }

  stop() {
    this.close();
    this.idleSince = this.hintUntil = undefined;
    this.pose = undefined;
    this.replay = this.release = this.saved = false;
    this.messageUntil = 0;
  }

  private begin(controllers: XRControllers, pose: HeadsetPose) {
    controllers.suspend();
    this.view?.place(pose.position, pose.orientation);
    this.prompt = undefined;
    this.fadingSince = undefined;
    this.replay = false;
    this.release = true;
    const { browser, lighting } = this.options;
    this.session = new XRPracticeSession(
      this.rig,
      pose,
      browser,
      lighting?.config.enabled || lighting?.inspection.enabled,
      controllers.roles,
    );
  }

  private activate(action: OnboardingAction, controllers: XRControllers, pose: HeadsetPose) {
    controllers.input.suspend();
    this.release = true;
    if (action === "left" || action === "right") {
      controllers.setDominant(action);
      this.prompt = "invite";
    } else if (action === "start") {
      this.begin(controllers, pose);
    } else if (this.session) {
      const session = this.session;
      if (!session.lesson.actions.includes(action)) return;
      if (action === "exit" || action === "return") this.close();
      else if (action === "save" || action === "retry") {
        session.suspend();
        session.lesson.saving();
        void session.practice.save().then(
          () => {
            if (session !== this.session) return;
            this.saved = true;
            this.close();
            controllers.input.suspend();
            this.release = true;
          },
          () => {
            if (session === this.session) session.lesson.failed();
          },
        );
      } else session.select(action);
    }
  }

  /** Called after polling and before routing any command to the open project. */
  update(controllers: XRControllers, time: number, active: boolean): boolean {
    const { input, slots, roles } = controllers;
    this.beams.fill(0);
    if (this.presented && !this.view && !this.replay && !this.release) return false;
    const pose = this.pose;
    if (!active || !pose || !input.states.some((s) => s.tracked && s.role !== "unassigned")) {
      // A controller can track before the headset. Never arm an unseen edit.
      if (this.view || !this.presented || this.replay) {
        this.suspend();
        input.suspend();
      }
      return this.exclusive || !this.presented || this.replay || this.release;
    }
    if (this.release)
      this.release = input.states.some(
        (s) => s.buttons.trigger.rawValue >= 0.45 || s.buttons.grip.rawValue >= 0.45,
      );
    if (!this.view && !this.replay && this.presented) return this.release;
    const first = !this.presented;
    this.view ??= this.options.createView?.() ?? new XROnboardingView();
    const view = this.view;
    if (first || this.replay) {
      this.rig.controllerTracking.add(view.group);
      if (this.replay) this.begin(controllers, pose);
      else {
        view.place(pose.position, pose.orientation);
        this.prompt = "choose";
        if (input.states.some((s) => s.buttons.trigger.pressed || s.buttons.grip.pressed))
          input.suspend();
      }
    }
    view.group.visible = true;
    const practice = this.session;
    const tool = input.byHand(roles.dominant);
    const support = input.byHand(roles.support);
    for (const state of input.states) {
      const slot = slots[state.slot];
      if (state.tracked) slot.ray.updateWorldMatrix(true, false);
      if (state.gripTracked) slot.grip.updateWorldMatrix(true, false);
    }
    if (practice && !this.release) {
      const distance = practice.updateShortcuts(controllers, time, pose, this.scale);
      if (distance !== null) {
        view.group.visible = false;
        if (tool) this.beams[tool.slot] = distance;
        return true;
      }
    }
    const step = practice?.lesson.step ?? this.prompt;
    if (!step) return false;
    const reducedMotion = this.motion?.matches ?? false;
    const opacity =
      this.fadingSince === undefined ? 1 : reducedMotion ? 0 : 1 - (time - this.fadingSince) / 220;
    if (opacity <= 0) {
      this.close();
      return false;
    }
    view.update({
      step,
      tool: roles.dominant,
      time,
      scale: this.scale,
      prompt: practice?.lesson.prompt ?? "",
      actions: practice?.lesson.actions ?? noActions,
      toolGrip: tool?.gripTracked ? slots[tool.slot].grip.matrixWorld : null,
      supportGrip: support?.gripTracked ? slots[support.slot].grip.matrixWorld : null,
      sphere: practice?.sphere ?? null,
      viewer: pose.position,
      pendingRelease: this.release,
      acting:
        step === "turn"
          ? support?.buttons.grip.pressed
          : step === "subtract"
            ? support?.buttons.trigger.pressed
            : step === "size"
              ? !!tool && Math.abs(tool.stick.y) > 0.2
              : tool?.buttons.trigger.pressed,
      reducedMotion,
      reward: !!practice && time < practice.rewardUntil,
      fading: opacity,
    });
    if (first) {
      this.presented = true;
      remember(presentedKey, "shown");
    }
    if (this.fadingSince !== undefined) return false;
    let hover: OnboardingAction | null = null;
    let hoverRay: Matrix4 | undefined;
    for (const state of input.states) {
      if (!state.tracked || state.role === "unassigned") continue;
      const ray = slots[state.slot].ray.matrixWorld;
      const hit = view.hit(ray);
      if (hit) {
        this.beams[state.slot] = view.hitDistance;
        hover = hit;
        hoverRay = ray;
        if (!this.release && state.buttons.trigger.justPressed) {
          this.activate(hit, controllers, pose);
          return true;
        }
      } else if (
        step === "choose" ||
        (state.role === "tool" && (practice?.lesson.actions.length ?? 0) > 1)
      )
        this.beams[state.slot] = 0.75;
    }
    view.hover(hover, hoverRay);
    if (this.release) return true;
    if (practice) {
      practice.update(controllers, time);
      return true;
    }
    const working = input.states.some(
      (s) =>
        s.tracked &&
        (s.buttons.trigger.justPressed ||
          s.buttons.grip.justPressed ||
          Math.hypot(s.stick.x, s.stick.y) > 0.4 ||
          s.buttons.primary.justPressed ||
          s.buttons.secondary.justPressed),
    );
    if (working) {
      if (step === "choose") {
        // A missed button should dismiss setup without marking the clay behind it.
        this.close();
        input.suspend();
        this.release = true;
        return true;
      }
      this.fadingSince = time;
      return false;
    }
    return step === "choose";
  }
}
