import { desktopGuide, headsetGuide, type sculptTarget, selectionAdvice } from "./sculpt-guide";
import { mountToolPanels } from "./tool-panels";

type Workspace = "sculpt" | "build" | "studio";

export function mountWorkspace(returnToBrush: () => void, onSwitch: () => void) {
  const sidebar = document.querySelector<HTMLElement>("main > aside")!;
  const brush = document.querySelector<HTMLDetailsElement>("#sculpt-brush")!;
  mountToolPanels(sidebar);
  const panel = document.createElement("div");
  panel.className = "workspace-panel";
  panel.innerHTML = `<div class="workspace-tabs" role="group" aria-label="Workspace">
    <button type="button" id="sculpt-layout" aria-controls="sculpt-tools">Sculpt</button>
    <button type="button" id="build-layout" aria-controls="sidebar-tools">Build</button>
    <button type="button" id="studio-layout" aria-controls="studio-tools">Settings</button>
  </div>
  <div class="first-strokes" hidden><div><strong></strong><span></span><button type="button" aria-label="Dismiss sculpting tips">×</button></div><p role="status"></p><button type="button" id="guide-sphere" hidden>New project with a sphere…</button></div>`;
  sidebar.querySelector("h1")!.replaceWith(panel);
  const tips = panel.querySelector<HTMLElement>(".first-strokes")!;
  let target: ReturnType<typeof sculptTarget> = "clay";
  let brushActive = true;
  let adding = true;
  const sphere = panel.querySelector<HTMLButtonElement>("#guide-sphere")!;
  sphere.onclick = () => document.getElementById("new-project")!.click();
  let sweep: Animation | undefined;
  let finishTimer: number | undefined;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  function paintGuide() {
    if (finishTimer !== undefined) return;
    tips.hidden = !desktopGuide.text;
    if (tips.hidden) return;
    const advice = selectionAdvice(target);
    const first = desktopGuide.action === "add" && target === "clay" && brushActive;
    tips.querySelector("strong")!.textContent = first ? "Make two eyes" : "Getting started";
    tips.querySelector("span")!.textContent = `${desktopGuide.count + 1} / ${desktopGuide.total}`;
    sphere.hidden = !advice;
    tips.querySelector("p")!.textContent =
      !advice && !brushActive
        ? "Choose Sculpt to return to your brush."
        : first && !adding
          ? "Choose Add. Hold on the sphere for one eye, then repeat beside it."
          : desktopGuide.prompt(target);
  }
  desktopGuide.changed = (advanced) => {
    window.clearTimeout(finishTimer);
    finishTimer = undefined;
    if (!desktopGuide.action) finishStarter();
    if (!advanced) {
      if (!desktopGuide.count || !desktopGuide.action) sweep?.cancel();
      paintGuide();
      return;
    }
    if (!desktopGuide.action) {
      tips.querySelector("strong")!.textContent = "Getting started · Complete";
      tips.querySelector("span")!.textContent = "";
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
  const studio = panel.querySelector<HTMLButtonElement>("#studio-layout")!;
  const tabs = { sculpt, build, studio };
  function controls(button: HTMLButtonElement) {
    const id = button.getAttribute("aria-controls");
    const stack = id && document.getElementById(id);
    if (!stack) throw new Error(`Missing tool group for ${button.id}`);
    return stack;
  }
  let current: Workspace = "sculpt";
  const layers = document.querySelector<HTMLButtonElement>("#toggle-layers")!;
  const closeLayers = document.getElementById("close-layers")!;
  const mobile = window.matchMedia("(max-width: 760px)");
  function showLayers(open: boolean) {
    layers.setAttribute("aria-expanded", String(open));
    layers.dataset.hint = open ? "Hide Layers" : "Show Layers";
    document.body.classList.toggle("canvas-wide", !open);
  }
  const compact = window.matchMedia("(max-width: 1080px)");
  // Build often needs the layer hierarchy. Remember that choice separately so
  // a trip to Build never changes the user's canvas width back in Sculpt.
  let starter = !!desktopGuide.action;
  const layerChoice: { build?: boolean; canvas?: boolean } = {};
  function layoutLayers() {
    showLayers(
      current === "build"
        ? (layerChoice.build ?? true)
        : (layerChoice.canvas ?? (!starter && !compact.matches)),
    );
  }
  function finishStarter() {
    if (!starter) return;
    starter = false;
    layoutLayers();
  }
  compact.addEventListener("change", layoutLayers);
  function toggleLayers() {
    const open = layers.getAttribute("aria-expanded") !== "true";
    layerChoice[current === "build" ? "build" : "canvas"] = open;
    showLayers(open);
    if (!mobile.matches) return;
    document.getElementById(open ? "layers-panel" : "viewport")!.scrollIntoView({ block: "start" });
    (open ? closeLayers : layers).focus({ preventScroll: true });
  }
  layers.onclick = closeLayers.onclick = toggleLayers;

  const history = document.querySelector<HTMLElement>(".workspace-history")!;
  const narrowHeader = window.matchMedia("(max-width: 920px)");
  function placeHistory() {
    const focused = document.activeElement;
    if (narrowHeader.matches) tips.before(history);
    else document.getElementById("xr-entry-slot")!.before(history);
    if (focused instanceof HTMLElement && history.contains(focused))
      focused.focus({ preventScroll: true });
  }
  narrowHeader.addEventListener("change", placeHistory);
  placeHistory();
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
  function show(next: Workspace) {
    if (next === current) return;
    // A hidden preview can still claim the pointer. Close its disclosure so
    // the tool's normal toggle handler can release the viewport.
    const leaving = controls(tabs[current]);
    const restoreFocus = leaving.contains(document.activeElement);
    for (const tool of leaving.querySelectorAll<HTMLDetailsElement>(
      ".primitive-panel, .enclosure-panel, #component-panel, #shape-library, #sculpt-regions, .lighting-panel",
    ))
      tool.open = false;
    current = next;
    layout();
    onSwitch();
    if (restoreFocus) tabs[current].focus({ preventScroll: true });
  }
  function layout() {
    sidebar.scrollTop = 0;
    for (const [name, button] of Object.entries(tabs)) {
      button.setAttribute("aria-pressed", String(name === current));
      controls(button).hidden = name !== current;
    }
    panel.classList.toggle("show-guide", current === "sculpt");
    layoutLayers();
    if (current === "sculpt") brush.open = true;
  }
  build.onclick = () => show("build");
  studio.onclick = () => show("studio");
  function activateSculpt() {
    show("sculpt");
    sidebar.scrollTop = 0;
    brush.open = true;
    returnToBrush();
  }
  sculpt.onclick = activateSculpt;
  layout();
  document.getElementById("replay-guide")!.onclick = () => {
    desktopGuide.reset();
    headsetGuide.reset();
    activateSculpt();
    sculpt.focus();
  };
  document.querySelector("#radius")!.addEventListener("input", () => desktopGuide.mark("size"));
  function updateGuide(next: typeof target, active: boolean, add: boolean) {
    if (next === target && active === brushActive && add === adding) return;
    adding = add;
    target = next;
    brushActive = active;
    brush.classList.toggle("inactive", !active);
    paintGuide();
  }
  return {
    show,
    updateGuide,
    finishStarter,
    get sculpting() {
      return current === "sculpt";
    },
  };
}
