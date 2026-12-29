import {
  CanvasTexture,
  CircleGeometry,
  Group,
  type Intersection,
  type Matrix4,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Raycaster,
  RingGeometry,
  SRGBColorSpace,
  Vector3,
} from "three";
import { type Cue, paintCue, paintGuide, paintOnboarding, type Target } from "./xr-onboarding-art";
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
  sphere: Matrix4 | null;
  reducedMotion: boolean;
  reward: boolean;
  fading: number;
};

const overlay = { transparent: true, depthTest: false, depthWrite: false, toneMapped: false };
function surface(name: string, width: number, height: number, geometry: PlaneGeometry) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Cannot create VR onboarding canvas");
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  const mesh = new Mesh(geometry, new MeshBasicMaterial({ ...overlay, map: texture }));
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

const toolCues: Partial<Record<LessonStep, Cue>> = {
  eye1: "trigger",
  eye2: "trigger",
  smile: "trigger",
  smooth: "trigger",
  dot: "trigger",
  size: "size",
};
const supportCues: Partial<Record<LessonStep, Cue>> = {
  subtract: "trigger",
  smile: "hold",
  turn: "grip",
  pickSmooth: "wheel",
  undo: "undo",
};

export class XROnboardingView {
  readonly group = new Group();
  hitDistance = 0;
  private readonly panel = surface("VR onboarding", 1280, 640, new PlaneGeometry(0.66, 0.33));
  private readonly guide = guideSurface();
  private readonly shortcuts = supportGuideCanvas(undefined, VR_UI.text);
  private readonly tool = surface("Tool cue", 192, 192, new PlaneGeometry(0.065, 0.065));
  private readonly support = surface("Support cue", 192, 192, new PlaneGeometry(0.065, 0.065));
  private readonly cursor = new Mesh(
    new CircleGeometry(0.005, 24),
    new MeshBasicMaterial({ ...overlay, color: "#ffffff" }),
  );
  private readonly pulse = new Mesh(
    new RingGeometry(0.049, 0.052, 48),
    new MeshBasicMaterial({ ...overlay, color: VR_UI.accent }),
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
    this.group.add(this.panel.mesh, this.guide.mesh, this.tool.mesh, this.support.mesh);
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
  }

  update(frame: OnboardingFrame) {
    const { step, tool, time, scale, fading } = frame;
    const previous = this.frame;
    this.frame = frame;
    const panel = this.panel.mesh;
    const changed = previous?.step !== step || previous.tool !== tool;
    if (changed) {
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
    cue: Cue | undefined,
    grip: Matrix4 | null,
    left: boolean,
    changed: boolean,
    frame: OnboardingFrame,
  ) {
    const { mesh, ctx, texture } = surface;
    if (!cue || !grip) {
      mesh.visible = false;
      return;
    }
    mesh.position.setFromMatrixPosition(grip).sub(this.eye);
    if (mesh.position.lengthSq() < 0.27 ** 2) {
      mesh.visible = false;
      return;
    }
    if (changed || !mesh.visible) {
      paintCue(ctx, left, cue);
      texture.needsUpdate = true;
    }
    mesh.visible = true;
    // Leave the central 19° of the practice sphere clear, even when reaching
    // across with the opposite hand. Keep close-up cues under 10° across.
    const sign = left ? -1 : 1;
    const edge = mesh.position.dot(this.forward) * 0.46;
    const outward = Math.max(0.108, edge - sign * mesh.position.dot(this.right));
    mesh.position.addScaledVector(this.right, sign * outward);
    mesh.position.y += 0.064;
    mesh.scale.setScalar(frame.scale * Math.min(1, mesh.position.length() / 0.55));
    mesh.position.add(this.eye);
    mesh.lookAt(this.eye);
    mesh.material.opacity = frame.fading;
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
    for (const { texture, mesh } of [this.panel, this.guide, this.tool, this.support]) {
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
