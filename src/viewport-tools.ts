import { BRUSH_RADIUS_LIMITS } from "./brush-settings";
import { resizeFluidLabel, setFluidCaption } from "./fluid-interface";
import type { EditorMode } from "./interaction";
export type WorkspaceTool = "add" | "subtract" | "brush" | "boolean" | "smooth" | "paint" | "tube";
type Option = { id: string; label: string; shortcut?: string; icon: string };
const icons: Record<string, string> = {
  add: '<path d="M3 19c2-4 5-6 9-6s7 2 9 6M3 22h18M9 16l1-5.5 7-8.2 4.1 3.5-7.2 8zM10.5 10l3.8 3.3M2.5 6H8M5.25 3.25v5.5"/>',
  subtract: '<path d="M3 13c2.6 0 3.5 6 9 6s6.5-6 9-6M3 22h18M6 6h12"/>',
  tube: '<path d="M4 18c0-12 16 12 16-12"/><circle cx="4" cy="18" r="2"/><circle cx="20" cy="6" r="2"/>',
  brush: '<path d="M4 19c2-4 4-5 8-5s6 2 8 5M4 21h16M14 4l6 6-6 6-4 1 1-4zM13 6l6 6"/>',
  paint:
    '<path d="M12 3a9 9 0 1 0 0 18h1a2 2 0 0 0 1-3.7 1.5 1.5 0 0 1 1-2.8h2A4 4 0 0 0 21 10c0-4-4-7-9-7Z"/><circle cx="7.5" cy="10" r="1"/><circle cx="11" cy="7" r="1"/><circle cx="15.5" cy="8" r="1"/>',
  smooth: '<path d="M3 8c3-5 6 5 9 0s6 5 9 0 M3 15c3-5 6 5 9 0s6 5 9 0"/>',
  boolean:
    '<rect x="3" y="5" width="12" height="12" rx="2"/><rect x="9" y="9" width="12" height="12" rx="2"/>',
  translate: '<path d="M12 2v20 M2 12h20 M8 6l4-4 4 4 M8 18l4 4 4-4 M6 8l-4 4 4 4 M18 8l4 4-4 4"/>',
  rotate: '<path d="M20 7A9 9 0 1 0 21 15 M20 2v6h-6"/>',
  scale: '<path d="M9 3H3v6 M15 21h6v-6 M3 3l7 7 M21 21l-7-7"/>',
};
export const toolIcon = (name: string) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true">${icons[name]}</svg>`;
/** Scene-independent UI. Buttons live beside, never inside, the WebGL canvas. */
export function createViewportTools(
  host: HTMLElement,
  chooseWorkspace: (tool: WorkspaceTool) => void,
  chooseLayer: (mode: EditorMode) => void,
  settings?: {
    colour: (value: string) => void;
    brush: (field: "radius" | "strength", value: number) => void;
  },
) {
  const root = document.createElement("nav");
  root.className = "viewport-tools";
  root.setAttribute("aria-label", "Canvas tools");
  host.append(root);
  const workspace: Option[] = [
    { id: "add", label: "Add", icon: "add" },
    { id: "subtract", label: "Subtract", icon: "subtract" },
    { id: "smooth", label: "Smooth", icon: "smooth" },
    { id: "paint", label: "Paint", icon: "paint" },
    { id: "tube", label: "Tube", icon: "tube" },
    { id: "boolean", label: "Boolean", icon: "boolean" },
  ];
  const layer: Option[] = [
    { id: "translate", label: "Move", shortcut: "W", icon: "translate" },
    { id: "rotate", label: "Rotate", shortcut: "E", icon: "rotate" },
    { id: "scale", label: "Scale", shortcut: "R", icon: "scale" },
  ];
  const indicator = host.querySelector<HTMLButtonElement>("#active-tool")!;
  const title = indicator.querySelector("strong")!;
  const subtitle = indicator.querySelector("span")!;
  let choices = false;
  let config: {
    colour: string;
    radius: number;
    strength: number;
    brush: string;
    size: string;
    layer: string;
    paused: boolean;
    preview?: string;
    activity?: string;
  };
  let opened: string | null = null,
    modeValue: EditorMode = "sculpt",
    workspaceValue: WorkspaceTool = "brush",
    layerValue = "translate",
    busy = false,
    editable = true;
  for (const [id, title, options] of [
    ["workspace", "Sculpt tools", workspace],
    ["layer", "Layer transforms", layer],
  ] as const) {
    const wheel = document.createElement("div");
    wheel.className = "tool-wheel";
    wheel.dataset.wheel = id;
    wheel.innerHTML = `
      <button type="button" class="wheel-toggle fluid-control" aria-expanded="false" aria-controls="${id}-wheel-menu">
        <span class="fluid-symbol"><span class="wheel-icon"></span><span class="wheel-chevron" aria-hidden="true"></span></span>
        <span class="fluid-caption wheel-caption"><span class="fluid-text"></span></span>
      </button>
      <div class="wheel-menu" id="${id}-wheel-menu" role="group" aria-label="${title}" hidden>
        <div class="wheel-heading">${title}</div>
        ${options.map((option) => `<button type="button" class="wheel-option" data-wheel-option="${option.id}" aria-label="${option.label}${id === "layer" ? " layer" : ""}" aria-pressed="false">${toolIcon(option.icon)}${option.label}${option.shortcut ? `<kbd>${option.shortcut}</kbd>` : ""}</button>`).join("")}
      </div>`;
    root.append(wheel);
    if (id === "workspace") {
      const panel = document.createElement("div");
      panel.className = "viewport-tool-settings";
      panel.id = "viewport-brush-settings";
      panel.setAttribute("role", "group");
      panel.setAttribute("aria-label", "Brush settings");
      panel.hidden = true;
      panel.innerHTML = `<div class="tool-settings-heading"><strong></strong><button type="button" class="choose-tools">Tools</button></div><label class="paint-picker-label">Paint colour<input type="color" aria-label="Paint colour" value="#e34b45"></label><label>Brush size <output class="tool-radius-value"></output><input class="tool-radius" type="range" aria-label="Brush size" min="${BRUSH_RADIUS_LIMITS.min}" max="${BRUSH_RADIUS_LIMITS.max}" step="0.01"></label><label>Strength <output class="tool-strength-value"></output><input class="tool-strength" type="range" aria-label="Tool strength" min="0.01" max="1" step="0.01"></label>`;
      wheel.append(panel);
      panel.querySelector<HTMLButtonElement>(".choose-tools")!.onclick = () => {
        choices = true;
        paint();
        focusChoice(wheel);
      };
      panel.querySelector<HTMLInputElement>("[type=color]")!.oninput = (event) =>
        settings?.colour((event.target as HTMLInputElement).value);
      for (const field of ["radius", "strength"] as const)
        panel.querySelector<HTMLInputElement>(`.tool-${field}`)!.oninput = (event) =>
          settings?.brush(field, Number((event.target as HTMLInputElement).value));
    }

    const toggle = wheel.querySelector<HTMLButtonElement>(".wheel-toggle")!;
    toggle.addEventListener("click", () => {
      opened = opened === id ? null : id;
      choices = false;
      paint();
      if (opened) {
        const panel = wheel.querySelector<HTMLElement>(".viewport-tool-settings");
        if (panel && !panel.hidden)
          panel
            .querySelector<HTMLInputElement>(
              workspaceValue === "paint" ? "input[type=color]" : ".tool-radius",
            )
            ?.focus();
        else focusChoice(wheel);
      }
    });
    for (const button of wheel.querySelectorAll<HTMLButtonElement>(".wheel-option"))
      button.addEventListener("click", () => {
        if (busy || (id === "layer" && !editable)) return;
        const option = button.dataset.wheelOption!;
        opened =
          id === "workspace" && (option === "paint" || option === "smooth") ? "workspace" : null;
        choices = false;
        toggle.focus();
        if (id === "workspace") chooseWorkspace(option as WorkspaceTool);
        else chooseLayer(option as EditorMode);
        paint();
      });
  }
  const panel = root.querySelector<HTMLElement>(".viewport-tool-settings")!;
  const workspaceWheel = root.querySelector<HTMLElement>('[data-wheel="workspace"]')!;
  indicator.onclick = () => {
    opened = opened === "settings" ? null : "settings";
    paint();
    if (opened) panel.querySelector<HTMLInputElement>(".tool-radius")!.focus();
  };
  function focusChoice(wheel: HTMLElement) {
    (
      wheel.querySelector<HTMLButtonElement>('.wheel-option[aria-pressed="true"]:enabled') ??
      wheel.querySelector<HTMLButtonElement>(".wheel-option:enabled")
    )?.focus();
  }
  function paint() {
    const sculpting = modeValue === "sculpt" && !config.paused && !config.activity;
    const canAdjust =
      sculpting && editable && !busy && workspaceValue !== "boolean" && workspaceValue !== "tube";
    function showIndicator(name: string, detail = "", state = "tool") {
      if (
        title.textContent === name &&
        subtitle.textContent === detail &&
        indicator.dataset.state === state &&
        indicator.disabled === !canAdjust
      )
        return;
      resizeFluidLabel(indicator, () => {
        title.textContent = name;
        subtitle.textContent = detail;
        indicator.dataset.state = state;
        indicator.disabled = !canAdjust;
      });
    }
    const caption =
      workspaceValue === "boolean"
        ? "Shape stamp"
        : workspaceValue === "tube"
          ? "Tube"
          : config.brush;
    const preview = config.preview?.replace("-", " ");
    if (config.activity) showIndicator(config.activity);
    else if (modeValue !== "sculpt") {
      const transform = { scale: "Resize", translate: "Move", rotate: "Rotate" }[modeValue];
      if (preview)
        showIndicator(`${preview[0].toUpperCase()}${preview.slice(1)} preview`, transform);
      else showIndicator(transform, config.layer);
    } else if (config.paused) showIndicator("Brush paused", "Right-drag to orbit", "paused");
    else
      showIndicator(
        caption,
        workspaceValue === "boolean" ? config.layer : `${config.size} · ${config.layer}`,
        "brush",
      );
    if (!canAdjust && opened === "settings") opened = null;
    const fromReadout = opened === "settings";
    if (canAdjust) {
      indicator.setAttribute("aria-expanded", String(fromReadout));
      indicator.setAttribute("aria-controls", panel.id);
      indicator.setAttribute("aria-description", "Brush settings");
    } else {
      indicator.removeAttribute("aria-expanded");
      indicator.removeAttribute("aria-controls");
      indicator.removeAttribute("aria-description");
    }
    // Share one live set of inputs between the colour/smooth shortcut and the readout.
    if (fromReadout && panel.parentElement !== host) indicator.after(panel);
    if (!fromReadout && panel.parentElement !== workspaceWheel) workspaceWheel.append(panel);
    for (const wheel of root.querySelectorAll<HTMLElement>("[data-wheel]")) {
      const isLayer = wheel.dataset.wheel === "layer",
        selected = isLayer ? layerValue : workspaceValue,
        toggle = wheel.querySelector<HTMLButtonElement>(".wheel-toggle")!,
        open = opened === wheel.dataset.wheel;
      const active = isLayer ? modeValue !== "sculpt" : sculpting;
      wheel.dataset.active = String(active);
      const hasOptions =
        !isLayer && sculpting && (workspaceValue === "paint" || workspaceValue === "smooth");
      toggle.title = !hasOptions
        ? "Choose tool"
        : workspaceValue === "paint"
          ? "Paint colour and brush settings"
          : "Smooth size and strength";
      const label = isLayer
        ? `Layer · ${layer.find((o) => o.id === selected)?.label}`
        : sculpting
          ? caption
          : "Sculpt";
      const contextual = hasOptions && !choices;
      toggle.setAttribute(
        "aria-label",
        `${label}, ${isLayer ? "Layer transforms" : contextual ? "brush options" : "Sculpt tools"}`,
      );
      toggle.disabled = busy || (isLayer && !editable);
      toggle.setAttribute("aria-expanded", String(open));
      toggle.setAttribute(
        "aria-controls",
        contextual ? panel.id : `${wheel.dataset.wheel}-wheel-menu`,
      );
      const symbol = wheel.querySelector<HTMLElement>(".wheel-icon")!;
      if (symbol.dataset.icon !== selected) {
        symbol.dataset.icon = selected;
        symbol.innerHTML = toolIcon(selected);
      }
      setFluidCaption(toggle.querySelector<HTMLElement>(".wheel-caption")!, label);
      wheel.querySelector<HTMLElement>(".wheel-menu")!.hidden = !open || contextual;
      if (!isLayer) {
        panel.hidden = !fromReadout && !(open && contextual);
        panel.querySelector("strong")!.textContent = caption;
        panel.querySelector<HTMLElement>(".choose-tools")!.hidden = fromReadout;
        panel.querySelector<HTMLElement>(".paint-picker-label")!.hidden =
          workspaceValue !== "paint";
        const colour = panel.querySelector<HTMLInputElement>("[type=color]")!;
        colour.value = config.colour;
        for (const field of ["radius", "strength"] as const) {
          const slider = panel.querySelector<HTMLInputElement>(`.tool-${field}`)!;
          slider.value = String(config[field]);
          if (field === "radius") slider.setAttribute("aria-valuetext", config.size);
          panel.querySelector<HTMLOutputElement>(`.tool-${field}-value`)!.value =
            field === "radius" ? config.size : `${Math.round(config.strength * 100)}%`;
        }
        for (const control of panel.querySelectorAll<HTMLInputElement>("input"))
          control.disabled = busy || !editable;
      }
      for (const button of wheel.querySelectorAll<HTMLButtonElement>(".wheel-option")) {
        button.disabled = busy || (isLayer && !editable);
        button.setAttribute(
          "aria-pressed",
          String(selected === button.dataset.wheelOption && active),
        );
      }
    }
  }
  for (const name of ["pointerdown", "pointerup", "click", "dblclick"] as const)
    root.addEventListener(name, (event) => event.stopPropagation());
  for (const type of ["pointerdown", "focusin"])
    document.addEventListener(
      type,
      (event) => {
        const target = event.target as Node;
        if (
          opened &&
          !root.contains(target) &&
          !panel.contains(target) &&
          !indicator.contains(target)
        ) {
          opened = null;
          paint();
        }
      },
      true,
    );
  document.addEventListener(
    "keydown",
    (event) => {
      if (!opened) return;
      const wheel =
        opened === "settings" ? null : root.querySelector<HTMLElement>(`[data-wheel="${opened}"]`)!;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        opened = null;
        paint();
        (wheel?.querySelector<HTMLButtonElement>(".wheel-toggle") ?? indicator).focus();
        return;
      }
      if (
        !wheel?.contains(document.activeElement) ||
        !(document.activeElement as Element)?.closest(".wheel-menu")
      )
        return;
      const buttons = [
          ...wheel.querySelectorAll<HTMLButtonElement>(".wheel-option:not(:disabled)"),
        ],
        index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      if (["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp", "Home", "End"].includes(event.key)) {
        event.preventDefault();
        const next =
          event.key === "Home"
            ? 0
            : event.key === "End"
              ? buttons.length - 1
              : (index +
                  (event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1) +
                  buttons.length) %
                buttons.length;
        buttons[next]?.focus();
      }
    },
    true,
  );
  let stateKey = "";
  return {
    sync(
      tool: WorkspaceTool,
      mode: EditorMode,
      canEdit: boolean,
      isBusy: boolean,
      values: typeof config,
    ) {
      config = values;
      const key = JSON.stringify([tool, mode, canEdit, isBusy, config]);
      if (key === stateKey) return;
      stateKey = key;
      workspaceValue = tool;
      modeValue = mode;
      if (mode !== "sculpt") layerValue = mode;
      editable = canEdit;
      busy = isBusy;
      if (busy || (!editable && opened === "layer")) opened = null;
      paint();
    },
    close() {
      opened = null;
      paint();
    },
  };
}
