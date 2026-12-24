import { CAMERA_VIEWS, type CameraView } from "./desktop-navigation";
import { setFluidCaption } from "./fluid-interface";
import { RENDER_STYLES } from "./render-style";

const icons = {
  headset:
    "M2 10q0-4 4-4h12q4 0 4 4l-.5 5q-.2 3-3.5 3h-2l-2.5-2.5a2 2 0 0 0-3 0L8 18H6q-3.3 0-3.5-3ZM6 11h2m8 0h2",
  help: "M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 0 1 19 0ZM9.3 9a2.8 2.8 0 1 1 4.2 2.4Q12 12.2 12 13.5M12 16.5v.1",
  view: "M3 7l9-5 9 5v10l-9 5-9-5z M3 7l9 5 9-5M12 12v10",
  top: "M4 9h16v12H4zM6 5h12M12 1v4",
  side: "M3 4h12v16H3zM19 6v12M19 12h4",
  bottom: "M4 3h16v12H4zM6 19h12M12 19v4",
  fit: "M3 9V5a2 2 0 0 1 2-2h4m6 0h4a2 2 0 0 1 2 2v4m0 6v4a2 2 0 0 1-2 2h-4M9 21H5a2 2 0 0 1-2-2v-4M8 8h8v8H8z",
  selected:
    "M3 9V5a2 2 0 0 1 2-2h4m6 0h4a2 2 0 0 1 2 2v4m0 6v4a2 2 0 0 1-2 2h-4M9 21H5a2 2 0 0 1-2-2v-4M8 12a4 4 0 1 1 8 0 4 4 0 1 1-8 0",
  flip: "M10 6C5.5 6.4 2 8.8 2 12s4.5 6 10 6 10-2.7 10-6c0-2.3-2.4-4.4-5.8-5.3 M6.6 2.5 10.5 6 7 10 M12 11v2m0 7v2",
  layers: "m2.5 7.5 9.5-5 9.5 5-9.5 5zM2.5 12l9.5 5 9.5-5m-19 4.5 9.5 5 9.5-5",
  down: "m6 9 6 6 6-6",
  right: "m9 6 6 6-6 6",
  undo: "M9 5 3 11l6 6M3 11h11a7 7 0 0 1 7 7v1",
  redo: "m15 5 6 6-6 6m6-6H10a7 7 0 0 0-7 7v1",
  check: "m5 12 4 4L19 6",
  close: "M6 6l12 12M6 18 18 6",
};
export function viewIcon(name: keyof typeof icons) {
  return `<svg class="view-icon ${name}" aria-hidden="true" viewBox="0 0 24 24"><path d="${icons[name]}"/></svg>`;
}

const angleIcons = {
  Perspective: "view",
  Top: "top",
  Side: "side",
  Bottom: "bottom",
} as const;

export const historyControls = `
  <div class="workspace-history" role="group" aria-label="Edit history">
    <button type="button" id="undo" disabled aria-label="Undo" aria-keyshortcuts="Meta+Z Control+Z" data-hint="Undo · Cmd/Ctrl+Z">${viewIcon("undo")}<span>Undo</span></button>
    <button type="button" id="redo" disabled aria-label="Redo" aria-keyshortcuts="Meta+Shift+Z Control+Shift+Z" data-hint="Redo · Cmd/Ctrl+Shift+Z">${viewIcon("redo")}<span>Redo</span></button>
  </div>`;

export const layersToggle = `
  <div class="layers-dock">
    <button type="button" id="toggle-layers" class="fluid-control" aria-label="Layers" aria-expanded="true" aria-controls="layers-panel">
      <span class="fluid-symbol">${viewIcon("layers")}</span>
      <span class="fluid-caption">Layers${viewIcon("right")}</span>
    </button>
  </div>`;

export const layerControls = `${layersToggle}
  <aside class="layers-panel" id="layers-panel" aria-label="Layers">
    <h2>Layers<button type="button" id="close-layers" aria-label="Close Layers">${viewIcon("close")}</button></h2>`;

