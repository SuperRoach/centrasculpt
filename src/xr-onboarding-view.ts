import {
  CanvasTexture,
  CircleGeometry,
  type Intersection,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Raycaster,
  RingGeometry,
  SRGBColorSpace,
  Vector3,
} from "three";
import {
  type Cue,
  paintCue,
  paintGuide,
  paintOnboarding,
  paintPointer,
  type Target,
} from "./xr-onboarding-art";
import { XR_OVERLAY_MATERIAL, xrOverlayGroup } from "./xr-overlay";
import type { LessonAction, LessonStep } from "./xr-practice-lesson";
import { supportGuideCanvas } from "./xr-support-guide";
import { VR_UI } from "./xr-ui-style";

export type OnboardingAction = LessonAction | "left" | "right" | "start";
export type OnboardingFrame = {
  step: "choose" | "invite" | LessonStep;
  tool: "left" | "right";
  time: number;
  scale: number;
  prompt: string;
  actions: readonly LessonAction[];
  toolGrip: Matrix4 | null;
  supportGrip: Matrix4 | null;
  viewer?: { x: number; y: number; z: number };
  pendingRelease?: boolean;
  acting?: boolean;
  sphere: Matrix4 | null;
  reducedMotion: boolean;
  reward: boolean;
  fading: number;
};

function surface(name: string, width: number, height: number, geometry: PlaneGeometry) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Cannot create VR onboarding canvas");
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  const mesh = new Mesh(geometry, new MeshBasicMaterial({ ...XR_OVERLAY_MATERIAL, map: texture }));
  mesh.name = name;
  mesh.visible = false;
  mesh.renderOrder = 1000;
  return { mesh, texture, ctx };
}

// A shallow patch just above the original clay surface, in unit sphere coordinates.
// The guide turns with the sculpture and vanishes behind raised clay.
function guideSurface() {
  const geometry = new PlaneGeometry(1.4, 1.4, 24, 24);
  const points = geometry.getAttribute("position");
  for (let i = 0; i < points.count; i++) {
    points.setZ(i, Math.sqrt(1 - points.getX(i) ** 2 - points.getY(i) ** 2) + 0.012);
  }
  const guide = surface("Practice clay guide", 512, 512, geometry);
  guide.mesh.matrixAutoUpdate = false;
  guide.mesh.material.depthTest = true;
  guide.mesh.renderOrder = 22;
  return guide;
}

type ActionCue = readonly [Cue, string];
const toolCues: Partial<Record<LessonStep, ActionCue>> = {
  eye1: ["trigger", "Hold briefly"],
  eye2: ["trigger", "Hold briefly"],
  smile: ["trigger", "Hold + drag"],
  smooth: ["trigger", "Hold + brush"],
  dot: ["trigger", "Tap"],
  size: ["size", "Tilt up/down"],
};
const supportCues: Partial<Record<LessonStep, ActionCue>> = {
  subtract: ["trigger", "Hold"],
  smile: ["hold", "Keep holding"],
  turn: ["grip", "Hold + turn"],
  pickSmooth: ["wheel", "Hold up"],
  undo: ["undo", "Flick left"],
};

export class XROnboardingView {
  readonly group = xrOverlayGroup();
  hitDistance = 0;
  private readonly panel = surface("VR onboarding", 1280, 640, new PlaneGeometry(0.66, 0.33));
  private readonly guide = guideSurface();
  private readonly shortcuts = supportGuideCanvas(undefined, VR_UI.text);
  private readonly tool = surface("Tool cue", 448, 192, new PlaneGeometry(0.126, 0.054));
  private readonly support = surface("Support cue", 448, 192, new PlaneGeometry(0.126, 0.054));
  private readonly pointer = surface(
    "Practice action arrow",
    256,
    128,
    new PlaneGeometry(0.052, 0.026),
  );
  private readonly introduced = new Set<LessonStep>();
  private pointing?: LessonStep;
  private pointedAt = 0;
  private readonly viewer = new Vector3();
  private readonly button = new Vector3();
  private readonly direction = new Vector3();
  private readonly up = new Vector3();
  private readonly normal = new Vector3();
  private readonly basis = new Matrix4();
  private readonly cursor = new Mesh(
    new CircleGeometry(0.005, 24),
    new MeshBasicMaterial({ ...XR_OVERLAY_MATERIAL, color: "#ffffff" }),
  );
  private readonly pulse = new Mesh(
    new RingGeometry(0.049, 0.052, 48),
    new MeshBasicMaterial({ ...XR_OVERLAY_MATERIAL, color: VR_UI.accent }),
  );
  private readonly raycaster = new Raycaster();
  private readonly intersections: Intersection[] = [];
  private readonly eye = new Vector3();
  private readonly forward = new Vector3();
  private readonly right = new Vector3();
  private targets: Target[] = [];
  private frame?: OnboardingFrame;
  private hovered: OnboardingAction | null = null;
  private entered = 0;

