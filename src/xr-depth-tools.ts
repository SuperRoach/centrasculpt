import type { Quaternion, Vector3 } from "three";
import { XRContacts } from "./xr-contacts";
import type { XROcclusion } from "./xr-occlusion";
import { XRRoomScan } from "./xr-room-scan";
import type { XRSceneRig } from "./xr-scene";
import type { XRScreenInput } from "./xr-screen-input";
import type { ShadowLight } from "./xr-shadow-shape";

function exportScan(scan: XRRoomScan) {
  const file = new Blob([scan.ply()], { type: "application/octet-stream" });
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = "Pliant-room.ply";
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
}

/** Shares the runtime's CPU buffer with occlusion. Only an explicit conversion
 * takes a snapshot of the measured points into the project. */
export class XRDepthTools {
  light?: ShadowLight;
  readonly panel = document.createElement("details");
  private readonly controls: Record<string, HTMLButtonElement> = {};
  private readonly status: HTMLElement;
  private readonly roomStatus: HTMLElement;
  private readonly contacts: XRContacts;
  private room?: XRRoomScan;
  private scanning = false;
  private showPoints = true;
  private collision = false;
  private grounded = false;
  private tracking = false;
  private lastSync = -Infinity;
  private readonly labels = new Map<string, string>();

  constructor(
    private rig: XRSceneRig,
    private screen: XRScreenInput,
    private depth: XROcclusion,
    private prepareScan: () => void,
    private convert: (points: Float32Array) => Promise<boolean>,
  ) {
    this.contacts = new XRContacts(rig);
    this.panel.name = "ar-tools";
    this.panel.innerHTML = `
      <summary>Depth tools</summary>
      <p data-depth-state></p>
      <button type="button" data-ar="shadow">Contact shadow</button>
      <button type="button" data-ar="collision">Collision alerts</button>
      <p><span data-shadow-help>Look for a soft shadow as you aim at a surface with live depth. </span>Alerts estimate when real objects overlap the model’s bounds.</p>
      <button type="button" data-ar="scan">Start room scan</button>
      <p data-scan-state></p>
      <button type="button" data-ar="points">Show scan points</button>
      <button type="button" data-ar="convert">Convert to clay</button>
      <p data-clay-help>Adds a soft shell of visible surfaces as a new layer at actual size. Undo removes it.</p>
      <button type="button" data-ar="export">Export points (.ply)</button>
      <button type="button" data-ar="clear">Clear scan</button>
      <p>Move slowly to collect 3D points. Exit or a tracking space reset clears the points. Converted clay stays in your project.</p>`;
    this.status = this.panel.querySelector("[data-depth-state]")!;
    this.roomStatus = this.panel.querySelector("[data-scan-state]")!;
    for (const button of this.panel.querySelectorAll("button")) {
      const key = button.dataset.ar!;
      this.controls[key] = button;
      button.onclick = () => this.action(key);
    }
    this.panel.ontoggle = () => this.sync();
  }

  start(placement: boolean) {
    this.panel.hidden = !this.depth.supported;
    this.contacts.shadows = this.depth.supported && placement;
    this.controls.shadow.hidden = !placement;
    this.panel.querySelector<HTMLElement>("[data-shadow-help]")!.hidden = !placement;
    this.sync();
  }

  get canPreviewShadow() {
    return this.contacts.shadows && !!this.depth.sample;
  }

  private action(key: string) {
    if (!this.depth.supported) return;
    if (key === "shadow") this.contacts.shadows = !this.contacts.shadows;
    if (key === "collision") {
      this.contacts.collisions = !this.contacts.collisions;
      this.collision = false;
    }
    if (key === "scan") {
      if (!this.room) {
        this.room = new XRRoomScan();
        this.rig.trackingOrigin.add(this.room.points);
      }
      if (!this.scanning && !this.room.full) {
        this.prepareScan();
        this.screen.inspect();
        this.scanning = true;
      } else this.scanning = false;
    }
    if (key === "points" && this.room) this.showPoints = !this.showPoints;
    if (key === "convert" && this.room?.count && this.tracking) {
      const room = this.room;
      this.scanning = false;
      void this.convert(room.snapshot()).then((added) => {
        if (added && this.room === room) {
          this.showPoints = false;
          this.sync();
        }
      });
    }
    if (key === "clear") this.clearScan();
    if (key === "export" && this.room?.count) {
      this.scanning = false;
      exportScan(this.room);
    }
    this.sync();
  }