export const cameraControls = `
  <div class="camera-bar" role="group" aria-label="Camera controls">
    <div class="view-cluster">
      <button type="button" id="camera-options" class="fluid-control" aria-expanded="false" aria-controls="view-options" aria-label="View angle and shading">
        <span class="fluid-symbol">${viewIcon("view")}${viewIcon("down")}</span>
        <span class="fluid-caption"><span class="fluid-text"></span>${viewIcon("down")}</span>
      </button>
      <div id="view-options" class="view-popup" hidden>
        <div class="view-heading" id="angle-heading">Camera angle</div>
        <div class="angle-options" role="group" aria-labelledby="angle-heading">
          ${CAMERA_VIEWS.map((view) => `<button type="button" data-angle="${view}">${viewIcon(angleIcons[view])}${view}${viewIcon("check")}</button>`).join("")}
        </div>
        <div class="view-heading" id="shading-heading">Shading</div>
        <div class="shading-options" role="group" aria-labelledby="shading-heading" aria-describedby="render-style-help">
          ${RENDER_STYLES.map((style) => `<button type="button" data-render-style="${style}">${style[0].toUpperCase() + style.slice(1)}</button>`).join("")}
        </div>
      </div>
    </div>
    <div class="view-cluster fit-cluster">
      <button type="button" id="frame-all" aria-label="Fit all" data-hint="Fit all">${viewIcon("fit")}</button>
      <button type="button" id="fit-options" aria-label="Framing options" data-hint="Framing options" aria-controls="framing-options" aria-expanded="false">${viewIcon("down")}</button>
      <div id="framing-options" class="view-popup" role="group" aria-label="Framing options" hidden>
        <button type="button" id="fit-all-option">${viewIcon("fit")}Fit all</button>
        <button type="button" id="frame-selected" aria-keyshortcuts=".">${viewIcon("selected")}Fit selected<kbd aria-hidden="true">.</kbd></button>
      </div>
    </div>
    <button type="button" id="flip-view" aria-label="Flip view">${viewIcon("flip")}</button>
  </div>`;

// These are disclosures with ordinary buttons. Tab still follows document order.
export function bindDisclosure(trigger: HTMLButtonElement) {
  const popup = document.getElementById(trigger.getAttribute("aria-controls")!)!;
  function close(restoreFocus: boolean) {
    if (popup.hidden) return;
    popup.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
    if (restoreFocus) trigger.focus({ preventScroll: true });
  }
  trigger.onclick = () => {
    if (!popup.hidden) return close(false);
    popup.hidden = false;
    trigger.setAttribute("aria-expanded", "true");
    const active = popup.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
    (active ?? popup.querySelector("button")!).focus();
  };
  popup.addEventListener("click", (event) => {
    if ((event.target as Element).closest("button")) close(true);
  });
  popup.addEventListener("keydown", (event) => {
    const keys = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    const choices = [...popup.querySelectorAll<HTMLButtonElement>("button:enabled")];
    const step = event.key === "ArrowUp" || event.key === "ArrowLeft" ? -1 : 1;
    const index = choices.indexOf(event.target as HTMLButtonElement);
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? choices.length - 1
          : (index + step + choices.length) % choices.length;
    choices[next]?.focus();
  });
  document.addEventListener(
    "keydown",
    (event) => {
      if (popup.hidden || event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      close(true);
    },
    true,
  );
  for (const type of ["pointerdown", "focusin"]) {
    document.addEventListener(
      type,
      (event) => {
        const target = event.target as Node;
        if (!popup.hidden && !trigger.contains(target) && !popup.contains(target)) close(false);
      },
      true,
    );
  }
}

export function mountCameraBar(actions: {
  chooseView: (view: CameraView) => void;
  fitAll: () => void;
  fitSelected: () => void;
  flip: () => void;
}) {
  const menu = document.querySelector<HTMLButtonElement>("#camera-options")!;
  const caption = menu.querySelector<HTMLElement>(".fluid-caption")!;
  const flip = document.querySelector<HTMLButtonElement>("#flip-view")!;
  bindDisclosure(menu);
  bindDisclosure(document.querySelector<HTMLButtonElement>("#fit-options")!);
  document.getElementById("frame-all")!.onclick = actions.fitAll;
  document.getElementById("fit-all-option")!.onclick = actions.fitAll;
  document.getElementById("frame-selected")!.onclick = actions.fitSelected;
  flip.onclick = actions.flip;
  const angles = document.querySelectorAll<HTMLButtonElement>("#view-options [data-angle]");
  for (const button of angles)
    button.onclick = () => actions.chooseView(button.dataset.angle as CameraView);
  return (view: CameraView, flipped: boolean) => {
    setFluidCaption(caption, view);
    menu.setAttribute("aria-label", `View angle and shading. Current view ${view}`);
    menu.dataset.hint = `${view} · View and shading`;
    for (const button of angles)
      button.setAttribute("aria-pressed", String(button.dataset.angle === view));
    flip.dataset.hint = flipped ? "Flip back" : "Flip view";
    flip.setAttribute("aria-label", flip.dataset.hint);
    flip.classList.toggle("opposite", flipped);
  };
}
