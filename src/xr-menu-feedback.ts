import { Color, type MeshBasicMaterial, Vector4 } from "three";
import { MENU_SIZE, type MenuButton, type MenuRect } from "./xr-menu-model";
import { VR_UI } from "./xr-ui-style";

const durationMs = 145;
const wheelAlpha = 0.86;
const wheelColour = new Color("#111c23");
export const wheelIdle = `#${wheelColour.getHexString()}${Math.round(wheelAlpha * 255).toString(16)}`;
const cardColour = new Color(VR_UI.card);
const selectionColour = new Color(VR_UI.selected);
export type MenuFeedbackOptions = {
  /** The web preview displays the 2D canvas directly, without a WebGL render pass. */
  canvasFeedback?: boolean;
  instant?: () => boolean;
};

/** One stationary origin, one clock, no queue or exit animation. Input never waits on this. */
export class XRMenuFeedback {
  private readonly reduced = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)");
  private readonly bounds = new Vector4();
  // Centre, outer radius and feather width, in logical menu coordinates.
  private readonly wave = new Vector4();
  private readonly idle = new Vector4();
  private extent = 0;
  private started = 0;
  private lastTime = 0;
  target?: MenuButton;
  constructor(
    material: MeshBasicMaterial,
    private readonly options: MenuFeedbackOptions,
  ) {
    if (options.canvasFeedback) return;
    // The normal texture already contains the final outline, fill, text and icons.
    // Reveal just the flat hover colour, without uploading a 2048² texture per frame.
    material.onBeforeCompile = (shader) => {
      shader.uniforms.menuWave = { value: this.wave };
      shader.uniforms.menuBounds = { value: this.bounds };
      shader.uniforms.menuIdle = { value: this.idle };
      shader.uniforms.menuHover = { value: new Color(VR_UI.hover) };
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
          uniform vec4 menuWave, menuBounds, menuIdle;
          uniform vec3 menuHover;`,
        )
        .replace(
          "#include <map_fragment>",
          `#include <map_fragment>
          if (menuWave.w > 0.0) {
            vec2 p = vec2(vMapUv.x, 1.0 - vMapUv.y) * ${MENU_SIZE}.0;
            if (all(greaterThanEqual(p, menuBounds.xy)) && all(lessThanEqual(p, menuBounds.zw))) {
              float mask = 1.0 - smoothstep(0.003, 0.018, distance(diffuseColor.rgb, menuHover));
              float fade = smoothstep(menuWave.z - menuWave.w, menuWave.z, distance(p, menuWave.xy));
              diffuseColor = mix(diffuseColor, menuIdle, mask * fade);
            }
          }`,
        );
    };
    material.customProgramCacheKey = () => "pliant-menu-fill-v1";
  }
  get animating(): boolean {
    return this.wave.w > 0;
  }
  private get instant(): boolean {
    return !!(this.reduced?.matches || this.options.instant?.());
  }
  clear(): void {
    this.target = undefined;
    this.wave.w = 0;
  }
  aim(button: MenuButton, rect: MenuRect, time: number): void {
    // Keep photos, colour samples and dimmed states true to their content.
    if (
      button.disabled ||
      button.muted ||
      button.referenceImage ||
      button.thumbnail ||
      button.swatch ||
      button.id.startsWith("paint-swatch:")
    ) {
      this.clear();
      return;
    }
    const same = this.target?.id === button.id;
    this.target = button;
    if (this.instant || !Number.isFinite(time)) {
      this.wave.w = 0;
      return;
    }
    if (same && !this.animating) return;
    if (!same) this.started = time;
    const { x, width } = rect;
    const clip = button.clip;
    const y = clip ? Math.max(rect.y, clip.y) : rect.y;
    const bottom = clip
      ? Math.min(rect.y + rect.height, clip.y + clip.height)
      : rect.y + rect.height;
    const height = bottom - y;
    const radial = button.sector !== undefined;
    const cy = height * (radial ? 0.32 : 0.5);
    this.extent = Math.hypot(width / 2, height - cy);
    this.bounds.set(x, y, x + width, bottom);
    this.wave.set(x + width / 2, y + cy, 0, this.extent * 0.32);
    const transparent = radial && !button.selected;
    const base = transparent ? wheelColour : button.selected ? selectionColour : cardColour;
    this.idle.set(base.r, base.g, base.b, transparent ? wheelAlpha : 1);
    this.step(time);
  }
  private step(time: number): void {
    this.lastTime = time;
    const t = (time - this.started) / durationMs;
    if (!(t >= 0 && t < 1) || this.instant) {
      this.wave.w = 0;
      return;
    }
    this.wave.z = (this.extent + this.wave.w) * (1 - (1 - t) ** 3);
  }
  advance(time: number): boolean {
    if (!this.animating || (time === this.lastTime && !this.instant)) return false;
    this.step(time);
    return true;
  }
  /** Draw the same spread behind the foreground when the canvas itself is the display. */
  fill(ctx: CanvasRenderingContext2D, button: MenuButton, final: string): string | CanvasGradient {
    if (!this.options.canvasFeedback || button !== this.target || !this.animating) return final;
    const { x, y, z: radius, w: feather } = this.wave;
    const base = button.selected
      ? VR_UI.selected
      : button.sector !== undefined
        ? wheelIdle
        : VR_UI.card;
    if (!radius) return base;
    const gradient = ctx.createRadialGradient(x, y, Math.max(0, radius - feather), x, y, radius);
    if (!gradient) return final;
    gradient.addColorStop(0, final);
    gradient.addColorStop(1, base);
    return gradient;
  }
}
