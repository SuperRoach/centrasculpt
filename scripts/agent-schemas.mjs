import { createHash } from "node:crypto";
import { z } from "zod";

const number = z.number().finite();
const positive = number.positive().max(10000);
const id = z.string().min(1).max(128);
const transactionId = z.string().regex(/^[A-Za-z0-9_-]{1,96}$/);
const unit = z.enum(["mm", "cm", "in"]);
// Homogeneous fixed-length arrays publish items, which MCP clients can expose.
// JSON Schema prefixItems from tuples caused these tools to be omitted by Codex.
const vector = z.array(number).length(3);
const positiveVector = z.array(positive).length(3);
const direction = vector.refine(
  (v) => Number.isFinite(Math.hypot(...v)) && Math.hypot(...v) > 0,
  "Use a nonzero direction",
);
const source = z.discriminatedUnion("kind", [
  z
    .object({ kind: z.literal("capsule"), diameter: positive, height: positive })
    .strict()
    .refine((s) => s.height >= s.diameter, "Overall height must be at least diameter"),
  z
    .object({
      kind: z.literal("torus"),
      majorRadius: positive,
      tubeDiameter: positive,
      tyre: number.min(0).max(100).optional(),
    })
    .strict()
    .refine(
      (s) => s.majorRadius > s.tubeDiameter / 2,
      "Ring centreline radius must exceed tube radius",
    ),
  z
    .object({ kind: z.literal("pyramid"), width: positive, height: positive, depth: positive })
    .strict(),
  z
    .object({
      kind: z.literal("tapered-box"),
      bottomWidth: positive,
      bottomDepth: positive,
      topWidth: positive,
      topDepth: positive,
      height: positive,
    })
    .strict(),
  z.object({ kind: z.literal("box"), width: positive, height: positive, depth: positive }).strict(),
  z
    .object({
      kind: z.literal("sphere"),
      diameter: positive.optional(),
      width: positive.optional(),
      height: positive.optional(),
      depth: positive.optional(),
    })
    .strict()
    .refine(
      (s) => s.diameter !== undefined || [s.width, s.height, s.depth].every((v) => v !== undefined),
      "Supply diameter or width, height and depth",
    ),
  z
    .object({
      kind: z.literal("cylinder"),
      diameter: positive.optional(),
      topDiameter: number.min(0).max(10000).optional(),
      bottomDiameter: number.min(0).max(10000).optional(),
      height: positive,
    })
    .strict()
    .refine(
      (s) =>
        s.diameter !== undefined || (s.topDiameter !== undefined && s.bottomDiameter !== undefined),
      "Supply diameter or both topDiameter and bottomDiameter",
    )
    .refine(
      (s) => Math.max(s.topDiameter ?? s.diameter ?? 0, s.bottomDiameter ?? s.diameter ?? 0) > 0,
      "At least one cylinder end must be positive",
    ),
]);
const transform = z.object({ position: vector, rotation: vector, scale: vector }).strict();
const name = z.string().trim().min(1).max(128);
const operation = z.enum(["union", "difference", "intersect"]);
const modifier = z.object({ id, sourceId: id, operation, enabled: z.boolean() }).strict();
const arrayFields = {
  enabled: z.boolean(),
  count: number.int().min(1).max(16),
  scalePerItem: positive.optional(),
  axis: vector,
};
const arrayDefinition = (arrayId) =>
  z.discriminatedUnion("kind", [
    z
      .object({
        ...arrayFields,
        id: arrayId,
        kind: z.literal("linear"),
        spacingModelUnits: positive,
        centered: z.boolean(),
      })
      .strict(),
    z
      .object({
        ...arrayFields,
        id: arrayId,
        kind: z.literal("radial"),
        totalAngleRadians: number.positive().max(2 * Math.PI),
        pivot: vector,
        angularOffsetRadians: number,
        orientation: z.enum(["rotate", "retain"]),
      })
      .strict(),
  ]);
const mate = z
  .object({
    moving: id,
    target: id,
    mode: z.enum(["centres", "faces", "axes"]),
    axis: z.enum(["x", "y", "z"]),
    offsetMM: number,
    matchNormal: z.boolean().optional(),
    movingNormal: vector.optional(),
    targetNormal: vector.optional(),
  })
  .strict();
const connector = z
  .object({
    pegPart: id,
    socketPart: id,
    pegDiameterMM: positive,
    pegLengthMM: positive,
    socketDiameterMM: positive,
    socketDepthMM: positive,
    radialClearanceMM: number.nonnegative(),
    positionMM: vector,
    socketPositionMM: vector.optional(),
    rotationRadians: vector,
  })
  .strict();
const featureDefinition = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("cutout"),
      name: z.string().trim().min(1).max(90),
      anchor: z.enum([
        "enclosure.base.wall.front",
        "enclosure.base.wall.right",
        "enclosure.base.wall.back",
        "enclosure.base.wall.left",
      ]),
      shape: z.enum(["rectangle", "round"]),
      uMm: number.min(-1000).max(1000),
      vMm: number.min(-1000).max(1000),
      widthMm: positive,
      heightMm: positive,
      insetMm: number.min(0).max(1000),
      cornerRadiusMm: number.min(0).max(1000).optional(),
      outsideFlareMm: number.min(0).max(1000).optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("mounting"),
      name: z.string().trim().min(1).max(90),
      anchor: z.literal("enclosure.base.floor"),
      centresMm: z
        .array(z.array(number.min(-1000).max(1000)).length(2))
        .min(1)
        .max(4),
      outerDiameterMm: positive,
      boreDiameterMm: positive,
      heightMm: positive,
      floorOffsetMm: z.literal(0),
    })
    .strict(),
]);
const featureChanges = z
  .array(
    z.discriminatedUnion("type", [
      z.strictObject({
        type: z.literal("set"),
        attachmentId: id.optional(),
        definition: featureDefinition,
      }),
      z.strictObject({ type: z.literal("remove"), attachmentId: id }),
    ]),
  )
  .min(1)
  .max(20);
