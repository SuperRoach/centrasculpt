import { Group, type WebGLRenderer } from "three";
import { type AgentJob, type AgentProposals, executeProposal } from "./agent-access";
import { captureScenePreview } from "./agent-preview";
import { partMembers } from "./assembly";
import type { EnclosureFeatureChange, FeatureDefinition } from "./enclosure-features";
import { disposeGhost, ghost, SolidPreview, styleGhost } from "./enclosure-preview";
import type { EnclosureParameters } from "./enclosure-recipe";
import type { ExportProgress } from "./export-mesh";
import type { IndependentLayers } from "./independent-layers";
import { ModellingAPI } from "./modelling-api";
import { primitiveGeometry } from "./parametric-primitive";

export const previewModes = { technical: "Technical", solid: "Solid", xray: "X-ray" } as const;
export async function captureEnclosure(
  renderer: WebGLRenderer,
  editor: () => IndependentLayers,
  blocked: () => boolean,
  job: AgentJob,
  signal: AbortSignal,
  proposals: AgentProposals,
  editing: () => boolean,
  progress?: (p: ExportProgress) => void,
) {
  const layers = editor(),
    api = new ModellingAPI(layers, editing),
    revision = api.revision;
  const { mode, proposalId, baseId, lidId, parameters, features, featureChanges, ...args } =
    job.args as {
      mode: keyof typeof previewModes;
      proposalId?: string;
      baseId?: string;
      lidId?: string;
      parameters?: EnclosureParameters;
      features?: FeatureDefinition[];
      featureChanges?: EnclosureFeatureChange[];
      expectedRevision: string;
    };
  const fail = (code: string, message: string) => ({
    ok: false as const,
    revision,
    error: { code, message },
  });
  if (revision !== args.expectedRevision)
    return fail("revision_conflict", "Refresh scene_summary before capturing.");
  if (blocked() || layers.modellingBusy || !layers.recoveryReady)
    return fail("busy", "Finish the current operation first.");
  const proposal = proposals.current;
  const draft = !!parameters || !!featureChanges;
  const valid = () =>
    (!proposalId && (!draft || editing())) ||
    !!(
      proposal &&
      proposal === proposals.current &&
      proposal.id === proposalId &&
      proposals.owner === layers &&
      proposal.expectedRevision === revision &&
      Date.now() < proposal.expiresAt &&
      ["awaiting approval", "approved"].includes(proposal.state) &&
      editing()
    );
  const current = () =>
    valid() &&
    editor() === layers &&
    revision === layers.modellingRevision &&
    !blocked() &&
    !signal.aborted &&
    Date.now() < job.deadline;
  let stack = layers.project.layerStack,
    staging = 0;
  let ids: string[];
  if (features && (!parameters || baseId || lidId || featureChanges))
    return fail("invalid_input", "Creation features require parameters and no existing part IDs.");
  if (draft && proposalId) return fail("invalid_input", "Choose one preview source.");
  if (draft && (!!baseId !== !!lidId || (featureChanges && !baseId)))
    return fail("invalid_input", "Update previews require both baseId and lidId.");
  if (draft) {
    if (!editing())
      return fail("permission_denied", "Enable editing before previewing a new recipe.");
    const options = {
      expectedRevision: revision,
      dryRun: true,
      coalesceSourceMeshYields: true,
      signal,
      onProgress: (completed: number, total: number) =>
        progress?.({ stage: "Preparing enclosure sources", completed, total }),
      inspectDraft: (s: typeof stack, b: number) => {
        stack = s;
        staging = b;
      },
    };
    const result =
      baseId && lidId
        ? await api.enclosure.updateWithFeatures(
            baseId,
            lidId,
            parameters,
            featureChanges ?? [],
            options,
          )
        : await api.enclosure.createWithFeatures(parameters!, features ?? [], options);
    if (!result.ok) return result;
    if (!current() || stack === layers.project.layerStack)
      return fail("revision_conflict", "Preview superseded.");
    ids = [result.value.partIds.base, result.value.partIds.lid];
  } else if (proposalId) {
    if (baseId || lidId)
      return fail("invalid_input", "Use proposalId alone or baseId and lidId together.");
    if (!valid() || !proposal)
      return fail("revision_conflict", "Check proposal status, editing permission and revision.");
    if (
      !proposal.recipe ||
      ![
        "create",
        "update",
        "feature-set",
        "feature-remove",
        "house-component",
        "mount-component",
        "constrain-component",
        "correction",
      ].includes(proposal.recipe.type)
    )
      return fail("unsupported", "Choose a housing or attachment proposal.");
    const result = await executeProposal(layers, api, proposal, {
      expectedRevision: revision,
      dryRun: true,
      coalesceSourceMeshYields: true,
      signal,
      onProgress: (completed, total) =>
        progress?.({ stage: "Preparing enclosure sources", completed, total }),
      inspectDraft: (s, b) => {
        stack = s;
        staging = b;
      },
    });
    if (!result.ok || !current() || stack === layers.project.layerStack)
      return fail("operation_failed", "Proposal changed or could not be evaluated.");
    const pair = (result.value as { partIds?: { base: string; lid: string } }).partIds;
    if (!pair) return fail("invalid_input", "No enclosure pair.");
    ids = [pair.base, pair.lid];
  } else {
    if (!baseId || !lidId)
      return fail(
        "invalid_input",
        "Provide both baseId and lidId, parameters for a dry-run creation, or one proposalId.",
      );
    api.enclosure.inspect(baseId, lidId);
    ids = [baseId, lidId];
  }
  const base = stack.get(ids[0]);
  if (base.primitive?.kind !== "box") return fail("unsupported", "Expected an enclosure base.");
  const mm = layers.display.precision.millimetresPerUnit;
  const dimensions = [base.primitive.width, base.primitive.height, base.primitive.depth].map(
    (v, i) => v * base.transform.scale[i] * mm,
  );
  const solid = new SolidPreview(layers, current),
    guides = new Group();
  try {
    let spacing: number | undefined;
    if (mode === "solid")
      spacing = await solid.build(stack, ids, staging, (completed, total) =>
        progress?.({ stage: "Evaluating enclosure parts", completed, total }),
      );
    else {
      for (const id of ids)
        for (const member of partMembers(stack, id)) {
          const l = stack.get(member),
            p = l.primitive;
          if (!p || !["box", "cylinder", "tapered-box"].includes(p.kind)) continue;
          const cut = stack.layers.some((o) =>
            o.booleanModifiers?.some((m) => m.sourceId === member && m.operation === "difference"),
          );
          const shape = ghost(
            primitiveGeometry(p, 32),
            cut ? 0xffa351 : 0x55d5bd,
            p.kind === "box" ? p.cornerRadius : 0,
          );
          shape.position.fromArray(l.transform.position);
          shape.rotation.set(...l.transform.rotation, "XYZ");
          shape.scale.fromArray(l.transform.scale);
          guides.add(shape);
        }
      styleGhost(guides, previewModes[mode]);
    }
    if (!current()) return fail("revision_conflict", "Preview superseded.");
    return await captureScenePreview(
      renderer,
      editor,
      () => !current(),
      { ...job, args },
      signal,
      {
        group: mode === "solid" ? solid.group : guides,
        mode,
        dimensions,
        spacing,
        ids,
        proposalId,
        draft: draft || !!proposalId,
      },
      progress,
    );
  } finally {
    solid.dispose();
    disposeGhost(guides);
  }
}
