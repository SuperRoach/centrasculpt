import { BoxGeometry, type BufferGeometry, CylinderGeometry, Group, Vector3 } from "three";
import { partOwner } from "./assembly";
import { previewAssembly } from "./assembly-tools";
import type { OpeningEnvelope, OpeningPiece, Plunger } from "./component-openings";
import { type FeatureDefinition, featurePlan, featureWorldPose } from "./enclosure-features";
import {
  disposeGhost,
  type EnclosureView,
  ghost,
  SolidPreview,
  styleGhost,
} from "./enclosure-preview";
import { DEFAULT_ENCLOSURE, type EnclosureParameters, enclosurePlan } from "./enclosure-recipe";
import type { IndependentLayers } from "./independent-layers";
import type { LayerStack } from "./layers";
import { convertSource, ModellingAPI } from "./modelling-api";
import {
  type PrimitiveSource,
  primitiveGeometry,
  roundedBoxGeometry,
} from "./parametric-primitive";
import { transformMatrix } from "./transform";
import type { XRControllerState } from "./xr-input";
import type { MenuButton, MenuContent } from "./xr-menu-model";
import { xrNumberPad } from "./xr-number-pad";

type ComponentPreview = { owner: symbol; envelope?: OpeningEnvelope; plunger?: Plunger };

