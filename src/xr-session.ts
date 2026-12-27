export type XREnvironment = "studio" | "passthrough";
export const environmentMode = (environment: XREnvironment): XRSessionMode =>
  environment === "passthrough" ? "immersive-ar" : "immersive-vr";
export type XRAvailability = { supported: boolean; reason: string };
export async function detectXR(
  secure: boolean,
  xr?: Pick<XRSystem, "isSessionSupported">,
  environment: XREnvironment = "studio",
): Promise<XRAvailability> {
  if (!secure)
    return {
      supported: false,
      reason:
        "WebXR needs a secure origin: trusted HTTPS, or localhost on the PC running this browser (Quest: use ADB reverse). HTTP .local/LAN addresses are desktop-only.",
    };
  if (!xr)
    return {
      supported: false,
      reason:
        environment === "passthrough"
          ? "This browser does not offer WebXR. Open the site directly in an AR-compatible browser."
          : "I can't find any connected XR headset. Visit this in one to see and edit in it!",
    };
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    // One stalled runtime must not keep the other environment disabled.
    const supported = await Promise.race([
      xr.isSessionSupported(environmentMode(environment)),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error("The browser did not respond in time")), 5000);
      }),
    ]);
    if (environment === "passthrough")
      return {
        supported,
        reason: supported
          ? "Passthrough available. Enter Passthrough from a user click."
          : "Passthrough unavailable: this browser/runtime does not support immersive-ar. Studio and desktop remain available.",
      };
    return {
      supported,
      reason: supported
        ? "Immersive VR available. Enter from a user click."
        : "I can't find any connected XR headset. Visit this in one to see and edit in it!",
    };
  } catch (error) {
    return {
      supported: false,
      reason: `${environment === "passthrough" ? "AR" : "VR"} capability check failed: ${error instanceof Error ? error.message : String(error)}. Check browser permissions and runtime support.`,
    };
  } finally {
    clearTimeout(timeout);
  }
}
export type XRSessionState =
  | "checking"
  | "unavailable"
  | "ready"
  | "requesting"
  | "presenting"
  | "ending";
export type XRSessionHooks = {
  screenOverlay?: HTMLElement;
  arFailed?: () => void;
  prepare: () => void;
  restore: () => void;
  changed: () => void;
};
/** A runtime can revoke individual resources before dispatching the end event.
 * Give every owner a chance to release its state before reporting a failure. */
