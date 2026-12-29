import { newId } from "./layers";
import "./agent-access.css";
import type { Box3, Object3D, WebGLRenderer } from "three";
import { AgentActivityHistory } from "./agent-activity";
import { AgentActionReview, actionKind, type EditingMode } from "./agent-approval";
import { AgentArtifactJobs, type ArtifactResult } from "./agent-artifacts";
import { captureEnclosure, previewModes } from "./agent-enclosure-preview";
import { AgentFeedback } from "./agent-feedback";
import { captureScenePreview } from "./agent-preview";
import {
  type CodexOffer,
  connectorUrl,
  LocalAccessDenied,
  listenForCodex,
  loopbackPermission,
  pairEditor,
} from "./connector-pairing";
import type { EnclosureControls } from "./enclosure-controls";
import type { ExportProgress, ExportQuality } from "./export-mesh";

export { frameAgentBounds } from "./agent-feedback";

import { type AgentJob, AgentProposals, agentExecutor } from "./agent-access";
import { agentPerformanceEnabled, recordAgentPerformance } from "./agent-performance";
import { readAgentEditingPreference, saveAgentEditingPreference } from "./agent-preferences";
import type { IndependentLayers } from "./independent-layers";
import { ModellingAPI } from "./modelling-api";
import { websiteEditingControls } from "./website-editing";
import { canRememberPairing, pairedBrowser, savePairing } from "./website-pairing";

