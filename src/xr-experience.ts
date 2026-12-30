import type { Group, Matrix4, Object3D, WebGLRenderer } from "three";
import { ARFrameQuality } from "./xr-ar-quality";
import { XROcclusion } from "./xr-occlusion";
import { TrackedARControls } from "./xr-tracked-ar";
import "./xr-tracked-ar.css";
import { quietClay } from "./clay-audio";
import { FactoryControllerModelProvider } from "./controller-model-provider";
import { ControllerModels } from "./controller-models";
import type { EditorToolState } from "./editor-tool-state";
import { setFluidCaption } from "./fluid-interface";
import type { IndependentLayers } from "./independent-layers";
import type { LightRig } from "./light-rig";
import { questCapture } from "./performance-capture";
import { PhonePassthrough } from "./phone-passthrough";
import type { PrecisionTools } from "./precision-tools";
import type { ReferenceView } from "./reference-view";
import { viewIcon } from "./view-controls";
import { turntableSettings } from "./world-settings";
import { XRAlternateTool } from "./xr-alternate-tool";
import { XRBrushSizing } from "./xr-brush-sizing";
import { XRClayStroke } from "./xr-clay-stroke";
import { XRControllerRoles } from "./xr-controller-roles";
import { XRControllers } from "./xr-controllers";
import { XRDiagnostics } from "./xr-diagnostics";
import { projectHistoryShortcuts } from "./xr-history-shortcuts";
import { XRLayerSelection } from "./xr-layer-selection";
import { XRMenuModel } from "./xr-menu-model";
import { XRMenuView } from "./xr-menu-view";
import { XRMirrorPlane } from "./xr-mirror-plane";
import { XRMoveTool } from "./xr-move-tool";
import { XROnboarding } from "./xr-onboarding";
import type { XREditMetrics, XRSculptureInfo } from "./xr-performance";
import { XRPerformancePanel } from "./xr-performance";
import type { XRSceneRig } from "./xr-scene";
import { XRScreenInput } from "./xr-screen-input";
import "./xr-screen.css";
import { releaseXRResources, XRFrameStats, XRSessionController } from "./xr-session";
import { XRShapeStamp, XRToolInteraction } from "./xr-shape-stamp";
import { XRShortcutView } from "./xr-shortcut-view";
import { XRSupportGuide } from "./xr-support-guide";
import { vrToolTipIcon } from "./xr-tool-icons";
import { XRTubeTool } from "./xr-tube-tool";
import { VR_UI_SCALES, validateVRUIScale } from "./xr-ui-style";
import type { XRInspectionPort } from "./xr-visual-inspection";
export type XRExperienceHooks = {
  components?: Group;
  inspection?: XRInspectionPort;
  precision?: PrecisionTools;
  projectBrowser?: import("./project-browser").ProjectBrowser;
  projectAction?: (action: import("./xr-world-menu").ProjectAction) => Promise<void>;
  projectStatus?: () => string;
  entryResolvable?: () => boolean;
  resolveEntry?: (resumeCamera?: () => void, label?: string) => void;
  blockedReason?: () => string;
  stability?: () => string;
  canEnter: () => boolean;
  lockDesktop: (blocked: boolean) => void;
  restored: () => void;
  hidden: readonly Object3D[];
  tools?: EditorToolState;
  lighting?: LightRig;
  references?: ReferenceView;
  importReferences?: () => void;
  layers?: () => IndependentLayers;
  surfaceSnap?: (
    rayPose: Matrix4,
    transform: import("./transform").VolumeTransform,
  ) => import("./transform").VolumeTransform;
  clearSurfaceSnap?: () => void;
  historyChanged?: (reason?: "brush") => void;
  sculptureInfo?: () => XRSculptureInfo;
};
/** Existing renderer/session bridge. Layer editing uses the existing metadata transaction boundary. */
export class XRExperience {
  readonly session: XRSessionController;
  readonly screen?: XRScreenInput;
  readonly tracking?: TrackedARControls;
  private readonly occlusion = new XROcclusion();
  private readonly arQuality = new ARFrameQuality();
  readonly phone?: PhonePassthrough;
  readonly onboarding: XROnboarding;
  readonly roles = new XRControllerRoles();
  readonly controllers: XRControllers;
  readonly diagnostics: XRDiagnostics;
  readonly stats = new XRFrameStats();
  readonly menus?: XRMenuView;
  readonly tube?: XRTubeTool;
  readonly clay?: XRClayStroke;
  readonly stamp?: XRShapeStamp;
  readonly move?: XRMoveTool;
  readonly interaction?: XRToolInteraction;
  readonly sizing?: XRBrushSizing;
  readonly alternate?: XRAlternateTool;
  readonly selection?: XRLayerSelection;
  readonly supportGuide = new XRSupportGuide();
  readonly shortcutView = new XRShortcutView();
  readonly performancePanel = new XRPerformancePanel();
  private sculpture: XRSculptureInfo = {
    activeResolution: "unknown",
    resolutions: "unknown",
    layerMeshes: 0,
    compositeMeshes: 0,
  };
  private lastPerformance = -Infinity;
  private lastWorkingAreaCheck = -Infinity;
  private workingAreaWarning = "";
  private workingAreaAdvice = "";
  private turntableProject: unknown;
  readonly button: HTMLButtonElement;
  private readonly compactEntry = window.matchMedia("(max-width: 760px)");
  private readonly reason: HTMLElement;
  private readonly metrics: HTMLElement;
  private readonly sourceInfo: HTMLElement;
  private readonly renderMetrics: HTMLElement;
  private statsSession: XRSession | null = null;
  private readonly pauseFrames = () => {
    if (this.statsSession?.visibilityState !== "visible") {
      this.arQuality.pause();
      this.screen?.suspend();
      quietClay();
      this.stats.pause();
    }
  };
  private readonly dismissedEntryReasons = new Set<string>();
  private lastReport = 0;
  private framesWithPose = 0;
  constructor(
    readonly renderer: WebGLRenderer,
    readonly rig: XRSceneRig,
    private readonly hooks: XRExperienceHooks,
    readonly emulated = false,
  ) {
    this.onboarding = new XROnboarding(rig, this.roles, {
      browser: hooks.projectBrowser,
      lighting: hooks.lighting,
      tools: hooks.tools,
    });
    renderer.xr.enabled = true;
    renderer.xr.setReferenceSpaceType("local");
    renderer.xr.setFramebufferScaleFactor(0.8);
    renderer.xr.setFoveation(1);
    if (hooks.tools) this.alternate = new XRAlternateTool(hooks.tools);
    if (hooks.tools) this.sizing = new XRBrushSizing(hooks.tools);
    if (hooks.tools)
      this.menus = new XRMenuView(
        new XRMenuModel(hooks.tools, {
          startPractice: () => this.onboarding.requestPractice(),
          inspection: hooks.inspection,
          precision: hooks.precision,
          projectBrowser: hooks.projectBrowser,
          projectAction: hooks.projectAction,
          projectStatus: hooks.projectStatus,
          lighting: hooks.lighting,
          references: hooks.references,
          importReferences: hooks.importReferences,
          turntable: () => rig.turntable,
          centreTurntable: () => {
            rig.visibleBounds().getCenter(rig.turntable.centre);
          },
          session: () => this.session,
          diagnostics: () => this.diagnostics.expanded,
          toggleDiagnostics: () => {
            this.controllers.setDiagnostics(!this.diagnostics.expanded);
            this.syncDebugControls();
          },
          performance: () => this.performancePanel.enabled,
          togglePerformance: () => {
            const enabled = !this.performancePanel.enabled;
            this.performancePanel.setEnabled(enabled);
            hooks.layers?.().metrics.setEnabled(enabled && this.session.state === "presenting");
            this.syncDebugControls();
          },
        }),
        () => this.onboarding.firstMenuHand(this.diagnostics.hints.mode !== "hidden"),
      );
    const issue = (event: "cancel" | "error") => this.controllers?.reportToolIssue(event);
    if (hooks.tools && hooks.layers)
      this.clay = new XRClayStroke(
        hooks.layers,
        hooks.tools,
        rig.controllerTracking,
        () => {
          hooks.historyChanged?.("brush");
          this.refreshSculptureInfo();
        },
        issue,
        () => !!this.sizing?.changing,
        rig.workspaceRoot,
      );
    if (hooks.tools && hooks.layers && this.clay) {
      this.move = new XRMoveTool(
        hooks.layers,
        hooks.tools,
        rig.controllerTracking,
        (event) =>
          this.controllers.haptics.pulse(
            this.controllers.input.byHand(this.roles.dominant),
            event === "grab" ? "grab" : "stroke-end",
          ),
        () => {
          hooks.historyChanged?.();
          this.refreshSculptureInfo();
        },
        issue,
      );
      this.stamp = new XRShapeStamp(
        hooks.layers,
        hooks.tools,
        rig.controllerTracking,
        () => {
          this.controllers.haptics.pulse(
            this.controllers.input.byHand(this.roles.dominant),
            "stamp",
          );
          hooks.historyChanged?.();
          this.refreshSculptureInfo();
        },
        issue,
      );
      this.tube = new XRTubeTool(
        hooks.layers,
        hooks.tools,
        rig.controllerTracking,
        () => {
          hooks.historyChanged?.();
          this.refreshSculptureInfo();
        },
        issue,
      );
      this.interaction = new XRToolInteraction(
        hooks.tools,
        this.clay,
        this.stamp,
        this.move,
        new XRMirrorPlane(hooks.tools, rig.controllerTracking),
        this.tube,
      );
    }
    if (hooks.tools && hooks.layers)
      this.selection = new XRLayerSelection(hooks.layers, hooks.tools, rig.controllerTracking);
    this.diagnostics = new XRDiagnostics();
    this.controllers = new XRControllers(
      renderer.xr,
      rig.controllerTracking,
      this.roles,
      this.diagnostics,
      () => this.syncDebugControls(),
      {
        precision: hooks.precision,
        onboarding: this.onboarding,
        supportGuide: this.supportGuide,
        lighting: hooks.lighting,
        references: hooks.references,
        alternate: this.alternate,
        selection: this.selection,
        sizing: this.sizing,
        stroke: this.interaction,
        toolMode: () => hooks.tools?.active ?? "clay",
        menus: this.menus,
        shortcuts: {
          interactiveMenus: !!this.menus,
          commands: hooks.layers
            ? projectHistoryShortcuts(hooks.layers, () => {
                this.controllers.haptics.pulse(
                  this.controllers.input.byHand(this.roles.support),
                  "history",
                );
                hooks.historyChanged?.();
                this.sculpture = hooks.sculptureInfo?.() ?? this.sculpture;
              })
            : undefined,
        },
        layers: hooks.layers,
        surfaceSnap: hooks.surfaceSnap,
        clearSurfaceSnap: hooks.clearSurfaceSnap,
        presentationStep: (time, blocked, visible) => {
          const layers = hooks.layers?.();
          if (!layers) return;
          if (this.turntableProject !== layers.project) {
            if (hooks.references) {
              hooks.references.editing = false;
              hooks.references.cancel();
            }
            hooks.lighting?.stop();
            rig.turntable.stop();
            this.turntableProject = layers.project;
          }
          const unsupported =
            !!this.interaction?.active &&
            ![
              "clay",
              "smooth",
              "flatten",
              "inflate",
              "scrape",
              "pinch",
              "crease",
              "stamp",
            ].includes(hooks.tools?.active ?? "");
          rig.turntable.step(
            time,
            turntableSettings(layers.display.world),
            blocked || unsupported || !!this.interaction?.mirror?.active,
            visible,
          );
        },
        workspace: rig.workspaceRoot,
        models: new ControllerModels(new FactoryControllerModelProvider()),
        resetView: () => rig.resetWorkspaceView(),
        setPerformance: (enabled) => {
          this.performancePanel.setEnabled(enabled);
          hooks.layers?.().metrics.setEnabled(enabled && this.session.state === "presenting");
        },
      },
    );
    const header = document.querySelector("#xr-entry-slot")!,
      panel = document.querySelector("#xr-diagnostics-slot")!,
      tips = document.querySelector("#xr-tips-slot")!;
    header.innerHTML = `
      <button type="button" id="enter-vr" aria-describedby="xr-entry-status" disabled>${viewIcon("headset")}${viewIcon("selected")}<span class="xr-caption"><span class="fluid-text">Checking…</span></span></button>
      <label class="xr-switch" hidden>${viewIcon("down")}
        <select id="xr-environment" aria-label="Environment" title="Choose Studio or Passthrough" aria-describedby="xr-environment-help">
          <option value="studio">Studio</option><option value="passthrough">Passthrough</option>
        </select>
      </label>
      <a id="xr-setup" hidden href="${import.meta.env.BASE_URL}read-the-docs/quest.html#section-2" target="_blank" rel="noopener" title="Set up VR or passthrough (opens in a new tab)" aria-label="XR setup in a new tab">${viewIcon("headset")}XR setup</a>
      <span id="xr-entry-status" hidden><span id="xr-entry-message" role="status"></span><button type="button" id="xr-dismiss-entry" aria-label="Dismiss XR entry message" title="Dismiss">×</button></span>`;
    panel.innerHTML =
      '<details class="xr-diagnostics"><summary>XR &amp; diagnostics</summary><p id="xr-environment-help" role="status"></p><p id="xr-reason" role="status"></p><p id="xr-session-state"></p><label for="xr-tool-hand" title="Choose which controller you use to paint and sculpt your stuff with.">DOMINANT TOOL HAND</label><select id="xr-tool-hand" title="Choose which controller you use to paint and sculpt your stuff with." aria-description="Choose which controller you use to paint and sculpt your stuff with."><option value="right">Right tool / Left support</option><option value="left">Left tool / Right support</option></select><label><input type="checkbox" id="xr-show-diagnostics" checked> Show in-headset diagnostics</label><label for="xr-controller-display">CONTROLLER DISPLAY</label><select id="xr-controller-display"><option value="realistic">Realistic · fallback indicators</option><option value="simple">Simple indicators</option><option value="minimal">Minimal tool indicators</option></select><label for="xr-ui-scale">VR UI SIZE</label><select id="xr-ui-scale"><option value="normal" selected>Default</option><option value="large">Large</option></select><label for="xr-hints">CONTROL HINTS</label><select id="xr-hints"><option value="hidden">Hidden</option><option value="on-demand" selected>On demand · point at card / touch stick</option><option value="always">Always visible</option></select><label><input id="xr-haptics" type="checkbox" checked> Subtle controller haptics</label><label><input id="xr-show-performance" type="checkbox"> Show VR performance</label><button type="button" id="xr-reset-workspace" disabled>Reset Workspace View</button><output id="xr-metrics">XR frame diagnostics appear during a session.</output><p id="xr-input-sources"></p><output id="xr-render-metrics">Performance sampling is off.</output><details id="session-resources"><summary>Session resource estimates</summary><output id="stability-status"></output></details></details>';
    tips.innerHTML = `<details class="xr-tips">
        <summary>Controller tips</summary>
        <p><a href="${import.meta.env.BASE_URL}read-the-docs/" target="_blank" rel="noopener" aria-label="Help — opens in a new tab">Help ↗</a> has walkthroughs and the full VR controls.</p>
        <ul>
          <li><strong><svg aria-hidden="true" viewBox="-32 -32 64 64"><path d="M-27-8 0-23 27-8 0 7ZM-27 3 0 18 27 3M-27 14 0 29 27 14"/></svg> Pick a layer</strong><p>Point at a layer and tap the Tool trigger. Mint bounds show your selection.</p></li>
          <li><strong>${vrToolTipIcon("transform")} Transform Layer</strong><p>Hold Tool grip to move or turn the selected layer. Release to keep the change.</p></li>
          <li><strong>Move around</strong><p>Use Support grip to move the workspace. Use both grips to turn or scale it.</p></li>
          <li><strong>Quick shortcuts</strong><p>Tap the Support stick left to undo or right to redo. Hold up for the tool palette or down for Layers. Release the stick to close.</p></li>
          <li><strong>Primary tool</strong><p>Hold the Support stick up for the tool palette. Point at a brush and tap the Tool trigger. The tick shows your primary tool. Release the stick to sculpt.</p></li>
          <li><strong>Secondary brush</strong><p>In the palette, point at Smooth and tap the Support trigger. A triangle marks your alternate. Release the trigger and stick, then hold the Support trigger to use Smooth. The amber ring stays until you let go and finish your stroke.</p></li>
          <li><strong>Change mode</strong><p>Double-tap A on the right Tool hand or X on the left to switch between Add and Subtract or Paint and Erase. The mode stays selected for the next stroke.</p></li>
          <li><strong>Keep Options open</strong><p>With the stick centred, tap A or X once. Settings stay open until you tap again or choose Close. You can also hold the Support stick up and choose the sliders in the middle of the lower row.</p></li>
          <li><strong>More controls</strong><p>Choose Build to make, measure or inspect a model. World changes the workspace. Project opens in VR. My Shapes inside Project exits to the browser.</p></li>
          <li><strong>${vrToolTipIcon("move")} Move</strong><p>Hold Tool trigger, pull or twist your wrist, then release. Flick the Tool stick up or down to resize your brush.</p></li>
          <li><strong>${vrToolTipIcon("clay")} Clay and ${vrToolTipIcon("smooth")} Smooth</strong><p>Hold Tool trigger to sculpt at the controller tip. The badge shows + for Add and − for Subtract. With Opposite assigned, hold the Support trigger to reverse the mode temporarily.</p></li>
          <li><strong>${vrToolTipIcon("stamp")} Stamp</strong><p>Tap Tool trigger for one stamp. In Continuous mode, hold it to lay down a trail.</p></li>
        </ul>
      </details>`;
    document.querySelector("#xr-dismiss-entry")!.addEventListener("click", () => {
      this.dismissedEntryReasons.add(this.button.title);
      this.refreshButton();
    });
    this.button = document.querySelector<HTMLButtonElement>("#enter-vr")!;
    this.reason = document.querySelector("#xr-reason")!;
    this.metrics = document.querySelector("#xr-metrics")!;
    this.sourceInfo = document.querySelector("#xr-input-sources")!;
    this.renderMetrics = document.querySelector("#xr-render-metrics")!;
    if (hooks.tools && hooks.layers)
      this.screen = new XRScreenInput(
        rig,
        hooks.tools,
        () => renderer.xr.getReferenceSpace(),
        (reason) => {
          hooks.historyChanged?.(reason);
          this.refreshSculptureInfo();
        },
        () => (this.phone?.active ? this.phone.exit() : void this.session.exit()),
      );
    if (this.screen && hooks.layers && hooks.components) {
      this.tracking = new TrackedARControls(
        rig,
        this.screen,
        hooks.layers,
        hooks.components,
        this.occlusion,
        renderer,
      );
      this.screen.tracking = this.tracking;
    }
    this.session = new XRSessionController(renderer.xr, {
      screenOverlay: navigator.maxTouchPoints > 0 ? this.screen?.root : undefined,
      arFailed: () => this.phone?.show(true),
      prepare: () => {
        this.statsSession = this.session.session;
        this.statsSession?.addEventListener("visibilitychange", this.pauseFrames);
        this.applyUIScale();
        this.rig.enter(hooks.hidden, this.session.activeEnvironment ?? "studio");
        this.supportGuide.mesh.material.depthTest =
          this.session.activeEnvironment !== "passthrough";
        if (this.session.activeEnvironment === "passthrough" && this.statsSession)
          this.occlusion.start(this.statsSession, rig.trackingOrigin);
        this.sculpture = hooks.sculptureInfo?.() ?? this.sculpture;
        rig.overlays.add(this.performancePanel.mesh, this.shortcutView.mesh);
        this.shortcutView.start();
        if (this.menus) {
          rig.overlays.add(this.menus.mesh);
          this.menus.start();
        }
        this.performancePanel.start();
        hooks.layers?.().metrics.setEnabled(this.performancePanel.enabled);
        this.lastPerformance = -Infinity;
        this.lastWorkingAreaCheck = -Infinity;
        this.workingAreaWarning = this.workingAreaAdvice = "";
        this.arQuality.reset();
        this.stats.reset();
        this.framesWithPose = 0;
      },
      restore: () => {
        const session = this.statsSession;
        this.statsSession = null;
        releaseXRResources(
          () => quietClay(),
          () => questCapture.stop(),
          () => session?.removeEventListener("visibilitychange", this.pauseFrames),
          () => this.menus?.stop(),
          () => this.shortcutView.stop(),
          () => this.performancePanel.stop(),
          () => this.screen?.stop(),
          () => this.occlusion.stop(),
          () => this.controllers.stop(),
          () => hooks.lighting?.stop(),
          () => hooks.references?.clear(),
          () => hooks.tools?.clearMoveSelection(),
          () => hooks.layers?.().metrics.setEnabled(false),
          () => this.rig.exit(),
          () => hooks.restored(),
        );
      },
      changed: () => this.update(),
    });
    this.syncDebugControls();
    document
      .querySelector<HTMLSelectElement>("#xr-environment")!
      .addEventListener("change", (event) => {
        void this.session.select(
          (event.target as HTMLSelectElement).value as "studio" | "passthrough",
        );
      });
    if (navigator.maxTouchPoints > 0 && this.screen) {
      this.phone = new PhonePassthrough(this, this.screen, hooks);
      // Some phones advertise both immersive modes. Prefer the handheld
      // view initially, while preserving any subsequent choice of Studio.
      if (
        this.compactEntry.matches ||
        window.matchMedia("(max-height: 620px) and (pointer: coarse)").matches
      )
        this.session.environment = "passthrough";
    }
    this.button.addEventListener("click", () => this.toggleEntry());
    const resizeEntry = () => this.updateEntryLabel();
    this.compactEntry.addEventListener("change", resizeEntry);
    import.meta.hot?.dispose(() => this.compactEntry.removeEventListener("change", resizeEntry));
    document
      .querySelector<HTMLSelectElement>("#xr-tool-hand")!
      .addEventListener("change", (event) =>
        this.controllers.setDominant((event.target as HTMLSelectElement).value),
      );
    document
      .querySelector<HTMLSelectElement>("#xr-controller-display")!
      .addEventListener("change", (event) =>
        this.controllers.setDisplay((event.target as HTMLSelectElement).value),
      );
    document
      .querySelector<HTMLSelectElement>("#xr-ui-scale")!
      .addEventListener("change", (event) => {
        const l = this.hooks.layers?.();
        if (l) {
          l.display.vrUiScale = validateVRUIScale((event.target as HTMLSelectElement).value);
          this.applyUIScale();
          this.hooks.tools?.port.changed();
        }
      });
    document
      .querySelector<HTMLSelectElement>("#xr-hints")!
      .addEventListener("change", (event) =>
        this.controllers.setHints((event.target as HTMLSelectElement).value),
      );
    document
      .querySelector<HTMLInputElement>("#xr-haptics")!
      .addEventListener(
        "change",
        (event) => (this.controllers.haptics.enabled = (event.target as HTMLInputElement).checked),
      );
    document
      .querySelector<HTMLInputElement>("#xr-show-performance")!
      .addEventListener("change", (event) =>
        this.controllers.setPerformance((event.target as HTMLInputElement).checked),
      );
    document
      .querySelector("#xr-reset-workspace")!
      .addEventListener("click", () => this.controllers.resetWorkspaceView());
    document
      .querySelector<HTMLInputElement>("#xr-show-diagnostics")!
      .addEventListener("change", (event) =>
        this.controllers.setDiagnostics((event.target as HTMLInputElement).checked),
      );
  }
  private applyUIScale(): void {
    const world = this.hooks.layers?.().display.world;
    if (world) this.rig.applyWorldSettings(world);
    const size = this.hooks.layers?.().display.vrUiScale ?? "normal",
      scale = VR_UI_SCALES[size];
    this.diagnostics.setUIScale(scale);
    this.performancePanel.setUIScale(scale);
    this.shortcutView.mesh.scale.setScalar(scale);
    const select = document.querySelector<HTMLSelectElement>("#xr-ui-scale");
    if (select && select.value !== size) select.value = size;
  }
  private syncDebugControls(): void {
    const hand = document.querySelector<HTMLSelectElement>("#xr-tool-hand"),
      show = document.querySelector<HTMLInputElement>("#xr-show-diagnostics");
    if (hand) hand.value = this.roles.dominant;
    if (show) show.checked = this.diagnostics.expanded;
    const display = document.querySelector<HTMLSelectElement>("#xr-controller-display"),
      hints = document.querySelector<HTMLSelectElement>("#xr-hints");
    if (display) display.value = this.controllers.displayMode;
    if (hints) hints.value = this.diagnostics.hints.mode;
    const perf = document.querySelector<HTMLInputElement>("#xr-show-performance");
    if (perf) perf.checked = this.performancePanel.enabled;
  }
  toggleEntry(): void {
    if (this.phone?.active) return;
    if (this.phone && this.session.state === "unavailable") {
      this.phone.show();
      return;
    }
    if (this.session.state === "presenting") void this.session.exit();
    else if (this.hooks.canEnter()) void this.session.enter();
    else if (this.hooks.entryResolvable?.()) this.hooks.resolveEntry?.();
  }
  get blocking(): boolean {
    return this.session.blocking || !!this.phone?.active;
  }
  async check(): Promise<void> {
    if (!this.blocking) await this.session.check(window.isSecureContext, navigator.xr);
  }
  refreshButton(): void {
    this.applyUIScale();
    const s = this.session;
    if (s.state === "ready") {
      const busy = !this.hooks.canEnter();
      this.button.disabled = busy && !this.hooks.entryResolvable?.();
      this.button.title = busy
        ? (this.hooks.blockedReason?.() ??
          "Finish the current project operation or wait for the Boolean preview before entering XR.")
        : s.reason;
    }
    const status = document.querySelector<HTMLElement>("#xr-entry-status")!;
    const show =
      this.button.disabled &&
      s.state === "ready" &&
      !this.dismissedEntryReasons.has(this.button.title);
    if (status.hidden === show) status.hidden = !show;
    const message = document.querySelector<HTMLElement>("#xr-entry-message")!,
      text = show ? this.button.title : "";
    if (message.textContent !== text) message.textContent = text;
  }
  private updateEntryLabel(): void {
    const s = this.session;
    const { studio } = s.availability;
    const ar = s.environment === "passthrough" || (!!this.phone && !studio.supported);
    const name = ar ? (this.phone || this.compactEntry.matches ? "AR" : "Passthrough") : "Studio";
    this.button.dataset.mode = ar ? "ar" : "vr";
    const labels = {
      checking: "Checking…",
      requesting: "Starting…",
      presenting: `Exit ${name}`,
      ending: "Exiting…",
      ready: `Enter ${name}`,
      unavailable: "AR options",
    };
    setFluidCaption(this.button.querySelector<HTMLElement>(".xr-caption")!, labels[s.state]);
  }
  private update(): void {
    const s = this.session;
    if (s.state === "presenting" && s.session) {
      if (s.activeEnvironment === "passthrough") this.screen?.start(s.session);
      if (!this.screen?.overlay) this.controllers.start(s.session);
    }
    const { studio, passthrough } = s.availability;
    const select = document.querySelector<HTMLSelectElement>("#xr-environment")!;
    select.value = s.environment;
    select.hidden = !studio.supported || !passthrough.supported;
    select.parentElement!.hidden = select.hidden;
    select.disabled = s.state === "checking" || s.state === "requesting" || s.state === "ending";
    const setup = document.querySelector<HTMLAnchorElement>("#xr-setup")!;
    this.button.hidden = !this.phone && s.state === "unavailable";
    setup.hidden = !this.button.hidden;
    document.querySelector("#xr-environment-help")!.textContent = s.availability.passthrough
      .supported
      ? "Exit to change environment. Choose the arrow beside Enter to switch modes."
      : s.availability.passthrough.reason;
    this.updateEntryLabel();
    this.button.disabled =
      s.state !== "ready" && s.state !== "presenting" && !(this.phone && s.state === "unavailable");
    this.button.title = this.phone && s.state === "unavailable" ? passthrough.reason : s.reason;
    this.reason.textContent = (this.emulated ? "EMULATED QUEST 3 · " : "") + s.reason;
    document.querySelector<HTMLSelectElement>("#xr-tool-hand")!.disabled =
      s.state === "requesting" || s.state === "ending";
    document.querySelector<HTMLButtonElement>("#xr-reset-workspace")!.disabled =
      s.state !== "presenting";
    document.querySelector("#xr-session-state")!.textContent =
      `Session: ${s.state} · Secure context: ${window.isSecureContext ? "yes" : "no"} · WebXR API: ${navigator.xr ? "available" : "absent"}${s.session ? ` · Blend: ${s.session.environmentBlendMode}` : ""}`;
    this.hooks.lockDesktop(this.blocking);
    this.refreshButton();
  }
  frame(time: number, frame: XRFrame): void {
    this.applyUIScale();
    const reference = this.renderer.xr.getReferenceSpace(),
      pose = reference ? (frame.getViewerPose(reference) ?? null) : null;
    // Some phones grant single-view AR without granting the DOM controls.
    // Use the same phone fit there instead of a headset's horizontal forward vector.
    const phoneWithoutOverlay =
      !!this.phone &&
      !this.screen?.overlay &&
      this.session.activeEnvironment === "passthrough" &&
      pose?.views.length === 1 &&
      !Array.from(frame.session.inputSources).some(
        (source) => source.targetRayMode === "tracked-pointer",
      );
    if (phoneWithoutOverlay) this.occlusion.enabled = false;
    const phoneAR = this.screen?.overlay && this.session.activeEnvironment === "passthrough";
    if (phoneAR && pose && !pose.emulatedPosition && frame.session.visibilityState === "visible")
      this.arQuality.frame(time, (frame.session as XRSession & { frameRate?: number }).frameRate);
    else this.arQuality.pause();
    this.occlusion.reduced = !!phoneAR && this.arQuality.reduced;
    this.occlusion.frame(frame, pose, phoneAR && this.tracking?.checkingEdge);
    if (this.screen && (this.screen.overlay || phoneWithoutOverlay)) {
      if (this.screen.overlay) this.tracking?.update(frame, reference, pose);
      this.screen.frame(pose?.views[0], pose?.emulatedPosition);
      this.rig.controllerTracking.visible = !!pose && performance.now() < this.screen.outlineUntil;
      if (this.rig.controllerTracking.visible) this.selection?.showScreenSelection();
      if (pose) this.stats.frame(time);
      else this.stats.pause();
      return;
    }
    if (pose) {
      this.rig.placeFirstView(pose.transform.position, pose.transform.orientation);
      this.controllers.placePanel(pose.transform.position, pose.transform.orientation);
      this.performancePanel.place(pose.transform.position, pose.transform.orientation);
      this.shortcutView.place(pose.transform.position, pose.transform.orientation);
      this.menus?.place(pose.transform.position, pose.transform.orientation);
      this.framesWithPose++;
    }
    this.controllers.setGuideViewer(pose?.transform.position ?? null);
    this.onboarding.setPose(
      pose?.transform ?? null,
      VR_UI_SCALES[this.hooks.layers?.().display.vrUiScale ?? "normal"],
    );
    this.controllers.update(time);
    this.performancePanel.mesh.visible =
      !!pose && this.performancePanel.enabled && !this.onboarding.exclusive;
    if (this.screen && performance.now() < this.screen.outlineUntil)
      this.selection?.showScreenSelection();
    const feedback = this.hooks.precision?.primitives.placing
      ? this.hooks.precision.primitives.feedback
      : this.hooks.precision?.active
        ? this.hooks.precision.feedback
        : this.hooks.tools?.active === "move" && this.move?.notifying
          ? this.move.feedback
          : this.sizing?.feedback || this.alternate?.feedback || this.interaction?.feedback;
    if (
      !this.interaction?.active &&
      ["clay", "smooth"].includes(this.hooks.tools?.active ?? "") &&
      this.session.session?.visibilityState === "visible" &&
      time - this.lastWorkingAreaCheck >= 1000
    ) {
      this.lastWorkingAreaCheck = time;
      const editor = this.hooks.layers?.();
      if (!editor?.drawing) {
        const sparse = editor?.sparseDiagnostics();
        this.workingAreaWarning = sparse?.capacityWarning ?? "";
        this.workingAreaAdvice = sparse?.capacityAdvice ?? "";
      }
    }
    const idle = !feedback && !this.selection?.feedback && !this.controllers.grab?.active;
    const showWorkingArea =
      idle &&
      !!this.workingAreaWarning &&
      ["clay", "smooth"].includes(this.hooks.tools?.active ?? "");
    const confirmation = this.onboarding.confirmation(time);
    const showFeedback =
      this.session.session?.visibilityState === "visible" &&
      !this.interaction?.active &&
      !this.onboarding.exclusive;
    const support = this.onboarding.menuHint(
      this.controllers,
      time,
      showFeedback &&
        idle &&
        !!this.menus &&
        this.diagnostics.hints.mode !== "hidden" &&
        !showWorkingArea &&
        !confirmation &&
        !this.controllers.layerGrab?.active,
    );
    this.shortcutView.paint(
      this.controllers.shortcuts,
      time,
      showFeedback,
      !this.menus,
      feedback
        ? `Tool: ${this.hooks.tools?.active === "clay" ? `Clay ${this.hooks.tools.port.settings().mode === "subtract" ? "SUBTRACT" : "ADD"}${this.alternate?.active ? " (alternate)" : ""}` : (this.hooks.tools?.active ?? "clay")} · ${feedback}`
        : showWorkingArea
          ? this.workingAreaWarning
          : confirmation,
      showWorkingArea
        ? this.workingAreaAdvice
        : confirmation
          ? "Your original project is still open"
          : this.selection?.feedback
            ? this.controllers.layerGrab?.active
              ? "Release Tool grip to commit · Undo available"
              : this.controllers.grab?.active
                ? "Workspace navigation · project unchanged"
                : "Trigger selects · Tool grip moves/rotates"
            : this.move?.liveSizing === "move-falloff"
              ? "Tool stick · Up softer / Down firmer"
              : "Tool stick · Up grows / Down shrinks",
      support,
    );
    if (this.session.session?.visibilityState === "visible") this.stats.frame(time);
    else this.stats.pause();
    if (time - this.lastReport >= 1000) {
      this.lastReport = time;
      this.metrics.textContent = `${this.emulated ? "EMULATOR · " : ""}${this.stats.fps.toFixed(1)} FPS · interval ${this.stats.averageMs.toFixed(2)} ms · p95 ${this.stats.p95Ms.toFixed(2)} ms · JS render ${this.stats.cpuMs.toFixed(2)} ms · ${this.framesWithPose} tracked frames · ${this.controllers.grab?.state ?? "idle"} · input/debug ${this.controllers.inputMs.toFixed(3)} ms · ${this.rig.workspaceRoot.scale.x.toFixed(4)} m / model unit`;
      this.metrics.dataset.frames = String(this.stats.frames);
      this.metrics.dataset.fps = String(this.stats.fps);
      this.sourceInfo.textContent = this.controllers.describe();
    }
  }
  refreshSculptureInfo(): void {
    this.sculpture = this.hooks.sculptureInfo?.() ?? this.sculpture;
  }
  private editMetrics(): XREditMetrics | undefined {
    const layers = this.hooks.layers?.(),
      tools = this.hooks.tools;
    if (!layers || !tools) return;
    const m = layers.metrics;
    const heap = (performance as Performance & { memory?: { usedJSHeapSize?: number } }).memory
      ?.usedJSHeapSize;
    const runtime = layers.active,
      v = runtime.volume,
      b = v.bounds;
    return {
      stability: this.hooks.stability?.(),
      move: this.move
        ? {
            milliseconds: this.move.lastMs,
            p95: m.movePreview.summary().p95,
            vertices: this.move.preview.affectedVertices,
            chunks: this.move.preview.affectedChunks,
            active: this.move.active,
            committing: layers.deforming,
            commitMs: layers.lastMoveStats?.wallMs ?? null,
            commitVoxels: layers.lastMoveStats?.changedVoxels ?? 0,
          }
        : undefined,
      allocation: {
        dimensions: v.dimensions.join("×"),
        bounds:
          b.min.map((n) => n.toFixed(1)).join(",") +
          " → " +
          b.max.map((n) => n.toFixed(1)).join(","),
        samples: v.dimensions.reduce((a, b) => a * b, 1),
        chunks: runtime.mesher.allocatedChunks,
        storageBytes: v.dimensions.reduce((a, b) => a * b, 1) * 8,
        expansions: runtime.expansions,
        lastMs: runtime.lastExpansionMs,
      },
      tool: tools.active,
      radius: tools.brushRadius,
      brush: m.brush.summary(),
      remesh: m.remesh.summary(),
      path: m.path.summary(),
      stroke: m.stroke.summary(),
      xrStroke: m.xrStroke.summary(),
      pendingChunks: layers.pendingChunks,
      replayRemaining: this.clay?.session.replayRemaining ?? 0,
      memory: m.memory(layers.trackedBytes, heap),
    };
  }
  finishFrame(cpuMs: number): void {
    this.stats.cpuMs = cpuMs;
    const time = performance.now();
    questCapture.tick(
      time,
      cpuMs,
      this.controllers.inputMs,
      this.hooks.layers?.().pendingChunks ?? 0,
    );
    if (
      (this.performancePanel.enabled || questCapture.active) &&
      this.session.state === "presenting" &&
      time - this.lastPerformance >= 500
    ) {
      this.lastPerformance = time;
      const render = this.renderer.info.render,
        edit = this.editMetrics(),
        sparse = this.hooks.layers?.().sparseDiagnostics();
      questCapture.sample(time, {
        mode: "xr",
        lastSave: this.hooks.projectBrowser?.lastSave
          ? { ...this.hooks.projectBrowser.lastSave }
          : undefined,
        sparse,
        edit,
        resources: this.hooks.layers?.().resourceStats(),
        renderer: {
          ...this.renderer.info.memory,
          calls: render.calls,
          triangles: render.triangles,
        },
      });
      this.renderMetrics.textContent = `Last frame: ${render.calls} draw calls · ${render.triangles.toLocaleString()} rendered triangles · active ${this.sculpture.activeResolution} · visible meshes ${this.sculpture.layerMeshes} layer / ${this.sculpture.compositeMeshes} composite · peak ${this.stats.maxMs.toFixed(2)} ms · median ${this.stats.medianMs.toFixed(2)} · p99 ${this.stats.p99Ms?.toFixed(2) ?? "n/a"} ms · spikes ${this.stats.recentSpikes} recent / ${this.stats.spikes} session${edit ? ` · ${edit.tool} radius ${edit.radius.toFixed(3)} · brush ${edit.brush.latest.toFixed(2)} ms · remesh ${edit.remesh.latest.toFixed(2)} ms · dirty ${edit.pendingChunks} / replay ${edit.replayRemaining}` : ""}`;
      this.performancePanel.paint(time, {
        edit,
        sparse,
        medianMs: this.stats.medianMs,
        p99Ms: this.stats.p99Ms,
        sampleCount: this.stats.sampleCount,
        recentSpikes: this.stats.recentSpikes,
        fps: this.stats.fps,
        averageMs: this.stats.averageMs,
        latestMs: this.stats.latestMs,
        maxMs: this.stats.maxMs,
        p95Ms: this.stats.p95Ms,
        spikes: this.stats.spikes,
        cpuMs,
        inputMs: this.controllers.inputMs,
        calls: render.calls,
        triangles: render.triangles,
        sculpture: this.sculpture,
      });
    }
  }
}
