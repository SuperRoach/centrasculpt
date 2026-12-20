import { type Group, type Ray, Vector3 } from "three";
import { partOwner } from "./assembly";
import { presetFor } from "./component-references";
import type { CorrectionCandidate, CorrectionResult } from "./design-corrections";
import type { DesignIssue } from "./design-issues";
import type { IndependentLayers } from "./independent-layers";
import { type BoardGhost, boardGhost, InspectionOverlay } from "./inspection-overlay";
import type { InspectionReport, InspectionRequest } from "./inspection-samples";
import { ModellingAPI, type ModellingResult } from "./modelling-api";
import type { Vec3 } from "./transform";
import type { XRInspectionPort } from "./xr-visual-inspection";

const modes = {
  probe: "Point probe",
  thickness: "Wall thickness",
  clearance: "Clearance",
  section: "Section",
  issues: "Design issues",
};
type Mode = keyof typeof modes;
type Choice = { id: string; name: string };
type Field = { id: string; label: string; value: string; choices: Choice[]; numeric?: boolean };
type Action = ReturnType<XRInspectionPort["controls"]>["actions"][number];
const mm = (n: number | null) => (n === null ? "unknown" : `${+n.toFixed(3)} mm`);
const xyz = (p: Vec3) => p.map((n) => +n.toFixed(2)).join(", ");
const choice = (id: string | number, name = String(id)) => ({ id: String(id), name });

