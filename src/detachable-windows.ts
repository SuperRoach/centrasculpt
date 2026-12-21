import type { ReferenceImage } from "./reference-images";
import "./detachable-windows.css";

type Port = {
  layoutLayers(): void;
  ready: () => boolean;
  notify: (message: string, error?: boolean) => void;
  references: () => readonly ReferenceImage[];
};

type Panel = "layers" | "images";

function mountLayers(doc: Document, layoutLayers: () => void) {
  // Reparent the live panel. The editor retains its single model, event handlers,
  // history, renderer and file binding even while this inspector is detached.
  const panel = document.querySelector<HTMLElement>("main > .layers-panel")!;
  const anchor = document.createComment("Layers");
  const hint = doc.createElement("p");
  hint.className = "window-hint";
  hint.setAttribute("role", "status");
  hint.textContent = "Finish the dialog in the editor to change layers.";
  doc.body.append(hint);
  const pause = () => {
    const blocked = !!document.querySelector("dialog[open]");
    if (blocked && !panel.inert) window.focus();
    panel.inert = blocked;
    hint.hidden = !blocked;
  };
  const observer = new MutationObserver(pause);
  observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["open"] });
  const scroll = panel.scrollTop;
  panel.before(anchor);
  doc.body.append(panel);
  panel.scrollTop = scroll;
  layoutLayers();
  pause();
  return () => {
    observer.disconnect();
    const offset = panel.scrollTop;
    panel.inert = false;
    anchor.replaceWith(panel);
    panel.scrollTop = offset;
    layoutLayers();
  };
}

function mountImages(doc: Document, references: Port["references"]) {
  const controls = doc.createElement("div");
  controls.className = "reference-window-controls";
  controls.innerHTML = `<select aria-label="Reference image"></select>
    <button type="button" aria-pressed="false" title="Show actual pixels">100%</button>`;
  const picker = controls.querySelector("select")!;
  const zoom = controls.querySelector("button")!;
  const frame = doc.createElement("div");
  frame.className = "reference-window-frame";
  const hint = doc.createElement("p");
  hint.setAttribute("role", "status");
  const image = doc.createElement("img");
  image.draggable = false;
  frame.append(hint, image);
  doc.body.append(controls, frame);
  let url: string | undefined;
  let images: readonly ReferenceImage[] = [];
  const revoke = () => {
    if (url) URL.revokeObjectURL(url);
    url = undefined;
  };
  const redraw = () => {
    revoke();
    const selected = images.find((item) => item.id === picker.value);
    image.hidden = !selected;
    hint.hidden = !!selected;
    controls.hidden = !selected;
    if (!selected) {
      image.removeAttribute("src");
      hint.textContent = "Import a PNG or JPEG in the editor’s References panel to view it here.";
      return;
    }
    url = URL.createObjectURL(new Blob([selected.bytes.slice()], { type: selected.mime }));
    image.alt = selected.name;
    image.src = url;
  };
  image.onerror = () => {
    if (!url) return;
    image.hidden = true;
    hint.hidden = false;
    hint.textContent = "Couldn’t display this image. Check the original in References.";
  };
  function refresh() {
    const current = references().filter((item) => item.mime !== "model/stl");
    if (current.length === images.length && current.every((item, i) => item === images[i])) return;
    const id = picker.value;
    images = current;
    picker.replaceChildren(...images.map((item) => new Option(item.name, item.id)));
    if (images.some((item) => item.id === id)) picker.value = id;
    redraw();
  }
  picker.onchange = redraw;
  zoom.onclick = () => {
    const actual = frame.classList.toggle("actual-size");
    zoom.setAttribute("aria-pressed", String(actual));
  };
  redraw();
  refresh();
  // Project replacement and reference edits can occur in the main window.
  const timer = window.setInterval(refresh, 500);
  return () => {
    window.clearInterval(timer);
    revoke();
  };
}

