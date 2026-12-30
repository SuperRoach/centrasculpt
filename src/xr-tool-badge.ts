import {
  CanvasTexture,
  type Matrix4,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  SRGBColorSpace,
  Vector3,
} from "three";
import type { EditorToolState } from "./editor-tool-state";
import type { XRControllerState } from "./xr-input";
import { XR_OVERLAY_MATERIAL, xrOverlayGroup } from "./xr-overlay";
import { drawVRToolIcon } from "./xr-tool-icons";
import { VR_UI } from "./xr-ui-style";

const moveSymbols = {
  free: "F",
  "non-elastic": "NE",
  elastic: "E",
  "rotate-twist": "R",
  pinch: "P",
  crease: "C",
  scrape: "S",
};

/** Read the applied operation, never the trigger or a queued alternate. */
export function toolBadge(tools: EditorToolState) {
  const active = tools.active;
  const mode = tools.port.settings().mode;
  const move = tools.moveFamily;
  const icon = move ? "move" : active === "edit-spline" ? "tube" : active;
  const symbol = move
    ? active === "move" && tools.move.interaction === "twist"
      ? "T"
      : moveSymbols[tools.lastMoveVariant]
    : active === "clay" || active === "paint" || active === "mask"
      ? mode === "subtract" || mode === "paint-erase" || mode === "mask-erase"
        ? "−"
        : "+"
      : "";
  return { icon, symbol, alternate: tools.alternateActive };
}

export class XRToolBadge {
  readonly group = xrOverlayGroup();
  private readonly ctx: CanvasRenderingContext2D;
  private readonly texture: CanvasTexture;
  private readonly mesh: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private readonly eye = new Vector3();
  private readonly right = new Vector3();
  private last = "";

  constructor() {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 192;
    this.ctx = canvas.getContext("2d")!;
    this.texture = new CanvasTexture(canvas);
    this.texture.colorSpace = SRGBColorSpace;
    this.mesh = new Mesh(
      new PlaneGeometry(0.037, 0.037),
      new MeshBasicMaterial({ ...XR_OVERLAY_MATERIAL, map: this.texture }),
    );
    this.mesh.renderOrder = 10;
    this.mesh.raycast = () => {};
    this.group.add(this.mesh);
    this.group.name = "Tool hand · active brush";
    this.group.visible = false;
  }

  update(
    tools: EditorToolState,
    tool: XRControllerState | undefined,
    grip: Matrix4 | undefined,
    viewer: { x: number; y: number; z: number } | null,
    scale: number,
  ) {
    const { group } = this;
    group.visible = false;
    if (
      !group.parent ||
      !viewer ||
      !grip ||
      !tool?.tracked ||
      !tool.gripTracked ||
      tool.role !== "tool"
    )
      return;
    // Determine the inner side from the grip centre, independent of wrist tilt.
    const p = group.position.setFromMatrixPosition(grip);
    this.eye.copy(viewer);
    if (p.distanceToSquared(this.eye) < 0.04) return;
    this.right.set(viewer.z - p.z, 0, p.x - viewer.x);
    if (this.right.lengthSq() < 1e-8) this.right.set(1, 0, 0);
    // The tip extends along grip-local −Z. Move back toward the wrist on
    // local +Z and lower the badge on tracking Y regardless of wrist roll.
    p.set(0, 0, 0.025).applyMatrix4(grip);
    p.addScaledVector(this.right.normalize(), tool.handedness === "left" ? 0.059 : -0.059);
    p.y -= 0.007;
    group.lookAt(group.parent.localToWorld(this.eye));
    group.scale.setScalar(scale);
    group.visible = true;
    const state = toolBadge(tools);
    const key = state.icon + state.symbol + state.alternate;
    if (this.last === key) return;
    this.last = key;
    this.paint(state);
    this.texture.needsUpdate = true;
  }

  private paint({ icon, symbol, alternate }: ReturnType<typeof toolBadge>) {
    const c = this.ctx;
    c.clearRect(0, 0, 192, 192);
    c.save();
    c.translate(96, 96);
    c.lineCap = c.lineJoin = "round";
    c.fillStyle = VR_UI.panel;
    c.strokeStyle = VR_UI.accent;
    c.lineWidth = 5;
    c.beginPath();
    c.arc(0, 0, 68, 0, Math.PI * 2);
    c.fill();
    c.stroke();
    if (alternate) {
      c.lineWidth = 9;
      c.strokeStyle = VR_UI.warning;
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2;
        c.beginPath();
        c.arc(0, 0, 83, a + 0.19, a + Math.PI / 2 - 0.19);
        c.stroke();
      }
    }
    c.save();
    c.fillStyle = c.strokeStyle = VR_UI.text;
    c.lineWidth = 5;
    c.scale(1.65, 1.65);
    drawVRToolIcon(c, icon);
    c.restore();
    if (symbol) {
      c.translate(44, 44);
      c.fillStyle = VR_UI.accent;
      c.strokeStyle = VR_UI.panel;
      c.lineWidth = 4;
      c.beginPath();
      c.arc(0, 0, 29, 0, 2 * Math.PI);
      c.fill();
      c.stroke();
      c.fillStyle = VR_UI.panel;
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.font = `bold ${symbol.length > 1 ? 29 : 45}px sans-serif`;
      c.fillText(symbol, 0, 2);
    }
    c.restore();
  }

  dispose() {
    this.group.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.texture.dispose();
  }
}
