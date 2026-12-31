import { requiredElement } from "./dom";
import { CURVED_TOLERANCES } from "./export-decimation";
import { EXPORT_MEMORY_MAX_MIB, EXPORT_PRESETS } from "./export-mesh";

const depthPreference = "centra-sculpt.reduce-curved-surfaces";

/** Move existing controls, preserving their handlers and the shared Quest export path. */
export function mountExportDialog(
  print: HTMLDetailsElement,
  refresh: () => void,
  busy: () => boolean,
  hasMarkedParts: () => boolean,
) {
  const first = requiredElement('label[for="export-format"]');
  const parent = first.parentElement;
  if (!parent) throw new Error("Missing export controls");
  const opener = document.createElement("button");
  opener.type = "button";
  opener.setAttribute("aria-controls", "export-dialog");
  opener.setAttribute("aria-label", "Open export settings and choose an export preset");
  opener.title = "Choose STL, 3MF or GLB, quality, physical size and export scope";
  opener.id = "open-export";
  opener.className = "primary-action";
  opener.textContent = "Export…";
  const dialog = document.createElement("dialog");
  dialog.id = "export-dialog";
  dialog.setAttribute("aria-labelledby", "export-dialog-title");
  dialog.innerHTML =
    '<header><h2 id="export-dialog-title">Export sculpture</h2><button type="button" id="close-export" aria-label="Close export">Close</button></header><div class="export-settings"></div>';
  const settings = requiredElement(".export-settings", dialog);
  let node: Element | null = first;
  while (node && node.id !== "reset") {
    const next: Element | null = node.nextElementSibling;
    settings.append(node);
    node = next;
  }
  const format = requiredElement<HTMLSelectElement>("#export-format", dialog);
  const quality = requiredElement<HTMLSelectElement>("#export-quality", dialog);
  // Keep the stricter High admission independent of GLB and calibrated parts.
  const qualityByScope = { sculpt: "high", parts: "fast", glb: "fast" };
  const scope = () => (format.value === "glb" ? "glb" : hasMarkedParts() ? "parts" : "sculpt");
  quality.addEventListener("change", () => {
    qualityByScope[scope()] = quality.value;
  });
  format.addEventListener("change", () => {
    quality.value = qualityByScope[scope()];
  });
  const sizing = requiredElement<HTMLSelectElement>("#export-sizing", dialog);
  const memory = requiredElement<HTMLSelectElement>("#export-memory", dialog);
  // A fixed choice stays binding across quality changes until the user returns to Auto.
  memory.prepend(new Option(`Auto · up to ${EXPORT_MEMORY_MAX_MIB} MiB`, "auto", true, true));
  const qualityLabel = requiredElement('label[for="export-quality"]', dialog);
  first.textContent = "File type";
  qualityLabel.textContent = "Quality preset";
  for (const option of format.options) option.textContent = option.value.toUpperCase();
  for (const [index, option] of Array.from(quality.options).entries())
    option.textContent = ["Fast", "Standard", "High"][index];
  const target = requiredElement<HTMLElement>("#print-size", dialog).closest("label");
  if (!target) throw new Error("Missing export target label");
  const basic = document.createElement("div");
  basic.className = "export-basics";
  const formatField = document.createElement("div");
  formatField.append(first, format);
  const qualityField = document.createElement("div");
  qualityField.append(qualityLabel, quality);
  basic.append(formatField, qualityField);
  const qualityNote = document.createElement("p");
  qualityNote.id = "export-quality-note";
  qualityNote.setAttribute("role", "status");
  qualityNote.setAttribute("aria-live", "polite");
  quality.setAttribute("aria-describedby", qualityNote.id);
  const sizingRow = document.createElement("div");
  sizingRow.className = "export-sizing-row";
  const actualLabel = document.createElement("label");
  actualLabel.className = "export-toggle";
  actualLabel.innerHTML =
    '<input id="export-actual-size" type="checkbox" role="switch"><span>Actual size (1:1)</span>';
  actualLabel.title = "Use calibrated project dimensions. Turn off to set a target longest side.";
  const actual = requiredElement<HTMLInputElement>("input", actualLabel);
  // Keep the shared sizing state/handlers used by desktop, Quest and existing callers.
  const sizingState = sizing.closest("label");
  if (!sizingState) throw new Error("Missing sizing label");
  sizingState.hidden = true;
  sizing.hidden = true;
  sizingRow.append(actualLabel, sizingState, target);
  const advanced = document.createElement("details");
  advanced.id = "export-advanced";
  advanced.innerHTML =
    '<summary>Advanced settings</summary><div class="export-advanced-grid"></div>';
  const advancedGrid = requiredElement("div", advanced);
  for (const id of ["export-resolution", "export-memory"]) {
    const control = requiredElement<HTMLElement>(`#${id}`, dialog);
    const label = requiredElement(`label[for="${id}"]`, dialog);
    const field = document.createElement("div");
    const next = control.nextElementSibling;
    field.append(label, control);
    if (next?.tagName === "P" && next.id !== "export-estimate") field.append(next);
    advancedGrid.append(field);
  }
  const curved = document.createElement("div");
  curved.className = "export-curved";
  curved.innerHTML =
    '<label class="export-toggle"><input id="export-curved" type="checkbox" aria-describedby="export-curved-note"><span>Legacy curved reduction <small>Experimental · STL</small></span></label><p id="export-curved-note">Uses the earlier simplifier. Turn off Reduce curved surfaces to try it. Unavailable for printable parts.</p>';
  const reduction = document.createElement("div");
  reduction.className = "export-curved";
  reduction.innerHTML =
    '<label class="export-toggle"><input id="export-curved-detail" type="checkbox" role="switch" checked aria-describedby="export-detail-note"><span>Reduce curved surfaces</span></label><p id="export-detail-note">Checks local depth in six directions. Small changes are possible. Skips marked printable parts.</p>';
  const detail = requiredElement<HTMLInputElement>("input", reduction);
  try {
    detail.checked = localStorage.getItem(depthPreference) !== "off";
  } catch {
    // Storage may be unavailable in a private browser.
  }
  detail.addEventListener("change", () => {
    try {
      localStorage.setItem(depthPreference, detail.checked ? "on" : "off");
    } catch {
      // The switch still works for this session.
    }
  });
  const curveSettings = document.createElement("div");
  curveSettings.id = "export-curved-settings";
  curveSettings.innerHTML =
    '<div class="export-tolerance-heading"><label for="export-curved-tolerance">Surface tolerance</label><output id="export-curved-value" for="export-curved-tolerance"></output></div><input id="export-curved-tolerance" type="range" min="0" max="3" step="1" value="2" aria-describedby="export-tolerance-note"><div class="export-range-labels"><span>Finer surface</span><span>More reduction</span></div><p id="export-tolerance-note">Higher values can change fine details and clearances. If checks fail, the original mesh is kept.</p>';
  const experiments = document.createElement("details");
  experiments.className = "export-experiments";
  experiments.innerHTML = "<summary>Experiments</summary>";
  const refinement = document.createElement("div");
  refinement.className = "export-curved";
  refinement.innerHTML =
    '<label class="export-toggle"><input id="export-refinement" type="checkbox" aria-describedby="export-refinement-note"><span>Refine surface crossings <small>Experimental · Printable STL or 3MF parts</small></span></label><p id="export-refinement-note">Resamples cut edges for finer placement. Slower and can change local fit. Missed features can stay missing. Compare the dimensional report before printing.</p>';
  const refine = requiredElement<HTMLInputElement>("input", refinement);
  const slots = document.createElement("div");
  slots.className = "export-curved";
  slots.innerHTML =
    '<label class="export-toggle"><input id="export-slots" type="checkbox" aria-describedby="export-slots-note"><span>Refine narrow slots <small>Experimental · Printable STL, 3MF or unified GLB</small></span></label><p id="export-slots-note">Adds samples across thin, axis-aligned box cuts. Inspect both faces and verify fit.</p><label class="export-toggle"><input id="export-slot-faces" type="checkbox" aria-describedby="export-slot-faces-note"><span>Refine slot faces <small>Experimental · Requires narrow slots</small></span></label><p id="export-slot-faces-note">Adds samples near matching wall faces to reduce flare. Corners can still round over.</p>';
  const slotControl = requiredElement<HTMLInputElement>("#export-slots", slots);
  const faceControl = requiredElement<HTMLInputElement>("#export-slot-faces", slots);
  experiments.append(refinement, slots, curved);
  advancedGrid.append(reduction, curveSettings, experiments);
  const enable = requiredElement<HTMLInputElement>("#export-curved", curved);
  const tolerance = requiredElement<HTMLInputElement>("#export-curved-tolerance", curveSettings);
  const estimate = document.createElement("details");
  estimate.className = "export-count-details";
  estimate.innerHTML = "<summary>Triangle estimate</summary>";
  estimate.append(requiredElement<HTMLElement>("#export-estimate", dialog));
  const scopes = document.createElement("section");
  scopes.id = "export-scopes";
  scopes.innerHTML =
    '<h3>Prepare export</h3><p>Current layer, visible layers, or one evaluated Boolean mesh. Visible STL applies layer subtraction and intersection.</p><div class="export-scope-actions"></div>';
  const actions = requiredElement("div", scopes);
  const scopeHint = requiredElement("p", scopes);
  const originalHint = scopeHint.textContent;
  for (const [id, label] of [
    ["export-selected", "Current layer"],
    ["export", "All visible layers"],
    ["export-boolean", "Unified Boolean"],
  ]) {
    const button = requiredElement<HTMLElement>(`#${id}`, dialog);
    button.textContent = label;
    actions.append(button);
  }
  const result = requiredElement<HTMLElement>("#export-result", dialog);
  settings.replaceChildren(
    basic,
    qualityNote,
    sizingRow,
    estimate,
    advanced,
    scopes,
    result,
    print,
  );
  parent.insertBefore(opener, document.getElementById("reset"));
  document.body.append(dialog);
  opener.onclick = () => {
    if (busy() || document.querySelector("dialog[open]")) return;
    quality.value = qualityByScope[scope()];
    sync();
    refresh();
    dialog.showModal();
    format.focus();
  };
  requiredElement<HTMLButtonElement>("#close-export", dialog).onclick = () => {
    if (busy()) requiredElement("#cancel-export").click();
    else dialog.close();
  };
  dialog.addEventListener("cancel", (event) => {
    if (busy()) {
      event.preventDefault();
      requiredElement("#cancel-export").click();
    }
  });
  dialog.addEventListener("close", () => opener.focus());
  // Store slider changes per method for this session. Only the switch persists.
  const choices = [tolerance.value, String(CURVED_TOLERANCES.indexOf(0.025))];
  let method = 0;
  const allLayers = requiredElement("#export", dialog);
  const selectedLayer = requiredElement("#export-selected", dialog);
  const unified = requiredElement("#export-boolean", dialog);
  const curveValue = requiredElement("#export-curved-value", curveSettings);
  const sync = () => {
    const plate = format.value === "3mf";
    const marked = plate && hasMarkedParts();
    actual.checked = sizing.value === "actual";
    actual.disabled = sizing.disabled || plate;
    scopeHint.textContent = plate
      ? marked
        ? "Print separate objects in one 3MF. Only marked printable parts are included. Review the bed layout before downloading."
        : "This scope exports one object. Mark separate parts in Assembly / Fit for a multi-object 3MF."
      : originalHint;
    allLayers.textContent = marked ? "All visible parts" : "All visible layers";
    selectedLayer.textContent = marked ? "Current part" : "Current layer";
    unified.hidden = plate;
    curved.hidden = plate;
    const descriptions: Record<string, string> = {
      stl: "STL · 3D printing mesh in millimetres; no colour.",
      "3mf": "3MF · Print plate in millimetres with automatic bed placement.",
      glb: "GLB · 3D scene in metres, with colour and layer transforms.",
    };
    format.title = descriptions[format.value] ?? "Choose the export file type.";
    const highSTL = format.value === "stl" && quality.value === "high";
    const local = highSTL && detail.checked;
    reduction.hidden = !highSTL;
    if (format.value === "glb") refine.checked = false;
    if (format.value !== "stl" || local) enable.checked = false;
    if (method !== Number(local)) {
      choices[method] = tolerance.value;
      method = Number(local);
      tolerance.value = choices[method];
    }
    const memoryNote =
      memory.value === "auto"
        ? `Auto selects up to ${EXPORT_MEMORY_MAX_MIB} MiB as needed.`
        : `Memory limit is ${memory.value} MiB.`;
    const description = [
      enable.checked && format.value === "stl"
        ? "Keep prepared triangles, then try curved reduction."
        : "Keep prepared triangles.",
      "Weld and clean the surface.",
      "Also simplify flat regions, preserving holes and sharp edges.",
    ][quality.selectedIndex];
    const preset = EXPORT_PRESETS[quality.value as keyof typeof EXPORT_PRESETS];
    const limit =
      quality.value === "high" && format.value !== "glb"
        ? `Large meshes are simplified in sections first. Up to ${preset.maxTriangles.toLocaleString()} prepared triangles.`
        : `Up to ${preset.maxTriangles.toLocaleString()} input triangles.`;
    qualityNote.textContent = `${description} ${limit} ${memoryNote}`;
    slotControl.disabled = format.disabled || quality.disabled;
    if (!slotControl.checked) faceControl.checked = false;
    faceControl.disabled = slotControl.disabled || !slotControl.checked;
    refine.disabled = format.disabled || quality.disabled || format.value === "glb";
    const disabled = format.disabled || quality.disabled;
    detail.disabled = disabled || !highSTL;
    enable.disabled = disabled || format.value !== "stl" || local;
    curveSettings.hidden = !local && !enable.checked;
    tolerance.disabled = disabled || curveSettings.hidden;
    const mm = CURVED_TOLERANCES[Number(tolerance.value)];
    curveValue.textContent = `${mm} mm`;
    tolerance.setAttribute("aria-valuetext", `${mm} millimetres sampled tolerance`);
  };
  actual.onchange = () => {
    if (busy()) {
      sync();
      return;
    }
    sizing.value = actual.checked ? "actual" : "target";
    sizing.dispatchEvent(new Event("change"));
  };
  for (const control of [format, quality, sizing, memory, enable, detail, tolerance, slotControl])
    control.addEventListener("change", sync);
  tolerance.addEventListener("input", sync);
  const observer = new MutationObserver(sync);
  for (const control of [format, quality, sizing])
    observer.observe(control, { attributes: true, attributeFilter: ["disabled"] });
  sync();
  return {
    dialog,
    refinePartEdges: refine,
    legacyCurve: enable,
    curveDetail: detail,
    curveTolerance: tolerance,
    slotControl,
    slotFaceControl: faceControl,
  };
}