export const ENCLOSURE_FIELDS = {
  innerWidthMm: "Inside width",
  innerDepthMm: "Inside depth",
  innerHeightMm: "Inside height",
  wallThicknessMm: "Wall thickness",
  floorThicknessMm: "Floor thickness",
  cornerRadiusMm: "Outer corner radius",
  clearanceMm: "Lid clearance per side",
  lipDepthMm: "Lip depth",
  thicknessMm: "Lid plate thickness",
} as const;
export type EnclosureField = keyof typeof ENCLOSURE_FIELDS;
/** Shared staged workflow: provisional shaded sources and review, then one command transaction. */
export class EnclosureControls {
  open = false;
  parameters = structuredClone(DEFAULT_ENCLOSURE);
  feedback = "Set the size, preview your changes, then apply. All sizes are in mm.";
  pending = false;
  updatingView = false;
  private project?: object;
  private abort?: AbortController;
  private controllerOwner = "";
  private field: EnclosureField | "" = "";
  private entry = "";
  private pair?: { base: string; lid: string };
  private lastCommitted?: EnclosureParameters;
  private staged?: {
    revision: string;
    parameters: EnclosureParameters;
    editor: IndependentLayers;
    pair?: { base: string; lid: string };
  };
  private featureStage?: {
    revision: string;
    editor: IndependentLayers;
    pair: { base: string; lid: string };
    definition?: FeatureDefinition;
    attachmentId?: string;
    accessory?: ComponentPreview;
  };
  get featureReady() {
    this.sync();
    return !!this.featureStage && this.featureStage.revision === this.layers().modellingRevision;
  }
  ownsFeature(owner: symbol) {
    return this.featureReady && this.featureStage?.accessory?.owner === owner;
  }
  get componentFeatureReady() {
    return this.featureReady && !!this.featureStage?.accessory;
  }
  get selectedPair() {
    this.sync();
    return this.pair;
  }
  get attachments() {
    if (!this.pair) return [];
    return new ModellingAPI(this.layers()).enclosure.features(this.pair.base, this.pair.lid);
  }
  readonly preview = new Group();
  constructor(
    readonly layers: () => IndependentLayers,
    private readonly changed: () => void = () => {},
  ) {
    this.preview.name = "Enclosure staged source preview";
    this.preview.userData.previewOnly = true;
  }
  get ready() {
    this.sync();
    return (
      (!!this.staged && this.staged.revision === this.layers().modellingRevision) ||
      (!!this.featureStage && this.featureStage.revision === this.layers().modellingRevision)
    );
  }
  get mode() {
    return this.pair ? "Update" : "Create";
  }
  value(key: EnclosureField): number {
    return key in this.parameters.lid
      ? this.parameters.lid[
          key as keyof Omit<EnclosureParameters["lid"], "type" | "retentionBumps">
        ]
      : this.parameters[key as keyof Omit<EnclosureParameters, "units" | "name" | "lid">];
  }
  set(key: EnclosureField, value: number, live = false) {
    if (this.pending) return;
    if (!Object.hasOwn(ENCLOSURE_FIELDS, key) || !Number.isFinite(value))
      throw new Error("Enter a finite dimension.");
    if (key in this.parameters.lid) Object.assign(this.parameters.lid, { [key]: value });
    else Object.assign(this.parameters, { [key]: value });
    if (!live) this.clearStage();
  }
  setLidType(type: EnclosureParameters["lid"]["type"], live = false) {
    if (this.pending || this.parameters.lid.type === type) return;
    this.parameters = {
      ...this.parameters,
      cornerRadiusMm: type === "slide-on" ? 0 : this.parameters.cornerRadiusMm,
      lid: {
        ...this.parameters.lid,
        type,
        retentionBumps: type === "slide-on" && this.parameters.lid.retentionBumps,
        clearanceMm: type === "slide-on" ? 0.15 : DEFAULT_ENCLOSURE.lid.clearanceMm,
      },
    };
    if (!live) this.clearStage();
  }
  setRetentionBumps(enabled: boolean, live = false) {
    if (this.pending || this.parameters.lid.type !== "slide-on") return;
    this.parameters.lid.retentionBumps = enabled;
    if (!live) this.clearStage();
  }
  sync() {
    const p = this.layers().project;
    if (this.project && p !== this.project) {
      this.cancel();
      this.pair = undefined;
      this.parameters = structuredClone(DEFAULT_ENCLOSURE);
    }
    this.project = p;
    // Follow history and applied proposals without replacing a user's unsaved dimensions.
    if (this.pair && !this.pending && !this.hasPreview) {
      const base = p.layerStack.layers.find((l) => l.id === this.pair?.base);
      const current = base?.assemblyPart?.enclosure?.parameters;
      if (current && current !== this.lastCommitted) {
        if (
          this.lastCommitted &&
          JSON.stringify(this.parameters) === JSON.stringify(this.lastCommitted)
        )
          this.parameters = structuredClone(current);
        this.lastCommitted = current;
      }
    }
    if (
      (this.live &&
        (this.live.editor !== this.layers() ||
          this.live.revision !== this.layers().modellingRevision)) ||
      (this.staged && this.staged.revision !== this.layers().modellingRevision) ||
      (this.featureStage && this.featureStage.revision !== this.layers().modellingRevision)
    )
      this.clearStage();
  }
  private clearStage() {
    this.staged = undefined;
    this.featureStage = undefined;
    this.stopLive();
    disposeGhost(this.preview);
    this.preview.visible = true;
  }
  private drawPlan(
    plan: ReturnType<typeof enclosurePlan>,
    features: readonly { definition: FeatureDefinition }[],
  ) {
    const editor = this.layers(),
      pair = this.pair,
      parameters = plan.parameters;
    const mm = editor.display.precision.millimetresPerUnit;
    // Preview sources are unpickable presentation meshes, never members of a part or export input.
    const previous = pair
      ? enclosurePlan(editor.project.layerStack.get(pair.base).assemblyPart!.enclosure!.parameters)
      : undefined;
    for (const [role, def] of Object.entries(plan.sources)) {
      if (!def) continue;
      const x = ("x" in def ? def.x : 0) ?? 0;
      const z = ("z" in def ? def.z : 0) ?? 0;
      // Show only the useful length of through-cutters, without the Boolean overshoot.
      let source = def.source,
        y = def.y;
      if (source.kind === "box") {
        if (role === "cavity") {
          source = { ...source, height: parameters.innerHeightMm };
          y = parameters.floorThicknessMm / 2;
        } else if (
          (role === "lipCavity" || role === "lip") &&
          parameters.lid.type === "friction-fit"
        ) {
          source = { ...source, height: parameters.lid.lipDepthMm };
          y = (parameters.innerHeightMm + parameters.floorThicknessMm - source.height) / 2;
        }
      }
      const mesh = ghost(
        // primitiveGeometry validates model units. Restore mm for the
        // shared preview transform after generating a tapered lid or rail.
        source.kind === "box"
          ? roundedBoxGeometry(source)
          : primitiveGeometry(convertSource(source, 1 / mm)).scale(mm, mm, mm),
        role === "cavity" || role === "lipCavity" || role === "railSlot" ? 0xffa351 : 0x55d5bd,
        source.kind === "box" ? source.cornerRadius : 0,
      );
      mesh.scale.setScalar(1 / mm);
      mesh.position.set(x / mm, y / mm, z / mm);
      if (pair && previous) {
        const basePart = role === "base" || role === "cavity" || role === "railSlot";
        const root = editor.project.layerStack.get(basePart ? pair.base : pair.lid).transform;
        const offset = y - (basePart ? 0 : previous.sources.lid.y);
        const offsetZ = z - (basePart ? 0 : (previous.sources.lid.z ?? 0));
        mesh.position.copy(
          new Vector3(x / mm, offset / mm, offsetZ / mm).applyMatrix4(transformMatrix(root)),
        );
        mesh.rotation.set(...root.rotation, "XYZ");
        mesh.scale.set(...(root.scale.map((v) => v / mm) as [number, number, number]));
      }
      if (role === "base") {
        mesh.userData.localDimensions = plan.outerDimensionsMm;
        mesh.userData.sizeMm = plan.outerDimensionsMm.map(
          (v, i) => v * mesh.scale.getComponent(i) * mm,
        );
      }
      mesh.name = role;
      mesh.raycast = () => {};
      this.preview.add(mesh);
    }
    if (pair)
      for (const feature of features)
        this.featureOutlines(feature.definition, parameters, editor, pair.base);
    styleGhost(this.preview, this.view);
    (editor.group.parent ?? editor.group).add(this.preview);
  }
  view: EnclosureView = "Solid";
  private live?: {
    editor: IndependentLayers;
    revision: string;
    abort: AbortController;
    timer?: ReturnType<typeof setTimeout>;
    feature: boolean;
    xr: boolean;
    solid?: SolidPreview;
  };
  get desktopLive() {
    return !!this.live && !this.live.xr;
  }
  get liveKind() {
    return this.live ? (this.live.feature ? "feature" : "housing") : undefined;
  }
  get hasPreview() {
    return !!this.preview.parent || !!this.live;
  }
  private stopLive() {
    const job = this.live;
    this.live = undefined;
    if (!job) return;
    clearTimeout(job.timer);
    job.abort.abort();
    job.solid?.dispose();
    this.preview.visible = true;
  }
  setView(view: EnclosureView) {
    this.view = view;
    styleGhost(this.preview, view);
    const solid = this.live?.solid?.group;
    if (solid?.parent) {
      solid.visible = view === "Solid";
      this.preview.visible = !solid.visible;
    }
  }
  /** Isolate only during the desktop draw. No changes to saved visibility or picking. */
  renderDesktop(draw: () => void, grid?: { visible: boolean }) {
    const live = this.live;
    if (
      (!live && !this.staged) ||
      (this.pair && this.view === "X-ray") ||
      (live?.feature && (this.view !== "Solid" || !live.solid?.group.parent)) ||
      !this.preview.parent
    )
      return draw();
    const { group, composite } = this.layers();
    const gridVisible = grid?.visible;
    const visible = group.visible,
      combined = composite.group.visible;
    try {
      if (grid) grid.visible = false;
      group.visible = composite.group.visible = false;
      draw();
    } finally {
      if (grid) grid.visible = !!gridVisible;
      group.visible = visible;
      composite.group.visible = combined;
    }
  }
  invalidPreview(message: string, feature = false) {
    if (this.pending) return;
    const retain = this.live?.feature === feature && !!this.preview.parent;
    if (retain) {
      this.staged = this.featureStage = undefined;
      this.stopLive();
      this.live = {
        editor: this.layers(),
        revision: this.layers().modellingRevision,
        abort: new AbortController(),
        feature,
        xr: false,
      };
    } else this.clearStage();
    this.feedback = message + (retain ? " Showing the last valid outline." : "");
  }
  requestPreview(feature?: { definition: FeatureDefinition; attachmentId?: string }, xr = false) {
    if (this.pending) return;
    this.sync();
    const editor = this.layers(),
      revision = editor.modellingRevision,
      pair = this.pair;
    const parameters = structuredClone(this.parameters);
    try {
      const plan =
        feature && pair
          ? enclosurePlan(
              editor.project.layerStack.get(pair.base).assemblyPart!.enclosure!.parameters,
            )
          : enclosurePlan(parameters);
      if (feature) {
        if (!pair) throw new Error("Select an enclosure first.");
        featurePlan(plan.parameters, feature.definition);
      }
      const features = feature ? [] : this.attachments;
      for (const f of features) featurePlan(plan.parameters, f.definition);
      this.clearStage();
      if (feature && pair) {
        this.featureOutlines(feature.definition, plan.parameters, editor, pair.base);
        styleGhost(this.preview, this.view);
        (editor.group.parent ?? editor.group).add(this.preview);
      } else this.drawPlan(plan, features);
    } catch (error) {
      this.invalidPreview(error instanceof Error ? error.message : String(error), !!feature);
      return;
    }
    const job: NonNullable<typeof this.live> = {
      editor,
      revision,
      abort: new AbortController(),
      feature: !!feature,
      xr,
    };
    this.live = job;
    const current = () =>
      this.live === job &&
      editor === this.layers() &&
      revision === editor.modellingRevision &&
      !job.abort.signal.aborted;
    this.feedback = "Draft · Checking dimensions…";
    job.timer = setTimeout(async () => {
      if (!current()) return;
      let draft: LayerStack | undefined,
        stagingBytes = 0;
      try {
        const api = new ModellingAPI(editor);
        if (!feature) this.preflight();
        const options = {
          expectedRevision: revision,
          dryRun: true,
          signal: job.abort.signal,
          inspectDraft: (stack: LayerStack, bytes: number) => {
            stagingBytes = bytes;
            draft = stack;
          },
        };
        const result =
          feature && pair
            ? await api.enclosure.setFeature(
                pair.base,
                pair.lid,
                feature.definition,
                options,
                feature.attachmentId,
              )
            : pair
              ? await api.enclosure.update(pair.base, pair.lid, parameters, options)
              : await api.enclosure.create(parameters, options);
        if (!current()) return;
        if (!result.ok) throw new Error(result.error.message);
        if (feature && pair) this.featureStage = { editor, revision, pair, ...feature };
        else this.staged = { editor, revision, pair, parameters };
        const ready = feature
          ? "Ready to save feature."
          : pair
            ? "Ready to apply changes."
            : "Ready to create enclosure.";
        this.feedback = ready;
        this.changed();
        if (!draft || xr || !current()) return;
        const solid = new SolidPreview(editor, current);
        job.solid = solid;
        try {
          const { base, lid } = result.value.partIds;
          const spacing = await solid.build(draft, [base, lid], stagingBytes);
          if (!current()) return;
          (editor.group.parent ?? editor.group).add(solid.group);
          this.setView(this.view);
          this.feedback =
            ready +
            " Solid preview samples up to " +
            spacing.toFixed(2) +
            " mm apart. Check fine gaps in Fit.";
        } catch {
          solid.dispose();
          if (current())
            this.feedback = ready + " Showing outlines only. Review fit after applying.";
        }
      } catch (error) {
        if (current()) this.feedback = error instanceof Error ? error.message : String(error);
      } finally {
        if (current()) this.changed();
      }
    }, 300);
  }
  cancel() {
    if (this.hasPreview || this.pending)
      this.feedback = "Preview cancelled. Applied changes can be undone.";
    this.abort?.abort();
    this.clearStage();
    this.field = "";
  }
  newRecipe() {
    this.cancel();
    this.pair = undefined;
    this.parameters = structuredClone(DEFAULT_ENCLOSURE);
  }
  openRoot(): void {
    this.open = true;
    this.field = this.entry = "";
    this.openSelected();
  }
  openSelected(followSelection = false) {
    this.sync();
    if (
      this.pending ||
      (!followSelection && this.pair) ||
      this.staged ||
      this.featureStage ||
      this.live
    )
      return;
    const stack = this.layers().project.layerStack,
      root = partOwner(stack, stack.activeLayerId);
    if (
      root &&
      root !== this.pair?.base &&
      root !== this.pair?.lid &&
      stack.get(root).assemblyPart?.enclosure
    ) {
      try {
        this.editSelected();
      } catch (e) {
        this.feedback = e instanceof Error ? e.message : String(e);
      }
    }
  }
  editSelected() {
    const stack = this.layers().project.layerStack;
    this.editPart(partOwner(stack, stack.activeLayerId));
  }
  editPart(root: string | null) {
    this.sync();
    const l = this.layers(),
      stack = l.project.layerStack;
    const intent = root ? stack.get(root).assemblyPart?.enclosure : undefined;
    if (!root || !intent) throw new Error("Select an enclosure Base or Lid first.");
    const others = stack.layers.filter(
      (n) =>
        n.id !== root &&
        n.assemblyPart?.enclosure?.role !== intent.role &&
        JSON.stringify(n.assemblyPart?.enclosure?.parameters) === JSON.stringify(intent.parameters),
    );
    if (others.length !== 1)
      throw new Error(
        "Select a matching base and lid. More than one matching pair was found, or a part is missing.",
      );
    const pair =
      intent.role === "base"
        ? { base: root, lid: others[0].id }
        : { base: others[0].id, lid: root };
    new ModellingAPI(l).enclosure.inspect(pair.base, pair.lid);
    this.pair = pair;
    this.lastCommitted = intent.parameters;
    this.parameters = structuredClone(intent.parameters);
    this.clearStage();
    this.feedback = "Editing this enclosure. Review the preview before applying changes.";
  }
  preflight() {
    return new ModellingAPI(this.layers()).enclosure.preflight(
      this.pair ? undefined : this.parameters,
    );
  }
  async stage() {
    if (this.pending) return;
    this.sync();
    this.clearStage();
    const editor = this.layers(),
      api = new ModellingAPI(editor),
      revision = api.revision,
      parameters = structuredClone(this.parameters),
      pair = this.pair ? { ...this.pair } : undefined;
    this.pending = true;
    this.abort = new AbortController();
    this.feedback = "Preparing preview…";
    try {
      this.preflight();
      const options = { expectedRevision: revision, dryRun: true, signal: this.abort.signal };
      const result = pair
        ? await api.enclosure.update(pair.base, pair.lid, parameters, options)
        : await api.enclosure.create(parameters, options);
      if (!result.ok) throw new Error(result.error.message);
      if (this.abort.signal.aborted || this.layers() !== editor || api.revision !== revision)
        throw new Error("Preview cancelled or scene changed.");
      this.staged = { revision, parameters, editor, pair };
      const plan = result.value.plan;
      this.drawPlan(plan, result.value.features);
      this.feedback = `Preview: ${plan.outerDimensionsMm.join(" × ")} mm outside. Inside ${parameters.innerWidthMm} wide × ${parameters.innerDepthMm} deep × ${parameters.innerHeightMm} high. Lid gap ${parameters.lid.clearanceMm} mm per side. The coloured lines show the new size. Choose ${pair ? "Apply changes" : "Create enclosure"} to keep it.`;
    } catch (e) {
      this.clearStage();
      if (this.layers() === editor) this.feedback = e instanceof Error ? e.message : String(e);
    } finally {
      this.pending = false;
      this.changed();
    }
  }
  private featureOutlines(
    definition: FeatureDefinition,
    p: EnclosureParameters,
    editor: IndependentLayers,
    base: string,
  ) {
    for (const def of featurePlan(p, definition)) {
      this.outline(def, editor, base, def.operation === "difference" ? 0xffbd70 : 0x70d5ba);
    }
  }
  private outline(
    def: OpeningPiece,
    editor: IndependentLayers,
    base: string,
    colour: number,
    geometry?: BufferGeometry,
  ) {
    const mm = editor.display.precision.millimetresPerUnit;
    if (!geometry) {
      const source = Object.fromEntries(
        Object.entries(def.source).map(([key, value]) => [
          key,
          typeof value === "number" ? value / mm : value,
        ]),
      ) as PrimitiveSource;
      geometry = primitiveGeometry(source, 32);
    }
    const mesh = ghost(geometry, colour);
    const pose = featureWorldPose(def, editor.project.layerStack.get(base).transform, mm);
    mesh.position.set(...(pose.position.map((v) => v / mm) as [number, number, number]));
    mesh.rotation.set(...pose.rotation, "XYZ");
    mesh.scale.fromArray(pose.scale);
    mesh.raycast = () => {};
    this.preview.add(mesh);
  }
  async saveFeature(definition: FeatureDefinition, attachmentId?: string) {
    if (this.pending) return;
    // The recipe validates the geometry and publishes one atomic batch.
    await this.stageFeature(definition, attachmentId, true);
  }
  async stageFeature(
    definition?: FeatureDefinition,
    attachmentId?: string,
    apply = false,
    accessory?: ComponentPreview,
  ) {
    if (this.pending) return;
    this.sync();
    this.clearStage();
    if (!this.pair) throw new Error("Edit an existing enclosure first.");
    const editor = this.layers(),
      api = new ModellingAPI(editor),
      pair = { ...this.pair },
      revision = api.revision;
    if (apply && definition) {
      this.featureStage = {
        revision,
        editor,
        pair,
        definition: structuredClone(definition),
        attachmentId,
        accessory,
      };
      await this.confirm();
      return;
    }
    this.pending = true;
    this.abort = new AbortController();
    this.feedback = "Preparing attachment preview…";
    try {
      const options = { expectedRevision: revision, dryRun: true, signal: this.abort.signal };
      const result = definition
        ? await api.enclosure.setFeature(
            pair.base,
            pair.lid,
            definition,
            options,
            attachmentId,
            accessory?.plunger,
          )
        : await api.enclosure.removeFeature(pair.base, pair.lid, attachmentId ?? "", options);
      if (!result.ok) throw new Error(result.error.message);
      if (this.abort.signal.aborted || this.layers() !== editor || api.revision !== revision)
        throw new Error("Preview cancelled or scene changed.");
      this.featureStage = {
        revision,
        editor,
        pair,
        definition: definition ? structuredClone(definition) : undefined,
        attachmentId,
        accessory,
      };
      if (definition) {
        const p = api.enclosure.inspect(pair.base, pair.lid).parameters;
        this.featureOutlines(definition, p, editor, pair.base);
        if (accessory?.envelope) {
          // The measured sweep is a display overlay. Thin faces need no printable source budget.
          const source = accessory.envelope.source;
          const geometry =
            source.kind === "box"
              ? new BoxGeometry(source.width, source.height, source.depth)
              : new CylinderGeometry(source.diameter / 2, source.diameter / 2, source.height, 32);
          const unit = 1 / editor.display.precision.millimetresPerUnit;
          this.outline(
            accessory.envelope,
            editor,
            pair.base,
            0x74dbff,
            geometry.scale(unit, unit, unit),
          );
          for (const piece of accessory.plunger?.pieces ?? [])
            this.outline(piece, editor, pair.base, 0xc4a4ff);
          if (accessory.plunger?.retainer)
            this.outline(accessory.plunger.retainer[0], editor, pair.base, 0xff95c4);
        }
        styleGhost(this.preview, this.view);
        (editor.group.parent ?? editor.group).add(this.preview);
      }
      this.feedback = definition
        ? `Showing ${attachmentId ? editor.project.layerStack.get(attachmentId).name : definition.name} on the enclosure. Save the feature to keep it.`
        : "Remove this feature and its generated sources?";
    } catch (e) {
      this.clearStage();
      this.feedback = e instanceof Error ? e.message : String(e);
    } finally {
      this.pending = false;
      this.changed();
    }
  }
  async confirm(owner?: symbol) {
    if (this.pending || !this.ready || this.featureStage?.accessory?.owner !== owner) return;
    if (this.featureStage) {
      const staged = this.featureStage;
      this.clearStage();
      this.pending = true;
      this.abort = new AbortController();
      try {
        const api = new ModellingAPI(staged.editor),
          options = { expectedRevision: staged.revision, signal: this.abort.signal };
        const result = staged.definition
          ? await api.enclosure.setFeature(
              staged.pair.base,
              staged.pair.lid,
              staged.definition,
              options,
              staged.attachmentId,
              staged.accessory?.plunger,
            )
          : await api.enclosure.removeFeature(
              staged.pair.base,
              staged.pair.lid,
              staged.attachmentId ?? "",
              options,
            );
        if (!result.ok) throw new Error(result.error.message);
        this.feedback = "Attachment applied. One Undo restores the previous model.";
        // Component openings can add three independent printable results. Their
        // commit is complete here and an evaluated assembly is a separate view.
        if (!staged.accessory || (!staged.attachmentId && !staged.accessory.envelope)) {
          try {
            await previewAssembly(staged.editor, this.abort.signal);
          } catch (e) {
            this.feedback += ` Assembly preview unavailable: ${e instanceof Error ? e.message : String(e)}`;
          }
        }
      } catch (e) {
        this.feedback = e instanceof Error ? e.message : String(e);
      } finally {
        this.pending = false;
        this.changed();
      }
      return;
    }
    const staged = this.staged!;
    this.clearStage();
    const api = new ModellingAPI(staged.editor);
    this.pending = true;
    this.abort = new AbortController();
    this.feedback = "Applying changes…";
    try {
      const options = { expectedRevision: staged.revision, signal: this.abort.signal };
      const result = staged.pair
        ? await api.enclosure.update(staged.pair.base, staged.pair.lid, staged.parameters, options)
        : await api.enclosure.create(staged.parameters, options);
      if (!result.ok) throw new Error(result.error.message);
      if (this.layers() !== staged.editor) return;
      this.pair = result.value.partIds;
      this.lastCommitted = staged.editor.project.layerStack.get(
        this.pair.base,
      ).assemblyPart?.enclosure?.parameters;
      this.updatingView = true;
      this.feedback = "Changes applied. Updating the view…";
      try {
        await previewAssembly(staged.editor, this.abort.signal);
        if (this.layers() !== staged.editor) return;
        this.feedback =
          "Enclosure updated. You can move the base and lid separately, or undo this change.";
      } catch (e) {
        if (this.layers() !== staged.editor) return;
        this.feedback = this.abort.signal.aborted
          ? "Changes applied. View update stopped. Undo restores the previous model."
          : `Changes applied. You can undo them. Could not update the view: ${e instanceof Error ? e.message : e}`;
      } finally {
        this.updatingView = false;
      }
    } catch (e) {
      if (this.layers() === staged.editor)
        this.feedback = e instanceof Error ? e.message : String(e);
    } finally {
      this.pending = false;
      this.changed();
    }
  }
  activate(id: string): boolean {
    if (!id.startsWith("enclosure:")) return false;
    const a = id.slice(10);
    if (a === "cancel") {
      this.cancel();
      return true;
    }
    if (this.pending) return true;
    try {
      if (a === "open") {
        this.openRoot();
      } else if (a === "home") {
        this.open = false;
      } else if (a === "new") this.newRecipe();
      else if (a === "edit") this.editSelected();
      else if (a === "lid-style")
        this.setLidType(this.parameters.lid.type === "slide-on" ? "friction-fit" : "slide-on");
      else if (a === "retention-bumps") this.setRetentionBumps(!this.parameters.lid.retentionBumps);
      else if (a === "stage") void this.stage();
      else if (a === "confirm") void this.confirm();
      else if (a.startsWith("field:")) {
        this.field = a.slice(6) as EnclosureField;
        this.feedback = "";
        this.entry = "";
      } else if (a.startsWith("key:"))
        this.entry =
          a === "key:back" ? this.entry.slice(0, -1) : (this.entry + a.slice(4)).slice(0, 16);
      else if (a === "apply") {
        if (!this.entry || !this.field) throw new Error("Enter a dimension.");
        this.set(this.field, Number(this.entry));
        this.field = "";
      } else if (a === "cancel-field") this.field = "";
      if (["apply", "lid-style", "retention-bumps", "new"].includes(a))
        this.requestPreview(undefined, true);
    } catch (e) {
      this.feedback = e instanceof Error ? e.message : String(e);
    }
    this.changed();
    return true;
  }
  observeController(tool: XRControllerState | undefined): void {
    // A staged review can outlive its panel when navigating between Build tools.
    if (!this.open && !this.hasPreview && !this.pending) return;
    const current =
      tool?.connected && tool.tracked && tool.role === "tool"
        ? `${tool.connectionId}:${tool.handedness}`
        : "";
    if (!current || (this.controllerOwner && current !== this.controllerOwner)) {
      if (this.live || this.staged || this.featureStage || this.pending) {
        this.cancel();
        this.feedback = "Controller changed or tracking lost. Preview your changes again.";
        this.changed();
      }
    }
    this.controllerOwner = current;
  }
  content(back?: MenuButton): MenuContent {
    this.sync();
    const buttons: MenuContent["buttons"] = [];
    const add = (id: string, label: string, i: number, disabled = false, detail?: string): void => {
      buttons.push({
        id: `enclosure:${id}`,
        label,
        detail,
        disabled,
        disabledReason: !disabled
          ? undefined
          : this.pending
            ? "Wait for the preview to finish"
            : id === "cancel"
              ? "No preview to cancel"
              : "Preview changes first",
        rect: { x: 40 + (i % 2) * 548, y: 244 + Math.floor(i / 2) * 98, width: 524, height: 88 },
      });
    };
    if (this.field) {
      return xrNumberPad(
        "enclosure",
        "ENCLOSURE",
        `${ENCLOSURE_FIELDS[this.field]} · mm`,
        this.entry,
        this.feedback,
        this.pending,
      );
    }
    if (back) buttons.push(back);
    else add("home", "‹ Primitives", 0);
    add("new", "New enclosure", 1, this.pending);
    const sliding = this.parameters.lid.type === "slide-on";
    Object.entries(ENCLOSURE_FIELDS).forEach(([k, label], i) => {
      if (sliding && (k === "cornerRadiusMm" || k === "lipDepthMm")) return;
      add(`field:${k}`, label, i + 2, this.pending, `${this.value(k as EnclosureField)} mm`);
    });
    add("edit", "Edit selected enclosure", back ? 0 : 11, this.pending);
    add("stage", "Preview changes", 12, this.pending);
    add(
      "confirm",
      this.pair ? "Apply changes" : "Create enclosure",
      13,
      this.pending || !this.ready,
    );
    add("cancel", "Cancel preview", 14, !this.hasPreview && !this.pending);
    add("lid-style", sliding ? "Lid · Slide-on" : "Lid · Lift-off", back ? 11 : 15, this.pending);
    if (sliding)
      add(
        "retention-bumps",
        this.parameters.lid.retentionBumps ? "Retention bumps · On" : "Retention bumps · Off",
        9,
        this.pending,
      );
    return {
      title: "ENCLOSURE",
      subtitle: "Separate base and lid · dimensions in mm",
      buttons,
      labels: [],
      footer: this.feedback,
    };
  }
  dispose() {
    this.cancel();
  }
}
