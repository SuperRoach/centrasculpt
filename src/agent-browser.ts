import { newId } from "./layers";
import "./agent-access.css";
import type { Box3, Object3D, WebGLRenderer } from "three";
import { AgentActivityHistory } from "./agent-activity";
import { AgentArtifactJobs, type ArtifactResult } from "./agent-artifacts";
import { captureEnclosure, previewModes } from "./agent-enclosure-preview";
import { AgentFeedback } from "./agent-feedback";
import { captureScenePreview } from "./agent-preview";
import type { EnclosureControls } from "./enclosure-controls";
import type { ExportProgress, ExportQuality } from "./export-mesh";

export { frameAgentBounds } from "./agent-feedback";

import { type AgentJob, AgentProposals, agentExecutor } from "./agent-access";
import { agentPerformanceEnabled, recordAgentPerformance } from "./agent-performance";
import { readAgentEditingPreference, saveAgentEditingPreference } from "./agent-preferences";
import type { IndependentLayers } from "./independent-layers";
import { ModellingAPI } from "./modelling-api";

export function mountAgentAccess(
  editor: () => IndependentLayers,
  blocked: () => boolean,
  changed: () => void,
  viewport?: {
    renderer: WebGLRenderer;
    enclosure?: EnclosureControls;
    scene: Object3D;
    frame: (bounds: Box3) => void;
    feedbackBlocked?: () => boolean;
    onMeshEvaluation?: (active: boolean) => void;
    installFeedbackRenderer?: (render: () => boolean) => void;
    camera?: import("three").PerspectiveCamera;
    blocked: () => boolean;
    exportPart?: (
      id: string,
      quality: ExportQuality,
      resolution: 192 | 256,
      signal: AbortSignal,
      progress: (p: ExportProgress) => void,
    ) => Promise<object>;
    persist?: (
      name: "save_current_project" | "export_current_project",
      projectName: string | undefined,
      signal: AbortSignal,
    ) => Promise<object>;
  },
) {
  const artifacts = new AgentArtifactJobs();
  let browserToken: string | undefined;
  const panel = document.createElement("section");
  panel.className = "agent-access";
  panel.setAttribute("aria-label", "Local agent access (development)");
  panel.innerHTML = `
    <div class="agent-access-heading"><span class="agent-access-icon" aria-hidden="true">↗</span>
      <div><h2>Local agent access</h2><span class="agent-access-eyebrow">DEVELOPMENT SESSION</span></div>
    </div>
    <p class="agent-access-status" role="status" aria-live="polite"></p>
    <button class="agent-access-dismiss" type="button" aria-label="Dismiss agent access">×</button>
    <button class="agent-access-connect" type="button">Approve connection</button>
    <label class="agent-access-permission">
      <span><strong>Allow editing (includes Undo)</strong><small>Direct modelling and saving in this scene. Request a proposal for review before applying.</small></span>
      <input type="checkbox" disabled><span class="agent-access-switch" aria-hidden="true"></span>
    </label>
    <label class="agent-access-remember agent-access-review"><input type="checkbox" disabled aria-label="Review before applying">Review before applying</label>
    <label class="agent-access-remember"><input type="checkbox" aria-label="Remember editing choice on this browser">Remember editing choice on this browser</label>
    <p class="agent-access-help"></p>
    <button class="agent-access-revoke" type="button" hidden>Revoke access</button>`;
  const status = panel.querySelector<HTMLParagraphElement>(".agent-access-status")!;
  const help = panel.querySelector<HTMLParagraphElement>(".agent-access-help")!;
  const connect = panel.querySelector<HTMLButtonElement>(".agent-access-connect")!;
  const edit = panel.querySelector<HTMLInputElement>("input")!;
  // Keep the accessible name concise; supporting copy is a description.
  edit.setAttribute("aria-label", "Allow editing (includes Undo)");
  const revoke = panel.querySelector<HTMLButtonElement>(".agent-access-revoke")!;
  const remember = panel.querySelector<HTMLInputElement>(
    '[aria-label="Remember editing choice on this browser"]',
  )!;
  const review = panel.querySelector<HTMLInputElement>(".agent-access-review input")!;
  let storage: Storage | undefined;
  try {
    storage = window.localStorage;
  } catch {
    /* Storage blocked: connection still starts read-only. */
  }
  let remembered = storage ? readAgentEditingPreference(storage) : undefined;
  remember.checked = remembered !== undefined;
  const rememberChoice = () => {
    const choice = remember.checked ? edit.checked : undefined;
    if (!storage || !saveAgentEditingPreference(storage, choice)) {
      remember.checked = false;
      remembered = undefined;
      help.textContent = "Browser storage is unavailable. Editing choice will not be remembered.";
    } else remembered = choice;
  };
  remember.onchange = rememberChoice;

  const launcher = document.createElement("button");
  launcher.className = "agent-access-launcher";
  launcher.type = "button";
  launcher.setAttribute("aria-label", "Open local agent access");
  launcher.innerHTML = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5L12 3Z"/><path d="m20 2 .6 1.4L22 4l-1.4.6L20 6l-.6-1.4L18 4l1.4-.6L20 2Z"/></svg>`;
  launcher.setAttribute("aria-expanded", "false");
  launcher.setAttribute("aria-controls", "local-agent-panel");
  panel.id = "local-agent-panel";
  panel.hidden = true;
  panel.querySelector<HTMLButtonElement>(".agent-access-dismiss")?.addEventListener("click", () => {
    panel.hidden = true;
    launcher.setAttribute("aria-expanded", "false");
    launcher.focus();
  });
  launcher.onclick = () => {
    panel.hidden = !panel.hidden;
    launcher.setAttribute("aria-expanded", String(!panel.hidden));
    panel.querySelector<HTMLButtonElement>(".agent-access-dismiss")?.focus();
  };
  document.body.append(panel, launcher);
  let activityLabel = "";
  let connectionLabel = "Connect";
  const refreshLauncher = () => {
    launcher.title = `Local agent access · ${activityLabel || connectionLabel}`;
    launcher.dataset.activity =
      activityLabel === "Review plan" || activityLabel === "Needs review" ? "review" : "idle";
  };
  const setStatus = (message: string) => {
    connectionLabel = message.startsWith("Connected")
      ? "Connected"
      : message.startsWith("Reconnecting")
        ? "Reconnecting"
        : message.startsWith("Approval required")
          ? "Approval required"
          : "Connect";
    refreshLauncher();
    status.textContent = message;
    status.title = message;
    launcher.title = `Local agent access · ${message}`;
    launcher.dataset.state = message.startsWith("Connected")
      ? edit.checked
        ? "editing"
        : "connected"
      : message.startsWith("Reconnecting")
        ? "reconnecting"
        : "disconnected";
  };
  let approved = false,
    running: AbortController | undefined;
  const client = newId();
  const historyPanel = document.createElement("section");
  historyPanel.className = "agent-history";
  historyPanel.setAttribute("aria-label", "Recent agent activity");
  const historyHeading = document.createElement("h3");
  historyHeading.textContent = "Recent changes";
  const historyRows = document.createElement("ol");
  historyPanel.append(historyHeading, historyRows);
  panel.append(historyPanel);
  const feedback = viewport
    ? new AgentFeedback(
        viewport.scene,
        editor,
        () =>
          (viewport.feedbackBlocked ?? viewport.blocked)() ||
          blocked() ||
          editor().drawing ||
          editor().transforming ||
          editor().modellingBusy ||
          !editor().recoveryReady,
        () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
        viewport.frame,
      )
    : undefined;
  if (feedback && viewport?.camera)
    viewport.installFeedbackRenderer?.(() => feedback.render(viewport.renderer, viewport.camera!));
  let feedbackFrame = 0;
  const animateFeedback = () => {
    feedbackFrame = 0;
    if (feedback?.tick()) feedbackFrame = requestAnimationFrame(animateFeedback);
  };
  let renderedHistoryIds = new Set<string>();
  const history = new AgentActivityHistory(() => {
    historyRows.replaceChildren();
    const entries = history.snapshot();
    historyPanel.hidden = !entries.length;
    for (const entry of entries) {
      const row = document.createElement("li");
      row.dataset.outcome = entry.outcome;
      if (!renderedHistoryIds.has(entry.id)) row.dataset.arriving = "true";
      const description = document.createElement("strong");
      description.textContent = `${entry.description} · ${entry.outcome === "committed" ? "Applied" : "Failed"}`;
      const time = document.createElement("time");
      time.dateTime = new Date(entry.time).toISOString();
      time.textContent = new Date(entry.time).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      });
      const objects = document.createElement("details");
      const objectLabel = document.createElement("summary");
      objectLabel.textContent =
        entry.error ||
        entry.objects.map((object) => `${object.status}: ${object.name}`).join(" · ") ||
        "No affected objects";
      const ids = document.createElement("p");
      ids.textContent = entry.objects
        .map((object) => `${object.status} · ${object.name} · ${object.id}`)
        .join("\n");
      objects.append(objectLabel, ids);
      const heading = document.createElement("div");
      heading.className = "agent-history-heading";
      heading.append(description, time);
      row.append(heading, objects);
      const surviving = entry.objects
        .filter((object) => !object.reference && object.status !== "deleted")
        .map((object) => object.id);
      if (entry.outcome === "committed" && surviving.length && feedback) {
        const show = document.createElement("button");
        show.type = "button";
        show.textContent = "Show me";
        const message = document.createElement("span");
        message.setAttribute("role", "status");
        show.onclick = () => {
          message.textContent = feedback.show(surviving).message;
          if (!feedbackFrame) feedbackFrame = requestAnimationFrame(animateFeedback);
        };
        row.append(show, message);
      }
      historyRows.append(row);
    }
    renderedHistoryIds = new Set(entries.map((entry) => entry.id));
  });
  history.sync(editor());

  const proposalPanel = document.createElement("section");
  proposalPanel.className = "agent-proposal";
  proposalPanel.setAttribute("aria-label", "Agent proposal");
  const activity = document.createElement("p");
  activity.setAttribute("role", "status");
  const explanation = document.createElement("p");
  explanation.className = "agent-proposal-explanation";
  const summary = document.createElement("div");
  summary.className = "agent-proposal-diff";
  const operations = document.createElement("ol");
  const raw = document.createElement("details");
  const rawLabel = document.createElement("summary");
  rawLabel.textContent = "Inspect exact commands and source report";
  const details = document.createElement("pre");
  raw.append(rawLabel, details);
  const approvePlan = document.createElement("button");
  approvePlan.textContent = "Approve this exact plan";
  const rejectPlan = document.createElement("button");
  rejectPlan.textContent = "Reject proposal";
  const image = document.createElement("img");
  image.alt = "Agent enclosure proposal preview";
  image.style.maxWidth = "100%";
  image.hidden = true;
  let imageId = "";
  proposalPanel.append(
    activity,
    explanation,
    image,
    summary,
    operations,
    raw,
    approvePlan,
    rejectPlan,
  );
  panel.append(proposalPanel);
  const proposals = new AgentProposals(() => {
    const p = proposals.current;
    proposalPanel.hidden = !p;
    if (p?.id !== imageId || !["awaiting approval", "approved"].includes(p.state)) {
      image.hidden = true;
      if (image.src) URL.revokeObjectURL(image.src);
      image.removeAttribute("src");
    }
    activity.textContent = p ? `${p.title} · ${p.state}` : "";
    activityLabel = p
      ? {
          "preview computing": "Previewing…",
          "awaiting approval": "Review plan",
          approved: "Plan approved",
          applying: "Applying…",
          applied: "Applied",
          "rejected/error": "Needs review",
        }[p.state]
      : "";
    refreshLauncher();
    launcher.title = activity.textContent || "Local agent access";
    explanation.textContent = p
      ? `${p.description} ${p.applyDeadline ? `Execution deadline ${new Date(p.applyDeadline).toLocaleTimeString()}.` : `Approval expires at ${new Date(p.expiresAt).toLocaleTimeString()}.`} Source preview only; array/Boolean bounds are not evaluated. Final topology and physical fit unknown. To edit: reject and submit a revised proposal for a new preview and approval.`
      : "";
    summary.replaceChildren();
    operations.replaceChildren();
    if (p) {
      if (p.recipe) {
        const item = document.createElement("li");
        const recipe = p.recipe;
        if (recipe.type === "sculpt-regions") {
          const host = p.before.find((o) => o.id === recipe.hostId);
          item.textContent = `Sculpt detail on ${host?.name ?? recipe.hostId}`;
          for (const r of recipe.regions) {
            const row = document.createElement("p");
            row.textContent = `${r.name} · ${r.face} · ${r.operation} · ${r.sizeMm} mm cube · ${r.resolution}³ · offset ${(r.offsetMm ?? [0, 0]).join(", ")} mm`;
            item.append(row);
          }
        } else if (recipe.type === "create" || recipe.type === "update") {
          const p = recipe.parameters;
          item.textContent = p
            ? `${recipe.type} · ${p.name} · inside W × D × H ${p.innerWidthMm} × ${p.innerDepthMm} × ${p.innerHeightMm} mm · wall ${p.wallThicknessMm} mm · floor ${p.floorThicknessMm} mm · ${p.lid.type} · ${p.lid.clearanceMm} mm per side`
            : "Update enclosure attachments";
          if (recipe.type === "update" && recipe.featureChanges?.length)
            item.textContent += ` · ${recipe.featureChanges.length} attachment changes`;
        } else if (recipe.type === "placement") {
          item.textContent = `${recipe.request.type} · ${p.preview?.value?.placement?.frame ?? "placement"} coordinates`;
          const plan = p.preview?.value?.placement;
          for (const { id, deltaMm } of plan?.moves ?? []) {
            const row = document.createElement("p");
            row.textContent = `${id} · move XYZ by ${deltaMm.map((v) => +v.toFixed(3)).join(", ")} mm`;
            item.append(row);
          }
          for (const warning of plan?.warnings ?? []) {
            const row = document.createElement("p");
            row.textContent = warning;
            item.append(row);
          }
        } else if (recipe.type === "correction") {
          const candidate = p.preview?.value?.correction;
          const check = p.preview?.value?.verification;
          const input = recipe.input;
          item.textContent = candidate?.title ?? "Evaluating proposed correction";
          const lines = [
            `Component ${input.componentId} · minimum wall ${input.minWallMM} mm · post wall ${input.minPostWallMM} mm · clearance ${input.clearanceMM} mm`,
            ...(input.screwDiameterMM ? [`Screw diameter ${input.screwDiameterMM} mm`] : []),
            ...(candidate?.changes ?? []),
            ...(candidate
              ? [
                  `${candidate.resolved.length} resolved · ${candidate.introduced.length} new · ${candidate.remaining.length} remaining · ${candidate.confidence} confidence`,
                ]
              : []),
            ...(check?.issues.map((i) => i.message) ?? []),
            "Model preview only. Check the exported mesh before printing.",
          ];
          for (const line of lines) {
            const row = document.createElement("p");
            row.textContent = line;
            item.append(row);
          }
        } else if (recipe.type === "constrain-component") {
          const c = recipe.constraints;
          const position = recipe.positionXZMm
            ? `X/Z ${recipe.positionXZMm.join(", ")} mm`
            : "keep X/Z";
          item.textContent = c
            ? `Constrain ${recipe.componentId} · ${c.centreXZ ? "centre X/Z" : position} · gap ${c.gapMm} mm · minimum wall ${c.minWallMm} mm · refit linked posts and ports`
            : `Release constraints for ${recipe.componentId}. The current geometry stays in place.`;
          if (recipe.rotationYDegrees !== undefined)
            item.textContent += ` · rotate to ${recipe.rotationYDegrees}° about Y`;
          const dims = recipe.parameters;
          if (dims)
            item.textContent += ` · resize to ${dims.innerWidthMm} × ${dims.innerDepthMm} × ${dims.innerHeightMm} mm · wall ${dims.wallThicknessMm} mm · floor ${dims.floorThicknessMm} mm · ${dims.lid.type} · gap ${dims.lid.clearanceMm} mm`;
        } else if (recipe.type === "house-component" || recipe.type === "mount-component") {
          const action =
            recipe.type === "house-component"
              ? `Create ${recipe.parameters.name} · snap ${recipe.gapMm} mm above floor`
              : "Update linked features";
          item.textContent = `${action} · ${recipe.componentId}${recipe.mounting ? " · mounting posts" : ""} · ${recipe.openings?.length ?? 0} openings`;
          for (const warning of p.preview?.value?.component?.warnings ?? []) {
            const row = document.createElement("p");
            row.textContent = warning;
            item.append(row);
          }
        } else if (recipe.type === "component-refit") {
          item.textContent = `Refit all linked features for ${recipe.componentIds.length} component reference(s)`;
        } else {
          item.textContent = `${recipe.type} · ${"definition" in recipe ? recipe.definition.name : "attachmentId" in recipe ? recipe.attachmentId : recipe.componentId} · standalone recipe transaction`;
        }
        operations.append(item);
      }
      for (const step of p.steps) {
        const item = document.createElement("li");
        const command = step.command;
        const target = "id" in command ? ` ${command.id}` : "";
        const operation = "operation" in command ? ` · ${command.operation}` : "";
        const source = "sourceId" in command ? ` ${command.sourceId}` : "";
        const count =
          "definition" in command
            ? ` · ${command.definition.kind}, ${command.definition.count} instances`
            : "";
        item.textContent = `${command.type.replaceAll(".", " ")}${target}${operation}${source}${count}${step.as ? ` → $${step.as}` : ""}`;
        if (command.type === "object.semantics")
          item.textContent += command.semantics
            ? ` · ${command.semantics.role} · ${command.semantics.purpose}`
            : " · Clear custom role and purpose";
        operations.append(item);
      }
      const report = p.preview?.value;
      if (report)
        for (const kind of ["created", "modified", "deleted"] as const) {
          const line = document.createElement("p");
          line.dataset.change = kind;
          const label = { created: "＋ Add", modified: "~ Edit", deleted: "− Delete" }[kind];
          line.textContent = `${label}: ${report.changes[kind].length}`;
          summary.append(line);
          for (const id of report.changes[kind]) {
            const object =
              report.objects.find((o) => o.id === id) ?? p.before.find((o) => o.id === id);
            const row = document.createElement("p");
            row.textContent = `${object?.name ?? id} · ${id}${object ? ` · ${object.dimensionsMM?.join(" × ") ?? "unknown"} mm` : ""}`;
            summary.append(row);
          }
        }
    }
    details.textContent = p
      ? `${p.description}\n${p.applyDeadline ? `Execution deadline: ${new Date(p.applyDeadline).toLocaleTimeString()}` : `Approval expires: ${new Date(p.expiresAt).toLocaleTimeString()}`}\nSource-cache preview only; bounds conservative. Final CSG topology and physical fit unknown. IDs provisional.\n${JSON.stringify({ operations: p.steps, recipe: p.recipe, preview: p.preview, result: p.result }, null, 2)}`
      : "";
    approvePlan.disabled = !p || p.state !== "awaiting approval" || !edit.checked;
    rejectPlan.disabled = !p || p.state === "applied";
  });
  proposalPanel.hidden = true;
  approvePlan.onclick = () => {
    if (!approved || !edit.checked || blocked()) return;
    proposals.approve(editor(), new ModellingAPI(editor(), () => false).revision);
  };
  rejectPlan.onclick = () => proposals.invalidate("User rejected this proposal.");
  const execute = agentExecutor(
    editor,
    () => approved && edit.checked,
    blocked,
    changed,
    proposals,
    (entry, owner) => {
      if (!approved || owner !== editor()) return;
      if (history.sync(owner)) feedback?.clear();
      history.add(entry);
      if (entry.outcome === "committed") {
        feedback?.highlight(entry);
        if (!feedbackFrame) feedbackFrame = requestAnimationFrame(animateFeedback);
      }
    },
    () => review.checked,
    viewport?.onMeshEvaluation,
  );
  review.onchange = () => {
    if (review.checked) {
      execute.cancelTransactions();
      running?.abort();
    }
    help.textContent = review.checked
      ? "Stage modelling changes for exact review and approval. Uncheck to resume direct editing."
      : "Direct edits join your Undo history. Optional review proposals require separate approval.";
  };
  const post = async (path: string, data: object = {}) => {
    const response = await fetch(`/__centra_agent${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${browserToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: editor().project.id, ...data, client }),
      signal: AbortSignal.timeout(1500),
    });
    if (!response.ok) {
      const result = await response.json().catch(() => null);
      throw Object.assign(new Error(result?.error?.message ?? `Bridge HTTP ${response.status}`), {
        status: response.status,
      });
    }
    return response.json();
  };
  const reset = (message: string, keepDiagnostics = false) => {
    artifacts.cancelActive(message);
    if (!keepDiagnostics) {
      execute.clearDiagnostics();
      execute.cancelTransactions();
    }
    proposals.invalidate(message);
    proposals.current = undefined;
    proposals.owner = undefined;
    proposals.notify();
    history.clear();
    feedback?.clear();
    if (feedbackFrame) cancelAnimationFrame(feedbackFrame);
    feedbackFrame = 0;
    approved = false;
    edit.checked = false;
    edit.disabled = true;
    review.disabled = true;
    if (!keepDiagnostics) review.checked = false;
    running?.abort();
    setStatus(message);
    connect.disabled = false;
    connect.hidden = false;
    revoke.hidden = true;
    panel.dataset.state = "disconnected";
    help.textContent =
      remember.checked && remembered === true
        ? ""
        : "Starts read-only. You can revoke access at any time.";
  };
  let reconnectWanted = false;
  // A native reopen can reuse the saved project ID while replacing the editor and history.
  let approvedProject: { id: string; owner: IndependentLayers } | undefined;
  const sameProject = () =>
    approvedProject?.owner === editor() && approvedProject.id === editor().project.id;
  let reconnecting = false;
  const showConnected = (editing: boolean) => {
    edit.checked = editing;
    approved = true;
    reconnecting = false;
    reconnectWanted = true;
    discoveryDelay = 1000;
    nextDiscovery = 0;
    edit.disabled = false;
    review.disabled = !editing;
    connect.disabled = true;
    connect.hidden = true;
    revoke.hidden = false;
    panel.dataset.state = editing ? "editing" : "connected";
    help.textContent = editing
      ? "Direct edits join your Undo history. Optional review proposals require separate approval."
      : "Agents can inspect your scene. Editing is off.";
    setStatus(editing ? "Connected · editing allowed" : "Connected · read-only");
  };
  const requiresApproval = (error: unknown) => {
    const statusCode = (error as { status?: number } | null)?.status;
    return statusCode === 401 || statusCode === 403;
  };
  const connectionLost = (error: unknown) => {
    reconnecting = !requiresApproval(error) && sameProject();
    reset(reconnecting ? "Reconnecting…" : "Approval required", reconnecting);
    if (reconnecting) {
      panel.dataset.state = "reconnecting";
      connect.hidden = true;
      revoke.hidden = false;
      help.textContent = "Trying to reuse this project's active approval.";
      nextDiscovery = 0;
      discoveryDelay = 1000;
    } else {
      approvedProject = undefined;
    }
  };
  let discoveryBusy = false;
  let nextDiscovery = 0;
  let discoveryDelay = 1000;
  let disposed = false;
  const discoverSession = async () => {
    const discovery = await fetch("/__centra_agent_session", {
      headers: { "X-Centra-Agent-Discovery": "1" },
      cache: "no-store",
      signal: AbortSignal.timeout(1500),
    });
    if (!discovery.ok)
      throw new Error(
        "Agent server unavailable. Start dev:agent and try Approve connection again.",
      );
    const { token } = await discovery.json();
    if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token))
      throw new Error("Invalid local agent session.");
    return token;
  };
  reset("Not connected");
  connect.onclick = async () => {
    connect.disabled = true;
    setStatus("Connecting…");
    const owner = editor();
    try {
      browserToken = await discoverSession();
      const editing = remember.checked && remembered === true;
      const projectId = owner.project.id;
      await post("/approve", { editing, projectId });
      if (editor() !== owner || editor().project.id !== projectId) {
        await post("/revoke").catch(() => {});
        reset("Approval required · project changed");
        return;
      }
      approvedProject = { id: projectId, owner };
      showConnected(editing);
      if (editing) {
        panel.hidden = true;
        launcher.setAttribute("aria-expanded", "false");
      }
    } catch (error) {
      reset("Connection needs attention");
      panel.dataset.state = "error";
      help.textContent =
        error instanceof Error && error.message !== "Failed to fetch"
          ? error.message
          : "Cannot reach the local bridge. Start dev:agent, then click Approve connection again. Your scene stays open.";
    }
  };
  edit.onchange = async () => {
    review.disabled = !edit.checked;
    if (remember.checked) rememberChoice();
    proposals.invalidate("Editing permission changed.");
    artifacts.cancelActive("Editing permission changed.");
    execute.cancelTransactions();
    running?.abort();
    try {
      const state = await post("/permission", {
        editing: edit.checked,
        projectId: approvedProject?.id,
      });
      if (!approved || !state.approved) return;
      setStatus(edit.checked ? "Connected · editing allowed" : "Connected · read-only");
      panel.dataset.state = edit.checked ? "editing" : "connected";
      if (edit.checked) {
        panel.hidden = true;
        launcher.setAttribute("aria-expanded", "false");
      }
      help.textContent = edit.checked
        ? review.checked
          ? "Stage modelling changes for exact review and approval."
          : "Direct edits join your Undo history. Optional review proposals require separate approval."
        : "Agents can inspect your scene. Editing is off.";
    } catch {
      connectionLost({ status: 403 });
    }
  };
  revoke.onclick = () => {
    reconnectWanted = reconnecting = false;
    approvedProject = undefined;
    reset("Access revoked. Ordinary editing remains available.");
    void post("/revoke").catch(() => {});
  };
  const editorBusy = () =>
    execute.transactionRunning() ||
    execute.diagnosticsRunning() ||
    artifacts.busy() ||
    editor().modellingBusy ||
    !!(proposals.current && ["preview computing", "applying"].includes(proposals.current.state));
  let polling = false;
  const timer = setInterval(async () => {
    if (approvedProject && !sameProject()) {
      reconnecting = false;
      approvedProject = undefined;
      reset("Approval required · project changed");
      void post("/revoke").catch(() => {});
    }
    if (history.sync(editor())) {
      feedback?.clear();
      proposals.invalidate();
      proposals.current = undefined;
      proposals.owner = undefined;
      proposals.notify();
    }
    if (
      !approved &&
      reconnectWanted &&
      !discoveryBusy &&
      !connect.disabled &&
      Date.now() >= nextDiscovery
    ) {
      discoveryBusy = true;
      nextDiscovery = Date.now() + discoveryDelay;
      discoveryDelay = Math.min(15000, discoveryDelay * 2);
      void discoverSession()
        .then(async (token) => {
          if (disposed || approved || !reconnectWanted) return;
          if (token === browserToken) {
            if (!reconnecting || !sameProject()) return;
            try {
              const state = await post("/poll", { ready: false, resume: true });
              if (!disposed && reconnecting && sameProject() && state.approved)
                showConnected(state.editing === true);
            } catch (error) {
              if (reconnecting && requiresApproval(error)) connectionLost(error);
            }
            return;
          }
          browserToken = token;
          approvedProject = undefined;
          reconnecting = false;
          reset("Approval required · new agent session");
          discoveryDelay = 1000;
          help.textContent =
            "Your scene is still open. Approve this new server session to reconnect.";
          panel.hidden = false;
          launcher.setAttribute("aria-expanded", "true");
        })
        .catch(() => {})
        .finally(() => {
          discoveryBusy = false;
        });
    }
    if (!approved || polling) return;
    polling = true;
    const proposal = proposals.current;
    if (
      proposal &&
      !["applied", "rejected/error"].includes(proposal.state) &&
      (proposals.owner !== editor() ||
        (proposal.state !== "applying" && Date.now() >= proposal.expiresAt) ||
        (["awaiting approval", "approved"].includes(proposal.state) &&
          proposal.expectedRevision !== new ModellingAPI(editor(), () => false).revision))
    )
      proposals.invalidate(
        proposal.state !== "applying" && Date.now() >= proposal.expiresAt
          ? "Proposal expired."
          : "Editor or revision changed.",
      );
    try {
      const grant = approvedProject;
      const state = await post("/poll", {
        ready: !running,
        projectId: grant?.id,
        busy: editorBusy(),
      });
      if (!approved || approvedProject !== grant || !sameProject()) return;
      if (!state.approved) {
        connectionLost({ status: 403 });
        return;
      }
      if (state.job && !running) {
        const job = state.job as AgentJob;
        const controller = new AbortController();
        running = controller;
        const deadline = setTimeout(
          () => controller.abort(),
          Math.max(0, job.deadline - Date.now()),
        );
        const profile = agentPerformanceEnabled();
        const started = profile ? performance.now() : 0;
        const operation = async () => {
          const controls = viewport?.enclosure;
          const status = () => ({
            pending: !!controls?.hasPreview,
            processing: !!controls?.pending,
            mode: controls?.view.toLowerCase().replace("-", ""),
            kind: controls?.liveKind,
            ready: controls?.ready ?? false,
          });
          const fail = (code: string, message: string) => ({
            ok: false as const,
            revision: editor().modellingRevision,
            error: { code, message },
          });
          const capture = async (
            captureJob: AgentJob,
            captureSignal: AbortSignal,
            progress?: (p: ExportProgress) => void,
          ): Promise<ArtifactResult> => {
            if (!viewport) return fail("unavailable", "No desktop renderer.");
            const unavailable = () =>
              !approved || !sameProject() || blocked() || viewport.blocked();
            return captureJob.name === "capture_enclosure_preview"
              ? captureEnclosure(
                  viewport.renderer,
                  editor,
                  unavailable,
                  captureJob,
                  captureSignal,
                  proposals,
                  () => approved && edit.checked,
                  progress,
                )
              : captureScenePreview(
                  viewport.renderer,
                  editor,
                  unavailable,
                  captureJob,
                  captureSignal,
                  undefined,
                  progress,
                );
          };
          const uploadPreview = async (result: ArtifactResult) => {
            if (!result.ok) return result;
            const { blob, ...metadata } = result;
            if (!blob || !approved || controller.signal.aborted)
              throw new Error("Capture cancelled or image unavailable.");
            const response = await fetch(
              `/__centra_agent/preview-image?id=${encodeURIComponent(job.id)}&client=${encodeURIComponent(client)}`,
              {
                method: "POST",
                headers: { Authorization: `Bearer ${browserToken}`, "Content-Type": "image/png" },
                body: blob,
                signal: AbortSignal.any([controller.signal, AbortSignal.timeout(1500)]),
              },
            );
            if (!response.ok) throw new Error("Preview upload refused or expired.");
            await response.arrayBuffer();
            if (
              !approved ||
              controller.signal.aborted ||
              !sameProject() ||
              approvedProject !== grant ||
              editor().project.id !== metadata.value.projectId ||
              editor().modellingRevision !== metadata.revision
            )
              throw new Error("Capture cancelled: scene or connection changed during upload.");
            if (metadata.value.proposalId) {
              const p = proposals.current;
              if (
                !p ||
                p.id !== metadata.value.proposalId ||
                !edit.checked ||
                Date.now() >= p.expiresAt ||
                !["awaiting approval", "approved"].includes(p.state)
              )
                return fail("revision_conflict", "Proposal changed during upload.");
              if (image.src) URL.revokeObjectURL(image.src);
              imageId = p.id;
              image.src = URL.createObjectURL(blob);
              image.hidden = false;
            }
            return metadata;
          };
          const owner = editor();
          if (job.name === "list_agent_jobs")
            return {
              ok: true,
              revision: owner.modellingRevision,
              value: execute.listJobs(
                owner,
                artifacts.list(owner),
                job.args.limit as number | undefined,
              ),
            };
          const artifactId = job.args.jobId as string;
          if (["get_artifact_job", "cancel_artifact_job", "get_preview_image"].includes(job.name)) {
            const item = artifacts.lookup(owner, artifactId);
            if (!item) return fail("not_found", "Unknown artifact job in this project.");
            if (job.name === "cancel_artifact_job") artifacts.cancel(item);
            if (job.name !== "get_preview_image")
              return { ok: true, revision: item.revision, value: artifacts.describe(item) };
            if (item.state !== "complete" || !item.result?.ok || !item.blob)
              return fail(
                "unavailable",
                "Preview is still running, failed, cancelled or its image was evicted. Poll get_artifact_job.",
              );
            if (item.revision !== owner.modellingRevision)
              return fail(
                "revision_conflict",
                "Preview belongs to an older revision. Start a new preview.",
              );
            if (item.requiresEditing && !edit.checked)
              return fail("permission_denied", "Enable editing to retrieve a draft preview.");
            if (
              item.proposalId &&
              (proposals.current?.id !== item.proposalId ||
                !["awaiting approval", "approved"].includes(proposals.current.state))
            )
              return fail("revision_conflict", "Proposal changed. Start a new preview.");
            return uploadPreview({ ...item.result, blob: item.blob });
          }
          if (["start_preview_job", "start_export_job", "start_save_job"].includes(job.name)) {
            const request =
              job.requestFingerprint ?? JSON.stringify({ name: job.name, args: job.args });
            const previous = artifacts.lookup(owner, artifactId);
            if (previous) {
              if (previous.request !== request)
                return fail("invalid_input", "Job ID already belongs to a different request.");
              return { ok: true, revision: previous.revision, value: artifacts.describe(previous) };
            }
            const preview = job.name === "start_preview_job";
            const captureSpec = job.args.capture as
              | { type: "scene" | "enclosure" | "print"; options: Record<string, unknown> }
              | undefined;
            const captureArgs = captureSpec?.options;
            const requiresEditing =
              !preview ||
              !!(captureArgs?.parameters || captureArgs?.featureChanges || captureArgs?.proposalId);
            if (requiresEditing && !edit.checked)
              return fail("permission_denied", "Enable editing before starting this artifact job.");
            const revision = (
              preview ? captureArgs?.expectedRevision : job.args.expectedRevision
            ) as string;
            if (revision !== owner.modellingRevision)
              return fail(
                "revision_conflict",
                "Refresh scene_summary before starting an artifact job.",
              );
            if (
              artifacts.busy() ||
              execute.transactionRunning() ||
              execute.diagnosticsRunning() ||
              (proposals.current &&
                ["preview computing", "applying"].includes(proposals.current.state)) ||
              blocked() ||
              owner.modellingBusy ||
              !owner.recoveryReady ||
              (requiresEditing && status().pending)
            )
              return fail("busy", "Finish the current editor operation first.");
            const kind = preview ? "preview" : job.name === "start_save_job" ? "save" : "export";
            const value = artifacts.start(
              owner,
              {
                id: artifactId,
                request,
                revision,
                kind,
                requiresEditing,
                proposalId: captureArgs?.proposalId as string | undefined,
              },
              async (signal, progress) => {
                if (preview) {
                  viewport?.onMeshEvaluation?.(true);
                  try {
                    const captureName = {
                      scene: "capture_scene_preview",
                      enclosure: "capture_enclosure_preview",
                      print: "inspect_print_mesh",
                    }[captureSpec!.type];
                    return await capture(
                      {
                        ...job,
                        name: captureName,
                        args: captureArgs!,
                        deadline: Date.now() + 300000,
                      },
                      signal,
                      progress,
                    );
                  } finally {
                    viewport?.onMeshEvaluation?.(false);
                  }
                }
                const stl = job.name === "start_export_job" && job.args.format === "stl";
                if (
                  signal.aborted ||
                  !approved ||
                  !sameProject() ||
                  owner.modellingRevision !== revision ||
                  !edit.checked
                )
                  return fail("cancelled", "Scene or editing permission changed before export.");
                if (stl ? !viewport?.exportPart : !viewport?.persist)
                  return fail("unsupported", "Requested project export is unavailable.");
                progress({
                  stage:
                    kind === "save"
                      ? "Saving native project"
                      : stl
                        ? "Evaluating printable part"
                        : "Encoding native project",
                  completed: 0,
                  total: 1,
                });
                if (stl) viewport?.onMeshEvaluation?.(true);
                try {
                  const result = stl
                    ? await viewport!.exportPart!(
                        job.args.partId as string,
                        (job.args.quality ?? "fast") as ExportQuality,
                        (job.args.resolution ?? 192) as 192 | 256,
                        signal,
                        progress,
                      )
                    : await viewport!.persist!(
                        kind === "save" ? "save_current_project" : "export_current_project",
                        job.args.name as string | undefined,
                        signal,
                      );
                  return {
                    ok: true,
                    revision,
                    value: {
                      ...result,
                      projectId: owner.project.id,
                      current: editor() === owner && owner.modellingRevision === revision,
                    },
                  };
                } finally {
                  if (stl) viewport?.onMeshEvaluation?.(false);
                }
              },
            );
            return { ok: true, revision, value };
          }
          if (
            artifacts.busy() &&
            ![
              "get_transaction",
              "cancel_transaction",
              "get_proposal",
              "cancel_proposal",
              "get_diagnostics_job",
              "cancel_diagnostics_job",
            ].includes(job.name)
          )
            return fail(
              "busy",
              "An asynchronous artifact job is running. Poll or cancel it first.",
            );
          if (job.name === "set_enclosure_preview_mode") {
            if (!edit.checked) return fail("permission_denied", "Enable editing first.");
            if (job.args.expectedRevision !== editor().modellingRevision)
              return fail("revision_conflict", "Refresh scene_summary.");
            if (blocked() || !controls?.preview.parent || controls.pending || viewport?.blocked())
              return fail("busy", "Open an enclosure preview first.");
            controls.setView(previewModes[job.args.mode as keyof typeof previewModes]);
            return { ok: true, revision: editor().modellingRevision, value: status() };
          }
          if (job.write && controls?.pending)
            return fail(
              "busy",
              "Enclosure operation in progress. Poll scene_summary until busy clears.",
            );
          if (job.write && status().pending)
            return fail(
              "busy",
              "Desktop enclosure draft active. Ask the user to apply or cancel it first.",
            );
          if (job.name === "save_current_project" || job.name === "export_current_project") {
            if (!edit.checked) return fail("permission_denied", "Enable editing first.");
            const owner = editor(),
              revision = owner.modellingRevision;
            if (revision !== job.args.expectedRevision)
              return fail("revision_conflict", "Refresh scene_summary before saving.");
            if (blocked() || owner.modellingBusy || !owner.recoveryReady)
              return fail("busy", "Finish the current edit first.");
            if (!viewport?.persist)
              return fail("unsupported", "Project persistence is unavailable.");
            const value = await viewport.persist(
              job.name,
              job.args.name as string | undefined,
              controller.signal,
            );
            return {
              ok: true,
              revision,
              value: {
                ...value,
                projectId: owner.project.id,
                current: editor() === owner && owner.modellingRevision === revision,
              },
            };
          }
          if (
            !["capture_scene_preview", "capture_enclosure_preview", "inspect_print_mesh"].includes(
              job.name,
            )
          ) {
            const result = (await execute(job, controller.signal)) as {
              ok: boolean;
              value?: unknown;
            };
            if (result.ok && ["scene_summary", "get_capabilities"].includes(job.name))
              Object.assign(result.value as object, {
                enclosurePreview: status(),
                ...(job.name === "scene_summary" && controls?.pending ? { busy: true } : {}),
              });
            return result;
          }
          return uploadPreview(await capture(job, controller.signal));
        };
        const evaluatingMesh =
          job.name === "capture_enclosure_preview" ||
          job.name === "update_enclosure" ||
          job.name === "inspect_print_mesh" ||
          job.name === "get_geometry_diagnostics" ||
          job.name === "inspect_parts" ||
          job.name === "boolean_bake" ||
          (job.name === "capture_scene_preview" && (job.args.objectId || job.args.partId));
        if (evaluatingMesh) viewport?.onMeshEvaluation?.(true);
        void operation()
          .catch((error: Error) => ({
            ok: false,
            error: { code: "operation_failed", message: error.message },
          }))
          .then(async (result) => {
            const finished = profile ? performance.now() : 0;
            if (profile) recordAgentPerformance(`agent.job.${job.name}`, finished - started);
            try {
              await post("/result", { id: job.id, result, busy: editorBusy() });
            } catch (error) {
              // The bridge may have timed out or the caller may have cancelled. The editor remains approved.
              if (![409, 413].includes((error as { status?: number }).status ?? 0)) throw error;
            }
            if (profile)
              recordAgentPerformance("agent.result-upload", performance.now() - finished);
          })
          .catch((error) => {
            if (approved && !controller.signal.aborted) connectionLost(error);
          })
          .finally(() => {
            if (evaluatingMesh) viewport?.onMeshEvaluation?.(false);
            clearTimeout(deadline);
            running = undefined;
          });
      }
    } catch (error) {
      if (approved) connectionLost(error);
    } finally {
      polling = false;
    }
  }, 250);
  window.addEventListener(
    "pagehide",
    () => {
      disposed = true;
      reconnectWanted = false;
      clearInterval(timer);
      reset("Disconnected");
      feedback?.dispose();
      void post("/revoke").catch(() => {});
    },
    { once: true },
  );
}
