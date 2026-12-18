import { presetFor } from "./component-references";
import type { EnclosureControls, EnclosureField } from "./enclosure-controls";
import { insideFields, linkedFeatureWarnings, suggestEnclosure } from "./enclosure-sizing";

export function enclosureSizingUI(
  guide: HTMLElement,
  tools: EnclosureControls,
  refresh: () => void,
  preview: () => void,
) {
  const section = document.createElement("section");
  section.className = "enclosure-sizing";
  section.innerHTML = `<details><summary>Size from components</summary>
    <fieldset><legend>Include in suggestion</legend></fieldset>
    <label>Margin (mm)<input type="number" min="0" max="1000" step="any" value="1"></label>
    <fieldset><legend>Keep my inside sizes</legend></fieldset>
    <output></output><button type="button">Use suggested sizes</button>
    <details class="sizing-reasons"><summary>How the size was calculated</summary><span></span></details></details>
    <section class="sizing-review" aria-label="Component fit review"></section>`;
  guide.append(section);
  const [list, locks] = section.querySelectorAll("fieldset");
  const margin = section.querySelector("input")!;
  const explanation = section.querySelector("output")!;
  const review = section.querySelector(".sizing-review") as HTMLElement;
  const reasons = section.querySelector(".sizing-reasons") as HTMLDetailsElement;
  const apply = section.querySelector("button")!;
  const checkbox = (container: HTMLElement, label: string, checked: boolean) => {
    const row = document.createElement("label");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = checked;
    row.append(input, label);
    container.append(row);
    return input;
  };
  const pins = insideFields.map((_, i) => checkbox(locks, ["Width", "Depth", "Height"][i], false));
  const choices = new Map<string, HTMLInputElement>();
  let context = "",
    inventory = "",
    last = "";
  let suggestion: ReturnType<typeof suggestEnclosure> | undefined;
  const reset = () => {
    for (const pin of pins) pin.checked = false;
    margin.value = "1";
    inventory = last = "";
    choices.clear();
  };
  const pin = (field: EnclosureField) => {
    const i = insideFields.findIndex((key) => key === field);
    if (i !== -1) pins[i].checked = true;
  };
  section.oninput = refresh;
  function sync(visible: boolean, disabled: boolean, invalid: boolean) {
    const layers = tools.layers();
    const baseId = tools.selectedPair?.base;
    const target = JSON.stringify([layers.project.id, baseId]);
    if (target !== context) {
      context = target;
      reset();
    }
    if (!visible) return;
    const records = layers.display.components;
    const key = JSON.stringify(records.map((r) => [r.id, r.hostId, r.visible]));
    if (key !== inventory) {
      inventory = key;
      const prior = new Map(choices);
      choices.clear();
      list.replaceChildren(list.querySelector("legend")!);
      records.forEach((r, i) => {
        if (r.hostId !== baseId) return;
        const label = `${presetFor(r.preset).name} · ${i + 1}${r.visible ? "" : " (hidden)"}`;
        choices.set(r.id, checkbox(list, label, prior.get(r.id)?.checked ?? true));
      });
    }
    const ids = [...choices].filter(([, input]) => input.checked).map(([id]) => id);
    const keep = insideFields.filter((_, i) => pins[i].checked);
    const p = tools.parameters;
    const signature = JSON.stringify([
      target,
      layers.modellingRevision,
      ids,
      keep,
      p,
      margin.value,
      invalid,
      layers.display.precision.millimetresPerUnit,
    ]);
    if (signature !== last) {
      last = signature;
      suggestion = undefined;
      const issues: string[] = [];
      try {
        if (baseId)
          issues.push(...linkedFeatureWarnings(layers, layers.project.layerStack.get(baseId)));
        if (!choices.size)
          throw new Error(
            baseId
              ? "Attach a reference to this base in Components and apply placement."
              : "Insert a component first. Leave it attached to Sculpture.",
          );
        if (invalid) throw new Error("Fill in the housing measurements first.");
        const result = suggestEnclosure(layers, {
          baseId,
          parameters: p,
          componentIds: ids,
          marginMm: margin.valueAsNumber,
          keep,
        });
        suggestion = result;
        const sizes = insideFields.map((k) => result.parameters[k]).join(" × ");
        const sources = result.current.bounds
          .map(
            (b) =>
              `${b.name} · XYZ ${b.minMm.map((v) => +v.toFixed(2)).join(", ")} to ${b.maxMm.map((v) => +v.toFixed(2)).join(", ")} mm · ${b.rotationDegrees.join("/")}° ×${b.scale}${b.snapped ? " · snapped" : ""}`,
          )
          .join("\n");
        explanation.textContent = [
          `Inside W × D × H · ${sizes} mm`,
          `${+result.sideAllowanceMm.toFixed(2)} mm per side including corners · ${+result.lidReserveMm.toFixed(2)} mm reserved for the lid`,
          ...result.suggested.issues
            .filter((v) => !result.current.issues.includes(v))
            .map((v) => "After sizing · " + v),
        ].join("\n");
        reasons.querySelector("span")!.textContent = [
          sources,
          "Bounds include preset housings and extra volumes. Double the furthest reach from X/Z zero plus the side allowance. Free positions stay fixed. Snapped boards follow the floor. Sizes round up to 0.1 mm.",
          result.accuracy,
        ].join("\n");
        issues.push(...result.warnings, ...result.current.issues);
        if (ids.length !== choices.size)
          issues.push("Only the selected references were checked. Include all before exporting.");
      } catch (error) {
        explanation.textContent = error instanceof Error ? error.message : String(error);
      }
      reasons.hidden = !suggestion;
      review.hidden = !issues.length;
      review.textContent = issues.length ? `Review before export · ${issues.join("\n")}` : "";
    }
    apply.disabled =
      disabled ||
      !suggestion ||
      tools.featureReady ||
      tools.liveKind === "feature" ||
      keep.length === insideFields.length;
  }
  apply.onclick = () => {
    if (!suggestion || apply.disabled) return;
    const next = suggestion.parameters;
    tools.cancel();
    tools.parameters = next;
    refresh();
    preview();
    refresh();
  };
  return { sync, pin, reset };
}
