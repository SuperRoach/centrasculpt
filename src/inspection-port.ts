import type { Group, Ray } from "three";
import type { IndependentLayers } from "./independent-layers";
import type { VisualInspection } from "./visual-inspection";
import type { XRInspectionPort } from "./xr-visual-inspection";

type Host = {
  layers: () => IndependentLayers;
  root: Group;
  panel: HTMLDetailsElement;
  viewport: HTMLElement;
  canvas: HTMLCanvasElement;
  ray: (event: PointerEvent) => Ray;
  blocked: (desktop: boolean) => boolean;
  changed: () => void;
  message: (status: string) => void;
};

/** Only the entry point exists until a user opens Assembly or the World submenu.
 * The lifetime also guards late imports and controller events after session loss. */
export function createInspectionPort(host: Host): XRInspectionPort & { readonly desktop: boolean } {
  const { panel, canvas } = host;
  let lifetime: AbortController | undefined;
  let session: VisualInspection | undefined;
  let desktop = false,
    lastSync = 0;
  function close() {
    lifetime?.abort();
    lifetime = undefined;
    session?.dispose();
    session = undefined;
    if (desktop) panel.open = false;
    desktop = false;
  }
  function failed(error: unknown) {
    host.message(error instanceof Error ? error.message : "Could not open inspection.");
    close();
  }
  function bindInput(signal: AbortSignal) {
    window.addEventListener(
      "pointerdown",
      (event) => {
        if (event.target === canvas) {
          if (event.button !== 0) return;
          event.preventDefault();
          event.stopImmediatePropagation();
          if (session && !host.blocked(true)) void session.point(host.ray(event)).catch(failed);
        } else if (!panel.contains(event.target as Node)) close();
      },
      { capture: true, signal },
    );
    window.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "Escape" && !event.repeat) {
          event.preventDefault();
          event.stopImmediatePropagation();
          close();
          panel.querySelector("summary")?.focus({ preventScroll: true });
        } else if (panel.contains(event.target as Node)) {
          // Keep typing, keyboard navigation and option changes local to this panel.
          if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement)
            event.stopPropagation();
        } else if (!["Shift", "Alt", "Control", "Meta", "Tab"].includes(event.key)) close();
      },
      { capture: true, signal },
    );
  }
  async function open(fromDesktop: boolean) {
    if (lifetime) return;
    if (host.blocked(fromDesktop)) {
      if (fromDesktop) {
        host.message("Finish the current operation or preview before inspecting.");
        panel.open = false;
      }
      return;
    }
    const editor = host.layers();
    lifetime = new AbortController();
    const { signal } = lifetime;
    desktop = fromDesktop;
    if (desktop) bindInput(signal);
    try {
      const [{ VisualInspection }, view] = await Promise.all([
        import("./visual-inspection"),
        desktop ? import("./inspection-ui") : undefined,
      ]);
      if (signal.aborted) return;
      if (editor !== host.layers() || host.blocked(fromDesktop)) return close();
      let render: (() => void) | undefined;
      session = new VisualInspection(editor, host.root, () => render?.(), host.changed);
      render = view?.inspectionUI(panel, host.viewport, session, signal, close);
    } catch (error) {
      if (!signal.aborted) failed(error);
    }
  }
  panel.ontoggle = () => {
    if (panel.open) void open(true);
    else if (desktop) close();
  };
  return {
    get active() {
      return !!lifetime;
    },
    get desktop() {
      return desktop;
    },
    open: () => open(false),
    close,
    sync: () => {
      if (!session) return;
      const now = performance.now();
      if (now - lastSync < 100) return;
      lastSync = now;
      if (desktop && (!panel.open || !panel.getClientRects().length)) return close();
      session.sync();
    },
    point: (ray) => session?.point(ray).catch(failed),
    controls: () => session?.controls() ?? { status: "Opening inspection…", actions: [] },
    activate: (id) => session?.activate(id).catch(failed),
  };
}
