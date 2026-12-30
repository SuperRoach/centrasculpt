import type { Matrix4 } from "three";
import {
  CanvasTexture,
  CircleGeometry,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  PlaneGeometry,
  Quaternion,
  Raycaster,
  RingGeometry,
  SRGBColorSpace,
  Vector3,
} from "three";
import { VR_WHEEL_TOOLS } from "./editor-tool-state";
import { LAYER_LIST_BOTTOM } from "./layer-palette";
import type { ToolHand } from "./xr-controller-roles";
import type { XRControllerState } from "./xr-input";
import { type MenuFeedbackOptions, wheelIdle, XRMenuFeedback } from "./xr-menu-feedback";
import type { MenuButton, MenuContent } from "./xr-menu-model";
import { MENU_SIZE, WHEEL, type XRMenuModel } from "./xr-menu-model";
import { XR_OVERLAY_MATERIAL } from "./xr-overlay";
import { XRPaletteLayout } from "./xr-palette-layout";
import type { XRMenuRequest } from "./xr-support-shortcuts";
import { drawVRToolIcon } from "./xr-tool-icons";
import {
  drawVRCardText,
  drawVRInlineIconLabel,
  drawVRText,
  paintVRPanel,
  roundedVRRect,
  VR_UI,
  VR_UI_SCALES,
  vrControlStyle,
} from "./xr-ui-style";

