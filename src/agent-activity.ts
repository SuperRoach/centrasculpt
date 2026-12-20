import type { IndependentLayers } from "./independent-layers";
import { newId } from "./layers";
import { ModellingAPI, type ObjectMetadata } from "./modelling-api";

export type AgentChange = {
  reference?: boolean;
  id: string;
  name: string;
  status: "created" | "modified" | "deleted" | "unchanged";
};
export type AgentActivity = {
  id: string;
  time: number;
  description: string;
  outcome: "committed" | "failed";
  revision: string;
  objects: AgentChange[];
  error?: string;
};
const actions: Record<string, string> = {
  create_primitive: "Create primitive",
  update_primitive: "Resize primitive",
  transform_object: "Transform object",
  move_object: "Move object",
  rotate_object: "Rotate object",
  scale_object: "Scale object",
  scale_primitive: "Resize primitive",
  apply_changes: "Apply modelling batch",
  apply_approved_proposal: "Apply approved plan",
  create_enclosure: "Create enclosure",
  apply_placement: "Place components or objects",
  apply_design_recipe: "Build component design",
  apply_component_feature: "Generate component feature",
  refit_component_features: "Refit linked component features",
  create_sculpt_regions: "Create sculpt detail",
  set_enclosure_feature: "Set enclosure feature",
  remove_enclosure_feature: "Remove enclosure feature",
  update_enclosure: "Update enclosure",
  create_connector: "Create connector",
  edit_enclosure_opening: "Edit enclosure opening",
  edit_component: "Edit component reference",
  undo: "Undo",
  redo: "Redo",
};
const commandActions = new Set([
  "group_create",
  "object_parent",
  "object_flag",
  "object_duplicate",
  "object_delete",
  "object_rename",
  "object_semantics",
  "object_colour",
  "boolean_create",
  "boolean_update",
  "boolean_remove",
  "array_create",
  "array_update",
  "array_remove",
  "part_define",
  "part_remove",
  "part_assign",
  "part_clearance",
  "part_mate",
  "primitive_bake",
  "boolean_bake",
  "array_bake",
  "primitive_create",
  "primitive_update",
  "object_transform",
]);
export function isCorrectionPreview(name: string): boolean {
  return ["suggest_corrections", "preview_correction", "verify_correction"].includes(name);
}
export function supportsAgentTransaction(name: string): boolean {
  return (
    isCorrectionPreview(name) ||
    ["preview_changes", "dry_run_changes"].includes(name) ||
    (agentTransaction(name, {}) &&
      !["apply_approved_proposal", "undo", "redo", "edit_component"].includes(name))
  );
}
export function agentTransaction(name: string, args: Record<string, unknown>): boolean {
  return args.dryRun !== true && (Object.hasOwn(actions, name) || commandActions.has(name));
}
export function agentObjects(editor: IndependentLayers): ObjectMetadata[] {
  const api = new ModellingAPI(editor);
  return [...editor.project.layerStack.layers, ...editor.project.layerStack.hierarchy.groups].map(
    (node) => api.objectMetadata(node.id),
  );
}
export function describeAgentResult(
  name: string,
  title: string | undefined,
  before: ObjectMetadata[],
  after: ObjectMetadata[],
  revision: string,
  result: unknown,
): AgentActivity {
  const r = result as {
    ok?: boolean;
    error?: { code?: string; message?: string };
    value?: {
      placement?: { basis: string };
      component?: { id: string };
      constraintReport?: { constraints: { componentId: string } } | null;
      changes?: { modified: string[] };
    };
  };
  const previous = new Map(before.map((o) => [o.id, o]));
  const next = new Map(after.map((o) => [o.id, o]));
  const objects: AgentChange[] = [];
  if (r?.ok) {
    for (const o of after) {
      if (!previous.has(o.id)) objects.push({ id: o.id, name: o.name, status: "created" });
      else if (JSON.stringify(previous.get(o.id)) !== JSON.stringify(o))
        objects.push({ id: o.id, name: o.name, status: "modified" });
    }
    for (const o of before)
      if (!next.has(o.id)) objects.push({ id: o.id, name: o.name, status: "deleted" });
    for (const id of r.value?.changes?.modified ?? [])
      if (
        r.value?.placement?.basis === "component_envelope" ||
        r.value?.component?.id === id ||
        r.value?.constraintReport?.constraints.componentId === id
      )
        objects.push({ id, name: "Component reference", reference: true, status: "modified" });
  }
  return {
    id: newId(),
    time: Date.now(),
    description: (title || actions[name] || name.replaceAll("_", " ")).slice(0, 160),
    outcome: r?.ok ? "committed" : "failed",
    revision: revision.slice(0, 128),
    objects: objects
      .slice(0, 128)
      .map((o) => ({ ...o, id: o.id.slice(0, 128), name: o.name.slice(0, 128) })),
    ...(r?.ok
      ? {}
      : {
          error:
            `${r?.error?.code ?? "operation_failed"}: ${r?.error?.message ?? "Operation failed"}`.slice(
              0,
              400,
            ),
        }),
  };
}
/** Bounded, detached session state; neither project data nor a claim about Undo availability. */
export class AgentActivityHistory {
  private entries: AgentActivity[] = [];
  private owner: IndependentLayers | undefined;
  constructor(readonly notify: () => void = () => {}) {}
  sync(editor: IndependentLayers): boolean {
    if (this.owner === editor) return false;
    this.owner = editor;
    this.clear();
    return true;
  }
  clear(): void {
    this.entries = [];
    this.notify();
  }
  add(entry: AgentActivity): void {
    this.entries.unshift(structuredClone(entry));
    this.entries.length = Math.min(this.entries.length, 20);
    this.notify();
  }
  snapshot(): AgentActivity[] {
    return structuredClone(this.entries);
  }
}