function unwrap<T>(result: ModellingResult<T>): T {
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

/** Convert a desktop camera or tracked controller ray to the same sculpture millimetres. */
export function inspectionRay(world: Ray, root: Group, scale: number) {
  root.updateWorldMatrix(true, false);
  if (!root.matrixWorld.determinant()) return;
  const ray = world.clone().applyMatrix4(root.matrixWorld.clone().invert());
  ray.origin.multiplyScalar(scale);
  if (ray.direction.lengthSq() && [...ray.direction, ...ray.origin].every(Number.isFinite))
    return ray;
}

function sampleAt(report: InspectionReport, ray: Ray) {
  const radius = report.spacingMM * 0.9;
  let selected = -1,
    nearest = Infinity;
  const point = new Vector3();
  for (const [index, sample] of report.samples.entries()) {
    point.fromArray(sample.pointMM);
    const distance = ray.distanceToPoint(point);
    const depth = point.sub(ray.origin).dot(ray.direction);
    // Prefer the near surface, then the closest point in a patch of co-planar samples.
    const score = depth + distance * 2;
    if (depth >= 0 && distance <= radius && score < nearest) {
      nearest = score;
      selected = index;
    }
  }
  return selected;
}

/** An explicitly opened, transient view. No commands run when a field changes.
 * Only the exact preview shown at this revision may be committed. */
export class VisualInspection {
  private api: ModellingAPI;
  private revision: string;
  private scale: number;
  private overlay: InspectionOverlay;
  private job?: AbortController;
  private closed = false;
  private undoRevision?: string;
  private targets: Choice[] = [];
  private id = "";
  private otherId = "";
  private componentId = "";
  private screw = "";
  private wall = "2.5";
  private gap = "0.2";
  private axis: "x" | "y" | "z" = "y";
  private position = "50";
  private issueIndex = 0;
  private candidateIndex = 0;
  private issues: DesignIssue[] = [];
  private points: (Vec3 | undefined)[] = [];
  private candidates: CorrectionCandidate[] = [];
  private issueWarnings: string[] = [];
  private preview?: CorrectionResult;
  private map?: InspectionReport;
  mode: Mode = "probe";
  status = "";
  detail = "";
  warnings: string[] = [];

  constructor(
    private editor: IndependentLayers,
    private root: Group,
    private changed: () => void,
    private committed: () => void,
  ) {
    this.api = new ModellingAPI(editor);
    this.revision = this.api.revision;
    this.scale = editor.display.precision.millimetresPerUnit;
    this.overlay = new InspectionOverlay(root, this.scale);
    this.refreshTargets();
    this.prompt();
  }

  get busy() {
    return !!this.job;
  }
  get issue() {
    return this.issues[this.issueIndex];
  }
  get staged() {
    return !!this.preview;
  }
  get report() {
    return this.map;
  }
  private get boards() {
    return this.editor.display.components.filter((c) => c.visible && c.hostId === this.id);
  }
  private get fixes() {
    return this.candidates.filter((c) => c.resolved.includes(this.issue?.id));
  }
  private refreshTargets() {
    const stack = this.editor.project.layerStack;
    this.targets = [...stack.layers, ...stack.hierarchy.groups]
      .filter((l) => l.visible)
      .map((l) => choice(l.id, l.name));
    const active =
      this.editor.selectedGroupId ?? partOwner(stack, stack.activeLayerId) ?? stack.activeLayerId;
    if (!this.targets.some((t) => t.id === this.id))
      this.id = this.targets.find((t) => t.id === active)?.id ?? this.targets[0]?.id ?? "";
    this.matchPair();
  }
  private matchPair() {
    const layers = this.editor.project.layerStack.layers;
    const intent = layers.find((l) => l.id === this.id)?.assemblyPart?.enclosure;
    const matches = intent
      ? layers.filter(
          (l) =>
            l.visible &&
            l.assemblyPart?.enclosure?.role !== intent.role &&
            JSON.stringify(l.assemblyPart?.enclosure?.parameters) ===
              JSON.stringify(intent.parameters),
        )
      : [];
    this.otherId =
      matches.length === 1
        ? matches[0].id
        : this.mode === "clearance"
          ? (this.targets.find((t) => t.id !== this.id)?.id ?? "")
          : "";
    this.componentId = this.boards[0]?.id ?? "";
  }
  private prompt() {
    this.status =
      this.mode === "probe"
        ? "Point at the selected object to measure its wall."
        : this.mode === "issues"
          ? "Choose a base, matching lid and attached board."
          : "Run inspection to show samples. Point at a sample to read it.";
    this.detail =
      this.mode === "issues"
        ? "Limits in mm · 0.2 radial gap · 1.5 post wall · 2.5 side wall"
        : "Approximate · small features may be missed.";
  }
  private reset() {
    this.job?.abort();
    this.job = undefined;
    this.overlay.clear();
    this.preview = this.map = undefined;
    this.issues = [];
    this.points = [];
    this.candidates = [];
    this.issueWarnings = [];
    this.issueIndex = this.candidateIndex = 0;
    this.warnings = [];
    this.prompt();
  }
  dispose() {
    this.closed = true;
    this.reset();
    this.undoRevision = undefined;
    this.overlay.dispose();
  }
  sync() {
    // During Apply the editor holds a lease on intermediate, unverified sources.
    if (this.closed || this.editor.modellingBusy || this.revision === this.api.revision) return;
    this.reset();
    this.revision = this.api.revision;
    this.undoRevision = undefined;
    const scale = this.editor.display.precision.millimetresPerUnit;
    if (scale !== this.scale) {
      this.overlay.dispose();
      this.scale = scale;
      this.overlay = new InspectionOverlay(this.root, scale);
    }
    this.refreshTargets();
    this.status = "Model changed. Inspect again.";
    this.changed();
  }

  fields(): Field[] {
    const fields: Field[] = [
      {
        id: "mode",
        label: "Inspect",
        value: this.mode,
        choices: Object.entries(modes).map(([id, name]) => choice(id, name)),
      },
      { id: "id", label: "Object or part", value: this.id, choices: this.targets },
    ];
    const numeric = (id: string, label: string, value: string, values: (string | number)[]) =>
      fields.push({
        id,
        label,
        value,
        numeric: true,
        choices: values.map((v) => choice(v, v === "" ? "Unknown" : String(v))),
      });
    if (this.mode === "issues" || this.mode === "clearance" || this.mode === "section") {
      const options = this.targets.filter((t) => t.id !== this.id);
      fields.push({
        id: "otherId",
        label: this.mode === "issues" ? "Lid" : "Second object",
        value: this.otherId,
        choices: [choice("", this.mode === "section" ? "None" : "Choose…"), ...options],
      });
    }
    if (this.mode === "issues") {
      fields.push({
        id: "componentId",
        label: "Board",
        value: this.componentId,
        choices: this.boards.map((b, i) => choice(b.id, `${i + 1} · ${presetFor(b.preset).name}`)),
      });
      numeric("screw", "Screw diameter (mm)", this.screw, ["", 1.8, 2, 2.5, 3]);
      if (this.issues.length)
        fields.push({
          id: "issue",
          label: "Issue",
          value: this.issue.id,
          choices: this.issues.map((v, i) =>
            choice(v.id, `${i + 1} · ${v.kind.replaceAll("_", " ")}`),
          ),
        });
      if (this.fixes.length)
        fields.push({
          id: "fix",
          label: "Correction",
          value: this.fixes[this.candidateIndex].recipe.candidateId,
          choices: this.fixes.map((c) => choice(c.recipe.candidateId, c.title)),
        });
    }
    if (this.mode === "thickness")
      numeric("wall", "Minimum wall (mm)", this.wall, [0.8, 1, 1.5, 2, 2.5, 3, 4]);
    if (this.mode === "clearance")
      numeric("gap", "Minimum gap (mm)", this.gap, [0, 0.1, 0.2, 0.3, 0.5, 1, 2]);
    if (this.mode === "section") {
      fields.push({
        id: "axis",
        label: "Section axis",
        value: this.axis,
        choices: ["x", "y", "z"].map((a) => choice(a, a.toUpperCase())),
      });
      numeric(
        "position",
        "Position (%)",
        this.position,
        [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100],
      );
    }
    return fields;
  }
  set(id: string, value: string) {
    if (this.closed || this.busy) return;
    this.sync();
    const field = this.fields().find((f) => f.id === id);
    if (!field) return;
    const index = field.choices.findIndex((c) => c.id === value);
    if (index < 0 && !field.numeric) return;
    if (id === "issue" || id === "fix") {
      this.select(id === "issue" ? index : this.issueIndex, id === "fix" ? index : 0);
    } else {
      switch (id) {
        case "mode":
          this.mode = value as Mode;
          this.matchPair();
          break;
        case "id":
          this.id = value;
          this.matchPair();
          break;
        case "otherId":
          this.otherId = value;
          break;
        case "componentId":
          this.componentId = value;
          break;
        case "axis":
          this.axis = value as typeof this.axis;
          break;
        case "position":
          this.position = value;
          break;
        case "screw":
          this.screw = value;
          break;
        case "wall":
          this.wall = value;
          break;
        case "gap":
          this.gap = value;
          break;
      }
      this.reset();
    }
    this.changed();
  }
  private select(index: number, candidate = 0) {
    this.preview = undefined;
    this.warnings = this.issueWarnings;
    this.overlay.clearGhost();
    this.issueIndex = index;
    this.candidateIndex = candidate;
    this.overlay.issues(this.points, index);
    const issue = this.issue;
    this.status = `${index + 1}/${this.issues.length} · ${issue.message}`;
    this.detail = [
      issue.measuredMM !== null && `Measured ${mm(issue.measuredMM)}`,
      issue.requiredMM !== null && `target ${mm(issue.requiredMM)}`,
      `${issue.confidence} confidence`,
      issue.witnessMM ? "sample" : "source centre",
      !this.fixes.length && "No automatic fix",
    ]
      .filter(Boolean)
      .join(" · ");
  }
  controls() {
    const actions: Action[] = this.fields().map((f) => ({
      id: f.id,
      label: f.label,
      disabled: this.busy || f.choices.length < 2,
      detail: f.choices.find((c) => c.id === f.value)?.name ?? (f.value || "None"),
    }));
    if (this.busy) actions.push({ id: "cancel", label: "Cancel" });
    else {
      if (this.mode !== "probe" && !this.preview)
        actions.push({
          id: "scan",
          label: "Run inspection",
          disabled:
            !this.id ||
            (this.mode === "clearance" && !this.otherId) ||
            (this.mode === "issues" && (!this.componentId || !this.otherId)),
        });
      if (this.preview)
        actions.push(
          { id: "apply", label: "Apply correction" },
          { id: "dismiss", label: "Dismiss preview" },
        );
      else if (this.fixes.length) actions.push({ id: "preview", label: "Preview correction" });
      if (this.undoRevision) actions.push({ id: "undo", label: "Undo correction" });
    }
    return { status: this.status, detail: this.detail, actions };
  }
  async activate(id: string) {
    if (this.closed) return;
    const revision = this.revision;
    this.sync();
    if (revision !== this.revision) return;
    const action = this.controls().actions.find((a) => a.id === id);
    if (!action || action.disabled) return;
    const field = this.fields().find((f) => f.id === id);
    if (field) {
      const next =
        (field.choices.findIndex((c) => c.id === field.value) + 1) % field.choices.length;
      return this.set(id, field.choices[next].id);
    }
    switch (id) {
      case "cancel":
        this.reset();
        this.status = "Inspection cancelled.";
        break;
      case "dismiss":
        this.select(this.issueIndex, this.candidateIndex);
        break;
      case "undo":
        if (
          this.undoRevision !== this.api.revision ||
          this.editor.modellingBusy ||
          !this.editor.recoveryReady
        )
          return;
        if (this.editor.undo()) this.finish("Correction undone.");
        break;
      case "scan":
        this.reset();
        return this.run("Inspecting…", (s) => this.scan(s));
      case "preview":
        return this.run("Preparing preview…", (s) => this.correct(false, s));
      case "apply":
        return this.run("Checking correction…", (s) => this.correct(true, s));
    }
    this.changed();
  }

  async point(world: Ray) {
    if (this.closed || this.busy) return;
    this.sync();
    const ray = inspectionRay(world, this.root, this.scale);
    if (!ray) return;
    const originMM = ray.origin.toArray(),
      direction = ray.direction.toArray();
    if (this.mode === "probe") {
      this.reset();
      return this.run("Probing…", async (signal) => {
        const result = unwrap(
          await this.api.analyse(
            { type: "spatial.surface", id: this.id, originMM, direction },
            { expectedRevision: this.revision, signal },
          ),
        );
        if (signal.aborted || result.type !== "spatial.surface") return;
        this.overlay.probe(result);
        this.status = `Wall ${mm(result.wallThicknessMM)} · resolution ${mm(result.effectiveResolutionMM)}`;
        this.detail = `Point (${xyz(result.pointMM)}) mm · normal (${xyz(result.normal)})`;
        this.warnings = result.warnings;
      });
    }
    if (this.map) {
      const index = sampleAt(this.map, ray);
      this.overlay.selectSample(this.map, index);
      if (index < 0) this.detail = "No nearby sample. Aim at a coloured point.";
      else {
        const sample = this.map.samples[index];
        this.detail = `${sample.status}${sample.valueMM === null ? "" : ` · ${mm(sample.valueMM)}`} at (${xyz(sample.pointMM)}) mm`;
      }
    } else if (this.issues.length) {
      const index = this.overlay.pick(originMM, direction);
      if (index !== null) this.select(index);
    }
    this.changed();
  }
  private async run(text: string, task: (signal: AbortSignal) => Promise<void>) {
    const job = new AbortController();
    this.job = job;
    this.status = text;
    this.detail = "";
    this.changed();
    try {
      await task(job.signal);
    } catch (e) {
      if (!job.signal.aborted) {
        this.status = e instanceof Error ? e.message : String(e);
        this.overlay.clearGhost();
        this.preview = undefined;
      }
    } finally {
      if (this.job === job && !this.closed) {
        this.job = undefined;
        this.sync();
        this.changed();
      }
    }
  }
  private async scan(signal: AbortSignal) {
    const { id, otherId, componentId, mode } = this;
    const options = { expectedRevision: this.revision, signal };
    if (mode === "issues") {
      const result = unwrap(
        await this.api.suggestCorrections(
          {
            baseId: id,
            lidId: otherId,
            componentId,
            ...(this.screw !== "" && { screwDiameterMM: Number(this.screw) }),
            clearanceMM: 0.2,
            minPostWallMM: 1.5,
            minWallMM: 2.5,
          },
          options,
        ),
      );
      if (signal.aborted) return;
      this.issues = result.before.issues;
      this.candidates = result.candidates;
      this.warnings = [...result.before.warnings, ...result.rejected.map((r) => r.reason)];
      this.issueWarnings = this.warnings;
      this.points = this.issues.map((i) => {
        if (i.witnessMM) return i.witnessMM;
        const board = boardGhost(this.editor, i.targetId);
        if (board) return new Vector3().setFromMatrixPosition(board.worldMM).toArray();
        const layer = this.editor.project.layerStack.layers.find((l) => l.id === i.targetId);
        return (
          layer && new Vector3(...layer.transform.position).multiplyScalar(this.scale).toArray()
        );
      });
      if (this.issues.length) this.select(0);
      else {
        this.status = "No issues found in the inspected checks.";
        const coverage = result.before.coverage;
        this.detail = [
          !this.screw && "Screw size unknown",
          ...Object.entries(coverage)
            .filter(([, checked]) => !checked)
            .map(([name]) => `${name} unresolved`),
          "Sampling can miss small features",
        ]
          .filter(Boolean)
          .join(" · ");
      }
      return;
    }
    if (mode === "probe") return;
    const number = (raw: string) => (raw.trim() ? Number(raw) : NaN);
    const request: InspectionRequest = {
      type: "visual",
      mode,
      id,
      ...(mode !== "thickness" && otherId && { otherId }),
      ...(mode === "section" && { axis: this.axis, position: number(this.position) / 100 }),
      thresholdMM: mode === "section" ? 0 : number(mode === "thickness" ? this.wall : this.gap),
    };
    const result = unwrap(await this.api.analyse(request, options));
    if (signal.aborted || result.type !== "visual") return;
    this.map = result;
    this.overlay.samples(result);
    this.warnings = result.warnings;
    const summary = result.plane
      ? `${result.plane.axis.toUpperCase()} = ${mm(result.plane.coordinateMM)}`
      : `min ${mm(result.minimumMM)} · ${result.belowCount} below · ${result.unknownCount} unknown`;
    const overlap = result.otherId ? ` · ${result.collisionCount} overlap samples` : "";
    this.status = `${result.samples.length} samples · ${summary}${overlap}`;
    this.detail = `Pitch ${mm(result.spacingMM)} · resolution ${mm(result.effectiveResolutionMM)} · point to read`;
  }
  private async correct(apply: boolean, signal: AbortSignal) {
    const recipe = apply
      ? this.preview?.correction.recipe
      : this.fixes[this.candidateIndex]?.recipe;
    if (!recipe) return;
    const options = { expectedRevision: this.revision, signal };
    if (apply) {
      const result = unwrap(await this.api.applyCorrection(recipe, options));
      if (signal.aborted) return;
      this.finish(
        `Applied · model check · ${result.verification.status.replaceAll("_", " ")}`,
        result,
      );
      return;
    }
    let after: BoardGhost | undefined;
    const result = unwrap(
      await this.api.previewCorrection(recipe, {
        ...options,
        validateDraft: async (draft) => {
          after = boardGhost(draft, this.componentId);
        },
      }),
    );
    if (signal.aborted) return;
    const changed = new Set([...result.changes.modified, ...result.changes.deleted]);
    const before = this.editor.project.layerStack.layers
      .filter((l) => changed.has(l.id))
      .map((l) => this.api.objectMetadata(l.id));
    const count = this.overlay.ghost(
      result,
      before,
      boardGhost(this.editor, this.componentId),
      after,
    );
    if (!count) throw new Error("No visible geometric change to approve.");
    this.preview = result;
    const { correction, verification } = result;
    this.status = `Preview · ${correction.title} · model check · ${verification.status.replaceAll("_", " ")}`;
    this.detail = `Gold → cyan · ${correction.resolved.length} resolved · ${correction.remaining.length} remain · ${correction.introduced.length} new`;
    this.warnings = [
      ...correction.changes,
      ...verification.issues.map((i) => i.message),
      ...verification.warnings,
    ];
  }
  private finish(status: string, applied?: CorrectionResult) {
    this.job = undefined;
    this.reset();
    this.revision = this.api.revision;
    this.undoRevision = applied ? this.revision : undefined;
    this.refreshTargets();
    this.status = status;
    if (applied) {
      this.detail = `${applied.verification.issues.length} issues left · check the STL separately.`;
      this.warnings = [
        ...applied.verification.issues.map((issue) => issue.message),
        ...applied.verification.warnings,
      ];
    }
    this.committed();
    this.changed();
  }
}
