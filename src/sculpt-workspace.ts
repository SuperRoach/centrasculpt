import { desktopGuide, headsetGuide, type sculptTarget, selectionAdvice } from "./sculpt-guide";

export function mountWorkspace(returnToBrush: () => void, frameAll: () => void, flip: () => void) {
  const sidebar = document.querySelector<HTMLElement>("main > aside")!;
  const brush = document.querySelector<HTMLDetailsElement>("#sculpt-brush")!;
  const tools = document.getElementById("sidebar-tools")!;
  const panel = document.createElement("div");
  panel.className = "workspace-panel";
  panel.innerHTML = `<div class="workspace-tabs" role="group" aria-label="Workspace">
    <button type="button" id="sculpt-layout">Sculpt</button>
    <button type="button" id="build-layout">Build</button>
  </div>
  <div class="first-strokes" hidden><div><strong></strong><button type="button" aria-label="Dismiss sculpting tips">×</button></div><p role="status"></p><button type="button" id="guide-sphere" hidden>New project with a sphere…</button></div>
  <div class="canvas-actions"><button type="button" id="frame-all">Frame sculpture</button><button type="button" id="flip-view">Flip view</button><button type="button" id="toggle-layers" aria-expanded="true">Layers</button></div>`;
  sidebar.querySelector("h1")!.replaceWith(panel);
  const tips = panel.querySelector<HTMLElement>(".first-strokes")!;
  let target: ReturnType<typeof sculptTarget> = "clay";
  let brushActive = true;
  const sphere = panel.querySelector<HTMLButtonElement>("#guide-sphere")!;
  sphere.onclick = () => document.getElementById("new-project")!.click();
  let sweep: Animation | undefined;
  let finishTimer: number | undefined;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  function paintGuide() {
    if (finishTimer !== undefined) return;
    tips.hidden = !desktopGuide.text;
    if (tips.hidden) return;
    tips.querySelector("strong")!.textContent =
      `Getting started · ${desktopGuide.count + 1} of ${desktopGuide.total}`;
    const advice = selectionAdvice(target);
    sphere.hidden = !advice;
    tips.querySelector("p")!.textContent =
      !advice && !brushActive
        ? "Choose Sculpt to return to your brush."
        : desktopGuide.prompt(target);
  }
  desktopGuide.changed = (advanced) => {
    window.clearTimeout(finishTimer);
    finishTimer = undefined;
    if (!advanced) {
      if (!desktopGuide.count || !desktopGuide.action) sweep?.cancel();
      paintGuide();
      return;
    }
    if (!desktopGuide.action) {
      tips.querySelector("strong")!.textContent = "Getting started · Complete";
      tips.querySelector("p")!.textContent = `You finished all ${desktopGuide.total} steps!`;
      sphere.hidden = true;
      finishTimer = window.setTimeout(() => {
        finishTimer = undefined;
        paintGuide();
      }, 1500);
    } else paintGuide();
    if (reducedMotion.matches) return;
    sweep?.cancel();
    sweep = tips.animate(
      { backgroundPosition: ["100% 50%", "0% 50%"] },
      { duration: 680, easing: "ease-in-out" },
    );
  };
  paintGuide();
  tips.querySelector("button")!.onclick = () => {
    desktopGuide.reset(true);
    sculpt.focus();
  };
  const sculpt = panel.querySelector<HTMLButtonElement>("#sculpt-layout")!;
  const build = panel.querySelector<HTMLButtonElement>("#build-layout")!;
  const layers = panel.querySelector<HTMLButtonElement>("#toggle-layers")!;
  const layerPanel = document.querySelector<HTMLElement>(".layers-panel")!;
  function showLayers(open: boolean) {
    layers.setAttribute("aria-expanded", String(open));
    document.body.classList.toggle("canvas-wide", !open);
  }
  const compact = window.matchMedia("(max-width: 1080px)");
  let autoLayers = true;
  showLayers(!compact.matches);
  compact.addEventListener("change", () => {
    if (autoLayers && !document.body.classList.contains("build-layout"))
      showLayers(!compact.matches);
  });
  layers.onclick = () => {
    if (layerPanel.ownerDocument !== document) {
      layerPanel.ownerDocument.defaultView?.focus();
      return;
    }
    autoLayers = false;
    const open = layers.getAttribute("aria-expanded") !== "true";
    showLayers(open);
    if (open && window.matchMedia("(max-width: 760px)").matches)
      layerPanel.scrollIntoView({ block: "start" });
  };
  panel.querySelector<HTMLButtonElement>("#flip-view")!.onclick = flip;
  panel.querySelector<HTMLButtonElement>("#frame-all")!.onclick = frameAll;
  const history = document.querySelector<HTMLElement>(".history-buttons")!;
  history.classList.add("workspace-history");
  panel.append(history);
  const modes = brush.querySelector<HTMLElement>(".modes")!;
  const more = document.createElement("button");
  more.type = "button";
  more.id = "more-brushes";
  const expand = (open: boolean) => {
    modes.classList.toggle("compact-brushes", !open);
    more.textContent = open ? "Fewer brushes" : "More brushes";
    more.setAttribute("aria-expanded", String(open));
  };
  more.onclick = () => expand(modes.classList.contains("compact-brushes"));
  expand(false);
  modes.after(more);
  const shortcuts = document.createElement("div");
  shortcuts.className = "build-shortcuts";
  for (const [name, selector] of [
    ["Enclosure", ".enclosure-panel"],
    ["Components", "#component-panel"],
    ["Primitives", ":scope > .primitive-panel"],
    ["Assembly", ".assembly-panel:not(.enclosure-panel)"],
  ]) {
    const target = tools.querySelector<HTMLDetailsElement>(selector);
    if (!target) continue;
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = name;
    button.onclick = () => {
      const parent = target.parentElement?.closest("details");
      if (parent) parent.open = true;
      target.open = true;
      target.querySelector("summary")?.focus({ preventScroll: true });
      target.scrollIntoView({ block: "start" });
    };
    shortcuts.append(button);
  }
  panel.append(shortcuts);
  function layout(building: boolean) {
    sidebar.scrollTop = 0;
    document.body.classList.toggle("build-layout", building);
    sculpt.setAttribute("aria-pressed", String(!building));
    build.setAttribute("aria-pressed", String(building));
    if (building) {
      document.getElementById("shape-library-slot")!.after(tools, brush);
      showLayers(true);
    } else {
      panel.after(brush);
      document.getElementById("shape-library-slot")!.after(tools);
      brush.open = true;
    }
  }
  build.onclick = () => layout(true);
  sculpt.onclick = () => {
    layout(false);
    returnToBrush();
  };
  layout(false);
  document.getElementById("replay-guide")!.onclick = () => {
    desktopGuide.reset();
    headsetGuide.reset();
    layout(false);
    sculpt.focus();
    returnToBrush();
  };
  document.querySelector("#radius")!.addEventListener("input", () => desktopGuide.mark("size"));
  return (next: typeof target, active: boolean) => {
    if (next === target && active === brushActive) return;
    target = next;
    brushActive = active;
    paintGuide();
  };
}
