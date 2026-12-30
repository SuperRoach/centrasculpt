import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { TransformControls } from "three/addons/controls/TransformControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import whatsNew from "../WHATS_NEW.md?raw";
import { AppLifecycle } from "./app-lifecycle";
import { partOwner } from "./assembly";
import { exportPartSTL, partBounds, previewAssembly } from "./assembly-tools";
import { assemblyUI } from "./assembly-ui";
import { type BakePlan, yieldBake } from "./bake";
import { BooleanGrid, previewProcessing } from "./boolean-grid";
import { fineBrushMinimum } from "./brush-settings";
import { installSound, land, quietClay, spray } from "./clay-audio";
import { ClayStrokeSession } from "./clay-stroke-session";
import { clayCreationOptions, newClayVolume } from "./clay-volume";
import { ComponentTransformTool } from "./component-transform";
import { componentUI } from "./component-ui";
import { ComponentView } from "./component-view";
import { installDesktopColourPicker } from "./desktop-colour-picker";
import { mountDesktopExport } from "./desktop-export";
import { desktopFiles } from "./desktop-files";
import {
  type CameraView,
  flipDesktopView,
  frameAgentBounds,
  setDesktopView,
} from "./desktop-navigation";
import { DesktopPreviewPerformance } from "./desktop-preview-performance";
import { bindDesktopSavePress } from "./desktop-save-press";
import { DesktopTubeTool } from "./desktop-tube-tool";
import { detachableWindows } from "./detachable-windows";
import { inspectRegion } from "./detail-inspection-ui";
import { LayerDisplayPreferences } from "./display-preferences";
import { requiredElement } from "./dom";
import { EditorToolState } from "./editor-tool-state";
import { EnclosureControls } from "./enclosure-controls";
import { enclosureUI } from "./enclosure-ui";
import { EnclosureViewportGuide } from "./enclosure-viewport-guide";
import { exportFilename } from "./export-filename";
import { ExportWork } from "./export-mesh";
import { exportInterruption } from "./export-outcome";
import { setFluidCaption } from "./fluid-interface";
import { startGraphics } from "./graphics-recovery";
import { IndependentLayers } from "./independent-layers";
import { createInspectionPort } from "./inspection-port";
import type { EditorMode } from "./interaction";
import { handleLayerDeleteShortcut, InputOwnership } from "./interaction";
import { DesktopLayerPalette } from "./layer-palette";
import { pickEditableLayer } from "./layer-picking";
import type { LayerOperation } from "./layers";
import { createBaseProject, SdfLayer } from "./layers";
import { renameNative } from "./library-codec";
import { prepareLibrary } from "./library-worker-client";
import { LightRig } from "./light-rig";
import { lightingUI } from "./lighting-ui";
import { ModellingAPI, type ModellingCommand } from "./modelling-api";
import { questCapture } from "./performance-capture";
import { installPersonalShapes } from "./personal-shape-ui";
import { personalStampSource } from "./personal-stamp";
import { PrecisionTools } from "./precision-tools";
import { precisionUI } from "./precision-ui";
import { PrimitiveDraftPreview } from "./primitive-preview";
import { primitiveUI } from "./primitive-ui";
import { printerPanel } from "./printer";
import { cameraForProjectSave, type ProjectSettings } from "./project";
import { ProjectBrowser } from "./project-browser";
import { suggestedProjectName } from "./project-files";
import { ProjectLibrary } from "./project-library";
import { renderProjectLibrary } from "./project-library-ui";
import { mountProjectOpen } from "./project-open";
import { encodeManualProject, RecoveryMemoryError } from "./project-snapshot";
import { stagingView } from "./project-staging";
import { captureProjectThumbnail } from "./project-thumbnail";
import { leaveForProject, showProjectAction } from "./project-workflow";
import { mountInstall } from "./pwa";
import { questHandoff } from "./quest-handoff";
import { RecoveryController } from "./recovery";
import { encodeRecovery, evictEncodedRecords } from "./recovery-client";
import { IndexedRecoveryStore } from "./recovery-store";
import { mountRecoveryUI } from "./recovery-ui";
import { ReferenceTransformTool } from "./reference-transform";
import { referenceUI } from "./reference-ui";
import { ReferenceView } from "./reference-view";
import { RENDER_STYLES, type RenderStyle, validateRenderStyle } from "./render-style";
import { DEFAULT_RESOLUTION } from "./resolution";
import { mountRegions } from "./sculpt-detail-ui";
import { desktopGuide, sculptTarget, selectionAdvice } from "./sculpt-guide";
import { bindSculptTouch } from "./sculpt-touch";
import { mountWorkspace } from "./sculpt-workspace";
import { reflectPoint } from "./sdf";
import { applyKeyShadowState, fitKeyShadowFrustum, shouldCastKeyShadow } from "./shadows";
import { placeShapeOnSurface, StampClickGesture } from "./shape-placement";
import { ShapeGhost } from "./shape-preview";
import { ShapeRotationTool } from "./shape-rotation";
import { createShapeLibraryUI } from "./shape-ui";
import type { ShapeDefinition } from "./shapes";
import { SparseSDFVolume } from "./sparse-sdf";
import { StabilityMetrics } from "./stability-metrics";
import {
  hitInParentSpace,
  raycastBoundsAlignment,
  raycastSceneAlignment,
  raycastSurface,
  type SurfaceSnapHit,
  type SurfaceSnapTarget,
  snappedPose,
} from "./surface-snapping";
import {
  copyTransform,
  hasUniformScale,
  identityTransform,
  transformMatrix,
  uniformScale,
} from "./transform";
import { TransformPreview } from "./transform-preview";
import {
  LayerTransformTools,
  rotateAxisForShortcut,
  translateAxisForShortcut,
} from "./transform-tools";
import { createUI } from "./ui";
import { mountCameraBar } from "./view-controls";
import { createViewportTools, type WorkspaceTool } from "./viewport-tools";
import { isLegacyCubicGrid, volumeLabel } from "./volume-store";
import { canRememberPairing, codexPairingKey, pairedBrowser } from "./website-pairing";
import { mountReleaseNotice, mountWhatsNew, returningToPliant } from "./whats-new";
import { worldSettingsUI } from "./world-settings-ui";
import { XRBrushPreview } from "./xr-brush-preview";
import { XRExperience } from "./xr-experience";
import { XRMirrorPlane } from "./xr-mirror-plane";
import { countVisibleMeshes } from "./xr-performance";
import { XRSceneRig } from "./xr-scene";

Object.assign(window, { centraPerformance: questCapture });

let renderEmulatorFrame: ((time: number) => void) | null = null;
if (
  import.meta.env.DEV &&
  window.isSecureContext &&
  new URLSearchParams(location.search).get("xrEmulate") === "quest3"
) {
  try {
    const { installQuestEmulator } = await import("./xr-emulator");
    renderEmulatorFrame = await installQuestEmulator();
  } catch (error) {
    console.error("Quest emulator setup failed; desktop editor retained.", error);
  }
}
let editorTools: EditorToolState | undefined;
const renderer = await startGraphics();
const desktopPixelRatio = renderer.getPixelRatio();
let graphicsLost = false;
const ui = createUI();
const returningVisitor = returningToPliant(import.meta.env.BASE_URL);
const disposeInstall = mountInstall();
for (const panel of document.querySelectorAll<HTMLElement>("main > aside")) {
  panel.addEventListener(
    "scroll",
    () => panel.classList.toggle("is-scrolled", panel.scrollTop > 2),
    {
      passive: true,
    },
  );
}
let display = new LayerDisplayPreferences();
let layers = new IndependentLayers(
  createBaseProject(newClayVolume(DEFAULT_RESOLUTION), {
    mode: "add",
    radius: 0.22,
    strength: 0.35,
    hardness: 0,
    camera: { position: [2.4, 1.7, 3.3], target: [0, 0, 0] },
  }),
  display,
);
let libraryAbort = new AbortController();
let loadingProject = false;
let recovery: RecoveryController | undefined;
const stabilityMetrics = new StabilityMetrics();
let stabilityText = "";
let precision: PrecisionTools | undefined;
let detailTarget: string | undefined;
let primitivesUI: ReturnType<typeof primitiveUI> | undefined;
let primitivePreview: PrimitiveDraftPreview | undefined;
let enclosureControlsUI: ReturnType<typeof enclosureUI> | undefined;
let assemblyControlsUI: ReturnType<typeof assemblyUI> | undefined;
let inspection: ReturnType<typeof createInspectionPort> | undefined;
let measurementUI: { sync: () => void } | undefined;
let xrExperience: XRExperience | undefined;
const xrBlocked = () => xrExperience?.blocking ?? false;
const input = new InputOwnership();
const stampClick = new StampClickGesture();
let transformTools: LayerTransformTools | undefined;
let ghostRotation: ShapeRotationTool | undefined;
let componentTransform: ComponentTransformTool | undefined;
let referenceEditor: ReferenceTransformTool | undefined;
let viewportTools: ReturnType<typeof createViewportTools> | undefined;
let lidAction: HTMLButtonElement | undefined;
let lidPreviewPending = false;
const scene = new THREE.Scene();
scene.background = new THREE.Color("#e9e9e3");
scene.add(layers.group, layers.composite.group);
const cutPlanePreview = new THREE.Mesh(
  new THREE.PlaneGeometry(4, 4),
  new THREE.MeshBasicMaterial({
    color: "#e34b45",
    transparent: true,
    opacity: 0.22,
    side: THREE.DoubleSide,
    depthWrite: false,
  }),
);
cutPlanePreview.name = "Cut plane preview · presentation only";
cutPlanePreview.visible = false;
cutPlanePreview.renderOrder = 12;
scene.add(cutPlanePreview);
const shapeGhost = new ShapeGhost(() => layers.project.layerStack);
scene.add(shapeGhost.group);
const shapeLibraryUI = createShapeLibraryUI(
  document.getElementById("shape-library-slot")!,
  shapeGhost,
  () => layers.project.layerStack,
  () => loadingProject || ui.modalOpen || xrBlocked(),
  stop,
  () => {
    layers.personalStamp = shapeGhost.model.definition.personal;
    transformTools?.sync();
    cursor.visible = false;
    ui.status(
      shapeGhost.model.moveMode
        ? "Move preview · drag arrows or planes · Apply stamp when ready"
        : shapeGhost.model.rotationMode
          ? "Rotate stamp · drag a ring · T to finish"
          : shapeGhost.model.enabled
            ? shapeGhost.model.followPointer
              ? "Stamp — place on a visible surface"
              : "Preview held · G to move · T to rotate · Apply to stamp"
            : "Ghost hidden — sculpting available",
    );
  },
  () => applyShapeStamp(),
  () => toggleGhostRotation(),
  () => toggleGhostRotation("translate"),
);
const transformPreview = new TransformPreview();
const previewPerformance = new DesktopPreviewPerformance();
const booleanPreviewReady = "✓ Preview ready";
let booleanPreview = false,
  lastCompositePoll = 0;
function syncView() {
  booleanPreview = layers.viewMode === "boolean";
  ui.surfaceView(
    layers.viewMode,
    layers.composite.pending ? undefined : layers.composite.stats?.triangles,
  );
  if (!booleanPreview) {
    ui.compositeInfo("");
    ui.compositeBusy(false);
  }
  transformPreview.sync(layers, !xrBlocked());
}
syncView();
const camera = new THREE.PerspectiveCamera(38, 1, 0.01, 100);
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
camera.position.set(2.4, 1.7, 3.3);
let renderAgentFeedback: (() => boolean) | undefined;
let agentEvaluatingMesh = false;
renderer.outputColorSpace = THREE.SRGBColorSpace;
ui.viewport.append(renderer.domElement);
renderer.domElement.tabIndex = 0;
renderer.domElement.setAttribute(
  "aria-label",
  "Sculpture. Tap or drag to brush. Right-drag or drag empty space on touch to orbit. Pinch to zoom, slide two fingers to pan or tap with two fingers to undo.",
);
let cameraView: CameraView = "Perspective";
let flipped = false;
const syncCameraBar = mountCameraBar({
  chooseView,
  fitAll,
  fitSelected: frameSelected,
  flip: flipView,
});
syncCameraBar(cameraView, flipped);
function createCameraControls() {
  const orbit = new OrbitControls(camera, renderer.domElement);
  orbit.enableDamping = !reducedMotion.matches;
  orbit.minDistance = 1.2;
  orbit.maxDistance = 9;
  orbit.mouseButtons = {
    LEFT: null as unknown as THREE.MOUSE,
    MIDDLE: THREE.MOUSE.PAN,
    RIGHT: THREE.MOUSE.ROTATE,
  };
  // Panning and zooming leave the angle (and the Flip back action) intact.
  let startDirection: THREE.Vector3 | undefined;
  orbit.addEventListener("start", () => {
    if (cameraView !== "Perspective" || flipped)
      startDirection = camera.position.clone().sub(orbit.target).normalize();
  });
  orbit.addEventListener("change", () => {
    if (
      !startDirection ||
      camera.position.clone().sub(orbit.target).normalize().distanceToSquared(startDirection) <
        1e-10
    )
      return;
    startDirection = undefined;
    cameraView = "Perspective";
    flipped = false;
    syncCameraBar(cameraView, flipped);
  });
  orbit.addEventListener("end", () => {
    startDirection = undefined;
  });
  return orbit;
}
let controls = createCameraControls();
function frameSelected() {
  if (
    loadingProject ||
    ui.modalOpen ||
    xrBlocked() ||
    desktopStroke.active ||
    input.transforming ||
    input.referenceEditing ||
    layers.transforming ||
    precision?.active ||
    precision?.primitives.placing ||
    primitivePreview?.active
  )
    return;
  try {
    const node = layers.transformNode;
    const bounds = partBounds(layers, node.id, true);
    if (
      bounds.isEmpty() ||
      ![...bounds.min.toArray(), ...bounds.max.toArray()].every(Number.isFinite)
    )
      return;
    // Recreate controls to clear any remaining orbit/pan damping before framing.
    const target = controls.target.clone();
    controls.dispose();
    controls = createCameraControls();
    controls.target.copy(target);
    frameAgentBounds(camera, controls, bounds);
    ui.status(`Framed ${node.name}`);
  } catch (error) {
    ui.toast(message(error));
  }
}

function fitAll() {
  if (loadingProject || ui.modalOpen || xrBlocked() || !input.cameraEnabled || desktopStroke.active)
    return;
  const bounds = xrRig.visibleBounds();
  if (bounds.isEmpty()) {
    ui.toast("Show a layer to fit your sculpture.");
    return;
  }
  xrRig.sculptureRoot.updateWorldMatrix(true, false);
  frameAgentBounds(camera, controls, bounds.applyMatrix4(xrRig.sculptureRoot.matrixWorld));
}

// OrbitControls caches the up axis and residual damping. Rebuild it after changing direction,
// keeping any zoom limits extended by fitting a very small or very large object.
function resetOrbit() {
  const { target, enabled, minDistance, maxDistance } = controls;
  controls.dispose();
  controls = createCameraControls();
  controls.target.copy(target);
  controls.enabled = enabled;
  controls.minDistance = minDistance;
  controls.maxDistance = maxDistance;
  controls.update();
  syncCameraBar(cameraView, flipped);
}
function chooseView(view: CameraView) {
  if (xrBlocked() || loadingProject || ui.modalOpen || desktopStroke.active) return;
  cameraView = view;
  flipped = false;
  setDesktopView(camera, controls.target, view);
  resetOrbit();
  ui.status(view + " view");
}
function flipView() {
  if (loadingProject || ui.modalOpen || xrBlocked() || !controls.enabled || desktopStroke.active)
    return;
  cameraView = flipDesktopView(camera, controls.target, cameraView);
  flipped = !flipped;
  resetOrbit();
  desktopGuide.mark("inspect");
  ui.status(flipped ? "Opposite view" : "Original side");
}
const ambient = new THREE.HemisphereLight(0xffffff, 0x687267, 2.7);
scene.add(ambient);
const light = new THREE.DirectionalLight(0xfff4df, 3.4);
light.position.set(-3, 5, 4);
scene.add(light);
const fill = new THREE.DirectionalLight(0xd6eaff, 1.4);
fill.position.set(4, 1, -2);
scene.add(fill);
const grid = new BooleanGrid();
const defaultDesktopGridY = -1.12;
grid.position.y = defaultDesktopGridY;
scene.add(grid);
const cursor = new THREE.Mesh(
  new THREE.RingGeometry(0.97, 1, 64),
  new THREE.MeshBasicMaterial({
    color: 0x435d2c,
    side: THREE.DoubleSide,
    depthTest: false,
    transparent: true,
    opacity: 0.85,
  }),
);
cursor.renderOrder = 10;
cursor.visible = false;
scene.add(cursor);
const raycaster = new THREE.Raycaster(),
  pointer = new THREE.Vector2(),
  normal = new THREE.Vector3(),
  normalMatrix = new THREE.Matrix3();
let pointerInside = false,
  activePointer: number | null = null,
  lastRebuild = performance.now();
const snapArrow = new THREE.ArrowHelper(
  new THREE.Vector3(0, 1, 0),
  new THREE.Vector3(),
  0.08,
  0x29c6a5,
);
snapArrow.name = "Surface snap candidate · presentation only";
snapArrow.visible = false;
const snapArrowMaterial = (material: THREE.Material | THREE.Material[]) => {
  for (const value of Array.isArray(material) ? material : [material]) value.depthTest = false;
};
snapArrowMaterial(snapArrow.line.material);
snapArrowMaterial(snapArrow.cone.material);
scene.add(snapArrow);
let previousSnapHit: SurfaceSnapHit | undefined;
const snapRaycaster = new THREE.Raycaster(),
  snapRay = new THREE.Ray();
