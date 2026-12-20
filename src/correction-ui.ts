import type { ComponentReference } from "./component-references";
import type {
  CorrectionCandidate,
  CorrectionRecipe,
  CorrectionVerification,
} from "./design-corrections";
import type { DesignInspection, DesignIssue } from "./design-issues";
import type { EnclosureControls } from "./enclosure-controls";
import { ModellingAPI } from "./modelling-api";

const mm = (value: number | null) => (value === null ? "unknown" : `${+value.toFixed(3)} mm`);

function finding(issue: DesignIssue) {
  const evidence =
    issue.measuredMM !== null && issue.requiredMM !== null && !/\d\s*mm/.test(issue.message)
      ? ` Measured ${mm(issue.measuredMM)}, target ${mm(issue.requiredMM)}.`
      : "";
  return issue.message + evidence + (issue.confidence === "low" ? " Low confidence." : "");
}

function verification(report: CorrectionVerification) {
  const lines = [`Check · ${report.status.replaceAll("_", " ")}.`];
  if (report.posts) {
    for (const [name, result] of [
      ["Model", report.posts.source],
      ["STL", report.posts.mesh],
    ] as const) {
      if (result)
        lines.push(
          `${name} · minimum radial clearance ${mm(result.minimumRadialClearanceMM)}, post wall ${mm(result.minimumPostWallMM)}. ${result.measuredSections}/${result.expectedSections} sections. ${result.pass === null ? "Inconclusive" : result.pass ? "Pass" : "Below target"}.`,
        );
    }
  }
  return [...lines, ...report.issues.map(finding), ...report.warnings];
}

