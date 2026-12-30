import {
  CanvasTexture,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Quaternion,
  SRGBColorSpace,
  Vector3,
} from "three";
import type { ToolHand } from "./xr-controller-roles";
import type { XRSupportShortcuts } from "./xr-support-shortcuts";
import { drawVRText, paintVRPanel, VR_UI } from "./xr-ui-style";
/** Temporary noninteractive menu card and short action toast, independent of diagnostics visibility. */
export class XRShortcutView {
  readonly mesh: Mesh<PlaneGeometry, MeshBasicMaterial>;
  paintCount = 0;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly texture: CanvasTexture;
  private placed = false;
  private content = "";
  private readonly side = new Vector3();
  private readonly eye = new Vector3();
  private readonly forward = new Vector3();
  private readonly rotation = new Quaternion();
  constructor() {
    this.canvas = document.createElement("canvas");
    this.canvas.width = 1024;
    this.canvas.height = 256;
    this.ctx = this.canvas.getContext("2d")!;
    this.texture = new CanvasTexture(this.canvas);
    this.texture.colorSpace = SRGBColorSpace;
    this.mesh = new Mesh(
      new PlaneGeometry(0.52, 0.13),
      new MeshBasicMaterial({
        map: this.texture,
        transparent: true,
        toneMapped: false,
        depthTest: false,
        depthWrite: false,
      }),
    );
    this.mesh.name = "VR shortcut feedback / temporary menu request";
    this.mesh.renderOrder = 20;
    this.mesh.visible = false;
  }
  start(): void {
    this.placed = false;
    this.content = "";
    this.mesh.visible = false;
  }
  stop(): void {
    this.start();
    this.mesh.removeFromParent();
  }
  place(
    position: { x: number; y: number; z: number },
    orientation: { x: number; y: number; z: number; w: number },
  ): void {
    if (this.placed) return;
    this.placed = true;
    this.eye.set(position.x, position.y, position.z);
    this.rotation.set(orientation.x, orientation.y, orientation.z, orientation.w);
    this.forward.set(0, 0, -1).applyQuaternion(this.rotation);
    this.forward.y = 0;
    if (this.forward.lengthSq() < 0.001) this.forward.set(0, 0, -1);
    this.forward.normalize();
    this.side.crossVectors(this.forward, new Vector3(0, 1, 0));
    this.mesh.position
      .copy(this.eye)
      .addScaledVector(this.forward, 0.9)
      .addScaledVector(this.side, -0.48);
    this.mesh.position.y -= 0.6;
    this.mesh.lookAt(this.eye);
  }
  paint(
    shortcuts: XRSupportShortcuts,
    time: number,
    active = true,
    showMenuPreview = true,
    notice = "",
    noticeHelp = "Tool stick · Up grows / Down shrinks",
    hintHand?: ToolHand,
  ): void {
    const menu = showMenuPreview ? shortcuts.menu : null;
    const title =
      (menu === "tool-wheel"
        ? "Tool Wheel"
        : menu === "layers"
          ? "Layers Palette"
          : menu === "tool-options"
            ? "Tool Options"
            : !shortcuts.menu && time < shortcuts.until
              ? shortcuts.message
              : "") || (!shortcuts.menu ? notice : "");
    const hint = !title && !shortcuts.menu && hintHand;
    this.mesh.visible = active && this.placed && !!(title || hint);
    if (!this.mesh.visible) return;
    const subtitle =
      notice && title === notice
        ? noticeHelp
        : shortcuts.menu
          ? "Menu preview · return stick to centre to close"
          : "Support stick · ← Undo  /  Redo →";
    const content = hint ? `menu-hint:${hint}` : `${title}:${subtitle}:${shortcuts.successful}`;
    if (content === this.content) return;
    this.content = content;
    this.paintCount++;
    const ctx = this.ctx;
    paintVRPanel(ctx, 1024, 256);
    if (hint) {
      const hold = `Hold the ${hint} stick`;
      this.canvas.setAttribute?.("aria-label", `${hold} up for Tools or down for Layers`);
      drawVRText(
        ctx,
        hold,
        { x: 32, y: 41, width: 960, height: 54 },
        44,
        VR_UI.text,
        true,
        "center",
      );
      drawVRText(
        ctx,
        "↑ Tools",
        { x: 84, y: 133, width: 408, height: 66 },
        52,
        VR_UI.accent,
        true,
        "center",
      );
      drawVRText(
        ctx,
        "↓ Layers",
        { x: 532, y: 133, width: 408, height: 66 },
        52,
        VR_UI.accent,
        true,
        "center",
      );
    } else {
      this.canvas.setAttribute?.("aria-label", `${title} · ${subtitle}`);
      drawVRText(ctx, title, { x: 32, y: 26, width: 960, height: 108 }, 42, VR_UI.text, true);
      drawVRText(ctx, subtitle, { x: 32, y: 146, width: 960, height: 84 }, 30, VR_UI.muted);
    }
    this.texture.needsUpdate = true;
  }
  dispose(): void {
    this.stop();
    this.texture.dispose();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
