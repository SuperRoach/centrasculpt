import { CameraEffects } from "./camera-effects";
import { viewIcon } from "./view-controls";
import type { XRExperience, XRExperienceHooks } from "./xr-experience";
import type { XRScreenInput } from "./xr-screen-input";
import { releaseXRResources } from "./xr-session";

/** Optional camera assistance runs only in the live video view.
 * Native immersive sessions and full-screen sculpting remain independent. */
export class PhonePassthrough {
  private readonly dialog = document.createElement("dialog");
  private readonly message: HTMLElement;
  private readonly retry: HTMLButtonElement;
  private readonly camera: HTMLButtonElement;
  private readonly events = new AbortController();
  private readonly app = document.getElementById("app")!;
  private readonly fullScreen = document.createElement("button");
  private pending?: HTMLVideoElement;
  private view?: {
    video?: HTMLVideoElement;
    parent: Node;
    sibling: Node | null;
    inert: boolean;
    width: number;
    height: number;
    fullscreen: boolean;
  };

  constructor(
    private readonly xr: XRExperience,
    private readonly screen: XRScreenInput,
    private readonly hooks: XRExperienceHooks,
  ) {
    this.dialog.id = "phone-ar";
    this.dialog.setAttribute("aria-labelledby", "phone-ar-title");
    this.dialog.innerHTML = `
      <h2 id="phone-ar-title">Passthrough</h2>
      <p role="status"></p>
      <p class="ar-setup">On Android, open Pliant directly in Chrome and check that
        <a href="https://play.google.com/store/apps/details?id=com.google.ar.core" target="_blank" rel="noopener">Google Play Services for AR</a>
        is installed, enabled and up to date.</p>
      <button type="button" class="ar-retry">Check again</button>
      <div class="camera-option">
        <h3>Camera view</h3>
        <p>Sculpt over live video. Open Settings for camera tracking and AI occlusion. Video stays on this device.</p>
        <button type="button" class="ar-camera">Use camera</button>
      </div>
      <button type="button" class="ar-full-screen">Full screen without camera</button>
      <button type="button" class="ar-close">Close</button>`;
    document.body.append(this.dialog);
    this.message = this.dialog.querySelector('[role="status"]')!;
    this.retry = this.dialog.querySelector(".ar-retry")!;
    this.camera = this.dialog.querySelector(".ar-camera")!;
    this.dialog.querySelector(".ar-close")!.addEventListener("click", () => this.close());
    this.dialog.addEventListener("cancel", () => this.cancelRequest());
    this.retry.onclick = () => {
      if (this.supported) {
        this.close();
        if (this.xr.session.environment !== "passthrough")
          void this.xr.session.select("passthrough");
        this.xr.toggleEntry();
      } else void this.recheck();
    };
    this.camera.onclick = () => void this.start();
    this.fullScreen.id = "sculpt-full-screen";
    this.fullScreen.type = "button";
    this.fullScreen.innerHTML = `${viewIcon("fit")}Full screen`;
    document.getElementById("framing-options")?.append(this.fullScreen);
    this.fullScreen.onclick = () => this.startFullScreen();
    this.dialog.querySelector<HTMLButtonElement>(".ar-full-screen")!.onclick = () =>
      this.startFullScreen();
    const options = { signal: this.events.signal };
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.hidden) this.exit();
        else if (!this.supported) void this.recheck();
      },
      options,
    );
    window.addEventListener("pagehide", () => this.exit(), options);
    document.addEventListener(
      "fullscreenchange",
      () => {
        // Chrome can put the WebXR DOM overlay in fullscreen while the
        // immersive session is still starting. Only manage our own fallback.
        if (this.xr.session.blocking) return;
        if (document.fullscreenElement === this.screen.root) {
          if (this.view && !this.view.video) this.view.fullscreen = true;
          else void document.exitFullscreen().catch(() => {});
        } else if (this.view?.fullscreen) this.exit();
      },
      options,
    );
    navigator.xr?.addEventListener?.(
      "devicechange",
      () => {
        if (!this.supported) void this.recheck();
      },
      options,
    );
    window.addEventListener(
      "keydown",
      (event) => {
        if (this.active && event.key === "Escape" && !this.screen.closeSettings()) this.exit();
      },
      options,
    );
  }

  get active() {
    return !!this.view;
  }
  private get supported() {
    return this.xr.session.availability.passthrough.supported;
  }
  private async recheck() {
    if (this.xr.blocking || this.pending) return;
    if (this.dialog.open) {
      this.message.textContent = "Checking AR support…";
      this.retry.disabled = true;
    }
    await this.xr.check();
    if (this.dialog.open && !this.pending) this.show();
  }
  show(failed = false) {
    if (this.xr.blocking) return;
    this.message.textContent = !window.isSecureContext
      ? "Open Pliant over HTTPS to use AR or the camera."
      : failed
        ? "AR couldn’t start. Allow augmented reality in your browser’s site settings, then try again."
        : this.supported
          ? "Passthrough is available. Tap Enter AR to start."
          : "This browser hasn’t found native AR. You can still use camera tracking.";
    this.retry.disabled = false;
    this.retry.textContent = this.supported ? "Enter AR" : "Check again";
    this.dialog.querySelector<HTMLElement>(".ar-setup")!.hidden =
      this.supported || !window.isSecureContext;
    this.dialog.querySelector<HTMLElement>(".camera-option")!.hidden =
      !window.isSecureContext || !navigator.mediaDevices?.getUserMedia;
    if (!this.dialog.open) this.dialog.showModal();
  }

  private cancelRequest() {
    this.pending = undefined;
    this.camera.disabled = this.retry.disabled = false;
  }
  private close() {
    this.cancelRequest();
    this.dialog.close();
  }
  private ready(camera: boolean) {
    if (this.xr.blocking) return false;
    this.close();
    if (this.hooks.canEnter()) return true;
    if (this.hooks.entryResolvable?.())
      this.hooks.resolveEntry?.(
        () => (camera ? void this.start() : this.startFullScreen()),
        camera ? "Use camera" : "Full screen",
      );
    else {
      this.show();
      this.message.textContent = this.hooks.blockedReason?.() ?? "Finish the current edit first.";
    }
    return false;
  }
  private startFullScreen() {
    if (!this.ready(false)) return;
    this.mount();
    // The same surface fills the viewport when the browser declines fullscreen.
    if (document.fullscreenEnabled && !document.fullscreenElement)
      void this.screen.root.requestFullscreen().catch(() => {});
  }
  private async start() {
    if (this.pending || !this.ready(true)) return;
    const video = document.createElement("video");
    video.muted = video.playsInline = true;
    this.pending = video;
    this.camera.disabled = this.retry.disabled = true;
    this.message.textContent = "Waiting for camera permission…";
    this.dialog.showModal();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      });
      if (this.pending !== video || document.hidden || !this.dialog.open) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      this.close();
      if (!this.hooks.canEnter() || this.xr.blocking) {
        for (const track of stream.getTracks()) track.stop();
        this.show();
        return;
      }
      video.srcObject = stream;
      for (const track of stream.getVideoTracks()) track.onended = () => this.exit();
      this.mount(video);
      await video.play();
    } catch (error) {
      if (this.pending !== video && this.view?.video !== video) return;
      this.exit();
      this.show();
      this.message.textContent =
        error instanceof DOMException && error.name === "NotAllowedError"
          ? "Camera access is off. Allow it in your browser’s site settings and try again."
          : "Camera unavailable. Close other apps using the camera and try again.";
    }
  }
  private mount(video?: HTMLVideoElement) {
    const canvas = this.xr.renderer.domElement;
    this.view = {
      video,
      parent: canvas.parentNode!,
      sibling: canvas.nextSibling,
      inert: this.app.inert,
      width: 0,
      height: 0,
      fullscreen: false,
    };
    this.hooks.lockDesktop(true);
    this.xr.rig.enter(this.hooks.hidden, "passthrough");
    this.screen.root.classList.add("camera-view");
    this.screen.root.classList.toggle("plain-view", !video);
    this.screen.root.prepend(canvas);
    if (video) this.screen.root.prepend(video);
    this.app.inert = true;
    this.screen.startCamera(!!video);
    if (video) this.screen.cameraEffects = new CameraEffects(this.screen, this.xr.rig, video);
    this.frame();
  }
  frame() {
    const view = this.view;
    if (!view) return;
    const { clientWidth: width, clientHeight: height } = this.screen.root;
    const { camera } = this.xr.rig;
    if (!width || !height) return;
    if (width !== view.width || height !== view.height) {
      this.screen.interruptCameraGesture(width > height !== view.width > view.height);
      view.width = width;
      view.height = height;
      this.xr.renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.fov = 50;
      camera.zoom = 1;
      camera.updateProjectionMatrix();
    }
    this.screen.cameraEffects?.frame(width, height);
    this.screen.cameraFrame(camera);
  }
  exit() {
    if (this.pending) this.close();
    const view = this.view;
    if (!view) return;
    this.view = undefined;
    if (document.fullscreenElement === this.screen.root)
      void document.exitFullscreen().catch(() => {});
    const { video, parent, sibling } = view;
    if (video) {
      const stream = video.srcObject as MediaStream;
      for (const track of stream.getTracks()) {
        track.onended = null;
        track.stop();
      }
      video.srcObject = null;
      video.remove();
    }
    parent.insertBefore(
      this.xr.renderer.domElement,
      sibling?.parentNode === parent ? sibling : null,
    );
    this.app.inert = view.inert;
    this.screen.root.classList.remove("camera-view", "plain-view");
    try {
      releaseXRResources(
        () => this.screen.stop(),
        () => this.hooks.references?.clear(),
        () => this.hooks.tools?.clearMoveSelection(),
        () => this.xr.rig.exit(),
        () => this.hooks.restored(),
      );
    } catch (error) {
      console.warn("Camera cleanup was interrupted", error);
    } finally {
      this.hooks.lockDesktop(false);
    }
    (video ? this.xr.button : document.getElementById("fit-options"))?.focus({
      preventScroll: true,
    });
  }
  dispose() {
    this.events.abort();
    this.exit();
    this.dialog.remove();
    this.fullScreen.remove();
  }
}
