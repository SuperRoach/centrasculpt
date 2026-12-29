import { GridHelper, Vector3 } from "three";
import type { BooleanComposite } from "./compositor";

export function previewProcessing(preview: BooleanComposite) {
  return !preview.failed && (preview.interactionActive || preview.pending || preview.busy);
}

/** Tint the existing desktop lines only. Each line spans the entire grid, so
 * interpolate its position and measure distance per fragment, not per vertex. */
export class BooleanGrid extends GridHelper {
  // Centre intensity, wave radius in grid units, wave intensity.
  private readonly pulse = new Vector3();
  private owner?: BooleanComposite;
  private processing = false;
  private draftReady = false;
  private started = 0;
  private wave = -Infinity;

  constructor() {
    super(8, 40, 0xc9cdc2, 0xdaddd3);
    this.material.onBeforeCompile = (shader) => {
      shader.uniforms.gridPulse = { value: this.pulse };
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec2 gridPoint;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\ngridPoint = position.xz;");
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          "#include <common>\nvarying vec2 gridPoint; uniform vec3 gridPulse;",
        )
        .replace(
          "#include <color_fragment>",
          `#include <color_fragment>
          if (gridPulse.x > 0.0 || gridPulse.z > 0.0) {
            float radius = length(gridPoint);
            float glow = gridPulse.x * (1.0 - smoothstep(0.0, 3.5, radius));
            float distanceBehind = gridPulse.y - radius;
            float crest = smoothstep(-0.42, 0.0, distanceBehind)
                        * (1.0 - smoothstep(0.0, 1.55, distanceBehind));
            float wave = gridPulse.z * crest;
            vec3 green = vec3(0.012, 0.57 + 0.35 * wave, 0.16);
            diffuseColor.rgb = mix(diffuseColor.rgb, green, max(glow, wave));
          }`,
        );
    };
  }

  sync(preview: BooleanComposite | undefined, now: number, reducedMotion: boolean) {
    if (!preview && !this.owner) return;
    if (this.owner !== preview || preview?.failed || reducedMotion) {
      this.owner = preview;
      this.processing = this.draftReady = false;
      this.wave = -Infinity;
      this.pulse.set(0, 0, 0);
    }
    if (!preview || preview.failed) return;
    const processing = previewProcessing(preview);
    if (reducedMotion) {
      this.pulse.x = processing ? 0.45 : 0;
      return;
    }
    if (processing && !this.processing) this.started = now;
    // A new drag can interrupt refinement without ever leaving the busy state.
    if (preview.interactionActive || (processing && !this.processing)) this.wave = -Infinity;
    // A coarse draft can appear while the final pass is still pending.
    // Let closely spaced results share one wave instead of flashing twice.
    if (this.processing && preview.stats && !preview.interactionActive) {
      if (preview.draftReady && !this.draftReady) this.wave = now;
      if (!processing && now - this.wave > 650) this.wave = now;
    }
    this.processing = processing;
    this.draftReady = preview.draftReady;

    const t = Math.min(1, (now - this.wave) / 1250);
    const breath = processing
      ? 0.53 + 0.29 * Math.sin((now - this.started) * 0.005)
      : Math.max(0, 0.75 - 3 * t);
    // Ease out to the corners of the 8-unit grid, fading the trailing edge.
    this.pulse.set(breath, 5.66 * t * (1.6 - 0.6 * t), (1 - t * t) * (processing ? 0.85 : 1));
  }
}
