// All primary tool headers keep the native summary as the focus and toggle target.
// Submenus share the same trailing indicator, without a second row of icons.
const icons = {
  brush: "M9 13 18 3a2.1 2.1 0 0 1 3 3L11 15m-2-2c-5-1-4 5-7 7 7 2 11-1 9-5Z",
  detail:
    "M3 9V4a1 1 0 0 1 1-1h5m6 0h5a1 1 0 0 1 1 1v5m0 6v5a1 1 0 0 1-1 1h-5m-6 0H4a1 1 0 0 1-1-1v-5M8 8h8v8H8zM8 12h8m-4-4v8",
  region: "M12 3a9 9 0 1 0 9 9M12 12V3l9 9zM5 9h4M5 13h4m-2 4h8",
  stamp:
    "M3 21h18M4 17v-2a3 3 0 0 1 3-3h2c2-2-1-4-1-6a4 4 0 0 1 8 0c0 2-3 4-1 6h2a3 3 0 0 1 3 3v2z",
  settings: "M3 7h3m5 0h10M3 17h10m5 0h3M6 5h5v4H6zm7 10h5v4h-5z",
  primitive: "m12 2 9 5v10l-9 5-9-5V7zm0 10 9-5m-9 5L3 7m9 5v10",
  enclosure: "m3 7 9-5 9 5-9 5zM3 11v6l9 5 9-5v-6l-9 5zm9 5v6",
  component: "M5 5h14v14H5zm4 4h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3",
  assembly: "M3 5h7v5a3 3 0 1 1 0 4v5H3zM14 5h7v14h-7",
  measure: "m3 15 12-12 6 6L9 21zm4-4 3 3m0-6 2 2m1-5 3 3",
  reference:
    "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM3 17l5-5 4 4 4-5 5 5M9 8a1 1 0 1 1-2 0 1 1 0 0 1 2 0",
  background: "M2 14h20M5 18h14M8 21h8M6 11a6 6 0 0 1 12 0M12 1v1M3 5l1 1m16 0 1-1",
  light:
    "M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM12 2v2m0 16v2M5 5l1.5 1.5m11 11L19 19M2 12h2m16 0h2M5 19l1.5-1.5m11-11L19 5",
  sound: "M3 9h4l5-5v16l-5-5H3zm13-1a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14",
  shortcuts:
    "M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM6 9h.1m4 0h.1m4 0h.1m4 0h.1M6 12h.1m4 0h.1m4 0h.1m4 0h.1M8 15h8",
  tips: "M9 17v-1c0-2-4-3-4-7a7 7 0 0 1 14 0c0 4-4 5-4 7v1Zm1 4h4",
  news: "m10 3 2.5 7L20 12l-7.5 2.5L10 22l-2.5-7.5L1 12l6.5-2ZM19 2v5m-2.5-2.5h5",
  headset: "M5 6h14q3 0 3 4v5q0 3-3 3h-3c-2 0-2-3-4-3s-2 3-4 3H5q-3 0-3-3v-5q0-4 3-4ZM7 11h1m8 0h1",
};

/** Apply once, after the native summary and its plain-text title exist. */
export function decorateToolPanel(
  panel: HTMLDetailsElement,
  icon: keyof typeof icons,
  hint?: string,
) {
  const summary = panel.querySelector(":scope > summary");
  const title = summary?.firstChild;
  if (!summary || !title) throw new Error(`Missing tool heading: ${panel.id || icon}`);
  panel.classList.add("tool-panel");
  const label = document.createElement("span");
  label.className = "tool-label";
  const name = document.createElement("span");
  name.append(title);
  label.append(name);
  if (hint) {
    const description = document.createElement("small");
    description.textContent = hint;
    description.id = `hint-${panel.id || icon}`;
    summary.setAttribute("aria-describedby", description.id);
    description.setAttribute("aria-hidden", "true");
    label.append(description);
  }
  summary.prepend(label);
  summary.insertAdjacentHTML(
    "afterbegin",
    `<svg class="tool-symbol" viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[icon]}"/></svg>`,
  );
  return panel;
}

export function mountToolPanels(sidebar: HTMLElement) {
  function decorate(selector: string, icon: keyof typeof icons, hint?: string) {
    const panel = sidebar.querySelector<HTMLDetailsElement>(selector);
    if (!panel) throw new Error(`Missing tool panel: ${selector}`);
    return decorateToolPanel(panel, icon, hint);
  }
  const brush = decorate("#sculpt-brush", "brush");
  brush.querySelector(".tool-label")!.append(brush.querySelector("#brush-readout")!);
  decorate("#resolution-tools", "detail");
  decorate("#sculpt-regions", "region");
  decorate("#tool-settings", "settings", "Diameter and hardness");
  decorate("#shape-library", "stamp");

  // Match the DOM and keyboard order to the visible Build list.
  sidebar
    .querySelector("#sidebar-tools")
    ?.append(
      decorate("#sidebar-tools > .primitive-panel", "primitive", "Shapes, text and arrays"),
      decorate(".enclosure-panel", "enclosure", "Cases, lids and cutouts"),
      decorate("#component-panel", "component", "Boards and connectors"),
      decorate(".assembly-panel:not(.enclosure-panel)", "assembly", "Join parts and check fit"),
      decorate("#measurement-precision", "measure", "Dimensions and snapping"),
      decorate("#reference-panel", "reference", "Import images and STLs"),
    );

  decorate("#studio-view > .lighting-panel:first-child", "background");
  decorate("#studio-view > .lighting-panel:last-child", "light");
  decorate("#sculpt-sounds", "sound");
  decorate(".instructions", "shortcuts");
  decorate("#xr-tips-slot > details", "tips");
  decorate("#whats-new", "news");
  decorate(".xr-diagnostics", "headset");
}
