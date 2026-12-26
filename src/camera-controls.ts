const button = (key: string, label: string) =>
  `<button type="button" data-camera="${key}"><span>${label}</span><small></small></button>`;
export class CameraControls {
  readonly panel = document.createElement("div");
  readonly message = document.createElement("span");
  readonly detail: HTMLElement;
  readonly spot: HTMLElement;
  readonly range: HTMLInputElement;
  private buttons = new Map<string, HTMLButtonElement>();
  constructor() {
    this.panel.className = "camera-assist";
    this.panel.innerHTML = `
      ${button("tracking", "Camera tracking")}
      ${button("occlusion", "AI occlusion")}
      <p id="camera-detail" role="status"></p>
      ${button("place", "Place model")}
      ${button("freeze", "Freeze camera")}
      <details name="camera-settings">
        <summary>Tracking &amp; placement</summary>
        ${button("gyro", "Gyro assist")}
        <p>Use phone motion between frames. Your browser may ask for permission.</p>
        ${button("marker", "Printed marker")}
        ${button("download", "Download marker")}
        ${button("size", "Actual size")}
        <p>Print at 100%. Check the black square measures 80 mm. Actual size is approximate. Pinch to resize freely.</p>
        <p>With Camera tracking on and Printed marker off, save one spot in this browser. A small black-and-white image from when tracking started and your current placement replace the previous spot.</p>
        ${button("save", "Save spot")}
        ${button("restore", "Return to spot")}
        ${button("forget", "Forget spot")}
        <p role="status" class="camera-spot"></p>
      </details>
      <details name="camera-settings">
        <summary>Light &amp; depth</summary>
        ${button("shadow", "Contact shadows")}
        ${button("light", "Match lighting")}
        ${button("depth", "Scene depth")}
        <label>Near cutoff <input type="range" min="15" max="95" value="70"></label>
        <p>Nearby objects can hide clay. Raise the cutoff to show more clay. Depth is an estimate and can lag. First use loads about 42 MB.</p>
      </details>
      <details name="camera-settings">
        <summary>Hands &amp; performance</summary>
        ${button("hands", "Hand gestures")}
        <p>Close Settings. Pinch thumb and finger over the model to move it. Pinch with both hands to turn or resize. First use loads up to 22 MB.</p>
        ${button("saver", "Battery saver")}
        <p>Camera analysis slows automatically when needed. Turn on Battery saver to keep it slower.</p>
      </details>`;
    for (const el of this.panel.querySelectorAll<HTMLButtonElement>("button")) {
      this.buttons.set(el.dataset.camera!, el);
      if (["tracking", "occlusion"].includes(el.dataset.camera!))
        el.setAttribute("aria-describedby", "camera-detail");
    }
    this.detail = this.panel.querySelector("#camera-detail")!;
    this.spot = this.panel.querySelector(".camera-spot")!;
    this.range = this.panel.querySelector("input")!;
    this.message.hidden = true;
    this.message.className = "ar-message";
    this.message.setAttribute("role", "status");
  }
  set(
    name: string,
    on?: boolean,
    status = on === undefined ? "" : on ? "On" : "Off",
    disabled = false,
    label?: string,
  ) {
    const el = this.buttons.get(name)!;
    if (on !== undefined) el.setAttribute("aria-pressed", String(on));
    if (label) el.querySelector("span")!.textContent = label;
    el.disabled = disabled;
    el.querySelector("small")!.textContent = status;
  }
  dispose() {
    this.panel.remove();
    this.message.remove();
  }
}
