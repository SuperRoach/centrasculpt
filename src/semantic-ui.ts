import type { IndependentLayers } from "./independent-layers";
import { ModellingAPI } from "./modelling-api";
import { type SemanticIntent, semanticIntentSchema } from "./semantic-intent";

const readable = (text: string) => text.replaceAll("_", " ");

/** The selected card moves with the layer palette. Only query the graph on
 * opening or revision changes. A draft belongs to the revision shown here. */
export function semanticUI(
  layers: () => IndependentLayers,
  busy: () => boolean,
  beforeAction: () => void,
  changed: () => void,
) {
  const panel = document.createElement("details");
  panel.id = "layer-semantics";
  panel.className = "layer-boolean-settings";
  panel.style.overflowWrap = "anywhere";
  panel.innerHTML = `<summary>Layer role and purpose</summary>
    <div role="region" aria-label="Layer meaning"></div>
    <div class="enclosure-feature-body">
      <label>Custom role<select data-layer-focus="semantic-role"></select></label>
      <label>Custom purpose<input type="text" maxlength="240" data-layer-focus="semantic-purpose"></label>
    </div>
    <div class="layer-geometry-actions">
      <button type="button" data-layer-focus="semantic-save">Set intent</button>
      <button type="button" data-layer-focus="semantic-clear">Clear intent</button>
    </div>
    <p aria-live="polite"></p>`;
  const [body] = panel.querySelectorAll<HTMLElement>('[role="region"]');
  const [role] = panel.querySelectorAll("select");
  const [purpose] = panel.querySelectorAll("input");
  const [save, remove] = panel.querySelectorAll("button");
  const [notice] = panel.querySelectorAll("p");
  role.add(new Option("Choose a role", ""));
  for (const name of semanticIntentSchema.shape.role.options)
    role.add(new Option(name[0].toUpperCase() + name.slice(1), name));
  let shown:
    | { owner: IndependentLayers; id: string; revision: string; custom?: SemanticIntent }
    | undefined;
  let saving = false;
  const dirty = () =>
    role.value !== (shown?.custom?.role ?? "") ||
    purpose.value.trim() !== (shown?.custom?.purpose ?? "");
  function controls() {
    const editor = layers();
    const disabled =
      !shown ||
      saving ||
      busy() ||
      editor.duplicating ||
      editor.modellingBusy ||
      !editor.recoveryReady ||
      !editor.project.activeLayer.editable;
    role.disabled = purpose.disabled = disabled;
    save.disabled = disabled || !role.value || !purpose.value.trim() || !dirty();
    remove.disabled = disabled || !shown?.custom;
  }
  function paragraph(host: HTMLElement, text: string) {
    const p = document.createElement("p");
    p.textContent = text;
    host.append(p);
  }
  function sync() {
    if (!panel.open || saving) return;
    const owner = layers(),
      id = owner.project.activeLayerId;
    if (owner.selectedGroupId) {
      shown = undefined;
      return;
    }
    const api = new ModellingAPI(owner),
      revision = api.revision;
    const sameLayer = shown?.owner === owner && shown.id === id;
    if (sameLayer && shown?.revision === revision) return controls();
    const stale = sameLayer && dirty();
    shown = undefined;
    role.value = purpose.value = "";
    body.replaceChildren();
    const result = api.inspectSemantics({
      expectedRevision: revision,
      focus: { kind: "layer", id },
    });
    if (!result.ok) {
      notice.textContent = result.error.message;
      return controls();
    }
    const { nodes, relationships, warnings } = result.value;
    const focus = nodes[0];
    if (focus?.kind !== "layer" || focus.id !== id) {
      notice.textContent = "Select a layer to inspect.";
      return controls();
    }
    shown = { owner, id, revision, custom: focus.semantics };
    paragraph(body, `${focus.label} · ${readable(focus.role)}`);
    paragraph(body, focus.purpose);
    if (focus.status === "unlinked") paragraph(body, "No component association.");
    const { editable, via, reason } = focus.editability;
    paragraph(body, [editable ? `Edit via ${readable(via)}.` : "Read only.", reason].join(" "));
    const related = relationships.filter(
      (link) => link.from === focus.key || link.to === focus.key,
    );
    if (related.length) {
      const names = new Map(
        nodes.map(({ key, label, holeLocalMM }) => {
          const hole = holeLocalMM
            ? ` (Ø ${holeLocalMM.diameter} mm, board X ${holeLocalMM.x}, Z ${holeLocalMM.z} mm)`
            : "";
          return [key, label + hole] as const;
        }),
      );
      const links = document.createElement("details");
      const title = document.createElement("summary");
      title.textContent = `Linked objects (${related.length})`;
      links.append(title);
      links.open = related.length <= 8;
      for (const { from, to, kind, status } of related) {
        const state = status === "current" ? "" : ` · ${readable(status)}`;
        paragraph(
          links,
          `${names.get(from) ?? "Missing source"} ${readable(kind)} ${names.get(to) ?? "missing target"}${state}`,
        );
      }
      body.append(links);
    }
    for (const warning of warnings) paragraph(body, warning);
    role.value = focus.semantics?.role ?? "";
    purpose.value = focus.semantics?.purpose ?? "";
    notice.textContent = stale ? "The model changed. Current intent reloaded." : "";
    controls();
  }
  async function commit(clear: boolean) {
    const current = shown;
    if (!current || saving || busy()) return;
    const { owner, id, revision } = current;
    let semantics: SemanticIntent | null = null;
    if (!clear) {
      const input = semanticIntentSchema.safeParse({ role: role.value, purpose: purpose.value });
      if (!input.success) {
        notice.textContent = "Choose a role and enter a purpose of up to 240 characters.";
        return;
      }
      semantics = input.data;
    }
    let message = "";
    saving = true;
    controls();
    try {
      beforeAction();
      if (owner !== layers() || owner.selectedGroupId || owner.project.activeLayerId !== id)
        throw new Error("Layer selection changed. Review the selected layer.");
      const result = await new ModellingAPI(owner).execute(
        { type: "object.semantics", id, semantics },
        { expectedRevision: revision },
      );
      if (!result.ok) throw new Error(result.error.message);
      message = clear ? "Custom intent cleared." : "Custom intent saved.";
      changed();
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    } finally {
      saving = false;
      sync();
      if (shown?.owner === owner && shown.id === id) notice.textContent = message;
    }
  }
  panel.ontoggle = () => {
    if (!panel.open) shown = undefined;
    else sync();
  };
  panel.addEventListener("focusin", sync);
  role.onchange = purpose.oninput = () => {
    notice.textContent = "";
    controls();
  };
  save.onclick = () => commit(false);
  remove.onclick = () => commit(true);
  return { element: panel, sync };
}