const message = (error: unknown) => (error instanceof Error ? error.message : "Unknown error.");
let lastSparseStats = -Infinity;
let lastSparseLayer: string | undefined;
function syncSparseStats() {
  const sparse = layers.sparseDiagnostics();
  if (!sparse) {
    ui.workingArea("");
    return;
  }
  lastSparseStats = performance.now();
  lastSparseLayer = layers.active.layer.id;
  const savedDetail = layers.active.layer.adaptive;
  ui.workingArea(
    [
      sparse.desktopWarning,
      savedDetail
        ? `${savedDetail.factor}× local detail · Select Local detail to sculpt inside the box.`
        : "",
    ]
      .filter(Boolean)
      .join(" "),
  );
  ui.performance(
    `Sparse · ${sparse.pages} pages · Δ ${sparse.spacing.toPrecision(3)} model units · ${(sparse.trackedBytes / 1024 ** 2).toFixed(1)} MiB tracked · queue ${sparse.pending} / ${sparse.oldestMs.toFixed(0)} ms · brush ${sparse.brushMs.toFixed(1)} ms · mesh ${sparse.meshMs.toFixed(1)} ms`,
  );
}
let workspace: ReturnType<typeof mountWorkspace> | undefined;
function syncStats() {
  workspace?.updateGuide(
    sculptTarget(layers),
    input.mode === "sculpt" &&
      !shapeGhost.model.enabled &&
      !input.referenceEditing &&
      editorTools?.active !== "tube" &&
      editorTools?.active !== "edit-spline",
    ui.mode === "add",
  );
  const runtime = layers.active;
  const triangles = layers.project.layerStack.layers.reduce(
    (sum, layer) => sum + (layer.visible ? layers.runtime(layer.id).displayTriangles : 0),
    0,
  );
  if (booleanPreview) {
    ui.workingArea("");
    const s = layers.composite.stats;
    ui.meshInfo(s?.triangles ?? 0, s?.resolution ?? 0, true);
    ui.performance(
      s
        ? `${layers.composite.draftReady ? "Draft" : "Preview"} · ${(s.step * layers.display.precision.millimetresPerUnit).toPrecision(3)} mm per voxel${s.capped ? " · Detail capped" : ""} · Sample ${s.samplingMs.toFixed(0)} ms · Mesh ${s.meshingMs.toFixed(0)} ms`
        : "COMPOSITE PENDING",
    );
  } else {
    const volume = runtime.layer.volume;
    ui.meshInfo(
      triangles,
      volumeLabel(volume) + (volume instanceof SparseSDFVolume ? " · Sparse" : ""),
    );
    if (volume instanceof SparseSDFVolume) {
      if (lastSparseLayer !== runtime.layer.id || performance.now() - lastSparseStats >= 200)
        syncSparseStats();
    } else {
      lastSparseStats = -Infinity;
      ui.workingArea("");
      ui.performance(
        `BRUSH ${runtime.brushMs.toFixed(1)} ms (AVG ${(runtime.brushTotal / Math.max(1, runtime.brushFrames)).toFixed(1)}) · MESH ${runtime.lastMeshMs.toFixed(1)} ms · ${runtime.lastChanged}/${runtime.totalChunks} CHUNKS`,
      );
    }
  }
  ui.history(layers.undoCount, layers.redoCount, loadingProject || xrBlocked());
  const undo = document.getElementById("undo")!;
  const title =
    runtime.mesher.pendingChunks && layers.undoCount
      ? "Undo (Cmd/Ctrl+Z) · available during reconstruction"
      : "Undo (Cmd/Ctrl+Z)";
  if (undo.title !== title) undo.title = title;
}
function syncTransformUI() {
  const mode = primitivePreview?.active ? primitivePreview.mode : input.mode;
  syncViewportTools();
  ui.transformState(
    layers.transformNode.transform,
    layers.transformNode.editable,
    mode === "sculpt" && workspace && !workspace.sculpting ? null : mode,
    input.space,
    loadingProject || xrBlocked() || layers.modellingBusy,
    display.precision.millimetresPerUnit,
    transformTools?.faceResizeAvailable,
  );
  syncStats();
}
let synchronizeShadows: (boundsChanged?: boolean) => void = () => {};
let regionsUI: ReturnType<typeof mountRegions> | undefined;
function refresh() {
  regionsUI?.sync();
  synchronizeShadows(true);
  layers.personalStamp = shapeGhost.model.definition.personal;
  desktopExport.estimate();
  syncView();
  ui.layerRows(layers.project.layerStack.layers, layers.project.activeLayerId, (layer) =>
    display.colour(layers.project.id, layer.id, layer.order),
  );
  desktopLayers?.render();
  assemblyControlsUI?.sync();
  enclosureControlsUI?.sync();
  measurementUI?.sync();
  primitivesUI?.sync();
  ui.resolution(layers.active.layer.volume.resolution);
  updateSpacing();
  syncRenderStyle();
  ui.viewportMode(display.mode);
  syncTransformUI();
  transformTools?.sync();
}
var desktopLayers: DesktopLayerPalette | undefined;
installSound(renderer.xr);
const desktopStroke = new ClayStrokeSession(
  () => layers,
  () => refresh(),
);
desktopStroke.onCommit = (mode, point) =>
  desktopGuide.stroke(mode, layers.active.layer.id, point, desktopStroke.localRadius);
// A captured desktop pointer stays valid across slow frames. Bound the clay time
// for each sample so a stall neither deposits a large dab nor loses the stroke.
// Tracking gaps in XR still go through the session's normal interruption checks.
let lastPointerSample = 0;
let strokeClock = 0;
function brushHit() {
  const runtime = layers.active;
  raycaster.setFromCamera(pointer, camera);
  return raycaster.intersectObject(
    booleanPreview && layers.composite.group.visible && layers.composite.stats
      ? layers.composite.group
      : runtime.layer.detail
        ? layers.runtime(runtime.layer.detail.hostId).surface.group
        : runtime.surface.group,
    true,
  )[0];
}
function samplePointer(hit: THREE.Intersection | undefined, moved: boolean) {
  const now = performance.now();
  const elapsed = now - lastPointerSample;
  if (!moved && hit && elapsed < 1000 / 90) return;
  strokeClock += Math.min(50, Math.max(0.1, elapsed));
  lastPointerSample = now;
  if (hit?.face)
    desktopStroke.sample(layers.active.surface.group.worldToLocal(hit.point.clone()), strokeClock);
  else desktopStroke.pauseSurface(strokeClock);
}
function moveBrush(event: PointerEvent) {
  const x = pointer.x,
    y = pointer.y;
  updatePointer(event);
  if (desktopStroke.phase !== "drawing" || (x === pointer.x && y === pointer.y)) return;
  // Preserve turns and the final segment even if release precedes the next frame.
  try {
    samplePointer(
      Math.abs(pointer.x) <= 1 && Math.abs(pointer.y) <= 1 ? brushHit() : undefined,
      true,
    );
  } catch (error) {
    desktopStroke.cancel();
    stopSculpt();
    ui.status(message(error));
  }
}
function stopSculpt(commit = false) {
  const captured = activePointer;
  activePointer = null;
  input.end("sculpt");
  controls.enabled = input.cameraEnabled;
  quietClay();
  if (desktopStroke.active) {
    if (desktopStroke.phase === "drawing" && (commit || !desktopStroke.buffered))
      desktopStroke.end();
    else if (!commit) desktopStroke.cancel();
  } else layers.finishStroke();
  syncStats();
  lastRebuild = performance.now();
  if (captured !== null && renderer.domElement.hasPointerCapture(captured))
    renderer.domElement.releasePointerCapture(captured);
}
function stop() {
  regionsUI?.cancelPick();
  if (detailTarget) cancelDetail();
  componentTransform?.setMode(null);
  referenceEditor?.setMode(null);
  stampClick.cancel();
  ghostRotation?.finish();
  transformTools?.finish();
  stopSculpt();
}
function updatePointer(e: PointerEvent) {
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.set(
    ((e.clientX - rect.left) / rect.width) * 2 - 1,
    (-(e.clientY - rect.top) / rect.height) * 2 + 1,
  );
  pointerInside = true;
}
renderer.domElement.addEventListener(
  "pointerdown",
  (event) => {
    if (
      !lighting.desktopVisible ||
      loadingProject ||
      ui.modalOpen ||
      xrBlocked() ||
      event.button !== 0
    )
      return;
    updatePointer(event);
    if (lighting.selected && lightTransform.enabled && lightTransform.axis) return;
    raycaster.setFromCamera(pointer, camera);
    const id = lighting.pickHandle(raycaster.ray);
    if (!id) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    stopSculpt();
    lightUI.select(id);
  },
  true,
);
// A preview is never a sculpt target. Dismiss before editing the underlying scene.
renderer.domElement.addEventListener(
  "pointerdown",
  (event) => {
    const enclosure = precision?.primitives.enclosure;
    if (event.button !== 0 || !enclosure?.desktopLive || xrBlocked()) return;
    enclosure.cancel();
    enclosureControlsUI?.sync();
    if (!precision?.primitives.assembly.ownsPointer && !componentsUI?.pickingWall) {
      event.preventDefault();
      event.stopImmediatePropagation();
      ui.status("Preview dismissed. The model is unchanged.");
    }
  },
  true,
);
// Inspection owns scene taps before gizmos, Tube and sculpt listeners receive them.
renderer.domElement.addEventListener(
  "pointerdown",
  (event) => {
    const assembly = precision?.primitives.assembly;
    if (!assembly?.ownsPointer || event.button !== 0) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (loadingProject || ui.modalOpen || xrBlocked()) return;
    updatePointer(event);
    raycaster.setFromCamera(pointer, camera);
    assembly.pickRay(raycaster);
    assemblyControlsUI?.sync();
    enclosureControlsUI?.sync();
  },
  true,
);
renderer.domElement.addEventListener(
  "pointerdown",
  (event) => {
    if (
      componentsUI?.pickingWall &&
      event.button === 0 &&
      event.pointerType === "mouse" &&
      !loadingProject &&
      !ui.modalOpen &&
      !xrBlocked()
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
      updatePointer(event);
      camera.updateWorldMatrix(true, false);
      raycaster.setFromCamera(pointer, camera);
      componentsUI.pickWallAt(raycaster);
      return;
    }
    componentTransform?.pick(event);
  },
  true,
);
transformTools = new LayerTransformTools(camera, renderer.domElement, scene, () => layers, input, {
  beforeDrag: stopSculpt,
  camera: (enabled) => {
    controls.enabled = enabled;
  },
  changed: () => {
    syncTransformUI();
    primitivesUI?.sync();
  },
  status: (text) => ui.status(text),
  error: (text) => ui.projectMessage(text, true),
  hitLayer: (event) => {
    updatePointer(event);
    raycaster.setFromCamera(pointer, camera);
    return pickEditableLayer(raycaster, layers)?.layerId ?? null;
  },
  selectionChanged: refresh,
  surfaceSnap: (transform) => {
    if (!pointerInside) return transform;
    raycaster.setFromCamera(pointer, camera);
    return applySurfaceSnap(raycaster.ray, transform, raycaster);
  },
  clearSurfaceSnap: () => {
    previousSnapHit = undefined;
    snapArrow.visible = false;
  },
  busy: () =>
    !!primitivePreview?.active ||
    !!precision?.active ||
    !!precision?.primitives.placing ||
    !!precision?.primitives.assembly.ownsPointer ||
    loadingProject ||
    ui.modalOpen ||
    xrBlocked() ||
    (lighting.desktopVisible &&
      lighting.selected !== null &&
      (input.mode === "translate" || input.mode === "rotate")) ||
    shapeGhost.model.enabled ||
    input.referenceEditing,
});
ghostRotation = new ShapeRotationTool(
  camera,
  renderer.domElement,
  scene,
  shapeGhost.model,
  () => layers.project.layerStack,
  input,
  {
    beforeDrag: () => {
      stampClick.cancel();
      transformTools?.finish();
      stopSculpt();
    },
    camera: (enabled) => {
      controls.enabled = enabled;
    },
    changed: () => {
      shapeGhost.sync();
      shapeLibraryUI.refresh();
    },
    error: (text) => ui.projectMessage(text, true),
    busy: () => loadingProject || ui.modalOpen || xrBlocked() || input.referenceEditing,
  },
);
function toggleGhostRotation(mode: "rotate" | "translate" = "rotate"): void {
  if (loadingProject || ui.modalOpen || xrBlocked()) return;
  stop();
  try {
    ghostRotation!.toggle(mode);
    ui.status(
      shapeGhost.model.moveMode
        ? "Move preview · drag arrows or planes · Apply stamp when ready"
        : shapeGhost.model.rotationMode
          ? "Rotate stamp · drag a ring · T to finish"
          : "Preview held · G to move · T to rotate · Apply stamp",
    );
    shapeLibraryUI.refresh();
  } catch (error) {
    ui.status(message(error));
  }
}
let stampAbort: AbortController | null = null;
async function applyShapeStamp(definition?: ShapeDefinition): Promise<void> {
  if (
    input.referenceEditing ||
    loadingProject ||
    ui.modalOpen ||
    xrBlocked() ||
    !shapeGhost.model.canApply(
      layers.project.layerStack,
      loadingProject || ui.modalOpen || xrBlocked(),
    ) ||
    !input.cameraEnabled
  )
    return;
  stop();
  const sparse = layers.active.volume instanceof SparseSDFVolume;
  try {
    const intent =
      definition ?? shapeGhost.model.futureStampIntent(layers.project.layerStack).definition;
    let changed: boolean;
    if (sparse) {
      loadingProject = true;
      stampAbort = new AbortController();
      const signal = stampAbort.signal,
        work = layers.stampShapeSteps(intent, false, false, signal);
      ui.status("Preparing sparse stamp · Escape to cancel");
      try {
        let step = work.next();
        while (!step.done) {
          const start = performance.now();
          do step = work.next();
          while (!step.done && performance.now() - start < 4);
          if (!step.done) await yieldBake();
        }
        changed = step.value;
      } finally {
        work.return(false);
      }
      if (signal.aborted) {
        ui.status("Stamp cancelled");
        return;
      }
    } else changed = layers.stampShape(intent);
    if (changed) land();
    const s = layers.lastStampStats;
    if (!s) return;
    ui.projectMessage(
      `Stamp ${changed ? "applied" : "unchanged"} · ${s.changedVoxels.toLocaleString()} voxels · evaluate ${s.evaluationMs.toFixed(1)} ms · mesh ${s.meshingMs.toFixed(1)} ms · total ${s.totalMs.toFixed(1)} ms · ${s.chunks}/${s.totalChunks} chunks`,
    );
    ui.status(changed ? "Shape stamped · one undo action" : "No voxel changes · history kept");
  } catch (error) {
    ui.projectMessage(`Stamp failed: ${message(error)}`, true);
  } finally {
    if (sparse) {
      stampAbort = null;
      loadingProject = false;
    }
    refresh();
  }
}
function placePointerShape(): boolean {
  if (
    input.referenceEditing ||
    !shapeGhost.model.enabled ||
    shapeGhost.model.manipulating ||
    loadingProject ||
    ui.modalOpen ||
    xrBlocked() ||
    !input.cameraEnabled ||
    shapeGhost.model.availability(layers.project.layerStack)
  )
    return false;
  if (!shapeGhost.model.followPointer) return true;
  raycaster.setFromCamera(pointer, camera);
  const meshes: THREE.Object3D[] = [];
  (booleanPreview && layers.composite.group.visible
    ? layers.composite.group
    : layers.group
  ).traverseVisible((object) => {
    if (object instanceof THREE.Mesh) meshes.push(object);
  });
  const hit = raycaster.intersectObjects(meshes, false)[0];
  if (!hit) return false;
  placeShapeOnSurface(shapeGhost.model, layers.project.layerStack, hit.point);
  shapeGhost.sync();
  shapeLibraryUI.refresh();
  return true;
}
renderer.domElement.addEventListener("pointermove", (event) => {
  stampClick.move(event.pointerId, event.clientX, event.clientY, event.buttons);
  if (event.buttons === 0) {
    updatePointer(event);
    try {
      placePointerShape();
    } catch (error) {
      ui.status(message(error));
    }
  }
});
function selectedEnclosureLid() {
  const stack = layers.project.layerStack;
  if (layers.selectedGroupId) return undefined;
  const owner = partOwner(stack, stack.activeLayerId);
  const node = owner ? stack.get(owner) : undefined;
  return node?.assemblyPart?.enclosure?.role === "lid" ? node : undefined;
}
function viewportActivity() {
  if (input.referenceEditing) return "Reference";
  if (precision?.active) return "Measure";
  if (precision?.primitives.assembly.ownsPointer) return "Assembly";
  if (precision?.primitives.placing) return "Place shape";
  if (precision?.primitives.enclosure.desktopLive) return "Enclosure preview";
  if (detailTarget) return "Place detail sphere";
}
function syncViewportTools(): void {
  const lid = selectedEnclosureLid();
  if (lidAction) {
    lidAction.parentElement!.hidden = !lid;
    lidAction.disabled =
      loadingProject || ui.modalOpen || xrBlocked() || layers.modellingBusy || lidPreviewPending;
    const label = lid?.visible ? "Hide lid" : "Show lid";
    lidAction.title = label;
    lidAction.setAttribute("aria-label", label);
    lidAction.querySelector<SVGPathElement>(".lid-eye-slash")!.style.display = lid?.visible
      ? "none"
      : "";
    setFluidCaption(lidAction.querySelector<HTMLElement>(".wheel-caption")!, label);
  }
  const mode = primitivePreview?.active ? primitivePreview.mode : input.mode;
  const paused = workspace !== undefined && !workspace.sculpting;
  const brush = ui.brushReadout(layers.display.precision.millimetresPerUnit);
  const draft = primitivePreview?.active ? precision?.primitives.draft : undefined;
  const preview = draft?.kind === "cylinder" && draft.topDiameter === 0 ? "cone" : draft?.kind;
  viewportTools?.sync(
    editorTools?.active === "tube" || editorTools?.active === "edit-spline"
      ? "tube"
      : shapeGhost.model.enabled
        ? "boolean"
        : ui.mode === "smooth"
          ? "smooth"
          : ui.mode === "paint" || ui.mode === "paint-erase"
            ? "paint"
            : ui.mode === "add" || ui.mode === "subtract"
              ? ui.mode
              : "brush",
    mode,
    layers.active.layer.editable,
    loadingProject || ui.modalOpen || xrBlocked(),
    {
      colour: layers.paintColour,
      radius: ui.radius,
      strength: ui.strength,
      brush: brush.name,
      size: brush.size,
      layer: layers.transformNode.name,
      paused,
      preview,
      activity: viewportActivity(),
    },
  );
}
function chooseWorkspace(tool: WorkspaceTool | "resume", fromXR = false): void {
  if (loadingProject || ui.modalOpen || (xrBlocked() && !fromXR)) return;
  if (!fromXR) workspace?.show("sculpt");
  componentsUI?.deselect();
  precision?.start(0);
  editorTools?.clearMoveSelection();
  stop();
  shapeLibraryUI.setOpen(tool === "boolean", fromXR);
  if (tool === "tube") {
    editorTools!.select("tube");
    precisionPanel.open = true;
    return;
  }
  if (tool === "paint") ui.setSettings({ ...ui.settings, mode: "paint" });
  else if (tool !== "boolean" && tool !== "resume") ui.selectBrushTool(tool);
  transformTools!.setMode("sculpt");
  syncTransformUI();
  cursor.visible = false;
  ui.status(tool === "boolean" ? "Boolean shapes · position and click once to stamp" : "");
}
function chooseLayerMode(mode: EditorMode, fromXR = false): void {
  if (loadingProject || ui.modalOpen || (xrBlocked() && !fromXR)) return;
  componentsUI?.deselect();
  precision?.start(0);
  editorTools?.clearMoveSelection();
  stop();
  shapeLibraryUI.setOpen(false, fromXR);
  if (primitivePreview?.active && !fromXR) {
    primitivePreview.setMode(mode);
    transformTools!.setMode("sculpt");
    syncTransformUI();
    cursor.visible = false;
    ui.status(
      mode === "translate"
        ? `Move · New ${precision!.primitives.draft.kind} · move the draft, then Create`
        : mode === "rotate"
          ? `Rotate · New ${precision!.primitives.draft.kind} · rotate the draft, then Create`
          : `Scale · New ${precision!.primitives.draft.kind} · size the draft, then Create`,
    );
    return;
  }
  transformTools!.setMode(mode);
  syncTransformUI();
  cursor.visible = false;
  ui.status(
    mode === "rotate"
      ? `Rotate · ${layers.transformNode.name} · drag the surface; hold R/F/V for X/Y/Z`
      : mode === "translate"
        ? `Move · ${layers.transformNode.name} · drag the surface; hold E/D/C for X/Y/Z`
        : mode === "scale" && !layers.selectedGroupId && layers.active.layer.primitive
          ? layers.active.layer.primitive.kind === "box"
            ? "Size Box · local X width · Y height · Z depth · centre scales all"
            : layers.active.layer.primitive.kind === "cylinder"
              ? "Size Cylinder · local Y height · X/Z diameter · centre scales all"
              : "Size primitive · local dimension handles · centre scales all"
          : `${mode} · ${layers.transformNode.name}`,
  );
}
viewportTools = createViewportTools(ui.viewport, chooseWorkspace, chooseLayerMode, {
  colour: (value) => {
    editorTools?.setPaintColour(value);
    syncViewportTools();
  },
  brush: (field, value) => {
    const previousRadius = ui.radius;
    ui.setSettings({ ...ui.settings, [field]: value });
    if (field === "radius" && ui.radius !== previousRadius) desktopGuide.mark("size");
    updateSpacing();
    syncViewportTools();
  },
});
const lidWheel = document.createElement("div");
lidWheel.className = "tool-wheel lid-visibility-action";
lidWheel.hidden = true;
lidWheel.innerHTML =
  '<button type="button" class="wheel-toggle fluid-control"><span class="fluid-symbol"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/><path class="lid-eye-slash" d="M3 3l18 18"/></svg></span><span class="fluid-caption wheel-caption"><span class="fluid-text"></span></span></button>';