  constructor() {
    this.group.name = "VR first launch and practice";
    this.group.add(
      this.panel.mesh,
      this.guide.mesh,
      this.tool.mesh,
      this.support.mesh,
      this.pointer.mesh,
    );
    this.pointer.mesh.renderOrder = 1002;
    this.cursor.renderOrder = 1002;
    this.pulse.renderOrder = 999;
    this.pulse.position.y = 0.33 * (0.5 - 277 / 640);
    this.cursor.visible = this.pulse.visible = false;
    this.panel.mesh.add(this.cursor, this.pulse);
    this.raycaster.far = 2;
  }

  place(
    position: { x: number; y: number; z: number },
    orientation: { x: number; y: number; z: number; w: number },
  ) {
    this.eye.copy(position);
    this.forward.set(0, 0, -1).applyQuaternion(orientation);
    this.forward.y = 0;
    if (this.forward.lengthSq() < 0.0001) this.forward.set(0, 0, -1);
    this.forward.normalize();
    this.right.crossVectors(this.forward, this.group.up);
    this.frame = undefined;
    this.introduced.clear();
  }

  update(frame: OnboardingFrame) {
    const { step, tool, time, scale, fading } = frame;
    const previous = this.frame;
    this.frame = frame;
    const panel = this.panel.mesh;
    const changed = previous?.step !== step || previous.tool !== tool;
    if (changed) {
      if (previous?.tool !== tool) this.introduced.clear();
      this.pointing = undefined;
      this.entered = time;
      this.hovered = null;
      this.cursor.visible = false;
      panel.visible = true;
      panel.position.copy(this.eye);
      if (step === "choose") {
        panel.position.addScaledVector(this.forward, 0.94);
        panel.position.y -= 0.075;
      } else if (step === "invite") {
        panel.position
          .addScaledVector(this.forward, 0.83)
          .addScaledVector(this.right, tool === "right" ? -0.36 : 0.36);
        panel.position.y += 0.24;
      } else {
        // Above the working sphere. Turning one's head never moves the controls.
        panel.position.addScaledVector(this.forward, 0.91);
        panel.position.y += 0.19;
      }
      panel.lookAt(this.eye);
    }
    if (changed || previous.scale !== scale) {
      panel.scale.setScalar(scale);
      panel.updateWorldMatrix(true, false);
    }
    if (
      changed ||
      previous.prompt !== frame.prompt ||
      previous.reward !== frame.reward ||
      previous.actions.length !== frame.actions.length ||
      previous.actions.some((action, index) => action !== frame.actions[index])
    )
      this.paint(frame);
    panel.material.opacity = fading;
    if (fading < 1) this.cursor.visible = false;

    const elapsed = frame.reducedMotion ? 1 : Math.min(1, (time - this.entered) / 960);
    this.pulse.visible = step === "invite" && elapsed < 1 && !this.hovered;
    if (this.pulse.visible) {
      this.pulse.scale.setScalar(1 + elapsed * 0.5);
      this.pulse.material.opacity = (1 - elapsed) * fading;
    }

    const practice = step !== "choose" && step !== "invite";
    this.pointer.mesh.visible = false;
    this.viewer.copy(frame.viewer ?? this.eye);
    this.cue(
      this.tool,
      practice ? toolCues[step] : undefined,
      frame.toolGrip,
      tool === "left",
      changed,
      frame,
    );
    this.cue(
      this.support,
      practice ? supportCues[step] : undefined,
      frame.supportGrip,
      tool === "right",
      changed,
      frame,
    );
    const { mesh, texture, ctx } = this.guide;
    mesh.visible =
      !!frame.sphere &&
      (step === "eye1" || step === "eye2" || step === "subtract" || step === "smile");
    if (mesh.visible && frame.sphere) {
      if (changed || !previous.sphere) {
        paintGuide(ctx, step);
        texture.needsUpdate = true;
      }
      mesh.matrix.copy(frame.sphere);
      mesh.matrixWorldNeedsUpdate = true;
      mesh.material.opacity = (0.79 + 0.2 * Math.sin(elapsed * Math.PI)) * fading;
    }
  }