export const commandFields = {
  "primitive.create": { unit, source },
  "primitive.update": { id, unit, source },
  "object.transform": { id, unit, transform },
  "group.create": { name },
  "object.parent": { id, parentId: id.nullable() },
  "object.flag": { id, flag: z.enum(["visible", "locked"]), value: z.boolean() },
  "object.duplicate": { id },
  "object.delete": { id },
  "object.colour": { id, colour: z.string().regex(/^#[0-9a-fA-F]{6}$/) },
  "object.rename": { id, name },
  "object.semantics": {
    id,
    semantics: z
      .strictObject({
        role: z.enum([
          "structure",
          "support",
          "fastener",
          "opening",
          "connector",
          "clearance",
          "detail",
          "other",
        ]),
        purpose: z
          .string()
          .refine((text) => !/\p{Cc}/u.test(text))
          .trim()
          .min(1)
          .max(240),
      })
      .nullable(),
  },
  "boolean.create": { id, sourceId: id, operation },
  "boolean.update": { id, modifiers: z.array(modifier).max(64) },
  "boolean.remove": { id, modifierId: id },
  "array.create": { id, unit, definition: arrayDefinition(id.optional()) },
  "array.update": { id, unit, definition: arrayDefinition(id) },
  "array.remove": { id },
  "part.define": { objectId: id, clearanceMM: number.nonnegative().max(1000) },
  "part.remove": { partId: id },
  "part.assign": { objectId: id, partId: id.nullable() },
  "part.clearance": { partId: id, clearanceMM: number.nonnegative().max(1000) },
  "part.mate": { options: mate },
  "primitive.bake": { id },
  "boolean.bake": { id, storage: z.enum(["dense", "sparse"]).optional() },
  "array.bake": { id },
};
const command = z.discriminatedUnion(
  "type",
  Object.entries(commandFields).map(([type, fields]) =>
    z.object({ type: z.literal(type), ...fields }).strict(),
  ),
);
const revision = { expectedRevision: id };
const batch = {
  ...revision,
  steps: z
    .array(
      z
        .object({
          command,
          as: z
            .string()
            .regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/)
            .optional(),
        })
        .strict(),
    )
    .min(1)
    .max(64),
};
const parameters = z
  .object({
    units: z.literal("mm"),
    name: z.string().trim().min(1).max(90),
    innerWidthMm: positive,
    innerDepthMm: positive,
    innerHeightMm: positive,
    wallThicknessMm: positive,
    floorThicknessMm: positive,
    cornerRadiusMm: number.nonnegative(),
    lid: z
      .object({
        type: z.enum(["friction-fit", "slide-on"]),
        clearanceMm: positive,
        lipDepthMm: positive,
        retentionBumps: z.boolean().optional(),
        thicknessMm: positive,
      })
      .strict(),
  })
  .strict();
const enclosureUpdateFields = {
  baseId: id,
  lidId: id,
  parameters: parameters.optional(),
  featureChanges: featureChanges.optional(),
};
const hasEnclosureUpdate = (a) => !!a.parameters || !!a.featureChanges?.length;
const enclosureMode = z.enum(["solid", "xray", "technical"]);
export const tools = {
  capture_enclosure_preview: {
    schema: z
      .object({
        ...revision,
        proposalId: id.optional(),
        parameters: parameters.optional(),
        features: z.array(featureDefinition).max(10).optional(),
        featureChanges: featureChanges.optional(),
        baseId: id.optional(),
        lidId: id.optional(),
        mode: enclosureMode.default("solid"),
        viewpoint: z
          .enum(["front", "back", "left", "right", "top", "isometric", "underside"])
          .default("isometric"),
        width: number.int().min(256).max(512).default(512),
        height: number.int().min(256).max(512).default(512),
      })
      .strict(),
    description:
      "Capture a revision-checked enclosure PNG. Supply baseId and lidId for committed parts, parameters and optional features for an independent creation preview, baseId/lidId with parameters and/or featureChanges for an independent update preview, or proposalId for a pending review. Draft previews require editing. Use xray for construction shapes, technical for base dimensions in mm, solid for sampled geometry. Does not apply, approve or replace desktop work. Check fit separately.",
  },
  set_enclosure_preview_mode: {
    schema: z.object({ ...revision, mode: enclosureMode }).strict(),
    description:
      "Switch the current desktop enclosure preview between solid, xray and technical. Requires editing access and an open draft. Never applies it. For an independent image use capture_enclosure_preview.",
  },
  capture_scene_preview: {
    schema: z
      .object({
        expectedRevision: z.string().min(1).max(128).optional(),
        objectId: id.optional(),
        partId: id.optional(),
        coarse: z.boolean().optional(),
        allowDraft: z.boolean().optional(),
        viewpoint: z
          .enum([
            "front",
            "back",
            "left",
            "right",
            "left-side",
            "right-side",
            "top",
            "isometric",
            "underside",
          ])
          .default("isometric"),
        width: number.int().min(64).max(512).default(384),
        height: number.int().min(64).max(512).default(384),
      })
      .strict(),
    description:
      "Read-only PNG at one revision. Omit scope IDs for the visible scene; set exactly one objectId or partId for an independently evaluated hierarchy/printable part, including Booleans and arrays. Viewpoints: front, back, left/left-side, right/right-side, top, isometric or underside; left-side and right-side are aliases for left and right. Choose front/isometric to inspect layout. Compare returned bounds/revision with get_bounds and get_geometry_diagnostics; images do not prove dimensions, topology or fit. Whole-scene Boolean captures wait for the selected display quality by default. For an isolated object or part, set coarse:true to use a 64³ maximum evaluation. Set allowDraft:true to accept an available coarse mesh for the current revision, marked renderState:draft with its sampling resolution. While running, render_pending includes progress for the current sampling or meshing phase. Retry after evaluation finishes; render_failed and render_unavailable require investigation.",
  },
  inspect_print_mesh: {
    schema: z
      .object({
        ...revision,
        objectId: id.optional(),
        partId: id.optional(),
        direction,
        sectionNormal: direction.optional(),
        sectionOffsetMM: number,
        overhangAngleDegrees: number.min(0).max(90).default(45),
        viewpoint: z
          .enum([
            "front",
            "back",
            "left",
            "right",
            "left-side",
            "right-side",
            "top",
            "isometric",
            "underside",
          ])
          .default("isometric"),
        width: number.int().min(64).max(512).default(384),
        height: number.int().min(64).max(512).default(384),
      })
      .strict()
      .refine((a) => !(a.objectId && a.partId), "Choose at most one scope ID"),
    description:
      "Evaluate the printable mesh independently of the viewport at an exact revision. Viewpoints: front, back, left/left-side, right/right-side, top, isometric or underside; left-side and right-side are aliases for left and right. Direction is up from the build plate (upright [0,1,0]); sectionNormal defaults to the build direction; sectionOffsetMM is the signed world distance along the normalized section normal. Returns counts, area, measured bounds, section data and a PNG with red overhangs and a blue section. The angle is measured from vertical; faces lying flat on the lowest plane are excluded.",
  },
  get_connection_status: {
    schema: z.strictObject({ selectSessionId: z.string().min(1).max(128).optional() }),
    description:
      "List running editors and check local bridge/grant state without editor approval. Optional selectSessionId pins this adapter to a listed session or use 'default' to resume automatic discovery. Includes foreground requestPending, background editorBusy, adapter inventory and recovery instructions. If only background work is busy, use list_agent_jobs.",
  },
  scene_summary: {
    schema: z.object({}).strict(),
    description:
      "Start every task here. Check enclosurePreview.pending before edits. If processing, wait for busy to clear. Use capture_enclosure_preview for independent proposal and committed images. Read the approved editor's stable project/revision, object count, units, resource capacity, active grid spacing in mm, pending mesh and Boolean preview state before choosing queries or edits. Preview spacing is not export accuracy.",
  },
  list_objects: {
    schema: z.object({}).strict(),
    description:
      "Read all objects: stable IDs, names, world transforms, source dimensions in mm, hierarchy, visibility, Boolean modifiers and arrays. Use IDs or earlier batch aliases in later calls.",
  },
  get_object: {
    schema: z.object({ id }).strict(),
    description:
      "Read one stable object ID: source dimensions in mm, world pose, Boolean/array state and parent/part. Does not edit.",
  },
  create_primitive: {
    schema: z.object({ ...revision, unit, source }).strict(),
    description:
      "Create one editable box, sphere/ellipsoid, cylinder/cone, capsule, torus, pyramid or tapered box in mm/cm/in. For several related objects use apply_changes or stage them with propose_changes; aliases return stable output IDs. Requires browser editing permission; one call is one Undo.",
  },
  update_primitive: {
    schema: z.object({ ...revision, id, unit, source }).strict(),
    description:
      "Change an existing primitive's source dimensions while preserving its stable ID. Requires editing permission; one call is one Undo.",
  },
  transform_object: {
    schema: z.object({ ...revision, id, unit, transform }).strict(),
    description:
      "Set exact world position (explicit mm/cm/in), XYZ rotation (radians) and scale. For multi-object work put object.transform commands in one apply_changes/proposal. Uniform scale changes only; use scale_primitive for supported source-dimension scaling.",
  },
  create_enclosure: {
    schema: z
      .object({
        ...revision,
        parameters,
        features: z.array(featureDefinition).max(10).optional(),
        dryRun: z.boolean().optional(),
        transactionId: transactionId.optional(),
        waitForApply: z.boolean().optional(),
      })
      .strict()
      .refine(
        (a) => a.waitForApply !== false || !!a.transactionId,
        "Asynchronous creation requires transactionId",
      ),
    description:
      "Create a complete enclosure with up to ten cutout/mounting definitions in one atomic Undo. Editing permission and an exact revision suffice. Optional dryRun checks source caches. Supply transactionId for retry recovery and waitForApply:false for larger recipes or dry runs; poll get_transaction. Use a fresh ID for subsequent commit. For optional human review use propose_enclosure instead.",
  },
  move_object: {
    schema: z
      .object({
        ...revision,
        id,
        unit,
        translation: vector,
        mode: z.enum(["by", "set"]).default("by"),
      })
      .strict(),
    description:
      "Move in world axes, preserving rotation/scale. translation uses explicit mm/cm/in; mode by adds offset, set sets world position. Requires editing permission.",
  },
  rotate_object: {
    schema: z
      .object({
        ...revision,
        id,
        rotationDegrees: vector,
        mode: z.enum(["by", "set"]).default("by"),
      })
      .strict(),
    description:
      "Rotate about the object origin, preserving position/scale. XYZ Euler degrees; by composes a world-axis rotation, set sets world orientation. Requires editing permission.",
  },
  scale_object: {
    schema: z.object({ ...revision, id, scale: positiveVector }).strict(),
    description:
      "Set absolute uniform world scale (equal XYZ), preserving position/rotation. Unequal XYZ is unsupported; use scale_primitive for independent box/ellipsoid dimensions or cylinder height/radius.",
  },
  scale_primitive: {
    schema: z.object({ ...revision, id, factors: positiveVector }).strict(),
    description:
      "Multiply local source dimensions, preserving pose/ID. Box/pyramid XYZ independent; cylinder/capsule require equal X/Z factors; torus requires equal XYZ. Sphere/ellipsoid XYZ independent. One Undo; no arbitrary affine deformation.",
  },
  preview_changes: {
    schema: z.object(batch).strict(),
    description:
      "Dry-run 1–64 supported commands at an exact revision. Checks isolated source caches and returns provisional IDs; scene and Undo remain unchanged. Requires editing permission. For final evaluated bounds/geometry, apply then query; this is not a mesh certification.",
  },
  list_agent_jobs: {
    schema: z.strictObject({ limit: z.number().int().min(1).max(50).optional() }),
    description:
      "Discover active and recent modelling transactions, proposals, diagnostics and artifact jobs in the approved editor/project. Read-only and available during background work. Returns IDs, state, progress, revision and compact terminal outcomes. Use the corresponding get_* tool for the full retained receipt. Recent limit defaults to 20; active jobs are always included.",
  },
  get_transaction: {
    schema: z.object({ transactionId }).strict(),
    description:
      "Look up a modelling or dry-run transactionId in the same editor/project instance. Poll applying for command progress until previewed (dry run), committed, failed or cancelled; the result includes revision and IDs. A retry with the original inputs returns its retained result.",
  },
  cancel_transaction: {
    schema: z.object({ transactionId }).strict(),
    description:
      "Request cancellation of a running asynchronous modelling or dry-run transaction. Poll get_transaction for its terminal result.",
  },
  apply_changes: {
    schema: z
      .object({ ...batch, transactionId: transactionId.optional(), measureBounds: id.optional() })
      .strict(),
    description:
      "Apply 1–64 ordered commands atomically as one Undo transaction. Give creation steps `as` aliases and refer to earlier results as `$alias`; create/update primitives, set exact transforms, name and colour layers, add Boolean unions and configure arrays in the same batch. Supply a unique transactionId for retry recovery. Set measureBounds to an object ID or alias to return evaluated final mesh bounds in world mm; failure to measure rolls back the batch. Requires browser editing permission and current revision. For separate human review use propose_changes, then wait for browser approval and call apply_approved_proposal.",
  },
  save_current_project: {
    schema: z.strictObject({ ...revision, name: z.string().trim().min(1).max(80).optional() }),
    description:
      "Save the current approved editor/project in its browser-local Project Library. Optional name renames this current save. Does not select or overwrite other library entries by name. Requires editing permission and exact revision; returns saved entry ID, library revision and bytes.",
  },
  export_current_project: {
    schema: z.strictObject(revision),
    description:
      "Prepare the current approved scene as a native .form and request a browser download, without changing Library records. Requires editing access and exact revision; returns filename, bytes and download-request status.",
  },
  undo: {
    schema: z.object(revision).strict(),
    description:
      "Undo the editor's most recent logical action (including user actions). Requires editing permission and current revision.",
  },
};
export const commandTools = Object.fromEntries(
  Object.keys(commandFields).map((type) => [type.replace(".", "_"), type]),
);
export const queryTools = {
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
for (const [tool, type] of Object.entries(commandTools))
  tools[tool] = {
    schema: z.object({ ...revision, ...commandFields[type] }).strict(),
    description: `Apply ${type} through the authoritative engine. Use apply_changes for several commands and one Undo, or propose_changes for a separately reviewed plan. Requires browser editing permission; Bake is explicit only.`,
  };
tools.object_semantics.description =
  "Set a source layer's custom role and purpose or clear them with semantics:null. Does not change construction relationships or permissions. Use propose_changes with object.semantics for explicit review.";
for (const [tool, type] of Object.entries(queryTools))
  tools[tool] = {
    schema: z
      .object(
        type.startsWith("enclosure.")
          ? { baseId: id, lidId: id }
          : type === "part.get"
            ? { partId: id }
            : type.endsWith(".get") || type.startsWith("geometry.")
              ? { id }
              : {},
      )
      .strict(),
    description: `Read ${type}. Use after scene_summary and edits to inspect stable IDs, Boolean/array state or conservative source bounds; evaluated mesh diagnostics are a separate query.`,
  };
tools.dry_run_changes = tools.preview_changes;
tools.create_connector = {
  schema: z.object({ ...revision, options: connector }).strict(),
  description: "Generate editable peg/socket sources atomically; standalone only.",
};
tools.inspect_parts = {
  schema: z.object({ ...revision, partA: id, partB: id }).strict(),
  description:
    "Quick read-only fit inspection at an exact revision. Matching friction-fit recipes use analytic nominal clearance and intended seating contact; other geometry uses sampled fit. Use start_diagnostics_job for mesh topology. Physical fit unknown.",
};
const diagnosticScope = {
  id,
  otherId: id.optional(),
  clearanceMM: number.nonnegative().max(1000).optional(),
  coarse: z.boolean().optional(),
  fitOnly: z.boolean().optional(),
};
tools.get_geometry_diagnostics = {
  schema: z.strictObject(diagnosticScope),
  description:
    "Evaluate printable-part mesh topology and optional sampled clearance. Use start_diagnostics_job for expensive meshes. Compare the reported sampling spacing with clearances.",
};
tools.start_diagnostics_job = {
  schema: z.strictObject({ ...revision, ...diagnosticScope }),
  description:
    "Start a read-only mesh check at the given revision and return a job ID. Set coarse:true for a quick check first, then poll get_diagnostics_job. A job ends if the scene changes or the connection is revoked.",
};
tools.get_diagnostics_job = {
  schema: z.strictObject({ jobId: id }),
  description: "Poll a mesh diagnostic job for phase, progress, result or failure.",
};
tools.cancel_diagnostics_job = {
  schema: z.strictObject({ jobId: id }),
  description: "Cancel a running mesh diagnostic job and retain its status for polling.",
};
tools.update_enclosure = {
  schema: z
    .object({ ...revision, ...enclosureUpdateFields, dryRun: z.boolean().optional() })
    .strict()
    .refine(hasEnclosureUpdate, "Supply parameters or featureChanges"),
  description:
    "Update an existing enclosure in one Undo. Supply new parameters, featureChanges (set by attachmentId to retain IDs; omit ID to add, remove by ID), or both atomically. Up to 20 edits, at most 10 resulting features and existing resource limits. Optional dryRun. For separate review use propose_enclosure type update.",
};
tools.get_capabilities = {
  schema: z.object({}).strict(),
  description:
    "Discover enclosure preview modes, proposal images and desktop draft status. Read the live adapter/build/session identity, registered tools, feature availability, limits and reconnect steps. Run after connecting or restarting; compare with tools/list to detect a stale client schema.",
};
tools.propose_changes = {
  schema: z
    .object({
      ...batch,
      title: z.string().trim().min(1).max(120),
      description: z.string().trim().min(1).max(2000),
    })
    .strict(),
  description:
    "Stage an immutable 1–64 command batch without changing scene/history. Use stable aliases, exact dimensions/transforms and Boolean/array commands; inspect the rendered review, then wait for the user to approve this exact plan in the browser before apply_approved_proposal. Expires in two minutes; enclosure recipes/connectors cannot be mixed into this batch. One apply is one Undo.",
};
tools.propose_enclosure = {
  schema: z
    .object({
      ...revision,
      title: z.string().trim().min(1).max(120),
      description: z.string().trim().min(1).max(2000),
      waitForPreview: z.boolean().optional(),
      recipe: z.discriminatedUnion("type", [
        z
          .object({
            type: z.literal("sculpt-regions"),
            hostId: id,
            regions: z
              .array(
                z
                  .object({
                    face: z.enum(["+X", "-X", "+Y", "-Y", "+Z", "-Z"]),
                    name: z.string().trim().min(1).max(128),
                    operation: z.enum(["union", "difference"]),
                    sizeMm: number.min(1).max(200),
                    resolution: z.union([z.literal(64), z.literal(128), z.literal(192)]),
                    offsetMm: z.array(number).length(2).optional(),
                  })
                  .strict(),
              )
              .min(1)
              .max(4),
          })
          .strict(),
        z
          .object({
            type: z.literal("create"),
            parameters,
            features: z.array(featureDefinition).max(10).optional(),
          })
          .strict(),
        z
          .object({ type: z.literal("update"), ...enclosureUpdateFields })
          .strict()
          .refine(hasEnclosureUpdate, "Supply parameters or featureChanges"),
        z
          .object({
            type: z.literal("feature-set"),
            baseId: id,
            lidId: id,
            definition: featureDefinition,
            attachmentId: id.optional(),
          })
          .strict(),
        z
          .object({ type: z.literal("feature-remove"), baseId: id, lidId: id, attachmentId: id })
          .strict(),
      ]),
    })
    .strict(),
  description:
    "Optional review workflow: stage one standalone enclosure recipe. For direct creation use create_enclosure; for direct updates/features use update_enclosure, set_enclosure_feature or remove_enclosure_feature. Before approval call capture_enclosure_preview with proposalId and expectedRevision for create/update/feature-set/feature-remove. After applying, inspect_enclosure and capture again with baseId and lidId. For paired sculpt grips use sculpt-regions with the base hostId, -X and +X faces, sizeMm cube edge and optional offsets from face centre along the remaining local axes in XYZ order, in physical mm. Creates empty sparse layers before recipe cuts. Inspect sculptRegion via list_objects. A new enclosure may include up to ten cutout and mounting definitions in the same atomic proposal. Set waitForPreview:false to return while the browser shows Previewing…, then poll get_proposal until it reaches awaiting approval or rejected/error. Separate browser approval required; it cannot nest in apply_changes/propose_changes or combine with connector commands.",
};
const componentLength = number.min(0).max(1000);
const componentCoordinate = number.min(-1000).max(1000);
const componentTarget = { componentId: id, baseId: id, lidId: id };
tools.suggest_enclosure = {
  schema: z.strictObject({
    ...revision,
    parameters,
    baseId: id.optional(),
    componentIds: z.array(id).min(1).max(12),
    marginMm: componentLength,
    keep: z
      .array(z.enum(["innerWidthMm", "innerDepthMm", "innerHeightMm"]))
      .max(3)
      .optional(),
  }),
  description:
    "Read-only. Estimate inside dimensions from selected references with a margin in mm. Omit baseId for unhosted references, or use references attached to that base. Pass complete draft parameters and any inside fields to keep. Review current and suggested envelope conflicts, linked feature warnings and uncertainty. No placement or project changes. Use propose_enclosure separately for review and approval.",
};
tools.inspect_components = {
  schema: z.strictObject({ componentId: id.optional() }),
  description:
    "List component presets, references, host-local envelopes, functional measurements and generated opening and mounting associations. Read-only.",
};
const envelopePlacement = {
  name: z.string().trim().min(1).max(64),
  centerMm: z.array(componentCoordinate).length(3),
  rotation: z.array(number.min(-360).max(360)).length(3),
  heightMm: number.min(0.1).max(1000),
};
const boardDimension = number.min(0.1).max(1000);
const componentConfiguration = {
  envelopeStyle: z.enum(["shaded", "wireframe"]).optional(),
  envelopeOpacity: number.min(0.05).max(1).optional(),
  dimensions: z.array(boardDimension).length(3).optional(),
  holes: z
    .array(
      z.strictObject({ x: componentCoordinate, z: componentCoordinate, diameter: boardDimension }),
    )
    .max(4)
    .optional(),
  envelopes: z
    .array(
      z.discriminatedUnion("shape", [
        z.strictObject({
          ...envelopePlacement,
          shape: z.literal("box"),
          widthMm: boardDimension,
          depthMm: boardDimension,
        }),
        z.strictObject({
          ...envelopePlacement,
          shape: z.literal("frustum"),
          bottomDiameterMm: componentLength,
          topDiameterMm: componentLength,
        }),
      ]),
    )
    .max(12)
    .optional(),
};
tools.inspect_component_fit = {
  schema: z.strictObject({
    ...revision,
    componentId: id,
    envelopeName: z.string().min(1).max(64),
    objectId: id,
    clearanceMM: componentLength.optional(),
  }),
  description:
    "Sample a placed component envelope against the evaluated solid at an exact revision. Returns minimum sampled clearance, overlap and a section grid through the closest sample. Use boxes for ribbon/connector envelopes and frustums for lens or screw-head envelopes.",
};
tools.edit_component = {
  schema: z.strictObject({
    ...revision,
    edit: z.discriminatedUnion("type", [
      z.strictObject({
        type: z.literal("insert"),
        preset: z.enum(["pcb", "pi4", "pi5", "zero2", "devkit", "tactile"]),
        ...componentConfiguration,
      }),
      z.strictObject({
        type: z.literal("place"),
        componentId: id,
        hostId: id.nullable(),
        positionMm: z.array(number.min(-10000).max(10000)).length(3),
        rotation: z.array(number.min(-360).max(360)).length(3),
        gapMm: componentLength.optional(),
      }),
      z.strictObject({ type: z.literal("configure"), componentId: id, ...componentConfiguration }),
      z.strictObject({ type: z.literal("delete"), componentId: id }),
    ]),
  }),
  description:
    "Insert, configure, place or delete an undoable component reference. Generic PCB dimensions are [width, thickness, depth] in mm; hole locations and envelope poses are relative to the board underside origin. Placement uses XYZ in mm and rotation in degrees. Specify gapMm to snap to the host surface.",
};
tools.redo = {
  schema: z.strictObject(revision),
  description: "Redo the last undone editor transaction.",
};
const componentRefitTarget = {
  baseId: id,
  lidId: id,
  componentIds: z
    .array(id)
    .min(1)
    .max(10)
    .refine((ids) => new Set(ids).size === ids.length, "Choose distinct component IDs"),
};
const connectorMeasurements = {
  x: componentCoordinate.optional(),
  y: componentCoordinate,
  z: componentCoordinate.optional(),
  shape: z.enum(["rectangle", "round"]),
  width: componentLength.optional(),
  height: componentLength.optional(),
  horizontal: componentLength,
  vertical: componentLength,
  cable: componentLength,
};
tools.inspect_spatial = {
  schema: z.strictObject({
    ...revision,
    request: z.discriminatedUnion("type", [
      z.strictObject({
        type: z.literal("spatial.pair"),
        id,
        otherId: id,
        clearanceMM: componentLength.optional(),
      }),
      z.strictObject({
        type: z.literal("spatial.surface"),
        id,
        originMM: vector,
        direction,
        alignTo: direction.optional(),
      }),
      z.strictObject({
        type: z.literal("spatial.precision"),
        id,
        otherId: id.optional(),
        clearanceMM: componentLength.optional(),
        toleranceMM: number.min(0.001).max(1).optional(),
        crossCheckSTL: z.boolean().optional(),
        scope: z.discriminatedUnion("kind", [
          z.strictObject({ kind: z.literal("lid") }),
          z.strictObject({
            kind: z.literal("face"),
            face: z.enum(["+X", "-X", "+Y", "-Y", "+Z", "-Z"]),
          }),
          z.strictObject({
            kind: z.literal("region"),
            centreMM: vector,
            normal: direction,
            radiusMM: positive.max(1000),
          }),
          z.strictObject({ kind: z.literal("feature"), sourceId: id }),
        ]),
      }),
    ]),
  }),
  description:
    "Read evaluated objects in sculpture-world mm. spatial.pair screens for intersection and separation. spatial.surface measures normal, alignment and wall thickness. spatial.precision refines a face, region, linked feature or friction-fit lid. For lid use id=base, otherId=lid and optional clearanceMM. Use crossCheckSTL for a slower printable mesh comparison. Check uncertainty and warnings.",
};
const accessLength = positive.max(1000).optional();
tools.inspect_assembly_access = {
  schema: z.strictObject({
    ...revision,
    baseId: id,
    lidId: id,
    componentId: id,
    featureId: id.optional(),
    clearanceMM: componentLength.optional(),
    screwDiameterMM: accessLength,
    screwdriverDiameterMM: accessLength,
    plugDepthMM: accessLength,
    plugWidthMM: accessLength,
    plugHeightMM: accessLength,
    cableDiameterMM: accessLength,
  }),
  description:
    "Read-only. Screen straight PCB, screw, driver, plug, cable and lid paths and board keep-outs. Supply measured diameters and plug dimensions in mm. Select a linked port by featureId. Inspect unknowns and sampling limits before relying on fit.",
};
tools.inspect_printability = {
  schema: z.strictObject({
    ...revision,
    id,
    otherId: id.optional(),
    minWallMM: positive,
    minFeatureMM: positive,
    minClearanceMM: positive.max(1000),
  }),
  description:
    "Read-only sampled SDF check for thin walls, disconnected geometry, small features and short gaps using explicit mm thresholds. Include otherId to check an assembly gap. Inspect sample spacing and warnings before relying on a result. Use inspect_print_mesh separately for mesh topology.",
};
const couponDiameter = positive.max(1000);
const couponFields = { nominalDiameterMM: couponDiameter, measuredDiameterMM: couponDiameter };
const manufacturingProfile = z.strictObject({
  name: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .refine((s) => !/\p{Cc}/u.test(s)),
  process: z.enum(["fdm", "resin", "other"]),
  minWallMM: positive,
  minFeatureMM: positive,
  minClearanceMM: couponDiameter,
  holeCompensationMM: number.min(-10).max(10),
  maxBridgeMM: number.min(0).max(10000),
  maxOverhangDeg: number.min(0).max(90),
  coupon: z
    .strictObject(couponFields)
    .refine((c) => Math.abs(c.nominalDiameterMM - c.measuredDiameterMM) <= 10)
    .optional(),
  validationCoupon: z.strictObject({ ...couponFields, toleranceMM: positive.max(10) }).optional(),
});
tools.inspect_visual = {
  schema: z.strictObject({
    ...revision,
    id,
    otherId: id.optional(),
    mode: z.enum(["thickness", "clearance", "section"]),
    thresholdMM: number.min(0).max(1000),
    axis: z.enum(["x", "y", "z"]).optional(),
    position: number.min(0).max(1).optional(),
  }),
  description:
    "Read-only. Sample wall thickness, clearance to otherId or a planar section. Supply thresholdMM for highlighting. Only sections take axis and fractional position (0 to 1). Collision indicates shared interior. Touching alone gives zero distance. Check spacing, unknowns and warnings.",
};
tools.inspect_manufacturing = {
  schema: z.strictObject({
    ...revision,
    id,
    otherId: id.optional(),
    screwDiameterMM: couponDiameter.optional(),
    buildAxis: z.enum(["+X", "-X", "+Y", "-Y", "+Z", "-Z"]).optional(),
    profiles: z
      .array(z.union([z.enum(["fdm", "resin"]), manufacturingProfile]))
      .min(1)
      .max(2),
  }),
  description:
    "Read-only. Compare one or two manufacturing profiles on the same model at 1:1 scale. Supply ['fdm','resin'] for illustrative examples or complete settings. Build axis points away from the bed (default +Y), overhang is degrees from vertical. Positive hole compensation is undersize on the diameter in mm. A measured coupon overrides it and validationCoupon independently tests it. Use otherId for part or lid fit and screwDiameterMM for linked PCB bores. Inspect differences, unknowns and sampling limits. No export or project settings change.",
};
const placementAxis = z.enum(["x", "y", "z"]);
const placementAnchor = z.enum(["min", "centre", "max"]);
const placementTarget = { componentId: id, targetId: id.optional() };
const placement = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("centre"),
    ...placementTarget,
    axes: z.array(placementAxis).min(1).max(3).optional(),
  }),
  z.strictObject({
    type: z.literal("align"),
    ...placementTarget,
    axis: placementAxis,
    anchor: placementAnchor,
    targetAnchor: placementAnchor.optional(),
    offsetMm: number.min(-10000).max(10000).optional(),
  }),
  z.strictObject({
    type: z.literal("distribute"),
    kind: z.enum(["component", "object"]),
    ids: z.array(id).min(2).max(25),
    axis: placementAxis,
    intervalMm: positive,
  }),
]);
const componentDesign = {
  componentId: id,
  mounting: z
    .strictObject({ outerDiameterMm: positive.max(1000), boreDiameterMm: positive.max(1000) })
    .optional(),
  openings: z
    .array(
      z.strictObject({
        featureId: id,
        facing: z.enum(["+X", "-X", "+Z", "-Z"]).optional(),
        measurements: z.strictObject(connectorMeasurements),
      }),
    )
    .max(10)
    .optional(),
};
const designs = [
  z.strictObject({
    type: z.literal("house-component"),
    ...componentDesign,
    parameters,
    gapMm: componentLength,
  }),
  z.strictObject({ type: z.literal("mount-component"), ...componentDesign, baseId: id, lidId: id }),
  z.strictObject({
    type: z.literal("constrain-component"),
    baseId: id,
    lidId: id,
    componentId: id,
    constraints: z
      .strictObject({
        centreXZ: z.boolean(),
        gapMm: componentLength,
        minWallMm: number.min(0.05).max(1000),
      })
      .nullable(),
    parameters: parameters.optional(),
    positionXZMm: z.array(number.min(-10000).max(10000)).length(2).optional(),
    rotationYDegrees: number.min(-360).max(360).optional(),
  }),
];
tools.apply_placement = {
  schema: z.strictObject({ ...revision, request: placement, dryRun: z.boolean().optional() }),
  description:
    "Align or centre a component envelope on another in the same frame, its enclosure or the origin. Centre defaults to X/Z. Distribute up to 12 references or 25 independent objects at centre intervals in mm, keeping the first fixed in input order. Preview with dryRun:true before applying one Undo. For browser review use propose_modelling with recipe {type:'placement',request}. Refit linked features separately after moving.",
};
tools.apply_design_recipe = {
  schema: z.strictObject({
    ...revision,
    recipe: z.discriminatedUnion("type", designs),
    dryRun: z.boolean().optional(),
  }),
  description:
    "Build a housing (house-component) or refit posts and ports (mount-component). Use inspect_components for holes and featureId. Supply missing connector dimensions, board-local XYZ and per-side allowances in mm. constrain-component saves centreXZ, gapMm and minWallMm on an existing base, refits linked features and optionally resizes the enclosure. Use positionXZMm only when centreXZ is false. Set constraints to null to release. One Undo. Use dryRun:true or propose_modelling for review.",
};
const inspection = z.strictObject({
  baseId: id,
  lidId: id,
  componentId: id,
  featureId: id.optional(),
  screwDiameterMM: positive.max(1000).optional(),
  clearanceMM: componentLength,
  minWallMM: positive.max(1000),
  minPostWallMM: positive.max(1000),
});
const correction = z.strictObject({
  type: z.literal("correction"),
  input: inspection,
  candidateId: z.string().min(1).max(256),
});
const inspectDesign = z.strictObject({ ...revision, input: inspection });
const checkCorrection = z.strictObject({
  ...revision,
  recipe: correction,
  crossCheckSTL: z.boolean().optional(),
});
tools.inspect_semantics = {
  schema: z.strictObject({
    ...revision,
    focus: z.strictObject({ kind: z.enum(["layer", "component", "group"]), id }).optional(),
  }),
  description:
    "Read-only. Get construction roles, purpose, editability and relationships at expectedRevision. Optionally focus on one layer, group or component by kind and id. Join from/to to node keys. Inspect status before relying on a post, hole or opening link. Custom intent is descriptive only.",
};
tools.inspect_design_issues = {
  schema: inspectDesign,
  description:
    "Read-only checks of the attached board, housing, linked posts, openings, wall sections and connectivity. Specify clearanceMM per side, minPostWallMM, minWallMM and optional screwDiameterMM. Use issue IDs to compare repeated inspections.",
};
tools.suggest_corrections = {
  schema: inspectDesign,
  description:
    "Evaluate and rank bounded parametric alternatives on isolated drafts at this revision. Requires editing for dry runs. Returns before, candidates and rejected reasons. Choose a candidate recipe for preview_correction. Never applies changes.",
};
tools.preview_correction = {
  schema: checkCorrection,
  description:
    "Preview a candidate recipe returned by suggest_corrections and check its staged model. Use crossCheckSTL with waitForApply:false for measured post sections on the fast export. Requires editing. Submit the exact recipe to propose_modelling for separate browser approval.",
};
tools.verify_correction = {
  schema: checkCorrection,
  description:
    "Read-only. Recheck the current model using the correction's original thresholds and current expectedRevision. Set crossCheckSTL with waitForApply:false for bore clearance and remaining post wall on the encoded fast STL. Check residual issues, status and measurement coverage.",
};
tools.propose_modelling = {
  schema: z.strictObject({
    ...revision,
    title: z.string().trim().min(1).max(120),
    description: z.string().trim().min(1).max(2000),
    waitForPreview: z.boolean().optional(),
    recipe: z.discriminatedUnion("type", [
      z.strictObject({ type: z.literal("placement"), request: placement }),
      correction,
      ...designs,
    ]),
  }),
  description:
    "Stage a placement, design or correction recipe at the exact revision. Review get_proposal. Use capture_enclosure_preview by proposalId for housing, mounting or correction proposals. Wait for explicit browser approval before apply_approved_proposal. Use waitForPreview:false for long previews.",
};