lidAction = lidWheel.querySelector("button")!;
lidAction.onclick = async () => {
  const lid = selectedEnclosureLid();
  if (!lid) return;
  try {
    const editor = layers;
    const restorePreview = editor.assemblyPreviewActive;
    editor.setFlag(lid.id, "visible", !lid.visible);
    lidPreviewPending = restorePreview;
    refresh();
    if (restorePreview) await previewAssembly(editor);
  } catch (error) {
    ui.status(message(error));
  } finally {
    lidPreviewPending = false;
    refresh();
  }
};
ui.viewport.querySelector(".viewport-tools")!.append(lidWheel);
syncViewportTools();
renderer.domElement.addEventListener("contextmenu", (e) => e.preventDefault());
renderer.domElement.addEventListener("pointermove", (event) => {
  if (activePointer !== null && event.pointerId !== activePointer) return;
  if (event.pointerId === activePointer) moveBrush(event);
  else updatePointer(event);
  if (precision?.primitives.assembly.picking) {
    raycaster.setFromCamera(pointer, camera);
    precision.primitives.assembly.hoverRay(raycaster);
    return;
  }
  if (
    editorTools?.active === "transform" &&
    editorTools.surfaceSnap.enabled &&
    !input.transforming &&
    !input.referenceEditing &&
    !loadingProject &&
    !ui.modalOpen &&
    !xrBlocked() &&
    layers.transformNode.editable
  ) {
    raycaster.setFromCamera(pointer, camera);
    applySurfaceSnap(raycaster.ray, layers.transformNode.transform, raycaster);
  }
});
renderer.domElement.addEventListener("pointerleave", () => {
  pointerInside = false;
  cursor.visible = false;
  previousSnapHit = undefined;
  snapArrow.visible = false;
});
const placeDetail = document.querySelector<HTMLButtonElement>("#place-detail")!;
function cancelDetail() {
  detailTarget = undefined;
  placeDetail.setAttribute("aria-pressed", "false");
  placeDetail.textContent = "Place detail sphere";
}
placeDetail.onclick = () => {
  if (detailTarget) {
    cancelDetail();
    return;
  }
  if (
    loadingProject ||
    ui.modalOpen ||
    xrBlocked() ||
    layers.modellingBusy ||
    primitivePreview?.active ||
    layers.selectedGroupId
  )
    return;
  chooseWorkspace("brush");
  detailTarget = layers.project.activeLayerId;
  placeDetail.setAttribute("aria-pressed", "true");
  placeDetail.textContent = "Cancel placement";
  ui.toast("Click on the active surface to start a separate detail layer. Escape cancels.");
};
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") cancelDetail();
});
async function addDetail(point: THREE.Vector3) {
  const scale = Math.max(
    0.001,
    Math.min(
      ui.radius / 0.85,
      layers.active.volume.step * uniformScale(layers.active.layer.transform) * 8,
    ),
  );
  const transform = identityTransform();
  transform.position = layers.group.worldToLocal(point.clone()).toArray();
  transform.scale = [scale, scale, scale];
  loadingProject = true;
  ui.projectBusy(true);
  try {
    const source = new SdfLayer(newClayVolume(64), { name: "Detail", transform });
    await layers.insertPersonalShape(source, 1);
    updateSpacing();
    ui.setSettings({
      ...ui.settings,
      mode: "add",
      radius: Math.max(ui.minimumRadius, scale * 0.25),
    });
    ui.toast("Detail sphere added on a separate layer. Undo removes it.");
  } catch (error) {
    ui.toast(message(error));
  } finally {
    loadingProject = false;
    ui.projectBusy(false);
    refresh();
  }
}
const releaseTouch = bindSculptTouch(renderer.domElement, {
  camera,
  controls: () => controls,
  ready: () =>
    !!workspace?.sculpting &&
    !regionsUI?.placing &&
    !detailTarget &&
    !primitivePreview?.active &&
    !precision?.primitives.placing &&
    !precision?.active &&
    !precision?.primitives.assembly.ownsPointer &&
    !lighting.desktopVisible &&
    !inspection?.desktop &&
    !shapeGhost.model.enabled &&
    editorTools?.active !== "tube" &&
    editorTools?.active !== "edit-spline" &&
    !desktopStroke.active &&
    activePointer === null &&
    input.canSculpt(layers.active.layer.editable, loadingProject || ui.modalOpen || xrBlocked()),
  hit: (e) => {
    updatePointer(e);
    return !!brushHit()?.face;
  },
  begin: beginPointer,
  move: (e) => {
    if (activePointer === e.pointerId) moveBrush(e);
  },
  end: (commit) => {
    if (activePointer === null) return;
    // Keep capture until both fingers are up, even after rolling back the first dab.
    activePointer = null;
    if (!commit) desktopStroke.cancel();
    stopSculpt(commit);
    pointerInside = false;
    cursor.visible = false;
  },
  orbit: () => {
    cameraView = "Perspective";
    flipped = false;
    syncCameraBar(cameraView, flipped);
    desktopGuide.mark("inspect");
  },
  undo: () => changeHistory(false),
});
renderer.domElement.addEventListener("pointerdown", beginPointer);
function beginPointer(e: PointerEvent) {
  if (!e.isPrimary || activePointer !== null) return;
  if (workspace?.sculpting && e.button === 0 && regionsUI?.placing) {
    updatePointer(e);
    raycaster.setFromCamera(pointer, camera);
    if (regionsUI.pick(raycaster)) return;
  }
  if (workspace?.sculpting && detailTarget && e.button === 0) {
    const target = detailTarget;
    cancelDetail();
    if (
      target !== layers.project.activeLayerId ||
      !input.canSculpt(
        layers.active.layer.editable,
        loadingProject || ui.modalOpen || xrBlocked() || layers.modellingBusy,
      ) ||
      !hasUniformScale(layers.active.layer.transform)
    )
      return;
    updatePointer(e);
    raycaster.setFromCamera(pointer, camera);
    const hit = raycaster.intersectObject(layers.active.surface.group, true)[0];
    if (hit) void addDetail(hit.point);
    else ui.toast("No surface here. Choose Place detail sphere and click on the active layer.");
    return;
  }
  if (primitivePreview?.active) return;
  if (precision?.primitives.placing) return;
  if (precision?.active) {
    if (!loadingProject && !ui.modalOpen && !xrBlocked() && e.button === 0) {
      updatePointer(e);
      raycaster.setFromCamera(pointer, camera);
      precision.pick(raycaster);
      ui.status(precision.feedback);
    }
    return;
  }
  if (input.referenceEditing || !workspace?.sculpting) return;
  if (shapeGhost.model.enabled) {
    if (shapeGhost.model.manipulating) {
      stampClick.cancel();
      return;
    }
    if (e.button !== 0) {
      stampClick.cancel();
      return;
    }
    updatePointer(e);
    try {
      if (
        placePointerShape() &&
        stampClick.begin(
          e.pointerId,
          e.button,
          e.clientX,
          e.clientY,
          shapeGhost.model.definition,
          e.buttons,
          e.isPrimary,
        )
      )
        renderer.domElement.setPointerCapture(e.pointerId);
    } catch (error) {
      ui.status(message(error));
    }
    return;
  }
  if (
    e.button === 0 &&
    !loadingProject &&
    !ui.modalOpen &&
    !xrBlocked() &&
    input.mode === "sculpt" &&
    !input.referenceEditing &&
    !shapeGhost.model.enabled &&
    !precision?.primitives.assembly.ownsPointer
  ) {
    const target = sculptTarget(layers);
    const advice = target === "empty" && booleanPreview ? "" : selectionAdvice(target);
    if (advice) {
      ui.toast(advice);
      return;
    }
  }
  if (
    e.button !== 0 ||
    desktopStroke.active ||
    activePointer !== null ||
    !input.canSculpt(
      layers.active.layer.editable,
      loadingProject || ui.modalOpen || xrBlocked() || shapeGhost.model.enabled,
    )
  )
    return;
  if (editorTools?.active === "tube" || editorTools?.active === "edit-spline") return;
  try {
    if (precision?.primitives.assembly.ownsPointer) return;
    // A tap can start and end between animation frames. Deposit one initial
    // sample here, then measure the remainder on the same monotonic clock.
    const pressed = performance.now();
    lastPointerSample = strokeClock = pressed;
    desktopStroke.begin(ui.settings, editorTools!.path, pressed - 1000 / 90);
    if (!input.beginSculpt(layers.active.layer.editable, loadingProject)) {
      desktopStroke.cancel();
      return;
    }
    updatePointer(e);
    const hit = brushHit();
    if (hit?.face)
      desktopStroke.sample(layers.active.surface.group.worldToLocal(hit.point.clone()), pressed);
    else desktopStroke.pauseSurface(pressed);
    activePointer = e.pointerId;
    ui.status("");
    controls.enabled = input.cameraEnabled;
    renderer.domElement.setPointerCapture(e.pointerId);
  } catch (error) {
    desktopStroke.cancel();
    activePointer = null;
    input.end("sculpt");
    controls.enabled = input.cameraEnabled;
    ui.status(message(error));
  }
}
renderer.domElement.addEventListener("pointerup", (event) => {
  if (activePointer !== null && event.pointerId !== activePointer) {
    // OrbitControls listens on the document and never saw this secondary press.
    event.stopPropagation();
    return;
  }
  if (input.referenceEditing) {
    stampClick.cancel();
    return;
  }
  const rect = renderer.domElement.getBoundingClientRect();
  if (
    event.buttons !== 0 ||
    event.clientX < rect.left ||
    event.clientX > rect.right ||
    event.clientY < rect.top ||
    event.clientY > rect.bottom
  )
    stampClick.cancel();
  const definition = stampClick.complete(
    event.pointerId,
    event.button,
    event.clientX,
    event.clientY,
    layers.project.activeLayerId,
  );
  if (definition) applyShapeStamp(definition);
  if (activePointer !== null) {
    moveBrush(event);
    stopSculpt(true);
  } else if (!desktopStroke.active && !regionsUI?.placing) {
    // Surface selection and its outline survive release and right-drag orbit.
    stop();
  }
});
renderer.domElement.addEventListener("pointercancel", (e) => {
  if (activePointer !== null && e.pointerId !== activePointer) return;
  if (activePointer !== null) desktopStroke.cancel();
  stop();
});
renderer.domElement.addEventListener("lostpointercapture", (e) => {
  if (activePointer === e.pointerId) {
    desktopStroke.cancel();
    stop();
  }
});
// AppLifecycle resolves suspension/blur without committing partial gestures.
function changeHistory(redo: boolean) {
  if (loadingProject || ui.modalOpen || xrBlocked()) return;
  stop();
  try {
    const id = layers.undo(redo);
    if (id) {
      cursor.visible = false;
      if (!redo) desktopGuide.mark("undo");
      ui.status(`${redo ? "Redone" : "Undone"} on ${layers.active.layer.name}`);
    }
    refresh();
  } catch (error) {
    ui.projectMessage(message(error), true);
  }
}
document.getElementById("undo")!.addEventListener("click", () => changeHistory(false));
document.getElementById("redo")!.addEventListener("click", () => changeHistory(true));
window.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && stampAbort) {
    event.preventDefault();
    stampAbort.abort();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "s") {
    event.preventDefault();
    if (event.repeat || ui.modalOpen || xrBlocked()) return;
    if (event.shiftKey) void files.save(true);
    else saveActive();
    return;
  }
  if (ui.modalOpen || xrBlocked()) return;
  if (event.key === "Escape" && componentsUI?.cancelWallPick()) {
    event.preventDefault();
    return;
  }
  if (event.key === "Escape" && componentTransform?.active) {
    event.preventDefault();
    if (componentTransform.cancel()) ui.status("Component placement cancelled");
    else {
      componentTransform.setMode(null);
      ui.status("Component placement ended");
    }
    return;
  }
  if (event.key === "Escape" && precision?.primitives.assembly.ownsPointer) {
    event.preventDefault();
    void precision.primitives.assembly.run("cancel");
    return;
  }
  if (event.key === "Escape" && primitivePreview?.dragging) {
    event.preventDefault();
    primitivePreview.cancel();
    ui.status("Preview sizing cancelled");
    return;
  }
  if (event.key === "Escape" && (layers.transforming || transformTools?.resizing)) {
    transformTools?.cancel();
    ui.status("Transform cancelled");
    return;
  }
  if (event.key === "Escape" && (precision?.active || precision?.primitives.placing)) {
    precision.start(0);
    ui.status("Measurement off");
    return;
  }
  if (event.key === "Escape" && precision?.primitives.enclosure.desktopLive) {
    event.preventDefault();
    precision.primitives.enclosure.cancel();
    enclosureControlsUI?.sync();
    return;
  }
  if (event.key === "Escape" && shapeGhost.model.enabled && !loadingProject) {
    stop();
    shapeLibraryUI.setOpen(false);
    transformTools?.sync();
    ui.status("Ghost hidden — sculpting available");
    return;
  }
  if (
    event.target instanceof Element &&
    event.target.closest(
      'input:not([type="range"]),textarea,select,[contenteditable="true"],[role="textbox"]',
    )
  )
    return;
  const componentId = componentsUI?.deletionTarget;
  if (
    handleLayerDeleteShortcut(
      event,
      loadingProject ||
        xrBlocked() ||
        (componentId
          ? !!referenceEditor?.mode || !!componentTransform?.draft
          : input.referenceEditing) ||
        !!precision?.primitives.assembly.ownsPointer,
      event.target instanceof Element &&
        !!event.target.closest(
          'input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"]',
        ),
      () => {
        if (componentId) {
          componentsUI.remove(componentId);
          return;
        }
        stop();
        try {
          const node = layers.transformNode;
          if (!layers.selectedGroupId && layers.project.layerStack.layers.length === 1) {
            ui.toast("Only one layer — nothing to delete");
            return;
          }
          layers.deleteObject(node.id);
          ui.toast("Layer deleted");
          cursor.visible = false;
          ui.projectMessage(`Deleted ${node.name}. Undo with Cmd/Ctrl+Z.`);
        } catch (error) {
          ui.toast(message(error));
          ui.projectMessage(message(error), true);
        }
        refresh();
        transformTools?.sync();
      },
    )
  )
    return;
  if (
    event.code === "Period" &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.shiftKey &&
    !event.repeat
  ) {
    event.preventDefault();
    frameSelected();
    return;
  }
  if (componentTransform?.active && !event.metaKey && !event.ctrlKey && !event.altKey) {
    if (componentTransform.constrain(event.code)) {
      event.preventDefault();
      return;
    }
    if (event.code === "KeyW" || event.code === "KeyQ") {
      event.preventDefault();
      componentTransform.setMode(event.code === "KeyW" ? "translate" : "rotate");
      return;
    }
  }
  if (input.referenceEditing && !event.metaKey && !event.ctrlKey && !event.altKey) {
    const mode = ({ w: "translate", e: "rotate", r: "scale" } as const)[
      event.key.toLowerCase() as "w" | "e" | "r"
    ];
    if (!componentTransform?.active && (event.key === "Escape" || mode)) {
      event.preventDefault();
      referenceEditor?.setMode(event.key === "Escape" ? null : mode);
      return;
    }
  }
  if (!event.metaKey && !event.ctrlKey && !event.altKey && input.mode === "rotate") {
    if (rotateAxisForShortcut(event.code)) {
      event.preventDefault();
      if (!event.repeat) transformTools?.holdRotateAxis(event.code);
      return;
    }
  }
  if (!event.metaKey && !event.ctrlKey && !event.altKey && input.mode === "translate") {
    if (translateAxisForShortcut(event.code)) {
      event.preventDefault();
      if (!event.repeat) transformTools?.holdTranslateAxis(event.code);
      return;
    }
  }
  if (
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    event.key.toLowerCase() === "i" &&
    !event.repeat
  ) {
    event.preventDefault();
    cycleRenderStyle();
    return;
  }
  if (
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    event.key.toLowerCase() === "g" &&
    !event.repeat
  ) {
    event.preventDefault();
    toggleGhostRotation("translate");
    return;
  }
  if (
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    event.key.toLowerCase() === "t" &&
    !event.repeat
  ) {
    event.preventDefault();
    toggleGhostRotation();
    return;
  }
  if (
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    event.key.toLowerCase() === "b" &&
    !loadingProject
  ) {
    event.preventDefault();
    chooseWorkspace(workspace?.sculpting ? "brush" : "resume");
    return;
  }
  if (!event.metaKey && !event.ctrlKey && !event.altKey && !input.transforming) {
    const mode = ({ w: "translate", e: "rotate", r: "scale" } as Record<string, EditorMode>)[
      event.key.toLowerCase()
    ];
    if (mode && shapeGhost.model.enabled) {
      event.preventDefault();
      ui.status(
        "Hide the shape ghost to use layer gizmos. Ghost pose fields are in Shape Library.",
      );
      return;
    }
    if (mode) {
      event.preventDefault();
      chooseLayerMode(mode);
      if (!primitivePreview?.active)
        ui.status(
          mode === "rotate"
            ? `Rotate · ${layers.transformNode.name} · drag the surface; hold R/F/V for X/Y/Z`
            : mode === "translate"
              ? `Move · ${layers.transformNode.name} · drag the surface; hold E/D/C for X/Y/Z`
              : mode === "scale" && !layers.selectedGroupId && layers.active.layer.primitive
                ? layers.active.layer.primitive.kind === "box"
                  ? "Size Box · local X width · Y height · Z depth · centre scales all"
                  : layers.active.layer.primitive.kind === "cylinder"
                    ? "Size Cylinder · local Y height · X/Z diameter · centre scales all"
                    : "Size primitive · local dimension handles · centre scales all"
                : `${mode} · ${layers.transformNode.name}`,
        );
      return;
    }
  }
  if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "z") {
    event.preventDefault();
    if (!event.repeat) changeHistory(event.shiftKey);
  }
});
window.addEventListener("keyup", (event) => {
  transformTools?.releaseRotateAxis(event.code);
  transformTools?.releaseTranslateAxis(event.code);
});
window.addEventListener("blur", () => transformTools?.clearAxisConstraints());
let studioEnvironment: THREE.WebGLRenderTarget | null = null;
function syncRenderStyle(): void {
  const style = display.renderStyle;
  if (style !== "normal" && !studioEnvironment) {
    const room = new RoomEnvironment(),
      generator = new THREE.PMREMGenerator(renderer);
    try {
      studioEnvironment = generator.fromScene(room, 0.04);
    } finally {
      room.dispose();
      generator.dispose();
    }
  }
  scene.environment = style !== "normal" ? studioEnvironment!.texture : null;
  renderer.toneMapping = style !== "normal" ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping;
  renderer.toneMappingExposure = style === "glossy" ? 0.45 : style === "matte" ? 0.55 : 1;
  ui.renderStyle(style);
}
function setRenderStyle(style: RenderStyle): void {
  if (loadingProject || ui.modalOpen || xrBlocked()) return;
  stop();
  display.renderStyle = style;
  layers.syncPresentation();
  syncRenderStyle();
  ui.status(
    `${style === "normal" ? "Normal clay" : style === "matte" ? "Matte soft reflections" : "Glossy surface inspection"} · viewport only`,
  );
}
for (const button of document.querySelectorAll<HTMLButtonElement>("[data-render-style]"))
  button.onclick = () => setRenderStyle(validateRenderStyle(button.dataset.renderStyle));
function cycleRenderStyle(): void {
  setRenderStyle(
    RENDER_STYLES[(RENDER_STYLES.indexOf(display.renderStyle) + 1) % RENDER_STYLES.length],
  );
}
const paint = () =>
  new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );
