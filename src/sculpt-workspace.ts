import { desktopGuide, headsetGuide } from "./sculpt-guide";

export function mountWorkspace(returnToBrush: () => void, frameAll: () => void) {
  const sidebar = document.querySelector<HTMLElement>("main > aside")!;
  const brush = document.querySelector<HTMLDetailsElement>("#sculpt-brush")!;
  const tools = document.getElementById("sidebar-tools")!;
  const panel = document.createElement("div");
  panel.className = "workspace-panel";
  panel.innerHTML = `<div class="workspace-tabs" role="group" aria-label="Workspace">
    <button type="button" id="sculpt-layout">Sculpt</button>
    <button type="button" id="build-layout">Build</button>
  </div>
  <div class="first-strokes" hidden><div><strong></strong><button type="button" aria-label="Dismiss sculpting tips">×</button></div><p role="status"></p></div>
  <div class="canvas-actions"><button type="button" id="frame-all">Frame sculpture</button><button type="button" id="toggle-layers" aria-expanded="true">Layers</button></div>`;
  sidebar.querySelector("h1")!.replaceWith(panel);
  const tips = panel.querySelector<HTMLElement>(".first-strokes")!;
  function paintGuide() {
    tips.hidden = !desktopGuide.text;
    tips.querySelector("strong")!.textContent =
      `Getting started · ${desktopGuide.count + 1} of ${desktopGuide.total}`;
    tips.querySelector("p")!.textContent = desktopGuide.text;
  }
  desktopGuide.changed = paintGuide;
  paintGuide();
  tips.querySelector("button")!.onclick = () => desktopGuide.reset(true);
  const sculpt = panel.querySelector<HTMLButtonElement>("#sculpt-layout")!;
  const build = panel.querySelector<HTMLButtonElement>("#build-layout")!;
  const layers = panel.querySelector<HTMLButtonElement>("#toggle-layers")!;
  function showLayers(open: boolean) {
    layers.setAttribute("aria-expanded", String(open));
    document.body.classList.toggle("canvas-wide", !open);
  }
  layers.onclick = () => showLayers(layers.getAttribute("aria-expanded") !== "true");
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
      brush.before(tools);
      showLayers(true);
    } else {
      brush.after(tools);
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
    returnToBrush();
  };
  document.querySelector("#radius")!.addEventListener("input", () => desktopGuide.mark("size"));
}