export { XR_PALETTE_METRES_PER_UNIT } from "./xr-palette-layout";
export const MENU_TEXTURE_SIZE = 2048;
const iconSize = 50;
const step = (Math.PI * 2) / VR_WHEEL_TOOLS.length;
const actionIcons = new Map([
  ["hier:duplicate", "duplicate"],
  ["hier:delete-layer", "trash"],
  ["library:delete", "trash"],
  ["library:clear", "back"],
]);
function sectorBounds(sector: number) {
  const angle = -Math.PI / 2 + sector * step;
  const half = 180;
  return {
    width: half * 2,
    height: half * 2,
    x: WHEEL.x + Math.cos(angle) * WHEEL.labelRadius - half,
    y: WHEEL.y + Math.sin(angle) * WHEEL.labelRadius - half,
  };
}
function aimHint(button: MenuButton | undefined): string | undefined {
  if (!button) return;
  if (button.disabled && button.disabledReason) return button.disabledReason;
  if (button.hint) return button.hint;
  if (button.glyph || button.sector !== undefined)
    return [button.label, button.detail].filter(Boolean).join(" · ");
  if (button.id.startsWith("hier:drag:"))
    return "Hold the Tool trigger to drag · drop in empty space to detach";
  const info = button.layerInfo;
  if (info) {
    const operation =
      info.operation === "difference"
        ? "Subtracts from earlier layers"
        : info.operation === "intersect"
          ? "Keeps overlapping volume"
          : info.operation === "union"
            ? "Adds to the combined volume"
            : "Layer group";
    return [
      button.label,
      info.resolution && `${info.resolution}³`,
      info.tube ? "Tube" : info.primitive,
      operation,
      info.children && `${info.children} nested items`,
    ]
      .filter(Boolean)
      .join(" · ");
  }
  if (button.id.startsWith("library:select:")) return button.label;
}
/** The polling bridge supplies poses/actions; the menu owns ray hits, trigger capture and drawing. */
export interface XRMenuInteraction {
  readonly active: boolean;
  readonly layerSelectionActive?: boolean;
  readonly model?: XRMenuModel;
  invalidate?(): void;
  update(
    request: XRMenuRequest | null,
    tool: XRControllerState | undefined,
    pose: Matrix4 | undefined,
    time: number,
    active: boolean,
    support?: XRControllerState,
    supportPose?: Matrix4,
    assignPressed?: boolean,
  ): number | null;
  close(): void;
}
export class XRMenuView implements XRMenuInteraction {
  readonly cursor = new Mesh(
    new CircleGeometry(0.006, 24),
    new MeshBasicMaterial({
      color: "#ffffff",
      ...XR_OVERLAY_MATERIAL,
    }),
  );
  private readonly cursorGlow = new Mesh(
    new CircleGeometry(0.009, 24),
    new MeshBasicMaterial({
      color: "#9df7da",
      opacity: 0.25,
      ...XR_OVERLAY_MATERIAL,
    }),
  );
  readonly dragRing = new Mesh(
    new RingGeometry(0.007, 0.0085, 24),
    new MeshBasicMaterial({
      color: "#ffffff",
      ...XR_OVERLAY_MATERIAL,
    }),
  );
  readonly mesh: Mesh<PlaneGeometry, MeshBasicMaterial>;
  readonly canvas: HTMLCanvasElement;
  private readonly layout: XRPaletteLayout;
  get ring() {
    return this.layout.ring;
  }
  paintCount = 0;
  private readonly texture: CanvasTexture;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly raycaster = new Raycaster();
  private readonly direction = new Vector3();
  private readonly thumbnailImages = new Map<string, HTMLImageElement>();
  private readonly eye = new Vector3();
  private readonly head = new Quaternion();
  private readonly forward = new Vector3();
  private slider: string | null = null;
  private dragPageHover: string | null = null;
  private dragPageSince = 0;
  private scrollScope = "";
  private layerScrollOffset = 0;
  scrollOffset = 0;
  private scrollTime: number | null = null;
  private ready = false;
  private owner = 0;
  private hasPose = false;
  private lastContent = "";
  private lastRefresh = -Infinity;
  private content: MenuContent | null = null;
  private readonly feedback: XRMenuFeedback;
  get layerSelectionActive(): boolean {
    return this.model.layerSelectionActive;
  }
  private openingHand?: ToolHand;
  constructor(
    readonly model: XRMenuModel,
    private readonly firstMenuHand?: () => ToolHand | undefined,
    private readonly options: MenuFeedbackOptions = {},
  ) {
    this.canvas = document.createElement("canvas");
    this.canvas.width = this.canvas.height = MENU_TEXTURE_SIZE;
    this.ctx = this.canvas.getContext("2d")!;
    const rasterScale = MENU_TEXTURE_SIZE / MENU_SIZE;
    this.ctx.setTransform(rasterScale, 0, 0, rasterScale, 0, 0);
    this.texture = new CanvasTexture(this.canvas);
    this.texture.colorSpace = SRGBColorSpace;
    this.texture.magFilter = LinearFilter;
    this.texture.minFilter = LinearMipmapLinearFilter;
    this.texture.generateMipmaps = true;
    this.texture.anisotropy = 4;
    this.mesh = new Mesh(
      new PlaneGeometry(0.72, 0.72),
      new MeshBasicMaterial({
        map: this.texture,
        ...XR_OVERLAY_MATERIAL,
      }),
    );
    this.mesh.name = "VR tools / layers / contextual options";
    this.feedback = new XRMenuFeedback(this.mesh.material, options);
    this.mesh.renderOrder = 1000;
    this.mesh.visible = false;
    this.layout = new XRPaletteLayout(this.mesh);
    this.cursor.name = "Menu ray hit cursor";
    this.cursor.renderOrder = 1002;
    this.cursor.visible = false;
    this.cursor.raycast = () => {};
    this.mesh.add(this.cursor);
    this.cursorGlow.renderOrder = 1001.5;
    this.cursorGlow.raycast = () => {};
    this.cursor.add(this.cursorGlow);
    this.dragRing.position.z = 0.005;
    this.dragRing.renderOrder = 1003;
    this.dragRing.raycast = () => {};
    this.dragRing.visible = false;
    this.cursor.add(this.dragRing);
  }
  private menuContent(): MenuContent {
    const raw = this.model.content("scroll");
    const scope = !raw.scroll
      ? ""
      : this.model.page !== "layers"
        ? "library"
        : this.model.layerSelectionActive
          ? "layers"
          : "merge";
    // Options and Rename temporarily replace the list while the stick is held.
    if (this.model.page !== "layers") this.layerScrollOffset = 0;
    if (scope !== this.scrollScope) {
      this.scrollOffset = scope === "layers" ? this.layerScrollOffset : 0;
      this.scrollTime = null;
      this.scrollScope = scope;
    }
    if (raw.scroll) {
      this.scrollOffset = Math.max(0, Math.min(raw.scroll.max, this.scrollOffset));
      if (scope === "layers") this.layerScrollOffset = this.scrollOffset;
      return {
        ...raw,
        scroll: { ...raw.scroll, offset: this.scrollOffset },
        buttons: raw.buttons.map((b) =>
          b.clip && b.rect ? { ...b, rect: { ...b.rect, y: b.rect.y - this.scrollOffset } } : b,
        ),
      };
    }
    return raw;
  }
  get active(): boolean {
    return !!this.model.request;
  }
  place(
    position: { x: number; y: number; z: number },
    orientation: { x: number; y: number; z: number; w: number },
  ): void {
    this.eye.set(position.x, position.y, position.z);
    this.head.set(orientation.x, orientation.y, orientation.z, orientation.w);
    this.hasPose = true;
  }
  private anchor(toolHand?: XRHandedness): void {
    this.forward.set(0, 0, -1).applyQuaternion(this.head);
    this.forward.y = 0;
    if (this.forward.lengthSq() < 0.001) this.forward.set(0, 0, -1);
    this.forward.normalize();
    // Keep the centre of the workspace clear for model probes. The panel stays
    // at its entry pose until dismissal, even when the user turns to read it.
    if (this.model.world.inspection)
      this.forward.applyAxisAngle(
        Object3D.DEFAULT_UP,
        toolHand === "left" ? Math.PI / 5 : -Math.PI / 5,
      );
    this.mesh.position.copy(this.eye).addScaledVector(this.forward, 1.05);
    this.mesh.position.y -= 0.12;
    this.mesh.lookAt(this.eye);
    this.mesh.updateWorldMatrix(true, false);
  }
  close(): void {
    this.feedback.clear();
    this.openingHand = undefined;
    this.scrollOffset = this.layerScrollOffset = 0;
    this.scrollTime = null;
    this.cursor.visible = false;
    this.slider = null;
    this.model.setRequest(null);
    this.layout.reset();
    this.mesh.visible = false;
    this.ready = false;
    this.owner = 0;
    this.content = null;
    this.lastContent = "";
    this.lastRefresh = -Infinity;
    for (const image of this.thumbnailImages.values()) image.src = "";
    this.thumbnailImages.clear();
  }
  start(): void {
    this.close();
    this.hasPose = false;
  }
  stop(): void {
    this.start();
    this.mesh.removeFromParent();
  }
  invalidate(): void {
    this.lastRefresh = -Infinity;
  }
  get animating(): boolean {
    return this.feedback.animating;
  }
  // XR already ticks update(). The canvas-only preview can finish an aim without
  // inventing pointer events, repolling the controller or advancing a slider.
  advanceFeedback(time: number): boolean {
    if (this.feedback.advance(time) && this.options.canvasFeedback && this.feedback.target) {
      const button = this.feedback.target;
      const ctx = this.ctx;
      ctx.save();
      if (button.sector !== undefined) {
        this.wedge(button.sector);
        ctx.clip();
        ctx.clearRect(0, 0, MENU_SIZE, MENU_SIZE);
      } else if (button.rect) {
        this.clipButton(button);
        const r = button.rect;
        roundedVRRect(ctx, r.x, r.y, r.width, r.height, button.slider ? 18 : VR_UI.radius);
        ctx.clip();
      }
      this.button(button);
      ctx.restore();
      this.paintCount++;
    }
    return this.animating;
  }
  update(
    request: XRMenuRequest | null,
    tool: XRControllerState | undefined,
    pose: Matrix4 | undefined,
    time: number,
    active: boolean,
    support?: XRControllerState,
    supportPose?: Matrix4,
    assignPressed?: boolean,
  ): number | null {
    if (!active || !request) {
      this.close();
      return null;
    }
    const factor = VR_UI_SCALES[this.model.tools.port.layers().display.vrUiScale];
    this.mesh.scale.setScalar(factor);
    this.cursor.scale.setScalar(1);
    this.dragRing.visible = false;
    const opened = request !== this.model.request;
    if (opened) {
      this.feedback.clear();
      this.slider = null;
      this.model.setRequest(request);
      this.ready = false;
      this.owner = 0;
      this.anchor();
      this.lastRefresh = -Infinity;
    }
    if (!this.mesh.visible && this.hasPose) this.anchor();
    this.mesh.visible = this.hasPose;
    if (!this.mesh.visible) return null;
    const inspection = this.model.world.inspection;
    if (inspection?.active) inspection.sync();
    if (inspection && !inspection.active) {
      this.model.world.closeInspection();
      this.ready = false;
      this.lastRefresh = -Infinity;
    }
    if (time - this.lastRefresh >= 100 || !this.content) {
      this.content = this.menuContent();
      this.lastRefresh = time;
    }
    const wanted = new Set(
      this.content.buttons.flatMap((button) => (button.thumbnail ? [button.thumbnail] : [])),
    );
    for (const [key, image] of this.thumbnailImages)
      if (!wanted.has(key)) {
        image.src = "";
        this.thumbnailImages.delete(key);
      }
    const wrist = this.model.page === "tool-wheel" && support;
    if (wrist) this.layout.place(wrist, supportPose);
    else this.layout.reset();
    let distance: number | null = null;
    this.model.hover = null;
    this.cursor.visible = false;
    if (
      tool?.connected &&
      tool.role === "tool" &&
      tool.tracked &&
      tool.gripTracked &&
      pose &&
      pose.elements.every(Number.isFinite) &&
      Math.abs(pose.determinant()) > 1e-10
    ) {
      if (tool.connectionId !== this.owner) {
        if (this.owner) this.model.world.closeInspection();
        this.scrollOffset = this.layerScrollOffset = 0;
        this.scrollTime = null;
        this.model.palette.dragged = null;
        this.slider = null;
        this.owner = tool.connectionId;
        this.ready = false;
      }
      if (this.content?.scroll !== undefined && tool.stick?.available && !this.model.tools.busy) {
        const dt =
          this.scrollTime === null ? 0 : Math.max(0, Math.min(50, time - this.scrollTime)) / 1000;
        this.scrollTime = time;
        const x = tool.stick.x,
          y = tool.stick.y;
        if (
          Number.isFinite(x) &&
          Number.isFinite(y) &&
          Math.abs(y) > 0.2 &&
          Math.abs(y) > Math.abs(x)
        ) {
          this.scrollOffset += ((Math.sign(y) * (Math.abs(y) - 0.2)) / 0.8) * 500 * dt;
          this.content = this.menuContent();
        }
      } else this.scrollTime = null;
      this.mesh.updateWorldMatrix(true, false);
      this.raycaster.ray.origin.setFromMatrixPosition(pose);
      this.direction.set(0, 0, -1).transformDirection(pose);
      this.raycaster.ray.direction.copy(this.direction);
      this.raycaster.far = 3;
      const hit = this.layout.hit(this.raycaster);
      if (hit?.uv) {
        distance = hit.distance;
        this.model.hover = this.model.hit(
          hit.uv.x * MENU_SIZE,
          (1 - hit.uv.y) * MENU_SIZE,
          this.content,
        );
        const target = this.content.buttons.find((b) => b.id === this.model.hover);
        this.cursor.visible = !!target;
        this.cursor.material.color.set(
          target?.disabled
            ? VR_UI.disabled
            : this.slider === target?.id
              ? VR_UI.text
              : VR_UI.accent,
        );
        this.cursorGlow.material.color.copy(this.cursor.material.color);
        if (this.cursor.parent !== hit.object) hit.object.add(this.cursor);
        if (hit.object === this.ring) this.cursor.scale.setScalar(0.52);
        hit.object.worldToLocal(this.cursor.position.copy(hit.point));
        this.cursor.position.z = 0.002;
      }
      if (!this.model.palette.dragged && this.model.hover === "hier:root") {
        this.model.hover = null;
        this.cursor.visible = false;
      }
      if (
        this.model.palette.dragged &&
        hit?.uv &&
        !this.model.hover &&
        (1 - hit.uv.y) * MENU_SIZE >= 140 &&
        (1 - hit.uv.y) * MENU_SIZE <= LAYER_LIST_BOTTOM
      )
        this.model.hover = "hier:root";
      if (this.model.palette.dragged && tool.buttons.trigger.pressed) {
        const hover = this.model.hover;
        if (hover === "hier:prev" || hover === "hier:next") {
          if (this.dragPageHover !== hover) {
            this.dragPageHover = hover;
            this.dragPageSince = time;
          } else if (time - this.dragPageSince > 700) {
            this.model.activate(hover, this.content);
            this.content = this.menuContent();
            this.dragPageSince = time;
          }
        } else {
          this.dragPageHover = null;
          this.content = { ...this.content, footer: this.model.palette.dropPreview(hover).message };
        }
      } else this.dragPageHover = null;
      if (!tool.buttons.trigger.pressed && tool.buttons.trigger.rawValue < 0.45) {
        if (this.model.palette.dragged) {
          this.model.palette.endDrag(this.model.hover);
          this.content = this.menuContent();
        }
        this.ready = true;
        this.slider = null;
      }
      if (!opened && assignPressed) {
        // A support press owns the frame even on empty or ineligible targets.
        if (tool.buttons.trigger.justPressed) this.ready = false;
        if (this.model.hover) {
          this.model.assignAlternate(this.model.hover, this.content);
          this.content = this.menuContent();
          this.lastRefresh = time;
        }
      } else if (!opened && this.ready && tool.buttons.trigger.justPressed) {
        this.ready = false;
        if (this.model.hover) {
          if (
            this.model.hover.startsWith("slider:") &&
            !this.content.buttons.find((b) => b.id === this.model.hover)?.disabled
          )
            this.slider = this.model.hover;
          else if (this.model.hover.startsWith("hier:drag:"))
            this.model.palette.beginDrag(this.model.hover.slice(10));
          else this.model.activate(this.model.hover, this.content);
          if (!this.model.request) {
            this.close();
            return distance;
          }
          this.content = this.menuContent();
          this.lastRefresh = time;
        } else if (!hit && inspection?.active && !this.model.tools.busy) {
          // The whole panel (including labels, gutters and disabled actions)
          // takes priority. Reuse the menu's release gate and tracked world ray.
          try {
            inspection.point(this.raycaster.ray.clone());
            this.model.feedback = "";
          } catch (error) {
            this.model.feedback = error instanceof Error ? error.message : "Probe unavailable";
          }
          this.content = this.menuContent();
          this.lastRefresh = time;
        }
      }
      if (this.slider && tool.buttons.trigger.pressed && hit?.uv) {
        const b = this.content.buttons.find((b) => b.id === this.slider);
        if (b?.rect) {
          this.model.setSlider(
            this.slider,
            (hit.uv.x * MENU_SIZE - b.rect.x - 20) / (b.rect.width - 40),
          );
          this.content = this.menuContent();
        }
      }
    } else {
      this.model.world.closeInspection();
      this.scrollOffset = this.layerScrollOffset = 0;
      this.scrollTime = null;
      this.model.palette.dragged = null;
      this.slider = null;
      this.ready = false;
      this.owner = 0;
    }
    if (inspection !== this.model.world.inspection) {
      this.anchor(tool?.handedness);
      this.model.hover = null;
      this.cursor.visible = false;
      this.content = this.menuContent();
      this.lastRefresh = time;
    }
    if (this.model.palette.dragged && distance !== null) {
      const drop = this.model.palette.dropPreview(this.model.hover);
      this.cursor.visible = true;
      this.cursor.scale.setScalar(1.7);
      this.cursor.material.color.set(drop.colour);
      this.cursorGlow.material.color.copy(this.cursor.material.color);
      this.dragRing.material.color.set(drop.valid ? "#ffffff" : "#ef9c8c");
      this.dragRing.visible = true;
    }
    // A request can precede the first headset pose. Only teach the visible entry panel.
    if (
      this.model.page === request &&
      (request === "tool-wheel" || (request === "layers" && this.model.palette.view === "list"))
    ) {
      this.openingHand ??= this.firstMenuHand?.();
    } else this.openingHand = undefined;
    // Navigation can change the surface during a press. Retire its old
    // pointer immediately, without a second hit on the newly displayed page.
    const nextWrist = this.model.page === "tool-wheel" && support;
    if (nextWrist !== wrist) {
      if (nextWrist) this.layout.place(nextWrist, supportPose);
      else this.layout.reset();
      this.model.hover = null;
      this.cursor.visible = false;
    }
    if (nextWrist)
      this.layout.label(
        this.content.buttons.find((button) => button.id === this.model.hover),
        this.head,
        !this.content.buttons.some((button) => button.rect),
      );
    this.paint(this.content, time);
    return distance;
  }
  private paint(content: MenuContent, time = 0): void {
    const key = JSON.stringify([
      content,
      this.openingHand,
      this.model.hover,
      this.slider,
      this.model.palette.dragged,
    ]);
    if (key === this.lastContent) {
      this.advanceFeedback(time);
      return;
    }
    this.lastContent = key;
    this.paintCount++;
    const ctx = this.ctx,
      wheel =
        this.model.page === "tool-wheel" && content.buttons.some((b) => b.sector !== undefined);
    if (wheel) ctx.clearRect(0, 0, MENU_SIZE, MENU_SIZE);
    else paintVRPanel(ctx, MENU_SIZE, MENU_SIZE);
    const hovered = content.buttons.find((b) => b.id === this.model.hover);
    const bounds = hovered?.sector !== undefined ? sectorBounds(hovered.sector) : hovered?.rect;
    if (hovered && bounds && !this.model.palette.dragged && !this.slider)
      this.feedback.aim(hovered, bounds, time);
    else this.feedback.clear();
    const notice = this.model.feedback || this.model.world.projectActionError;
    const hint = this.model.palette.dragged
      ? content.footer
      : notice === "Unavailable"
        ? hovered?.disabledReason || notice
        : notice || aimHint(hovered);
    const hand = this.openingHand;
    if (wheel && (!hand || hovered)) {
      this.paletteLabel(content, hovered, notice);
    } else {
      if (wheel) {
        roundedVRRect(ctx, 24, 8, 798, 122);
        ctx.fillStyle = VR_UI.panel;
        ctx.fill();
      }
      const headerOffset = wheel ? -16 : 0;
      drawVRText(
        ctx,
        content.title,
        { x: 40, y: 32 + headerOffset, width: hand ? 332 : 776, height: 56 },
        VR_UI.heading,
        VR_UI.text,
        true,
      );
      let description = [content.title, content.subtitle, hint].filter(Boolean).join(" · ");
      if (hand) {
        const select = hand === "right" ? "Right trigger selects" : "Left trigger selects";
        const close =
          hand === "right" ? "Release left stick to close" : "Release right stick to close";
        drawVRText(
          ctx,
          select,
          { x: 388, y: 28 + headerOffset, width: 420, height: 32 },
          VR_UI.detail,
          VR_UI.accent,
        );
        drawVRText(
          ctx,
          close,
          { x: 388, y: 59 + headerOffset, width: 420, height: 32 },
          VR_UI.detail,
        );
        description += ` · ${select} · ${close}`;
      }
      this.canvas.setAttribute?.("aria-label", description);
      drawVRText(
        ctx,
        (wheel && hint) || content.subtitle,
        { x: 40, y: 92 + headerOffset, width: 776, height: 38 },
        VR_UI.detail,
        VR_UI.muted,
      );
    }
    for (const b of content.buttons) {
      ctx.save();
      this.clipButton(b);
      if (b.muted && !b.id.startsWith("visible:")) ctx.globalAlpha *= 0.8;
      this.button(b);
      ctx.restore();
    }
    const track = content.scroll?.max && content.buttons.find((b) => b.clip)?.clip;
    if (track && content.scroll) {
      const { offset, max } = content.scroll;
      const thumb = Math.max(40, track.height ** 2 / (track.height + max));
      const top = track.y + ((track.height - thumb) * offset) / max;
      ctx.save();
      ctx.fillStyle = VR_UI.text;
      ctx.globalAlpha = 0.18;
      ctx.fillRect(1126, track.y, 6, track.height);
      ctx.globalAlpha = 0.8;
      ctx.fillRect(1126, top, 6, thumb);
      ctx.restore();
    }
    if (this.model.palette.dragged) {
      const drop = this.model.palette.dropPreview(this.model.hover),
        target = content.buttons.find((b) => b.id === this.model.hover);
      if (drop.parent !== undefined && (target?.rect || drop.parent === null)) {
        const root = drop.parent === null,
          r = root
            ? { x: 32, y: 140, width: 1088, height: LAYER_LIST_BOTTOM - 140 }
            : target!.rect!;
        ctx.save();
        if (target?.clip) {
          ctx.beginPath();
          ctx.rect(target.clip.x, target.clip.y, target.clip.width, target.clip.height);
          ctx.clip();
        }
        roundedVRRect(
          ctx,
          root ? r.x - 6 : 32,
          r.y - 6,
          root ? r.width + 12 : 1088,
          r.height + 12,
          18,
        );
        ctx.strokeStyle = drop.valid ? "#b2e5ce" : "#ef9c8c";
        ctx.lineWidth = 6;
        ctx.stroke();
        ctx.restore();
      }
    }

    // The drag preview and aim help share one reserved area below the list.
    for (const label of content.labels)
      drawVRText(
        ctx,
        label.text,
        {
          x: label.x,
          y: label.y,
          width: label.width ?? MENU_SIZE - label.x - 44,
          height: label.height ?? 46,
        },
        label.small ? VR_UI.label : label.value ? VR_UI.value : VR_UI.label,
        label.small ? VR_UI.muted : VR_UI.text,
        !!label.centered,
        label.centered ? "center" : "left",
      );
    const layerNav = content.buttons.some((b) => b.id === "nav:layers" && b.selected);
    if (!wheel) {
      const warning = notice || (hovered?.disabled && hovered.disabledReason);
      drawVRText(
        ctx,
        hint || content.footer,
        layerNav
          ? { x: 40, y: LAYER_LIST_BOTTOM + 8, width: 1072, height: 60 }
          : { x: 40, y: 1054, width: 1072, height: 72 },
        VR_UI.footer,
        warning ? VR_UI.warning : hint ? VR_UI.accent : VR_UI.muted,
      );
    }
    this.texture.needsUpdate = true;
  }
  private paletteLabel(content: MenuContent, button: MenuButton | undefined, notice: string) {
    const practice = !content.buttons.some((b) => b.rect);
    const warning =
      button?.disabledReason ?? (button?.muted && button.glyph === "pin" ? button.hint : undefined);
    const name =
      button?.id === "tool:move"
        ? button.detail
        : button?.id === "tool:transform"
          ? "Transform"
          : button?.label;
    const alternate =
      button?.alternateLabel && button.alternateLabel !== name
        ? `Alt ${button.alternateLabel}`
        : "Alt";
    const title = button
      ? [name, button.alternate && alternate].filter(Boolean).join(" · ")
      : practice
        ? content.title
        : notice;
    const state =
      warning || (practice ? content.subtitle : button?.rect ? button.detail : undefined);
    this.canvas.setAttribute?.(
      "aria-label",
      [content.title, content.subtitle, title, state].filter(Boolean).join(" · "),
    );
    if (!title) return;
    const ctx = this.ctx;
    const size = button?.sector !== undefined || practice ? VR_UI.heading : VR_UI.value;
    const widthOf = (text: string, font: number, bold: boolean) => {
      ctx.font = `${bold ? 600 : 500} ${font}px sans-serif`;
      return ctx.measureText?.(text)?.width ?? text.length * font * 0.56;
    };
    const width = Math.min(
      MENU_SIZE - 80,
      Math.max(widthOf(title, size, true), state ? widthOf(state, VR_UI.detail, false) : 0) + 12,
    );
    const height = size + (state ? 80 : 38);
    const x = (MENU_SIZE - width) / 2;
    const y = 138 - height;
    roundedVRRect(ctx, x - 26, y, width + 52, height, height / 2);
    ctx.fillStyle = VR_UI.panel;
    ctx.fill();
    ctx.strokeStyle = warning || button?.disabled ? VR_UI.warning : VR_UI.border;
    ctx.lineWidth = 3;
    ctx.stroke();
    drawVRText(
      ctx,
      title,
      { x, y: y + 19, width, height: size * 1.05 },
      size,
      VR_UI.text,
      true,
      "center",
    );
    if (state)
      drawVRText(
        ctx,
        state,
        { x, y: y + 32 + size, width, height: 36 },
        VR_UI.detail,
        warning || button?.disabled ? VR_UI.warning : VR_UI.accent,
        false,
        "center",
      );
  }