async function heavy(text: string, work: () => void) {
  if (loadingProject || xrBlocked()) return;
  stop();
  loadingProject = true;
  ui.projectBusy(true);
  syncTransformUI();
  transformTools?.sync();
  ui.projectMessage(text);
  await paint();
  try {
    work();
    cursor.visible = false;
    pointerInside = false;
    lastRebuild = performance.now();
  } catch (error) {
    ui.projectMessage(message(error), true);
  } finally {
    loadingProject = false;
    refresh();
    ui.projectBusy(false);
  }
}
ui.onTransformAction((action) => {
  if (loadingProject || ui.modalOpen || xrBlocked() || layers.modellingBusy) {
    if (action.type === "field")
      ui.projectMessage("Finish the current editor operation before changing the transform.", true);
    syncTransformUI();
    return;
  }
  stop();
  try {
    if (action.type === "mode") {
      if (action.mode === "sculpt") chooseWorkspace(workspace?.sculpting ? "brush" : "resume");
      else chooseLayerMode(action.mode);
    } else if (action.type === "space") transformTools!.setSpace(action.space);
    else if (action.type === "reset") layers.setActiveTransform(identityTransform());
    else {
      if (!Number.isFinite(action.value)) throw new Error("Enter a finite transform value.");
      const next = copyTransform(layers.transformNode.transform),
        axis = "xyz".indexOf(action.field[1]);
      if (action.field === "scale") next.scale = [action.value, action.value, action.value];
      else if (action.field[0] === "p")
        next.position[axis] = action.value / display.precision.millimetresPerUnit;
      else next.rotation[axis] = (action.value * Math.PI) / 180;
      layers.setActiveTransform(next, { placeEnclosureFeature: action.field[0] === "p" });
    }
    cursor.visible = false;
    if (action.type !== "mode")
      ui.status(`${layers.transformNode.name} · ${input.mode} · transforms use metadata only`);
  } catch (error) {
    ui.projectMessage(message(error), true);
  }
  syncTransformUI();
  transformTools!.sync();
});
ui.onLayerAction(async (action, id, value) => {
  if (loadingProject || xrBlocked()) return;
  componentsUI?.deselect();
  stop();
  try {
    if (action === "new")
      return await heavy("Creating independent layer…", () => {
        const { empty, backend } = clayCreationOptions(id);
        layers.create(Number(value), empty, backend);
        ui.projectMessage("Independent layer created. Overlapping volumes remain separate.");
      });
    if (action === "duplicate") {
      await layers.duplicateAsync(id, undefined, (text) => ui.projectMessage(text));
      land("duplicate");
      refresh();
      return;
    }
    if (action === "delete") {
      const layer = layers.project.layerStack.get(id);
      layers.deleteObject(id);
      ui.toast("Layer deleted");
      ui.projectMessage(`Deleted ${layer.name}. Undo with Cmd/Ctrl+Z.`);
    } else if (action === "select") layers.select(id);
    else if (action === "rename") {
      layers.rename(id, value!);
      ui.layerName(layers.project.layerStack.get(id));
      return;
    } else if (action === "visible")
      layers.setFlag(id, "visible", !layers.project.layerStack.get(id).visible);
    else if (action === "lock")
      layers.setFlag(id, "locked", !layers.project.layerStack.get(id).locked);
    else if (action === "operation") layers.setOperation(id, value as LayerOperation);
    else if (action === "up") layers.move(id, -1);
    else if (action === "down") layers.move(id, 1);
    else if (action === "colour") {
      display.setColour(layers.project.id, id, value!);
      layers.syncPresentation();
      return;
    } else if (action === "mode") {
      display.mode = value === "layer-colours" ? "layer-colours" : "clay";
      layers.syncPresentation();
      return;
    }
    cursor.visible = false;
    refresh();
  } catch (error) {
    ui.projectMessage(message(error), true);
    refresh();
  }
});
document.getElementById("composition-mode")!.addEventListener("click", (event) => {
  const button = (event.target as Element).closest<HTMLButtonElement>("[data-surface-view]");
  if (xrBlocked() || loadingProject || !button) return;
  if (
    button.dataset.surfaceView === "boolean" &&
    layers.project.layerStack.layers.some((l) => l.visible && l.adaptive)
  )
    return ui.toast(
      "Local detail needs Layers view. Hide detailed layers for the Boolean preview.",
    );
  stop();
  layers.viewMode = button.dataset.surfaceView === "boolean" ? "boolean" : "separate";
  syncView();
  syncStats();
  cursor.visible = false;
  layers.composite.syncMetadata();
  const s = layers.composite.stats;
  ui.compositeInfo(
    booleanPreview
      ? layers.composite.failed
        ? "Preview unavailable"
        : s && !layers.composite.pending && !layers.composite.busy
          ? booleanPreviewReady
          : "Updating preview…"
      : "",
    s
      ? `Boolean preview · ${s.resolution}³${s.capped ? " · Reduced detail" : ""}`
      : "Updating preview…",
  );
});
const compositeQuality = document.querySelector<HTMLSelectElement>("#composite-quality")!;
compositeQuality.addEventListener("change", (event) => {
  if (xrBlocked()) return;
  layers.composite.setQuality(Number((event.target as HTMLSelectElement).value));
  updateSpacing();
});
const undoMeshCache = document.querySelector<HTMLInputElement>("#undo-mesh-cache")!;
layers.setUndoMeshCacheEnabled(undoMeshCache.checked);
undoMeshCache.addEventListener("change", () => {
  layers.setUndoMeshCacheEnabled(undoMeshCache.checked);
});
let bakeAbort: AbortController | null = null;
let bakeBounds: THREE.Box3Helper | null = null;
function showBakeBounds(plan: BakePlan | null): void {
  if (bakeBounds) {
    bakeBounds.removeFromParent();
    bakeBounds.geometry.dispose();
    const materials = Array.isArray(bakeBounds.material)
      ? bakeBounds.material
      : [bakeBounds.material];
    materials.forEach((m) => {
      m.dispose();
    });
    bakeBounds = null;
  }
  if (plan) {
    bakeBounds = new THREE.Box3Helper(
      new THREE.Box3(new THREE.Vector3(...plan.min), new THREE.Vector3(...plan.max)),
      0xa04b36,
    );
    scene.add(bakeBounds);
  }
}
document.getElementById("cancel-bake")!.addEventListener("click", () => bakeAbort?.abort());
window.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && bakeAbort) {
    event.preventDefault();
    bakeAbort.abort();
  }
});
document.getElementById("bake-layers")!.addEventListener("click", async () => {
  if (loadingProject || ui.modalOpen || xrBlocked()) return;
  stop();
  cursor.visible = false;
  const configured = ui.requestBake(
    (resolution, ids) => layers.bakePlan(resolution, ids),
    showBakeBounds,
    layers.project.layerStack.layers,
    layers.project.activeLayerId,
  );
  transformTools?.sync();
  const options = await configured;
  if (!options) {
    transformTools?.sync();
    return;
  }
  loadingProject = true;
  bakeAbort = new AbortController();
  ui.projectBusy(true);
  ui.bakeBusy(true);
  syncTransformUI();
  transformTools?.sync();
  ui.projectMessage("Baking a new independent SDF layer…");
  await paint();
  try {
    const layer = await layers.bake(options, bakeAbort.signal, ui.bakeProgress),
      s = layers.lastBakeStats!;
    if (options.sourceIds?.length === 2) land("merge");
    cursor.visible = false;
    pointerInside = false;
    ui.projectMessage(
      `Baked “${layer.name}” at ${s.resolution}³ · sample ${s.samplingMs.toFixed(0)} ms · mesh ${s.meshingMs.toFixed(0)} ms · total ${s.totalMs.toFixed(0)} ms. Original sources kept${options.hideSources ? " hidden" : "; Separate Layers selected"}. Undo restores the previous stack.`,
    );
    ui.status(`Baked ${layer.name} · ready to sculpt`);
  } catch (error) {
    ui.projectMessage(message(error), !bakeAbort.signal.aborted);
  } finally {
    bakeAbort = null;
    loadingProject = false;
    ui.bakeBusy(false);
    refresh();
    ui.projectBusy(false);
  }
});
document.getElementById("reset")!.addEventListener("click", () => {
  if (loadingProject || xrBlocked()) return;
  stop();
  try {
    layers.resetActive();
    ui.status(`Reset ${layers.active.layer.name} — undo available`);
    syncStats();
  } catch (error) {
    ui.projectMessage(message(error), true);
  }
});
const diameterInput = document.querySelector<HTMLInputElement>("#diameter-mm")!;
diameterInput.onchange = () => {
  const requested = diameterInput.valueAsNumber,
    mm = layers.display.precision.millimetresPerUnit;
  if (
    !loadingProject &&
    !xrBlocked() &&
    !ui.modalOpen &&
    !layers.drawing &&
    Number.isFinite(requested) &&
    requested > 0
  ) {
    const radius = Math.min(
      Number(document.querySelector<HTMLInputElement>("#radius")!.max),
      Math.max(ui.minimumRadius, requested / (2 * mm)),
    );
    const previousRadius = ui.radius;
    ui.setSettings({ ...ui.settings, radius });
    if (ui.radius !== previousRadius) desktopGuide.mark("size");
    if (requested < 4 * layers.active.volume.step * layers.active.layer.transform.scale[0] * mm)
      ui.toast(
        `Requested diameter spans fewer than four voxels and may disappear. Using ${(2 * radius * mm).toPrecision(3)} mm.`,
      );
    else if (Math.abs(2 * radius * mm - requested) > 1e-6)
      ui.toast(
        "Outside brush range. Diameter adjusted to " + (2 * radius * mm).toPrecision(3) + " mm.",
      );
  }
  updateSpacing();
};
function updateSpacing() {
  const { volume, layer } = layers.active;
  const adaptive = document.getElementById("adaptive-detail");
  if (adaptive) {
    adaptive.hidden =
      !layer.adaptive &&
      (!adaptiveEnabled ||
        !(volume instanceof SparseSDFVolume) ||
        !!layer.primitive ||
        !!layer.procedural ||
        !!layer.detail ||
        !!layer.assemblyPart ||
        !!layer.array ||
        layer.operation !== "union" ||
        !!layer.booleanModifiers?.length);
    adaptive.textContent = layer.adaptive
      ? `Edit local detail · ${layer.adaptive.factor}×`
      : "Local detail · Experimental";
  }
  const output = document.getElementById("detail-spacing")!;
  const button = document.querySelector<HTMLButtonElement>("#refine-copy")!;
  if (!hasUniformScale(layer.transform)) {
    button.hidden = true;
    output.textContent = "Set a uniform scale to sculpt.";
    return;
  }
  const spacing = volume.step * uniformScale(layer.transform);
  const mm = layers.display.precision.millimetresPerUnit;
  const minimum = layer.detail ? Math.min(0.12, 2 * spacing) : fineBrushMinimum(spacing);
  const radiusInput = document.querySelector<HTMLInputElement>("#radius")!;
  radiusInput.max = "0.5";
  ui.setMinimumRadius(minimum);
  const edge = volume.extent * 2 * uniformScale(layer.transform);
  if (layer.detail && ui.radius > edge * 0.4) ui.setSettings({ ...ui.settings, radius: edge / 10 });
  radiusInput.max = String(layer.detail ? Math.min(0.5, edge * 0.4) : 0.5);
  document.querySelector<HTMLButtonElement>("#apply-resolution")!.disabled =
    !!layer.detail || !!layer.adaptive;
  const wheel = document.querySelector<HTMLInputElement>(".tool-radius");
  if (wheel) {
    wheel.step = "any";
    wheel.min = String(minimum);
    wheel.max = radiusInput.max;
  }
  diameterInput.value = String(Number((ui.radius * 2 * mm).toPrecision(6)));
  const previewStep = layer.detail && booleanPreview ? layers.composite.stats?.step : undefined;
  const warning =
    previewStep && previewStep > spacing
      ? ` · Preview ${(previewStep * mm).toPrecision(3)} mm per voxel may hide fine marks`
      : "";
  const expanded = !isLegacyCubicGrid(volume);
  button.hidden = !layers.canRefineLayer(layer);
  document.getElementById("inspect-region")!.hidden = !layer.detail;
  button.title = "Keep the original hidden and halve voxel spacing. Undo restores the original.";
  output.textContent =
    layer.primitive || layer.procedural
      ? "Choose Sculpt overlay below to keep this object editable."
      : `${layer.detail ? (layer.operation === "difference" ? "Add carves · Subtract erases the recess. " : "Add raises clay. ") : ""}Radius ${(ui.radius * mm).toPrecision(3)} mm · ${(spacing * mm).toPrecision(3)} mm per voxel · ${((2 * ui.radius) / spacing).toFixed(1)} voxels across brush${warning}${expanded ? " · Expanded layer" : ""}${2 * ui.radius < 4 * spacing ? " · Brush may miss fine features" : ui.radius < 0.12 ? " · Fine radius for this session" : ""}`;
  if (!button.hidden) {
    const dimensions = volume.dimensions.map((n) => 2 * n - 1);
    const grid = expanded ? dimensions.join("×") : `${dimensions[0]}³`;
    const samples = dimensions.reduce((n, d) => n * d, 1);
    const cap = compositeQuality.value;
    output.textContent += ` · Refined copy ${grid} · ${(spacing / 2).toPrecision(3)} world units (${((spacing * mm) / 2).toPrecision(3)} mm) · ${((samples * 4) / 2 ** 20).toFixed(1)} MiB field at full occupancy before page overhead, paint and mesh · Preview cap ${cap}³. Original hidden, Undo restores it.`;
  }
}
document.getElementById("inspect-region")!.addEventListener("click", () => {
  if (loadingProject || xrBlocked() || ui.modalOpen || layers.drawing) return;
  const editor = layers;
  try {
    inspectRegion(editor, () => editor === layers && !xrBlocked() && !loadingProject);
  } catch (error) {
    ui.toast(message(error));
  }
});
document.getElementById("radius")!.addEventListener("input", updateSpacing);
const adaptiveEnabled = new URLSearchParams(location.search).get("adaptiveDetail") !== "0";
{
  const button = document.createElement("button");
  button.type = "button";
  button.id = "adaptive-detail";
  button.textContent = "Local detail · Experimental";
  document.getElementById("refine-copy")?.after(button);
  updateSpacing();
  button.onclick = async () => {
    if (loadingProject || projectBrowser.busy || xrBlocked() || ui.modalOpen || layers.drawing)
      return;
    stop();
    if (!layers.recoveryReady) return ui.toast("Wait for the current edit to finish.");
    loadingProject = true;
    ui.projectBusy(true);
    let downloadProject = false;
    try {
      recovery?.cancelJob();
      await recovery?.settle();
      layers.viewMode = "separate";
      syncView();
      cursor.visible = false;
      const { useAdaptiveBrush } = await import("./adaptive-workspace");
      const action = await useAdaptiveBrush(
        layers,
        renderer.domElement,
        scene,
        camera,
        controls,
        syncStats,
      );
      if (action === "remove") layers.removeLocalDetail();
      downloadProject = action === "download";
    } catch (error) {
      ui.toast(message(error));
    } finally {
      loadingProject = false;
      ui.projectBusy(false);
      refresh();
    }
    if (downloadProject) await downloadCurrentProject();
  };
}
document.getElementById("refine-copy")!.addEventListener("click", async () => {
  if (loadingProject || xrBlocked() || ui.modalOpen) return;
  stop();
  const controller = new AbortController();
  const cancel = document.getElementById("cancel-refine")!;
  const abort = () => controller.abort();
  cancel.hidden = false;
  cancel.addEventListener("click", abort);
  loadingProject = true;
  ui.projectBusy(true);
  ui.status("Refining clay… Original retained.");
  try {
    const copy = await layers.refineActive(controller.signal);
    ui.toast(`${copy.name} · half voxel spacing. Undo restores the original.`);
  } catch (error) {
    ui.toast(controller.signal.aborted ? "Refinement cancelled. Original kept." : message(error));
  } finally {
    cancel.hidden = true;
    cancel.removeEventListener("click", abort);
    loadingProject = false;
    ui.projectBusy(false);
    refresh();
  }
});
document.getElementById("apply-resolution")!.addEventListener("click", () => {
  const requested = Number(document.querySelector<HTMLSelectElement>("#resolution")!.value);
  if (requested === layers.active.layer.volume.resolution) return;
  if (!isLegacyCubicGrid(layers.active.volume)) {
    ui.toast(
      layers.canRefineLayer(layers.active.layer)
        ? "Use Refine a copy to preserve expanded bounds."
        : "This expanded layer cannot be resampled. Add a separate detail layer.",
    );
    return;
  }
  void heavy("Resampling only the active layer…", () => {
    const name = layers.active.layer.name,
      start = performance.now();
    layers.resampleActive(requested);
    ui.projectMessage(
      `${name}: ${requested}³ in ${(performance.now() - start).toFixed(0)} ms. Only this layer’s voxel history cleared; transforms retained. Other volumes unchanged.`,
    );
  });
});
function download(data: Blob, name: string) {
  const url = URL.createObjectURL(data),
    link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
document
  .getElementById("save-project")!
  .addEventListener("click", () => void projectBrowser.activate("library:save"));
const cutDialog = document.querySelector<HTMLDialogElement>("#cut-dialog")!;
let activeCut: AbortController | null = null;
const cutAxis = document.querySelector<HTMLSelectElement>("#cut-axis")!,
  cutScope = document.querySelector<HTMLSelectElement>("#cut-scope")!,
  cutOffset = document.querySelector<HTMLInputElement>("#cut-offset")!,
  cutTiltX = document.querySelector<HTMLInputElement>("#cut-tilt-x")!,
  cutTiltY = document.querySelector<HTMLInputElement>("#cut-tilt-y")!;
function previewCutPlane() {
  const axis = cutAxis.value,
    normal = new THREE.Vector3(axis === "x" ? 1 : 0, axis === "y" ? 1 : 0, axis === "z" ? 1 : 0)
      .applyEuler(
        new THREE.Euler(
          (Number(cutTiltX.value) * Math.PI) / 180,
          (Number(cutTiltY.value) * Math.PI) / 180,
          0,
          "XYZ",
        ),
      )
      .normalize();
  cutPlanePreview.position.copy(normal).multiplyScalar(Number(cutOffset.value));
  cutPlanePreview.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
  cutPlanePreview.visible = cutDialog.open;
  document.querySelector<HTMLOutputElement>("#cut-offset-value")!.value = Number(
    cutOffset.value,
  ).toFixed(2);
}
document.getElementById("cut-plane")!.addEventListener("click", () => {
  if (loadingProject || xrBlocked() || ui.modalOpen || !layers.recoveryReady) return;
  stop();
  cutAxis.value = "x";
  cutOffset.value = "0";
  cutTiltX.value = "0";
  cutTiltY.value = "0";
  previewCutPlane();
  cutDialog.showModal();
  previewCutPlane();
});
for (const control of [cutAxis, cutScope, cutOffset, cutTiltX, cutTiltY])
  control.addEventListener("input", previewCutPlane);
cutDialog.addEventListener("close", () => {
  cutPlanePreview.visible = false;
  if (activeCut) {
    activeCut.abort();
    activeCut = null;
  }
});
document.getElementById("cut-apply")!.addEventListener("click", (event) => {
  event.preventDefault();
  if (activeCut || loadingProject || xrBlocked()) return;
  const normal = new THREE.Vector3(
      cutAxis.value === "x" ? 1 : 0,
      cutAxis.value === "y" ? 1 : 0,
      cutAxis.value === "z" ? 1 : 0,
    )
      .applyEuler(
        new THREE.Euler(
          (Number(cutTiltX.value) * Math.PI) / 180,
          (Number(cutTiltY.value) * Math.PI) / 180,
          0,
          "XYZ",
        ),
      )
      .normalize(),
    plane = {
      normal: normal.toArray() as [number, number, number],
      point: normal.clone().multiplyScalar(Number(cutOffset.value)).toArray() as [
        number,
        number,
        number,
      ],
    },
    abort = new AbortController(),
    status = document.getElementById("cut-preview-status")!,
    button = document.getElementById("cut-apply") as HTMLButtonElement;
  activeCut = abort;
  button.disabled = true;
  document.getElementById("cut-error")!.textContent = "";
  void layers
    .cutByPlane(
      plane,
      abort.signal,
      (stage) => {
        status.textContent = stage;
      },
      cutScope.value as "active" | "all-editable",
    )
    .then(() => {
      status.textContent = "Cut complete · new layers created. Undo restores all sources.";
      ui.projectMessage(
        "Cut complete. The resulting pieces are editable, and one Undo restores the source layers.",
      );
      syncStats();
    })
    .catch((error) => {
      if (!abort.signal.aborted) document.getElementById("cut-error")!.textContent = message(error);
      status.textContent = abort.signal.aborted
        ? "Cut cancelled · original layers kept"
        : "Cut preview failed · original layers kept";
    })
    .finally(() => {
      if (activeCut === abort) activeCut = null;
      button.disabled = false;
    });
});
const disposeSavePress = bindDesktopSavePress(
  document.querySelector<HTMLButtonElement>("#header-save")!,
  saveActive,
  downloadCurrentProject,
);
document.getElementById("new-project")!.addEventListener("click", () => {
  if (loadingProject || xrBlocked() || ui.modalOpen || !layers.recoveryReady) return;
  stop();
  showProjectBrowser();
  void projectBrowser.activate("library:new");
});
const projectFile = document.querySelector<HTMLInputElement>("#project-file")!;
document.getElementById("open-project")!.addEventListener("click", () => {
  if (loadingProject || xrBlocked()) return;
  stop();
  projectFile.value = "";
  projectFile.click();
});

// Read through these getters after every project swap. Long-running jobs capture
// their source once and check identity again before publishing their result.
const desktopExport = mountDesktopExport({
  get layers() {
    return layers;
  },
  get recovery() {
    return recovery;
  },
  get busy() {
    return loadingProject;
  },
  set busy(value: boolean) {
    loadingProject = value;
  },
  get directory() {
    return projectBrowser.file?.directory;
  },
  ui,
  xrBlocked,
  refresh,
  message,
  paint,
  stop,
  download,
  syncView,
  syncTransformUI,
  syncTools: () => transformTools?.sync(),
});
const projectOpen = mountProjectOpen(projectFile, {
  get layers() {
    return layers;
  },
  get recovery() {
    return recovery;
  },
  get busy() {
    return loadingProject;
  },
  set busy(value: boolean) {
    loadingProject = value;
  },
  get signal() {
    return libraryAbort.signal;
  },
  get browser() {
    return projectBrowser;
  },
  ui,
  xrBlocked,
  refresh,
  message,
  showProjectBrowser,
  libraryOpen: () => libraryDialog.open,
  stage: () => stagingView(libraryDialog, renderer, camera, scene, controls),
  clearExport: desktopExport.clear,
  syncTools() {
    syncTransformUI();
    transformTools?.sync();
  },
  suspendEditing() {
    xrExperience?.screen?.suspend();
    xrExperience?.controllers.suspend();
    precision?.start(0);
    editorTools?.clearMoveSelection();
    stop();
  },
  adopt(candidate) {
    references.clear();
    referenceEditor?.finish();
    inspection?.close();
    xrRig.sculptureRoot.remove(layers.group, layers.composite.group);
    layers.dispose();
    layers = candidate;
  },
  refreshProject() {
    const { project } = layers;
    layers.setUndoMeshCacheEnabled(undoMeshCache.checked);
    desktopExport.clear();
    display = layers.display;
    layers.interruptBackground = interruptBackground;
    shapeGhost.reset();
    layers.composite.setQuality(Number(compositeQuality.value));
    xrRig.sculptureRoot.add(layers.group, layers.composite.group);
    syncView();
    document.querySelector<HTMLInputElement>("#radius")!.max = "0.5";
    ui.setMinimumRadius(0.12);
    workspace?.finishStarter();
    ui.setSettings(project.settings);
    editorTools?.restorePreferences(project.toolPreferences);
    controls.dispose();
    camera.up.set(0, 1, 0);
    cameraView = "Perspective";
    flipped = false;
    syncCameraBar(cameraView, flipped);
    camera.position.fromArray(project.settings.camera.position);
    controls = createCameraControls();
    controls.target.fromArray(project.settings.camera.target);
    controls.update();
    cursor.visible = false;
    pointerInside = false;
    lastRebuild = performance.now();
  },
});
const openProjectFile = projectOpen.open;
const newsPanel = mountWhatsNew(document.getElementById("xr-tips-slot")!, whatsNew);
const showReleaseNotes = mountReleaseNotice(newsPanel, __APP_VERSION__, returningVisitor);

editorTools = new EditorToolState({
  layers: () => layers,
  shape: shapeGhost.model,
  minimumRadius: () => ui.minimumRadius,
  settings: () => ui.settings,
  setSettings: (value) => {
    ui.setSettings(value);
    updateSpacing();
  },
  mode: () => input.mode,
  selectTool: (tool) => {
    if (
      tool === "flatten" ||
      tool === "inflate" ||
      tool === "scrape" ||
      tool === "pinch" ||
      tool === "crease"
    ) {
      chooseWorkspace("brush", true);
      return;
    }
    if (tool === "transform") chooseLayerMode("translate", true);
    else
      chooseWorkspace(
        tool === "stamp"
          ? "boolean"
          : tool === "smooth"
            ? "smooth"
            : tool === "paint"
              ? "paint"
              : "brush",
        true,
      );
  },
  selectTransform: (mode) => chooseLayerMode(mode, true),
  busy: () => loadingProject || ui.modalOpen,
  changed: () => {
    shapeLibraryUI.refresh();
    cursor.visible = false;
    refresh();
    xrExperience?.refreshSculptureInfo();
  },
});
desktopLayers = new DesktopLayerPalette(
  () => layers,
  document.getElementById("layer-list")!,
  () => {
    stop();
    chooseLayerMode("translate");
    refresh();
  },
  () => refresh(),
  (text) => ui.projectMessage(text, true),
  () => loadingProject || ui.modalOpen || xrBlocked(),
  () => {
    componentsUI?.deselect();
    stop();
  },
  () => enclosureControlsUI?.followLayerSelection(),
  (editor) => {
    workspace?.show("build");
    if (editor === "text") primitivesUI?.openSelectedText();
    else enclosureControlsUI?.openSelected(editor !== "enclosure");
  },
);
document.querySelector(".layers-panel")!.addEventListener(
  "click",
  (event) => {
    const assembly = precision?.primitives.assembly;
    if (!assembly?.picking || loadingProject || ui.modalOpen || xrBlocked()) return;
    const title = (event.target as Element).closest(".hierarchy-name"),
      id = title?.closest<HTMLElement>("[data-node-id]")?.dataset.nodeId;
    if (!id) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    assembly.pickLayer(id);
  },
  true,
);
desktopLayers.render();
const precisionPanel = document.querySelector<HTMLDetailsElement>("#tool-settings")!;
const precisionTitle = precisionPanel.querySelector("summary")!;
const precisionOptions = precisionPanel.querySelector<HTMLElement>(".precision-options")!;
const brushOptions = document.getElementById("brush-options")!;
const sidebarTools = document.getElementById("sidebar-tools")!;
const studioView = document.getElementById("studio-view")!;
const tube = document.createElement("button");
tube.type = "button";
tube.textContent = "Draw tube";
tube.onclick = () => {
  try {
    chooseWorkspace("tube");
    precisionTitle.scrollIntoView({ block: "nearest" });
  } catch (error) {
    ui.status(message(error));
  }
};
document.querySelector(".shape-library-actions")!.append(tube);
let precisionKey = "";
function syncPrecisionOptions() {
  const options = editorTools!.options(),
    key = JSON.stringify(options);
  if (key === precisionKey) return;
  precisionKey = key;
  precisionOptions.replaceChildren();
  // The desktop has direct controls for these fields. Leave the shared XR
  // options intact, including tools with their own sizing such as Tube.
  const hasBrush = options.some((o) => o.id === "strength");
  brushOptions.hidden = !hasBrush;
  const hasHardness = options.some((o) => o.id === "hardness");
  brushOptions.classList.toggle("no-hardness", !hasHardness);
  const hint = precisionTitle.querySelector("small");
  if (hint) {
    hint.hidden = !hasBrush;
    hint.textContent = hasHardness ? "Diameter and hardness" : "Diameter and symmetry";
  }
  for (const o of options) {
    if (hasBrush && ["radius", "strength", "hardness", "operation"].includes(o.id)) continue;
    if (
      editorTools!.active === "tube" &&
      !layers.active.layer.procedural &&
      [
        "tube-radius",
        "tube-edit-note",
        "tube-insert",
        "tube-delete",
        "tube-close",
        "tube-bake",
      ].includes(o.id)
    )
      continue;
    const row = document.createElement("div"),
      label = document.createElement("span"),
      value = document.createElement("span"),
      controls = document.createElement("div");
    row.className = "precision-option";
    label.className = "precision-option-label";
    value.className = "precision-option-value";
    controls.className = "precision-option-controls";
    label.textContent = o.label;
    value.textContent = o.value;
    row.append(label, value, controls);
    if (o.id === "paint-colour") {
      const picker = document.createElement("input");
      picker.type = "color";
      picker.value = layers.paintColour;
      picker.setAttribute("aria-label", "Custom paint colour");
      picker.disabled = o.disabled || editorTools!.busy;
      picker.oninput = () => {
        try {
          editorTools!.setPaintColour(picker.value);
        } catch (error) {
          ui.status(message(error));
        }
      };
      controls.append(picker);
    }
    if (o.stepActions || o.increase || o.decrease)
      for (const direction of [-1, 1] as const) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = direction === 1 ? "＋" : "−";
        button.setAttribute(
          "aria-label",
          `${direction === 1 ? "Increase" : "Decrease"} ${o.label}`,
        );
        button.disabled = o.disabled || !(direction === 1 ? o.increase : o.decrease);
        button.onclick = () => {
          try {
            if (o.stepActions) {
              void editorTools!
                .splineAction(direction === 1 ? o.stepActions.increase : o.stepActions.decrease)
                .catch((error) => ui.status(message(error)));
            } else editorTools!.adjust(o.id, direction);
            syncPrecisionOptions();
          } catch (error) {
            ui.status(message(error));
          }
        };
        controls.append(button);
      }
    if (
      o.action &&
      (o.action.startsWith("tube-") || o.action.startsWith("mask-") || o.action === "paint-clear")
    ) {
      const button = document.createElement("button");
      button.textContent = o.label;
      button.disabled = o.disabled;
      button.onclick = () => {
        try {
          if (o.action === "paint-clear") editorTools!.paintAction();
          else if (o.action!.startsWith("mask-")) editorTools!.maskAction(o.action!);
          else
            void editorTools!.splineAction(o.action!).catch((error) => ui.status(message(error)));
        } catch (error) {
          ui.status(message(error));
        }
      };
      row.classList.add("precision-option-action");
      label.hidden = true;
      value.hidden = o.action !== "tube-bake";
      controls.append(button);
    }
    if (!controls.childElementCount) row.classList.add("precision-option-note");
    precisionOptions.append(row);
  }
}
ui.onBrushSelection((mode) => {
  try {
    editorTools!.select(
      mode === "add" || mode === "subtract"
        ? "clay"
        : mode === "paint-erase"
          ? "paint"
          : mode === "mask-erase"
            ? "mask"
            : mode,
    );
    ui.setSettings({ ...ui.settings, mode });
    syncStats();
    if (mode === "paint" || mode === "paint-erase") precisionPanel.open = true;
  } catch (error) {
    ui.status(message(error));
  }
});
const desktopPreviewRoot = new THREE.Group();
scene.add(desktopPreviewRoot);
const desktopFieldCursor = new XRBrushPreview(desktopPreviewRoot);
const desktopMirrorCursor = new XRBrushPreview(desktopPreviewRoot);
const desktopMirrorPlane = new XRMirrorPlane(editorTools!, desktopPreviewRoot);
const desktopPathGeometry = new THREE.BufferGeometry(),
  desktopPathMaterial = new THREE.LineBasicMaterial({ color: "#267c78", depthTest: false });