tools.propose_component_feature = {
  schema: z.strictObject({
    ...revision,
    title: z.string().trim().min(1).max(120),
    description: z.string().trim().min(1).max(2000),
    waitForPreview: z.boolean().optional(),
    recipe: z.discriminatedUnion("type", [
      z.strictObject({
        type: z.literal("component-mounting"),
        ...componentTarget,
        outerDiameterMm: componentLength,
        boreDiameterMm: componentLength,
      }),
      z.strictObject({ type: z.literal("component-update"), ...componentTarget, attachmentId: id }),
      z.strictObject({ type: z.literal("component-refit"), ...componentRefitTarget }),
      z.strictObject({
        type: z.literal("component-opening"),
        ...componentTarget,
        featureId: id,
        wall: z
          .enum([
            "enclosure.base.wall.front",
            "enclosure.base.wall.right",
            "enclosure.base.wall.back",
            "enclosure.base.wall.left",
          ])
          .optional(),
        measurements: z.strictObject({
          ...connectorMeasurements,
          travel: componentLength.optional(),
          usableDepth: componentLength.optional(),
          plunger: z
            .strictObject({
              diameter: componentLength,
              height: componentLength,
              shaft: componentLength,
              length: componentLength.optional(),
              retainer: z
                .strictObject({ diameter: componentLength, thickness: componentLength })
                .optional(),
            })
            .optional(),
        }),
      }),
    ]),
  }),
  description:
    "Preview mounting posts, a measured wall opening with optional printable button parts, a component-update refit by attachmentId, or component-refit of all existing links for selected componentIds. Nominal connector fields may be omitted when supplied by the preset. Enter measured Y and any missing dimensions. Apply through the existing browser-approved proposal workflow.",
};

