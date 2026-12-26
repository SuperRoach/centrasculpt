import { partOwner } from "./assembly";
import type { IndependentLayers } from "./independent-layers";
import {
  type ManufacturingProfile,
  manufacturingPresets,
  manufacturingProfileSchema,
} from "./manufacturing";
import type { BuildAxis } from "./manufacturing-support";
import { ModellingAPI } from "./modelling-api";
import type { PlateOrientation } from "./print-plate";

const profileList = manufacturingProfileSchema.array().min(1).max(2);

function labelled<T extends HTMLElement>(host: HTMLElement, title: string, field: T) {
  const label = document.createElement("label");
  label.append(title, field);
  host.append(label);
  return field;
}

function numberField(host: HTMLElement, title: string) {
  const field = document.createElement("input");
  field.type = "number";
  field.step = "any";
  return labelled(host, title, field);
}

function paragraph(host: HTMLElement, text: string) {
  const p = document.createElement("p");
  p.textContent = text;
  host.append(p);
}

function group(host: HTMLElement, caption: string) {
  const container = document.createElement("details");
  const summary = document.createElement("summary");
  summary.textContent = caption;
  container.append(summary);
  host.append(container);
  return container;
}

const filled = (field: HTMLInputElement) => !!field.value || field.validity.badInput;

function profileEditor(host: HTMLElement, initial: "fdm" | "resin") {
  const card = document.createElement("div");
  card.style.minWidth = "0";
  host.append(card);
  const process = labelled(
    card,
    initial === "fdm" ? "Profile A" : "Compare with",
    document.createElement("select"),
  );
  if (initial === "resin") process.add(new Option("No comparison", ""));
  process.add(new Option("FDM", "fdm"));
  process.add(new Option("Resin", "resin"));
  process.add(new Option("Other · customise", "other"));
  const limits = group(card, "Limits and test coupons");
  const name = labelled(limits, "Profile name", document.createElement("input"));
  name.style.cssText = "width:100%;padding:8px;font-size:12px;letter-spacing:0";
  const fields = {
    minWallMM: numberField(limits, "Minimum wall (mm)"),
    minFeatureMM: numberField(limits, "Minimum feature (mm)"),
    minClearanceMM: numberField(limits, "Minimum clearance (mm)"),
    maxBridgeMM: numberField(limits, "Maximum bridge (mm)"),
    maxOverhangDeg: numberField(limits, "Maximum overhang (° from vertical)"),
    holeCompensationMM: numberField(limits, "Hole diameter compensation (mm)"),
  };
  paragraph(limits, "Use a positive offset for undersized holes.");
  const calibration = group(limits, "Calibrate with a hole coupon");
  paragraph(
    calibration,
    "Both diameters are required. Nominal minus measured replaces the manual compensation.",
  );
  const nominal = numberField(calibration, "Nominal diameter (mm)");
  const measured = numberField(calibration, "Measured diameter (mm)");
  const validation = group(limits, "Validate with a second hole");
  paragraph(validation, "Compare a separate measurement with the predicted diameter.");
  const validationNominal = numberField(validation, "Validation nominal (mm)");
  const validationMeasured = numberField(validation, "Validation measured (mm)");
  const tolerance = numberField(validation, "Allowed error (mm)");
  const calibrating = () => filled(nominal) || filled(measured);
  const validating = () =>
    filled(validationNominal) || filled(validationMeasured) || filled(tolerance);
  const sync = () => {
    fields.holeCompensationMM.disabled = calibrating();
  };
  calibration.oninput = sync;
  function load(profile?: ManufacturingProfile) {
    process.value = profile?.process ?? "";
    limits.hidden = !profile;
    if (!profile) return;
    name.value = profile.name;
    for (const key of Object.keys(fields) as (keyof typeof fields)[])
      fields[key].value = String(profile[key]);
    nominal.value = String(profile.coupon?.nominalDiameterMM ?? "");
    measured.value = String(profile.coupon?.measuredDiameterMM ?? "");
    validationNominal.value = String(profile.validationCoupon?.nominalDiameterMM ?? "");
    validationMeasured.value = String(profile.validationCoupon?.measuredDiameterMM ?? "");
    tolerance.value = String(profile.validationCoupon?.toleranceMM ?? "");
    sync();
  }
  load(manufacturingPresets[initial]);
  process.onchange = () => {
    const choice = process.value;
    if (choice === "other") {
      load({ ...manufacturingPresets.fdm, process: "other", name: "Custom" });
      limits.open = true;
    } else load(choice === "fdm" || choice === "resin" ? manufacturingPresets[choice] : undefined);
  };
  function read() {
    if (!process.value) return;
    return {
      process: process.value,
      name: name.value,
      ...Object.fromEntries(
        Object.entries(fields).map(([key, input]) => [key, input.valueAsNumber]),
      ),
      ...(calibrating() && {
        coupon: {
          nominalDiameterMM: nominal.valueAsNumber,
          measuredDiameterMM: measured.valueAsNumber,
        },
      }),
      ...(validating() && {
        validationCoupon: {
          nominalDiameterMM: validationNominal.valueAsNumber,
          measuredDiameterMM: validationMeasured.valueAsNumber,
          toleranceMM: tolerance.valueAsNumber,
        },
      }),
    };
  }
  return { read, load };
}

