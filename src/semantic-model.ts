import { z } from "zod";
import { type ComponentConstraints, constrainedSource } from "./component-constraints";
import { componentHoles, functionalFeatures, presetFor } from "./component-references";
import type { EnclosureRecipes } from "./enclosure-recipe";
import type { IndependentLayers } from "./independent-layers";
import type { SdfLayer } from "./layers";
import type { SemanticIntent } from "./semantic-intent";
import { type FeatureLinkState, featureLinkState } from "./semantic-links";

// Project IDs are only unique within their own namespace. Holes are
// indexed in the same order as the mounting recipe's post/bore pairs.
export const semanticFocusSchema = z.strictObject({
  kind: z.enum(["layer", "component", "group"]),
  id: z.string().min(1).max(128),
});
export type SemanticFocus = z.infer<typeof semanticFocusSchema>;
type NodeKind = SemanticFocus["kind"] | "hole" | "connector";
const key = (kind: NodeKind, id: string) => `${kind}:${id}`;
const source = (id: string) => key("layer", id);
const component = (id: string) => key("component", id);
const scoped = (owner: string, id: number | string) => JSON.stringify([owner, id]);
const hole = (owner: string, index: number) => key("hole", scoped(owner, index));
const port = (owner: string, id: string) => key("connector", scoped(owner, id));

const purposes = {
  group: "Organise objects and transform them together.",
  sculpt: "Store editable sculpted material.",
  primitive: "Define a parametric solid.",
  tube: "Define a swept tube from its control points.",
  detail: "Add or remove local material on the parent surface.",
  printable_part: "Collect the sources of an independently printable part.",
  enclosure_base: "House the components and carry their mounting features.",
  enclosure_lid: "Close the enclosure.",
  cavity: "Remove the interior volume of the base.",
  lid_lip: "Locate the lid inside the base.",
  lip_cavity: "Hollow the lid lip.",
  pull_tab: "Provide a grip for sliding the lid out.",
  finger_recess: "Make room beneath the pull tab for a fingertip.",
  rail_slot: "Guide the sliding lid.",
  retention_bump: "Retain the lid.",
  pcb: "Represent a circuit board for fit and placement checks.",
  switch: "Represent a switch and its actuator.",
  mounting_hole: "Locate a fastener on the board.",
  connector: "Locate a functional interface on the component.",
  button: "Locate the switch actuator.",
  mounting_post: "Support the board above the enclosure floor.",
  mounting_bore: "Provide a fastener passage through the mounting post.",
  opening: "Remove material from the selected enclosure wall.",
  connector_opening: "Provide access to the linked component interface.",
  button_plunger: "Transfer motion to the switch.",
  button_shaft: "Guide the plunger through the opening.",
  button_retainer: "Capture the plunger inside the enclosure.",
  retainer_socket: "Provide the shaft opening in the retainer.",
  missing: "The referenced object is no longer available.",
};
type Role = keyof typeof purposes;
type EditRoute =
  | "object"
  | "group"
  | "enclosure"
  | "component"
  | "constraints"
  | "local_detail"
  | "none";
type Status = FeatureLinkState["status"] | "disabled";
export type SemanticNode = {
  key: string;
  kind: NodeKind;
  id: string;
  label: string;
  role: Role;
  purpose: string;
  semantics?: SemanticIntent;
  editability: { editable: boolean; via: EditRoute; reason: string };
  baseId?: string;
  componentId?: string;
  attachmentId?: string;
  holeIndex?: number;
  holeLocalMM?: { x: number; z: number; diameter: number };
  featureId?: string;
  anchor?: string;
  constraints?: ComponentConstraints;
  status?: Status;
  reasons?: string[];
};
export type SemanticRelationship = {
  from: string;
  to: string;
  kind:
    | "part_of"
    | "attached_to"
    | "paired_with"
    | "supports"
    | "aligned_with"
    | "cuts"
    | "adds_to"
    | "intersects"
    | "controlled_by"
    | "actuates";
  status: Status;
};
export type SemanticModel = {
  version: 1;
  projectId: string;
  nodes: SemanticNode[];
  relationships: SemanticRelationship[];
  warnings: string[];
};

function route(via: EditRoute, reason = "") {
  return { editable: via !== "none", via, reason };
}
function sourceRoute(editor: IndependentLayers, layer: SdfLayer) {
  if (layer.locked || !layer.visible)
    return route("none", "The layer or an ancestor is hidden or locked.");
  if (layer.adaptive) return route("local_detail", "Use Local detail to edit this surface.");
  if (constrainedSource(editor, layer.id))
    return route(
      "constraints",
      "Preserve the saved board constraints or release them before independent geometry edits.",
    );
  if (layer.assemblyPart?.enclosure)
    return route("enclosure", "Use the enclosure recipe to keep the parts matched.");
  return route("object");
}

/** Rebuild the read model from the same native records used to edit and
 * duplicate the construction. Never cache a second set of relationship IDs. */