  private wedge(sector: number) {
    const ctx = this.ctx;
    const angle = sector * step - Math.PI / 2;
    const half = step / 2 - 0.016;
    ctx.beginPath();
    ctx.arc(WHEEL.x, WHEEL.y, WHEEL.outer - 4, angle - half, angle + half);
    ctx.arc(WHEEL.x, WHEEL.y, WHEEL.inner + 4, angle + half, angle - half, true);
    ctx.closePath();
  }

  private alternateMarker(x: number, y: number, radius: number, angle = 0) {
    const c = this.ctx;
    c.save();
    c.translate(x, y);
    c.rotate(angle);
    c.beginPath();
    c.moveTo(-radius, -radius * 0.65);
    c.lineTo(radius, -radius * 0.65);
    c.lineTo(0, radius);
    c.closePath();
    c.fillStyle = VR_UI.warning;
    c.fill();
    c.restore();
  }

  private selectedMark(x: number, y: number, size: number) {
    const c = this.ctx;
    c.save();
    c.strokeStyle = VR_UI.accent;
    c.lineWidth = size * 0.42;
    c.lineJoin = c.lineCap = "round";
    c.beginPath();
    c.moveTo(x - size, y);
    c.lineTo(x - size * 0.32, y + size * 0.65);
    c.lineTo(x + size, y - size * 0.7);
    c.stroke();
    c.restore();
  }

