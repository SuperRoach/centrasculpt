// A dev-only gallery. All example state is local to this page.
import standard from "../docs/DESKTOP_UI.md?raw";
import { bindMark, markSvg } from "../src/pliant-mark.js";
import { decorateToolPanel } from "../src/tool-panels";
import {
  cameraControls,
  historyControls,
  layersToggle,
  mountCameraBar,
  viewIcon,
} from "../src/view-controls";
import { createViewportTools } from "../src/viewport-tools";
import { createWorkspaceTabs } from "../src/workspace-tabs";

const find = (selector) => document.querySelector(selector);
find("#project-menu-toggle").insertAdjacentHTML("afterbegin", markSvg);
bindMark(find("#project-menu-toggle .pliant-mark"));
const projectMenu = find("#project-menu");
projectMenu.addEventListener("beforetoggle", (event) => {
  if (event.newState === "open") find("#project-menu details").open = false;
});
projectMenu.addEventListener("click", (event) => {
  if (event.target.closest("a")) projectMenu.hidePopover();
});
const tabs = createWorkspaceTabs();
find(".workspace-panel").prepend(tabs.element);
for (const [name, button] of Object.entries(tabs.buttons)) button.onclick = () => tabs.select(name);
tabs.select("sculpt");
decorateToolPanel(find("#dimensions"), "measure", "Size and distances");
decorateToolPanel(find("#lighting"), "light");

const camera = find("#camera-example");
camera.innerHTML = cameraControls;
let angle = "Perspective";
let flipped = false;
const syncCamera = mountCameraBar({
  chooseView(view) {
    angle = view;
    flipped = false;
    updateView(angle);
  },
  fitAll() {
    camera.dataset.fit = "all";
    updateView("Fit all");
  },
  fitSelected() {
    camera.dataset.fit = "selected";
    updateView("Fit selected");
  },
  flip() {
    flipped = !flipped;
    if (angle === "Top" || angle === "Bottom") angle = angle === "Top" ? "Bottom" : "Top";
    updateView(flipped ? "Opposite view" : "Original side");
  },
});
function updateView(text) {
  camera.dataset.flipped = String(flipped);
  syncCamera(angle, flipped);
  find("#view-state").textContent = text;
}
const shading = document.querySelectorAll("[data-render-style]");
for (const button of shading) {
  button.onclick = () => {
    for (const choice of shading) choice.setAttribute("aria-pressed", String(choice === button));
    camera.dataset.shading = button.dataset.renderStyle;
    updateView(`${angle} · ${button.textContent}`);
  };
}
shading[0].click();

let tool = "add";
let mode = "sculpt";
const brushSettings = { colour: "#e34b45", radius: 0.22, strength: 0.35 };
const tools = createViewportTools(
  find("#viewport"),
  (next) => {
    tool = next;
    mode = "sculpt";
    updateTool();
  },
  (next) => {
    mode = next;
    updateTool();
  },
  {
    colour: (colour) => {
      brushSettings.colour = colour;
      updateTool();
    },
    brush: (field, value) => {
      brushSettings[field] = value;
      updateTool();
    },
  },
);
function updateTool() {
  tools.sync(tool, mode, true, false, {
    ...brushSettings,
    brush: tool[0].toUpperCase() + tool.slice(1),
    size: `${Math.round(brushSettings.radius * 2 * 100)} mm`,
    layer: "Base",
    paused: false,
  });
}
updateTool();

find("#layers-example").innerHTML = layersToggle;
const toggle = find("#toggle-layers");
const close = find("#close-layers");
close.innerHTML = viewIcon("close");
function showLayers(open) {
  find("#layers-panel").hidden = !open;
  toggle.setAttribute("aria-expanded", String(open));
  toggle.dataset.hint = open ? "Hide Layers" : "Show Layers";
  document.body.classList.toggle("canvas-wide", !open);
}
toggle.onclick = () => showLayers(find("#layers-panel").hidden);
close.onclick = () => {
  showLayers(false);
  toggle.focus();
};
showLayers(false);

find(".demo-header").insertAdjacentHTML("beforeend", historyControls);
const undo = find("#undo");
const redo = find("#redo");
function showStroke(present) {
  undo.disabled = !present;
  redo.disabled = present;
  find("#history-state").textContent = present ? "One brush stroke" : "Stroke undone";
}
undo.onclick = () => showStroke(false);
redo.onclick = () => showStroke(true);
showStroke(true);
for (const button of document.querySelectorAll(".dialog-actions button"))
  button.onclick = () => {
    find("#action-state").textContent = `${button.textContent} selected · Example only`;
  };

// The guide is the only copy of each snippet.
const examples = new Map();
for (const section of standard.split(/^### /m).slice(1)) {
  const heading = section.split("\n")[0];
  const blocks = Array.from(section.matchAll(/^```\w+\n([\s\S]*?)\n```/gm), (match) => match[1]);
  examples.set(heading, blocks.join("\n\n"));
}
const sources = {
  navigation: "src/workspace-tabs.ts",
  panels: "src/tool-panels.ts",
  menus: "src/fluid-interface.ts · src/viewport-tools.ts · src/view-controls.ts",
  layers: "src/sculpt-workspace.ts",
  history: "src/view-controls.ts",
  actions: "src/tool-panels.css",
};
for (const article of document.querySelectorAll("article")) {
  const title = article.querySelector("h3").textContent;
  const snippet = examples.get(title);
  if (!snippet) throw new Error(`Missing example for ${title}`);
  const details = document.createElement("details");
  details.className = "source";
  details.innerHTML = `<summary>View code</summary>
    <div class="snippet"><code></code><button type="button">Copy code</button></div>
    <pre tabindex="0"><code></code></pre>`;
  details.querySelector("summary").setAttribute("aria-label", `View code for ${title}`);
  details.querySelector(".snippet code").textContent = sources[article.id];
  const code = details.querySelector("pre code");
  code.textContent = snippet;
  const copy = details.querySelector("button");
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(snippet);
      copy.textContent = "Copied";
    } catch {
      window.getSelection().selectAllChildren(code);
      copy.textContent = "Selected · Press Cmd/Ctrl+C";
    }
  };
  copy.onblur = () => {
    copy.textContent = "Copy code";
  };
  article.append(details);
}

const links = [...document.querySelectorAll("nav a")];
function updateIndex() {
  const current =
    links.findLast((link) => find(link.hash).getBoundingClientRect().top <= 42) ?? links[0];
  const atEnd = scrollY + innerHeight >= document.documentElement.scrollHeight - 2;
  const target = links.find((link) => link.hash === location.hash);
  const last = target && find(target.hash).getBoundingClientRect().top >= 0 ? target : links.at(-1);
  for (const link of links) {
    const active = atEnd ? link === last : current === link;
    if (active) link.setAttribute("aria-current", "location");
    else link.removeAttribute("aria-current");
  }
}
window.addEventListener("scroll", updateIndex, { passive: true });
window.addEventListener("resize", updateIndex);
window.addEventListener("hashchange", updateIndex);
updateIndex();
