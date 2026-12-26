import {
  ENCLOSURE_FIELDS,
  type EnclosureControls,
  type EnclosureField,
} from "./enclosure-controls";
import { enclosureFeatureUI } from "./enclosure-feature-ui";
import { validateEnclosure } from "./enclosure-recipe";
import { enclosureSizingUI } from "./enclosure-sizing-ui";
import { exportFilename } from "./export-filename";
import { RAIL_GAPS_MM, railSamplePlate } from "./rail-samples";
export function enclosureUI(
  tools: EnclosureControls,
  host: HTMLElement,
  busy: () => boolean,
  frame: () => void,
  download: (blob: Blob, name: string) => void,
) {
  const panel = document.createElement("details"),
    title = document.createElement("summary");
  panel.className = "assembly-panel enclosure-panel";
  title.textContent = "Enclosure";
  title.title =
    "Create a box with a removable lid. Set the inside size and wall thickness, then adjust the lid clearance on each side.";
  panel.append(title);
  host.append(panel);
  const body = document.createElement("div");
  body.className = "enclosure-body";
  panel.append(body);
  const intro = document.createElement("p");
  intro.className = "enclosure-intro";

  body.append(intro);
  const modes = document.createElement("div");
  modes.className = "enclosure-modes";
  modes.setAttribute("role", "group");
  modes.setAttribute("aria-label", "Enclosure editing mode");
  body.append(modes);
  const inputs: HTMLInputElement[] = [],
    buttons: HTMLButtonElement[] = [];
  const action = (parent: HTMLElement, text: string, fn: () => void | Promise<void>) => {
    const b = document.createElement("button");
    b.textContent = text;
    b.type = "button";
    b.onclick = () => {
      try {
        void Promise.resolve(fn())
          .then(sync)
          .catch((e) => {
            tools.feedback = String(e);
            sync();
          });
      } catch (e) {
        tools.feedback = String(e);
      }
      sync();
    };
    buttons.push(b);
    parent.append(b);
    return b;
  };
  let hydrated = tools.parameters,
    displayedProject = tools.layers().project;
  const name = document.createElement("input"),
    nameLabel = document.createElement("label");
  nameLabel.className = "enclosure-name";
  nameLabel.textContent = "Name";
  name.type = "text";
  name.maxLength = 90;
  name.value = tools.parameters.name;
  name.setAttribute("aria-label", "Name");
  name.oninput = () => {
    tools.parameters.name = name.value;
    updatePreview();
    sync();
  };
  nameLabel.append(name);
  body.append(nameLabel);
  const newMode = action(modes, "New enclosure", () => {
    tools.newRecipe();
    sizing.reset();
    sync();
    updatePreview();
  });
  const editMode = action(modes, "Edit selected", () => {
    tools.editSelected();
    sizing.reset();
    sync();
    updatePreview();
    for (const input of inputs)
      input.value = String(tools.value(input.dataset.enclosureField as EnclosureField));
  });
  editMode.setAttribute("aria-label", "Edit selected enclosure");
  const live = document.createElement("input");
  live.type = "checkbox";
  live.checked = true;
  const liveLabel = document.createElement("label");
  liveLabel.append(live, "Live preview");
  intro.replaceChildren(liveLabel);
  const frameButton = action(intro, "Frame preview", frame);
  const views = document.createElement("div");
  views.className = "enclosure-modes enclosure-views";
  views.setAttribute("role", "group");
  views.setAttribute("aria-label", "Preview display");
  const viewButtons = (["Solid", "X-ray", "Technical"] as const).map((view) =>
    action(views, view, () => {
      tools.setView(view);
      if (!tools.hasPreview && live.checked) updatePreview();
    }),
  );
  body.append(views);
  const key = document.createElement("div");
  key.className = "enclosure-key";
  key.innerHTML = "<span>Added</span><span>Removed</span>";
  body.append(key);
  function updatePreview() {
    if (!live.checked || busy() || !panel.open) {
      tools.cancel();
      return;
    }
    if (
      !name.value.trim() ||
      inputs.some((i) => !i.parentElement!.hidden && !Number.isFinite(i.valueAsNumber))
    ) {
      tools.invalidPreview("Enter a name and all visible dimensions.");
      return;
    }
    tools.requestPreview();
  }
  live.onchange = () => {
    if (!live.checked) tools.cancel();
    else if (features.panel.open && tools.selectedPair) features.previewLive();
    else updatePreview();
    sync();
  };
  const groups: Record<string, HTMLElement> = {};
  for (const [id, label] of [
    ["inside", "Inside size"],
    ["shell", "Walls & base"],
    ["lid", "Lid"],
  ]) {
    const section = document.createElement("fieldset"),
      legend = document.createElement("legend"),
      unit = document.createElement("span"),
      grid = document.createElement("div");
    section.className = "enclosure-section";
    legend.textContent = label;
    unit.textContent = "mm";
    unit.className = "enclosure-unit";
    legend.append(unit);
    grid.className = "enclosure-fields";
    section.append(legend, grid);
    body.append(section);
    groups[id] = grid;
  }
  const styleLabel = document.createElement("label");
  styleLabel.textContent = "Lid style";
  const lidStyle = document.createElement("select");
  lidStyle.add(new Option("Lift-off", "friction-fit"));
  lidStyle.add(new Option("Slide-on", "slide-on"));
  styleLabel.append(lidStyle);
  groups.lid.prepend(styleLabel);
  lidStyle.title = "Slide-on uses square corners and front-loading rails.";
  lidStyle.onchange = () => {
    tools.setLidType(lidStyle.value === "slide-on" ? "slide-on" : "friction-fit", live.checked);
    sync();
    updatePreview();
    sync();
  };
  const retentionLabel = document.createElement("label");
  retentionLabel.textContent = "Retention bumps";
  retentionLabel.title = "Two small bumps at the rail entrance grip the lid when closed.";
  const retention = document.createElement("input");
  retention.type = "checkbox";
  retentionLabel.append(retention);
  groups.lid.append(retentionLabel);
  retention.onchange = () => {
    tools.setRetentionBumps(retention.checked, live.checked);
    updatePreview();
    sync();
  };
  const labels: Record<EnclosureField, string> = {
    innerWidthMm: "Width",
    innerDepthMm: "Depth",
    innerHeightMm: "Height",
    wallThicknessMm: "Wall",
    floorThicknessMm: "Floor",
    cornerRadiusMm: "Corner radius",
    clearanceMm: "Clearance",
    lipDepthMm: "Lip depth",
    thicknessMm: "Thickness",
  };
  for (const [key, label] of Object.entries(ENCLOSURE_FIELDS)) {
    const row = document.createElement("label"),
      input = document.createElement("input");
    row.textContent = labels[key as EnclosureField];
    input.type = "number";
    input.step = "any";
    input.value = String(tools.value(key as EnclosureField));
    input.dataset.enclosureField = key;
    input.setAttribute("aria-label", `${label} (mm)`);
    if (key === "clearanceMm")
      input.title = "Gap between the lid lip and the inside wall, on each side.";
    if (key === "innerHeightMm")
      input.title = "From the floor to the top edge. The lid lip uses some space at the top.";
    input.oninput = () => {
      try {
        tools.set(key as EnclosureField, input.valueAsNumber, live.checked);
        sizing.pin(key as EnclosureField);
      } catch (e) {
        tools.feedback = String(e);
      }
      updatePreview();
      sync();
    };
    row.append(input);
    groups[
      key.startsWith("inner")
        ? "inside"
        : ["clearanceMm", "lipDepthMm", "thicknessMm"].includes(key)
          ? "lid"
          : "shell"
    ].append(row);
    inputs.push(input);
  }
  const samples = document.createElement("details");
  samples.className = "enclosure-section";
  samples.id = "rail-samples";
  samples.innerHTML = `<summary>Print rail fit samples</summary>
    <p>Test three per-side gaps on short, full-width sections of this draft. These check sliding fit only. Retention bumps, stops and other details are omitted.</p>
    <section>
      <label>Bed width (mm)<input type="number" min="20" max="5000" step="any" value="256"></label>
      <label>Bed depth (mm)<input type="number" min="20" max="5000" step="any" value="256"></label>
    </section>
    <p class="sample-status" role="status"></p>
    <p>Print at 100% with grooves facing up. Match the grooves on each rail and lid, then choose the best sliding fit for the draft.</p>`;
  body.append(samples);
  const [bedWidth, bedDepth] = samples.querySelectorAll("input");
  const [sampleStatus] = samples.querySelectorAll(".sample-status");
  const [clearance] = inputs.filter((input) => input.dataset.enclosureField === "clearanceMm");
  const [bedSettings] = samples.querySelectorAll("section");
  let preparing = false;
  const prepare = action(bedSettings, "Download fit samples · 3MF", async () => {
    if (preparing) return;
    preparing = true;
    const p = structuredClone(tools.parameters);
    const project = tools.layers().project;
    const bed = { width: bedWidth.valueAsNumber, depth: bedDepth.valueAsNumber };
    sampleStatus.textContent = "Checking six sample meshes…";
    try {
      const archive = await railSamplePlate(p, bed);
      if (
        tools.layers().project !== project ||
        JSON.stringify(p) !== JSON.stringify(tools.parameters)
      )
        throw new Error("Draft changed. Download the samples again.");
      download(
        new Blob([archive], { type: "model/3mf" }),
        exportFilename(`${p.name} rail samples`, "3mf"),
      );
      sampleStatus.textContent =
        "Three pairs prepared. Check the first layer and supports in your slicer.";
    } catch (error) {
      sampleStatus.textContent = error instanceof Error ? error.message : String(error);
    } finally {
      preparing = false;
    }
  });
  prepare.className = "primary-action";
  const choices = document.createElement("div");
  choices.style.display = "grid";
  choices.setAttribute("role", "group");
  choices.setAttribute("aria-label", "Use sample clearance");
  samples.append(choices);
  const useGap = RAIL_GAPS_MM.map((gap, i) =>
    action(choices, `${i + 1} groove${i ? "s" : ""} · Use ${gap.toFixed(2)} mm`, () => {
      clearance.value = String(gap);
      clearance.dispatchEvent(new Event("input"));
      sampleStatus.textContent = `Draft updated. ${live.checked ? "" : "Preview changes first. "}Choose ${tools.mode === "Update" ? "Apply changes" : "Create enclosure"} to keep it.`;
    }),
  );
  let sampleKey = "";
  let unavailableGap = "";
  const invalidGaps = new Set<HTMLButtonElement>();
  bedSettings.oninput = () => sync();
  samples.ontoggle = () => sync();
  const dimensions = document.createElement("div"),
    dimensionsLabel = document.createElement("span"),
    dimensionsValue = document.createElement("strong");
  dimensions.className = "enclosure-dimensions";
  dimensionsLabel.textContent = "Outside · W × D × H";
  dimensions.title = "Outside size of the base, without the lid.";
  dimensions.append(dimensionsLabel, dimensionsValue);
  body.append(dimensions);
  const actions = document.createElement("div");
  actions.className = "enclosure-actions";
  body.append(actions);
  const stage = action(actions, "Preview changes", () => {
    if (live.checked) return updatePreview();
    for (const input of inputs)
      tools.set(
        input.dataset.enclosureField as EnclosureField,
        input.value.trim() ? Number(input.value) : NaN,
      );
    return tools.stage();
  });
  const confirm = action(actions, "Create enclosure", () => tools.confirm());
  const cancel = action(body, "Cancel preview", () => {
      const pair = tools.selectedPair;
      const restore = pair && tools.liveKind === "housing";
      tools.cancel();
      if (restore) {
        tools.editPart(pair.base);
        sizing.reset();
      }
    }),
    status = document.createElement("p");
  status.setAttribute("role", "status");
  cancel.className = "enclosure-cancel";
  status.className = "enclosure-status";
  body.append(status);
  const features = enclosureFeatureUI(
    tools,
    body,
    () => sync(),
    busy,
    () => panel.open,
    () => live.checked,
  );
  key.after(features.panel);
  const guide = document.createElement("details");
  guide.className = "enclosure-guide";
  guide.innerHTML = "<summary>Guide me through an enclosure</summary><p></p>";
  intro.after(guide);
  const readiness = guide.querySelector("p")!;
  const jump = (label: string, hint: string, selector: string) => {
    const row = document.createElement("div");
    guide.append(row);
    const button = action(row, label, () => {
      const target = document.querySelector<HTMLElement>(selector);
      if (!target) throw new Error("Open Build to access this tool.");
      if (target instanceof HTMLDetailsElement) target.open = true;
      if (target.id === "open-export") {
        target.click();
        return;
      }
      for (let parent = target.parentElement; parent; parent = parent.parentElement)
        if (parent instanceof HTMLDetailsElement) parent.open = true;
      (target.querySelector("summary") ?? target).focus({ preventScroll: true });
      target.scrollIntoView({ block: "center" });
    });
    row.append(document.createTextNode(hint));
    return button;
  };
  jump("1 · Components", "Choose a reference or use your own measurements.", "#component-panel");
  jump(
    "2 · Housing",
    "Allow room for the board and cables. Set walls and per-side lid clearance, then preview both parts.",
    '[data-enclosure-field="innerWidthMm"]',
  );
  const sizing = enclosureSizingUI(guide, tools, sync, updatePreview);
  const mounting = jump(
    "3 · Posts and cutouts",
    "Create the housing first. Preview each mounting pattern and wall opening.",
    ".enclosure-feature-panel",
  );
  const fit = jump(
    "4 · Review fit",
    "Choose Check fit and select the base and lid. Review the sampling limits.",
    '[data-assembly-action="pick-fit"]',
  );
  const output = jump(
    "5 · Export",
    "Use STL at 1:1 and choose Marked printable parts. Check each report.",
    "#open-export",
  );
  guide.ontoggle = () => sync();
  function sync() {
    tools.sync();
    if (tools.desktopLive && (busy() || !panel.open || !panel.getClientRects().length))
      tools.cancel();
    if (displayedProject !== tools.layers().project) {
      guide.open = false;
      displayedProject = tools.layers().project;
      if (panel.open) tools.openSelected();
    }
    if (hydrated !== tools.parameters) {
      hydrated = tools.parameters;
      name.value = tools.parameters.name;
      for (const input of inputs)
        input.value = String(tools.value(input.dataset.enclosureField as EnclosureField));
    }
    const sliding = tools.parameters.lid.type === "slide-on";
    lidStyle.value = tools.parameters.lid.type;
    lidStyle.disabled = busy() || tools.pending;
    retentionLabel.hidden = !sliding;
    retention.disabled = busy() || tools.pending || !sliding;
    retention.checked = !!tools.parameters.lid.retentionBumps;
    name.disabled = busy() || tools.pending;
    for (const b of buttons) b.disabled = b !== cancel && (busy() || tools.pending);
    for (const i of inputs) {
      const unavailable =
        sliding && ["cornerRadiusMm", "lipDepthMm"].includes(i.dataset.enclosureField ?? "");
      i.disabled = busy() || tools.pending || unavailable;
      i.parentElement!.hidden = unavailable;
    }
    const invalid =
      inputs.some(
        (i) => !i.parentElement!.hidden && (!i.value.trim() || !Number.isFinite(Number(i.value))),
      ) || !name.value.trim();
    samples.hidden = !sliding;
    if (samples.open && panel.open && sliding) {
      const p = tools.parameters;
      const signature = JSON.stringify([
        displayedProject.id,
        p,
        invalid,
        bedWidth.value,
        bedDepth.value,
      ]);
      if (sampleKey !== signature) {
        sampleKey = signature;
        unavailableGap = "";
        invalidGaps.clear();
        for (const [i, button] of useGap.entries()) {
          const gap = RAIL_GAPS_MM[i];
          button.setAttribute("aria-pressed", String(p.lid.clearanceMm === gap));
          button.title = "";
          try {
            validateEnclosure({ ...p, lid: { ...p.lid, clearanceMm: gap } });
          } catch (error) {
            invalidGaps.add(button);
            button.title = error instanceof Error ? error.message : String(error);
            unavailableGap ||= `The ${gap.toFixed(2)} mm sample needs different dimensions. ${button.title}`;
          }
        }
        sampleStatus.textContent = invalid
          ? "Fill in the housing measurements first."
          : unavailableGap;
      }
      bedWidth.disabled = bedDepth.disabled = preparing;
      prepare.disabled ||= invalid || preparing || !!unavailableGap;
      const locked = invalid || preparing || tools.featureReady || tools.liveKind === "feature";
      for (const button of useGap) button.disabled ||= locked || invalidGaps.has(button);
    }
    sizing.sync(panel.open && guide.open, busy() || tools.pending, invalid);
    if (panel.open && guide.open) {
      const creating = tools.mode === "Create";
      mounting.disabled ||= creating;
      fit.disabled ||= creating;
      output.disabled ||= creating;
      let hint = "";
      try {
        if (invalid) throw new Error("Enter a name and a number for every visible dimension.");
        const {
          required,
          free,
          reconstruction: r,
          millimetresPerModelUnit: mm,
          usableHeightMm,
        } = tools.preflight();
        const capacity =
          required === undefined
            ? `Editing existing parts · ${free} free slots`
            : `${required} of ${free} free slots needed · ${Number(usableHeightMm?.toFixed(2))} mm under lid`;
        const state = r.failed
          ? "Preview unavailable. Check the source layers."
          : r.pendingChunks || r.booleanPending || r.draft
            ? "Preview pending"
            : r.previewCapped
              ? "Reduced preview detail"
              : "Preview ready";
        hint = `${capacity} · ${mm} mm/unit · ${state} · ${r.previewCap}³ cap`;
      } catch (e) {
        hint = e instanceof Error ? e.message : String(e);
      }
      if (readiness.textContent !== hint) readiness.textContent = hint;
    }
    frameButton.disabled ||= !tools.preview.parent;
    live.disabled = busy() || tools.pending;
    for (const b of viewButtons)
      b.setAttribute("aria-pressed", String(b.textContent === tools.view));
    key.hidden = !tools.preview.parent || (tools.view === "Solid" && !tools.preview.visible);
    stage.disabled ||= invalid;
    confirm.disabled = busy() || tools.pending || !tools.ready || tools.featureReady || invalid;
    confirm.textContent = tools.mode === "Update" ? "Apply changes" : "Create enclosure";
    const ready = tools.ready;
    newMode.setAttribute("aria-pressed", String(tools.mode === "Create"));
    editMode.setAttribute("aria-pressed", String(tools.mode === "Update"));
    stage.classList.toggle("enclosure-primary", !ready && !live.checked);
    stage.textContent = live.checked ? "Refresh" : "Preview changes";
    stage.setAttribute("aria-label", "Preview changes");
    confirm.classList.toggle("enclosure-primary", ready || live.checked);
    cancel.hidden = !ready && !tools.pending && !tools.hasPreview;
    const cancelLabel = tools.updatingView ? "Stop view update · keep changes" : "Cancel preview";
    if (cancel.textContent !== cancelLabel) cancel.textContent = cancelLabel;
    const p = tools.parameters,
      outer = [
        p.innerWidthMm + 2 * p.wallThicknessMm,
        p.innerDepthMm + 2 * p.wallThicknessMm,
        p.innerHeightMm + p.floorThicknessMm,
      ];
    dimensionsValue.textContent = outer.every((v) => Number.isFinite(v) && v > 0)
      ? `${outer.map((v) => v.toLocaleString(undefined, { maximumFractionDigits: 2 })).join(" × ")} mm`
      : "—";
    if (status.textContent !== tools.feedback) status.textContent = tools.feedback;
    features.sync();
  }
  panel.ontoggle = () => {
    if (panel.open) {
      tools.openSelected();
      sync();
      if (live.checked && !tools.hasPreview && !tools.pending && !features.panel.open && !busy())
        updatePreview();
    } else if (tools.liveKind) tools.cancel();
    sync();
  };
  sync();
  return {
    sync,
    openSelected(feature: boolean) {
      if (busy() || tools.pending) return;
      panel.open = true;
      tools.openSelected(true);
      features.followLayerSelection();
      sync();
      if (!feature || !features.focusSelected()) title.focus();
    },
    followLayerSelection: features.followLayerSelection,
    viewportTarget: features.viewportTarget,
  };
}
