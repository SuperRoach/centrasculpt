import type { Intersection, Matrix4, Object3D, WebXRManager } from "three";
import {
  BoxGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  Raycaster,
  RingGeometry,
  SphereGeometry,
  Vector3,
} from "three";
import type { ControllerDisplayMode, ControllerModels } from "./controller-models";
import { CONTROLLER_DISPLAY_MODES, validateControllerDisplay } from "./controller-models";
import type { EditorTool, EditorToolState } from "./editor-tool-state";
import { toolAllowsLayerGrab } from "./editor-tool-state";
import type { IndependentLayers } from "./independent-layers";
import type { LightRig } from "./light-rig";
import type { PrecisionTools } from "./precision-tools";
import type { ReferenceView } from "./reference-view";
import { WorkspaceNavigation } from "./workspace-navigation";
import { validateHintMode } from "./xr-actions";
import type { XRAlternateTool } from "./xr-alternate-tool";
import type { XRAnalogToolControl } from "./xr-brush-sizing";
import type { XRStrokeInteraction } from "./xr-clay-stroke";
import type { XRControllerRoles } from "./xr-controller-roles";
import type { XRDiagnostics } from "./xr-diagnostics";
import { diagnosticAction } from "./xr-diagnostics";
import { ControllerFeedback } from "./xr-feedback";
import { XRHaptics } from "./xr-haptics";
import { XRControllerInput, type XRControllerState } from "./xr-input";
import { XRLayerGrab } from "./xr-layer-grab";
import type { XRLayerSelection } from "./xr-layer-selection";
import type { XRMenuInteraction } from "./xr-menu-view";
import type { XROnboarding } from "./xr-onboarding";
import { XR_OVERLAY_ORDER } from "./xr-overlay";
import { XRSizeRuler } from "./xr-size-ruler";
import type { XRSupportGuide } from "./xr-support-guide";
import type { XRShortcutOptions } from "./xr-support-shortcuts";
import { XRSupportShortcuts } from "./xr-support-shortcuts";
import { XRToolBadge } from "./xr-tool-badge";
import { VR_UI_SCALES, XR_HAND_COLOURS } from "./xr-ui-style";