  private clipButton({ clip }: MenuButton): void {
    if (!clip) return;
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.rect(clip.x, clip.y, clip.width, clip.height);
    ctx.clip();
  }
  private button(b: MenuButton): void {
    const ctx = this.ctx,
      hover = b.id === this.model.hover && !b.disabled,
      style = vrControlStyle(b.disabled, hover, b.selected, this.slider === b.id);
    if (b.slider) {
      const r = b.rect!,
        u = Math.max(
          0,
          Math.min(1, (b.slider.value - b.slider.min) / (b.slider.max - b.slider.min)),
        );
      roundedVRRect(ctx, r.x, r.y, r.width, r.height, 18);
      ctx.fillStyle = this.feedback.fill(ctx, b, style.fill);
      ctx.fill();
      ctx.strokeStyle = style.stroke;
      ctx.lineWidth = style.lineWidth;
      ctx.stroke();
      ctx.strokeStyle = b.disabled ? VR_UI.disabled : VR_UI.accent;
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.moveTo(r.x + 20, r.y + r.height / 2);
      ctx.lineTo(r.x + r.width - 20, r.y + r.height / 2);
      ctx.stroke();
      ctx.fillStyle = style.text;
      ctx.beginPath();
      ctx.arc(r.x + 20 + u * (r.width - 40), r.y + r.height / 2, 17, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    if (b.sector !== undefined) {
      const angle = b.sector * step;
      const dx = Math.sin(angle);
      const dy = -Math.cos(angle);
      this.wedge(b.sector);
      ctx.fillStyle =
        hover || b.selected || b.disabled ? this.feedback.fill(ctx, b, style.fill) : wheelIdle;
      ctx.fill();
      ctx.strokeStyle = style.stroke;
      ctx.lineWidth = hover || b.selected ? 8 : 2;
      ctx.lineJoin = "round";
      ctx.stroke();
      this.icon(
        b.id.slice(5),
        WHEEL.x + dx * WHEEL.labelRadius,
        WHEEL.y + dy * WHEEL.labelRadius,
        style.text,
        118,
      );
      if (b.selected)
        this.selectedMark(WHEEL.x + dx * (WHEEL.inner + 39), WHEEL.y + dy * (WHEEL.inner + 39), 19);
      if (b.alternate)
        this.alternateMarker(
          WHEEL.x + dx * (WHEEL.outer - 24),
          WHEEL.y + dy * (WHEEL.outer - 24),
          17,
          angle,
        );
      return;
    }
    const r = b.rect!;
    roundedVRRect(ctx, r.x, r.y, r.width, r.height);
    ctx.fillStyle = this.feedback.fill(ctx, b, style.fill);
    ctx.fill();
    // A menu snapshot can outlive a just-released reference bitmap.
    const image =
      b.referenceImage?.bitmap.width && b.referenceImage.bitmap.height
        ? b.referenceImage
        : undefined;
    if (image) {
      ctx.save();
      ctx.clip();
      this.referenceTile(b, image, style.text, hover);
      ctx.restore();
      roundedVRRect(ctx, r.x, r.y, r.width, r.height);
    }
    ctx.strokeStyle = style.stroke;
    ctx.lineWidth = style.lineWidth;
    ctx.stroke();
    if (image) return;
    const glyph = b.glyph;
    if (glyph && this.model.page === "tool-wheel") {
      this.icon(
        glyph,
        r.x + r.width / 2,
        r.y + r.height / 2,
        b.disabled ? VR_UI.disabled : (b.colour ?? style.text),
        50,
      );
      if (b.selected) this.selectedMark(r.x + 18, r.y + r.height - 18, 9);
      if (b.alternate) this.alternateMarker(r.x + r.width - 18, r.y + 17, 9);
      return;
    }
    if (b.alternate) this.alternateMarker(r.x + r.width - 26, r.y + 24, 13);
    if (glyph) {
      drawVRInlineIconLabel(ctx, r, b.label, style.text, (x, y, size) =>
        this.icon(glyph, x, y, b.disabled ? VR_UI.disabled : (b.colour ?? style.text), size),
      );
      return;
    }
    if (b.id === "project:shapes") {
      const cy = r.y + r.height / 2,
        height = VR_UI.detail * 1.05;
      drawVRInlineIconLabel(
        ctx,
        { ...r, y: cy - 19 - height / 2, height },
        b.label,
        style.text,
        (x, y, size) => this.icon("my-shapes", x, y, b.disabled ? VR_UI.disabled : "#d7b3ff", size),
      );
      drawVRText(
        ctx,
        b.detail ?? "",
        { ...r, y: cy + 19 - height / 2, height },
        VR_UI.detail,
        VR_UI.warning,
        false,
        "center",
      );
      return;
    }
    if (b.icon && !b.detail) {
      const icon = b.icon;
      drawVRInlineIconLabel(ctx, r, b.label, style.text, (x, y, size) => {
        ctx.font = `600 ${Math.floor(size / 1.05)}px sans-serif`;
        ctx.fillStyle = style.text;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(icon, x, y);
      });
      return;
    }
    if (b.thumbnail) {
      let image = this.thumbnailImages.get(b.thumbnail);
      if (!image) {
        image = new Image();
        this.thumbnailImages.set(b.thumbnail, image);
        image.onload = () => {
          this.lastContent = "";
        };
        image.src = b.thumbnail;
      }
      if (image.complete && image.naturalWidth) {
        const size = Math.min(b.id.startsWith("library:select:") ? 156 : 116, r.height - 18);
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(r.x + 12, r.y + (r.height - size) / 2, size, size, 12);
        ctx.clip();
        ctx.drawImage(image, r.x + 12, r.y + (r.height - size) / 2, size, size);
        ctx.restore();
        drawVRCardText(
          ctx,
          { ...r, x: r.x + size + 26, width: r.width - size - 40 },
          b.label,
          b.detail,
          VR_UI.label,
          style.text,
          VR_UI.muted,
          "left",
        );
        return;
      }
    }
    if (b.layerInfo) {
      const info = b.layerInfo,
        pad = b.colour ? 36 : 16;
      if (b.colour) {
        roundedVRRect(ctx, r.x + 12, r.y + 12, 12, r.height - 24, 6);
        ctx.fillStyle = b.colour;
        ctx.fill();
      }
      const group = !info.resolution;
      let start = r.x + pad;
      if (group) {
        this.icon("project", start + 20, r.y + r.height / 2, style.text, 38);
        start += 50;
      }
      if (info.children) {
        drawVRText(
          ctx,
          info.collapsed ? "▸" : "▾",
          { x: start, y: r.y + (r.height - 32) / 2, width: 32, height: 32 },
          VR_UI.detail,
          style.text,
          true,
        );
        start += 34;
      }
      drawVRCardText(
        ctx,
        { ...r, x: start, width: r.x + r.width - start - 12 },
        b.label,
        undefined,
        VR_UI.label,
        style.text,
        VR_UI.muted,
        "left",
      );
      return;
    }
    if (b.id.startsWith("hier:drag:")) {
      const x = r.x + r.width / 2,
        y = r.y + r.height / 2;
      ctx.save();
      ctx.strokeStyle = style.text;
      ctx.lineWidth = 5;
      ctx.lineCap = "round";
      ctx.beginPath();
      for (const offset of [-14, 0, 14]) {
        ctx.moveTo(x - 20, y + offset);
        ctx.lineTo(x + 20, y + offset);
      }
      ctx.stroke();
      ctx.restore();
      return;
    }
    if (b.id.startsWith("visible:") || b.id.startsWith("locked:")) {
      const status = b.detail ?? b.label;
      const inherited = status.endsWith("by parent");
      const restricted = status.startsWith("Hidden") || status.startsWith("Locked");
      const colour = restricted ? VR_UI.warning : style.text;
      const x = 0,
        y = 0;
      ctx.save();
      ctx.translate(r.x + r.width / 2, r.y + r.height / 2);
      const scale = 0.78;
      ctx.scale(scale, scale);
      ctx.strokeStyle = colour;
      ctx.lineWidth = 4;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      if (b.inheritedLock) {
        this.inheritedLock(b.inheritedLock, colour, style.fill);
        ctx.restore();
        return;
      }
      if (inherited) {
        // An upward hook points to the parent that controls this state.
        ctx.beginPath();
        ctx.moveTo(-27, -26);
        ctx.lineTo(-38, -26);
        ctx.lineTo(-38, -42);
        ctx.moveTo(-45, -35);
        ctx.lineTo(-38, -42);
        ctx.lineTo(-31, -35);
        ctx.stroke();
      }
      ctx.beginPath();
      if (b.id.startsWith("visible:")) {
        ctx.moveTo(x - 27, y);
        ctx.quadraticCurveTo(x, y - 31, x + 27, y);
        ctx.quadraticCurveTo(x, y + 31, x - 27, y);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(x, y, 8, 0, Math.PI * 2);
        if (restricted) {
          ctx.moveTo(x - 26, y - 24);
          ctx.lineTo(x + 26, y + 24);
        }
      } else {
        roundedVRRect(ctx, x - 21, y - 4, 42, 34, 6);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(x - 13, y - 4);
        ctx.lineTo(x - 13, y - 18);
        if (restricted) {
          ctx.quadraticCurveTo(x - 13, y - 34, x, y - 34);
          ctx.quadraticCurveTo(x + 13, y - 34, x + 13, y - 18);
          ctx.lineTo(x + 13, y - 4);
        } else {
          ctx.quadraticCurveTo(x - 13, y - 34, x + 4, y - 34);
          ctx.quadraticCurveTo(x + 23, y - 34, x + 23, y - 18);
        }
        ctx.moveTo(x, y + 9);
        ctx.lineTo(x, y + 18);
      }
      ctx.stroke();
      ctx.restore();
      return;
    }

    if (b.id.startsWith("paint-swatch:")) {
      const inset = b.selected ? 12 : 6;
      roundedVRRect(ctx, r.x + inset, r.y + inset, r.width - 2 * inset, r.height - 2 * inset, 16);
      ctx.fillStyle = b.colour!;
      ctx.fill();
      return;
    }

    if (b.swatch && b.colour) {
      const cy = r.y + r.height / 2,
        labelHeight = VR_UI.label * 1.05;
      roundedVRRect(ctx, r.x + 20, cy - 44, 88, 88, 18);
      ctx.fillStyle = b.colour;
      ctx.fill();
      ctx.strokeStyle = VR_UI.muted;
      ctx.lineWidth = 2;
      ctx.stroke();
      drawVRText(
        ctx,
        b.label,
        { x: r.x + 124, y: cy - labelHeight / 2, width: r.width - 144, height: labelHeight },
        VR_UI.label,
        style.text,
        true,
        "center",
      );
      return;
    }
    if (b.colour) {
      roundedVRRect(ctx, r.x + 12, r.y + 12, 12, r.height - 24, 6);
      ctx.fillStyle = b.colour;
      ctx.fill();
    }
    if (b.label === "‹" || b.label === "›") {
      const cx = r.x + r.width / 2,
        cy = r.y + r.height / 2;
      const d = b.label === "‹" ? 1 : -1;
      ctx.strokeStyle = style.text;
      ctx.lineWidth = 5;
      ctx.lineCap = ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(cx + 7 * d, cy - 14);
      ctx.lineTo(cx - 7 * d, cy);
      ctx.lineTo(cx + 7 * d, cy + 14);
      ctx.stroke();
      return;
    }
    const actionIcon = actionIcons.get(b.id);
    if (actionIcon && !b.detail) {
      drawVRInlineIconLabel(
        ctx,
        r,
        b.label.replace(/^‹ /, ""),
        style.text,
        (x, y, size) => this.icon(actionIcon, x, y, style.text, size),
        VR_UI.value,
        48,
      );
      return;
    }
    // Navigation chevrons get their own aligned column instead of font-glyph spacing.
    if (b.label.startsWith("‹ ")) {
      const cy = r.y + r.height / 2;
      ctx.save();
      ctx.strokeStyle = style.text;
      ctx.lineWidth = 3.5;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(r.x + 36, cy - 9);
      ctx.lineTo(r.x + 27, cy);
      ctx.lineTo(r.x + 36, cy + 9);
      ctx.stroke();
      ctx.restore();
      drawVRText(
        ctx,
        b.label.slice(2),
        {
          x: r.x + 58,
          y: cy - (VR_UI.label * 1.05) / 2,
          width: r.width - 78,
          height: VR_UI.label * 1.05,
        },
        VR_UI.label,
        style.text,
        true,
      );
      return;
    }
    const pad = b.colour ? 36 : 12;
    const size = ["+", "-"].includes(b.label)
      ? VR_UI.control
      : b.id.startsWith("project:") ||
          b.id === "snap-toggle" ||
          b.id === "ui-scale" ||
          r.width < 180
        ? VR_UI.detail
        : r.width < 300
          ? VR_UI.label
          : VR_UI.value;
    const warning = b.detail?.includes("Exits VR");
    drawVRCardText(
      ctx,
      { ...r, x: r.x + pad, width: r.width - pad - 12 },
      b.label,
      b.detail,
      size,
      style.text,
      warning ? VR_UI.warning : b.disabled ? VR_UI.disabled : VR_UI.muted,
    );
  }
  private referenceTile(
    button: MenuButton,
    { bitmap, flipX }: NonNullable<MenuButton["referenceImage"]>,
    text: string,
    hover: boolean,
  ): void {
    const ctx = this.ctx;
    if (!button.rect) return;
    const { x, y, width, height } = button.rect;
    // In shorter rows the image and caption share the width. In the large
    // tiles keep the subject above the caption, with room for two name lines.
    const wide = height < 300;
    const imageWidth = wide ? width * 0.6 : width;
    const scale = Math.min(imageWidth / bitmap.width, height / bitmap.height);
    const w = scale * bitmap.width,
      h = scale * bitmap.height;
    const left = x + (wide ? width - w : (width - w) / 2);
    const top = y + (wide ? (height - h) / 2 : Math.max(0, (height - h - 104) / 2));
    ctx.fillStyle = VR_UI.panel;
    ctx.fillRect(x, y, width, height);
    ctx.save();
    // Workspace images are decoded upside down for the WebGL texture.
    ctx.translate(left + (flipX ? w : 0), top + h);
    ctx.scale(flipX ? -1 : 1, -1);
    ctx.drawImage(bitmap, 0, 0, w, h);
    ctx.restore();
    const tint = button.selected ? "24,62,56" : hover ? "34,60,69" : "16,29,37";
    const fade = wide
      ? ctx.createLinearGradient(x, y, x + width, y)
      : ctx.createLinearGradient(x, y + height, x, y + height - 202);
    // Start inside the image so its edge cannot cut through the caption.
    const start = wide ? Math.max(0.54, 1 - w / width) : 0.47;
    fade.addColorStop(start, `rgba(${tint},1)`);
    if (!wide) fade.addColorStop(0.6, `rgba(${tint},.92)`);
    fade.addColorStop(wide ? start + (1 - start) * 0.32 : 1, `rgba(${tint},0)`);
    ctx.fillStyle = fade;
    ctx.fillRect(x, y, width, height);
    const caption = wide
      ? { x: x + 22, y: y + (height - 124) / 2, width: 264, height: 124 }
      : { x: x + 24, y: y + height - 142, width: width - 48, height: 120 };
    drawVRCardText(
      ctx,
      caption,
      button.label,
      button.detail,
      VR_UI.label,
      text,
      VR_UI.muted,
      "left",
      wide ? "middle" : "bottom",
    );
  }
  /** The parent sits behind the lock. An inherited lock is disabled, so the fill is fixed. */
  private inheritedLock(kind: "group" | "layer", colour: string, background: string) {
    const c = this.ctx;
    c.fillStyle = colour;
    c.beginPath();
    if (kind === "group") {
      c.moveTo(-38, -29);
      c.quadraticCurveTo(-38, -35, -32, -35);
      c.lineTo(-13, -35);
      c.lineTo(-4, -25);
      c.lineTo(24, -25);
      c.quadraticCurveTo(30, -25, 30, -19);
      c.lineTo(30, 19);
      c.lineTo(-32, 19);
      c.quadraticCurveTo(-38, 19, -38, 13);
      c.closePath();
      c.fill();
    } else {
      c.moveTo(-38, -17);
      c.lineTo(-6, -35);
      c.lineTo(26, -17);
      c.lineTo(-6, 1);
      c.closePath();
      c.fill();
      c.beginPath();
      c.moveTo(-38, -2);
      c.lineTo(-6, 16);
      c.lineTo(24, 0);
      c.lineWidth = 6;
      c.stroke();
    }
    // Separate the shackle from the parent even at the smaller menu size.
    c.beginPath();
    c.moveTo(3, 7);
    c.lineTo(3, -3);
    c.bezierCurveTo(3, -20, 29, -20, 29, -3);
    c.lineTo(29, 7);
    c.strokeStyle = background;
    c.lineWidth = 17;
    c.stroke();
    c.strokeStyle = colour;
    c.lineWidth = 6;
    c.stroke();
    roundedVRRect(c, -5, 6, 42, 32, 6);
    c.strokeStyle = background;
    c.lineWidth = 10;
    c.stroke();
    c.fill();
    c.beginPath();
    c.moveTo(16, 18);
    c.lineTo(16, 26);
    c.lineWidth = 5;
    c.stroke();
  }
  /** All paths share a 60 × 60 view box centred at the origin, including the stroke. */
  private icon(id: string, x: number, y: number, colour: string, size = iconSize): void {
    const c = this.ctx;
    c.save();
    c.translate(x, y);
    c.scale(size / 60, size / 60);
    c.strokeStyle = colour;
    c.fillStyle = colour;
    c.lineWidth = 4;
    c.lineCap = "round";
    c.lineJoin = "round";
    if (drawVRToolIcon(c, id)) {
      c.restore();
      return;
    }
    c.beginPath();
    if (id === "snap") {
      c.moveTo(25, 22);
      c.lineTo(-25, 22);
      c.lineTo(10, -24);
      c.moveTo(0, 22);
      c.arc(-25, 22, 25, 0, -0.92, true);
    } else if (id === "options") {
      for (const y of [-18, 0, 18]) {
        const x = y === 0 ? 11 : -11;
        c.moveTo(-26, y);
        c.lineTo(x - 6, y);
        c.moveTo(x + 6, y);
        c.arc(x, y, 6, 0, Math.PI * 2);
        c.lineTo(26, y);
      }
    } else if (id === "resize") {
      c.moveTo(-22, 22);
      c.lineTo(22, -22);
      for (const d of [-1, 1]) {
        c.moveTo(d * 5, d * -23);
        c.lineTo(d * 23, d * -23);
        c.lineTo(d * 23, d * -5);
      }
    } else if (id === "back") {
      c.lineWidth = 6;
      c.moveTo(8, -16);
      c.lineTo(-8, 0);
      c.lineTo(8, 16);
    } else if (id === "duplicate") {
      c.rect(-7, -7, 29, 29);
      c.moveTo(-22, 7);
      c.lineTo(-22, -22);
      c.lineTo(7, -22);
      c.lineTo(7, -7);
      c.moveTo(-22, 7);
      c.lineTo(-7, 7);
    } else if (id === "pin") {
      c.moveTo(-23, 23);
      c.lineTo(-8, 8);
      c.moveTo(-22, -6);
      c.lineTo(-12, -10);
      c.lineTo(-5, -10);
      c.lineTo(5, -20);
      c.lineTo(3, -25);
      c.lineTo(25, -3);
      c.lineTo(20, -5);
      c.lineTo(10, 5);
      c.lineTo(10, 12);
      c.lineTo(6, 22);
      c.closePath();
    } else if (id === "layers") {
      c.moveTo(-27, -11);
      c.lineTo(0, -26);
      c.lineTo(27, -11);
      c.lineTo(0, 4);
      c.closePath();
      for (const y of [0, 11]) {
        c.moveTo(-27, y);
        c.lineTo(0, y + 15);
        c.lineTo(27, y);
      }
    } else if (id === "world") {
      // Cut a clear margin around the cog without painting over the button state.
      c.save();
      c.rect(-30, -30, 60, 60);
      c.moveTo(32, 12);
      c.arc(12, 12, 20, 0, Math.PI * 2);
      c.clip("evenodd");
      c.beginPath();
      c.arc(-6, -6, 21.5, 0, Math.PI * 2);
      c.moveTo(-6, -27.5);
      c.bezierCurveTo(6, -17, 6, 5, -6, 15.5);
      c.bezierCurveTo(-18, 5, -18, -17, -6, -27.5);
      c.moveTo(-27.5, -6);
      c.lineTo(15.5, -6);
      c.stroke();
      c.restore();
      c.beginPath();
      for (let tooth = 0; tooth < 8; tooth++) {
        const angle = (tooth * Math.PI) / 4;
        c.arc(12, 12, 16, angle - 0.16, angle + 0.16);
        c.arc(12, 12, 11.5, angle + 0.24, angle + Math.PI / 4 - 0.24);
      }
      c.closePath();
      c.moveTo(17, 12);
      c.arc(12, 12, 5, 0, Math.PI * 2);
      c.fill("evenodd");
      c.beginPath();
    } else if (id === "references") {
      c.rect(-26, -20, 52, 40);
      c.moveTo(-21, 13);
      c.lineTo(-8, 0);
      c.lineTo(0, 7);
      c.lineTo(12, -6);
      c.lineTo(22, 5);
      c.moveTo(-7, -9);
      c.arc(-12, -9, 5, 0, Math.PI * 2);
    } else if (id === "build") {
      // A hammer, with its striking face to the right.
      c.moveTo(-26, 18);
      c.lineTo(1, -9);
      c.lineTo(9, -1);
      c.lineTo(-18, 26);
      c.closePath();
      c.moveTo(-13, -24);
      c.lineTo(0, -26);
      c.lineTo(10, -21);
      c.lineTo(26, -5);
      c.lineTo(15, 6);
      c.lineTo(-5, -14);
      c.lineTo(-13, -24);
    } else if (id === "my-shapes") {
      // Three separate silhouettes distinguish saved shapes from a single primitive.
      c.moveTo(0, -26);
      c.lineTo(13, -5);
      c.lineTo(-13, -5);
      c.closePath();
      c.rect(-26, 5, 21, 21);
      c.moveTo(26, 15.5);
      c.arc(15.5, 15.5, 10.5, 0, Math.PI * 2);
    } else if (id === "project") {
      c.moveTo(-27, 18);
      c.lineTo(-27, -18);
      c.lineTo(-8, -18);
      c.lineTo(-2, -10);
      c.lineTo(27, -10);
      c.lineTo(27, 18);
      c.closePath();
    } else if (id === "trash") {
      c.moveTo(-24, -15);
      c.lineTo(24, -15);
      c.moveTo(-8, -15);
      c.lineTo(-8, -23);
      c.lineTo(8, -23);
      c.lineTo(8, -15);
      c.moveTo(-18, -8);
      c.lineTo(-15, 23);
      c.lineTo(15, 23);
      c.lineTo(18, -8);
      for (const x of [-6, 6]) {
        c.moveTo(x, -6);
        c.lineTo(x, 14);
      }
    } else if (id === "edit-spline") {
      c.moveTo(-24, 12);
      c.bezierCurveTo(-15, -24, 8, 24, 24, -12);
      for (const p of [
        [-24, 12],
        [0, 0],
        [24, -12],
      ]) {
        c.moveTo(p[0] + 5, p[1]);
        c.arc(p[0], p[1], 5, 0, Math.PI * 2);
      }
    } else if (id === "pinch" || id === "crease") {
      c.moveTo(-25, -14);
      c.lineTo(-8, 0);
      c.lineTo(-25, 14);
      c.moveTo(25, -14);
      c.lineTo(8, 0);
      c.lineTo(25, 14);
      if (id === "crease") {
        c.moveTo(0, -20);
        c.lineTo(0, 17);
        c.lineTo(-6, 10);
        c.moveTo(0, 17);
        c.lineTo(6, 10);
      }
    } else {
      c.moveTo(-24, 14);
      c.lineTo(24, 14);
      c.moveTo(-16, -14);
      c.lineTo(16, id === "scrape" ? -2 : -14);
      c.moveTo(0, -8);
      c.lineTo(0, 7);
    }
    c.stroke();
    c.restore();
  }
  dispose(): void {
    this.stop();
    this.cursor.geometry.dispose();
    this.cursor.material.dispose();
    this.cursorGlow.geometry.dispose();
    this.cursorGlow.material.dispose();
    this.dragRing.geometry.dispose();
    this.dragRing.material.dispose();
    this.layout.dispose();
    this.texture.dispose();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