/** The Export dialog loads this on first expansion. Scans only run on button press. */
export function mountManufacturing(
  panel: HTMLDetailsElement,
  layers: () => IndependentLayers,
  busy: () => boolean,
  download: (blob: Blob, name: string) => void,
  takeOrientation: () => PlateOrientation | undefined,
) {
  const dialog = panel.closest("dialog");
  if (!dialog) return;
  if (!dialog.open) panel.open = false;
  const form = document.createElement("fieldset");
  form.style.cssText = "border:0;padding:0;margin:0;min-width:0";
  form.innerHTML = `
    <p>Screen the model at 1:1 in project millimetres. Export scaling and mesh settings are excluded. The example profiles need calibration for your printer and material.</p>
    <div class="export-advanced-grid">
      <label>Object or part<select></select></label>
      <label>Check fit against<select></select></label>
      <label>Build direction<select></select></label>
      <label>Screw diameter (mm, optional)<input type="number" step="any"></label>
    </div>
    <div class="export-advanced-grid"></div>
    <div class="export-scope-actions">
      <button type="button">Load profiles…</button>
      <button type="button">Download profiles</button>
      <input type="file" accept=".json,application/json" hidden>
    </div>
    <p>Download the settings as JSON to reuse them later. They stay separate from your sculpt.</p>
    <button type="button">Inspect model</button>`;
  const [target, other, direction] = form.querySelectorAll("select");
  const [screw, file] = form.querySelectorAll("input");
  const [load, save, inspect] = form.querySelectorAll("button");
  const [, cards] = form.querySelectorAll<HTMLElement>(".export-advanced-grid");
  const a = profileEditor(cards, "fdm");
  const b = profileEditor(cards, "resin");
  for (const axis of ["+Y", "-Y", "+X", "-X", "+Z", "-Z"]) direction.add(new Option(axis, axis));
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.textContent = "Cancel inspection";
  cancel.hidden = true;
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  const report = document.createElement("div");
  report.style.overflowWrap = "anywhere";
  report.setAttribute("role", "region");
  report.setAttribute("aria-label", "Manufacturing results");
  panel.append(form, cancel, status, report);

  let running: AbortController | undefined;
  let linked = false;
  let clearWarning: (() => void) | undefined;
  let inspecting = false;
  let revision = "";
  const clear = (message = "") => {
    status.textContent = message;
    report.replaceChildren();
  };
  const stop = () => {
    running?.abort();
    running = undefined;
    inspecting = false;
    cancel.hidden = true;
    form.disabled = false;
  };
  function refresh(message = "") {
    stop();
    clear(message);
    linked = false;
    clearWarning = undefined;
    if (!dialog?.open || !panel.open) return;
    const editor = layers(),
      stack = editor.project.layerStack;
    revision = editor.modellingRevision;
    const orientation = takeOrientation();
    const active =
      orientation?.id ??
      editor.selectedGroupId ??
      partOwner(stack, editor.project.activeLayerId) ??
      editor.project.activeLayerId;
    const objects = [...stack.layers, ...stack.hierarchy.groups].filter((l) => l.visible);
    target.replaceChildren();
    other.replaceChildren(new Option("No second object", ""));
    for (const { id, name } of objects) {
      target.add(new Option(name, id, false, active === id));
      other.add(new Option(name, id));
    }
    if (!direction.value) direction.value = "+Y";
    inspect.disabled = !target.value;
    excludeTarget();
    if (orientation) {
      if (target.value !== orientation.id)
        return clear("The plate part is unavailable. Prepare the export again.");
      direction.value = orientation.axis;
      linked = true;
      clear(
        `3MF build direction ${orientation.axis}. Review the profiles and choose Inspect model.`,
      );
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "center" });
    }
  }
  function excludeTarget() {
    if (other.value === target.value) other.value = "";
    for (const option of other.options)
      option.disabled = !!option.value && option.value === target.value;
  }
  function changed() {
    if (layers().modellingRevision === revision) return false;
    refresh("The model changed. Review your selection and inspect again.");
    return true;
  }
  panel.ontoggle = () => refresh();
  dialog.addEventListener("close", () => {
    panel.open = false;
    stop();
    clear();
  });
  // Export and inspection borrow the same model. Release it promptly when
  // the user moves on to preparing a mesh, without changing export options.
  dialog.addEventListener(
    "click",
    (event) => {
      if (
        running &&
        event.target instanceof Element &&
        event.target.closest("#export-scopes button")
      ) {
        stop();
        clear();
      }
    },
    true,
  );
  panel.addEventListener("focusin", () => {
    if (panel.open) changed();
  });
  form.oninput = (event) => {
    if (event.target === target || event.target === direction) {
      linked = false;
      clearWarning = undefined;
      inspect.disabled = !target.value || !direction.value;
    }
    clear();
  };
  target.onchange = excludeTarget;
  cancel.onclick = () => {
    stop();
    clear("Inspection cancelled.");
  };
  refresh();

  function parse(input: unknown) {
    const result = profileList.safeParse(input);
    if (result.success) return result.data;
    const issue = result.error.issues[0];
    const [index, key] = issue.path;
    const field =
      key === "coupon"
        ? "calibration coupon"
        : key === "validationCoupon"
          ? "validation coupon"
          : key;
    throw new Error(
      `Check ${index === 1 ? "profile B" : index === 0 ? "profile A" : "the profile list"}${field ? ` · ${String(field)}` : ""}. ${issue.message}`,
    );
  }
  const profiles = () => parse([a.read(), b.read()].filter(Boolean));
  load.onclick = () => file.click();
  file.onchange = async () => {
    const input = file.files?.[0];
    if (!input) return;
    const job = new AbortController();
    running = job;
    form.disabled = true;
    file.value = "";
    try {
      if (input.size > 32 * 1024) throw new Error("Choose a profile JSON file under 32 KiB.");
      const json = await input.text();
      if (running !== job || !dialog.open || !panel.open) return;
      const data = parse(JSON.parse(json));
      a.load(data[0]);
      b.load(data[1]);
      clear("Loaded profile settings. Review them before inspecting.");
    } catch (error) {
      if (running === job)
        clear(error instanceof SyntaxError ? "Invalid profile JSON." : String(error));
    } finally {
      if (running === job) stop();
    }
  };
  save.onclick = () => {
    try {
      download(
        new Blob([JSON.stringify(profiles(), null, 2)], { type: "application/json" }),
        "manufacturing-profiles.json",
      );
    } catch (error) {
      clear(String(error));
    }
  };

  inspect.onclick = async () => {
    if (changed() || running) return;
    if (busy()) return clear("Finish the current operation first.");
    const owner = layers();
    const job = new AbortController();
    running = job;
    inspecting = true;
    form.disabled = true;
    cancel.hidden = false;
    clear("Inspecting model…");
    try {
      const result = await new ModellingAPI(owner, () => false).analyse(
        {
          type: "manufacturing",
          id: target.value,
          otherId: other.value || undefined,
          buildAxis: direction.value as BuildAxis,
          screwDiameterMM: filled(screw) ? screw.valueAsNumber : undefined,
          profiles: profiles(),
        },
        {
          expectedRevision: revision,
          signal: job.signal,
          onStageProgress: (p) => {
            if (running === job && status.textContent !== p.stage) status.textContent = p.stage;
          },
        },
      );
      if (running !== job || !dialog.open || !panel.open || changed()) return;
      if (!result.ok) return clear(result.error.message);
      const value = result.value;
      if (value.type !== "manufacturing") return;
      clearWarning?.();
      clear(
        `Sampled at 1:1 · build ${direction.value} · effective resolution ${+value.effectiveResolutionMM.toFixed(4)} mm`,
      );
      if (value.results.length > 1) {
        if (!value.differences.length)
          paragraph(report, "No check changed status between profiles.");
        else {
          const differences = group(
            report,
            `Checks with different outcomes (${value.differences.length})`,
          );
          differences.open = true;
          for (const difference of value.differences) paragraph(differences, difference.message);
        }
      }
      for (const {
        profile,
        effectiveHoleCompensationMM,
        checks,
        issueCount,
        unknownCount,
      } of value.results) {
        const title = document.createElement("h3");
        title.textContent = `${profile.name} · ${issueCount} flagged · ${unknownCount} unknown`;
        report.append(title);
        paragraph(
          report,
          `Diameter compensation ${+effectiveHoleCompensationMM.toFixed(4)} mm${profile.coupon ? " from calibration coupon" : ""}.`,
        );
        const passed = group(report, "Checks within limits");
        for (const check of checks) {
          const label =
            check.status === "issue"
              ? "Review"
              : check.status === "unknown"
                ? "Unknown"
                : "Within limits";
          const p = document.createElement("p");
          p.textContent = `${label} · ${check.message}`;
          if (check.status === "ok") passed.append(p);
          else passed.before(p);
        }
        if (!passed.querySelector("p")) passed.remove();
      }
      for (const warning of value.warnings) paragraph(report, warning);
    } catch (error) {
      if (running === job) clear(String(error));
    } finally {
      if (running === job) stop();
    }
  };
  return {
    refresh,
    faceChanged(id: string, axis: BuildAxis | undefined, onChecked: () => void) {
      if (!panel.open || target.value !== id || direction.value === axis) return false;
      const stale = inspecting || !!report.childElementCount;
      if (!linked && !stale) return false;
      if (inspecting) stop();
      direction.value = axis ?? "";
      inspect.disabled = !axis;
      clearWarning = onChecked;
      clear(
        axis
          ? `3MF orientation changed to ${axis}. Choose Inspect model to check this direction.`
          : "3MF orientation changed to an angled face. Choose an axis-aligned bed face or select a separate build direction manually.",
      );
      linked = true;
      return stale;
    },
  };
}