const desktopPath = new THREE.Line(desktopPathGeometry, desktopPathMaterial),
  desktopMirrorPath = new THREE.Line(desktopPathGeometry, desktopPathMaterial),
  desktopPaths = new THREE.Group();
desktopPaths.matrixAutoUpdate = false;
desktopPaths.add(desktopPath, desktopMirrorPath);
scene.add(desktopPaths);
const desktopTube = new DesktopTubeTool(
  () => layers,
  editorTools!,
  desktopPreviewRoot,
  camera,
  renderer.domElement,
  () => controls.target,
  () =>
    !loadingProject &&
    !ui.modalOpen &&
    !xrBlocked() &&
    !input.referenceEditing &&
    !precision?.active &&
    !precision?.primitives.placing &&
    !primitivePreview?.active &&
    !precision?.primitives.assembly.ownsPointer &&
    !!workspace?.sculpting &&
    input.mode === "sculpt",
  () => refresh(),
);
const xrRig = new XRSceneRig(scene, camera);
xrRig.sculptureRoot.add(layers.group, layers.composite.group);
const lighting = new LightRig(
  () => display.lighting,
  xrRig.workspaceRoot,
  light,
  fill,
  ambient,
  () => {
    xrRig.sculptureRoot.updateMatrix();
    xrRig.turntable.group.updateMatrix();
    return xrRig
      .visibleBounds()
      .getCenter(new THREE.Vector3())
      .applyMatrix4(xrRig.sculptureRoot.matrix)
      .applyMatrix4(xrRig.turntable.group.matrix);
  },
  () => display.renderStyle,
  (id) => {
    if (!layers.project.layerStack.layers.some((candidate) => candidate.id === id)) return null;
    xrRig.workspaceRoot.updateWorldMatrix(true, false);
    const bounds = new THREE.Box3().setFromObject(layers.runtime(id).surface.group);
    if (bounds.isEmpty()) return null;
    return xrRig.workspaceRoot.worldToLocal(bounds.getCenter(new THREE.Vector3()));
  },
);
let shadowsActive = false,
  shadowBoundsDirty = true,
  shadowInspectionMode = false,
  shadowLightPose = new Float64Array(6).fill(Number.NaN);
synchronizeShadows = (boundsChanged = false) => {
  if (boundsChanged) shadowBoundsDirty = true;
  if (lighting.inspection.enabled !== shadowInspectionMode) {
    shadowInspectionMode = lighting.inspection.enabled;
    shadowBoundsDirty = true;
    shadowLightPose.fill(Number.NaN);
  }
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const enabled = shouldCastKeyShadow(
    !!display.lighting?.enabled,
    !!display.lighting?.shadows?.enabled,
    lighting.inspection.enabled,
  );
  const key = lighting.lights[0];
  applyKeyShadowState(
    renderer,
    lighting.lights as [THREE.DirectionalLight, THREE.DirectionalLight, THREE.DirectionalLight],
    [layers.group, layers.composite.group],
    enabled,
  );
  if (enabled !== shadowsActive) {
    shadowsActive = enabled;
    shadowBoundsDirty = true;
    shadowLightPose.fill(Number.NaN);
  }
  if (!enabled) return;
  const position = key.position,
    target = key.target.position,
    poseChanged =
      !lighting.inspection.enabled &&
      (shadowLightPose[0] !== position.x ||
        shadowLightPose[1] !== position.y ||
        shadowLightPose[2] !== position.z ||
        shadowLightPose[3] !== target.x ||
        shadowLightPose[4] !== target.y ||
        shadowLightPose[5] !== target.z);
  if (!shadowBoundsDirty && !poseChanged) return;
  shadowBoundsDirty = false;
  shadowLightPose[0] = position.x;
  shadowLightPose[1] = position.y;
  shadowLightPose[2] = position.z;
  shadowLightPose[3] = target.x;
  shadowLightPose[4] = target.y;
  shadowLightPose[5] = target.z;

  // visibleBounds is in sculpture-root coordinates. Convert it once to the
  // workspace coordinates shared by the Key and its target, then fit a
  // conservative sphere so turntable rotation stays inside the orthographic map.
  const bounds = xrRig.visibleBounds();
  if (bounds.isEmpty()) return;
  xrRig.workspaceRoot.updateWorldMatrix(true, false);
  xrRig.sculptureRoot.updateWorldMatrix(true, false);
  const toWorkspace = new THREE.Matrix4()
    .copy(xrRig.workspaceRoot.matrixWorld)
    .invert()
    .multiply(xrRig.sculptureRoot.matrixWorld);
  bounds.applyMatrix4(toWorkspace);
  fitKeyShadowFrustum(key, bounds, lighting.inspection.enabled ? target : undefined);
};
const worldUI = worldSettingsUI(
  () => display,
  studioView,
  () => loadingProject || ui.modalOpen || xrBlocked(),
);
const lightUI = lightingUI(
  () => display,
  lighting,
  studioView,
  () => loadingProject || ui.modalOpen || xrBlocked(),
  () => {
    lighting.sync();
    const bounds = new THREE.Box3().setFromObject(lighting.handles);
    bounds.union(new THREE.Box3().setFromObject(layers.group));
    if (!bounds.isEmpty()) frameAgentBounds(camera, controls, bounds);
  },
  () => layers.project.layerStack.layers,
);
const lightTransformObject = new THREE.Object3D();
scene.add(lightTransformObject);
const lightTransform = new TransformControls(camera, renderer.domElement);
lightTransform.setSize(0.85);
scene.add(lightTransform.getHelper());
lightTransform.attach(lightTransformObject);
let lightTransformDragging = false;
lightTransform.addEventListener("mouseDown", () => {
  lightTransformDragging = true;
  controls.enabled = false;
});
lightTransform.addEventListener("objectChange", () => {
  if (!lightTransformDragging || !lighting.selected) return;
  const p = lighting.config.lights[lighting.selected];
  const position = lightTransformObject.position.clone();
  const target = lighting.targetPosition(lighting.selected);
  if (lightTransform.mode === "translate") {
    const delta = position.clone().sub(new THREE.Vector3().fromArray(p.position));
    p.position = [position.x, position.y, position.z];
    if (!p.targetLayerId) {
      const movedTarget = new THREE.Vector3().fromArray(p.target).add(delta);
      p.target = [movedTarget.x, movedTarget.y, movedTarget.z];
    }
  } else {
    const direction = target.clone().sub(position);
    const distance = Math.max(0.001, direction.length());
    const base = new THREE.Matrix4().lookAt(position, target, new THREE.Vector3(0, 1, 0));
    const baseRotation = new THREE.Quaternion()
      .setFromRotationMatrix(base)
      .invert()
      .multiply(lightTransformObject.quaternion);
    const angle = 2 * Math.atan2(baseRotation.z, baseRotation.w);
    p.roll = Math.atan2(Math.sin(angle), Math.cos(angle));
    if (!p.targetLayerId) {
      direction.set(0, 0, -distance).applyQuaternion(lightTransformObject.quaternion).add(position);
      p.target = [direction.x, direction.y, direction.z];
    }
  }
  p.position = [position.x, position.y, position.z];
  lighting.sync();
});
lightTransform.addEventListener("mouseUp", () => {
  lightTransformDragging = false;
  controls.enabled = input.cameraEnabled;
});
function syncLightTransform() {
  const id = lighting.selected;
  const visible = !!(
    id &&
    lighting.desktopVisible &&
    (input.mode === "translate" || input.mode === "rotate") &&
    !loadingProject &&
    !ui.modalOpen &&
    !xrBlocked()
  );
  lightTransform.enabled = visible;
  lightTransform.getHelper().visible = visible;
  if (!visible || !id || lightTransformDragging) return;
  const settings = lighting.config.lights[id];
  const position = new THREE.Vector3().fromArray(settings.position);
  const target = lighting.targetPosition(id);
  lightTransformObject.position.copy(position);
  lightTransformObject.quaternion.setFromRotationMatrix(
    new THREE.Matrix4().lookAt(position, target, new THREE.Vector3(0, 1, 0)),
  );
  lightTransformObject.rotateZ(settings.roll ?? 0);
  lightTransform.mode = input.mode === "rotate" ? "rotate" : "translate";
  lightTransformObject.updateMatrixWorld(true);
}
renderer.domElement.addEventListener("pointermove", (event) => {
  if (!lighting.desktopVisible || loadingProject || ui.modalOpen || xrBlocked()) return;
  updatePointer(event);
  raycaster.setFromCamera(pointer, camera);
  lighting.hover = lighting.pickHandle(raycaster.ray);
});
renderer.domElement.addEventListener("pointerleave", () => {
  if (lighting.desktopVisible) lighting.hover = null;
});

