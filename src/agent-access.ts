import { Euler, Quaternion } from "three";
import {
  type AgentActivity,
  agentObjects,
  agentTransaction,
  describeAgentResult,
  isCorrectionPreview,
  supportsAgentTransaction,
} from "./agent-activity";
import {
  type ComponentEdit,
  type ComponentRecipe,
  type ComponentRefitRecipe,
  editComponent,
  inspectComponents,
  planComponentFeature,
  planComponentRefit,
} from "./agent-components";
import {
  AGENT_OPERATION_TIMEOUT_MS,
  type AgentJobSummary,
  compactOlder,
  compactResult,
  summarizeJobs,
} from "./agent-jobs";
import { agentPerformanceEnabled, recordAgentPerformance } from "./agent-performance";
import type { AssemblyRequest } from "./assembly-analysis";
import { inspectComponentFit } from "./component-fit";
import type {
  CorrectionCandidate,
  CorrectionRecipe,
  CorrectionVerification,
} from "./design-corrections";
import type { DesignInspection } from "./design-issues";
import type { DesignRecipe } from "./design-recipes";
import type { EnclosureFeatureChange, FeatureDefinition, OpeningEdit } from "./enclosure-features";
import type { EnclosureParameters } from "./enclosure-recipe";
import { linkedFeatureWarnings, type SizingRequest, suggestEnclosure } from "./enclosure-sizing";
import type { ExportProgress } from "./export-mesh";
import type { IndependentLayers } from "./independent-layers";
import type { PlacementReport, PlacementRequest } from "./intelligent-placement";
import { newId } from "./layers";
import {
  type AnalysisRequest,
  type BatchOptions,
  type BatchReport,
  ModellingAPI,
  type ModellingCommand,
  type ModellingQuery,
  type ModellingStep,
  type ObjectMetadata,
} from "./modelling-api";
import type { ModellingPlan } from "./modelling-planner";
import { ARRAY_MAX_INSTANCES } from "./object-array";
import { type PhysicalUnit, unitMM } from "./physical-units";
import type { PrintabilityRequest } from "./printability-analysis";
import { layerCapacity, MAX_DETAIL_LAYERS, MAX_PROJECT_LAYERS } from "./project";
import type { DetailRegion } from "./sculpt-detail";
import type { SemanticFocus } from "./semantic-model";
import type { Vec3 } from "./transform";
import { scaledPrimitive } from "./transform-tools";

