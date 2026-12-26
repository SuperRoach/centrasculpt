import { Plane, type Ray, Vector3 } from "three";
import { CameraBudget } from "./camera-budget";
import { CameraControls } from "./camera-controls";
import { CameraForeground } from "./camera-foreground";
import { CameraHands } from "./camera-hands";
import { CameraLighting } from "./camera-lighting";
import { CameraMarker, markerSvg } from "./camera-marker";
import { CameraPeople } from "./camera-people";
import { type CameraFrame, type CameraTracking, focalPixels } from "./camera-perspective";
import { CameraPoseDriver } from "./camera-pose";
import { CameraMask, cameraCrop } from "./camera-presentation";
import { forgetSpot, readSpot, saveSpot } from "./camera-spot";
import { CameraTracker } from "./camera-tracker";
import type { XRSceneRig } from "./xr-scene";
import type { XRScreenInput } from "./xr-screen-input";

type Tracking = "off" | "searching" | "tracked" | "lost";
type MaskState = "off" | "loading" | "active" | "paused" | "error";
const trackingLabel = { off: "Off", searching: "Searching", tracked: "On", lost: "Lost" };
const maskLabel = {
  off: "Off",
  loading: "Loading…",
  active: "On",
  paused: "Paused",
  error: "Retry",
};

function state(worker: CameraPeople, mask?: Uint8Array): MaskState {
  if (worker.failed) return "error";
  if (!worker.enabled) return "off";
  if (mask) return "active";
  return worker.waiting ? "loading" : "paused";
}