const references = new ReferenceView(
  () => display.references,
  xrRig.workspaceRoot,
  xrRig.turntable.group,
);
function applySurfaceSnap(
  ray: THREE.Ray,
  transform: import("./transform").VolumeTransform,
  caster = new THREE.Raycaster(),
): import("./transform").VolumeTransform {
  const settings = editorTools?.surfaceSnap;
  if (!settings?.enabled) {
    previousSnapHit = undefined;
    snapArrow.visible = false;
    return transform;
  }
  const selectedId = layers.transformNode.id,
    excluded = new Set<string>([selectedId]);
  if (layers.selectedGroupId)
    for (const id of layers.project.layerStack.hierarchy.descendants(selectedId)) excluded.add(id);
  const targets: SurfaceSnapTarget[] = [];
  for (const layer of layers.project.layerStack.layers) {
    if (!layer.editable || excluded.has(layer.id)) continue;
    const root = layers.runtime(layer.id).surface.group;
    root.updateWorldMatrix(true, true);
    root.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.isMesh && mesh.visible && mesh.geometry?.getAttribute("position"))
        targets.push({ id: layer.id, mesh, kind: "sculpt" });
    });
  }
  if (layers.viewMode === "boolean") {
    const participants = new Set<string>();
    for (const layer of layers.project.layerStack.layers) {
      if (layer.booleanModifiers?.length) {
        participants.add(layer.id);
        for (const modifier of layer.booleanModifiers) participants.add(modifier.sourceId);
      }
      if (layer.array?.enabled) participants.add(layer.id);
    }
    if (!participants.has(selectedId)) {
      layers.composite.group.updateWorldMatrix(true, true);
      layers.composite.group.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (mesh.isMesh && mesh.visible && mesh.geometry?.getAttribute("position"))
          targets.push({ id: "boolean-result", mesh, kind: "boolean" });
      });
    }
  }
  for (const [id, panel] of references.panels)
    if (panel.record.mime === "model/stl" && panel.record.visible) {
      panel.mesh.updateWorldMatrix(true, false);
      targets.push({ id: `reference:${id}`, mesh: panel.mesh, kind: "reference" });
    }
  layers.group.updateWorldMatrix(true, false);
  const anchorScale =
      new THREE.Vector3().setFromMatrixScale(layers.group.matrixWorld).length() / Math.sqrt(3),
    radiusWorld = (settings.radiusMM / layers.display.precision.millimetresPerUnit) * anchorScale;
  const hit =
    settings.targetMode === "scene"
      ? raycastSceneAlignment(ray, layers.group.matrixWorld, radiusWorld)
      : settings.targetMode === "bounds"
        ? raycastBoundsAlignment(ray, targets, radiusWorld, excluded)
        : raycastSurface(ray, targets, excluded, previousSnapHit, settings.hysteresis, caster);
  if (!hit) {
    previousSnapHit = undefined;
    snapArrow.visible = false;
    return transform;
  }
  previousSnapHit = hit;
  snapArrow.position.copy(hit.point);
  snapArrow.setDirection(hit.normal);
  snapArrow.visible = true;
  const object = layers.transformObject,
    parent = object.parent;
  if (!parent) return transform;
  parent.updateWorldMatrix(true, false);
  layers.group.updateWorldMatrix(true, false);
  const mapped = hitInParentSpace(
    hit,
    layers.group.matrixWorld,
    parent.matrixWorld,
    hit.target.kind === "scene-axis" || hit.target.kind === "scene-center"
      ? 0
      : settings.offsetMM / layers.display.precision.millimetresPerUnit,
    hit.target.kind !== "scene-axis" && hit.target.kind !== "scene-center" && settings.flipNormal,
  );
  if (!mapped) return transform;
  const { point, normal } = mapped,
    rotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(...transform.rotation, "XYZ")),
    result = snappedPose(
      rotation,
      new THREE.Vector3(...transform.scale),
      new THREE.Vector3(),
      { ...hit, point, normal },
      {
        ...settings,
        flipNormal:
          hit.target.kind === "scene-axis" || hit.target.kind === "scene-center"
            ? false
            : settings.flipNormal,
        align:
          hit.target.kind === "scene-axis" || hit.target.kind === "scene-center"
            ? "position"
            : settings.align,
        offsetMM: 0,
      },
      1,
    );
  if (!result) return transform;
  const euler = new THREE.Euler().setFromQuaternion(result.rotation, "XYZ");
  return {
    position: result.position.toArray() as [number, number, number],
    rotation: [euler.x, euler.y, euler.z],
    scale: transform.scale,
  };
}
precision = new PrecisionTools(
  () => layers,
  references,
  () => {
    refresh();
  },
);
precision.sync();
primitivePreview = new PrimitiveDraftPreview(
  camera,
  renderer.domElement,
  scene,
  precision.primitives,
  input,
  () =>
    loadingProject ||
    ui.modalOpen ||
    xrBlocked() ||
    input.referenceEditing ||
    shapeGhost.model.enabled ||
    !!precision?.active ||
    !!precision?.primitives.assembly.ownsPointer,
  () => primitivesUI?.sync(),
  (enabled) => {
    controls.enabled = enabled;
  },
);
let primitivePanelState = "";
primitivesUI = primitiveUI(
  precision.primitives,
  sidebarTools,
  () => loadingProject || ui.modalOpen || xrBlocked(),
  precision,
  async (command: ModellingCommand) => {
    const api = new ModellingAPI(layers),
      result = await api.execute(command, { expectedRevision: api.revision });
    if (!result.ok) throw new Error(result.error.message);
    syncView();
    refresh();
  },
  {
    state: (open, editing) => {
      const state = `${open}:${editing}`;
      if (state === primitivePanelState) return;
      primitivePanelState = state;
      if (open) {
        workspace?.show("build");
        stop();
        precision!.start(0);
        shapeGhost.clear();
        cursor.visible = false;
      }
      primitivePreview!.setOpen(open);
      if (open && editing && precision!.primitives.source) transformTools!.setMode("scale");
      transformTools?.sync();
      syncTransformUI();
    },
    source: () => transformTools?.primitivePreview,
  },
);

desktopExport.connectAssembly(precision.primitives.assembly);
precision.primitives.assembly.beforePick = () => {
  stop();
  precision!.start(0);
  shapeGhost.clear();
  cursor.visible = false;
};
assemblyControlsUI = assemblyUI(
  precision.primitives.assembly,
  sidebarTools,
  () => loadingProject || ui.modalOpen || xrBlocked(),
  ui.viewport,
);
inspection = createInspectionPort({
  panel: assemblyControlsUI.inspection,
  root: xrRig.sculptureRoot,
  viewport: ui.viewport,
  canvas: renderer.domElement,
  layers: () => layers,
  ray: (event) => {
    updatePointer(event);
    raycaster.setFromCamera(pointer, camera);
    return raycaster.ray.clone();
  },
  blocked: (desktop) =>
    loadingProject ||
    ui.modalOpen ||
    layers.modellingBusy ||
    !layers.recoveryReady ||
    !!precision?.primitives.assembly.ownsPointer ||
    !!precision?.primitives.assembly.pending ||
    !!precision?.primitives.enclosure.hasPreview ||
    !!precision?.primitives.enclosure.pending ||
    (desktop &&
      (xrBlocked() ||
        desktopStroke.active ||
        !!precision?.active ||
        !!precision?.primitives.placing ||
        !!primitivePreview?.active ||
        !!componentTransform?.draft ||
        input.referenceEditing ||
        shapeGhost.model.enabled ||
        !!detailTarget)),
  changed: () => {
    refresh();
    xrExperience?.refreshSculptureInfo();
  },
  message: (status) => ui.status(status),
});
enclosureControlsUI = enclosureUI(
  precision.primitives.enclosure,
  sidebarTools,
  () => loadingProject || ui.modalOpen || xrBlocked(),
  () => {
    const bounds = new THREE.Box3().setFromObject(precision.primitives.enclosure.preview);
    if (!bounds.isEmpty()) frameAgentBounds(camera, controls, bounds);
  },
  download,
);
const enclosureViewportGuide = new EnclosureViewportGuide(ui.viewport);
xrRig.sculptureRoot.add(enclosureViewportGuide.group);
let agentPanel: Promise<() => void> | undefined;
function openAgentPanel(background = false) {
  if (agentPanel) {
    if (!background) void agentPanel.then((open) => open()).catch(() => {});
    return;
  }
  agentPanel = import("./agent-browser").then(({ mountAgentAccess, frameAgentBounds }) =>
    mountAgentAccess(
      () => layers,
      () =>
        loadingProject ||
        ui.modalOpen ||
        xrBlocked() ||
        !!precision?.active ||
        input.referenceEditing ||
        shapeGhost.model.enabled,
      () => {
        syncView();
        refresh();
      },
      {
        renderer,
        projectName: () => projectBrowser.name,
        libraryKey: () =>
          JSON.stringify([
            projectBrowser.current?.id,
            projectBrowser.current?.revision,
            projectBrowser.name,
            projectBrowser.file?.name,
          ]),
        persist: (action, name, signal, current) =>
          action === "save_current_project"
            ? projectBrowser.saveCurrentForAgent(name, signal, current)
            : projectBrowser.exportCurrentForAgent(signal, current),
        exportPart: async (id, quality, resolution, signal, progress) => {
          const source = layers,
            revision = source.modellingRevision;
          loadingProject = true;
          stop();
          try {
            const result = await exportPartSTL(
              source,
              id,
              signal,
              quality,
              undefined,
              undefined,
              resolution,
              { progress },
            );
            new ExportWork(
              signal,
              () => source === layers && source.modellingRevision === revision,
            ).check();
            if (result.report.blocking.length)
              throw new Error(`STL blocked: ${result.report.blocking.join(" ")}`);
            const filename = exportFilename(result.name, "stl");
            download(new Blob([result.data], { type: "model/stl" }), filename);
            return {
              filename,
              bytes: result.data.byteLength,
              status: "download_requested",
              partId: id,
              report: result.report,
            };
          } finally {
            loadingProject = false;
            syncStats();
          }
        },
        enclosure: precision!.primitives.enclosure,
        scene,
        camera,
        installFeedbackRenderer: (render) => {
          renderAgentFeedback = render;
        },
        onMeshEvaluation: (active) => {
          agentEvaluatingMesh = active;
        },
        blocked: () =>
          renderer.xr.isPresenting || xrBlocked() || desktopStroke.active || !input.cameraEnabled,
        feedbackBlocked: () =>
          document.hidden ||
          renderer.xr.isPresenting ||
          xrBlocked() ||
          desktopStroke.active ||
          input.transforming,
        frame: (bounds) => {
          const target = controls.target.clone();
          controls.dispose();
          controls = createCameraControls();
          controls.target.copy(target);
          frameAgentBounds(camera, controls, bounds);
        },
      },
      !__AGENT_ENABLED__,
      background,
    ),
  );
  void agentPanel.catch(() => {
    agentPanel = undefined;
    desktopPort.notify(
      "Couldn’t load assistant controls. Save your project before updating Pliant.",
    );
  });
}
if (__AGENT_ENABLED__) openAgentPanel();
else if (canRememberPairing()) {
  if (pairedBrowser()) openAgentPanel(true);
  window.addEventListener("storage", (event) => {
    if (event.key === codexPairingKey && pairedBrowser()) openAgentPanel(true);
  });
}
measurementUI = precisionUI(
  precision,
  sidebarTools,
  () => loadingProject || ui.modalOpen || xrBlocked(),
  () => {
    stop();
    chooseLayerMode("sculpt");
    shapeGhost.model.enabled = false;
  },
);
window.addEventListener("pagehide", () => {
  references.clear();
  precision?.dispose();
});
referenceEditor = new ReferenceTransformTool(
  camera,
  renderer.domElement,
  scene,
  references,
  input,
  {
    beforeDrag: () => {
      componentTransform?.setMode(null);
      stampClick.cancel();
      ghostRotation?.finish();
      transformTools?.finish();
      stopSculpt();
    },
    camera: (enabled) => (controls.enabled = enabled),
    changed: () => {
      cursor.visible = false;
      transformTools?.sync();
      ghostRotation?.sync();
    },
    busy: () => loadingProject || ui.modalOpen || xrBlocked(),
    error: (text) => ui.projectMessage(text, true),
  },
);
const referencesUI = referenceUI(
  () => display,
  references,
  sidebarTools,
  () => loadingProject || ui.modalOpen || xrBlocked(),
  referenceEditor,
  async (id, resolution, signal, progress, overlay) => {
    stop();
    loadingProject = true;
    ui.projectBusy(true);
    try {
      await layers.convertReference(references, id, resolution, signal, progress);
    } finally {
      loadingProject = false;
      ui.projectBusy(false);
      refresh();
    }
    document.getElementById("sculpt-layout")!.click();
    if (overlay) regionsUI?.open();
    ui.toast(
      overlay
        ? "Choose an effect and pick the surface of your clay copy."
        : "Clay copy selected. The original is hidden in References.",
    );
  },
);
const componentView = new ComponentView(xrRig.turntable.group);
const componentEnclosure = new EnclosureControls(
  () => layers,
  () => refresh(),
);
const componentsUI = componentUI(
  sidebarTools,
  () => layers,
  componentEnclosure,
  document.getElementById("layer-list")!,
  () => loadingProject || ui.modalOpen || xrBlocked() || !!componentTransform?.draft,
  (mode) => componentTransform?.setMode(mode),
  () => workspace?.show("build"),
);
referencesUI.panel.addEventListener(
  "click",
  () => {
    componentTransform?.setMode(null);
    componentsUI.deselect();
  },
  true,
);
componentTransform = new ComponentTransformTool(
  camera,
  renderer.domElement,
  scene,
  componentView,
  input,
  {
    target: () => {
      const record = display.components.find(
        (candidate) => candidate.id === componentsUI.selectedId,
      );
      if (!record?.visible) return;
      const host = layers.project.layerStack.layers.find((layer) => layer.id === record.hostId);
      if (record.hostId && !host?.assemblyPart?.enclosure) return;
      if (host?.assemblyPart?.enclosure?.constraints?.componentId === record.id) return;
      const frame = componentView.group;
      frame.updateWorldMatrix(true, false);
      const world = frame.matrixWorld.clone();
      if (host) world.multiply(transformMatrix(host.transform));
      return { record, frame: world, mm: display.precision.millimetresPerUnit };
    },
    select: componentsUI.select,
    deselect: componentsUI.deselect,
    commit: (original, draft) => {
      if (display.components.includes(original))
        layers.replaceComponentReferences(
          display.components.map((item) => (item === original ? draft : item)),
        );
      componentsUI.sync();
    },
    busy: () =>
      loadingProject ||
      ui.modalOpen ||
      xrBlocked() ||
      input.suspended ||
      !!referenceEditor?.mode ||
      !!precision?.active ||
      !!precision?.primitives.placing ||
      !!primitivePreview?.active ||
      shapeGhost.model.enabled ||
      componentEnclosure.pending,
    before: () => {
      stampClick.cancel();
      transformTools?.finish();
      stopSculpt();
    },
    changed: () => {
      cursor.visible = false;
      transformTools?.sync();
      if (componentTransform?.active)
        ui.status("Component reference · W Move · Q Rotate · Escape to exit");
    },
    camera: (enabled) => (controls.enabled = enabled),
    status: (text) => ui.status(text),
  },
);
const libraryDialog = document.createElement("dialog");
libraryDialog.className = "project-library-dialog";
libraryDialog.setAttribute("aria-label", "Project library");
document.body.append(libraryDialog);
libraryDialog.addEventListener("close", () => projectOpen.cancel());
let libraryRenderKey = "";
function renderProjectBrowser() {
  if (!libraryDialog.open) return;
  const content = projectBrowser.content(),
    key = JSON.stringify([content, projectBrowser.records]);
  if (key === libraryRenderKey) return;
  libraryRenderKey = key;
  renderProjectLibrary(libraryDialog, projectBrowser);
}
function showProjectBrowser() {
  stop();
  if (!libraryDialog.open) libraryDialog.showModal();
  libraryRenderKey = "";
  renderProjectBrowser();
}
const projectBrowser = new ProjectBrowser(
  new ProjectLibrary(
    undefined,
    import.meta.env.DEV && new URLSearchParams(location.search).get("recoveryFixture") === "lab"
      ? "centra-sculpt-library-test"
      : "centra-sculpt-library",
  ),
  {
    key: () => recoveryKey(),
    pristine: () =>
      layers === starterLayers &&
      layers.sourceRevision === starterRevision &&
      JSON.stringify(display.snapshot(layers.project.id, layers.project.layerStack.layers)) ===
        starterPresentation,
    ready: () => !loadingProject && layers.recoveryReady,
    changed: () => {
      ui.activity("library", projectBrowser.busy);
      recoveryUI.updateSaveIndicator();
      renderProjectBrowser();
      if (!projectBrowser.busy) {
        layers.project.name = projectBrowser.name;
        ui.projectMessage(projectBrowser.status);
      }
    },
    encode: async (requestSignal) => {
      const signal = requestSignal
        ? AbortSignal.any([libraryAbort.signal, requestSignal])
        : libraryAbort.signal;
      const source = layers,
        key = recoveryKey();
      loadingProject = true;
      recovery?.cancelJob();
      stop();
      try {
        await recovery?.settle();
        const settings = archiveSettings(source);
        const presentation = display.snapshot(source.project.id, source.project.layerStack.layers),
          tools = editorTools?.snapshotPreferences(),
          current = () => layers === source && recoveryKey() === key;
        try {
          return (await encodeRecovery(source, settings, presentation, tools, signal, current))
            .data;
        } catch (error) {
          if (!(error instanceof RecoveryMemoryError) || signal.aborted || !current()) throw error;
          return encodeManualProject(source, settings, presentation, tools);
        }
      } finally {
        loadingProject = false;
        syncStats();
      }
    },
    saveSignal: () => libraryAbort.signal,
    saved: (id) => {
      if (!xrBlocked()) desktopGuide.saved(id);
    },
    opened: (id) => {
      if (!xrBlocked()) desktopGuide.opened(id);
    },
    thumbnail: async () => {
      if (
        layers.project.layerStack.layers.some((l) => l.booleanModifiers?.length || l.array?.enabled)
      ) {
        if (layers.composite.pending || layers.composite.busy || layers.composite.failed) return;
        return captureProjectThumbnail(renderer, layers.composite.group);
      }
      return captureProjectThumbnail(renderer, layers.group);
    },
    open: async (data, name) => {
      const opened = await openProjectFile(new File([], `${name}.form`), {
        source: "library",
        data,
      });
      if (opened) libraryDialog.close();
      return opened;
    },
    create: async (resolution, contents) =>
      (
        await prepareLibrary(
          {
            kind: "new",
            resolution,
            contents,
            settings: {
              ...ui.archiveSettings,
              camera: { position: [2.4, 1.7, 3.3], target: [0, 0, 0] },
            },
          },
          libraryAbort.signal,
        )
      ).data,
    handoff: async (action, data, name) => {
      const wasXR = xrBlocked();
      if (wasXR) await xrExperience!.session.exit();
      if (action === "import") {
        libraryDialog.close();
        document.getElementById("open-project")!.focus();
        if (!wasXR) {
          projectFile.value = "";
          projectFile.click();
        }
        ui.projectMessage("Click Import Project to choose a portable .form file.");
      } else if (data) {
        download(new Blob([data], { type: "application/octet-stream" }), `${name}.form`);
        projectBrowser.status = "Download requested. Check your browser downloads.";
      }
    },
  },
);
const libraryButton = document.createElement("button");
libraryButton.textContent = "Project Library";
libraryButton.onclick = () => {
  showProjectBrowser();
  void projectBrowser.run(() => projectBrowser.refresh());
};
document.getElementById("new-project")!.before(libraryButton);
const projectMenu = document.getElementById("project-menu")!;
projectMenu.addEventListener("beforetoggle", (event) => {
  if ((event as ToggleEvent).newState !== "open") return;
  projectMenu.querySelector("details")!.open = false;
  projectMenu.querySelector<HTMLButtonElement>('[data-project-menu="save-file"]')!.hidden =
    !projectBrowser.file?.handle?.createWritable;
  projectMenu.scrollTop = 0;
});
document.getElementById("project-help")!.onclick = () => projectMenu.hidePopover();
function saveActive() {
  if (projectBrowser.file) void files.save();
  else document.getElementById("save-project")!.click();
}
async function downloadCurrentProject() {
  if (loadingProject || xrBlocked() || ui.modalOpen || projectBrowser.busy) return;
  await projectBrowser.activate("library:download-current");
  ui.projectMessage(projectBrowser.status, projectBrowser.error);
}
document.getElementById("about-version")!.textContent = `Version ${__APP_VERSION__}`;
for (const button of projectMenu.querySelectorAll<HTMLButtonElement>("button")) {
  button.addEventListener("click", () => {
    projectMenu.hidePopover();
    const action = button.dataset.projectMenu;
    if (action === "open-file") files.open();
    else if (action === "connect") openAgentPanel();
    else if (action === "workspace") files.workspace();
    else if (action === "quest-handoff") handoff.show();
    else if (action === "windows") detachable.show();
    else if (action === "printer") printer.show();
    else if (action === "save-file") void files.save();
    else if (action === "save-file-as") void files.save(true);
    else if (action === "whats-new") showReleaseNotes();
    else if (action === "about") {
      document.querySelector<HTMLDialogElement>("#about-dialog")!.showModal();
    } else if (action === "library") {
      if (!loadingProject && !xrBlocked()) libraryButton.click();
    } else if (action === "download-current") {
      void downloadCurrentProject();
    } else if (action) document.getElementById(action)?.click();
  });
}
window.addEventListener("beforeunload", (event) => {
  if ((projectBrowser.dirty && !projectBrowser.port.pristine?.()) || projectBrowser.busy) {
    event.preventDefault();
    event.returnValue = "";
  }
});
// Initialize only after recoveryKey and the recovery controller have been defined below.
const initialLibrary = Promise.resolve().then(() =>
  projectBrowser.run(() => projectBrowser.refresh()),
);
let desktopLocked = false,
  savedTarget = controls.target.clone();
