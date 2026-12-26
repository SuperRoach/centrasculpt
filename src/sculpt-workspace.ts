import { desktopGuide, headsetGuide, type sculptTarget, selectionAdvice } from "./sculpt-guide";
import { mountToolPanels } from "./tool-panels";
import { createWorkspaceTabs, type Workspace } from "./workspace-tabs";

export function mountWorkspace(returnToBrush: () => void, onSwitch: () => void) {
  const sidebar = document.querySelector<HTMLElement>("main > aside")!;
  const brush = document.querySelector<HTMLDetailsElement>("#sculpt-brush")!;
  mountToolPanels(sidebar);
  const panel = document.createElement("div");
  panel.className = "workspace-panel";
  const { element, buttons, select, toolsFor } = createWorkspaceTabs();
  const { sculpt, build, studio } = buttons;
  panel.innerHTML = `<div class="first-strokes" hidden><div><strong></strong><span></span><button type="button" aria-label="Dismiss sculpting tips">×</button></div><p role="status"></p><button type="button" id="guide-sphere" hidden>New project with a sphere…</button></div>`;
  panel.prepend(element);
  sidebar.querySelector("h1")!.replaceWith(panel);
  const tips = panel.querySelector<HTMLElement>(".first-strokes")!;
  let target: ReturnType<typeof sculptTarget> = "clay";
  let brushActive = true;
  let adding = true;
  const sphere = panel.querySelector<HTMLButtonElement>("#guide-sphere")!;
  sphere.onclick = () => document.getElementById("new-project")!.click();
  let sweep: Animation | undefined;
  let finishTimer: number | undefined;
  let pip = false;
  let pipDismissed = false;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  function paintGuide() {
    if (finishTimer !== undefined) return;
    if (pip) {
      tips.hidden = pipDismissed;
      tips.querySelector("strong")!.textContent = "Sculpt Pip";
      tips.querySelector("span")!.textContent = "";
      tips.querySelector("p")!.textContent =
        "Try Add on the Wonky horn. Use Layers to choose another part, or Undo to try again.";
      sphere.hidden = true;
      return;
    }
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
        : !advice && desktopGuide.action === "inspect" && navigator.maxTouchPoints > 0
          ? "Drag empty space to turn the clay. Pinch to zoom or slide two fingers to pan."
          : !advice && desktopGuide.action === "undo" && navigator.maxTouchPoints > 0
            ? "Tap with two fingers to undo. Redo brings your change back."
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
    if (pip) {
      pipDismissed = true;
      tips.hidden = true;
      sculpt.focus();
      return;
    }
    desktopGuide.reset(true);
    sculpt.focus();
  };
  let current: Workspace = "sculpt";
  const layers = document.querySelector<HTMLButtonElement>("#toggle-layers")!;
  const layerPanel = document.querySelector<HTMLElement>("main > .layers-panel")!;
  const closeLayers = document.getElementById("close-layers")!;
  const mobile = window.matchMedia("(max-width: 760px)");
  function showLayers(open: boolean) {
    const detached = layerPanel.ownerDocument !== document;
    if (detached) open = false;
    layers.setAttribute("aria-label", detached ? "Show Layers window" : "Layers");
    if (detached) layers.removeAttribute("aria-controls");
    else layers.setAttribute("aria-controls", layerPanel.id);
    layers.setAttribute("aria-expanded", String(open));
    layers.dataset.hint = detached ? "Show Layers window" : open ? "Hide Layers" : "Show Layers";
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
    if (pip) {
      pip = false;
      paintGuide();
    }
    if (!starter) return;
    starter = false;
    layoutLayers();
  }
  compact.addEventListener("change", layoutLayers);
  function toggleLayers() {
    if (layerPanel.ownerDocument !== document) {
      layerPanel.ownerDocument.defaultView?.focus();
      return;
    }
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
    const leaving = toolsFor(current);
    const restoreFocus = leaving.contains(document.activeElement);
    for (const tool of leaving.querySelectorAll<HTMLDetailsElement>(
      ".primitive-panel, .enclosure-panel, #component-panel, #shape-library, #sculpt-regions, .lighting-panel",
    ))
      tool.open = false;
    current = next;
    layout();
    onSwitch();
    if (restoreFocus) buttons[current].focus({ preventScroll: true });
  }
  function layout() {
    sidebar.scrollTop = 0;
    select(current);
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
    pip = false;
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
    pip: () => {
      pip = true;
      pipDismissed = false;
      activateSculpt();
      paintGuide();
    },
    layoutLayers,
    updateGuide,
    finishStarter,
    get sculpting() {
      return current === "sculpt";
    },
  };
}
