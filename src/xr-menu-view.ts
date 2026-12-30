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
import type { XRMenuRequest } from "./xr-support-shortcuts";
import {
  drawVRCardText,
  drawVRIconLabel,
  drawVRInlineIconLabel,
  drawVRText,
  paintVRPanel,
  roundedVRRect,
  VR_UI,
  VR_UI_SCALES,
  vrControlStyle,
} from "./xr-ui-style";
export const MENU_TEXTURE_SIZE = 2048;
const iconSize = 50;
const wheelCard = { width: 156, height: 118 };
function sectorCard(sector: number) {
  const angle = -Math.PI / 2 + (sector * Math.PI * 2) / VR_WHEEL_TOOLS.length;
  return {
    ...wheelCard,
    x: WHEEL.x + Math.cos(angle) * WHEEL.labelRadius - wheelCard.width / 2,
    y: WHEEL.y + Math.sin(angle) * WHEEL.labelRadius - wheelCard.height / 2,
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
  update(
    request: XRMenuRequest | null,
    tool: XRControllerState | undefined,
    pose: Matrix4 | undefined,
    time: number,
    active: boolean,
  ): number | null;
  close(): void;
}
export class XRMenuView implements XRMenuInteraction {
  readonly cursor = new Mesh(
    new CircleGeometry(0.006, 24),
    new MeshBasicMaterial({
      color: "#ffffff",
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  private readonly cursorGlow = new Mesh(
    new CircleGeometry(0.009, 24),
    new MeshBasicMaterial({
      color: "#9df7da",
      transparent: true,
      opacity: 0.25,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  readonly dragRing = new Mesh(
    new RingGeometry(0.007, 0.0085, 24),
    new MeshBasicMaterial({
      color: "#ffffff",
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  readonly mesh: Mesh<PlaneGeometry, MeshBasicMaterial>;
  readonly canvas: HTMLCanvasElement;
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
        transparent: true,
        toneMapped: false,
        depthTest: false,
        depthWrite: false,
      }),
    );
    this.mesh.name = "VR tools / layers / contextual options";
    this.feedback = new XRMenuFeedback(this.mesh.material, options);
    this.mesh.renderOrder = 1000;
    this.mesh.visible = false;
    // Start the foreground depth layer after the menu, once per rendered XR eye.
    // Controllers retain depth testing so their buttons/body correctly occlude each other.
    this.mesh.onAfterRender = (renderer) => {
      renderer.state.buffers.depth.setMask(true);
      renderer.clearDepth();
    };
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
        const r = sectorCard(button.sector);
        ctx.clearRect(r.x - 4, r.y - 4, r.width + 8, r.height + 8);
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
      const hit = this.raycaster.intersectObject(this.mesh, false)[0];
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
        this.cursor.position.set((hit.uv.x - 0.5) * 0.72, (hit.uv.y - 0.5) * 0.72, 0.002);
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
      if (!opened && this.ready && tool.buttons.trigger.justPressed) {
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
    // Keep the wheel header above the shortcuts without covering a radial hit target.
    const headerOffset = wheel ? -16 : 0;
    if (wheel) {
      roundedVRRect(ctx, 24, 24 + headerOffset, 798, 106);
      ctx.fillStyle = "rgba(16,26,32,0.88)";
      ctx.fill();
    }
    // Keep the workflow status, warnings and hover details on their own line below.
    const hand = this.openingHand;
    drawVRText(
      ctx,
      content.title,
      { x: 40, y: 32 + headerOffset, width: hand ? 332 : 776, height: 56 },
      VR_UI.heading,
      VR_UI.text,
      true,
    );
    const hovered = content.buttons.find((b) => b.id === this.model.hover);
    const bounds = hovered?.sector !== undefined ? sectorCard(hovered.sector) : hovered?.rect;
    if (hovered && bounds && !this.model.palette.dragged && !this.slider)
      this.feedback.aim(hovered, bounds, time);
    else this.feedback.clear();
    const notice = this.model.feedback || this.model.world.projectActionError;
    const hint = this.model.palette.dragged
      ? content.footer
      : notice === "Unavailable"
        ? hovered?.disabledReason || notice
        : notice || aimHint(hovered);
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
      const card = sectorCard(b.sector);
      roundedVRRect(ctx, card.x, card.y, card.width, card.height, 20);
      ctx.fillStyle = b.disabled
        ? "rgba(25,34,40,.76)"
        : hover || b.selected
          ? this.feedback.fill(ctx, b, style.fill)
          : wheelIdle;
      ctx.fill();
      if (hover || b.selected) {
        ctx.strokeStyle = style.stroke;
        ctx.lineWidth = style.lineWidth;
        ctx.stroke();
      }
      const label =
        b.id === "tool:stamp"
          ? "Stamp"
          : b.id === "tool:transform"
            ? "Transform"
            : b.id === "tool:edit-spline"
              ? "Edit Spline"
              : b.id === "tool:move"
                ? "Move"
                : b.label;
      drawVRIconLabel(ctx, card, label, VR_UI.radial, style.text, iconSize, (cx, cy, size) =>
        this.icon(b.id.slice(5), cx, cy, style.text, size),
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
    const layerActionIcon =
      b.id === "hier:duplicate" ? "duplicate" : b.id === "hier:delete-layer" ? "trash" : null;
    if (layerActionIcon && !b.detail) {
      drawVRInlineIconLabel(
        ctx,
        r,
        b.label,
        style.text,
        (x, y, size) => this.icon(layerActionIcon, x, y, style.text, size),
        VR_UI.value,
        48,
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
    c.beginPath();
    if (id === "duplicate") {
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
    } else if (id === "clay" || id === "inflate") {
      c.arc(0, 0, 14, 0, Math.PI * 2);
      c.moveTo(-7, 0);
      c.lineTo(7, 0);
      if (id === "clay") {
        c.moveTo(0, -7);
        c.lineTo(0, 7);
      } else {
        c.moveTo(-20, 0);
        c.lineTo(-26, 0);
        c.moveTo(20, 0);
        c.lineTo(26, 0);
      }
    } else if (id === "paint") {
      c.moveTo(-6, 6);
      c.lineTo(12, -22);
      c.quadraticCurveTo(18, -28, 23, -22);
      c.quadraticCurveTo(27, -18, 21, -12);
      c.lineTo(0, 12);
      c.closePath();
      c.moveTo(-7, 8);
      c.bezierCurveTo(-23, 7, -12, 23, -27, 25);
      c.bezierCurveTo(-10, 31, 5, 23, 0, 13);
      c.closePath();
    } else if (id === "mask") {
      // A half-shaded shield communicates painted protection at headset scale.
      c.moveTo(0, -26);
      c.lineTo(-21, -20);
      c.lineTo(-21, -2);
      c.bezierCurveTo(-21, 12, -9, 21, 0, 26);
      c.closePath();
      c.save();
      c.globalAlpha = 0.32;
      c.fill();
      c.restore();
      c.beginPath();
      c.moveTo(0, -26);
      c.lineTo(21, -20);
      c.lineTo(21, -2);
      c.bezierCurveTo(21, 12, 9, 21, 0, 26);
      c.bezierCurveTo(-9, 21, -21, 12, -21, -2);
      c.lineTo(-21, -20);
      c.closePath();
      c.moveTo(0, -23);
      c.lineTo(0, 21);
    } else if (id === "cut") {
      c.moveTo(-24, -16);
      c.lineTo(-6, -16);
      c.lineTo(-6, 16);
      c.lineTo(-24, 16);
      c.closePath();
      c.moveTo(6, -16);
      c.lineTo(24, -16);
      c.lineTo(24, 16);
      c.lineTo(6, 16);
      c.closePath();
      c.moveTo(0, -27);
      c.lineTo(0, 27);
    } else if (id === "smooth") {
      c.moveTo(-24, 5);
      c.bezierCurveTo(-12, -22, 5, 22, 24, -5);
    } else if (id === "tube") {
      for (const y of [-5, 5]) {
        c.moveTo(-24, y + 12);
        c.bezierCurveTo(-15, y - 24, 15, y + 24, 24, y - 12);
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
    } else if (id === "stamp") {
      c.rect(-15, -12, 30, 26);
      c.moveTo(-22, 21);
      c.lineTo(22, 21);
      c.moveTo(0, -12);
      c.lineTo(0, -21);
    } else if (id === "move") {
      // A local patch pulled upward: deformation, distinct from whole-layer arrows.
      c.moveTo(-26, 17);
      c.bezierCurveTo(-12, 17, -12, -3, 0, -3);
      c.bezierCurveTo(12, -3, 12, 17, 26, 17);
      c.moveTo(-25, 23);
      c.bezierCurveTo(-8, 23, -7, 7, 0, 7);
      c.bezierCurveTo(7, 7, 8, 23, 25, 23);
      c.moveTo(0, -8);
      c.lineTo(0, -23);
      c.moveTo(-7, -16);
      c.lineTo(0, -23);
      c.lineTo(7, -16);
    } else if (id === "transform") {
      c.rect(-6, -6, 12, 12);
      for (const a of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) {
        const dx = Math.cos(a),
          dy = Math.sin(a);
        c.moveTo(dx * 9, dy * 9);
        c.lineTo(dx * 24, dy * 24);
        c.moveTo(dx * 17 - dy * 6, dy * 17 + dx * 6);
        c.lineTo(dx * 24, dy * 24);
        c.lineTo(dx * 17 + dy * 6, dy * 17 - dx * 6);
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
    this.texture.dispose();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