const disabledBeforeXR = new Map<
  HTMLInputElement | HTMLButtonElement | HTMLSelectElement,
  boolean
>();
xrExperience = new XRExperience(
  renderer,
  xrRig,
  {
    components: componentView.group,
    precision,
    inspection,
    projectBrowser,
    projectStatus: () =>
      `${layers.project.layerStack.layers.length} layers · ${projectBrowser.saving ? "Saving…" : document.getElementById("header-save")!.dataset.state === "saved" ? "Manual save current" : "Save changes before replacing"}`,
    projectAction: async (action) => {
      try {
        await leaveForProject(
          xrExperience!.session,
          () => !loadingProject && !ui.modalOpen && layers.recoveryReady,

          () =>
            showProjectAction(action, {
              target: (id) => requiredElement<HTMLElement>(`#${id}`),
              selectFormat: desktopExport.selectFormat,
              showShapes: () => workspace?.show("sculpt"),
              showCheckpoints: recoveryUI.showCheckpoints,
              message: (text) => ui.projectMessage(text),
            }),
        );
      } catch (error) {
        ui.projectMessage(message(error), true);
        throw error;
      }
    },
    lighting,
    references,
    importReferences: () => {
      void leaveForProject(
        xrExperience!.session,
        () => !loadingProject && !ui.modalOpen && layers.recoveryReady,
        () => {
          workspace?.show("build");
          ui.projectMessage("Choose Import image or STL, then re-enter VR.");
          const panel = document.getElementById("reference-panel") as HTMLDetailsElement | null;
          if (panel) {
            panel.open = true;
            panel.scrollIntoView({ block: "center" });
          }
        },
      ).catch((error) => ui.projectMessage(message(error), true));
    },
    tools: editorTools,
    layers: () => layers,
    surfaceSnap: (rayPose, transform) => {
      snapRay.origin.setFromMatrixPosition(rayPose);
      snapRay.direction.set(0, 0, -1).transformDirection(rayPose);
      return applySurfaceSnap(snapRay, transform, snapRaycaster);
    },
    clearSurfaceSnap: () => {
      previousSnapHit = undefined;
      snapArrow.visible = false;
    },
    stability: () => stabilityText,
    historyChanged: (reason) => {
      cursor.visible = false;
      // Brush edits leave the selection and tool settings intact. The desktop
      // unlock path refreshes the layer list, export estimates and other panels.
      if (reason === "brush" && desktopLocked) shadowBoundsDirty = true;
      else refresh();
    },
    sculptureInfo: () => ({
      activeResolution: volumeLabel(layers.active.layer.volume),
      resolutions: layers.project.layerStack.layers
        .map((layer) => `${volumeLabel(layer.volume)}`)
        .join(" / "),
      layerMeshes: countVisibleMeshes(layers.group),
      compositeMeshes: countVisibleMeshes(layers.composite.group),
    }),
    blockedReason: () =>
      graphicsLost
        ? "Waiting for 3D graphics to return."
        : !recovery?.initialized
          ? "Checking local recovery storage…"
          : recovery.blocked && recovery.enabled
            ? "Review saved recovery before entering."
            : ui.modalOpen
              ? "Close the open dialog before entering."
              : loadingProject
                ? "Wait for the current project operation to finish."
                : "Wait for Boolean Preview to finish, or select Separate Layers.",
    entryResolvable: () =>
      !graphicsLost &&
      !!recovery?.initialized &&
      recovery.enabled &&
      recovery.blocked &&
      !recoveryUI.restoring &&
      !loadingProject &&
      !ui.modalOpen &&
      layers.recoveryReady,
    resolveEntry: (resume, label) => recoveryUI.showEntryRecovery(resume, label),
    canEnter: () =>
      !graphicsLost &&
      !!recovery?.initialized &&
      (!recovery.blocked || !recovery.enabled) &&
      !loadingProject &&
      !ui.modalOpen &&
      (!booleanPreview || !layers.composite.pending),
    hidden: [shapeGhost.group, cursor, grid],
    lockDesktop: (blocked) => {
      if (blocked === desktopLocked) return;
      desktopLocked = blocked;
      document.body.classList.toggle("xr-blocked", blocked);
      if (blocked) {
        detachable.close();
        inspection?.close();
        lighting.desktopVisible = false;
        recovery?.cancelJob();
        layers.project.settings = {
          ...ui.archiveSettings,
          camera: cameraForProjectSave(
            { position: camera.position.toArray(), target: controls.target.toArray() },
            layers.project.settings.camera,
          ),
        };
        stop();
        savedTarget = controls.target.clone();
        input.suspended = true;
        controls.enabled = false;
        pointerInside = false;
        viewportTools?.close();
        for (const element of document.querySelectorAll<
          HTMLInputElement | HTMLButtonElement | HTMLSelectElement
        >("#app button,#app input,#app select")) {
          if (
            element.id === "xr-environment" ||
            element.id === "enter-vr" ||
            element.id === "xr-tool-hand" ||
            element.id === "xr-show-diagnostics" ||
            element.id === "xr-controller-display" ||
            element.id === "xr-hints" ||
            element.id === "xr-ui-scale" ||
            element.id === "xr-show-performance" ||
            element.id === "xr-reset-workspace"
          )
            continue;
          disabledBeforeXR.set(element, element.disabled);
          element.disabled = true;
        }
        transformTools?.sync();
        ghostRotation?.sync();
      } else {
        input.suspended = false;
        controls.enabled = input.cameraEnabled;
        for (const [element, disabled] of disabledBeforeXR) element.disabled = disabled;
        disabledBeforeXR.clear();
        pointerInside = false;
        // The browser may finish leaving fullscreen after the XR end event.
        requestAnimationFrame(resizeDesktop);
        refresh();
        resizeDesktop();
      }
    },
    restored: () => {
      queueMicrotask(() => void recovery?.tick(Date.now(), true));
      controls.dispose();
      controls = createCameraControls();
      controls.target.copy(savedTarget);
      controls.enabled = false;
      pointerInside = false;
      previous = performance.now();
    },
  },
  !!renderEmulatorFrame,
);
void xrExperience.check();
const recoveryReady = () =>
  !input.transforming &&
  !recoveryUI.pending &&
  layers.recoveryReady &&
  (layers.localDetailReady || (!loadingProject && !ui.modalOpen)) &&
  document.visibilityState === "visible" &&
  !layers.composite.busy &&
  !xrExperience?.controllers.grab?.active &&
  !xrExperience?.controllers.layerGrab?.active &&
  !xrExperience?.alternate?.active &&
  !xrExperience?.menus?.active &&
  !xrExperience?.interaction?.active;
function archiveSettings(source: IndependentLayers): ProjectSettings {
  return {
    ...(editorTools?.archiveSettings ?? ui.archiveSettings),
    camera: xrBlocked()
      ? source.project.settings.camera
      : cameraForProjectSave(
          { position: camera.position.toArray(), target: controls.target.toArray() },
          source.project.settings.camera,
        ),
  };
}
const recoveryKey = () =>
  JSON.stringify(
    [
      layers.recoveryKey(),
      editorTools?.archiveSettings ?? ui.archiveSettings,
      display.snapshot(layers.project.id, layers.project.layerStack.layers),
      editorTools?.snapshotPreferences(),
    ],
    (key, value) => (key === "bytes" && value instanceof Uint8Array ? value.byteLength : value),
  );
const starterLayers = layers,
  starterRevision = layers.sourceRevision,
  starterPresentation = JSON.stringify(
    display.snapshot(layers.project.id, layers.project.layerStack.layers),
  );
recovery = new RecoveryController(
  new IndexedRecoveryStore(
    undefined,
    import.meta.env.DEV && new URLSearchParams(location.search).get("recoveryFixture") === "lab"
      ? "centra-sculpt-recovery-test"
      : "centra-sculpt-recovery",
  ),
  {
    key: recoveryKey,
    ready: recoveryReady,
    project: () => layers.project,
    changed: () => recoveryUI.update(),
    reserve: (bytes) => {
      layers.backgroundBytes = bytes;
    },
    encode: (signal) => {
      const source = layers,
        key = recoveryKey();
      return encodeRecovery(
        source,
        archiveSettings(source),
        display.snapshot(source.project.id, source.project.layerStack.layers),
        editorTools?.snapshotPreferences(),
        signal,
        () => layers === source && recoveryKey() === key && recoveryReady(),
      );
    },
  },
);

const recoveryUI = mountRecoveryUI(recovery, {
  get layers() {
    return layers;
  },
  get busy() {
    return loadingProject;
  },
  ui,
  projectBrowser,
  recoveryKey,
  openProjectFile,
  xrBlocked,
  message,
  entryLabel: () => xrExperience?.button.textContent ?? "Enter VR",
  enter: () => xrExperience?.toggleEntry(),
  booleanPreview: () => booleanPreview,
});
function interruptBackground() {
  evictEncodedRecords();
  recovery?.cancelJob();
}
layers.interruptBackground = interruptBackground;
const startup = Promise.all([initialLibrary, recovery.init()]);
const desktopPort = {
  ready: () =>
    !projectBrowser.busy &&
    !loadingProject &&
    !projectOpen.pending &&
    !xrBlocked() &&
    !ui.modalOpen &&
    layers.recoveryReady,
  references: () => display.references,
  open: async (file: File) => {
    const opened = await openProjectFile(file);
    if (!opened) {
      const status = document.getElementById("project-message")!;
      if (status.classList.contains("error"))
        ui.toast(status.textContent ?? "Unable to open file.");
    }
    return opened;
  },
  notify: (text: string, error?: boolean) => {
    ui.projectMessage(text, error);
    ui.toast(text);
  },
};
const files = desktopFiles(projectBrowser, {
  ...desktopPort,
  startup,
  importReference: (file) => referencesUI.importFiles([file]),
  importShapes: (file) => importShapeBackup(file),
});
const detachable = detachableWindows({
  ...desktopPort,
  layoutLayers: () => workspace?.layoutLayers(),
});
const printer = printerPanel(desktopPort);
const handoff = questHandoff({
  ...desktopPort,
  download: (copy) => download(copy, copy.name),
  async encode(signal) {
    const { port, name } = projectBrowser,
      key = port.key();
    if (projectBrowser.busy || !port.ready() || xrBlocked())
      throw new Error("Finish the current edit first.");
    const data = renameNative(await port.encode(signal), name);
    if (!port.ready() || port.key() !== key)
      throw new Error("Project changed. Start the transfer again.");
    return { name: suggestedProjectName(projectBrowser.file?.name ?? name), data };
  },
});
void startup
  .then(() => {
    const url = new URL(location.href);
    const action = url.searchParams.get("action");
    if (
      !action ||
      !["new", "recent", "library", "handoff", "pip"].includes(action) ||
      url.searchParams.has("open")
    )
      return;
    url.searchParams.delete("action");
    history.replaceState(history.state, "", url);
    if (!desktopPort.ready()) return;
    if (action === "pip") return openPip();
    if (action === "recent") files.workspace();
    else if (action === "handoff") handoff.show();
    else if (action === "library") libraryButton.click();
    else document.getElementById("new-project")!.click();
  })
  .catch(() => desktopPort.notify("Project startup failed.", true));