  private clearScan() {
    this.scanning = false;
    this.room?.dispose();
    this.room = undefined;
    this.showPoints = true;
  }

  private toggle(key: string, value: boolean) {
    const el = this.controls[key];
    if (el.getAttribute("aria-pressed") !== String(value))
      el.setAttribute("aria-pressed", String(value));
  }
  private label(key: string, value: string) {
    if (this.labels.get(key) === value) return;
    this.labels.set(key, value);
    const el =
      key === "room" ? this.roomStatus : key === "status" ? this.status : this.controls[key];
    el.textContent = value;
  }

  private sync() {
    // Only a preview or placed model has a surface for its shadow.
    this.depth.sampling =
      this.depth.supported &&
      (this.scanning || (this.contacts.shadows && this.grounded) || this.contacts.collisions);
    this.toggle("shadow", this.contacts.shadows);
    this.toggle("collision", this.contacts.collisions);
    this.toggle("points", this.showPoints);
    this.label(
      "status",
      !this.tracking
        ? "Waiting for tracking"
        : this.depth.sampling && !this.depth.sample
          ? "Waiting for depth"
          : this.collision
            ? "Possible overlap with a real object"
            : this.contacts.shadows && !this.grounded
              ? "Choose Place on surface to see the shadow."
              : "",
    );
    this.label(
      "scan",
      this.scanning
        ? "Pause scan"
        : this.room?.full
          ? "Scan full"
          : this.room?.count
            ? "Resume scan"
            : "Start room scan",
    );
    this.controls.scan.disabled = !!this.room?.full;
    this.controls.points.hidden = this.controls.clear.hidden = !this.room;
    this.controls.export.hidden = this.controls.convert.hidden = !this.room?.count;
    this.controls.convert.disabled = !this.tracking;
    this.panel.querySelector<HTMLElement>("[data-clay-help]")!.hidden = !this.room?.count;
    this.label(
      "room",
      this.room
        ? `${this.room.count.toLocaleString()} points · ${this.room.full ? "Full" : this.scanning ? "Scanning" : "Paused"}`
        : "",
    );
  }

  hint(instruction: string) {
    const text = instruction || (this.collision ? "Possible overlap with a real object" : "");
    if (!this.scanning) return text;
    if (text) return "Scanning · " + text;
    return this.depth.sample ? "Scanning · Pause in Settings" : "Scanning · Waiting for depth";
  }

  setGrounded(grounded: boolean) {
    if (this.grounded === grounded) return;
    this.grounded = grounded;
    this.sync();
  }

  update(tracked: boolean, point?: Vector3, rotation?: Quaternion, exploded = false) {
    if (!this.depth.supported) return;
    this.tracking = tracked;
    this.setGrounded(!!point && !exploded);
    const sample = tracked ? this.depth.sample : undefined;
    const now = performance.now();
    if (this.scanning && this.room && sample) {
      this.room.update(sample, now);
      if (this.room.full) {
        this.scanning = false;
        this.sync();
      }
    }
    if (this.room) this.room.points.visible = tracked && this.showPoints;
    this.collision = this.contacts.update(
      exploded ? undefined : sample,
      this.grounded ? point : undefined,
      rotation,
      this.light,
      this.depth.reduced,
    );
    if (this.panel.open && !this.screen.settingsPanel.hidden && now - this.lastSync >= 250) {
      this.lastSync = now;
      this.sync();
    }
  }

  pause() {
    if (!this.scanning) return;
    this.scanning = false;
    this.sync();
  }
  suspend(resetSpace = false) {
    this.tracking = this.scanning = this.collision = this.grounded = false;
    this.light = undefined;
    this.contacts.clear();
    if (this.room) this.room.points.visible = false;
    if (resetSpace) this.clearScan();
    this.sync();
  }
  stop() {
    this.contacts.shadows = this.contacts.collisions = false;
    this.suspend(true);
    this.contacts.dispose();
    this.panel.open = false;
    this.panel.hidden = true;
  }
}