tools.apply_component_feature = {
  schema: z.strictObject({
    ...revision,
    recipe: tools.propose_component_feature.schema.shape.recipe,
    dryRun: z.boolean().optional(),
  }),
  description:
    "Generate or update a component mounting pattern or measured opening directly as one Undo. Requires editing permission; optional dryRun. For a separate review use propose_component_feature.",
};
tools.refit_component_features = {
  schema: z.strictObject({ ...revision, ...componentRefitTarget, dryRun: z.boolean().optional() }),
  description:
    "Recalculate all existing linked mounting posts, measured wall openings and printable button parts for selected componentIds on the same base/lid, from their current placements. Preserves source IDs; applies atomically as one Undo. Optional dryRun. Requires editing and exact revision. For reviewed refit use propose_component_feature with recipe type component-refit. Explicit unlinked features are unaffected.",
};
tools.create_sculpt_regions = {
  schema: z.strictObject({
    ...revision,
    recipe: tools.propose_enclosure.schema.shape.recipe.options[0],
    dryRun: z.boolean().optional(),
  }),
  description:
    "Create bounded empty sculpt detail layers before recipe cuts in one Undo, or validate with dryRun. For review use propose_enclosure with sculpt-regions.",
};
for (const name of ["get_proposal", "cancel_proposal", "apply_approved_proposal"])
  tools[name] = {
    schema: z
      .object({
        proposalId: id,
        ...(name === "get_proposal" ? { summaryOnly: z.boolean().optional() } : {}),
        ...(name === "apply_approved_proposal" ? { waitForApply: z.boolean().optional() } : {}),
      })
      .strict(),
    description:
      name === "apply_approved_proposal"
        ? "Commit the exact browser-approved proposal once as one Undo transaction. Set waitForApply:false to return while the browser shows Applying…, then poll get_proposal for applied or rejected/error. This tool cannot approve. Stale, changed or expired plans reject; inspect scene state before making a new proposal."
        : name === "get_proposal"
          ? "Inspect a proposal by ID within the current editor/project, including retained terminal results after newer proposals. Set summaryOnly:true while polling for state, revision, changed IDs, part IDs and errors."
          : "Cancel the current memory-only proposal.",
  };