async function openPip() {
  const original = layers,
    revision = original.sourceRevision;
  ui.toast("Opening Pip…");
  try {
    const response = await fetch(`${import.meta.env.BASE_URL}about/pip.form`);
    if (!response.ok) throw new Error("Pip is unavailable");
    const bytes = await response.arrayBuffer();
    if (!desktopPort.ready() || layers !== original || original.sourceRevision !== revision) {
      desktopPort.notify("Project changed. Open Pip again from About when ready.");
      return;
    }
    if (!(await openProjectFile(new File([], "Pip.form"), { source: "file", data: bytes }))) return;
    const horn = layers.project.layerStack.layers.find((layer) => layer.name === "Wonky horn");
    if (horn) {
      layers.select(horn.id);
      refresh();
      workspace?.pip();
      // The sample's starting selection is part of the initial scene, not a user edit.
      recovery?.replaceProject();
    }
  } catch {
    desktopPort.notify(
      "Couldn’t open Pip. Download Pip.form from About and open it in Pliant.",
      true,
    );
  }
}
function interruptSession(reason: string): void {
  primitivePreview?.cancel();
  interruptBackground();
  libraryAbort.abort();
  libraryAbort = new AbortController();
  const interruption = exportInterruption(reason);
  if (interruption) desktopExport.abort(interruption);
  stampAbort?.abort();
  bakeAbort?.abort();
  xrExperience?.screen?.suspend();
  xrExperience?.controllers.suspend();
  desktopStroke.cancel();
  layers.cancelStroke();
  transformTools?.cancel();
  layers.cancelTransform();
  stop();
  cursor.visible = false;
  desktopPaths.visible = false;
  desktopMirrorCursor.hide();
  pointerInside = false;
  previous = performance.now();
}
const lifecycle = new AppLifecycle(document, window, interruptSession, () => {
  previous = performance.now();
  pointerInside = false;
  void recovery?.tick(Date.now(), true);
});
const recoveryTimer = setInterval(() => {
  if (document.visibilityState === "visible") {
    const stats = stabilityMetrics.sample(layers, Date.now()),
      heap = (performance as Performance & { memory?: { usedJSHeapSize?: number } }).memory
        ?.usedJSHeapSize;
    stabilityText = `History ${(stats.historyBytes / 1048576).toFixed(1)} MiB · recovery ${!recovery?.enabled ? "off" : recovery?.blocked ? "choice needed" : recovery?.warning ? "warning" : recovery?.active ? "working" : recovery?.lastSuccess ? "saved" : "waiting"} ${(recovery?.lastMs ?? 0).toFixed(0)} ms`;
    document.getElementById("stability-status")!.textContent =
      `${stats.chunks} allocated / ${stats.meshChunks} mesh chunks · ${stats.vertices.toLocaleString()} vertices / ${stats.triangles.toLocaleString()} triangles. Grid ${(stats.voxelBytes / 1048576).toFixed(1)} MiB · paint ${(stats.paintBytes / 1048576).toFixed(1)} MiB · history ${(stats.historyBytes / 1048576).toFixed(1)} MiB · derived Boolean ${(stats.compositeBytes / 1048576).toFixed(1)} MiB. Pending Move ${stats.pendingMoveJobs} / Bake ${stats.pendingBakeJobs} / export ${Number(desktopExport.active)} / recovery ${Number(!!recovery?.active)}. Checkpoint ${((recovery?.lastBytes ?? 0) / 1048576).toFixed(1)} MiB / ${(recovery?.lastMs ?? 0).toFixed(0)} ms, snapshot copy ${(recovery?.lastCopyMs ?? 0).toFixed(1)} ms. Tracked ${(stats.trackedBytes / 1048576).toFixed(1)} MiB (excludes JS/GPU overhead) · JS heap ${heap === undefined ? "unavailable" : (heap / 1048576).toFixed(1) + " MiB"} · renderer ${renderer.info.memory.geometries} geometries / ${renderer.info.memory.textures} textures.${stats.pressure ? " Resource pressure: save manually before further large edits." : ""}`;
    void recovery?.tick();
    recoveryUI.update();
  }
}, 500);
import.meta.hot?.dispose(() => {
  xrExperience?.onboarding.stop();
  xrExperience?.phone?.dispose();
  files.dispose();
  detachable.dispose();
  printer.dispose();
  handoff.dispose();
  disposeInstall();
  disposeSavePress();
  releaseTouch();
  primitivePreview?.dispose();
  enclosureViewportGuide.dispose();
  clearInterval(recoveryTimer);
  snapArrow.removeFromParent();
  snapArrow.line.geometry.dispose();
  snapArrow.cone.geometry.dispose();
  for (const material of [snapArrow.line.material, snapArrow.cone.material])
    for (const value of Array.isArray(material) ? material : [material]) value.dispose();
  lightTransform.dispose();
  applyKeyShadowState(
    renderer,
    lighting.lights as [THREE.DirectionalLight, THREE.DirectionalLight, THREE.DirectionalLight],
    [layers.group, layers.composite.group],
    false,
  );
  lighting.dispose();
  referenceEditor?.dispose();
  references.dispose();
  componentEnclosure.cancel();
  componentTransform?.dispose();
  componentView.dispose();
  renderer.dispose();
  lifecycle.dispose();
  recovery?.dispose();
  projectBrowser.store.close();
  desktopExport.abort(new Error("The editor was updated or disposed."));
  stampAbort?.abort();
  bakeAbort?.abort();
  xrExperience?.screen?.stop();
  xrExperience?.screen?.root.remove();
  xrExperience?.controllers.suspend();
});
function resizeDesktop() {
  if (graphicsLost || renderer.xr.isPresenting || xrBlocked()) return;
  const w = ui.viewport.clientWidth,
    h = ui.viewport.clientHeight;
  if (!w || !h) return;
  // An XR session that ends during setup can lose Three's saved pixel ratio.
  if (!(renderer.getPixelRatio() > 0)) renderer.setPixelRatio(desktopPixelRatio);
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
regionsUI = mountRegions(
  xrRig.sculptureRoot,
  () => layers,
  () => loadingProject || xrBlocked() || ui.modalOpen || layers.modellingBusy,
  (size) => {
    chooseWorkspace("brush");
    document.querySelector<HTMLDetailsElement>("#resolution-tools")!.open = true;
    updateSpacing();
    ui.setSettings({
      ...ui.settings,
      mode: "add",
      radius: Math.max(
        ui.minimumRadius,
        Math.min(0.5, size / 10 / layers.display.precision.millimetresPerUnit),
      ),
    });
    refresh();
    ui.toast(
      layers.active.layer.operation === "difference"
        ? "Use Add to carve inside the outline. Subtract erases the recess."
        : "Use Add to raise clay inside the outline.",
    );
  },
  () => chooseWorkspace("brush"),
);
workspace = mountWorkspace(
  () => chooseWorkspace("resume"),
  () => {
    if (inspection?.desktop) inspection.close();
    // Stop captured gestures as well as new strokes when leaving Sculpt.
    if (!workspace?.sculpting) {
      if (activePointer !== null) stopSculpt();
      regionsUI?.cancelPick();
      if (detailTarget) cancelDetail();
      stampClick.cancel();
      desktopTube.cancel();
      cursor.visible = false;
    }
    ui.status("");
    syncTransformUI();
  },
);
let orbitStart: THREE.Vector3 | undefined;
renderer.domElement.addEventListener("pointerdown", (e) => {
  if (e.button === 2 && controls.enabled && !e.shiftKey && !e.ctrlKey && !e.metaKey)
    orbitStart = camera.position.clone().sub(controls.target).normalize();
});
renderer.domElement.addEventListener("pointerup", (e) => {
  if (
    e.button === 2 &&
    orbitStart &&
    camera.position.clone().sub(controls.target).normalize().angleTo(orbitStart) > 0.01
  )
    desktopGuide.mark("inspect");
  orbitStart = undefined;
});
new ResizeObserver(resizeDesktop).observe(ui.viewport);
refresh();
let previous = performance.now();
function pollComposite(now: number): void {
  ui.compositeBusy(booleanPreview && previewProcessing(layers.composite));
  if (
    booleanPreview &&
    (!xrBlocked() ||
      !layers.transforming ||
      layers.project.layerStack.layers.some(
        (l) => l.booleanModifiers?.length || l.array?.enabled,
      )) &&
    !loadingProject &&
    !ui.modalOpen &&
    now - lastCompositePoll > (layers.drawing && layers.active.layer.detail ? 32 : 100)
  ) {
    lastCompositePoll = now;
    const job = layers.composite.tick(layers.drawing && !!layers.active.layer.detail);
    if (layers.composite.busy && !layers.composite.failed) {
      const progress = layers.composite.progress;
      const label =
        layers.composite.interactionActive || progress?.pass === "draft"
          ? "Draft pass"
          : "Final pass";
      const phase = progress?.phase === "sampling" ? "Sampling" : "Meshing";
      ui.compositeInfo(
        progress && progress.total > 0
          ? `${label} · ${phase} ${Math.floor((100 * progress.completed) / progress.total)}%`
          : label,
      );
    }
    if (job)
      void job
        .then((changed) => {
          const s = layers.composite.stats;
          if (changed) {
            syncView();
            syncStats();
            synchronizeShadows(true);
          }
          if (changed && layers.active.layer.detail) updateSpacing();
          if (changed && s)
            ui.compositeInfo(
              layers.composite.interactionActive
                ? "Draft pass"
                : layers.composite.draftReady
                  ? "Draft ready · final pass queued"
                  : booleanPreviewReady,
              `Boolean preview · ${s.resolution}³${s.capped ? " · Reduced detail" : ""}`,
            );
        })
        .catch((error) => {
          ui.compositeInfo(
            `Preview unavailable: ${message(error)} Sources kept; use Separate Layers.`,
          );
          ui.projectMessage(message(error), true);
        });
  }
}
const undoXRReplay =
  import.meta.env.DEV && new URLSearchParams(location.search).get("undoXRReplay") === "1"
    ? new (await import("./undo-xr-replay")).UndoXRReplay()
    : undefined;
function finishReleasedStroke() {
  if (desktopStroke.phase !== "committing") return;
  try {
    desktopStroke.pump();
  } catch (error) {
    desktopStroke.cancel();
    ui.status(message(error));
  }
}
let lastAssemblyUISync = 0;
const interrupted = document.createElement("div");
interrupted.className = "graphics-interrupted";
interrupted.setAttribute("role", "status");
interrupted.textContent =
  "3D graphics paused. Save your project while Pliant waits for graphics to return.";
let rebuildGraphics = false;
renderer.domElement.addEventListener("webglcontextlost", (event) => {
  event.preventDefault();
  graphicsLost = true;
  renderer.domElement.inert = true;
  ui.viewport.append(interrupted);
  if (xrExperience?.phone?.active) xrExperience.phone.exit();
  else if (xrExperience?.session.state === "presenting") void xrExperience.session.exit();
  else if (!xrBlocked() && !loadingProject) {
    pointerInside = false;
    if (desktopStroke.phase === "drawing") {
      desktopStroke.cancel();
      stopSculpt();
    }
    transformTools?.cancel();
  }
  xrExperience?.refreshButton();
});
renderer.domElement.addEventListener("webglcontextrestored", () => {
  graphicsLost = false;
  renderer.domElement.inert = false;
  interrupted.remove();
  rebuildGraphics = true;
});
renderer.setAnimationLoop((now, frame) => {
  if (graphicsLost) {
    // Save waits for released strokes and remeshing, both of which run on the CPU.
    if (!xrBlocked() && !loadingProject) {
      finishReleasedStroke();
      layers.drainSparseMeshes();
    }
    return;
  }
  if (rebuildGraphics && !renderer.xr.isPresenting && !xrBlocked()) {
    // Three restores its context. The studio reflections are rendered by
    // Pliant and must be rebuilt after XR has handed the scene back.
    studioEnvironment?.dispose();
    studioEnvironment = null;
    syncRenderStyle();
    resizeDesktop();
    rebuildGraphics = false;
  }
  // A modal open retains the old frame until navigation or a staged preview.
  if (!frame && !xrBlocked() && projectOpen.pending && libraryDialog.open) {
    projectOpen.render();
    return;
  }
  // The modal owns input during export. Retain the last viewport frame and
  // leave the renderer's task time available to evaluation and download UI.
  if (!frame && desktopExport.blocksViewport) return;
  const cpuStart = performance.now();
  precision?.sync();
  primitivePreview?.sync();
  if (primitivePreview?.active) transformTools?.sync();
  transformTools?.updateFaceGuide();
  if (!desktopLocked && now - lastAssemblyUISync > 150) {
    if (inspection?.desktop) inspection.sync();
    assemblyControlsUI?.sync();
    enclosureControlsUI?.sync();
    lastAssemblyUISync = now;
  }
  grid.position.y =
    enclosureViewportGuide.sync(
      enclosureControlsUI?.viewportTarget(),
      camera,
      ui.viewport.clientHeight,
    ) ?? defaultDesktopGridY;
  if (!desktopLocked) lightUI.sync();
  lighting.sync(now, document.visibilityState !== "hidden");
  synchronizeShadows();
  syncLightTransform();
  // Scene.environment supplies the studio reflections, so its intensity owns the style mix.
  scene.environmentRotation.y = THREE.MathUtils.degToRad(display.lighting?.reflectionAngle ?? 0);
  scene.environmentIntensity =
    lighting.environmentIntensity * (display.renderStyle === "matte" ? 0.25 : 1);
  if (!desktopLocked) worldUI.sync();
  referenceEditor?.sync();
  if (desktopLocked) references.sync();
  else {
    referencesUI.sync();
    componentsUI.sync();
  }
  const componentDraft = componentTransform?.draft;
  componentView.sync(
    componentDraft
      ? display.components.map((item) => (item.id === componentDraft.id ? componentDraft : item))
      : display.components,
    layers.project.layerStack.layers,
    display.precision.millimetresPerUnit,
    xrBlocked() ? undefined : componentsUI.deletionTarget,
  );
  componentTransform?.sync();
  if (!desktopLocked) componentsUI.clearance(componentView.clearance);
  renderEmulatorFrame?.(now);
  if (undoXRReplay && frame && renderer.xr.isPresenting) {
    const space = renderer.xr.getReferenceSpace();
    const pose = space ? (frame.getViewerPose(space) ?? null) : null;
    if (undoXRReplay.frame(frame.session, pose, xrRig.trackingOrigin)) {
      renderer.render(undoXRReplay.scene, camera);
      if (pose && !pose.emulatedPosition) undoXRReplay.afterDraw();
      return;
    }
  }
  if (xrBlocked()) {
    grid.sync(undefined, now, reducedMotion.matches);
    desktopTube.cancel();
    desktopMirrorPlane.group.visible = false;
    desktopFieldCursor.hide();
    desktopMirrorCursor.hide();
    desktopPaths.visible = false;
    if (desktopStroke.active) desktopStroke.cancel();
    if (frame && renderer.xr.isPresenting) xrExperience!.frame(now, frame);
    else if (xrExperience?.phone?.active) xrExperience.phone.frame();
    if (!loadingProject) {
      const hz = (frame?.session as (XRSession & { frameRate?: number }) | undefined)?.frameRate;
      layers.drainSparseMeshes(
        Math.min(5.5, 1000 / (hz || 90) - 5 - (performance.now() - cpuStart)),
      );
    }
    if (!xrExperience!.controllers.grab?.active && !xrExperience!.controllers.layerGrab?.active)
      pollComposite(now);
    transformPreview.sync(layers, !xrBlocked());
    layers.updateMaskOverlays();
    layers.renderXR(
      () => {
        const tracking = xrExperience!.tracking;
        if (tracking && xrExperience!.screen?.trackedAR)
          tracking.render(() => renderer.render(scene, camera));
        else if (xrExperience!.screen?.cameraEffects)
          xrExperience!.screen.cameraEffects.lighting.render(() => renderer.render(scene, camera));
        else renderer.render(scene, camera);
      },
      !loadingProject && performance.now() - cpuStart < 5,
    );
    xrExperience!.finishFrame(performance.now() - cpuStart);
    return;
  }
  layers.releaseRenderBatches();
  xrExperience?.refreshButton();
  layers.composite.setInteractiveQuality(
    previewPerformance.observeFrame(
      now - previous,
      document.visibilityState === "visible" && !loadingProject && !ui.modalOpen,
    ),
  );
  previous = now;
  if (input.cameraEnabled) controls.update();
  transformPreview.sync(layers, true);
  const runtime = layers.active;
  finishReleasedStroke();
  if (
    pointerInside &&
    workspace?.sculpting &&
    !inspection?.desktop &&
    !precision?.active &&
    !precision?.primitives.placing &&
    !primitivePreview?.active &&
    !precision?.primitives.assembly.ownsPointer &&
    editorTools?.active !== "tube" &&
    editorTools?.active !== "edit-spline" &&
    input.canSculpt(
      runtime.layer.editable,
      loadingProject || ui.modalOpen || xrBlocked() || shapeGhost.model.enabled,
    ) &&
    hasUniformScale(runtime.layer.transform)
  ) {
    const hit = brushHit();
    cursor.visible = !!hit;
    if (hit && hit.face) {
      normal
        .copy(hit.normal ?? hit.face.normal)
        .applyNormalMatrix(normalMatrix.getNormalMatrix(hit.object.matrixWorld));
      cursor.position.copy(hit.point).addScaledVector(normal, 0.006);
      cursor.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
      cursor.scale.setScalar(ui.radius);
      cursor.material.color.set(
        ui.mode === "paint" || ui.mode === "paint-erase"
          ? layers.paintColour
          : ui.mode === "add"
            ? "#435d2c"
            : ui.mode === "subtract"
              ? "#a04b36"
              : "#426ca0",
      );
      cursor.material.opacity = 0.4 + ui.strength * 0.6;
      if (desktopStroke.phase === "drawing") {
        try {
          samplePointer(hit, false);
        } catch (error) {
          desktopStroke.cancel();
          stop();
          ui.status(message(error));
        }
      }
    } else if (desktopStroke.phase === "drawing") {
      samplePointer(undefined, false);
      ui.status("Drag on visible clay to sculpt. Use Fit selected to find the layer.");
    } else layers.breakStrokePath();
    if (layers.drawing && now - lastRebuild >= 1000 / 30) {
      runtime.rebuildLive();
      syncStats();
      lastRebuild = performance.now();
    }
  } else {
    cursor.visible = false;
    if (desktopStroke.phase === "drawing" && !pointerInside) samplePointer(undefined, false);
    else layers.breakStrokePath();
  }
  if (!loadingProject) {
    if (
      layers.drainSparseMeshes(Math.min(8, 12 - (performance.now() - cpuStart))) &&
      !booleanPreview
    )
      syncStats();
    if (
      !booleanPreview &&
      runtime.volume instanceof SparseSDFVolume &&
      performance.now() - lastSparseStats >= 200
    )
      syncSparseStats();
  }
  desktopTube.update(now);
  syncPrecisionOptions();
  desktopFieldCursor.hide();
  desktopMirrorPlane.sync();
  desktopMirrorCursor.hide();
  if (cursor.visible && layers.symmetry.enabled) {
    runtime.surface.group.updateWorldMatrix(true, false);
    const p = cursor.position
      .clone()
      .applyMatrix4(runtime.surface.group.matrixWorld.clone().invert());
    desktopMirrorCursor.show(
      runtime.surface.group,
      reflectPoint(p, layers.symmetry),
      ui.radius / uniformScale(runtime.layer.transform),
      ui.mode === "smooth",
    );
    desktopMirrorCursor.showField(runtime.volume, reflectPoint(p, layers.symmetry), ui.mode);
  }
  if (cursor.visible && ["flatten", "inflate", "scrape", "pinch", "crease"].includes(ui.mode)) {
    const p = cursor.position
      .clone()
      .applyMatrix4(runtime.surface.group.matrixWorld.clone().invert());
    desktopFieldCursor.show(
      runtime.surface.group,
      p,
      ui.radius / uniformScale(runtime.layer.transform),
    );
    desktopFieldCursor.showField(runtime.volume, p, ui.mode);
    cursor.visible = false;
  }
  if (!renderer.xr.isPresenting) {
    if (
      desktopStroke.phase === "drawing" &&
      (ui.mode === "add" || ui.mode === "subtract") &&
      pointerInside
    )
      spray(ui.radius);
    else quietClay();
  }
  desktopPaths.visible = desktopStroke.active && desktopStroke.preview.length > 0;
  if (desktopPaths.visible) {
    desktopPathGeometry.setFromPoints(
      desktopStroke.preview.map((p) => new THREE.Vector3(p.x, p.y, p.z)),
    );
    desktopPaths.matrix.copy(runtime.surface.group.matrixWorld);
    desktopPaths.matrixWorldNeedsUpdate = true;
    const m = layers.symmetry;
    desktopMirrorPath.visible = m.enabled;
    desktopMirrorPath.scale.set(1, 1, 1);
    desktopMirrorPath.position.set(0, 0, 0);
    if (m.enabled) {
      desktopMirrorPath.scale[m.axis] = -1;
      desktopMirrorPath.position[m.axis] = 2 * m.offset;
    }
  }
  pollComposite(now);
  grid.sync(
    booleanPreview && !loadingProject ? layers.composite : undefined,
    now,
    reducedMotion.matches,
  );
  if (ghostRotation) {
    ghostRotation.space =
      document.querySelector<HTMLSelectElement>("#shape-space")!.value === "world"
        ? "world"
        : "local";
    ghostRotation.sync();
  }
  shapeGhost.mirror = layers.symmetry;
  shapeGhost.sync(loadingProject || ui.modalOpen || xrBlocked());
  shapeLibraryUI.refresh();
  syncViewportTools();
  transformPreview.sync(layers, !xrBlocked());
  layers.updateMaskOverlays();
  // Hold the last desktop frame during expensive evaluations. Input and
  // state sync continue, including cancellation and revision invalidation.
  if (
    !agentEvaluatingMesh &&
    (frame || !componentsUI.evaluatingCorrection) &&
    !renderAgentFeedback?.()
  ) {
    const enclosure = precision.primitives.enclosure;
    enclosureViewportGuide.syncDimensions(
      enclosure.view === "Technical" && enclosure.preview.parent ? enclosure.preview : undefined,
      camera,
    );
    enclosure.renderDesktop(() => renderer.render(scene, camera), grid);
  }
  if (questCapture.active) {
    const time = performance.now();
    questCapture.tick(time, time - cpuStart, NaN, layers.pendingChunks);
    questCapture.sample(time, () => ({
      mode: "desktop",
      lastSave: projectBrowser.lastSave ? { ...projectBrowser.lastSave } : undefined,
      sparse: layers.sparseDiagnostics(),
      resources: layers.resourceStats(),
      trackedBytes: layers.trackedBytes,
      heapBytes:
        (performance as Performance & { memory?: { usedJSHeapSize?: number } }).memory
          ?.usedJSHeapSize ?? null,
      renderer: {
        ...renderer.info.memory,
        calls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
      },
      loadingProject,
      exporting: desktopExport.active,
      recovery: {
        active: recovery?.active,
        copyMs: recovery?.lastCopyMs,
        lastMs: recovery?.lastMs,
      },
    }));
  }
});

// Explicit development-only native fixtures bypass platform file-picker issues
// during headset acceptance. Uses the same validated project-open path. Never
// fetches arbitrary URLs and is removed from production builds by Vite.
if (import.meta.env.DEV) {
  const fixture = new URLSearchParams(location.search).get("moveXRFixture");
  if (fixture && ["300k", "600k", "1m"].includes(fixture))
    void (async () => {
      try {
        const name = `move-xr-${fixture}.form`,
          response = await fetch(`/work/quest-move-fixtures/${name}`);
        if (!response.ok)
          throw new Error(
            "Prepare Move XR fixtures first: node scripts/prepare-move-xr-fixtures.mjs",
          );
        await openProjectFile(
          new File([await response.arrayBuffer()], name, { type: "application/octet-stream" }),
        );
      } catch (error) {
        ui.projectMessage(`Test fixture failed: ${message(error)}`, true);
      }
    })();
}

installDesktopColourPicker();

const importShapeBackup = installPersonalShapes(
  () => layers,
  renderer,
  () => {
    shapeLibraryUI.refresh();
  },
  (personal) => {
    const stack = layers.project.layerStack;
    const source = personalStampSource(personal);
    if (layers.trackedBytes + layers.composite.trackedBytes + source.bytes > 256 * 1024 ** 2)
      throw new Error(
        "Personal stamp preview exceeds the memory safety limit; master detail was kept.",
      );
    workspace?.show("sculpt");
    editorTools!.select("stamp");
    const size = personalStampSource(personal).size;
    shapeGhost.model.set(
      {
        ...shapeGhost.model.definition,
        kind: "box",
        personal,
        targetLayerId: stack.activeLayerId,
        dimensions: [size, size, size],
      },
      stack,
    );
    layers.personalStamp = personal;
    shapeGhost.model.setEnabled(true, stack);
    const details = document.getElementById("shape-library") as HTMLDetailsElement;
    details.open = true;
    shapeGhost.sync();
  },
);