/** Review only the committed pair. Never infer a screw size or approve the first result. */
export function correctionUI(
  parent: HTMLElement,
  tools: EnclosureControls,
  blocked: () => boolean,
  beforeReview: () => void,
) {
  const panel = document.createElement("details");
  panel.innerHTML = `<summary>Review corrections</summary>
    <p>Check the applied board. Leave the screw diameter blank if unknown.</p>
    <fieldset>
      <label>Screw diameter (mm)<input type="number" step="any"></label>
      <label>Radial clearance (mm)<input type="number" step="any" value="0.2"></label>
      <label>Minimum post wall (mm)<input type="number" step="any" value="1.5"></label>
      <label>Minimum side wall (mm)<input type="number" step="any" value="2.5"></label>
      <button type="button">Inspect and suggest</button>
    </fieldset>`;
  parent.append(panel);
  const [inputs] = panel.querySelectorAll("fieldset");
  const [screw, clearance, postWall, sideWall] = inputs.querySelectorAll("input");
  const [inspect] = panel.querySelectorAll("button");
  const findings = document.createElement("div");
  const choice = document.createElement("label");
  const select = document.createElement("select");
  choice.append("Ranked correction", select);
  const summary = document.createElement("div");
  summary.setAttribute("aria-live", "polite");
  panel.append(findings, choice);
  function button(label: string) {
    const el = document.createElement("button");
    el.type = "button";
    el.textContent = label;
    panel.append(el);
    return el;
  }
  const preview = button("Preview correction");
  const previewSTL = button("Preview with STL");
  panel.append(summary);
  const apply = button("Apply correction");
  const cancel = button("Cancel correction");
  const verify = button("Verify correction");
  const mesh = button("Verify with STL");
  let editor = tools.layers();
  let board: ComponentReference | undefined;
  let review:
    | {
        revision: string;
        candidates: CorrectionCandidate[];
        hasPosts: boolean;
        failedSTL: Map<string, string>;
        staged?: { recipe: CorrectionRecipe; crossCheckSTL: boolean };
        applied?: CorrectionRecipe;
      }
    | undefined;
  let job: AbortController | undefined;

  function show(target: HTMLElement, ...lines: string[]) {
    target.replaceChildren(
      ...lines.filter(Boolean).map((text) => {
        const p = document.createElement("p");
        p.textContent = text;
        return p;
      }),
    );
  }
  function render() {
    inputs.disabled = select.disabled = !!job;
    choice.hidden = preview.hidden = !review?.candidates.length;
    previewSTL.hidden = preview.hidden || !review?.hasPosts;
    preview.disabled = previewSTL.disabled = !!job || !select.value;
    const candidate = review?.candidates[select.selectedIndex - 1];
    const refused = candidate && review?.failedSTL.has(candidate.recipe.candidateId);
    apply.hidden = !!job || (!review?.staged && !refused);
    apply.disabled = !review?.staged;
    cancel.hidden = !!review?.applied || (!review && !job);
    verify.hidden = !review?.applied;
    mesh.hidden = verify.hidden || !review?.hasPosts;
    verify.disabled = mesh.disabled = !!job;
  }
  function clear(message = "") {
    job?.abort();
    job = review = undefined;
    select.replaceChildren();
    findings.replaceChildren();
    summary.textContent = message;
    render();
  }
  function inspection(board: ComponentReference): DesignInspection {
    tools.editPart(board.hostId ?? null);
    const pair = tools.selectedPair;
    if (!pair || pair.base !== board.hostId)
      throw new Error("Select a board on an enclosure base.");
    if (screw.validity.badInput || (screw.value && screw.valueAsNumber <= 0))
      throw new Error("Enter a positive screw diameter in mm or leave it blank.");
    if (!(clearance.valueAsNumber >= 0 && postWall.valueAsNumber > 0 && sideWall.valueAsNumber > 0))
      throw new Error("Enter a clearance of zero or more and positive wall limits in mm.");
    return {
      baseId: pair.base,
      lidId: pair.lid,
      componentId: board.id,
      ...(screw.value !== "" && { screwDiameterMM: screw.valueAsNumber }),
      clearanceMM: clearance.valueAsNumber,
      minPostWallMM: postWall.valueAsNumber,
      minWallMM: sideWall.valueAsNumber,
    };
  }
  async function run(action: "inspect" | "preview" | "previewSTL" | "apply" | "verify" | "mesh") {
    if (!board || blocked() || tools.pending || tools.hasPreview || job) return;
    if (action === "inspect") clear();
    const api = new ModellingAPI(tools.layers());
    if (action !== "inspect" && review?.revision !== api.revision)
      return clear("The scene changed. Inspect again.");
    beforeReview();
    const controller = new AbortController();
    job = controller;
    const options = { expectedRevision: api.revision, signal: controller.signal };
    render();
    summary.textContent =
      action === "mesh" || action === "previewSTL" ? "Checking the STL…" : "Working…";
    try {
      if (action === "inspect") {
        const result = await api.suggestCorrections(inspection(board), options);
        if (controller.signal.aborted) return;
        if (!result.ok) throw new Error(result.error.message);
        const { before, candidates, rejected } = result.value;
        review = {
          revision: result.revision,
          candidates,
          hasPosts: before.minimumPostWallMM !== null,
          failedSTL: new Map(),
        };
        show(
          findings,
          ...before.issues.map(finding),
          ...before.warnings,
          ...rejected.map((r) => r.reason),
        );
        select.replaceChildren(
          new Option("Choose a correction", ""),
          ...candidates.map(
            (candidate, index) => new Option(`${index + 1}. ${candidate.title}`, String(index)),
          ),
        );
        summary.textContent = candidates.length ? "" : "No correction proposed.";
      } else if (action === "verify" || action === "mesh") {
        if (!review?.applied) throw new Error("Apply a reviewed correction first.");
        const result = await api.verifyCorrection(review.applied, {
          ...options,
          crossCheckSTL: action === "mesh",
        });
        if (controller.signal.aborted) return;
        if (!result.ok) throw new Error(result.error.message);
        show(summary, ...verification(result.value));
      } else {
        const recipe =
          action === "apply"
            ? review?.staged?.recipe
            : review?.candidates[select.selectedIndex - 1]?.recipe;
        if (!review || !recipe) throw new Error("Choose and preview a correction first.");
        const crossCheckSTL =
          action === "previewSTL" || (action === "apply" && !!review.staged?.crossCheckSTL);
        const result =
          action === "apply"
            ? await api.applyCorrection(recipe, { ...options, crossCheckSTL })
            : await api.previewCorrection(recipe, { ...options, crossCheckSTL });
        if (controller.signal.aborted) return;
        if (!result.ok) throw new Error(result.error.message);
        const { correction, verification: check } = result.value;
        if (action === "apply") {
          review = {
            ...review,
            revision: result.revision,
            candidates: [],
            staged: undefined,
            applied: recipe,
          };
          findings.replaceChildren();
        } else {
          // A model-only retry must not override a failed STL check on this candidate.
          const id = recipe.candidateId;
          if (crossCheckSTL) {
            const evidence = check.posts?.mesh;
            const passes =
              recipe.input.screwDiameterMM === undefined ? evidence?.wallPass : evidence?.pass;
            if (check.status === "mesh_mismatch" || passes === false)
              review.failedSTL.set(
                id,
                "STL mismatch. Post fit falls below target. Choose another correction.",
              );
            else if (
              !passes ||
              !evidence?.expectedSections ||
              evidence.measuredSections !== evidence.expectedSections
            )
              review.failedSTL.set(
                id,
                "STL evidence is incomplete. Check the screw size and post sections before retrying.",
              );
            else review.failedSTL.delete(id);
          }
          review.staged = review.failedSTL.has(id) ? undefined : { recipe, crossCheckSTL };
        }
        show(
          summary,
          action === "apply" ? "Correction applied. One Undo restores the model." : "Preview only.",
          ...correction.changes,
          review.failedSTL.get(recipe.candidateId) ?? "",
          `${correction.resolved.length} resolved, ${correction.introduced.length} new. Confidence · ${correction.confidence}.`,
          ...verification(check),
        );
      }
      if (review?.revision !== api.revision) clear("The scene changed. Inspect again.");
    } catch (error) {
      if (!controller.signal.aborted) {
        const message = error instanceof Error ? error.message : String(error);
        if (review?.applied && review.revision === api.revision) summary.textContent = message;
        else clear(message);
      }
    } finally {
      if (job === controller) job = undefined;
      render();
    }
  }
  inspect.onclick = () => run("inspect");
  preview.onclick = () => run("preview");
  previewSTL.onclick = () => run("previewSTL");
  apply.onclick = () => run("apply");
  cancel.onclick = () => clear();
  verify.onclick = () => run("verify");
  mesh.onclick = () => run("mesh");
  select.onchange = () => {
    if (review) review.staged = undefined;
    const selected = review?.candidates[select.selectedIndex - 1];
    summary.textContent = (selected && review?.failedSTL.get(selected.recipe.candidateId)) || "";
    render();
  };
  inputs.oninput = () => clear();
  clear();
  return {
    clear,
    get evaluating() {
      return !!job;
    },
    sync(record: ComponentReference | undefined, visible: boolean) {
      panel.hidden = !record;
      if (
        editor !== tools.layers() ||
        board?.id !== record?.id ||
        board?.hostId !== record?.hostId
      ) {
        editor = tools.layers();
        clear();
        screw.value = "";
        panel.open = false;
      }
      board = record;
      if (!record || !(review || job || panel.open)) return;
      const busy = tools.pending || tools.hasPreview || blocked();
      inspect.disabled = busy;
      if ((job || review) && (!visible || !panel.open || busy)) clear();
      else if (!job && review && review.revision !== tools.layers().modellingRevision)
        clear("The scene changed. Inspect again.");
    },
  };
}
