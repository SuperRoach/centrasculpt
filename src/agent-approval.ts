import type { AgentJob } from "./agent-access";
import { agentTransaction } from "./agent-activity";
import type { IndependentLayers } from "./independent-layers";

export type EditingMode = "read-only" | "review" | "direct";

// The browser checks the command independently of the transport. The catalog
// test compares every entry here to the bridge's classification.
const inspection = new Set([
  "capture_enclosure_preview",
  "capture_scene_preview",
  "inspect_print_mesh",
  "get_connection_status",
  "scene_summary",
  "list_objects",
  "get_object",
  "list_agent_jobs",
  "get_transaction",
  "cancel_transaction",
  "get_hierarchy",
  "list_booleans",
  "get_booleans",
  "list_arrays",
  "get_array",
  "list_parts",
  "get_part",
  "get_bounds",
  "get_source_diagnostics",
  "inspect_enclosure",
  "sample_enclosure",
  "inspect_parts",
  "get_geometry_diagnostics",
  "start_diagnostics_job",
  "get_diagnostics_job",
  "cancel_diagnostics_job",
  "get_capabilities",
  "suggest_enclosure",
  "inspect_components",
  "inspect_component_fit",
  "inspect_spatial",
  "inspect_assembly_access",
  "inspect_printability",
  "inspect_visual",
  "inspect_manufacturing",
  "inspect_semantics",
  "inspect_design_issues",
  "verify_correction",
  "get_proposal",
  "cancel_proposal",
  "enclosure_anchors",
  "list_enclosure_features",
  "get_enclosure_feature",
  "start_preview_job",
  "get_artifact_job",
  "cancel_artifact_job",
  "get_preview_image",
]);
const previews = new Set([
  "preview_changes",
  "dry_run_changes",
  "preview_correction",
  "suggest_corrections",
]);
const dryRunTools = new Set([
  "create_enclosure",
  "update_enclosure",
  "set_enclosure_feature",
  "remove_enclosure_feature",
  "apply_placement",
  "apply_design_recipe",
  "apply_component_feature",
  "refit_component_features",
  "create_sculpt_regions",
]);
const proposals = new Set([
  "propose_changes",
  "propose_enclosure",
  "propose_component_feature",
  "propose_modelling",
]);
const files = new Set([
  "start_save_job",
  "start_export_job",
  "save_current_project",
  "export_current_project",
]);

export function actionKind(name: string, args: AgentJob["args"]) {
  if (inspection.has(name)) return "read";
  if (proposals.has(name) || name === "apply_approved_proposal") return "proposal";
  if (
    previews.has(name) ||
    (dryRunTools.has(name) && args.dryRun === true) ||
    (name === "edit_enclosure_opening" && args.dryRun !== false)
  )
    return "preview";
  if (files.has(name) || name === "set_enclosure_preview_mode" || agentTransaction(name, {}))
    return "action";
  return "unknown";
}

type Scope = {
  owner: IndependentLayers;
  projectName: string;
  libraryKey: string;
};
type Pending = Scope & {
  projectId: string;
  revision: string;
  name: string;
  request: string;
  description: string;
  showInputs: boolean;
  expires: number;
  approved: boolean;
  historyStep?: string;
};
type Refusal = { code: string; message: string };
function describeAction({ name, args }: AgentJob, { projectName }: Scope, historyStep?: string) {
  const project = JSON.stringify(projectName);
  if (name === "undo" || name === "redo")
    return `${name === "undo" ? "Undo" : "Redo"} ${historyStep} in ${project}. This uses your shared history and may affect your own work.`;
  if (name === "save_current_project" || name === "start_save_job") {
    const rename =
      args.name && args.name !== projectName
        ? ` and rename it to ${JSON.stringify(args.name)}`
        : "";
    return `Save ${project} in this browser’s Project Library${rename}. Any linked .form file on disk stays unchanged.`;
  }
  if (name === "export_current_project" || name === "start_export_job")
    return args.format === "stl"
      ? `Request an STL download of part ${JSON.stringify(args.partId)} from ${project} at ${args.quality ?? "fast"} quality (${args.resolution ?? 192}³).`
      : `Request a browser download of ${JSON.stringify(projectName + ".form")}.`;
  const source = (args.source ?? args.parameters) as Record<string, unknown> | undefined;
  if (typeof source?.innerWidthMm === "number") {
    const outside =
      typeof source.wallThicknessMm === "number"
        ? ` · outside width ${Number((source.innerWidthMm + 2 * source.wallThicknessMm).toPrecision(12))} mm`
        : "";
    return `${name.replaceAll("_", " ")} in ${project} · inside width ${source.innerWidthMm} mm${outside}. Check the exact inputs below.`;
  }
  const width = source?.width;
  const dimensions = typeof width === "number" ? ` · width ${width} ${args.unit ?? "mm"}` : "";
  return `${name.replaceAll("_", " ")} in ${project}${dimensions}. Check the exact inputs below.`;
}