for (const name of ["enclosure_anchors", "list_enclosure_features", "get_enclosure_feature"])
  tools[name] = {
    schema: z
      .object({
        baseId: id,
        lidId: id,
        ...(name === "get_enclosure_feature" ? { attachmentId: id } : {}),
      })
      .strict(),
    readOnly: true,
    description:
      name === "get_enclosure_feature"
        ? "Find an enclosure feature by any of its source layer IDs, including a mounting post or bore. The first returned source ID is the attachment ID for edits."
        : name === "list_enclosure_features"
          ? "List the enclosure's cutouts and mounting patterns with their source layer IDs and dimensions in mm."
          : "Inspect named enclosure frames and their local and world coordinates in mm.",
  };
tools.set_enclosure_feature = {
  schema: z
    .object({
      ...revision,
      baseId: id,
      lidId: id,
      definition: featureDefinition,
      attachmentId: id.optional(),
      dryRun: z.boolean().optional(),
    })
    .strict(),
  description:
    "Create or update one associative wall cutout or floor post pattern. Cutouts allow cornerRadiusMm or outsideFlareMm per edge at the outside face. For updates use the first source ID as attachmentId. Omit attachmentId to create. Dry-run validates source caches only.",
};
tools.edit_enclosure_opening = {
  schema: z.strictObject({
    ...revision,
    baseId: id,
    lidId: id,
    opening: id,
    dryRun: z.boolean().default(true),
    edit: z.discriminatedUnion("type", [
      z.strictObject({
        type: z.literal("move-away"),
        relativeTo: id,
        distanceMm: number.min(0.05).max(1000),
      }),
      z.strictObject({
        type: z.literal("resize"),
        widthDeltaMm: number.min(-1000).max(1000).optional(),
        heightDeltaMm: number.min(-1000).max(1000).optional(),
        keepEdge: z.enum(["top", "bottom", "left", "right"]).optional(),
      }),
    ]),
  }),
  description:
    "Preview or apply a revision-pinned change to an enclosure opening by exact name or source ID. move-away increases center separation along the target wall; resize takes total dimension changes and can pin one edge. Returns old/new dimensions, nominal floor/rim/corner margins, and same-wall opening bounding overlaps. Defaults to dry run; use dryRun:false to apply as one Undo action.",
};
tools.remove_enclosure_feature = {
  schema: z
    .object({
      ...revision,
      baseId: id,
      lidId: id,
      attachmentId: id,
      dryRun: z.boolean().optional(),
    })
    .strict(),
  description: "Remove an attachment and its generated sources atomically. Standalone only.",
};