export function inspectSemanticModel(
  editor: IndependentLayers,
  enclosure: EnclosureRecipes,
  focus?: SemanticFocus,
): SemanticModel {
  const { layerStack: stack } = editor.project;
  const nodes = new Map<string, SemanticNode>();
  const edges: SemanticRelationship[] = [];
  const messages: { keys: string[]; text: string }[] = [];
  const node = (
    kind: NodeKind,
    id: string,
    label: string,
    role: Role,
    editability: SemanticNode["editability"],
  ) => {
    const item: SemanticNode = {
      key: key(kind, id),
      kind,
      id,
      label,
      role,
      purpose: purposes[role],
      editability,
    };
    nodes.set(item.key, item);
    return item;
  };
  const edge = (
    from: string,
    kind: SemanticRelationship["kind"],
    to: string,
    status: Status = "current",
  ) => {
    if (!nodes.has(from) || !nodes.has(to)) return;
    edges.push({ from, kind, to, status });
  };
  const assignRole = (id: string, role: Role, via: EditRoute = "enclosure") => {
    const item = nodes.get(source(id));
    if (!item) return;
    item.role = role;
    item.purpose = item.semantics?.purpose ?? purposes[role];
    if (item.editability.via === "object") item.editability = route(via);
    return item;
  };
  for (const group of stack.hierarchy.groups)
    node(
      "group",
      group.id,
      group.name,
      "group",
      group.editable
        ? route("group")
        : route("none", "The group or an ancestor is hidden or locked."),
    );
  for (const l of stack.layers) {
    const intent = l.assemblyPart?.enclosure;
    const role: Role =
      intent?.role === "base"
        ? "enclosure_base"
        : intent?.role === "lid"
          ? "enclosure_lid"
          : l.assemblyPart
            ? "printable_part"
            : l.detail
              ? "detail"
              : l.primitive
                ? "primitive"
                : l.procedural
                  ? "tube"
                  : "sculpt";
    const item = node("layer", l.id, l.name, role, sourceRoute(editor, l));
    if (l.semantics) {
      item.semantics = { ...l.semantics };
      item.purpose = l.semantics.purpose;
    }
    if (intent?.constraints) item.constraints = { ...intent.constraints };
  }
  for (const item of nodes.values()) {
    const parent = stack.hierarchy.parent(item.id);
    if (parent)
      edge(item.key, "part_of", nodes.has(source(parent)) ? source(parent) : key("group", parent));
  }
  for (const l of stack.layers) {
    if (l.detail) edge(source(l.id), "attached_to", source(l.detail.hostId));
    for (const m of l.booleanModifiers ?? [])
      edge(
        source(m.sourceId),
        m.operation === "difference" ? "cuts" : m.operation === "union" ? "adds_to" : "intersects",
        source(l.id),
        m.enabled ? "current" : "disabled",
      );
  }
  const bases = stack.layers.filter((l) => l.assemblyPart?.enclosure?.role === "base");
  const lids = stack.layers.filter((l) => l.assemblyPart?.enclosure?.role === "lid");
  const parameters = (l: SdfLayer) => JSON.stringify(l.assemblyPart?.enclosure?.parameters);
  for (const base of bases) {
    const matches = lids.filter((l) => parameters(l) === parameters(base));
    if (
      matches.length !== 1 ||
      bases.filter((l) => parameters(l) === parameters(base)).length !== 1
    ) {
      messages.push({
        keys: [base, ...matches].map((l) => source(l.id)),
        text: `${base.name} has no unique matching lid. Review the enclosure pair.`,
      });
      continue;
    }
    const lid = matches[0];
    try {
      const { ids } = enclosure.inspect(base.id, lid.id);
      edge(source(lid.id), "paired_with", source(base.id));
      assignRole(ids.cavity, "cavity");
      assignRole(ids.lip, ids.railSlot ? "pull_tab" : "lid_lip");
      assignRole(ids.lipCavity, ids.railSlot ? "finger_recess" : "lip_cavity");
      if (ids.railSlot) assignRole(ids.railSlot, "rail_slot");
      for (const bump of [ids.leftBump, ids.rightBump])
        if (bump) assignRole(bump, "retention_bump");
    } catch (error) {
      messages.push({
        keys: [source(base.id), source(lid.id)],
        text: error instanceof Error ? error.message : "Review enclosure sources.",
      });
    }
  }
  for (const board of editor.display.components) {
    const target = board.hostId ? nodes.get(source(board.hostId)) : undefined;
    const host =
      target?.role === "enclosure_base" || target?.role === "enclosure_lid" ? target : undefined;
    const binding =
      host && host.constraints?.componentId === board.id ? host.constraints : undefined;
    const via = binding
      ? route("constraints", "Change placement through the saved board constraints.")
      : route("component");
    const ref = node(
      "component",
      board.id,
      presetFor(board.preset).name,
      board.preset === "tactile" ? "switch" : "pcb",
      via,
    );
    if (host) {
      edge(ref.key, "attached_to", host.key);
      if (host.role === "enclosure_base") ref.baseId = host.id;
      if (binding) {
        ref.constraints = { ...binding };
        edge(ref.key, "controlled_by", host.key);
        if (binding.centreXZ) edge(ref.key, "aligned_with", host.key);
      }
    } else if (board.hostId) {
      ref.status = "missing";
      messages.push({
        keys: [ref.key],
        text: `${ref.label} has a missing host (${board.hostId}).`,
      });
    }
    for (const [index, position] of componentHoles(board).entries()) {
      const edit =
        board.preset === "pcb"
          ? via
          : route("none", "Hole geometry is defined by the component preset.");
      const h = node(
        "hole",
        scoped(board.id, index),
        `Mounting hole ${index + 1}`,
        "mounting_hole",
        edit,
      );
      h.componentId = board.id;
      h.holeIndex = index;
      h.holeLocalMM = { ...position };
      edge(h.key, "part_of", ref.key);
    }
    for (const f of functionalFeatures(board.preset)) {
      const c = node(
        "connector",
        scoped(board.id, f.id),
        f.name,
        f.type === "button" ? "button" : "connector",
        route("none", "The interface belongs to the component preset."),
      );
      c.componentId = board.id;
      c.featureId = f.id;
      edge(c.key, "part_of", ref.key);
    }
  }

  for (const base of bases)
    for (const feature of base.assemblyPart?.enclosure?.features ?? []) {
      const { definition: d, sourceIds } = feature;
      const state = featureLinkState(editor, base.id, feature);
      const board = d.association?.componentId;
      const owners = sourceIds.map(source);
      if (state.printableIds) owners.push(...state.printableIds.map(source));
      if (board) owners.push(component(board));
      if (state.status !== "current" && state.status !== "unlinked")
        messages.push({
          keys: [...owners, source(base.id)],
          text: `${d.name} · ${state.reasons.join(" ")}`,
        });
      if (board && !nodes.has(component(board))) {
        const missing = node(
          "component",
          board,
          "Missing component",
          "missing",
          route("none", "Restore or relink the component."),
        );
        missing.status = "missing";
      }
      for (const [index, id] of sourceIds.entries()) {
        const role =
          d.kind === "mounting"
            ? index % 2
              ? "mounting_bore"
              : "mounting_post"
            : board
              ? "connector_opening"
              : "opening";
        const item = assignRole(id, role);
        if (!item) continue;
        item.baseId = base.id;
        item.attachmentId = sourceIds[0];
        item.anchor = d.anchor;
        item.status = state.status;
        item.reasons = [...state.reasons];
        edge(
          item.key,
          "attached_to",
          source(base.id),
          state.sources[index].current ? "current" : "stale",
        );
        if (!board) {
          if (role === "mounting_post" && !item.semantics)
            item.purpose = "Provide a mounting point on the enclosure floor.";
          continue;
        }
        item.componentId = board;
        if (d.kind === "mounting") {
          item.holeIndex = Math.floor(index / 2);
          if (role === "mounting_post") edge(item.key, "supports", component(board), state.status);
          edge(item.key, "aligned_with", hole(board, item.holeIndex), state.status);
        } else if (d.association) {
          const { featureId } = d.association;
          item.featureId = featureId;
          let target = port(board, featureId);
          if (!nodes.has(target) && state.status !== "missing") {
            // Multiple manually measured interfaces on the same PCB can all
            // have the feature ID "generic". Each belongs to its own opening.
            const custom = node(
              "connector",
              JSON.stringify([board, featureId, id]),
              featureId,
              "connector",
              route("component", "User-measured interface."),
            );
            target = custom.key;
            custom.componentId = board;
            custom.featureId = featureId;
            custom.attachmentId = id;
            edge(custom.key, "part_of", component(board));
          }
          edge(item.key, "aligned_with", target, state.status);
          const parts: Role[] = [
            "button_plunger",
            "button_shaft",
            "button_retainer",
            "retainer_socket",
          ];
          for (const [i, piece] of (state.printableIds ?? []).entries()) {
            const part = assignRole(piece, parts[i]);
            if (!part) continue;
            part.baseId = base.id;
            part.status = state.status;
            part.reasons = [...state.reasons];
            part.attachmentId = id;
            part.componentId = board;
            part.featureId = featureId;
            edge(part.key, "aligned_with", item.key, state.status);
            if (i === 0) edge(part.key, "actuates", target, state.status);
          }
        }
        if (constrainedSource(editor, id))
          edge(item.key, "controlled_by", component(board), state.status);
      }
    }

  const focusKey = focus && key(focus.kind, focus.id);
  const include = new Set<string>();
  if (focusKey) {
    include.add(focusKey);
    for (const link of edges)
      if (link.from === focusKey || link.to === focusKey) {
        include.add(link.from);
        include.add(link.to);
      }
  }
  const visible = (k: string) => !focusKey || include.has(k);
  return {
    version: 1,
    projectId: editor.project.id,
    nodes: focusKey
      ? [...include].map((k) => nodes.get(k)).filter((n): n is SemanticNode => !!n)
      : [...nodes.values()],
    relationships: edges.filter((e) => visible(e.from) && visible(e.to)),
    warnings: messages.filter((m) => !focusKey || m.keys.includes(focusKey)).map((m) => m.text),
  };
}