export function releaseXRResources(...steps: (() => void)[]): void {
  const failures: unknown[] = [];
  for (const release of steps) {
    try {
      release();
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length) throw new AggregateError(failures, "XR cleanup was interrupted");
}

/** User gesture requests a session immediately; scene hooks never own sculpture data. */
export class XRSessionController {
  environment: XREnvironment = "studio";
  activeEnvironment: XREnvironment | null = null;
  availability: Record<XREnvironment, XRAvailability> = {
    studio: { supported: false, reason: "Checking Studio…" },
    passthrough: { supported: false, reason: "Checking Passthrough…" },
  };
  state: XRSessionState = "checking";
  reason = "Checking immersive VR support…";
  session: XRSession | null = null;
  private xr: XRSystem | undefined;
  private prepared = false;
  private disposed = false;
  private probe = 0;
  constructor(
    private readonly manager: { setSession: (session: XRSession) => Promise<void> },
    private readonly hooks: XRSessionHooks,
  ) {}
  get blocking(): boolean {
    return this.state === "requesting" || this.state === "presenting" || this.state === "ending";
  }
  async check(secure: boolean, xr?: XRSystem): Promise<void> {
    if (this.blocking || this.disposed) return;
    const probe = ++this.probe;
    const [studio, passthrough] = await Promise.all([
      detectXR(secure, xr),
      detectXR(secure, xr, "passthrough"),
    ]);
    if (this.disposed || this.blocking || probe !== this.probe) return;
    this.xr = xr;
    this.availability = { studio, passthrough };
    // Phones often support immersive-ar alone. Keep an existing choice if it still works.
    if (!this.availability[this.environment].supported) {
      if (passthrough.supported) this.environment = "passthrough";
      else if (studio.supported) this.environment = "studio";
    }
    const result = this.availability[this.environment];
    this.state = result.supported ? "ready" : "unavailable";
    this.reason = result.reason;
    this.hooks.changed();
  }
  /** Selection never requests a session after awaiting exit: the next Enter click is a fresh gesture. */
  async select(environment: XREnvironment): Promise<void> {
    if (
      this.disposed ||
      this.state === "checking" ||
      this.state === "requesting" ||
      this.state === "ending" ||
      !this.availability[environment]?.supported
    )
      return;
    this.environment = environment;
    if (this.session) {
      await this.exit();
      return;
    }
    this.state = "ready";
    this.reason = this.availability[environment].reason;
    this.hooks.changed();
  }
  async enter(): Promise<void> {
    if (this.state !== "ready" || !this.xr || this.disposed) return;
    this.probe++;
    this.state = "requesting";
    this.reason = `Requesting ${this.environment}…`;
    this.hooks.changed();
    let session: XRSession | undefined;
    try {
      // requestSession must stay directly in the trusted click path, before any await/preparation.
      const options: XRSessionInit = { optionalFeatures: ["local-floor"] };
      if (this.environment === "passthrough") {
        options.optionalFeatures = ["local-floor", "depth-sensing"];
        options.depthSensing = {
          usagePreference: ["cpu-optimized"],
          dataFormatPreference: ["luminance-alpha", "float32"],
          matchDepthView: true,
        };
        if (this.hooks.screenOverlay) {
          options.optionalFeatures.push("dom-overlay", "hit-test", "anchors", "light-estimation");
          options.domOverlay = { root: this.hooks.screenOverlay };
        }
      }
      const request = this.xr.requestSession(environmentMode(this.environment), options);
      session = await request;
      if (this.disposed) {
        try {
          await session.end();
        } finally {
          this.state = "ready";
          this.reason = "VR request cancelled. Desktop retained.";
          this.hooks.changed();
        }
        return;
      }
      this.session = session;
      this.activeEnvironment = this.environment;
      const active = session;
      session.addEventListener("end", () => queueMicrotask(() => this.finish(active)), {
        once: true,
      });
      if (this.activeEnvironment === "passthrough" && session.environmentBlendMode === "opaque")
        throw new Error("Runtime returned opaque AR; real-world passthrough is unavailable");
      this.prepared = true;
      this.hooks.prepare();
      await this.manager.setSession(session);
      if (this.session !== session) return;
      this.state = "presenting";
      this.reason =
        session.domOverlayState?.type === "screen"
          ? "Passthrough active · tap a layer to select it, drag to rotate or pinch to zoom."
          : `${this.activeEnvironment === "passthrough" ? "Passthrough" : "Studio"} active · use headset controls to exit, then select an environment and click Enter.`;
      this.hooks.changed();
    } catch (error) {
      if (session) {
        try {
          await session.end();
        } catch {
          /* Restore the app even if setup never completed. */
        }
        this.finish(session);
      } else {
        this.state = "ready";
        this.hooks.changed();
      }
      this.reason = `Could not enter ${this.environment}: ${error instanceof Error ? error.message : String(error)}. Desktop sculpture kept; retry with a fresh Enter click.`;
      this.hooks.changed();
      if (!this.disposed && this.environment === "passthrough") this.hooks.arFailed?.();
    }
  }
  async exit(): Promise<void> {
    const session = this.session;
    if (!session || this.state === "ending") return;
    this.state = "ending";
    this.reason = "Exiting VR…";
    this.hooks.changed();
    try {
      await session.end();
      this.finish(session);
    } catch (error) {
      if (this.session === session) {
        this.state = "presenting";
        this.reason = `Exit request failed: ${error instanceof Error ? error.message : String(error)}. Use headset system controls to exit.`;
        this.hooks.changed();
      }
    }
  }
  private finish(session: XRSession): void {
    if (this.session !== session) return;
    this.session = null;
    this.activeEnvironment = null;
    try {
      if (this.prepared) {
        this.prepared = false;
        this.hooks.restore();
      }
      this.reason = `Desktop restored. Project retained. Select an environment, then click Enter ${this.environment === "passthrough" ? "Passthrough" : "Studio"}. Workspace will refit to your new tracked view.`;
    } catch (error) {
      console.warn("XR cleanup was interrupted", error);
      this.reason = "XR closed unexpectedly. Save your project before trying again.";
    } finally {
      this.state = "ready";
      this.hooks.changed();
    }
  }
  async dispose(): Promise<void> {
    this.disposed = true;
    await this.exit();
  }
}
export class XRFrameStats {
  private last: number | null = null;
  private readonly spikeFlags = new Uint8Array(120);
  recentSpikes = 0;
  private readonly intervals = new Float64Array(120);
  private count = 0;
  private head = 0;
  private sum = 0;
  frames = 0;
  cpuMs = 0;
  latestMs = 0;
  spikes = 0;
  reset(): void {
    this.last = null;
    this.count = this.head = this.sum = 0;
    this.frames = 0;
    this.cpuMs = this.latestMs = this.spikes = this.recentSpikes = 0;
    this.spikeFlags.fill(0);
  }
  frame(time: number, cpuMs = this.cpuMs): void {
    if (!Number.isFinite(time) || (this.last !== null && time <= this.last)) return;
    if (this.last !== null) {
      const interval = time - this.last;
      if (interval > 0) {
        const baseline = this.averageMs;
        const spike = this.count >= 6 && interval > Math.max(baseline * 2, baseline + 8);
        if (spike) this.spikes++;
        this.recentSpikes -= this.spikeFlags[this.head];
        this.spikeFlags[this.head] = spike ? 1 : 0;
        this.recentSpikes += this.spikeFlags[this.head];
        this.latestMs = interval;
        if (this.count === 120) this.sum -= this.intervals[this.head];
        else this.count++;
        this.intervals[this.head] = interval;
        this.sum += interval;
        this.head = (this.head + 1) % 120;
      }
    }
    this.last = time;
    this.frames++;
    this.cpuMs = cpuMs;
  }
  pause(): void {
    this.last = null;
  }
  get sampleCount(): number {
    return this.count;
  }
  get medianMs(): number {
    const a = this.intervals.slice(0, this.count).sort();
    return this.count ? a[Math.ceil(this.count * 0.5) - 1] : 0;
  }
  get p99Ms(): number | null {
    const a = this.intervals.slice(0, this.count).sort();
    return this.count >= 100 ? a[Math.ceil(this.count * 0.99) - 1] : null;
  }
  get averageMs(): number {
    return this.count ? this.sum / this.count : 0;
  }
  get fps(): number {
    return this.averageMs ? 1000 / this.averageMs : 0;
  }
  get maxMs(): number {
    let max = 0;
    for (let i = 0; i < this.count; i++) max = Math.max(max, this.intervals[i]);
    return max;
  }
  get p95Ms(): number {
    const sorted = this.intervals.slice(0, this.count).sort();
    return this.count ? sorted[Math.ceil(this.count * 0.95) - 1] : 0;
  }
}