tools.start_preview_job = {
  schema: z.strictObject({
    jobId: transactionId,
    capture: z.discriminatedUnion("type", [
      z.strictObject({
        type: z.literal("scene"),
        options: z.strictObject({
          ...tools.capture_scene_preview.schema.shape,
          expectedRevision: id,
        }),
      }),
      z.strictObject({
        type: z.literal("enclosure"),
        options: tools.capture_enclosure_preview.schema,
      }),
      z.strictObject({ type: z.literal("print"), options: tools.inspect_print_mesh.schema }),
    ]),
  }),
  description:
    "Start an exact-revision PNG capture without waiting for evaluation. Choose scene, enclosure or print and supply the matching capture tool options. Poll get_artifact_job, then retrieve the current image with get_preview_image. Reuse jobId only for exact retry recovery.",
};
tools.start_export_job = {
  schema: z
    .strictObject({
      ...revision,
      jobId: transactionId,
      format: z.enum(["form", "stl"]).default("form"),
      partId: id.optional(),
      quality: z.enum(["fast", "standard", "high"]).optional(),
      resolution: z.union([z.literal(192), z.literal(256)]).optional(),
    })
    .refine(
      (a) => (a.format === "stl" ? !!a.partId : !a.partId && !a.quality && !a.resolution),
      "Choose a partId for STL; form exports use the current project",
    ),
  description:
    "Start a cancellable current-project .form or printable-part STL browser download at the exact revision. Requires editing permission; poll get_artifact_job for progress, filename/bytes, and STL report. Reuse jobId for exact retry recovery. No arbitrary file path.",
};
tools.start_save_job = {
  schema: z.strictObject({
    ...revision,
    jobId: transactionId,
    name: z.string().trim().min(1).max(80).optional(),
  }),
  description:
    "Save the current project in its own browser Library record in the background, optionally naming it. Requires editing and exact revision; poll get_artifact_job. Reuse jobId for exact retry recovery.",
};
tools.get_artifact_job = {
  schema: z.strictObject({ jobId: transactionId }),
  description:
    "Poll an asynchronous preview, export or save by jobId for phase, progress, elapsed time, exact revision and terminal result.",
};
tools.cancel_artifact_job = {
  schema: z.strictObject({ jobId: transactionId }),
  description:
    "Cancel a running artifact job. Poll get_artifact_job for the terminal receipt; a completed download or save stays completed.",
};
tools.get_preview_image = {
  schema: z.strictObject({ jobId: transactionId }),
  description:
    "Retrieve the PNG from a completed asynchronous preview if its revision is still current and permission remains valid. Retry retrieval without reevaluating geometry.",
};