type RayGroup = ReturnType<WebXRManager["getController"]>;
type GripGroup = ReturnType<WebXRManager["getControllerGrip"]>;
type Slot = {
  feedback: ControllerFeedback;
  halo: Mesh<RingGeometry, MeshBasicMaterial>;
  ray: RayGroup;
  grip: GripGroup;
  rayVisual: Group;
  gripVisual: Group;
  line: Mesh<CylinderGeometry, MeshBasicMaterial>;
  body: Mesh<BoxGeometry, MeshBasicMaterial>;
  indicator: Mesh<SphereGeometry, MeshBasicMaterial>;
  hand: XRHandedness | null;
  connected: (event: { data: XRInputSource }) => void;
  disconnected: () => void;
};
/** Three owns tracking matrices. This bridge only polls input and displays debug visuals in tracking space. */
export class XRControllers {
  readonly haptics = new XRHaptics();
  reportToolIssue(event: "cancel" | "error"): void {
    if (this.session?.visibilityState === "visible")
      this.haptics.report(this.input.byHand(this.roles.dominant), event);
  }
  readonly input: XRControllerInput;
  readonly shortcuts: XRSupportShortcuts;
  readonly supportGuide?: XRSupportGuide;
  readonly badge?: XRToolBadge;
  readonly sizeRuler?: XRSizeRuler;
  private readonly processingSpinner: Mesh<RingGeometry, MeshBasicMaterial>;
  private readonly spinnerStart = new Color("#ffba63");
  private readonly spinnerEnd = new Color("#64ffa1");
  private readonly spinnerEye = new Vector3();
  private readonly spinnerSide = new Vector3();
  private viewer: { x: number; y: number; z: number } | null = null;
  setGuideViewer(viewer: { x: number; y: number; z: number } | null): void {
    this.viewer = viewer;
  }
  readonly grab?: WorkspaceNavigation;
  readonly layerGrab?: XRLayerGrab;
  private lastTool: EditorTool = "clay";
  private lastSnapPreview = 0;
  private lastHapticGesture = "idle";
  private menuGripBlocked = false;
  private gesture: "idle" | "layer" | "workspace" = "idle";
  displayMode: ControllerDisplayMode = "realistic";
  readonly slots: readonly Slot[];
  private session: XRSession | null = null;
  private readonly resources: { dispose: () => void }[] = [];
  private readonly raycaster = new Raycaster();
  private readonly direction = new Vector3();
  private readonly hits: Intersection<Object3D>[] = [];
  private readonly event = (event: XRInputSourceEvent) => {
    if (this.session?.visibilityState === "visible")
      this.input.semantic(
        event.inputSource,
        event.type.startsWith("select") ? "trigger" : "grip",
        event.type.endsWith("start"),
      );
  };
  private readonly visibility = () => {
    if (this.session?.visibilityState !== "visible") this.suspend();
  };
  private suspendBoolean(value: boolean): void {
    const layers = this.options.layers?.();
    if (!layers) return;
    // Desktop blur/project interruptions have no XR frame to resume evaluation.
    // Releasing a session pause must also work after its last live operation is removed.
    const paused = value && this.session !== null;
    if (
      !paused ||
      layers.project.layerStack.layers.some((l) => l.booleanModifiers?.length || l.array?.enabled)
    )
      layers.composite.setSuspended(paused);
  }
  suspend(): void {
    this.options.onboarding?.suspend();
    this.suspendBoolean(true);
    this.options.lighting?.cancel();
    this.shortcuts.reset();
    this.options.menus?.close();
    this.options.stroke?.cancel();
    this.options.alternate?.cancel();
    this.options.sizing?.reset();
    this.options.selection?.cancel();
    this.input.suspend();
    this.grab?.cancel();
    this.layerGrab?.cancel();
    this.haptics.clearIssues();
    this.supportGuide?.hide();
    if (this.badge) this.badge.group.visible = false;
    this.processingSpinner.visible = false;
    this.sizeRuler?.hide();
    this.root.visible = false;
  }
  private readonly ended = () => this.stop();
  inputMs = 0;
  private resetNoticeUntil = 0;
  constructor(
    manager: Pick<WebXRManager, "getController" | "getControllerGrip">,
    private readonly root: Group,
    readonly roles: XRControllerRoles,
    private readonly panel?: XRDiagnostics,
    private readonly changed: () => void = () => {},
    private readonly options: {
      onboarding?: XROnboarding;
      precision?: PrecisionTools;
      supportGuide?: XRSupportGuide;
      lighting?: LightRig;
      references?: ReferenceView;
      alternate?: XRAlternateTool;
      selection?: XRLayerSelection;
      sizing?: XRAnalogToolControl;
      stroke?: XRStrokeInteraction;
      toolMode?: () => EditorTool;
      menus?: XRMenuInteraction;
      shortcuts?: XRShortcutOptions;
      presentationStep?: (time: number, blocked: boolean, visible: boolean) => void;
      workspace?: Object3D;
      layers?: () => IndependentLayers;
      surfaceSnap?: (
        rayPose: Matrix4,
        transform: import("./transform").VolumeTransform,
      ) => import("./transform").VolumeTransform;
      clearSurfaceSnap?: () => void;
      models?: ControllerModels;
      resetView?: () => boolean;
      setPerformance?: (enabled: boolean) => void;
    } = {},
  ) {
    this.input = new XRControllerInput(roles);
    this.shortcuts = new XRSupportShortcuts(options.shortcuts);
    if (options.menus?.model) {
      this.badge = new XRToolBadge();
      root.add(this.badge.group);
    }
    this.supportGuide = options.supportGuide;
    if (this.supportGuide) root.add(this.supportGuide.mesh);
    if (options.layers)
      this.layerGrab = new XRLayerGrab(
        options.layers,
        (event) => this.reportToolIssue(event),
        options.surfaceSnap,
        options.clearSurfaceSnap,
      );
    if (options.workspace) this.grab = new WorkspaceNavigation(options.workspace);
    root.visible = false;
    const spinnerGeometry = new RingGeometry(0.0065, 0.009, 28, 1, 0, Math.PI * 1.55);
    const spinnerMaterial = new MeshBasicMaterial({
      color: this.spinnerStart,
      side: DoubleSide,
      toneMapped: false,
    });
    this.processingSpinner = new Mesh(spinnerGeometry, spinnerMaterial);
    this.processingSpinner.name = "Tool controller processing spinner";
    this.processingSpinner.visible = false;
    this.processingSpinner.raycast = () => {};
    root.add(this.processingSpinner);
    this.resources.push(spinnerGeometry, spinnerMaterial);
    if (options.sizing?.ruler) this.sizeRuler = new XRSizeRuler(root);
    const bodyGeometry = new BoxGeometry(0.035, 0.075, 0.045),
      indicatorGeometry = new SphereGeometry(0.008, 8, 6),
      ringGeometry = new RingGeometry(0.03, 0.032, 24),
      lineGeometry = new CylinderGeometry(0.0018, 0.0018, 1.5, 6, 1, true);
    lineGeometry.rotateX(Math.PI / 2).translate(0, 0, -0.75);
    this.resources.push(bodyGeometry, indicatorGeometry, ringGeometry, lineGeometry);
    const slots: Slot[] = [];
    for (let index = 0; index < 2; index++) {
      const ray = manager.getController(index),
        grip = manager.getControllerGrip(index),
        rayVisual = new Group(),
        gripVisual = new Group();
      ray.name = `XR target ray ${index}`;
      grip.name = `XR grip ${index}`;
      const material = new MeshBasicMaterial({ color: "#79cde5", toneMapped: false }),
        indicatorMaterial = new MeshBasicMaterial({ color: "#ffffff", toneMapped: false }),
        lineMaterial = new MeshBasicMaterial({
          color: "#79cde5",
          toneMapped: false,
          transparent: true,
          opacity: 0.8,
        });
      const haloMaterial = new MeshBasicMaterial({
        color: "#9bc6ba",
        transparent: true,
        opacity: 0.5,
        side: DoubleSide,
        toneMapped: false,
      });
      this.resources.push(material, indicatorMaterial, lineMaterial, haloMaterial);
      const body = new Mesh(bodyGeometry, material),
        indicator = new Mesh(indicatorGeometry, indicatorMaterial),
        line = new Mesh(lineGeometry, lineMaterial);
      line.raycast = () => {};
      body.position.y = -0.025;
      indicator.position.set(0, 0.02, -0.02);
      const halo = new Mesh(ringGeometry, haloMaterial);
      halo.rotation.x = -Math.PI / 2;
      halo.position.y = -0.02;
      halo.visible = false;
      gripVisual.add(body, indicator, halo);
      rayVisual.add(line);
      root.add(ray, grip);
      rayVisual.visible = gripVisual.visible = false;
      const connected = (event: { data: XRInputSource }) => {
          // Transient screen touches have no grip and must never interrupt a controller gesture.
          if (event.data.targetRayMode === "screen") return;
          this.input.connect(index, event.data);
          if (this.session) this.options.models?.connect(index, event.data, grip);
        },
        disconnected = () => {
          if (!this.input.states[index].connected) return;
          this.options.onboarding?.suspend();
          this.suspendBoolean(true);
          this.options.lighting?.cancel();
          this.shortcuts.reset();
          this.options.menus?.close();
          this.options.stroke?.cancel();
          this.options.alternate?.cancel();
          this.options.sizing?.reset();
          this.options.selection?.cancel();
          if (this.layerGrab?.owns(this.input.states[index].connectionId)) {
            this.layerGrab.cancel();
            this.input.suspend();
          }
          if (this.grab?.active && this.grab.owns(this.input.states[index].connectionId))
            this.grab.cancel();
          this.options.models?.disconnect(index);
          this.input.disconnect(index);
          this.supportGuide?.hide();
          if (this.badge) this.badge.group.visible = false;
          this.processingSpinner.visible = false;
          rayVisual.visible = gripVisual.visible = false;
          this.panel?.invalidate();
        };
      ray.addEventListener("connected", connected);
      ray.addEventListener("disconnected", disconnected);
      slots.push({
        feedback: new ControllerFeedback(),
        halo,
        ray,
        grip,
        rayVisual,
        gripVisual,
        line,
        body,
        indicator,
        hand: null,
        connected,
        disconnected,
      });
    }
    this.slots = slots;
  }
  start(session: XRSession): void {
    if (this.session === session) return;
    this.shortcuts.reset();
    this.options.menus?.close();
    this.options.stroke?.cancel();
    this.options.alternate?.cancel();
    this.options.sizing?.reset();
    this.options.selection?.cancel();
    this.unbind();
    this.session = session;
    for (const type of ["selectstart", "selectend", "squeezestart", "squeezeend"] as const)
      session.addEventListener(type, this.event);
    session.addEventListener("visibilitychange", this.visibility);
    session.addEventListener("end", this.ended);
    for (const slot of this.slots) {
      slot.ray.add(slot.rayVisual);
      slot.grip.add(slot.gripVisual);
      const source = this.input.states[this.slots.indexOf(slot)].source;
      if (source) this.options.models?.connect(this.slots.indexOf(slot), source, slot.grip);
    }
    if (this.panel) {
      this.root.add(this.panel.group);
      this.panel.start();
    }
    this.root.visible = session.visibilityState === "visible";
  }
  private unbind(): void {
    const session = this.session;
    if (!session) return;
    for (const type of ["selectstart", "selectend", "squeezestart", "squeezeend"] as const)
      session.removeEventListener(type, this.event);
    session.removeEventListener("visibilitychange", this.visibility);
    session.removeEventListener("end", this.ended);
    this.session = null;
  }
  setDominant(hand: unknown): void {
    this.options.lighting?.cancel();
    this.roles.setDominant(hand);
    // A hand choice can land after this frame's input poll.
    for (const state of this.input.states)
      if (state.connected) state.role = this.roles.roleFor(state.handedness);
    this.options.onboarding?.rememberHand(this.roles.dominant);
    this.supportGuide?.hide();
    if (this.badge) this.badge.group.visible = false;
    this.processingSpinner.visible = false;
    this.shortcuts.reset();
    this.options.menus?.close();
    this.options.stroke?.cancel();
    this.options.alternate?.cancel();
    this.options.sizing?.reset();
    this.options.selection?.cancel();
    this.grab?.cancel();
    this.layerGrab?.cancel();
    this.input.suspend();
    this.panel?.invalidate();
    this.changed();
  }
  setDiagnostics(visible: boolean): void {
    if (this.panel) {
      this.panel.expanded = visible;
      this.panel.invalidate();
    }
    this.changed();
  }
  setDisplay(value: unknown): void {
    this.displayMode = validateControllerDisplay(value);
    this.options.models?.setMode(this.displayMode);
    if (this.panel) {
      this.panel.displayMode = this.displayMode;
      this.panel.invalidate();
    }
    this.changed();
  }
  setHints(value: unknown): void {
    const mode = validateHintMode(value);
    if (this.panel) {
      this.panel.hints.mode = mode;
      this.panel.invalidate();
    }
    this.changed();
  }
  resetWorkspaceView(time = performance.now()): boolean {
    this.options.lighting?.cancel();
    this.shortcuts.reset();
    this.options.menus?.close();
    this.options.stroke?.cancel();
    this.options.alternate?.cancel();
    this.options.sizing?.reset();
    this.options.selection?.cancel();
    this.grab?.cancel();
    this.layerGrab?.cancel();
    this.input.suspend();
    const reset = this.options.resetView?.() ?? false;
    if (reset) {
      this.resetNoticeUntil = time + 1500;
      this.panel?.invalidate();
    }
    return reset;
  }
  setPerformance(enabled: boolean): void {
    if (this.panel) {
      this.panel.performanceEnabled = enabled;
      this.panel.invalidate();
    }
    this.options.setPerformance?.(enabled);
    this.changed();
  }
  placePanel(
    position: { x: number; y: number; z: number },
    rotation: { x: number; y: number; z: number; w: number },
  ): void {
    this.panel?.place(position, rotation);
  }
  private updateBadge(
    tools: EditorToolState | undefined,
    tool: XRControllerState | undefined,
    active: boolean,
  ) {
    if (!this.badge) return;
    if (!tools || !tool || !active) {
      this.badge.group.visible = false;
      return;
    }
    this.badge.update(
      tools,
      tool,
      this.slots[tool.slot].grip.matrix,
      this.viewer,
      VR_UI_SCALES[this.options.layers?.().display.vrUiScale ?? "normal"],
    );
  }
  private paintController(state: XRControllerState, tracked: boolean) {
    const slot = this.slots[state.slot];
    slot.halo.visible = slot.feedback.halo;
    slot.halo.material.opacity = this.grab?.active ? 0.55 : 0.3;
    slot.rayVisual.visible =
      !!tracked &&
      state.tracked &&
      this.displayMode === "simple" &&
      !this.grab?.active &&
      !this.layerGrab?.active;
    slot.gripVisual.visible =
      !!tracked && state.gripTracked && (this.displayMode !== "minimal" || slot.feedback.halo);
    slot.body.visible =
      this.displayMode === "simple" ||
      (this.displayMode === "realistic" && !this.options.models?.ready(state.slot));
    slot.indicator.visible =
      this.displayMode !== "realistic" ||
      !this.options.models?.ready(state.slot) ||
      slot.feedback.halo;
    const model = this.options.models?.entries[state.slot].asset?.object;
    if (model) model.visible = !!tracked && state.gripTracked && this.displayMode === "realistic";
    if (slot.hand !== state.handedness) {
      slot.hand = state.handedness;
      slot.body.material.color.set(
        state.handedness === "none" ? "#bbbbbb" : XR_HAND_COLOURS[state.handedness],
      );
    }
    slot.line.material.color.copy(
      state.buttons.trigger.pressed
        ? slot.indicator.material.color.set("#ffffff")
        : slot.body.material.color,
    );
    slot.line.material.opacity = state.role === "tool" ? 1 : 0.55;
    slot.indicator.scale.setScalar(1 + state.buttons.trigger.value);
    slot.indicator.material.color.set(
      slot.feedback.halo ? "#9bc6ba" : state.buttons.grip.pressed ? "#c2d5c9" : "#ffffff",
    );
  }
  private beamDepth(slot: Slot, overlay: boolean) {
    slot.rayVisual.renderOrder = overlay ? XR_OVERLAY_ORDER : 0;
    slot.line.renderOrder = overlay ? 1001 : 0;
    slot.line.material.depthTest = slot.line.material.depthWrite = !overlay;
  }
  private paintOnboardingBeam(state: XRControllerState) {
    const distance = this.options.onboarding?.beams[state.slot];
    if (!distance) return;
    const slot = this.slots[state.slot];
    slot.rayVisual.visible = state.tracked;
    slot.line.scale.set(0.52, 0.52, distance / 1.5);
    this.beamDepth(slot, true);
    slot.line.material.opacity = 0.85;
    slot.line.material.color.set("#9bc6ba");
  }
  private hidPanel = false;
  update(time: number): void {
    const start = performance.now(),
      active = this.session?.visibilityState === "visible";
    for (const state of this.input.states) {
      const slot = this.slots[state.slot];
      this.input.setTracking(
        state.slot,
        !!active &&
          state.connected &&
          state.source?.targetRayMode === "tracked-pointer" &&
          !state.source.hand &&
          slot.ray.visible,
        !!active &&
          state.connected &&
          state.source?.targetRayMode === "tracked-pointer" &&
          !state.source.hand &&
          slot.grip.visible,
      );
    }
    this.input.update(!!active);
    if (this.session)
      this.suspendBoolean(
        !active || this.input.states.some((s) => s.connected && (!s.tracked || !s.gripTracked)),
      );
    const owned = this.options.onboarding?.update(this, time, !!active);
    this.root.visible = !!active;
    // The physical guide follows the current Support grip even when onboarding owns input.
    const supportState = this.input.byHand(this.roles.support);
    if (this.supportGuide) {
      const display = this.options.layers?.().display;
      this.supportGuide.mesh.renderOrder = owned ? 1004 : 0;
      this.supportGuide.update(
        supportState,
        supportState ? this.slots[supportState.slot].grip.matrix : undefined,
        this.viewer,
        time,
        !!active &&
          !this.options.onboarding?.session?.paletteActive &&
          (owned || (display?.supportGuide ?? true)),
        VR_UI_SCALES[display?.vrUiScale ?? "normal"],
      );
    }
    if (owned) {
      this.shortcuts.toolButton.reset();
      this.updateBadge(
        this.options.onboarding?.session?.practice?.tools,
        this.input.byHand(this.roles.dominant),
        !!active,
      );
      if (this.panel?.group.visible) {
        this.hidPanel = true;
        this.panel.group.visible = false;
      }
      for (const state of this.input.states) {
        const slot = this.slots[state.slot];
        slot.feedback.reset();
        this.paintController(state, state.tracked || state.gripTracked);
        slot.rayVisual.visible = false;
        this.paintOnboardingBeam(state);
      }
      this.inputMs = performance.now() - start;
      return;
    }
    if (this.hidPanel && this.panel) {
      this.panel.group.visible = true;
      this.hidPanel = false;
    }
    const hapticTool = this.input.byHand(this.roles.dominant);
    if (
      hapticTool &&
      (hapticTool.buttons.trigger.justPressed || hapticTool.buttons.grip.justPressed)
    )
      this.haptics.beginGesture(hapticTool);
    const mode = this.options.toolMode?.() ?? "clay";
    const gripBlocksStroke = (toolMode: EditorTool) =>
      this.input.states.some(
        (s) =>
          (s.buttons.grip.pressed || s.buttons.grip.rawValue >= 0.45) &&
          (s.role === "support" ? toolMode !== "clay" || !this.grab : toolMode !== "stamp"),
      );
    if (gripBlocksStroke(mode)) this.options.stroke?.cancel();
    if (
      mode === "clay" &&
      supportState &&
      this.grab?.owns(supportState.connectionId) &&
      (!supportState.tracked || !supportState.gripTracked)
    ) {
      this.suspend();
      return;
    }
    if (this.options.alternate?.active && (!supportState?.tracked || !supportState.gripTracked)) {
      this.options.stroke?.cancel();
      this.options.alternate.cancel();
      this.input.suspend();
    }
    const selectedBefore = this.options.layers?.().project.activeLayerId;
    const menuOwnsInput = !!this.shortcuts.menu || !!this.options.menus?.active;
    const anyGrip = this.input.states.some(
      (s) => s.buttons.grip.pressed || s.buttons.grip.rawValue >= 0.45,
    );
    if (menuOwnsInput && anyGrip) this.menuGripBlocked = true;
    else if (!anyGrip) this.menuGripBlocked = false;
    if (
      mode !== this.lastTool &&
      (this.grab?.active ||
        this.layerGrab?.active ||
        this.options.stroke?.active ||
        this.input.states.some((s) => s.buttons.grip.pressed))
    ) {
      this.layerGrab?.cancel();
      this.grab?.cancel();
      this.input.suspend();
      this.shortcuts.reset();
      this.options.menus?.close();
      this.options.stroke?.cancel();
      this.options.alternate?.cancel();
      this.options.sizing?.reset();
      this.options.selection?.cancel();
      this.gesture = "idle";
    }
    if (mode !== this.lastTool && this.options.lighting) {
      this.options.lighting.editing = false;
      this.options.lighting.cancel();
    }
    if (mode !== this.lastTool)
      this.haptics.pulse(this.input.byHand(this.roles.dominant), "tool", time);
    this.lastTool = mode;
    if (this.grab) {
      const support = this.input.byHand(this.roles.support),
        tool = this.input.byHand(this.roles.dominant);
      for (const state of [support, tool])
        if (state && (this.grab.active || state.buttons.grip.pressed))
          this.slots[state.slot].grip.updateWorldMatrix(true, false);
      const allowGrab = !menuOwnsInput && !this.menuGripBlocked,
        supportHeld = allowGrab && !!support?.buttons.grip.pressed,
        toolHeld = allowGrab && !!tool?.buttons.grip.pressed;
      const next =
        supportHeld || (!this.layerGrab && toolHeld)
          ? "workspace"
          : toolHeld && !this.options.lighting?.editing && toolAllowsLayerGrab(mode)
            ? "layer"
            : "idle";
      if (this.layerGrab?.active && (!active || !tool?.connected || !tool.gripTracked)) {
        this.layerGrab.cancel();
        this.input.suspend();
        this.gesture = "idle";
        this.shortcuts.reset();
        this.options.menus?.close();
        this.options.stroke?.cancel();
        this.options.alternate?.cancel();
        this.options.sizing?.reset();
        this.options.selection?.cancel();
        return;
      }
      const transition = next !== this.gesture;
      // Complete the layer transaction before workspace takeover. A held Tool after
      // workspace release starts a fresh anchor at the current pose, without a delta.
      if (transition) {
        this.layerGrab?.finish(allowGrab && !!tool?.buttons.grip.justReleased);
        this.grab.cancel();
      }
      const toolPose = tool ? this.slots[tool.slot].grip.matrixWorld : undefined;
      const toolRayPose = tool ? this.slots[tool.slot].ray.matrixWorld : undefined;
      const supportPose = support ? this.slots[support.slot].grip.matrixWorld : undefined;
      const snapLayers = this.options.layers?.();
      if (
        mode === "transform" &&
        next === "idle" &&
        active &&
        tool?.tracked &&
        toolRayPose &&
        snapLayers &&
        time - this.lastSnapPreview >= 50
      ) {
        this.lastSnapPreview = time;
        this.options.surfaceSnap?.(toolRayPose, snapLayers.transformNode.transform);
      } else if (mode !== "transform" || !active || !tool?.tracked)
        this.options.clearSurfaceSnap?.();
      const continued = <T extends typeof tool>(state: T): T =>
        state && transition
          ? {
              ...state,
              buttons: { ...state.buttons, grip: { ...state.buttons.grip, justPressed: true } },
            }
          : state;
      let interrupted = false;
      if (next === "workspace")
        interrupted = this.grab.step(continued(support), supportPose, tool, toolPose, !!active);
      else if (next === "layer")
        interrupted =
          this.layerGrab?.step(continued(tool), toolPose, time, !!active, toolRayPose) ?? false;
      this.gesture = next;
      if (interrupted) {
        this.layerGrab?.cancel();
        this.grab.cancel();
        this.options.stroke?.cancel();
        this.input.suspend();
        this.gesture = "idle";
      }
    }
    const supportWorkspaceGrab =
      this.grab?.state === "workspace-grab" &&
      !!supportState &&
      this.grab.owns(supportState.connectionId);
    const menuWasOpen = !!this.shortcuts.menu;
    const menuTool = this.input.byHand(this.roles.dominant);
    const model = this.options.menus?.model;
    this.shortcuts.step(
      supportState,
      this.input.states,
      this.options.stroke?.active
        ? "sculpting"
        : this.layerGrab?.active
          ? "layer-grab"
          : (this.grab?.state ?? "idle"),
      time,
      !!active,
      false,
      model?.acceptsAlternate,
    );
    if (model) {
      const { tools } = model;
      const idle =
        !!active &&
        !anyGrip &&
        !this.menuGripBlocked &&
        !this.grab?.active &&
        !this.layerGrab?.active &&
        !this.options.stroke?.active &&
        !this.options.alternate?.active &&
        !this.options.lighting?.active &&
        !this.options.precision?.active &&
        !this.options.precision?.primitives?.placing &&
        !this.options.precision?.primitives?.assembly?.ownsPointer &&
        !tools.busy &&
        !tools.overlayPick &&
        model.request === this.shortcuts.menu &&
        (model.acceptsToolButton || model.request === "tool-options") &&
        !this.input.states.some(
          (s) =>
            s.connected &&
            (!s.tracked ||
              !s.gripTracked ||
              s.buttons.trigger.pressed ||
              s.buttons.trigger.justPressed ||
              s.buttons.trigger.rawValue >= 0.45),
        );
      const tap = this.shortcuts.toolButton.step(
        menuTool,
        time,
        idle,
        tools.port.layers().project,
        `${tools.active}/${model.request}/${model.page}`,
      );
      if (tap === "settings") {
        if (model.request === "tool-wheel")
          model.activate(model.page === "tool-options" ? "tools" : "options");
        else this.shortcuts.toggleOptions();
      } else if (tap === "mode" && model.acceptsToolButton) tools.toggleBrushMode();
      if (tap) this.options.menus?.invalidate?.();
    }
    if (menuTool && this.shortcuts.menu)
      this.slots[menuTool.slot].ray.updateWorldMatrix(true, false);
    const supportGrip = supportState ? this.slots[supportState.slot].grip : undefined;
    if (this.shortcuts.menu) {
      supportGrip?.updateWorldMatrix(true, false);
      this.options.stroke?.cancel();
      this.options.alternate?.cancel();
    }
    const menuDistance =
      this.options.menus?.update(
        this.shortcuts.menu,
        menuTool,
        menuTool ? this.slots[menuTool.slot].ray.matrixWorld : undefined,
        time,
        !!active,
        supportState,
        supportGrip?.matrixWorld,
        menuWasOpen &&
          !!model?.acceptsAlternate &&
          !!supportState?.buttons.trigger.justPressed &&
          (!menuTool?.buttons.trigger.pressed || menuTool.buttons.trigger.justPressed),
      ) ?? null;
    if (this.shortcuts.menu === "tool-options" && model && !model.request) this.shortcuts.reset();
    if (model?.request && model.page === "tool-wheel") this.supportGuide?.hide();
    let diagnosticOwned = false;
    if (this.panel) this.panel.hover = null;
    let demand = !!this.grab?.active || !!this.layerGrab?.active || !!this.options.stroke?.active,
      feedbackMessage = "",
      feedbackUntil = 0;
    for (const state of this.input.states) {
      const slot = this.slots[state.slot],
        tracked =
          active &&
          state.connected &&
          state.source?.targetRayMode === "tracked-pointer" &&
          !state.source.hand;
      slot.feedback.update(
        state,
        !!this.grab?.owns(state.connectionId) || !!this.layerGrab?.owns(state.connectionId),
        time,
      );
      if (
        slot.feedback.message &&
        slot.feedback.until > time &&
        slot.feedback.until > feedbackUntil
      ) {
        feedbackMessage = slot.feedback.message;
        feedbackUntil = slot.feedback.until;
      }
      this.paintController(state, !!tracked);
      demand ||= state.buttons.thumbstick.touched;
      if (
        state.buttons.trigger.pressed &&
        (!this.grab?.active ||
          (mode === "clay" && supportWorkspaceGrab && state.role === "tool")) &&
        !this.layerGrab?.active
      )
        slot.rayVisual.visible = !!tracked && state.tracked;
      const beamWidth = this.shortcuts.menu ? 1 : 0.3;
      slot.line.scale.set(beamWidth, beamWidth, 1);
      this.beamDepth(slot, !!this.shortcuts.menu);
      if (this.shortcuts.menu) {
        slot.rayVisual.visible = state.role === "tool" && !!tracked && state.tracked;
        slot.line.scale.z = (menuDistance ?? 1.5) / 1.5;
        slot.line.material.color.set(menuDistance !== null ? "#b1e6cd" : "#79cde5");
      }
      // An active tool transaction owns its trigger through release/draining;
      // merely crossing a diagnostics panel must not cancel or redirect it.
      if (
        tracked &&
        state.tracked &&
        this.panel?.group.visible &&
        !this.options.stroke?.active &&
        !menuWasOpen &&
        !this.shortcuts.menu &&
        (!this.grab?.active || (mode === "clay" && supportWorkspaceGrab)) &&
        !this.layerGrab?.active
      ) {
        slot.ray.updateWorldMatrix(true, false);
        this.raycaster.ray.origin.setFromMatrixPosition(slot.ray.matrixWorld);
        this.direction.set(0, 0, -1).transformDirection(slot.ray.matrixWorld);
        this.raycaster.ray.direction.copy(this.direction);
        this.raycaster.far = 2;
        this.hits.length = 0;
        this.raycaster.intersectObject(this.panel.mesh, false, this.hits);
        const hit = this.hits[0],
          action = hit?.uv ? diagnosticAction(hit.uv, this.panel.expanded) : null;
        if (this.panel && state.role === "tool") this.panel.hover = action;
        demand ||= !!hit;
        if (hit && state.role === "tool") diagnosticOwned = true;
        if (action) {
          this.beamDepth(slot, true);
          slot.rayVisual.visible = !!tracked && state.tracked;
          slot.line.scale.z = hit.distance / 1.5;
          slot.line.material.color.set("#9bc6ba");
          if (state.buttons.trigger.justPressed && !this.grab?.active && !this.layerGrab?.active) {
            if (action === "swap") this.setDominant(this.roles.support);
            else if (action === "toggle") this.setDiagnostics(!this.panel.expanded);
            else if (action === "display")
              this.setDisplay(
                CONTROLLER_DISPLAY_MODES[
                  (CONTROLLER_DISPLAY_MODES.indexOf(this.displayMode) + 1) % 3
                ],
              );
            else if (action === "reset") this.resetWorkspaceView(time);
            else if (action === "performance") this.setPerformance(!this.panel.performanceEnabled);
            else {
              const modes = ["hidden", "on-demand", "always"] as const;
              this.setHints(modes[(modes.indexOf(this.panel.hints.mode) + 1) % 3]);
            }
          }
        }
      }
    }
    // A menu can change tools after the frame's initial mode check.
    if (this.options.toolMode && mode !== this.options.toolMode() && this.options.lighting) {
      this.options.lighting.editing = false;
      this.options.lighting.cancel();
    }
    const strokeTool = this.input.byHand(this.roles.dominant);
    if (strokeTool) {
      this.slots[strokeTool.slot].ray.updateWorldMatrix(true, false);
      this.slots[strokeTool.slot].grip.updateWorldMatrix(true, false);
    }
    const measurementOwned =
      this.options.precision?.step(
        strokeTool,
        strokeTool ? this.slots[strokeTool.slot].ray.matrixWorld : undefined,
        !!active &&
          !menuWasOpen &&
          !this.shortcuts.menu &&
          !diagnosticOwned &&
          !anyGrip &&
          !this.options.stroke?.active &&
          !this.grab?.active &&
          !this.layerGrab?.active,
      ) ?? false;
    const lightOwned =
      this.options.lighting?.step(
        strokeTool,
        strokeTool ? this.slots[strokeTool.slot].ray.matrixWorld : undefined,
        !!active &&
          !measurementOwned &&
          !menuWasOpen &&
          !this.shortcuts.menu &&
          !diagnosticOwned &&
          !anyGrip &&
          !this.options.stroke?.active &&
          !this.grab?.active &&
          !this.layerGrab?.active,
        strokeTool ? this.slots[strokeTool.slot].grip.matrixWorld : undefined,
      ) ?? false;
    const referenceOwned =
      this.options.references?.step(
        strokeTool,
        strokeTool ? this.slots[strokeTool.slot].ray.matrixWorld : undefined,
        !!active &&
          !measurementOwned &&
          !lightOwned &&
          !menuWasOpen &&
          !this.shortcuts.menu &&
          !diagnosticOwned &&
          !anyGrip &&
          !this.options.stroke?.active &&
          !this.grab?.active &&
          !this.layerGrab?.active,
      ) ?? false;
    // A neutral closing sample can rearm the next press. A held trigger
    // (including a press on this very frame) must still be released first.
    const released = (state: XRControllerState | undefined) =>
      !state?.buttons.trigger.pressed &&
      !state?.buttons.trigger.justPressed &&
      (state?.buttons.trigger.rawValue ?? 0) < 0.45;
    const priorMode = this.options.toolMode?.() ?? "clay",
      wasDrawing = !!this.options.stroke?.active;
    this.options.alternate?.update(
      supportState,
      strokeTool,
      !!active &&
        !measurementOwned &&
        !lightOwned &&
        !referenceOwned &&
        (!menuWasOpen || released(supportState)) &&
        !this.shortcuts.menu &&
        !diagnosticOwned &&
        (!anyGrip ||
          (priorMode === "clay" &&
            this.options.alternate.active &&
            supportWorkspaceGrab &&
            !gripBlocksStroke(priorMode))) &&
        !this.menuGripBlocked,
      wasDrawing,
    );
    this.lastTool = this.options.toolMode?.() ?? "clay";
    if (priorMode !== this.lastTool) this.haptics.pulse(strokeTool, "tool", time);
    this.options.sizing?.update(
      strokeTool,
      this.input.states,
      time,
      !!active &&
        !measurementOwned &&
        !lightOwned &&
        !referenceOwned &&
        !menuWasOpen &&
        !this.shortcuts.menu &&
        !diagnosticOwned &&
        !this.grab?.active &&
        !this.layerGrab?.active,
      !!this.options.stroke?.active,
      !!this.options.alternate?.active,
      this.options.stroke?.liveSizing,
    );
    this.sizeRuler?.update(
      this.options.sizing?.ruler?.(time) ?? null,
      strokeTool?.gripTracked ? this.slots[strokeTool.slot].grip.matrixWorld : undefined,
      this.viewer,
      time,
      strokeTool?.handedness === "left",
    );
    this.options.presentationStep?.(
      time,
      !!this.options.lighting?.active ||
        referenceOwned ||
        anyGrip ||
        !!this.grab?.active ||
        !!this.layerGrab?.active ||
        !!this.shortcuts.menu,
      !!active && !measurementOwned && !!strokeTool?.tracked && !!strokeTool.gripTracked,
    );
    this.options.stroke?.update(
      strokeTool,
      strokeTool ? this.slots[strokeTool.slot].ray.matrixWorld : undefined,
      time,
      !!active &&
        !measurementOwned &&
        !lightOwned &&
        !referenceOwned &&
        (!menuWasOpen || released(strokeTool)) &&
        !this.shortcuts.menu &&
        !diagnosticOwned &&
        (!this.grab?.active || (this.lastTool === "clay" && supportWorkspaceGrab)) &&
        !this.layerGrab?.active &&
        !this.menuGripBlocked &&
        !gripBlocksStroke(this.lastTool),
      strokeTool ? this.slots[strokeTool.slot].grip.matrixWorld : undefined,
      supportWorkspaceGrab,
    );
    this.updateBadge(model?.tools, strokeTool, !!active);
    const spinner = this.processingSpinner;
    const toolGrip = strokeTool ? this.slots[strokeTool.slot].grip : undefined;
    spinner.visible = !!(
      active &&
      strokeTool?.gripTracked &&
      toolGrip &&
      this.viewer &&
      this.options.stroke?.processing
    );
    if (spinner.visible && toolGrip && this.viewer) {
      toolGrip.updateWorldMatrix(true, false);
      const position = this.root.worldToLocal(
        spinner.position.setFromMatrixPosition(toolGrip.matrixWorld),
      );
      const { x, y, z } = this.viewer;
      this.spinnerSide.set(z - position.z, 0, position.x - x);
      if (this.spinnerSide.lengthSq() < 1e-8) this.spinnerSide.set(1, 0, 0);
      position.addScaledVector(
        this.spinnerSide.normalize(),
        strokeTool?.handedness === "left" ? -0.07 : 0.07,
      );
      position.y += 0.02;
      spinner.lookAt(this.root.localToWorld(this.spinnerEye.set(x, y, z)));
      spinner.rotateZ((-time * 2 * Math.PI) / 1600);
      const progress = this.options.stroke?.processingProgress ?? 0;
      spinner.material.color.copy(this.spinnerStart).lerp(this.spinnerEnd, progress);
    }
    const issueOwned = this.haptics.flush(strokeTool, time);
    if (
      !issueOwned &&
      wasDrawing !== !!this.options.stroke?.active &&
      (this.options.toolMode?.() === "clay" || this.options.toolMode?.() === "smooth")
    )
      this.haptics.pulse(
        strokeTool,
        this.options.stroke?.active ? "stroke-start" : "stroke-end",
        time,
      );
    if (!issueOwned && this.gesture !== "idle" && this.gesture !== this.lastHapticGesture)
      this.haptics.pulse(
        this.input.byHand(this.gesture === "workspace" ? this.roles.support : this.roles.dominant),
        "grab",
        time,
      );
    this.lastHapticGesture = this.gesture;
    const layersMenu = !!this.options.menus?.layerSelectionActive;
    const selectionDistance =
      this.options.selection?.update(
        strokeTool,
        strokeTool ? this.slots[strokeTool.slot].ray.matrixWorld : undefined,
        time,
        !!active &&
          !measurementOwned &&
          !lightOwned &&
          !referenceOwned &&
          ((layersMenu && menuDistance === null) || (!menuWasOpen && !this.shortcuts.menu)) &&
          !diagnosticOwned &&
          !this.grab?.active &&
          !this.layerGrab?.active &&
          !anyGrip &&
          !this.menuGripBlocked,
        !!active,
        layersMenu,
      ) ?? null;
    if (selectedBefore !== this.options.layers?.().project.activeLayerId)
      this.haptics.pulse(strokeTool, "selection", time);
    if (
      (mode === "transform" || layersMenu || measurementOwned) &&
      strokeTool &&
      ((layersMenu && menuDistance === null) || (!menuWasOpen && !this.shortcuts.menu)) &&
      !diagnosticOwned &&
      !this.grab?.active &&
      !this.layerGrab?.active &&
      !anyGrip &&
      strokeTool.tracked
    ) {
      const slot = this.slots[strokeTool.slot];
      slot.rayVisual.visible = true;
      slot.line.scale.z = (selectionDistance ?? 1.5) / 1.5;
      slot.line.material.color.set(
        measurementOwned ? "#ffe293" : selectionDistance !== null ? "#b4d1ef" : "#79cde5",
      );
    }
    if (this.panel) {
      this.panel.feedback =
        this.resetNoticeUntil > time
          ? "Workspace view reset"
          : this.options.sizing?.feedback ||
            this.options.alternate?.feedback ||
            this.options.selection?.feedback ||
            this.options.stroke?.feedback ||
            (time < this.shortcuts.until ? this.shortcuts.message : "") ||
            feedbackMessage ||
            `Tool: ${this.options.toolMode?.() ?? mode} · Support grip: workspace · Both: rotate/zoom`;
      this.panel.interaction = this.options.stroke?.active
        ? "sculpting"
        : this.shortcuts.menu
          ? "menu"
          : this.layerGrab?.active
            ? "layer-grab"
            : (this.grab?.state ?? "idle");
      this.panel.demand =
        demand ||
        !!this.options.sizing?.feedback ||
        !!this.shortcuts.menu ||
        time < this.shortcuts.until;
      this.panel.support = this.roles.support;
    }
    if (this.options.onboarding?.beams.some(Boolean))
      for (const state of this.input.states) this.paintOnboardingBeam(state);
    this.panel?.paint(time, this.input.states);
    this.inputMs = performance.now() - start;
  }
  stop(): void {
    this.options.onboarding?.stop();
    this.suspendBoolean(false);
    this.options.lighting?.stop();
    this.options.references?.cancel();
    this.shortcuts.reset();
    this.options.menus?.close();
    this.options.stroke?.cancel();
    this.options.alternate?.cancel();
    this.options.sizing?.reset();
    this.options.selection?.cancel();
    this.gesture = "idle";
    this.lastHapticGesture = "idle";
    this.haptics.reset();
    this.menuGripBlocked = false;
    this.resetNoticeUntil = 0;
    this.unbind();
    this.viewer = null;
    this.grab?.cancel();
    this.layerGrab?.cancel();
    this.options.models?.stop();
    this.input.reset();
    this.supportGuide?.hide();
    if (this.badge) this.badge.group.visible = false;
    this.processingSpinner.visible = false;
    this.sizeRuler?.hide();
    this.root.visible = false;
    this.hidPanel = false;
    this.panel?.stop();
    for (const slot of this.slots) {
      slot.feedback.reset();
      slot.halo.visible = false;
      slot.rayVisual.removeFromParent();
      slot.gripVisual.removeFromParent();
      slot.rayVisual.visible = slot.gripVisual.visible = false;
    }
  }
  describe(): string {
    return (
      this.input.states
        .filter((s) => s.connected)
        .map(
          (s) =>
            `${s.handedness}/${s.role}: ${s.tracked ? "tracked" : "pose lost"} · ${s.mapping} · model ${this.options.models?.entries[s.slot].status ?? "simple"} ${this.options.models?.entries[s.slot].asset?.profile ?? ""} · trigger ${s.buttons.trigger.value.toFixed(2)} · grip ${s.buttons.grip.value.toFixed(2)} · stick ${s.stick.x.toFixed(2)},${s.stick.y.toFixed(2)}`,
        )
        .join(" | ") || "No connected controllers. Editing remains disabled."
    );
  }
  dispose(): void {
    this.stop();
    for (const slot of this.slots) {
      slot.ray.removeEventListener("connected", slot.connected);
      slot.ray.removeEventListener("disconnected", slot.disconnected);
      this.root.remove(slot.ray, slot.grip);
    }
    this.processingSpinner.removeFromParent();
    for (const resource of this.resources) resource.dispose();
    this.panel?.dispose();
    this.options.models?.dispose();
    this.supportGuide?.dispose();
    this.badge?.dispose();
    this.sizeRuler?.dispose();
  }
}