export function detachableWindows(port: Port) {
  const desktop = !matchMedia("(pointer: coarse) and (hover: none)").matches;
  const menu = document.querySelector<HTMLElement>('[data-project-menu="windows"]');
  if (menu) menu.hidden = !desktop;
  const dialog = document.createElement("dialog");
  dialog.id = "detachable-windows";
  dialog.setAttribute("aria-labelledby", "windows-title");
  dialog.innerHTML = `<h2 id="windows-title">Workspace windows</h2>
    <p>Move a window to another display or keep it beside the canvas.</p>
    <div class="window-choice"><strong>Layers</strong>
      <span>Edit the hierarchy, transforms and display settings.</span>
      <button type="button" data-window="layers">Detach layers</button>
    </div>
    <div class="window-choice"><strong>Reference images</strong>
      <span>Keep a project image in view at full size or fit it to the window.</span>
      <button type="button" data-window="images">Open viewer</button>
    </div>
    <p role="alert" hidden></p>
    <div class="dialog-actions"><button type="button">Done</button></div>`;
  document.body.append(dialog);
  const warning = dialog.querySelector<HTMLElement>('[role="alert"]')!;
  const children = new Map<Panel, () => void>();
  const layers = dialog.querySelector<HTMLButtonElement>('[data-window="layers"]')!;
  const images = dialog.querySelector<HTMLButtonElement>('[data-window="images"]')!;
  function refresh() {
    layers.textContent = children.has("layers") ? "Dock layers" : "Detach layers";
    images.textContent = children.has("images") ? "Close viewer" : "Open viewer";
  }
  function toggle(kind: Panel) {
    const existing = children.get(kind);
    if (existing) {
      existing();
      dialog.close();
      return;
    }
    const inspector = kind === "layers";
    // Open synchronously inside the click, and only move controls after success.
    const child = window.open(
      "",
      "_blank",
      `popup,width=${inspector ? 380 : 720},height=780,resizable,scrollbars`,
    );
    if (!child || child.closed) {
      warning.textContent = "Window blocked. Allow pop-ups for Pliant and try again.";
      warning.hidden = false;
      return;
    }
    dialog.close();
    child.opener = null;
    const doc = child.document;
    const name = inspector ? "Layers" : "Reference images";
    doc.title = `${name} — Pliant`;
    doc.documentElement.lang = document.documentElement.lang;
    const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (icon) {
      const link = doc.createElement("link");
      link.rel = "icon";
      link.href = icon.href;
      doc.head.append(link);
    }
    // about:blank does not reliably inherit service worker control. Copy the
    // already-loaded app CSS so no second request is needed while offline.
    for (const sheet of document.styleSheets) {
      if (sheet.href && new URL(sheet.href).origin !== location.origin) continue;
      const style = doc.createElement("style");
      style.textContent = Array.from(sheet.cssRules, (rule) =>
        !navigator.onLine && rule instanceof CSSImportRule ? "" : rule.cssText,
      ).join("\n");
      doc.head.append(style);
    }
    doc.body.className = "detached-workspace";
    const toolbar = doc.createElement("div");
    toolbar.className = "window-toolbar";
    toolbar.innerHTML = `<strong>${name}</strong><button type="button">Show editor</button>
      <button type="button">${inspector ? "Dock layers" : "Close viewer"}</button>`;
    doc.body.append(toolbar);
    const cleanup = inspector
      ? mountLayers(doc, port.layoutLayers)
      : mountImages(doc, port.references);
    // A discarded popup may skip pagehide. Keep the editor usable in that case.
    const check = window.setInterval(() => {
      if (child.closed) release();
    }, 500);
    function release() {
      if (children.get(kind) !== dock) return;
      children.delete(kind);
      window.clearInterval(check);
      cleanup();
      refresh();
    }
    function dock() {
      release();
      child?.close();
      window.focus();
    }
    children.set(kind, dock);
    child.addEventListener("pagehide", release, { once: true });
    const [editor, back] = toolbar.querySelectorAll("button");
    editor.onclick = () => window.focus();
    back.onclick = dock;
    // Avoid navigating away from a live panel if a user misses the canvas.
    for (const type of ["dragover", "drop"] as const)
      doc.addEventListener(
        type,
        (e) => {
          if (!e.dataTransfer?.types.includes("Files")) return;
          e.preventDefault();
          if (type === "drop") port.notify("Drop files on the main editor to import them.");
        },
        true,
      );
  }
  layers.onclick = () => toggle("layers");
  images.onclick = () => toggle("images");
  dialog.querySelector<HTMLButtonElement>(".dialog-actions button")!.onclick = () => dialog.close();
  function close() {
    dialog.close();
    for (const dock of children.values()) dock();
  }
  window.addEventListener("pagehide", close);
  return {
    show() {
      if (!desktop || !port.ready()) {
        port.notify("Open workspace windows when the desktop editor is ready.", true);
        return;
      }
      refresh();
      warning.hidden = true;
      dialog.showModal();
    },
    close,
    dispose() {
      window.removeEventListener("pagehide", close);
      close();
      dialog.remove();
    },
  };
}