export const asyncModellingTools = [
  ...Object.keys(commandTools),
  "create_primitive",
  "update_primitive",
  "transform_object",
  "move_object",
  "rotate_object",
  "scale_object",
  "scale_primitive",
  "apply_changes",
  "preview_changes",
  "dry_run_changes",
  "create_enclosure",
  "update_enclosure",
  "set_enclosure_feature",
  "remove_enclosure_feature",
  "edit_enclosure_opening",
  "create_connector",
  "apply_component_feature",
  "apply_placement",
  "apply_design_recipe",
  "suggest_corrections",
  "preview_correction",
  "verify_correction",
  "refit_component_features",
  "create_sculpt_regions",
];
for (const name of asyncModellingTools) {
  if (name === "create_enclosure") continue; // Existing contract already includes these fields.
  const tool = tools[name];
  tools[name] = {
    ...tool,
    schema: tool.schema
      .safeExtend({ transactionId: transactionId.optional(), waitForApply: z.boolean().optional() })
      .refine(
        (a) => a.waitForApply !== false || !!a.transactionId,
        "Asynchronous modelling requires transactionId",
      ),
    description: `${tool.description} Use a unique transactionId for recovery; waitForApply:false returns immediately. Poll get_transaction for progress and the retained result.`,
  };
}

