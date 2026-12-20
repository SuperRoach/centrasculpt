import { inspectionColours } from "./inspection-overlay";
import type { VisualInspection } from "./visual-inspection";

/** The desktop sidebar and XR menu read the same choices, IDs and review state. */
export function inspectionUI(
  panel: HTMLDetailsElement,
  viewport: HTMLElement,
  session: VisualInspection,
  signal: AbortSignal,
  close: () => void,
) {
  const card = document.createElement("div");
  card.className = "inspection-controls";
  const region = (name: string) => {
    const div = document.createElement("div");
    div.className = `inspection-${name}`;
    card.append(div);
    return div;
  };
  const fields = region("fields");
  const status = region("readout");
  status.setAttribute("role", "status");
  const headline = document.createElement("strong");
  const detail = document.createElement("div");
  status.append(headline, detail);
  const key = region("key");
  const actions = region("actions");
  const evidence = document.createElement("details");
  const summary = document.createElement("summary");
  summary.textContent = "Evidence and limits";
  const notes = document.createElement("div");
  evidence.append(summary, notes);
  card.append(evidence);
  panel.append(card);
  const leave = document.createElement("button");
  leave.type = "button";
  leave.id = "close-inspection";
  leave.textContent = "Close inspection  ×";
  leave.onclick = close;
  viewport.append(leave);
  signal.addEventListener(
    "abort",
    () => {
      card.remove();
      leave.remove();
    },
    { once: true },
  );
  const render = () => {
    const controls = session.controls();
    const focus = document.activeElement;
    const active = focus instanceof HTMLInputElement && fields.contains(focus) ? focus : undefined;
    const options = session.fields();
    const labels = options.map((field) => {
      // Retain a number input while typing so a new value invalidates a previous
      // preview immediately, without losing focus, selection or an incomplete decimal.
      if (active?.name === field.id && active.parentElement) {
        active.disabled = session.busy;
        return active.parentElement;
      }
      const label = document.createElement("label");
      const input = document.createElement(field.numeric ? "input" : "select");
      input.name = field.id;
      input.disabled = session.busy;
      if (input instanceof HTMLSelectElement) {
        if (!field.choices.length) input.add(new Option("None", ""));
        for (const c of field.choices) input.add(new Option(c.name, c.id));
        input.onchange = () => session.set(field.id, input.value);
      } else {
        input.type = "number";
        input.step = "any";
        input.min = "0";
        input.max = field.id === "position" ? "100" : "1000";
        input.required = field.id !== "screw";
        if (field.id === "screw") input.placeholder = "Unknown";
        input.oninput = () =>
          session.set(field.id, input.validity.badInput ? "invalid" : input.value);
      }
      input.value = field.value;
      label.append(field.label, input);
      return label;
    });
    if (!active?.parentElement || !labels.includes(active.parentElement))
      fields.replaceChildren(...labels);
    else {
      labels.forEach((label, index) => {
        const previous = fields.children[index];
        if (!previous) fields.append(label);
        else if (previous !== label) previous.replaceWith(label);
      });
      while (fields.children.length > labels.length) fields.lastElementChild?.remove();
    }
    headline.textContent = controls.status;
    detail.textContent = controls.detail;
    key.replaceChildren();
    const swatch = (colour: number, text: string) => {
      const item = document.createElement("span");
      item.style.setProperty("--sample-colour", `#${colour.toString(16).padStart(6, "0")}`);
      item.textContent = text;
      key.append(item);
    };
    const c = inspectionColours;
    if (session.staged) {
      swatch(c.below, "Current outline");
      swatch(c.solid, "Proposed");
    } else if (session.report) {
      if (session.report.plane) {
        swatch(c.solid, "Object");
        if (session.report.otherId) swatch(c.other, "Second");
      } else {
        swatch(c.ok, "Within limit");
        swatch(c.below, "Below");
        swatch(c.unknown, "Unknown");
      }
      if (session.report.otherId) swatch(c.collision, "Overlap");
    }
    actions.replaceChildren();
    for (const action of controls.actions) {
      if (options.some((f) => f.id === action.id)) continue;
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.inspection = action.id;
      button.textContent = action.label;
      button.disabled = !!action.disabled;
      button.onclick = () => {
        const invalid = fields.querySelector<HTMLInputElement>("input:invalid");
        if (invalid && action.id === "scan") invalid.reportValidity();
        else void session.activate(action.id);
      };
      actions.append(button);
    }
    evidence.hidden = !session.warnings.length;
    notes.replaceChildren(
      ...session.warnings.map((text) => {
        const p = document.createElement("p");
        p.textContent = text;
        return p;
      }),
    );
    if (focus instanceof HTMLSelectElement && !focus.isConnected)
      fields
        .querySelector<HTMLSelectElement>(`select[name="${focus.name}"]`)
        ?.focus({ preventScroll: true });
  };
  render();
  panel.scrollIntoView({ block: "nearest" });
  return render;
}