/** A pending action belongs to one browser grant. Approving never executes
 * code. The next matching request consumes the approval before dispatch. */
export class AgentActionReview {
  private pending?: Pending;
  constructor(private readonly changed: (pending?: Readonly<Pending>) => void = () => {}) {}
  get current() {
    return this.pending;
  }
  status() {
    const p = this.pending;
    return p
      ? { name: p.name, state: p.approved ? "approved" : "awaiting approval", expiresAt: p.expires }
      : null;
  }
  clear() {
    if (!this.pending) return;
    this.pending = undefined;
    this.changed();
  }
  refresh(scope: Scope) {
    const p = this.pending;
    if (
      p &&
      (Date.now() >= p.expires ||
        scope.owner !== p.owner ||
        scope.owner.project.id !== p.projectId ||
        scope.owner.modellingRevision !== p.revision ||
        scope.libraryKey !== p.libraryKey ||
        scope.projectName !== p.projectName ||
        (p.historyStep && scope.owner.historyStep(p.name === "redo") !== p.historyStep))
    )
      this.clear();
  }
  approve(scope: Scope) {
    this.refresh(scope);
    if (!this.pending) return false;
    this.pending.approved = true;
    this.changed(this.pending);
    return true;
  }
  authorize(
    job: AgentJob,
    scope: Scope,
    mode: EditingMode,
    receiptOnly = false,
  ): "allow" | "reviewed" | Refusal {
    if (mode !== "review") this.clear();
    this.refresh(scope);
    const { name, args } = job;
    const kind = actionKind(name, args);
    if (kind === "unknown" || job.write !== (kind !== "read"))
      return {
        code: "unsupported",
        message: "Unexpected tool or permissions. Update Pliant before trying again.",
      };
    if (kind === "read") return "allow";
    if (mode === "read-only")
      return {
        code: "permission_denied",
        message: "This connection is read-only. Enable editing in Pliant.",
      };
    if (mode === "direct" || kind === "preview" || receiptOnly) return "allow";
    if (kind === "proposal")
      return this.pending
        ? { code: "busy", message: "Finish or reject the pending action first." }
        : "allow";
    const { owner } = scope;
    const revision = owner.modellingRevision;
    if (args.expectedRevision !== revision)
      return {
        code: "revision_conflict",
        message: "Scene changed. Read scene_summary before requesting approval.",
      };
    const history = name === "undo" || name === "redo";
    const historyStep = history ? owner.historyStep(name === "redo") : undefined;
    if (history && !historyStep) return { code: "unavailable", message: `Nothing to ${name}.` };
    const request = JSON.stringify({ name, args }, null, 2);
    if (!this.pending) {
      this.pending = {
        ...scope,
        name,
        projectId: owner.project.id,
        revision,
        request,
        historyStep,
        description: describeAction(job, scope, historyStep),
        showInputs: !history && !files.has(name),
        expires: Date.now() + 120000,
        approved: false,
      };
      this.changed(this.pending);
    } else if (request !== this.pending.request) {
      return {
        code: "review_conflict",
        message: "A different action is pending. Finish or reject it first.",
      };
    }
    if (!this.pending.approved)
      return {
        code: "review_required",
        message:
          "Ask the user to review the action in Pliant. Retry this exact request once only after scene_summary.actionReview.state is approved. A missing action means it was cancelled or expired.",
      };
    this.clear();
    return "reviewed";
  }
}