// One source of truth for get_capabilities and the live tools/list adapter.
export const capabilityRegistry = {
  artifactJobs: {
    startPreview: "start_preview_job",
    startExport: "start_export_job",
    startSave: "start_save_job",
    poll: "get_artifact_job",
    cancel: "cancel_artifact_job",
    image: "get_preview_image",
    imageCacheCapacity: 8,
    timeoutSeconds: 300,
  },
  enclosurePreview: {
    capture: "capture_enclosure_preview",
    desktopMode: "set_enclosure_preview_mode",
    modes: ["solid", "xray", "technical"],
    pending: "scene_summary.enclosurePreview",
    proposalTypes: [
      "create",
      "update",
      "feature-set",
      "feature-remove",
      "house-component",
      "mount-component",
      "constrain-component",
      "correction",
    ],
    afterApply: ["inspect_enclosure", "capture_enclosure_preview", "inspect_parts"],
    directCreate: "create_enclosure",
    maxFeatures: 10,
    expandedCommandLimit: 256,
    directPreview: "capture_enclosure_preview (parameters and optional features)",
    requiresApprovalToApply: false,
    proposalRequiresApproval: true,
  },
  scenePreview: {
    scopes: ["whole-visible-scene", "object-hierarchy", "printable-part"],
    objectId:
      "Independently evaluates an object hierarchy and its required Boolean dependencies/arrays.",
    partId: "Independently evaluates printable-part membership, including Booleans/arrays.",
    viewpoints: [
      "front",
      "back",
      "left",
      "right",
      "left-side",
      "right-side",
      "top",
      "isometric",
      "underside",
    ],
    maxEdge: 512,
    maxPngBytes: 524288,
    requiresReadyDisplay: true,
  },
  printInspection: { tool: "inspect_print_mesh", evaluated: true, uprightDirection: [0, 1, 0] },
  jobDiscovery: {
    list: "list_agent_jobs",
    defaultRecentLimit: 20,
    maximumRecentLimit: 50,
    fullReceiptsPerKind: 16,
    retainsCompactReceipts: true,
  },
  transactionReceipts: {
    lookup: "get_transaction",
    cancel: "cancel_transaction",
    tools: asyncModellingTools,
    capacity: "session lifetime",
    lifetime: "same editor tab and project instance",
  },
  exactPrimitiveTransforms: true,
  primitiveDimensionScaling: true,
  booleans: ["union", "difference", "intersect"],
  arrays: ["linear", "radial"],
  batchCommands: Object.values(commandTools),
  batchLimits: { minCommands: 1, maxCommands: 64, oneUndo: true, aliases: true },
  intelligentModelling: {
    semantics: { inspect: "inspect_semantics", annotate: "object_semantics", version: 1 },
    spatial: "inspect_spatial",
    assemblyAccess: "inspect_assembly_access",
    issues: "inspect_design_issues",
    corrections: {
      suggest: "suggest_corrections",
      preview: "preview_correction",
      proposal: "propose_modelling",
      apply: "apply_approved_proposal",
      verify: "verify_correction",
      requiresApproval: true,
    },
    spatialTypes: ["spatial.pair", "spatial.surface", "spatial.precision"],
    printability: "inspect_printability",
    visual: "inspect_visual",
    manufacturing: {
      inspect: "inspect_manufacturing",
      presets: ["fdm", "resin"],
      maxProfiles: 2,
      defaultBuildAxis: "+Y",
    },
    placement: "apply_placement",
    design: "apply_design_recipe",
    proposal: "propose_modelling",
    placementTypes: ["centre", "align", "distribute"],
    designTypes: ["house-component", "mount-component", "constrain-component"],
    units: "mm",
    approximateAnalysis: true,
  },
  componentReferences: {
    inspect: "inspect_components",
    suggestHousing: "suggest_enclosure",
    edit: "edit_component",
    proposeFeature: "propose_component_feature",
    applyFeature: "apply_component_feature",
    refitLinkedFeatures: "refit_component_features",
    requiresBrowserApprovalForGeneratedFeatures: false,
    placementRotationUnit: "degrees",
  },
  proposal: {
    available: true,
    optionalReview: true,
    requiresSeparateBrowserApproval: true,
    maxAgeSeconds: 120,
    executionTimeoutSeconds: 300,
    standaloneRecipesAndConnectors: false,
  },
};

/** Deterministic fingerprint of the public tool names, descriptions and JSON input schemas. */
export function toolCatalogFingerprint(catalog) {
  const canonical = (value) => {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === "object")
      return Object.fromEntries(
        Object.keys(value)
          .sort()
          .map((key) => [key, canonical(value[key])]),
      );
    return value;
  };
  const entries = catalog
    .map(({ name, description, inputSchema }) => ({ name, description, inputSchema }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return createHash("sha256")
    .update(JSON.stringify(canonical(entries)))
    .digest("hex");
}
export const schemaFingerprint = toolCatalogFingerprint(
  Object.entries(tools).map(([name, tool]) => ({
    name,
    description: tool.description,
    inputSchema: z.toJSONSchema(tool.schema, { target: "draft-7", io: "input" }),
  })),
);

export const requestSchema = z
  .object({
    name: z.enum(Object.keys(tools)),
    args: z.record(z.string(), z.unknown()),
  })
  .strict();
export const hasImage = (name) =>
  [
    "capture_scene_preview",
    "capture_enclosure_preview",
    "inspect_print_mesh",
    "get_preview_image",
  ].includes(name);
export const isWrite = (name) =>
  ![
    "capture_enclosure_preview",
    "start_preview_job",
    "get_artifact_job",
    "cancel_artifact_job",
    "get_preview_image",
    "get_proposal",
    "get_transaction",
    "list_agent_jobs",
    "cancel_transaction",
    "inspect_components",
    "suggest_enclosure",
    "cancel_proposal",
    "enclosure_anchors",
    "list_enclosure_features",
    "get_enclosure_feature",
    "capture_scene_preview",
    "inspect_print_mesh",
    "scene_summary",
    "get_connection_status",
    "list_objects",
    "get_object",
    "get_capabilities",
    "get_geometry_diagnostics",
    "start_diagnostics_job",
    "get_diagnostics_job",
    "cancel_diagnostics_job",
    "inspect_component_fit",
    "inspect_spatial",
    "inspect_assembly_access",
    "inspect_design_issues",
    "inspect_semantics",
    "verify_correction",
    "inspect_printability",
    "inspect_visual",
    "inspect_manufacturing",
    "inspect_parts",
    ...Object.keys(queryTools),
  ].includes(name);
export function validateCall(value) {
  const call = requestSchema.parse(value);
  return { name: call.name, args: tools[call.name].schema.parse(call.args) };
}