export function mountAgentAccess(
  editor: () => IndependentLayers,
  blocked: () => boolean,
  changed: () => void,
  viewport?: {
    renderer: WebGLRenderer;
    projectName: () => string;
    libraryKey: () => string;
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
      current?: () => boolean,
    ) => Promise<object>;
  },
  installed = false,
  background = false,
) {
  // Never use development discovery or its saved editing preference on the website.
  installed = installed || !__AGENT_ENABLED__;
  const website = installed && location.protocol === "https:";
  const bridge = __AGENT_ENABLED__ && !installed ? "/__centra_agent" : connectorUrl;
  const transport: RequestInit = installed
    ? { redirect: "error", cache: "no-store", credentials: "omit", referrerPolicy: "origin" }
    : {};
  // Use a slightly shorter lease than the 10 s host timeout. A suspended
  // tab must not resume a saved write before its next heartbeat.
  let grantExpiry = 0;
  const live = () => !installed || Date.now() < grantExpiry;
  const scope = () => ({
    owner: editor(),
    projectName: viewport?.projectName() ?? editor().project.name,
    libraryKey: viewport?.libraryKey() ?? "",
  });
  let assistant = "";
  let pairing:
    | { controller: AbortController; owner: IndependentLayers; projectId: string }
    | undefined;
  let stopping: "wait" | "cancel" | undefined;
  let confirmedMode: EditingMode = "read-only";
  let permissionVersion = 0;
  const artifacts = new AgentArtifactJobs();
  let browserToken: string | undefined;
  const panel = document.createElement("section");
  panel.className = "agent-access";
  panel.classList.toggle("agent-installed", installed);
  panel.setAttribute(
    "aria-label",
    __AGENT_ENABLED__ && !installed ? "Local agent access (development)" : "Assistant access",
  );
  panel.innerHTML = `
    <div class="agent-access-heading"><span class="agent-access-icon" aria-hidden="true">↗</span>
      <div><h2>${installed ? "Assistant access" : "Local agent access"}</h2><span class="agent-access-eyebrow">${installed ? "Pliant Connector" : "DEVELOPMENT SESSION"}</span></div>
    </div>
    <p class="agent-access-status" role="status" aria-live="polite"></p>
    <button class="agent-access-dismiss" type="button" aria-label="Dismiss agent access">×</button>
    <div class="agent-local-access" id="agent-local-access" hidden>
      <p>Open Pliant Connector on this computer. When you connect, Chrome may show this request.</p>
      <blockquote>“Access other apps and services on this device”</blockquote>
      <p>Choose <strong>Allow</strong> so this site can reach Pliant Connector. This permission can also cover other local apps.</p>
    </div>
    <button class="agent-access-connect" type="button">Approve connection</button>
    <label class="agent-access-permission">
      <span><strong>Allow editing (includes Undo)</strong><small id="agent-edit-scope">Direct modelling and saving in this scene. Request a proposal for review before applying.</small></span>
      <input type="checkbox" disabled><span class="agent-access-switch" aria-hidden="true"></span>
    </label>
    <label class="agent-access-remember agent-access-review"><input type="checkbox" disabled aria-label="Review before applying">Review before applying</label>
    <label class="agent-access-remember"><input type="checkbox" aria-label="Remember editing choice on this browser">Remember editing choice on this browser</label>
    <p class="agent-access-help"></p>
    <button class="agent-access-revoke" type="button" hidden>Revoke access</button>`;
  const identity = panel.querySelector<HTMLElement>(".agent-access-eyebrow")!;
  const status = panel.querySelector<HTMLParagraphElement>(".agent-access-status")!;
  const help = panel.querySelector<HTMLParagraphElement>(".agent-access-help")!;
  const localAccess = panel.querySelector<HTMLElement>(".agent-local-access")!;
  const connect = panel.querySelector<HTMLButtonElement>(".agent-access-connect")!;
  const edit = panel.querySelector<HTMLInputElement>("input")!;
  // Keep the accessible name concise; supporting copy is a description.
  edit.setAttribute("aria-label", "Allow editing (includes Undo)");
  edit.setAttribute("aria-describedby", "agent-edit-scope");
  const revoke = panel.querySelector<HTMLButtonElement>(".agent-access-revoke")!;
  const remember = panel.querySelector<HTMLInputElement>(
    '[aria-label="Remember editing choice on this browser"]',
  )!;
  const review = panel.querySelector<HTMLInputElement>(".agent-access-review input")!;
  const websiteEditing = website ? websiteEditingControls() : undefined;
  if (websiteEditing) help.before(websiteEditing.element);
  const pairingNote = document.createElement("small");
  if (website) help.after(pairingNote);
  const syncPairing = () => {
    pairingNote.textContent = pairedBrowser()
      ? "Codex pairing saved. Choose Forget pairing in Pliant Connector to stop automatic connections."
      : "";
  };
  if (website) syncPairing();
  const describeEditing = () => {
    panel.querySelector("small#agent-edit-scope")!.textContent = review.checked
      ? "Pliant will ask you to review each model change, Undo, Redo, Library save, rename or download."
      : "The assistant can edit this model, use Undo and Redo, save or rename this project in the Library and request downloads without further review in Pliant.";
  };
  if (installed) {
    remember.parentElement?.remove();
    connect.textContent = "Connect";
    const guide = document.createElement("a");
    guide.href = `${import.meta.env.BASE_URL}connect/`;
    guide.target = "_blank";
    guide.rel = "noopener noreferrer";
    guide.className = "agent-install-link";
    guide.textContent = "Connector setup and help ↗";
    help.after(guide);
  }
  let storage: Storage | undefined;
  try {
    if (__AGENT_ENABLED__ && !installed) storage = window.localStorage;
  } catch {
    /* Storage blocked: connection still starts read-only. */
  }
  let remembered = __AGENT_ENABLED__ && storage ? readAgentEditingPreference(storage) : undefined;
  remember.checked = remembered !== undefined;
  const rememberChoice = () => {
    const choice = remember.checked ? edit.checked : undefined;
    if (!__AGENT_ENABLED__ || !storage || !saveAgentEditingPreference(storage, choice)) {
      remember.checked = false;
      remembered = undefined;
      help.textContent = "Browser storage is unavailable. Editing choice will not be remembered.";
    } else remembered = choice;
  };
  remember.onchange = rememberChoice;

  const launcher = document.createElement("button");
  launcher.className = "agent-access-launcher";
  launcher.type = "button";
  launcher.setAttribute(
    "aria-label",
    installed ? "Open assistant access" : "Open local agent access",
  );
  launcher.innerHTML = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5L12 3Z"/><path d="m20 2 .6 1.4L22 4l-1.4.6L20 6l-.6-1.4L18 4l1.4-.6L20 2Z"/></svg>`;
  launcher.setAttribute("aria-expanded", "false");
  launcher.setAttribute("aria-controls", "local-agent-panel");
  panel.id = "local-agent-panel";
  panel.hidden = true;
  const dismiss = panel.querySelector<HTMLButtonElement>(".agent-access-dismiss")!;
  const reveal = () => {
    panel.hidden = false;
    launcher.setAttribute("aria-expanded", "true");
  };
  dismiss.onclick = () => {
    panel.hidden = true;
    launcher.setAttribute("aria-expanded", "false");
    launcher.focus();
  };
  panel.onkeydown = (event) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      dismiss.click();
    }
  };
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
            const dimensions = object?.dimensionsMM?.map((v) => Number(v.toPrecision(12)));
            row.textContent = `${object?.name ?? id}${object ? ` · ${dimensions?.join(" × ") ?? "unknown"} mm` : ""}`;
            row.title = id;
            summary.append(row);
          }
        }
    }
    details.textContent = p
      ? `${p.description}\n${p.applyDeadline ? `Execution deadline: ${new Date(p.applyDeadline).toLocaleTimeString()}` : `Approval expires: ${new Date(p.expiresAt).toLocaleTimeString()}`}\nSource-cache preview only; bounds conservative. Final CSG topology and physical fit unknown. IDs provisional.\n${JSON.stringify({ operations: p.steps, recipe: p.recipe, preview: p.preview, result: p.result }, null, 2)}`
      : "";
    approvePlan.disabled = !p || p.state !== "awaiting approval" || !edit.checked;
    rejectPlan.disabled = !p || p.state === "applied";
    if (installed && p?.state === "awaiting approval") {
      reveal();
      proposalPanel.scrollIntoView({ block: "nearest" });
    }
  });
  proposalPanel.hidden = true;
  approvePlan.onclick = () => {
    if (!approved || !live() || !edit.checked || stopping || blocked()) return;
    proposals.approve(editor(), new ModellingAPI(editor(), () => false).revision);
  };
  rejectPlan.onclick = () => proposals.invalidate("User rejected this proposal.");
  const actionPanel = document.createElement("section");
  actionPanel.className = "agent-proposal agent-action";
  actionPanel.hidden = true;
  actionPanel.setAttribute("aria-label", "Review assistant action");
  actionPanel.innerHTML = `<h3>Review this action</h3><p role="status"></p><details><summary>Inspect exact inputs</summary><pre></pre></details><small></small>
    <div><button type="button">Reject action</button><button class="agent-access-connect" type="button">Approve once</button></div>`;
  if (installed) status.after(actionPanel);
  const [rejectAction, approveAction] = actionPanel.querySelectorAll("button");
  const actions = new AgentActionReview((action) => {
    actionPanel.hidden = !action;
    actionPanel.querySelector("p")!.textContent = action?.description ?? "";
    const inputs = actionPanel.querySelector("details")!;
    if (!action?.approved) inputs.open = !!action?.showInputs;
    inputs.querySelector("pre")!.textContent = action?.request ?? "";
    actionPanel.querySelector("small")!.textContent = action
      ? (action.approved
          ? "Approved once. The assistant must repeat this exact request"
          : "After approval, the assistant must repeat this exact request") +
        ` before ${new Date(action.expires).toLocaleTimeString()}.`
      : "";
    approveAction.hidden = !!action?.approved;
    rejectAction.textContent = action?.approved ? "Withdraw approval" : "Reject action";
    activityLabel = action ? (action.approved ? "Action approved" : "Needs review") : "";
    refreshLauncher();
    if (action) {
      reveal();
      actionPanel.scrollIntoView({ block: "nearest" });
    }
  });
  approveAction.onclick = () => {
    if (!approved || !live() || !sameProject() || confirmedMode !== "review" || stopping) return;
    if (blocked() || editorBusy() || !editor().recoveryReady) {
      help.textContent = "Finish the current edit before approving this action.";
      return;
    }
    actions.approve(scope());
  };
  rejectAction.onclick = () => actions.clear();
  const execute = agentExecutor(
    editor,
    () =>
      approved &&
      (installed ? live() && sameProject() && confirmedMode !== "read-only" : edit.checked),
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
    () => (installed ? confirmedMode === "review" : review.checked),
    viewport?.onMeshEvaluation,
  );
  review.onchange = () => {
    if (installed) {
      describeEditing();
      // Choosing review ahead of time must never enable writes, even briefly.
      if (edit.checked) void changePermission();
      return;
    }
    if (review.checked) {
      execute.cancelTransactions();
      running?.abort();
    }
    help.textContent = review.checked
      ? "Stage modelling changes for exact review and approval. Uncheck to resume direct editing."
      : "Direct edits join your Undo history. Optional review proposals require separate approval.";
  };
  const post = async (path: string, data: object = {}, token = browserToken) => {
    const response = await fetch(bridge + path, {
      method: "POST",
      ...transport,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: editor().project.id, ...data, client }),
      // A committed edit can stall a frame while the mesh refreshes.
      // Allow its result receipt to settle without replaying the request.
      signal: AbortSignal.timeout(path === "/result" ? 6000 : installed ? 4000 : 1500),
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
    if (installed) {
      permissionVersion++;
      grantExpiry = 0;
      confirmedMode = "read-only";
      assistant = "";
      identity.textContent = "Pliant Connector";
      stopping = undefined;
      localAccess.hidden = true;
      connect.removeAttribute("aria-describedby");
      connect.textContent = "Connect";
      revoke.textContent = "Revoke access";
      actions.clear();
      artifacts.clearGrant();
      execute.clearGrant();
    } else {
      artifacts.cancelActive(message);
      if (!keepDiagnostics) {
        execute.clearDiagnostics();
        execute.cancelTransactions();
      }
      proposals.invalidate(message);
      proposals.current = undefined;
      proposals.owner = undefined;
      proposals.notify();
    }
    history.clear();
    feedback?.clear();
    if (feedbackFrame) cancelAnimationFrame(feedbackFrame);
    feedbackFrame = 0;
    approved = false;
    edit.checked = false;
    edit.disabled = true;
    review.disabled = true;
    if (!keepDiagnostics) review.checked = false;
    if (installed) describeEditing();
    running?.abort();
    setStatus(message);
    connect.disabled = false;
    connect.hidden = false;
    revoke.hidden = true;
    panel.dataset.state = "disconnected";
    const saved = websiteEditing?.beforePairing();
    help.textContent = saved?.size
      ? "Saved modes apply after you confirm in Pliant Connector. Uncheck a choice to forget it."
      : remember.checked && remembered === true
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
    reconnectWanted = !installed;
    discoveryDelay = 1000;
    nextDiscovery = 0;
    edit.disabled = false;
    review.disabled = !installed && !editing;
    connect.disabled = true;
    connect.hidden = true;
    revoke.hidden = false;
    panel.dataset.state = editing ? "editing" : "connected";
    help.textContent = editing
      ? "Direct edits join your Undo history. Optional review proposals require separate approval."
      : "Agents can inspect your scene. Editing is off.";
    if (installed) {
      websiteEditing?.connected(assistant, "read-only");
      identity.textContent = `${assistant} · ${scope().projectName}`;
      revoke.textContent = "Revoke access";
      help.textContent =
        "This assistant can inspect this project. Your AI provider may receive tool results. To switch, choose another assistant in Pliant Connector or connect a different editor.";
    }
    setStatus(editing ? "Connected · editing allowed" : "Connected · read-only");
  };
  const requiresApproval = (error: unknown) => {
    const statusCode = (error as { status?: number } | null)?.status;
    return statusCode === 401 || statusCode === 403;
  };
  const connectionLost = (error: unknown) => {
    reconnecting = !installed && !requiresApproval(error) && sameProject();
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
      if (installed) {
        void post("/revoke").catch(() => {});
        help.textContent =
          "Connection ended. Your project is still open. Check Pliant Connector and approve a fresh connection.";
      }
    }
  };
  let discoveryBusy = false;
  let nextDiscovery = 0;
  let discoveryDelay = 1000;
  let disposed = false;
  const discoverSession = async () => {
    if (!__AGENT_ENABLED__ || installed) throw new Error("Use Pliant Connector.");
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
  const beginConnection = async (fromMenu = false, invitation?: CodexOffer) => {
    if (approved || pairing || disposed) return;
    connect.disabled = true;
    setStatus("Connecting…");
    const owner = editor(),
      projectId = owner.project.id;
    const controller = new AbortController();
    const attempt = { controller, owner, projectId };
    const saved = websiteEditing?.beforePairing();
    let token: string | undefined;
    let browserKey: string | undefined;
    try {
      if (installed) {
        pairing = attempt;
        const checkProject = () => {
          controller.signal.throwIfAborted();
          if (editor() !== owner || editor().project.id !== projectId)
            throw new Error("Project changed. Connect again to approve this project.");
        };
        const permission = website ? await loopbackPermission() : undefined;
        checkProject();
        if (invitation && (pairedBrowser() !== invitation.browserKey || blocked()))
          throw new Error("Check the project before connecting.");
        if (permission?.state === "denied") throw new LocalAccessDenied();
        panel.dataset.state = "disconnected";
        localAccess.hidden = !website || permission?.state === "granted";
        const accessHint = saved?.size
          ? "Saved editing modes apply after you connect. Uncheck a choice to forget it."
          : "Access starts read-only.";
        if (fromMenu && !localAccess.hidden) {
          setStatus("Connect to this computer");
          help.textContent = `You’ll approve this project separately in Pliant Connector. ${accessHint}`;
          connect.textContent = "Connect";
          connect.setAttribute("aria-describedby", localAccess.id);
          connect.disabled = false;
          connect.hidden = false;
          connect.focus();
          return;
        }
        connect.hidden = true;
        revoke.hidden = false;
        revoke.textContent = "Cancel connection";
        const matchHelp = `Check the project and assistant in the app, then confirm. ${accessHint}`;
        help.textContent = matchHelp;
        if (!localAccess.hidden) {
          setStatus("Waiting for browser access");
          help.textContent =
            "After you choose Allow, Pliant will continue automatically. You’ll approve this project separately.";
        }
        const pair = await pairEditor(
          scope().projectName,
          projectId,
          (digits) => {
            if (pairing !== attempt) return;
            localAccess.hidden = true;
            help.textContent = matchHelp;
            const number = document.createElement("strong");
            number.className = "agent-pair-number";
            number.textContent = digits;
            setStatus(`Match ${digits} in Pliant Connector`);
            status.replaceChildren("Match ", number, " in Pliant Connector");
          },
          controller.signal,
          website
            ? {
                permission,
                onWait() {
                  setStatus("Waiting for browser access");
                  help.textContent =
                    "Choose Allow and Pliant will retry automatically. If you dismissed the prompt, choose Retry.";
                  connect.textContent = "Retry";
                  connect.hidden = false;
                  connect.disabled = false;
                },
                onRetry() {
                  checkProject();
                  localAccess.hidden = true;
                  connect.hidden = true;
                  connect.disabled = true;
                  setStatus("Access allowed · connecting…");
                  help.textContent = matchHelp;
                },
              }
            : undefined,
          invitation,
        );
        token = pair.token;
        browserKey = pair.browserKey;
        controller.signal.throwIfAborted();
        assistant = pair.assistant;
      } else token = await discoverSession();
      browserToken = token;
      const editing = !installed && remember.checked && remembered === true;
      const state = await post("/approve", { editing, projectId });
      controller.signal.throwIfAborted();
      if (state.approved !== true || (installed && state.editing !== false))
        throw new Error("Check the connection in Pliant Connector.");
      if (editor() !== owner || editor().project.id !== projectId) {
        void post("/revoke").catch(() => {});
        reset("Approval required · project changed");
        return;
      }
      approvedProject = { id: projectId, owner };
      if (website && browserKey) {
        if (savePairing(browserKey)) syncPairing();
        else
          pairingNote.textContent =
            "This browser couldn’t save the pairing. Connect manually next time.";
      }
      if (installed) grantExpiry = Date.now() + 9000;
      showConnected(editing);
      // A saved mode never replaces pairing or the read-only handshake.
      const restore = saved && websiteEditing?.restore(saved, assistant);
      if (restore) {
        review.checked = restore === "review";
        edit.checked = true;
        describeEditing();
        await changePermission();
      } else if (editing) {
        panel.hidden = true;
        launcher.setAttribute("aria-expanded", "false");
      }
    } catch (error) {
      if (installed && token) void post("/revoke", {}, token).catch(() => {});
      if (controller.signal.aborted) return;
      reset(
        error instanceof LocalAccessDenied
          ? "Browser access blocked"
          : "Connection needs attention",
      );
      if (website) connect.textContent = "Retry";
      panel.dataset.state = "error";
      help.textContent =
        error instanceof Error && error.message !== "Failed to fetch"
          ? error.message
          : installed
            ? "Open Pliant Connector on this computer and try again. Your project stays open."
            : "Cannot reach the local bridge. Start dev:agent, then click Approve connection again. Your scene stays open.";
    } finally {
      if (pairing === attempt) pairing = undefined;
    }
  };
  connect.onclick = () => {
    // A dismissed prompt can leave the browser permission at "prompt".
    if (pairing && !connect.disabled) disconnect("Connection cancelled.");
    void beginConnection();
  };
  const cancelWork = (reason: string) => {
    actions.clear();
    proposals.invalidate(reason);
    artifacts.cancelActive(reason);
    execute.cancelTransactions();
    if (installed) execute.clearDiagnostics();
    running?.abort();
  };
  const changePermission = async () => {
    if (!approved || !sameProject() || stopping || !live()) return;
    const version = ++permissionVersion;
    const mode = !edit.checked ? "read-only" : review.checked ? "review" : "direct";
    const updateSavedMode = websiteEditing?.changing(assistant, confirmedMode);
    if (installed) {
      confirmedMode = "read-only";
      edit.disabled = true;
      review.disabled = true;
    } else {
      review.disabled = !edit.checked;
      if (remember.checked) rememberChoice();
    }
    cancelWork("Editing permission changed.");
    try {
      const state = await post("/permission", {
        editing: edit.checked,
        mode,
        projectId: approvedProject?.id,
      });
      if (!approved || version !== permissionVersion || !sameProject() || stopping || !live())
        return;
      if (state.approved !== true || state.editing !== edit.checked)
        throw new Error("Permission update failed.");
      if (installed) {
        confirmedMode = mode;
        if (updateSavedMode && mode !== "read-only") websiteEditing?.save(assistant, mode);
        websiteEditing?.connected(assistant, mode);
        edit.disabled = false;
        review.disabled = false;
        panel.dataset.state = edit.checked ? "editing" : "connected";
        setStatus(
          mode === "review"
            ? "Connected · review each change"
            : mode === "direct"
              ? "Connected · direct editing"
              : "Connected · read-only",
        );
        help.textContent =
          website && mode !== "read-only"
            ? "Turn off editing to go read-only and forget this choice. Uncheck Remember to keep editing just this time."
            : mode === "review"
              ? "Review each change here. Turn off review to allow direct edits and downloads for this session."
              : mode === "direct"
                ? "Turn off editing to return to read-only access. Your assistant or browser may still ask for permission."
                : "The assistant can inspect this project. Editing is off.";
        return;
      }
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
      if (approved && version === permissionVersion) connectionLost({ status: 403 });
    }
  };
  edit.onchange = () => void changePermission();
  const disconnect = (message: string) => {
    reconnectWanted = reconnecting = false;
    pairing?.controller.abort();
    pairing = undefined;
    approvedProject = undefined;
    reset(message);
    if (browserToken) void post("/revoke").catch(() => {});
    if (installed) browserToken = undefined;
  };
  revoke.onclick = () =>
    disconnect(
      pairing ? "Connection cancelled." : "Access revoked. Ordinary editing remains available.",
    );
  const editorBusy = () =>
    execute.transactionRunning() ||
    execute.diagnosticsRunning() ||
    artifacts.busy() ||
    editor().modellingBusy ||
    !!(proposals.current && ["preview computing", "applying"].includes(proposals.current.state));
  let polling = false;
  const timer = setInterval(async () => {
    if (
      (approvedProject && !sameProject()) ||
      (pairing && (pairing.owner !== editor() || pairing.projectId !== editor().project.id))
    ) {
      disconnect("Approval required · project changed");
      if (installed) {
        reveal();
        help.textContent =
          "The previous project is disconnected. Connect again to approve this project in Pliant Connector.";
      }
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
    if (!approved || polling || pairing) return;
    if (!live()) {
      disconnect("Connection expired. Connect again to resume.");
      return;
    }
    if (installed) {
      const current = scope();
      actions.refresh(current);
      const label = `${assistant} · ${current.projectName}`;
      if (label !== identity.textContent) identity.textContent = label;
    }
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
    const grant = approvedProject;
    try {
      const version = permissionVersion;
      const startedPoll = Date.now();
      const state = await post("/poll", {
        ready: !running && !stopping,
        projectId: grant?.id,
        busy: editorBusy() || (installed && !!running),
        ...(installed ? { projectName: scope().projectName } : {}),
      });
      if (!approved || approvedProject !== grant || !sameProject()) return;
      if (installed && !live()) {
        disconnect("Connection expired. Connect again to resume.");
        return;
      }
      if (installed && state.approved) grantExpiry = startedPoll + 9000;
      if (installed && (state.stopping || stopping)) {
        if (state.stopping === "cancel" || !stopping) {
          stopping = state.stopping === "cancel" ? "cancel" : "wait";
          edit.disabled = review.disabled = true;
          if (stopping === "cancel") cancelWork("Switching connection.");
          setStatus(stopping === "cancel" ? "Stopping current work…" : "Finishing current work…");
          help.textContent =
            "No new actions will start. Approve the next connection in Pliant Connector after this one closes.";
        }
        if (!running && !editorBusy()) disconnect("Disconnected · ready to switch");
        return;
      }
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
          const owner = editor();
          const artifactId = job.args.jobId as string;
          let reviewed = false;
          const libraryKey = installed ? scope().libraryKey : "";
          const current = () =>
            approved &&
            live() &&
            sameProject() &&
            approvedProject === grant &&
            version === permissionVersion &&
            confirmedMode !== "read-only" &&
            scope().libraryKey === libraryKey &&
            owner.modellingRevision === job.args.expectedRevision;
          if (installed) {
            if (
              Date.now() >= job.deadline ||
              version !== permissionVersion ||
              controller.signal.aborted
            )
              return fail("cancelled", "Request expired or permission changed.");
            // Exact retries only return an existing receipt. Both ledgers compare
            // the request before returning and reject mismatches without dispatch.
            const receiptOnly =
              execute.hasTransaction(owner, job) ||
              (["start_save_job", "start_export_job"].includes(job.name) &&
                !!artifacts.lookup(owner, artifactId));
            if (
              !receiptOnly &&
              actionKind(job.name, job.args) === "action" &&
              confirmedMode === "review"
            ) {
              if (
                proposals.current &&
                ["awaiting approval", "approved"].includes(proposals.current.state)
              )
                return fail("busy", "Finish or reject the pending proposal first.");
              if (
                editorBusy() ||
                blocked() ||
                !owner.recoveryReady ||
                (job.name !== "set_enclosure_preview_mode" && status().pending)
              )
                return fail("busy", "Finish the current edit before reviewing a change.");
            }
            const permission = actions.authorize(job, scope(), confirmedMode, receiptOnly);
            if (typeof permission !== "string") return fail(permission.code, permission.message);
            reviewed = permission === "reviewed";
          }
          const capture = async (
            captureJob: AgentJob,
            captureSignal: AbortSignal,
            progress?: (p: ExportProgress) => void,
          ): Promise<ArtifactResult> => {
            if (!viewport) return fail("unavailable", "No desktop renderer.");
            const unavailable = () =>
              !approved ||
              approvedProject !== grant ||
              !sameProject() ||
              blocked() ||
              viewport.blocked();
            return captureJob.name === "capture_enclosure_preview"
              ? captureEnclosure(
                  viewport.renderer,
                  editor,
                  unavailable,
                  captureJob,
                  captureSignal,
                  proposals,
                  () =>
                    approved &&
                    approvedProject === grant &&
                    (installed ? confirmedMode !== "read-only" : edit.checked),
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
            if (
              !blob ||
              !approved ||
              approvedProject !== grant ||
              !sameProject() ||
              controller.signal.aborted
            )
              throw new Error("Capture cancelled or image unavailable.");
            const response = await fetch(
              `${bridge}/preview-image?id=${encodeURIComponent(job.id)}&client=${encodeURIComponent(client)}`,
              {
                method: "POST",
                ...transport,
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
                  (installed && !current()) ||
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
                        installed ? current : undefined,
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
              installed ? current : undefined,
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
            const result = (await execute(job, controller.signal, reviewed)) as {
              ok: boolean;
              value?: unknown;
            };
            if (result.ok && ["scene_summary", "get_capabilities"].includes(job.name))
              Object.assign(result.value as object, {
                enclosurePreview: status(),
                ...(installed
                  ? { editingMode: confirmedMode, actionReview: actions.status() }
                  : {}),
                ...(installed && job.name === "get_capabilities"
                  ? {
                      workflow: {
                        default: "read-only",
                        review:
                          "Stage a proposal or wait for scene_summary.actionReview.state to be approved, then repeat the identical reviewed request once.",
                        direct: "Only for this session",
                        atomicEnclosure: "create_enclosure",
                      },
                    }
                  : {}),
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
            if (installed && (!approved || approvedProject !== grant || !sameProject())) return;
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
      if (approved && approvedProject === grant) connectionLost(error);
    } finally {
      polling = false;
    }
  }, 250);
  window.addEventListener("pagehide", (event) => {
    disconnect("Disconnected");
    // A tab restored from the browser history cache needs a new approval.
    if (event.persisted && installed) return;
    disposed = true;
    clearInterval(timer);
    feedback?.dispose();
  });
  const open = () => {
    reveal();
    dismiss.focus();
    if (installed && !approved && !pairing && !disposed) void beginConnection(true);
  };
  if (website && canRememberPairing()) {
    listenForCodex(
      editor,
      () => !disposed && !approved && !pairing && !blocked(),
      (offer) => {
        reveal();
        void beginConnection(false, offer);
      },
      syncPairing,
    );
  }
  if (installed && !background) open();
  return open;
}