  private cue(
    surface: typeof this.tool,
    instruction: ActionCue | undefined,
    grip: Matrix4 | null,
    left: boolean,
    changed: boolean,
    frame: OnboardingFrame,
  ) {
    const { mesh, ctx, texture } = surface;
    const { step } = frame;
    if (!instruction || !grip || step === "choose" || step === "invite" || frame.pendingRelease) {
      mesh.visible = false;
      return;
    }
    const [cue, action] = instruction;
    mesh.position.setFromMatrixPosition(grip).sub(this.viewer);
    if (mesh.position.lengthSq() < 0.27 ** 2) {
      mesh.visible = false;
      return;
    }
    if (changed || !mesh.visible) {
      paintCue(ctx, left, cue, action);
      texture.needsUpdate = true;
    }
    mesh.visible = true;
    // Keep captions outside the clay, including when reaching across it.
    const sign = left ? -1 : 1;
    const scale = frame.scale * Math.min(1, mesh.position.length() / 0.55);
    const depth = mesh.position.dot(this.forward);
    const lateral = sign * mesh.position.dot(this.right);
    const margin = 0.067 * scale;
    const edge = depth * 0.36 + margin;
    // Shift the caption above a wide wrist before it reaches the edge of an eye's view.
    const room = depth * 0.86 - margin - 0.032 - lateral;
    const outward = Math.max(0.016 * scale, edge - lateral, Math.min(0.111 * scale, room));
    mesh.position.addScaledVector(this.right, sign * outward);
    mesh.position.y += 0.078 * scale + 0.85 * Math.max(0, 0.111 * scale - outward);
    mesh.scale.setScalar(scale);
    mesh.position.add(this.viewer);
    mesh.lookAt(this.viewer);
    mesh.material.opacity = frame.fading;

    // During the smile, the held hand stays labelled. Point only at the next action.
    if (cue === "hold") return;
    const gesture = step === "eye2" ? "eye1" : step;
    if (frame.acting) {
      this.pointing = undefined;
      this.introduced.add(gesture);
      return;
    }
    if (!this.introduced.has(gesture)) {
      this.introduced.add(gesture);
      this.pointing = gesture;
      this.pointedAt = frame.time;
      paintPointer(this.pointer.ctx, left);
      this.pointer.texture.needsUpdate = true;
    }
    if (this.pointing !== gesture) return;
    // Touch Plus control centres in grip-local metres. The target rotates with
    // the wrist, while the arrow stays readable from the current viewer pose.
    if (cue === "trigger") this.button.set(-sign * 0.0095, -0.0281, -0.0261);
    else if (cue === "grip") this.button.set(-sign * 0.0064, 0.0007, 0.0144);
    else this.button.set(sign * 0.0091, -0.0021, -0.0318);
    this.button.applyMatrix4(grip);
    this.direction.subVectors(this.button, mesh.position).normalize();
    this.normal.subVectors(this.viewer, this.button);
    this.up.crossVectors(this.normal, this.direction).normalize();
    this.normal.crossVectors(this.direction, this.up);
    const arrow = this.pointer.mesh;
    arrow.quaternion.setFromRotationMatrix(
      this.basis.makeBasis(this.direction, this.up, this.normal),
    );
    const elapsed = frame.time - this.pointedAt;
    const nudge =
      frame.reducedMotion || elapsed >= 2400
        ? 0
        : 0.008 * (1 - Math.cos((elapsed * Math.PI) / 400));
    arrow.position.copy(this.button).addScaledVector(this.direction, -(0.055 + nudge) * scale);
    arrow.scale.setScalar(scale);
    arrow.visible = true;
    arrow.material.opacity = frame.fading;
  }

  private paint(frame: OnboardingFrame) {
    this.targets = paintOnboarding(this.panel.ctx, frame, this.hovered, this.shortcuts);
    this.panel.texture.needsUpdate = true;
  }

  hit(rayPose: Matrix4): OnboardingAction | null {
    this.hitDistance = 0;
    if (!this.group.visible || !this.frame || this.frame.fading <= 0) return null;
    const { ray } = this.raycaster;
    ray.origin.setFromMatrixPosition(rayPose);
    ray.direction.set(0, 0, -1).transformDirection(rayPose);
    this.intersections.length = 0;
    this.raycaster.intersectObject(this.panel.mesh, false, this.intersections);
    const hit = this.intersections[0];
    if (!hit?.uv) return null;
    const x = hit.uv.x * 1280;
    const y = (1 - hit.uv.y) * 640;
    for (const target of this.targets) {
      if (
        x >= target.x &&
        y >= target.y &&
        x <= target.x + target.width &&
        y <= target.y + target.height
      ) {
        this.hitDistance = hit.distance;
        return target.id;
      }
    }
    return null;
  }

  hover(id: OnboardingAction | null, rayPose?: Matrix4) {
    if (this.hovered !== id && this.frame) {
      this.hovered = id;
      this.paint(this.frame);
    }
    this.cursor.visible = !!id && !!rayPose && this.hit(rayPose) === id;
    if (this.cursor.visible) {
      this.cursor.position.copy(this.intersections[0].point);
      this.panel.mesh.worldToLocal(this.cursor.position);
      this.cursor.position.z = 0.001;
    }
  }

  dispose() {
    this.group.removeFromParent();
    for (const { texture, mesh } of [
      this.panel,
      this.guide,
      this.tool,
      this.support,
      this.pointer,
    ]) {
      texture.dispose();
      mesh.material.dispose();
      mesh.geometry.dispose();
    }
    for (const mesh of [this.cursor, this.pulse]) {
      mesh.material.dispose();
      mesh.geometry.dispose();
    }
  }
}