export type AgentJob = {
  write?: boolean;
  requestFingerprint?: string;
  id: string;
  deadline: number;
  name: string;
  args: Record<string, unknown>;
};
export type AgentProposal = {
  id: string;
  state:
    | "preview computing"
    | "awaiting approval"
    | "approved"
    | "applying"
    | "applied"
    | "rejected/error";
  title: string;
  description: string;
  expectedRevision: string;
  expiresAt: number;
  startedAt: number;
  finishedAt?: number;
  applyDeadline?: number;
  progress?: { completed: number; total: number };
  stageProgress?: ExportProgress;
  compacted?: boolean;
  steps: ModellingStep[];
  recipe?:
    | ComponentRecipe
    | ModellingPlan
    | ComponentRefitRecipe
    | { type: "sculpt-regions"; hostId: string; regions: DetailRegion[] }
    | { type: "create"; parameters: EnclosureParameters; features?: FeatureDefinition[] }
    | {
        type: "update";
        baseId: string;
        lidId: string;
        parameters?: EnclosureParameters;
        featureChanges?: EnclosureFeatureChange[];
      }
    | {
        type: "feature-set";
        baseId: string;
        lidId: string;
        definition: FeatureDefinition;
        attachmentId?: string;
      }
    | { type: "feature-remove"; baseId: string; lidId: string; attachmentId: string };
  preflight?: ReturnType<ModellingAPI["enclosure"]["preflight"]>;
  before: ObjectMetadata[];
  preview?: {
    ok: boolean;
    value?: BatchReport & {
      placement?: PlacementReport;
      component?: { warnings: string[] };
      correction?: CorrectionCandidate;
      verification?: CorrectionVerification;
    };
    [key: string]: unknown;
  };
  result?: unknown;
};
export async function executeProposal(
  layers: IndependentLayers,
  api: ModellingAPI,
  proposal: Pick<AgentProposal, "recipe" | "steps">,
  options: BatchOptions,
) {
  const recipe = proposal.recipe;
  if (recipe?.type === "correction")
    return options.dryRun
      ? api.previewCorrection(recipe, options)
      : api.applyCorrection(recipe, options);
  if (recipe?.type === "placement") return api.place(recipe.request, options);
  if (
    recipe?.type === "house-component" ||
    recipe?.type === "mount-component" ||
    recipe?.type === "constrain-component"
  )
    return api.design(recipe, options);
  if (recipe?.type === "sculpt-regions") {
    if (api.revision !== options.expectedRevision)
      return {
        ok: false as const,
        revision: api.revision,
        error: { code: "revision_conflict", message: "Scene changed." },
      };
    try {
      const { planned, fieldBytes, ids } = layers.sculptRegions(
        recipe.hostId,
        recipe.regions,
        options,
      );
      const capacity = layerCapacity(layers.project.layerStack.layers);
      const created = options.dryRun ? planned.map((_, i) => `region-${i + 1}`) : ids;
      const value: BatchReport & { regions: typeof planned } = {
        regions: planned,
        dryRun: !!options.dryRun,
        results: created.map((id) => ({ id })),
        aliases: {},
        changes: { created, modified: [recipe.hostId], deleted: [] },
        objects: [recipe.hostId, ...ids].map((id) => api.objectMetadata(id)),
        limits: {
          commands: planned.length,
          layers: capacity.layers,
          detailLayers: capacity.detailLayers + (options.dryRun ? planned.length : 0),
          memoryBytes: fieldBytes,
        },
        geometryValidation: "source_caches_only",
        limitations: [
          "Empty bounded clay. Add draws the selected operation before recipe cuts. Fine features may be lost at preview or export spacing. Check wall thickness and fit.",
        ],
      };
      return { ok: true as const, revision: api.revision, value };
    } catch (e) {
      return {
        ok: false as const,
        revision: api.revision,
        error: {
          code: options.signal?.aborted ? "cancelled" : "invalid_input",
          message: e instanceof Error ? e.message : String(e),
        },
      };
    }
  }
  if (recipe?.type === "create")
    return recipe.features?.length
      ? api.enclosure.createWithFeatures(recipe.parameters, recipe.features, options)
      : api.enclosure.create(recipe.parameters, options);
  if (recipe?.type === "update")
    return api.enclosure.updateWithFeatures(
      recipe.baseId,
      recipe.lidId,
      recipe.parameters,
      recipe.featureChanges ?? [],
      options,
    );
  if (recipe?.type === "feature-set")
    return api.enclosure.setFeature(
      recipe.baseId,
      recipe.lidId,
      recipe.definition,
      options,
      recipe.attachmentId,
    );
  if (recipe?.type === "feature-remove")
    return api.enclosure.removeFeature(recipe.baseId, recipe.lidId, recipe.attachmentId, options);
  if (recipe) {
    try {
      if (api.revision !== options.expectedRevision)
        return {
          ok: false as const,
          revision: api.revision,
          error: { code: "revision_conflict", message: "Scene changed." },
        };
      if (recipe.type === "component-refit") {
        const { changes, plungers } = planComponentRefit(layers, recipe);
        const result = await api.enclosure.updateWithFeatures(
          recipe.baseId,
          recipe.lidId,
          undefined,
          changes,
          options,
          plungers,
        );
        if (result.ok)
          Object.assign(result.value, {
            refittedAttachmentIds: changes.map((change) => change.attachmentId),
          });
        return result;
      }
      const { definition, plunger, attachmentId, fit } = planComponentFeature(layers, recipe);
      const result = await api.enclosure.setFeature(
        recipe.baseId,
        recipe.lidId,
        definition,
        options,
        attachmentId,
        plunger,
      );
      if (result.ok && fit) Object.assign(result.value, { fit });
      return result;
    } catch (e) {
      return {
        ok: false as const,
        revision: api.revision,
        error: { code: "invalid_input", message: e instanceof Error ? e.message : String(e) },
      };
    }
  }
  return api.batch(proposal.steps, options);
}
/** Memory-only, browser-owned consent. Never exposed as an MCP approval tool. */
export class AgentProposals {
  current?: AgentProposal;
  owner?: IndependentLayers;
  controller?: AbortController;
  private records = new WeakMap<IndependentLayers, Map<string, AgentProposal>>();
  clearGrant() {
    this.invalidate("Assistant disconnected.");
    this.current = undefined;
    this.owner = undefined;
    this.controller = undefined;
    this.records = new WeakMap();
    this.notify();
  }
  retain(owner: IndependentLayers, proposal: AgentProposal) {
    let records = this.records.get(owner);
    if (!records) {
      records = new Map();
      this.records.set(owner, records);
    }
    records.set(proposal.id, proposal);
  }
  finish(owner: IndependentLayers, proposal: AgentProposal) {
    proposal.finishedAt ??= Date.now();
    compactOlder(this.records.get(owner)?.values() ?? [], (item) => {
      item.before = [];
      item.steps = [];
      item.recipe = undefined;
      if (!item.result && item.preview && !item.preview.ok) item.result = item.preview;
      item.preview = undefined;
      item.result = compactResult(item.result);
    });
  }
  list(owner: IndependentLayers): AgentJobSummary[] {
    return [...(this.records.get(owner)?.values() ?? [])].map((p) => ({
      id: p.id,
      kind: "proposal",
      operation: p.title,
      state: p.state,
      revision: p.expectedRevision,
      startedAt: p.startedAt,
      finishedAt: p.finishedAt,
      progress: p.progress,
      stageProgress: p.stageProgress,
      compacted: p.compacted,
      result: compactResult(p.result ?? (p.preview?.ok === false ? p.preview : undefined), false),
    }));
  }
  lookup(owner: IndependentLayers, id: string) {
    return this.records.get(owner)?.get(id);
  }
  constructor(private readonly onChange: () => void = () => {}) {}
  notify() {
    try {
      this.onChange();
    } catch {
      /* Proposal presentation is best effort; the receipt is authoritative. */
    }
  }
  invalidate(message = "Proposal cancelled or invalidated.") {
    this.controller?.abort(message);
    const p = this.current;
    if (p && !["applied", "rejected/error"].includes(p.state)) {
      if (p.state !== "applying") {
        p.state = "rejected/error";
        p.result = {
          ok: false,
          revision: p.expectedRevision,
          error: { code: "cancelled", message },
        };
        if (this.owner) this.finish(this.owner, p);
      }
    }
    this.notify();
  }
  approve(editor: IndependentLayers, revision: string) {
    const p = this.current;
    if (
      !p ||
      p.state !== "awaiting approval" ||
      this.owner !== editor ||
      p.expectedRevision !== revision ||
      Date.now() >= p.expiresAt ||
      editor.modellingBusy
    )
      return false;
    p.state = "approved";
    this.notify();
    return true;
  }
}
/** Transport adapter only: all generation, admission, revision checks and history remain authoritative. */
export function agentExecutor(
  editor: IndependentLayers | (() => IndependentLayers),
  canEdit: () => boolean,
  blocked: () => boolean,
  changed: () => void,
  proposals = new AgentProposals(),
  feedback?: (entry: AgentActivity, editor: IndependentLayers) => void,
  reviewRequired: () => boolean = () => false,
  onMeshEvaluation?: (active: boolean) => void,
) {
  // A background request outlives its HTTP response. Hold the last desktop
  // frame for the actual computation and restore rendering on every exit.
  const evaluateCorrection = async <T>(active: boolean, run: () => Promise<T>) => {
    if (!active || !onMeshEvaluation) return run();
    onMeshEvaluation(true);
    try {
      return await run();
    } finally {
      onMeshEvaluation(false);
    }
  };
  // Owned by the browser executor, so revoking or restarting the bridge cannot erase a commit.
  type Receipt = {
    request: string;
    operation: string;
    startedAt: number;
    finishedAt?: number;
    compacted?: boolean;
    status: "applying" | "previewed" | "committed" | "failed" | "cancelled";
    revision: string;
    result?: unknown;
    controller?: AbortController;
    progress?: { completed: number; total: number };
    stageProgress?: ExportProgress;
  };
  let receipts = new WeakMap<IndependentLayers, Map<string, Receipt>>();
  const pendingTransactions = new Set<AbortController>();
  type DiagnosticReceipt = {
    owner: IndependentLayers;
    revision: string;
    startedAt: number;
    finishedAt?: number;
    compacted?: boolean;
    controller: AbortController;
    state: "running" | "complete" | "failed" | "cancelled";
    progress: ExportProgress;
    result?: unknown;
  };
  let diagnostics = new WeakMap<IndependentLayers, Map<string, DiagnosticReceipt>>();
  const activeDiagnostics = new Set<DiagnosticReceipt>();
  const listJobs = (owner: IndependentLayers, extra: AgentJobSummary[] = [], limit = 20) => {
    const transactions: AgentJobSummary[] = [...(receipts.get(owner)?.entries() ?? [])].map(
      ([id, r]) => ({
        id,
        kind: "transaction",
        operation: r.operation,
        state: r.status,
        revision: r.revision,
        startedAt: r.startedAt,
        finishedAt: r.finishedAt,
        progress: r.progress,
        stageProgress: r.stageProgress,
        cancellationRequested: r.controller?.signal.aborted,
        compacted: r.compacted,
        result: compactResult(r.result, false),
      }),
    );
    const checks: AgentJobSummary[] = [...(diagnostics.get(owner)?.entries() ?? [])].map(
      ([id, r]) => ({
        id,
        kind: "diagnostics",
        operation: "Geometry diagnostics",
        state: r.state,
        revision: r.revision,
        startedAt: r.startedAt,
        finishedAt: r.finishedAt,
        stageProgress: r.progress,
        compacted: r.compacted,
        cancellationRequested: r.state === "running" && r.controller.signal.aborted,
        result: compactResult(r.result, false),
      }),
    );
    return summarizeJobs([...transactions, ...proposals.list(owner), ...checks, ...extra], limit);
  };
  const notifyChanged = () => {
    const started = performance.now();
    try {
      changed();
    } catch {
      /* UI refresh cannot undo or invalidate a committed transaction. */
    } finally {
      recordAgentPerformance("agent.ui-refresh", performance.now() - started);
    }
  };
  const execute = async (
    job: AgentJob,
    signal: AbortSignal,
    reviewed: boolean,
  ): Promise<unknown> => {
    const grant = receipts;
    const layers = typeof editor === "function" ? editor() : editor;
    const api = new ModellingAPI(layers, canEdit);
    const error = (code: string, message: string) => ({
      ok: false,
      revision: api.revision,
      error: { code, message },
    });
    if (signal.aborted || Date.now() >= job.deadline)
      return error("cancelled", "Request expired or connection revoked.");
    const a = job.args;
    if (job.name === "list_agent_jobs")
      return {
        ok: true,
        revision: api.revision,
        value: listJobs(layers, [], a.limit as number | undefined),
      };
    for (const item of activeDiagnostics)
      if (item.state === "running" && (item.owner !== layers || item.revision !== api.revision))
        item.controller.abort("Editor or revision changed.");
    if (job.name === "get_diagnostics_job" || job.name === "cancel_diagnostics_job") {
      const item = diagnostics.get(layers)?.get(a.jobId as string);
      if (!item || item.owner !== layers) return error("invalid_input", "Unknown diagnostics job.");
      if (job.name === "cancel_diagnostics_job" && item.state === "running")
        item.controller.abort("Diagnostics cancelled by request.");
      return {
        ok: true,
        revision: item.revision,
        value: {
          jobId: a.jobId,
          current: item.revision === api.revision,
          state: item.state,
          compacted: item.compacted,
          progress: item.progress,
          cancellationRequested: item.state === "running" && item.controller.signal.aborted,
          result: item.result,
        },
      };
    }
    let ledger = receipts.get(layers);
    if (!ledger) {
      ledger = new Map();
      receipts.set(layers, ledger);
    }
    const transactionId = a.transactionId as string | undefined;
    if (job.name === "get_transaction" || job.name === "cancel_transaction") {
      const receipt = transactionId === undefined ? undefined : ledger.get(transactionId);
      if (job.name === "cancel_transaction")
        receipt?.controller?.abort("Transaction cancelled by request.");
      return {
        ok: true,
        revision: api.revision,
        value: receipt
          ? {
              status: receipt.status,
              transactionId,
              revision: receipt.revision,
              progress: receipt.progress,
              stageProgress: receipt.stageProgress,
              compacted: receipt.compacted,
              result: receipt.result,
            }
          : { status: "unknown", transactionId },
      };
    }
    const readOnlyVerification = job.name === "verify_correction";
    const track = supportsAgentTransaction(job.name) && transactionId !== undefined;
    const { waitForApply: _wait, ...requestArgs } = a;
    const request = track
      ? (job.requestFingerprint ?? JSON.stringify({ name: job.name, args: requestArgs }))
      : "";
    if (track) {
      if (!readOnlyVerification && !canEdit())
        return error("permission_denied", "Enable editing in Local agent access.");
      const receipt = ledger.get(transactionId);
      if (receipt) {
        if (receipt.request !== request)
          return error("invalid_input", "Transaction ID already belongs to a different request.");
        return (
          receipt.result ?? {
            ok: true,
            revision: receipt.revision,
            value: { status: receipt.status, transactionId, progress: receipt.progress },
          }
        );
      }
    }
    if (
      !["get_proposal", "cancel_proposal", "apply_approved_proposal"].includes(job.name) &&
      (blocked() || layers.modellingBusy || !layers.recoveryReady || pendingTransactions.size > 0)
    )
      return error("busy", "Finish the current editor operation first.");
    if (
      [
        "propose_changes",
        "propose_enclosure",
        "propose_component_feature",
        "propose_modelling",
        "get_proposal",
        "cancel_proposal",
        "apply_approved_proposal",
      ].includes(job.name)
    ) {
      const p =
        typeof a.proposalId === "string"
          ? proposals.lookup(layers, a.proposalId)
          : proposals.current;
      if (
        job.name === "propose_changes" ||
        job.name === "propose_enclosure" ||
        job.name === "propose_component_feature" ||
        job.name === "propose_modelling"
      ) {
        if (!canEdit())
          return error("permission_denied", "Enable editing before staging a proposal.");
        if (
          p &&
          ["preview computing", "awaiting approval", "approved", "applying"].includes(p.state)
        )
          return error("busy", "Cancel the existing proposal first.");
        let preflight: AgentProposal["preflight"];
        if (job.name !== "propose_changes") {
          if (a.expectedRevision !== api.revision)
            return error(
              "revision_conflict",
              "Scene changed. Read scene_summary and review the plan against its revision before retrying.",
            );
          const recipe = a.recipe as AgentProposal["recipe"];
          try {
            if (recipe?.type !== "placement")
              preflight =
                recipe?.type === "create"
                  ? api.enclosure.preflight(recipe.parameters, recipe.features)
                  : api.enclosure.preflight();
          } catch (e) {
            return error("invalid_input", e instanceof Error ? e.message : String(e));
          }
        }
        const stagingStarted = performance.now();
        const proposal: AgentProposal = {
          id: newId(),
          state: "preview computing",
          ...(preflight ? { preflight } : {}),
          title: a.title as string,
          description: a.description as string,
          expectedRevision: a.expectedRevision as string,
          expiresAt: Date.now() + 120000,
          startedAt: Date.now(),
          steps: structuredClone((a.steps ?? []) as ModellingStep[]),
          ...(job.name !== "propose_changes"
            ? { recipe: structuredClone(a.recipe as AgentProposal["recipe"]) }
            : {}),
          before: layers.project.layerStack.layers
            .map((l) => api.objectMetadata(l.id))
            .concat(
              layers.project.layerStack.hierarchy.groups.map((g) => api.objectMetadata(g.id)),
            ),
        };
        proposals.current = proposal;
        proposals.owner = layers;
        proposals.retain(layers, proposal);
        const controller = new AbortController();
        proposals.controller = controller;
        proposals.notify();
        const previewStarted = performance.now();
        recordAgentPerformance("agent.proposal-staging", previewStarted - stagingStarted);
        const finishPreview = (preview: Awaited<ReturnType<typeof executeProposal>>) => {
          recordAgentPerformance("agent.proposal-preview", performance.now() - previewStarted, {
            recipe: proposal.recipe?.type,
            ok: preview.ok,
          });
          proposal.preview = preview;
          const currentEditor = typeof editor === "function" ? editor() : editor;
          proposal.state =
            preview.ok &&
            !controller.signal.aborted &&
            !signal.aborted &&
            currentEditor === layers &&
            api.revision === proposal.expectedRevision
              ? "awaiting approval"
              : "rejected/error";
          if (proposal.state === "rejected/error") {
            if (!proposal.result)
              proposal.result = preview.ok
                ? error("cancelled", "Proposal invalidated during staging.")
                : preview;
            proposals.finish(layers, proposal);
          }
          if (proposals.current === proposal) proposals.notify();
          return preview.ok && proposal.state === "awaiting approval"
            ? { ok: true, revision: api.revision, value: structuredClone(proposal) }
            : preview.ok
              ? error("cancelled", "Proposal invalidated during staging.")
              : preview;
        };
        const preview = evaluateCorrection(proposal.recipe?.type === "correction", () =>
          executeProposal(layers, api, proposal, {
            expectedRevision: proposal.expectedRevision,
            dryRun: true,
            signal: AbortSignal.any([signal, controller.signal]),
          }),
        );
        if (a.waitForPreview === false) {
          void preview.then(finishPreview).catch((e) =>
            finishPreview({
              ok: false,
              revision: api.revision,
              error: {
                code: "operation_failed",
                message: e instanceof Error ? e.message : "Enclosure preview failed.",
              },
            }),
          );
          return { ok: true, revision: api.revision, value: structuredClone(proposal) };
        }
        return finishPreview(await preview);
      }
      if (!p || p.id !== a.proposalId)
        return error("not_found", "Unknown proposal in this editor/project.");
      const proposalValue = () => {
        if (a.summaryOnly !== true) return structuredClone(p);
        const failedPreview = p.preview && !p.preview.ok ? p.preview.error : undefined;
        const failedApply =
          p.result &&
          typeof p.result === "object" &&
          "ok" in p.result &&
          !p.result.ok &&
          "error" in p.result
            ? p.result.error
            : undefined;
        const appliedResult = p.result as
          | {
              ok: true;
              revision: string;
              value: { partIds?: unknown; features?: unknown; changes?: BatchReport["changes"] };
            }
          | undefined;
        return {
          id: p.id,
          state: p.state,
          title: p.title,
          expectedRevision: p.expectedRevision,
          ...(p.preflight ? { preflight: p.preflight } : {}),
          expiresAt: p.expiresAt,
          applyDeadline: p.applyDeadline,
          progress: p.progress,
          stageProgress: p.stageProgress,
          compacted: p.compacted,
          resultRevision:
            (p.result as { revision?: string } | undefined)?.revision ?? p.preview?.revision,
          ...(p.state === "applied" && appliedResult?.ok
            ? {
                result: {
                  ok: true,
                  revision: appliedResult.revision,
                  value: {
                    changes: appliedResult.value.changes,
                    ...(p.recipe?.type === "sculpt-regions"
                      ? { regionIds: appliedResult.value.changes?.created }
                      : {}),
                    ...(appliedResult.value.partIds
                      ? { partIds: appliedResult.value.partIds }
                      : {}),
                    ...(appliedResult.value.features
                      ? { features: appliedResult.value.features }
                      : {}),
                  },
                },
              }
            : {}),
          ...((failedApply ?? failedPreview) ? { error: failedApply ?? failedPreview } : {}),
        };
      };
      if (job.name === "cancel_proposal") {
        if (p === proposals.current && proposals.owner === layers) proposals.invalidate();
        return { ok: true, revision: api.revision, value: structuredClone(p) };
      }
      if (
        job.name === "get_proposal" &&
        ["applying", "applied", "rejected/error"].includes(p.state)
      )
        return { ok: true, revision: api.revision, value: proposalValue() };
      if (
        job.name === "apply_approved_proposal" &&
        ["applying", "applied", "rejected/error"].includes(p.state)
      ) {
        if (!canEdit()) return error("permission_denied", "Editing permission was revoked.");
        return p.result ?? { ok: true, revision: api.revision, value: proposalValue() };
      }
      if (
        proposals.owner !== layers ||
        p.expectedRevision !== api.revision ||
        Date.now() >= p.expiresAt
      ) {
        if (p === proposals.current) proposals.invalidate();
        return error(
          "revision_conflict",
          "Proposal expired or editor changed; submit a new proposal.",
        );
      }
      if (job.name === "get_proposal")
        return { ok: true, revision: api.revision, value: proposalValue() };
      if (!canEdit()) return error("permission_denied", "Editing permission was revoked.");
      if (
        blocked() ||
        layers.modellingBusy ||
        !layers.recoveryReady ||
        pendingTransactions.size > 0
      )
        return error("busy", "Finish the current editor operation first.");
      if (p !== proposals.current || p.state !== "approved")
        return error("permission_denied", "Explicit browser proposal approval required.");
      p.state = "applying";
      p.applyDeadline = Date.now() + AGENT_OPERATION_TIMEOUT_MS;
      p.progress = { completed: 0, total: 1 };
      proposals.notify();
      const controller = new AbortController();
      proposals.controller = controller;
      const applyStarted = performance.now();
      const timeout = AbortSignal.timeout(AGENT_OPERATION_TIMEOUT_MS);
      const apply = evaluateCorrection(p.recipe?.type === "correction", () =>
        executeProposal(layers, api, p, {
          expectedRevision: p.expectedRevision,
          preserveSelection: true,
          onProgress: (completed, total) => {
            p.progress = { completed, total };
          },
          onStageProgress: (progress) => {
            p.stageProgress = progress;
          },
          coalesceSourceMeshYields:
            p.recipe !== undefined &&
            !(agentPerformanceEnabled() && window.__centraAgentProfileReferenceMeshScheduling),
          signal:
            job.name === "apply_approved_proposal" && a.waitForApply === false
              ? AbortSignal.any([controller.signal, timeout])
              : AbortSignal.any([signal, controller.signal, timeout]),
        }),
      );
      const finishApply = (result: Awaited<typeof apply>) => {
        recordAgentPerformance("agent.proposal-apply", performance.now() - applyStarted, {
          recipe: p.recipe?.type,
          ok: result.ok,
        });
        if (result.ok)
          Object.assign(result.value, {
            inspection: [
              ...new Set([...result.value.changes.created, ...result.value.changes.modified]),
            ]
              .filter((id) => result.value.objects.some((object) => object.id === id))
              .map((id) => api.query({ type: "geometry.diagnostics", id })),
          });
        p.result = result;
        p.state = result.ok ? "applied" : "rejected/error";
        if (result.ok && p.progress) p.progress.completed = p.progress.total;
        if (result.ok) p.stageProgress = { stage: "Complete", completed: 1, total: 1 };
        proposals.finish(layers, p);
        if (proposals.current === p) proposals.notify();
        if (result.ok) notifyChanged();
        if (
          a.waitForApply === false &&
          grant === receipts &&
          feedback &&
          (typeof editor === "function" ? editor() : editor) === layers
        ) {
          try {
            feedback(
              describeAgentResult(
                job.name,
                p.title,
                p.before,
                result.ok ? agentObjects(layers) : p.before,
                api.revision,
                result,
              ),
              layers,
            );
          } catch {
            /* Presentation is best effort. */
          }
        }
        return result;
      };
      if (a.waitForApply === false) {
        void apply.then(finishApply).catch((e) =>
          finishApply({
            ok: false,
            revision: api.revision,
            error: {
              code: "operation_failed",
              message: e instanceof Error ? e.message : "Proposal apply failed.",
            },
          }),
        );
        return { ok: true, revision: api.revision, value: structuredClone(p) };
      }
      return finishApply(await apply);
    }
    if (job.name === "suggest_enclosure") {
      if (a.expectedRevision !== api.revision)
        return error(
          "revision_conflict",
          "Scene changed. Refresh scene_summary and component selection.",
        );
      try {
        const request = a as SizingRequest;
        const result = suggestEnclosure(layers, request);
        const links = request.baseId
          ? linkedFeatureWarnings(layers, layers.project.layerStack.get(request.baseId))
          : [];
        return {
          ok: true,
          revision: api.revision,
          value: { ...result, linkedFeatureWarnings: links },
        };
      } catch (e) {
        return error("invalid_input", e instanceof Error ? e.message : String(e));
      }
    }
    if (job.name === "inspect_components")
      return {
        ok: true,
        revision: api.revision,
        value: inspectComponents(layers, a.componentId as string | undefined),
      };
    if (job.name === "edit_component" || job.name === "redo") {
      if (job.name === "edit_component" && reviewRequired() && !reviewed)
        return error(
          "review_required",
          "Review before applying is enabled. This component reference edit requires direct mode.",
        );
      if (!canEdit()) return error("permission_denied", "Enable editing first.");
      if (a.expectedRevision !== api.revision) return error("revision_conflict", "Scene changed.");
      try {
        const value =
          job.name === "redo"
            ? { action: layers.undo(true) }
            : { componentId: editComponent(layers, a.edit as ComponentEdit) };
        notifyChanged();
        return { ok: true, revision: api.revision, value };
      } catch (e) {
        return error("invalid_input", e instanceof Error ? e.message : String(e));
      }
    }
    if (job.name === "scene_summary") {
      const summary = api.query({ type: "scene.summary" });
      return summary.ok
        ? {
            ...summary,
            value: {
              ...summary.value,
              editingAllowed: canEdit(),
              reviewRequired: reviewRequired(),
            },
          }
        : summary;
    }
    if (job.name === "list_objects") return api.query({ type: "object.list" });
    if (job.name === "get_object") return api.query({ type: "object.get", id: a.id as string });
    const queries: Record<string, ModellingQuery["type"]> = {
      get_hierarchy: "scene.hierarchy",
      list_booleans: "boolean.list",
      get_booleans: "boolean.get",
      list_arrays: "array.list",
      get_array: "array.get",
      list_parts: "part.list",
      get_part: "part.get",
      get_bounds: "geometry.bounds",
      get_source_diagnostics: "geometry.diagnostics",
      inspect_enclosure: "enclosure.inspect",
      sample_enclosure: "enclosure.samples",
    };
    if (queries[job.name]) return api.query({ ...a, type: queries[job.name] } as ModellingQuery);
    if (job.name === "inspect_semantics")
      return api.inspectSemantics({
        expectedRevision: a.expectedRevision as string,
        focus: a.focus as SemanticFocus | undefined,
        signal,
      });
    if (job.name === "inspect_design_issues")
      return api.inspectDesign(a.input as DesignInspection, {
        expectedRevision: a.expectedRevision as string,
        signal,
      });
    if (
      job.name === "inspect_spatial" ||
      job.name === "inspect_visual" ||
      job.name === "inspect_manufacturing" ||
      job.name === "inspect_printability" ||
      job.name === "inspect_assembly_access"
    ) {
      const { expectedRevision, ...fields } = a;
      const request =
        job.name === "inspect_spatial"
          ? (a.request as AnalysisRequest)
          : job.name === "inspect_visual"
            ? ({ ...fields, type: "visual" } as AnalysisRequest)
            : job.name === "inspect_manufacturing"
              ? ({ ...fields, type: "manufacturing" } as AnalysisRequest)
              : job.name === "inspect_assembly_access"
                ? { ...(fields as AssemblyRequest), type: "assembly" as const }
                : { ...(fields as PrintabilityRequest), type: "printability" as const };
      return api.analyse(request, { expectedRevision: expectedRevision as string, signal });
    }
    if (job.name === "inspect_component_fit") {
      const revision = api.revision;
      if (a.expectedRevision !== revision) return error("revision_conflict", "Scene changed.");
      try {
        const value = await inspectComponentFit(
          layers,
          a as Parameters<typeof inspectComponentFit>[1],
          signal,
        );
        if (api.revision !== revision)
          return error("revision_conflict", "Scene changed during fit check.");
        return { ok: true, revision, value };
      } catch (e) {
        return error(
          signal.aborted ? "cancelled" : "operation_failed",
          e instanceof Error ? e.message : String(e),
        );
      }
    }
    if (job.name === "start_diagnostics_job") {
      if (a.expectedRevision !== api.revision) return error("revision_conflict", "Scene changed.");
      if (activeDiagnostics.size > 0) return error("busy", "A diagnostics job is already running.");
      let diagnosticLedger = diagnostics.get(layers);
      if (!diagnosticLedger) {
        diagnosticLedger = new Map();
        diagnostics.set(layers, diagnosticLedger);
      }
      const records = diagnosticLedger;
      const jobId = newId();
      const item: DiagnosticReceipt = {
        owner: layers,
        revision: api.revision,
        startedAt: Date.now(),
        controller: new AbortController(),
        state: "running",
        progress: { stage: "Preparing diagnostics", completed: 0, total: 1 },
      };
      records.set(jobId, item);
      activeDiagnostics.add(item);
      const timer = setTimeout(
        () => item.controller.abort("Diagnostics exceeded five minutes."),
        300_000,
      );
      void api
        .diagnostics(
          a as Parameters<ModellingAPI["diagnostics"]>[0],
          item.controller.signal,
          (progress) => {
            if (
              api.revision !== item.revision ||
              (typeof editor === "function" && editor() !== layers)
            )
              item.controller.abort("Editor or revision changed.");
            item.progress = progress;
          },
        )
        .then((result) => {
          item.state = item.controller.signal.aborted
            ? "cancelled"
            : result.ok
              ? "complete"
              : "failed";
          item.result = item.controller.signal.aborted
            ? {
                ok: false,
                revision: item.revision,
                error: { code: "cancelled", message: item.controller.signal.reason },
              }
            : result;
        })
        .finally(() => {
          item.finishedAt = Date.now();
          activeDiagnostics.delete(item);
          compactOlder(records.values(), (record) => {
            record.result = compactResult(record.result);
          });
          clearTimeout(timer);
        });
      return { ok: true, revision: item.revision, value: { jobId, state: item.state } };
    }
    if (job.name === "get_geometry_diagnostics")
      return api.diagnostics(a as Parameters<ModellingAPI["diagnostics"]>[0], signal);
    if (job.name === "inspect_parts") {
      if (a.expectedRevision !== api.revision) return error("revision_conflict", "Scene changed.");
      const first = api.query({ type: "part.get", partId: a.partA as string });
      if (!first.ok) return first;
      const second = api.query({ type: "part.get", partId: a.partB as string });
      if (!second.ok) return second;
      return api.diagnostics(
        {
          id: a.partA as string,
          otherId: a.partB as string,
          clearanceMM: Math.max(first.value.clearanceMM, second.value.clearanceMM),
          fitOnly: true,
        },
        signal,
      );
    }
    if (job.name === "get_capabilities")
      return {
        ok: true,
        revision: api.revision,
        value: {
          editingAllowed: canEdit(),
          reviewRequired: reviewRequired(),
          workflow: {
            default: "direct",
            review: "optional proposal, exact browser approval required",
            atomicEnclosure: "create_enclosure",
          },
          sculptRegions: {
            direct: "create_sculpt_regions",
            proposal: "propose_enclosure",
            type: "sculpt-regions",
            inspect: "list_objects",
            units: "mm",
            resolution: [64, 128, 192],
            maxPerProposal: 4,
            order: "Before enclosure cavity, openings and mounting features",
            pairedGrips: "Use -X and +X on the same host. Add clay to draw the chosen operation.",
          },
          namedOpeningEdits: "edit_enclosure_opening",
          diagnostics: {
            jobs: ["start_diagnostics_job", "get_diagnostics_job", "cancel_diagnostics_job"],
            scopedPreviewCoarse: true,
            componentFit: "inspect_component_fit",
            spatial: "inspect_spatial",
            assemblyAccess: "inspect_assembly_access",
            issues: "inspect_design_issues",
            semantics: "inspect_semantics",
            corrections: [
              "suggest_corrections",
              "preview_correction",
              "propose_modelling",
              "apply_approved_proposal",
              "verify_correction",
            ],
            printability: "inspect_printability",
            visual: "inspect_visual",
            manufacturing: "inspect_manufacturing",
          },
          primitives: {
            kinds: ["box", "sphere", "cylinder", "capsule", "torus", "pyramid", "tapered-box"],
            cone: "cylinder with bottomDiameter > 0 and topDiameter 0; optional positive tip for blunt end",
            torus:
              "majorRadius is ring centreline radius; tubeDiameter is full tube diameter; tyre is dimensionless 0–100 (round to firm shoulders); Y axis",
            capsule: "overall Y height >= diameter",
            taperedBox: "Independent X widths and Z depths at -Y and +Y; Y height",
            pyramid: "width X, depth Z, base at -height/2, apex at +height/2",
          },
          limits: {
            layers: MAX_PROJECT_LAYERS,
            detailLayers: MAX_DETAIL_LAYERS,
            arrayInstances: ARRAY_MAX_INSTANCES,
            batchCommands: 64,
            requestBytes: 65536,
            resultBytes: 524288,
            trackedMemoryBytes: 256 * 1024 ** 2,
            dryRunSourceBytes: 128 * 1024 ** 2,
            maxResolution: 192,
            maxSamples: 64000000,
          },
          units: {
            lengths: "explicit mm/cm/in; outputs mm",
            rotations: "XYZ radians; rotate_object degrees",
            scale:
              "dimensionless; world-scale edits require equal XYZ. scale_primitive supports independent box/pyramid/ellipsoid axes and cylinder/capsule axial/radial sizing; torus requires equal XYZ or explicit parameter updates.",
            arrays:
              "spacingModelUnits and pivot in explicit unit; radial radius set by source offset from pivot; no separate gap parameter",
            hierarchy: "raw transforms in model units; scene calibration applies",
          },
          standaloneOnly: [
            "connector.create",
            "part.inspect",
            "enclosure.create",
            "enclosure.update",
            "enclosure.feature.set",
            "edit_enclosure_opening",
            "enclosure.feature.remove",
            "geometry.diagnostics",
          ],
          limitations: [
            "No group duplication or implicit Bake.",
            "Dry-runs validate source caches only.",
            "STL topology requires a printable part and describes the sampled mesh; clearance is approximate, physical fit unknown.",
            "Resource estimates exclude some JS/GPU/process peaks. Resource budgets can limit the number of layers.",
            "Attachments are standalone recipe transactions. Project operations are scoped to the current project.",
          ],
        },
      };
    if (
      ["enclosure_anchors", "list_enclosure_features", "get_enclosure_feature"].includes(job.name)
    ) {
      try {
        const inspected = api.enclosure.inspect(a.baseId as string, a.lidId as string);
        const value =
          job.name === "enclosure_anchors"
            ? inspected.anchors
            : job.name === "get_enclosure_feature"
              ? inspected.features.find((f) => f.sourceIds.some((id) => id === a.attachmentId))
              : inspected.features;
        return value === undefined
          ? error("not_found", "Unknown attachment ID.")
          : { ok: true, revision: api.revision, value };
      } catch (e) {
        return error("invalid_input", e instanceof Error ? e.message : "Invalid enclosure.");
      }
    }
    if (!readOnlyVerification && !canEdit())
      return error("permission_denied", "Enable editing in Local agent access.");
    if (
      reviewRequired() &&
      !reviewed &&
      !isCorrectionPreview(job.name) &&
      !["undo", "preview_changes", "dry_run_changes"].includes(job.name) &&
      a.dryRun !== true &&
      !(job.name === "edit_enclosure_opening" && a.dryRun !== false)
    )
      return error(
        "review_required",
        "Review before applying is enabled. Stage a supported proposal, or use direct mode for operations without a proposal.",
      );
    const expectedRevision = a.expectedRevision as string;
    if (expectedRevision !== api.revision)
      return error("revision_conflict", "Scene changed; inspect again before editing.");
    const asynchronous = a.waitForApply === false;
    if (asynchronous && !track)
      return error(
        "invalid_input",
        "Asynchronous modelling requires a supported tool and transactionId.",
      );
    const preview =
      a.dryRun === true ||
      isCorrectionPreview(job.name) ||
      ["preview_changes", "dry_run_changes"].includes(job.name) ||
      (job.name === "edit_enclosure_opening" && a.dryRun !== false);
    const receipt: Receipt | undefined = track
      ? {
          request,
          operation: job.name,
          startedAt: Date.now(),
          status: "applying",
          revision: api.revision,
          progress: { completed: 0, total: 1 },
        }
      : undefined;
    const controller = asynchronous ? new AbortController() : undefined;
    if (controller && receipt) {
      receipt.controller = controller;
      pendingTransactions.add(controller);
    }
    const options: BatchOptions = {
      expectedRevision,
      signal: controller
        ? AbortSignal.any([controller.signal, AbortSignal.timeout(AGENT_OPERATION_TIMEOUT_MS)])
        : signal,
      coalesceSourceMeshYields: true,
      onProgress: (completed, total) => {
        if (receipt) receipt.progress = { completed, total };
      },
      onStageProgress: (progress) => {
        if (receipt) receipt.stageProgress = progress;
      },
    };
    if (receipt && transactionId) ledger.set(transactionId, receipt);
    const finishTransaction = (value: unknown) => {
      if (!receipt || !transactionId) return value;
      const outcome = value as {
        ok: boolean;
        revision: string;
        value?: object;
        error?: { code: string };
      };
      const completed = outcome.ok
        ? { ...outcome, value: { ...outcome.value, transactionId } }
        : outcome;
      receipt.status = outcome.ok
        ? preview
          ? "previewed"
          : "committed"
        : outcome.error?.code === "cancelled"
          ? "cancelled"
          : "failed";
      receipt.revision = outcome.revision;
      receipt.result = completed;
      if (outcome.ok && receipt.progress) receipt.progress.completed = receipt.progress.total;
      if (outcome.ok) receipt.stageProgress = { stage: "Complete", completed: 1, total: 1 };
      if (receipt.controller) pendingTransactions.delete(receipt.controller);
      receipt.controller = undefined;
      receipt.finishedAt = Date.now();
      compactOlder(ledger.values(), (item) => {
        item.result = compactResult(item.result);
      });
      return completed;
    };
    const perform = async () => {
      let result: unknown;
      switch (job.name) {
        case "suggest_corrections":
          return api.suggestCorrections(a.input as DesignInspection, options);
        case "preview_correction":
        case "verify_correction": {
          const checks = { ...options, crossCheckSTL: a.crossCheckSTL === true };
          const recipe = a.recipe as CorrectionRecipe;
          return job.name === "preview_correction"
            ? api.previewCorrection(recipe, checks)
            : api.verifyCorrection(recipe, checks);
        }
        case "scale_primitive": {
          const object = api.query({ type: "object.get", id: a.id as string });
          if (!object.ok) return object;
          const source = object.value.primitive;
          if (!source) return error("unsupported", "Select an editable primitive.");
          const [x, y, z] = a.factors as Vec3;
          if ((source.kind === "cylinder" || source.kind === "capsule") && Math.abs(x - z) > 1e-10)
            return error(
              "unsupported",
              "Cylinder/Capsule X/Z factors must match; elliptical ends are unsupported.",
            );
          if (source.kind === "torus" && (Math.abs(x - y) > 1e-10 || Math.abs(x - z) > 1e-10))
            return error(
              "unsupported",
              "Torus scaling requires equal XYZ; update majorRadius and tubeDiameter explicitly.",
            );
          const local = layers.runtime(a.id as string).layer.primitive!;
          let next: typeof local;
          try {
            const scaled = scaledPrimitive(local, [x, y, z], "XYZ"),
              mm = layers.display.precision.millimetresPerUnit;
            next = Object.fromEntries(
              Object.entries(scaled).map(([k, v]) => [
                k,
                typeof v === "number" && k !== "tyre" ? Number((v * mm).toPrecision(15)) : v,
              ]),
            ) as typeof scaled;
          } catch (e) {
            return error("invalid_input", e instanceof Error ? e.message : "Invalid dimensions.");
          }
          result = await api.batch(
            [
              {
                command: { type: "primitive.update", id: a.id as string, unit: "mm", source: next },
              },
            ],
            { ...options, preserveSelection: true },
          );
          break;
        }
        case "move_object":
        case "rotate_object":
        case "scale_object": {
          const object = api.query({ type: "object.get", id: a.id as string });
          if (!object.ok) return object;
          const pose = object.value.worldTransform;
          let position = pose.positionMM as Vec3;
          let rotation = pose.rotationRadians as Vec3;
          let scale = pose.scale as Vec3;
          if (job.name === "move_object") {
            const factor = unitMM[a.unit as PhysicalUnit];
            position = (a.translation as Vec3).map(
              (v, i) => v * factor + (a.mode === "set" ? 0 : position[i]),
            ) as Vec3;
          } else if (job.name === "rotate_object") {
            const radians = (a.rotationDegrees as Vec3).map((v) => (v * Math.PI) / 180) as Vec3;
            if (a.mode === "set") rotation = radians;
            else {
              const q = new Quaternion().setFromEuler(new Euler(...radians));
              q.multiply(new Quaternion().setFromEuler(new Euler(...rotation)));
              const e = new Euler().setFromQuaternion(q, "XYZ");
              rotation = [e.x, e.y, e.z];
            }
          } else scale = a.scale as Vec3;
          result = await api.batch(
            [
              {
                command: {
                  type: "object.transform",
                  id: a.id as string,
                  unit: "mm",
                  transform: { position, rotation, scale },
                },
              },
            ],
            options,
          );
          break;
        }
        case "dry_run_changes":
        case "preview_changes":
        case "apply_changes": {
          const batchResult = await api.batch(a.steps as ModellingStep[], {
            ...options,
            dryRun: job.name !== "apply_changes",
            measureBounds: a.measureBounds as string | undefined,
          });
          result = batchResult;
          break;
        }
        case "edit_enclosure_opening": {
          if (options.expectedRevision !== api.revision)
            return error("revision_conflict", "Scene changed.");
          result = await api.enclosure.editOpening(
            a.baseId as string,
            a.lidId as string,
            a.opening as string,
            a.edit as OpeningEdit,
            { ...options, dryRun: a.dryRun !== false },
          );
          break;
        }
        case "set_enclosure_feature":
          result = await api.enclosure.setFeature(
            a.baseId as string,
            a.lidId as string,
            a.definition as FeatureDefinition,
            { ...options, dryRun: a.dryRun === true },
            a.attachmentId as string | undefined,
          );
          break;
        case "remove_enclosure_feature":
          result = await api.enclosure.removeFeature(
            a.baseId as string,
            a.lidId as string,
            a.attachmentId as string,
            { ...options, dryRun: a.dryRun === true },
          );
          break;
        case "update_enclosure":
          result = await api.enclosure.updateWithFeatures(
            a.baseId as string,
            a.lidId as string,
            a.parameters as EnclosureParameters | undefined,
            (a.featureChanges ?? []) as EnclosureFeatureChange[],
            { ...options, dryRun: a.dryRun === true },
          );
          break;
        case "create_connector": {
          const before = new Set(layers.project.layerStack.layers.map((layer) => layer.id));
          const connector = a.options as Extract<
            ModellingCommand,
            { type: "connector.create" }
          >["options"];
          const made = await api.execute(
            { type: "connector.create", options: connector },
            { ...options, progress: options.onStageProgress },
          );
          // Both generated source IDs and the affected part roots are known from this
          // operation; recovering the receipt never requires a second geometry query.
          result = made.ok
            ? {
                ...made,
                value: {
                  ...made.value,
                  changes: {
                    created: layers.project.layerStack.layers
                      .filter((layer) => !before.has(layer.id))
                      .map((layer) => layer.id),
                    modified: [connector.pegPart, connector.socketPart],
                    deleted: [],
                  },
                },
              }
            : made;
          break;
        }
        case "apply_placement":
          result = await api.place(a.request as PlacementRequest, {
            ...options,
            dryRun: a.dryRun === true,
            preserveSelection: true,
          });
          break;
        case "apply_design_recipe":
          result = await api.design(a.recipe as DesignRecipe, {
            ...options,
            dryRun: a.dryRun === true,
            preserveSelection: true,
          });
          break;
        case "refit_component_features":
          result = await executeProposal(
            layers,
            api,
            {
              recipe: {
                type: "component-refit",
                baseId: a.baseId as string,
                lidId: a.lidId as string,
                componentIds: a.componentIds as string[],
              },
              steps: [],
            },
            { ...options, dryRun: a.dryRun === true, preserveSelection: true },
          );
          break;
        case "apply_component_feature":
        case "create_sculpt_regions":
          result = await executeProposal(
            layers,
            api,
            { recipe: a.recipe as AgentProposal["recipe"], steps: [] },
            { ...options, dryRun: a.dryRun === true, preserveSelection: true },
          );
          break;
        case "create_enclosure":
          result = await api.enclosure.createWithFeatures(
            a.parameters as EnclosureParameters,
            (a.features ?? []) as FeatureDefinition[],
            { ...options, dryRun: a.dryRun === true },
          );
          break;
        case "create_primitive":
        case "update_primitive":
        case "transform_object": {
          const type = {
            create_primitive: "primitive.create",
            update_primitive: "primitive.update",
            transform_object: "object.transform",
          }[job.name];
          const {
            expectedRevision: _revision,
            transactionId: _id,
            waitForApply: _wait,
            ...fields
          } = a;
          result = await api.batch([{ command: { ...fields, type } as ModellingCommand }], options);
          break;
        }
        case "undo":
          result = { ok: true, revision: api.revision, value: { action: layers.undo() } };
          // Undo advances the revision too.
          (result as { revision: string }).revision = api.revision;
          break;
        default: {
          const type = job.name.replace("_", ".");
          const supported = [
            "group.create",
            "object.parent",
            "object.flag",
            "object.duplicate",
            "object.delete",
            "object.rename",
            "object.semantics",
            "object.colour",
            "boolean.create",
            "boolean.update",
            "boolean.remove",
            "array.create",
            "array.update",
            "array.remove",
            "part.define",
            "part.remove",
            "part.assign",
            "part.clearance",
            "part.mate",
            "primitive.bake",
            "boolean.bake",
            "array.bake",
            "primitive.create",
            "primitive.update",
            "object.transform",
          ];
          if (!supported.includes(type))
            return error("unsupported", "Unsupported local agent tool.");
          const {
            expectedRevision: _revision,
            transactionId: _id,
            waitForApply: _wait,
            ...fields
          } = a;
          result = await api.batch([{ command: { ...fields, type } as ModellingCommand }], options);
        }
      }
      return result;
    };
    const complete = (result: unknown) => {
      const finalized = finishTransaction(result);
      if ((result as { ok?: boolean })?.ok && !preview) notifyChanged();
      return finalized;
    };
    const performSafely = () =>
      evaluateCorrection(isCorrectionPreview(job.name), perform).catch((e) =>
        error(
          options.signal?.aborted ? "cancelled" : "operation_failed",
          e instanceof Error ? e.message : String(e),
        ),
      );
    if (asynchronous) {
      let before: ObjectMetadata[] = [];
      if (feedback && !preview) {
        try {
          before = agentObjects(layers);
        } catch {
          /* Presentation is best effort. */
        }
      }
      void performSafely().then((outcome) => {
        complete(outcome);
        if (
          grant === receipts &&
          feedback &&
          !preview &&
          (typeof editor === "function" ? editor() : editor) === layers
        ) {
          try {
            feedback(
              describeAgentResult(
                job.name,
                undefined,
                before,
                (outcome as { ok?: boolean })?.ok ? agentObjects(layers) : before,
                api.revision,
                outcome,
              ),
              layers,
            );
          } catch {
            /* Presentation is best effort. */
          }
        }
      });
      return {
        ok: true,
        revision: expectedRevision,
        value: { transactionId, status: "applying", progress: receipt?.progress },
      };
    }
    return complete(await performSafely());
  };
  // Only the browser's one-use action gate can supply reviewed. A caller's
  // request arguments and bridge metadata never count as consent.
  const run = async (job: AgentJob, signal: AbortSignal, reviewed = false): Promise<unknown> => {
    const grant = receipts;
    const owner = typeof editor === "function" ? editor() : editor;
    if (!feedback || !agentTransaction(job.name, job.args) || job.args.waitForApply === false)
      return execute(job, signal, reviewed);
    const revision = new ModellingAPI(owner).revision;
    let before: ReturnType<typeof agentObjects> = [],
      captured = false;
    try {
      before = agentObjects(owner);
      captured = true;
    } catch {
      /* Busy editor metadata may be unavailable. */
    }
    const title = job.name === "apply_approved_proposal" ? proposals.current?.title : undefined;
    let result: unknown;
    try {
      result = await execute(job, signal, reviewed);
    } catch (e) {
      result = {
        ok: false,
        error: { code: "operation_failed", message: e instanceof Error ? e.message : String(e) },
      };
    }
    // Presentation failures must never change a committed modelling result.
    try {
      if (grant === receipts && (typeof editor === "function" ? editor() : editor) === owner) {
        const nextRevision = new ModellingAPI(owner).revision;
        if (!(result as { ok?: boolean })?.ok || nextRevision !== revision) {
          const entry = describeAgentResult(
            job.name,
            title,
            before,
            captured && (result as { ok?: boolean })?.ok ? agentObjects(owner) : before,
            nextRevision,
            result,
          );
          if (!captured) entry.objects = [];
          else if (entry.outcome === "failed") {
            const request = JSON.stringify(job.args);
            entry.objects = before
              .filter((object) => request.includes(JSON.stringify(object.id)))
              .slice(0, 128)
              .map((object) => ({
                id: object.id.slice(0, 128),
                name: object.name.slice(0, 128),
                status: "unchanged",
              }));
          }
          feedback(entry, owner);
        }
      }
    } catch {
      /* Detached feedback is best-effort; authoritative result remains intact. */
    }
    return result;
  };
  return Object.assign(run, {
    listJobs,
    // The ledger itself still checks that a retry has the original inputs.
    hasTransaction(owner: IndependentLayers, job: AgentJob) {
      return (
        supportsAgentTransaction(job.name) &&
        typeof job.args.transactionId === "string" &&
        !!receipts.get(owner)?.has(job.args.transactionId)
      );
    },
    clearGrant() {
      for (const controller of pendingTransactions) controller.abort("Assistant disconnected.");
      for (const item of activeDiagnostics) item.controller.abort("Assistant disconnected.");
      receipts = new WeakMap();
      diagnostics = new WeakMap();
      proposals.clearGrant();
    },
    transactionRunning: () => pendingTransactions.size > 0,
    diagnosticsRunning: () => activeDiagnostics.size > 0,
    cancelTransactions() {
      for (const controller of pendingTransactions)
        controller.abort("Agent editing access revoked or disconnected.");
    },
    clearDiagnostics() {
      for (const item of activeDiagnostics) item.controller.abort("Agent disconnected.");
    },
  });
}