function downloadMarker() {
  const url = URL.createObjectURL(new Blob([markerSvg()], { type: "image/svg+xml" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "Pliant-80mm.svg";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

/** One lifetime per camera stream. Only Save spot writes a reference image. */
export class CameraEffects {
  private readonly ui = new CameraControls();
  private readonly canvas = document.createElement("canvas");
  private context?: CanvasRenderingContext2D;
  private still?: HTMLCanvasElement;
  private frozenFrame?: ImageData;
  private readonly tracker = new CameraTracker();
  private readonly card = new CameraMarker();
  private readonly foreground = new CameraForeground();
  private readonly people = new CameraPeople();
  private readonly depth = new CameraPeople("depth");
  private readonly driver: CameraPoseDriver;
  private readonly hands: CameraHands;
  readonly lighting: CameraLighting;
  private readonly budget = new CameraBudget();
  private mask?: CameraMask;
  private motion?: Uint8Array;
  private track: Tracking = "off";
  private maskState: MaskState = "off";
  private depthState: MaskState = "off";
  private lastSample = -Infinity;
  private lastPose = -Infinity;
  private lastPeople = -Infinity;
  private lastDepth = -Infinity;
  private lastHands = -Infinity;
  private lastLight = -Infinity;
  private source = "";
  private lastVideoTime = -1;
  private failed = false;
  private pose?: CameraTracking;
  private reference?: CameraFrame;
  private returning?: NonNullable<ReturnType<typeof readSpot>>;
  // A first tap positions the clay in the image, even on a featureless view.
  // Tracking stays opt-in and uses the same reference plane once enabled.
  private placing = true;
  private weak = false;
  private actual?: number;
  private status = "";
  private saved = !!readSpot();
  constructor(
    private readonly screen: XRScreenInput,
    private readonly rig: XRSceneRig,
    private readonly video: HTMLVideoElement,
  ) {
    this.lighting = new CameraLighting(rig);
    this.hands = new CameraHands(rig);
    this.driver = new CameraPoseDriver(rig.camera, () => this.sync());
    screen.settingsPanel.append(this.ui.panel);
    screen.root.append(this.ui.message);
    this.ui.range.oninput = () => this.refreshMask(performance.now());
    this.sync();
  }
  get paused() {
    // Block edits on the first missed sample, even before showing a warning.
    return (
      !this.still &&
      this.track !== "off" &&
      (this.track !== "tracked" || this.lastSample > this.lastPose)
    );
  }
  covers(u: number, v: number) {
    return this.mask?.covers(u, v) ?? false;
  }
  cancelPlacement() {
    if (this.placing) {
      this.placing = false;
      this.sync();
    }
  }
  tap(ray: Ray) {
    if (!this.placing) return false;
    if (this.paused) return true;
    const point = ray.intersectPlane(new Plane(new Vector3(0, 0, 1), 0.95), new Vector3());
    if (point && point.length() < 10) {
      this.place(point);
      this.cancelPlacement();
    }
    return true;
  }
  private place(point: Vector3, scale?: number) {
    const root = this.rig.workspaceRoot;
    if (scale !== undefined) root.scale.setScalar(scale);
    root.position.add(point.sub(root.localToWorld(this.rig.turntable.centre.clone())));
    root.updateWorldMatrix(true, true);
  }
  private freeze() {
    if (this.still) {
      this.resume();
      this.lastVideoTime = -1;
      this.lastPose = -Infinity;
      this.people.invalidate();
      this.depth.invalidate();
      this.refreshMask(performance.now());
      return;
    }
    if (this.video.readyState < 2 || this.paused) return;
    const still = document.createElement("canvas");
    still.className = "camera-still";
    still.width = this.video.videoWidth;
    still.height = this.video.videoHeight;
    const ctx = still.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(this.video, 0, 0);
    // The last inference may be older than this still. Analyse exactly this
    // captured frame once, including when an earlier request is in flight.
    const image = this.sample(this.screen.root.clientWidth, this.screen.root.clientHeight, still);
    this.people.invalidate();
    this.depth.invalidate();
    this.lastSample = performance.now();
    if (this.track !== "off") {
      this.trackFrame(image, this.lastSample);
      if (this.paused) {
        this.track = "lost";
        this.sync();
        return;
      }
    }
    this.screen.root.append(still);
    this.still = still;
    this.frozenFrame = image;
    this.refreshMask(this.lastSample);
    this.hands.invalidate();
    this.screen.closeSettings();
  }
  private resume() {
    this.still?.remove();
    this.still = undefined;
    this.frozenFrame = undefined;
  }

  toggle(name: string) {
    this.failed = false;
    this.ui.spot.textContent = "";
    const worker =
      name === "occlusion"
        ? this.people
        : name === "depth"
          ? this.depth
          : name === "hands"
            ? this.hands
            : undefined;
    if (worker) {
      this.placing = false;
      if (worker.enabled) worker.stop();
      else worker.start();
      if (!this.people.enabled) this.motion = undefined;
      this.refreshMask(performance.now());
    } else if (name === "tracking" || name === "marker") {
      const enabled = name === "marker" || this.track === "off";
      this.track = enabled ? "searching" : "off";
      if (name === "marker" || this.lighting.marker) this.screen.interruptCameraGesture(true);
      this.lighting.marker = name === "marker" && !this.lighting.marker;
      if (!enabled) this.driver.stopGyro();
      this.recenter();
    } else if (name === "gyro") {
      if (this.track === "off") {
        this.track = "searching";
        this.recenter();
      }
      void this.driver.toggleGyro();
    } else if (name === "place") {
      this.placing = !this.placing;
      this.screen.inspect();
      this.screen.closeSettings();
    } else if (name === "freeze") {
      this.placing = false;
      this.freeze();
    } else if (name === "download") downloadMarker();
    else if (name === "size") {
      const root = this.rig.workspaceRoot;
      this.actual =
        this.actual === undefined
          ? (0.95 * this.screen.cameraMillimetres) /
            focalPixels(this.canvas.height, this.rig.camera.fov)
          : undefined;
      const fit = Math.min(
        1,
        2 /
          Math.max(
            this.rig.camera.projectionMatrix.elements[0],
            this.rig.camera.projectionMatrix.elements[5],
          ),
      );
      this.place(
        root.localToWorld(this.rig.turntable.centre.clone()),
        this.actual ?? this.rig.presentationScale * fit,
      );
    } else if (name === "shadow") this.lighting.shadows = !this.lighting.shadows;
    else if (name === "light") this.lighting.lighting = !this.lighting.lighting;
    else if (name === "saver") this.budget.saver = !this.budget.saver;
    else this.spot(name);
    this.sync();
  }
  private spot(name: string) {
    try {
      if (name === "save" && this.reference && !this.paused) {
        saveSpot(this.reference, this.rig);
        this.saved = true;
        this.ui.spot.textContent = "Spot saved on this device.";
      } else if (name === "forget") {
        forgetSpot();
        this.saved = false;
        if (this.returning) this.recenter();
        this.ui.spot.textContent = "Saved spot removed.";
      } else if (name === "restore") {
        const saved = readSpot();
        if (!saved) {
          this.saved = false;
          this.ui.spot.textContent = "No saved spot found.";
          return;
        }
        const crop = cameraCrop(
          this.video.videoWidth,
          this.video.videoHeight,
          this.screen.root.clientWidth,
          this.screen.root.clientHeight,
        );
        if (saved.image.width !== crop.width || saved.image.height !== crop.height) {
          this.ui.spot.textContent =
            "Use the same screen size and orientation as when you saved the spot.";
          return;
        }
        this.lighting.marker = false;
        this.track = "searching";
        this.recenter();
        const initial = this.tracker.update(saved.image);
        if (!initial) {
          this.ui.spot.textContent = "Too little detail to find this spot. Try a new surface.";
          return;
        }
        this.foreground.update(saved.image, initial);
        this.returning = saved;
        this.reference = saved.image;
        this.screen.closeSettings();
      }
    } catch (error) {
      this.ui.spot.textContent =
        error instanceof Error ? error.message : "Browser storage unavailable.";
    }
  }
  recenter(keepPlacement = false) {
    this.resume();
    if (!keepPlacement) this.placing = false;
    this.actual = undefined;
    this.reference = this.returning = undefined;
    this.weak = false;
    this.card.reset();
    this.tracker.reset();
    this.foreground.reset();
    this.motion = undefined;
    this.pose = undefined;
    this.lastPose = -Infinity;
    this.lastSample = -Infinity;
    this.lastVideoTime = -1;
    this.people.invalidate();
    this.depth.invalidate();
    this.hands.invalidate();
    this.lighting.reset();
    if (this.track !== "off") this.track = "searching";
    this.driver.reset();
    this.refreshMask(performance.now());
    this.sync();
  }

  private sync() {
    const root = this.screen.root;
    const ui = this.ui;
    const frozen = !!this.still;
    const marker = this.lighting.marker;
    root.dataset.cameraTrack = this.track;
    root.dataset.cameraMask = this.maskState;
    root.dataset.cameraDepth = this.depthState;
    root.dataset.cameraHands = this.hands.status;
    root.dataset.cameraFrozen = String(frozen);
    root.dataset.cameraConfidence =
      this.track === "tracked" ? (this.weak ? "low" : "good") : "none";
    ui.set("tracking", this.track !== "off", trackingLabel[this.track], frozen);
    ui.set("occlusion", this.people.enabled, maskLabel[this.maskState], frozen);
    ui.set("depth", this.depth.enabled, maskLabel[this.depthState], frozen);
    ui.range.disabled = !this.depth.enabled || frozen;
    ui.set("hands", this.hands.enabled, this.hands.status, frozen);
    ui.set(
      "saver",
      this.budget.saver,
      this.budget.saver ? "On" : this.budget.reduced ? "Auto · Slower" : "Auto",
    );
    ui.set("shadow", this.lighting.shadows);
    ui.set("light", this.lighting.lighting, undefined, frozen);
    ui.set("gyro", ["On", "Waiting"].includes(this.driver.gyro), this.driver.gyro, frozen);
    ui.set("marker", marker, undefined, frozen);
    ui.set("size", this.actual !== undefined, undefined, !marker || this.track !== "tracked");
    ui.set("place", this.placing, "", false, this.placing ? "Cancel placement" : "Place model");
    ui.set(
      "freeze",
      undefined,
      "",
      !frozen && this.track !== "off" && this.track !== "tracked",
      frozen ? "Resume camera" : "Freeze camera",
    );
    ui.set("save", undefined, "", marker || !this.reference || this.track !== "tracked");
    ui.set("restore", undefined, "", !this.saved || frozen);
    ui.set("forget", undefined, "", !this.saved);
    const guide = this.failed
      ? "Camera analysis unavailable. You can still sculpt."
      : frozen
        ? "Camera frozen. Choose Resume camera in Settings. Exit stops the camera."
        : this.returning
          ? "Aim at your saved view. Recenter to start again."
          : this.track === "lost"
            ? marker
              ? "Tracking lost. Bring the whole marker back into view."
              : "Tracking lost. Return to the same view or choose Recenter."
            : this.track === "searching"
              ? marker
                ? "Show the entire printed marker, including the white border."
                : "Aim at a detailed, still surface. Hold steady."
              : this.track === "tracked"
                ? this.weak
                  ? "Weak tracking. Move slowly and improve the light."
                  : "Move slowly. Recenter to track a new spot."
                : "Aim at a textured surface to track its movement.";
    const error = this.maskState === "error" || this.depthState === "error" || this.hands.failed;
    const hint = error
      ? "AI unavailable. Check your connection and retry."
      : this.driver.gyro === "Retry"
        ? "Phone motion unavailable. Camera tracking still works."
        : this.maskState === "paused"
          ? "AI paused while waiting for a fresh frame."
          : this.maskState === "loading"
            ? "Loading the on-device model…"
            : this.people.enabled
              ? this.track === "tracked" && !marker
                ? "People and new foreground objects can cover the clay."
                : "People appear in front of the clay."
              : "AI puts people in front of the clay. First use loads about 14 MB.";
    ui.detail.textContent = guide + " " + hint;
    const message =
      this.track === "lost" || this.track === "searching" || this.failed
        ? guide
        : this.placing
          ? this.track === "off"
            ? "Tap to position · Tracking off"
            : "Tap where you want the model."
          : frozen
            ? "Camera frozen · Resume in Settings"
            : this.weak
              ? guide
              : error
                ? hint
                : "";
    ui.message.hidden = !message;
    ui.message.textContent = message;
  }

  frame(width: number, height: number) {
    const now = performance.now();
    const { videoWidth, videoHeight, readyState, currentTime } = this.video;
    const dimensions = [videoWidth, videoHeight, width, height].join("/");
    if (dimensions !== this.source) {
      if (this.source) this.screen.interruptCameraGesture();
      this.source = dimensions;
      // The first camera frames can report 0 × 0 before metadata arrives.
      this.recenter(true);
    }
    if (this.actual !== undefined && this.rig.workspaceRoot.scale.x !== this.actual) {
      this.actual = undefined;
      this.sync();
    }
    if (this.frozenFrame) {
      if (this.people.ready && this.lastPeople < this.lastSample) {
        this.people.submit(this.frozenFrame, now);
        this.lastPeople = now;
      }
      if (this.depth.ready && this.lastDepth < this.lastSample) {
        this.depth.submit(this.frozenFrame, now);
        this.lastDepth = now;
      }
      this.refreshMask(now);
      return;
    }
    this.budget.tick(now);
    const gestures = this.hands.enabled && !this.placing && this.screen.cameraGesturesAllowed;
    const sendHands = gestures && this.hands.ready && now - this.lastHands >= this.budget.gestures;
    const sendPeople = this.people.ready && now - this.lastPeople >= this.budget.gestures;
    const sendDepth = this.depth.ready && now - this.lastDepth >= this.budget.depth;
    const light = this.lighting.lighting && now - this.lastLight >= 220;
    if (
      readyState >= 2 &&
      videoWidth &&
      videoHeight &&
      currentTime !== this.lastVideoTime &&
      now - this.lastSample >= this.budget.sample &&
      (this.track !== "off" || sendPeople || sendDepth || sendHands || light)
    ) {
      this.lastVideoTime = currentTime;
      this.lastSample = now;
      try {
        const image = this.sample(width, height);
        if (this.track !== "off") this.trackFrame(image, now);
        if (light) {
          this.lighting.sample(image, now);
          this.lastLight = now;
        }
        if (sendPeople) {
          this.people.submit(image, now);
          this.lastPeople = now;
        }
        if (sendDepth) {
          this.depth.submit(image, now);
          this.lastDepth = now;
        }
        // Hands transfer ownership. Keep the first reference available for Save spot.
        if (sendHands && !this.paused && image !== this.reference) {
          this.hands.submit(image, now);
          this.lastHands = now;
        }
      } catch {
        this.failed = true;
        this.track = "off";
        this.lighting.marker = this.lighting.lighting = false;
        this.people.stop();
        this.depth.stop();
        this.hands.stop();
        this.driver.stopGyro();
        this.recenter();
        return;
      }
    }
    if (this.track === "tracked" && now - this.lastPose > 240) {
      this.track = "lost";
      this.motion = undefined;
      this.sync();
    }
    this.driver.predict(now, now - this.lastPose);
    this.hands.frame(now, gestures && !this.paused);
    const status = this.hands.status + this.budget.reduced;
    if (status !== this.status) {
      this.status = status;
      this.sync();
    }
    this.refreshMask(now);
  }

  private sample(
    width: number,
    height: number,
    source: HTMLCanvasElement | HTMLVideoElement = this.video,
  ) {
    const crop = cameraCrop(this.video.videoWidth, this.video.videoHeight, width, height);
    this.context ??=
      this.canvas.getContext("2d", { willReadFrequently: true, alpha: false }) ?? undefined;
    if (!this.context) throw new Error("Image sampling unavailable");
    if (this.canvas.width !== crop.width || this.canvas.height !== crop.height) {
      this.canvas.width = crop.width;
      this.canvas.height = crop.height;
    }
    this.context.drawImage(source, crop.x, crop.y, crop.w, crop.h, 0, 0, crop.width, crop.height);
    return this.context.getImageData(0, 0, crop.width, crop.height);
  }

  private trackFrame(image: ImageData, now: number) {
    const marker = this.lighting.marker;
    const pose = marker ? this.card.update(image) : this.tracker.update(image);
    this.motion = undefined;
    if (!pose) return;
    if (this.returning) {
      this.returning.apply(this.rig);
      this.returning = undefined;
    }
    if (!marker) {
      this.reference ??= image;
      if (!this.pose || this.people.enabled) this.motion = this.foreground.update(image, pose);
    }
    const previous = this.pose;
    const blend =
      previous && this.track === "tracked"
        ? Math.hypot(previous.x - pose.x, previous.y - pose.y) < 1
          ? 0.35
          : 0.86
        : 1;
    this.lastPose = now;
    this.pose = pose;
    this.driver.observe(pose, image.width, image.height, blend, now);
    const weak = pose.confidence < (this.weak ? 0.58 : 0.43);
    if (this.track !== "tracked" || weak !== this.weak) {
      this.weak = weak;
      this.track = "tracked";
      this.sync();
    }
  }

  private refreshMask(now: number) {
    const { width, height } = this.canvas;
    const people = this.people.current(now, width, height, !!this.still);
    const depth = this.depth.current(now, width, height, !!this.still);
    const p = state(this.people, people),
      d = state(this.depth, depth);
    if (p !== this.maskState || d !== this.depthState) {
      this.maskState = p;
      this.depthState = d;
      this.sync();
    }
    if (people || depth) this.mask ??= new CameraMask(this.rig.trackingOrigin);
    if (!this.people.enabled && !this.depth.enabled) {
      this.mask?.dispose();
      this.mask = undefined;
    } else
      this.mask?.update(
        width,
        height,
        people,
        people ? this.motion : undefined,
        this.lastSample,
        depth,
        this.ui.range.valueAsNumber,
      );
  }

  dispose() {
    this.resume();
    this.people.stop();
    this.depth.stop();
    this.driver.stopGyro();
    this.hands.dispose();
    this.lighting.dispose();
    this.mask?.dispose();
    this.tracker.reset();
    this.foreground.reset();
    this.ui.dispose();
    for (const key of [
      "cameraTrack",
      "cameraMask",
      "cameraDepth",
      "cameraHands",
      "cameraFrozen",
      "cameraConfidence",
    ])
      delete this.screen.root.dataset[key];
    this.canvas.width = this.canvas.height = 0;
  }
}
