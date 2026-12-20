# Phase 15 · Intelligent modelling

The modelling engine runs locally. Measurements, placement, previews and recipes
work without a model provider, network service, subscription or API key.
For a quick desktop example, insert a reference under **3D Components**, apply a
placement, then choose **Preview centre X/Z**. Review the offsets and any linked
features to refit. **Cancel centring** leaves the scene untouched. **Apply centring**
moves the reference in one Undo.

## Integration boundary

Create a [ModellingAPI](../src/modelling-api.ts) for the active
`IndependentLayers`. Replace the adapter when the editor changes. The API observes
edits from other controls through the same editor revision. Reads require a ready
editor. Writes and dry runs also require the host's edit policy. The local
methods accept `expectedRevision` and an optional `AbortSignal`. They return
`{ok, revision, value}` on success or `{ok: false, revision, error: {code, message}}`.
A stale revision requires a new inspection and review. Do not silently retry
an edit. IDs generated during preview are provisional. The same inputs at the same
revision determine the geometry, order, placement offsets and measurements.

| Local call | MCP tool | Result |
| --- | --- | --- |
| `api.analyse(request, options)` | `inspect_spatial` with `request` | Pair separation, contact, overlap, a surface probe or local sections with optional STL comparison |
| `api.analyse({type: "assembly", ...fields}, options)` | `inspect_assembly_access` with the fields at top level | Sampled insertion, removal, tool and cable paths, keep-outs and lid motion |
| `api.analyse({type: "printability", ...fields}, options)` | `inspect_printability` with the fields at top level | Sampled dimensions, connectivity and issue locations |
| `api.analyse({type: "manufacturing", ...fields}, options)` | `inspect_manufacturing` with the fields at top level | One set of measurements and up to two profile evaluations with explained differences |
| `api.analyse({type: "visual", ...fields}, options)` | `inspect_visual` with the fields at top level | Bounded wall, clearance or section samples, coordinates, overlaps, thresholds and resolution |
| `api.place(request, options)` | `apply_placement` with `request` | Before and after bounds, centres, translations and warnings |
| `api.design(recipe, options)` | `apply_design_recipe` with `recipe` | Source changes, part IDs, associated features, component envelope and connector measurements |
| `api.inspectDesign(input, options)` | `inspect_design_issues` with `input` | Findings, dimensions, path checks and coverage |
| `api.suggestCorrections(input, options)` | `suggest_corrections` with `input` | Inspection, ranked recipes, predicted changes and rejected alternatives |
| `api.previewCorrection(recipe, options)` | `preview_correction` with `recipe` | Isolated draft and repeated checks, optional STL sections |
| Host review of a placement, design or correction | `propose_modelling` | Revision-bound dry run for separate approval in the browser |
| `api.applyCorrection(recipe, options)` after local preview | `apply_approved_proposal` by proposal ID | Single history entry and staged verification |
| `api.verifyCorrection(recipe, options)` | `verify_correction` with `recipe` | Current state against the supplied thresholds, optional STL sections |
| `api.inspectSemantics(options)` | `inspect_semantics` | Construction roles, purposes, edit routes and relationships, optionally focused on one object |
| `api.execute({type: "object.semantics", id, semantics}, options)` | `object_semantics` or a step in `propose_changes` | Set a layer's custom role and purpose, or clear both with `null` |

Desktop, WebXR and Node callers use the local adapter without transport.
For an XR probe, transform the controller ray into sculpture coordinates,
multiply its origin by the project's millimetres per unit and normalise the
direction. Exclude workspace navigation. Request measurements on a deliberate
action and cancel when the editor or tool changes. A complete scan costs too
much for the render loop. The existing headset menu is unchanged.

The [planner contract](../src/modelling-planner.ts) is a type-only extension
point. A future adapter receives a goal and detached scene data and can return
a request for more evidence or a proposed placement, design or correction. The host owns
validation, revision checks, approval and execution. No planner implementation,
provider SDK, credential store or chat UI ships here.

## 15.1 · Spatial inspection

[Field preparation](../src/spatial-field.ts) uses `layerSources`,
`partBounds` and `prepareComposite`. It borrows the editor's dense or sparse
fields and evaluates transformed primitives, arrays and live Boolean stacks.
Bounds define the search region. The sign of evaluated material determines
intersection. A cutter can leave an empty space inside an object's bounds.
Inputs are visible layer, group or printable root IDs. Display references stay
out of the solid. Use `inspect_component_fit` for a named reference keep-out.
Adaptive local detail needs mesh inspection and is refused by these field tools.

- **Pair.** Supply `{type: "spatial.pair", id, otherId, clearanceMM?}` for
  independent objects. The default threshold is the larger saved part clearance
  or zero. Two 33³ grids seed a bounded search on both surfaces. Sign changes
  bracket boundaries. Projection and local tangent refinement seek closer
  points. An interior sample negative in both fields establishes overlap.
  `relation` distinguishes `intersecting`, `touching`, `separated` and
  `unknown`. Use `minimumSeparationMM`, `closestPointsMM`,
  `collisionRegionsMM`, `sampledOverlap` and `clearanceViolation`.
  Unresolved separation and its violation status are null. The numerical
  contact tolerance is 0.0000001 mm. Accuracy depends on the sampling grid
  and input fields.
- **Surface.** Supply `{type: "spatial.surface", id, originMM, direction, alignTo?}`.
  Start outside material. A ray with a step of one bounds diagonal divided by
  4,096 locates the first entry. Bisection refines the hit. The field gradient
  gives the outward unit normal. The first exit along the inward normal gives
  local `wallThicknessMM` and `oppositePointMM`, including for oblique rays.
  `alignmentDegrees` is the angle between the outward normal and `alignTo`
  from 0 to 180 degrees. A missed entry is an error. Missing exit or alignment
  information yields null.
- **Interpretation.** All field reports use sculpture-world mm and carry
  `approximate`, `effectiveResolutionMM` and warnings. Check `belowResolution`
  on pair and print reports. A sampled minimum can miss a closer point or
  a narrow intersection. Compare measurements with the intended mating
  surfaces. A lid resting on the rim can have a zero global gap and a positive
  radial gap at the same time.

## 15.2 · Placement and preview

Use `dryRun: true` in placement or design options. For example, a controller can
show exactly how the current reference would move before applying the result.

```ts
const request = { type: "centre" as const, componentId }
const expectedRevision = api.revision
const draft = await api.place(request, { expectedRevision, dryRun: true })
if (draft.ok) {
  showOffsets(draft.value.placement.moves, draft.value.placement.warnings)
  // Invoke from the host's Apply handler after review.
  onApply(() => api.place(request, { expectedRevision }))
}
```

- `centre` takes an optional list of distinct `axes` and defaults to X/Z.
  `align` matches `anchor` to `targetAnchor` on one `axis`, with an optional
  signed `offsetMm`. The anchors are `min`, `centre` and `max`. The target
  anchor defaults to the moving anchor. Use `targetId` for a second reference
  in the same frame. Omit it for the enclosure cavity or unhosted world origin.
- `distribute` takes `kind` of `component` or `object`, an ordered `ids` list,
  `axis` and positive centre interval `intervalMm`. The first centre stays fixed.
  Up to 12 references or 25 independent modelling objects can participate.
  Object centres use evaluated world mesh bounds. Group live Boolean operands
  with their targets. Parent/child selections and fixed-pivot radial arrays
  cannot translate independently and are refused.
- Reference bounds include preset housings. Custom keep-outs are inspected
  separately. A hosted board uses its unscaled host frame. A snapped board's
  vertical movement adjusts its gap. Base clearance fields give signed wall,
  floor and reserved lid margins. Negative values flag envelope conflicts.
  Moving an unconstrained board leaves linked features at their existing
  positions. Review a refit before projecting them again. Use the constraint
  recipe below for a simultaneous board and feature update.
- Multiple reference moves call `replaceComponentReferences` once.
  Object transforms use one `ModellingAPI.batch`. Dry runs publish no layers,
  selection changes or history. The editor's normal limits and locks apply.

## 15.3 · MCP and review

Restart the local development bridge and reconnect the stdio client after
upgrading. Check `get_capabilities.featureAvailability.intelligentModelling`
and the live schemas in `tools/list`. Phase 15 tools use the current
`expectedRevision`. Spatial, print, manufacturing, assembly, semantic and design inspections and
correction verification work under a read grant.
Direct placement and design accept `dryRun`, `transactionId` and
`waitForApply`. Supply a unique transaction ID for a background request
and poll `get_transaction`. Use a fresh ID when committing after a preview.

With **Review before applying**, or when review is requested, use
`propose_modelling` with a title, description and recipe. Wrap placement as
`{type: "placement", request}`. Pass a design recipe directly. Long previews
can set `waitForPreview: false` and poll `get_proposal`. The browser displays
the plan and source report. A design proposal also supports
`capture_enclosure_preview` by proposal ID, including X-ray and solid modes.
Placement review reports numerical offsets. Only the browser can approve.
Use `apply_approved_proposal` on the retained plan, or `cancel_proposal`.
The existing expiry, project ownership, busy state, permission revocation,
cancellation and receipt replay rules apply. A retry cannot apply the same
approved plan twice. See the [local MCP guide](PHASE_7_3_LOCAL_MCP.md).

## 15.4 · Parameterised construction

[Design recipes](../src/design-recipes.ts) use the same mounting and opening
calculations as desktop controls and the earlier component feature tools.

- `house-component` takes an unattached, visible, full-size `componentId`,
  complete [enclosure parameters](PHASE_7_1_ENCLOSURES.md), `gapMm` and
  optional `mounting` and `openings`. X/Z and board rotation are retained.
  The new base and lid, floor snap, linked posts, bores and cutters share
  one assembly checkpoint. The temporary base alias resolves both the
  feature associations and board host inside that transaction.
- `mount-component` takes a board on an existing `baseId` and `lidId` pair
  and at least one of the two feature inputs. Matching uses explicit component
  and connector IDs. Existing source IDs survive updates. Ambiguous links,
  manual opening changes, changed post counts and button assemblies need
  separate review. Omitted features are retained.
- `mounting` supplies `outerDiameterMm` and `boreDiameterMm`. One to four
  board holes generate upright posts and live bore cutters. Use a positive
  floor gap and rotation about Y only. `openings` is a list of connector
  IDs and measurements. Use preset `featureId` values from `inspect_components`.
  For a custom connector supply a unique ID, a board-local `facing` of
  `+X`, `-X`, `+Z` or `-Z`, and measured `x`, `y`, `z`, `width` and
  `height` from the board underside centre. Choose `rectangle` or `round`.
  Only documented preset fields can be omitted. The per-side horizontal,
  vertical and cable allowances are in mm. A round opening uses its width
  as the diameter. The rotated face must point squarely at a base wall and
  clear the floor and reserved lid region.
- These recipes generate the existing editable construction graph. Save
  native projects with the editor's display snapshot to retain references.
  Linked posts require at least v28. Saved constraints require v30.
  Undo history is session-local.

## 15.5 · Printability screening

Supply positive `minWallMM`, `minFeatureMM` and `minClearanceMM` with the
object ID. Add `otherId` to measure a second object. The bounded scan uses a
padded grid of at most 99³ samples, six-neighbour connectivity, and a budget
of 65,536 solid and void sections. Opposing normals and refined crossings
reduce errors from grazing chords. The shortest solid section estimates wall
thickness. The shortest void estimates internal clearance. The smaller of
the two estimates feature size. A separate pair report checks external gaps.

The report includes component count, sample spacing, minima and issue records
for thin walls, disconnected geometry, insufficient clearances and small
features. Each dimension issue gives a representative worst section or an
external pair measurement. Null dimensions mean the scan could not resolve
opposing faces. An empty field has zero sampled components and unknown
dimensions. Narrow, oblique and curved features can be missed. Check mesh
topology separately and measure a physical sample before relying on fit.

## 15.6 · Refined sections and STL comparison

[Precision analysis](../src/precision-analysis.ts) measures selected sections
of the evaluated geometry. Every probe starts with 16 intervals and refines
near material boundaries. The report gives crossing uncertainty in mm,
including a lower bound from contributing voxel spacing. This is a local
numerical estimate. Edges, voids between stations and manufacturing variation
can still affect fit.

```ts
const result = await api.analyse({
  type: "spatial.precision", id: baseId, otherId: lidId,
  scope: { kind: "lid" }, clearanceMM: 0.3, toleranceMM: 0.01,
  crossCheckSTL: true
}, { expectedRevision: api.revision, signal })
```

| Scope | Input and interpretation |
| --- | --- |
| `lid` | Matching friction-fit base and lid. Twelve radial side sections measure signed clearance. Four axial sections test the seat independently. Contact at the rim may coexist with side interference. |
| `face` | Supply a signed world axis such as `face: "-Y"`. Measure the first material section from that side through the bounds centre. |
| `region` | Supply world `centreMM`, outward `normal` and positive `radiusMM`. Five parallel probes use that radius as their reach in each direction. |
| `feature` | Use the base as `id` and a linked `sourceId` from enclosure inspection. Measure the opening on two axes through the wall or sample the bore at half post height. |

Use `otherId` and `clearanceMM` only for the lid. Tolerance defaults to
0.01 mm and accepts 0.001–1 mm. Read `status`, `confidence`,
`uncertaintyMM`, `intentionalContact`, `sampledPenetration` and
`clearanceViolation` together. A null result is unresolved. The optional
comparison exports each marked part in memory with the existing fast 192
STL path and maps the same lines into each STL's centred coordinates.
It checks the encoded triangles, including boundary locations and measured
widths. A discrepancy beyond tolerance yields `mesh_mismatch` and lowers
confidence. Missing crossings or inadequate resolution can yield
`insufficient_evidence`. A verified penetration takes priority.

## 15.7 · Persistent board constraints

On desktop, select a board attached to a base in **3D Components**. Open
**Board constraints**, set the floor gap and minimum nominal side wall,
choose whether to centre the board, then select **Preview constraints**.
Check the proposed coordinates, margins and number of linked refits.
**Apply constraints** commits the reviewed revision. Cancel or change an
input to discard the preview. **Preview release** and **Release constraints**
keep the solved geometry in place and restore free editing.

```ts
const recipe = {
  type: "constrain-component" as const, componentId, baseId, lidId,
  constraints: { centreXZ: true, gapMm: 5, minWallMm: 2.5 }
}
const expectedRevision = api.revision
const preview = await api.design(recipe, { expectedRevision, dryRun: true })
if (preview.ok && "constraintReport" in preview.value) {
  showConstraintReview(preview.value.constraintReport)
  onApply(() => api.design(recipe, { expectedRevision }))
}
```

The [solver](../src/component-constraints.ts) follows a one-way dependency
chain from the base parameters to the board pose, then to the linked posts
and openings. The base stores one constrained board. It must be upright and
full-size on an unscaled base. The optional `rotationYDegrees` rotates the
board before centring its envelope. With centring disabled, `positionXZMm`
can supply an explicit position in the base frame. Optional complete
`parameters` resize the enclosure in the same transaction. A normal
enclosure update also evaluates saved constraints. The minimum applies to
the nominal side wall. Inspect local thinning and cuts separately.

The solver reuses hole centres, chosen diameters, measured connector faces
and clearances. It rejects incompatible fits, duplicate links, manual
opening overrides and linked buttons. Standalone reference placement,
deletion and direct edits of driven sources are guarded. Set
`constraints: null` alone on the same board and pair to release.
The report records before and after envelopes and refitted attachment IDs.
The host commits the board and editable sources together or rolls them
back. [Native v30](NATIVE_PROJECT_FORMAT.md) retains the constraints across
reopen, recovery, import and duplication. Projects without constraints
continue to use their prior compatible formats.

## 15.8 · Assembly and accessibility

[Assembly analysis](../src/assembly-analysis.ts) samples straight paths in
the base frame. Supply a matching seated pair and a visible, upright,
full-size board. The following dimensions are example inputs in mm.

```ts
const access = await api.analyse({
  type: "assembly", baseId, lidId, componentId, featureId: "usb3",
  clearanceMM: 0.2, screwDiameterMM: 1.8, screwdriverDiameterMM: 4,
  plugWidthMM: 10, plugHeightMM: 8, plugDepthMM: 20, cableDiameterMM: 4
}, { expectedRevision: api.revision, signal })
```

- Board insertion and removal assume the lid and fasteners are off.
  Keep-out checks also inspect the closed housing. The seated board can
  touch its linked posts.
- Each linked hole gets a vertical screw shank and driver check. The shank
  reaches mid-bore. Head size, threads and bottoming remain unchecked.
  A Boolean cutter can end just outside the post. Near this cap a positive
  field sample may underestimate the actual radial gap. The shank check
  refines tight readings by probing outwards in 24 directions at the same
  height. Material penetration remains a collision.
- The selected opening defines the plug axis. The cable exits behind the
  seated plug. Enter actual dimensions where known. Missing width or height
  uses linked face measurements. Missing depth, tool diameters, stale links
  or ambiguous connector choices can yield `unknown`.
- Friction-fit lids lift vertically. Sliding lids move toward the front.
  Reversed paths reuse the same sweep with the opposite direction.

Each check includes status, direction, travel, samples, resolution, closest
sample, obstacle and world-space witness where available. Review
`belowResolution` before interpreting a `clear` sample. Obstacles include
the evaluated base and lid, preset housings and declared volumes on visible
base-mounted references. Loose scene objects, lid-mounted references,
angled approaches and cable bends remain outside this check.

## 15.9 · Intelligent corrective actions

In **3D Components**, select a board attached to a committed enclosure base.
Open **Review corrections**. Enter your screw diameter if known, the required
radial clearance, the minimum post wall and the enclosure wall limit.
Choose **Inspect and suggest**, select a candidate and review the proposed
dimensions and remaining findings. **Preview with STL** also evaluates post
sections on the fast mesh. A failed or incomplete STL check disables Apply
for that choice during review. Apply explicitly or cancel. Use **Verify
with STL** to check the committed result. One Undo restores the prior sources
and board relationships.

The [issue detector](../src/design-issues.ts) combines source dimensions,
link poses, enabled Boolean operations, component bounds, sampled assembly
paths, local wall sections and connected components. Findings carry an ID
derived from kind and target, confidence and available evidence in mm.
Reference bounds use the base frame. Sample witnesses are in world space.
An inspection takes the following inputs.

```ts
const input = {
  baseId, lidId, componentId, featureId: "usb3",
  screwDiameterMM: 1.8, clearanceMM: 0.2,
  minPostWallMM: 1.5, minWallMM: 2.5
}
const expectedRevision = api.revision
const suggestions = await api.suggestCorrections(input, { expectedRevision, signal })
```

`featureId` restricts the connector check. Omitting the screw diameter skips
shank clearance and leaves only wall evidence for the posts. The screw
threshold is the shank diameter plus twice the requested radial clearance.
PCB holes and obstacles on the insertion path are checked independently.
When another component blocks one screw, increasing the post bore can
resolve a diameter finding while the obstruction remains visible. Resizing
a printed post cannot enlarge a hole in a purchased board.

The [correction engine](../src/design-corrections.ts) generates bounded
alternatives from existing construction features.

- Try the required bore diameter rounded up to 0.001 mm, then add 0.1 and
  0.2 mm to that diameter as separate trials. Increase the outside diameter
  where necessary to retain the requested post wall.
- Refit stale posts or reseat detached posts from their linked hole centres.
  Reproject a displaced connector cutter using its saved measurements.
  Replacing manual opening changes is identified in the preview.
- Enlarge the nominal side wall while preserving the cavity and inner corner,
  or increase height for lid clearance. Reproject linked openings as needed.
- Try centring and translations to clear the observed neighbouring component
  on either side of X or Z. Preserve the floor gap and enforce saved constraints.
  A temporary placement does not install a new constraint.

Each alternative runs on a draft through the same assembly transaction used
for editing. Discard alternatives that fail to resolve a target, introduce
or worsen findings, lose coverage or violate a constraint. Rank by fewer
new findings, more resolved findings, higher confidence, fewer changes to
design intent, smaller dimensional change and finally the stable candidate
ID. Ranking is based on the model. Export sampling is optional and can
change the decision. Some local thin sections, arbitrary islands, blocked
paths and incompatible PCB holes require manual review.

The caller selects a returned `{type: "correction", input, candidateId}`.
The host regenerates the changes for each preview and commit. It accepts no
client-supplied edits, scores or verification results in the recipe.
Only a successful preview of that recipe at the same editor revision enables
local application. The transaction repeats checks on an isolated view of
the staged sources before publishing. Failed validation, permission loss
or cancellation rolls back the complete edit. Existing feature IDs and
associations remain editable and use the existing native project format.

MCP suggestions and previews require edit access for isolated dry runs.
Pass `crossCheckSTL: true` at the top level of `preview_correction` or
`verify_correction` to check the exported post sections. Use a unique
`transactionId` with `waitForApply: false` for suggestions and STL checks.
Poll `get_transaction` until the status is `previewed`, or use
`cancel_transaction`. The five-minute job budget is independent of the
short bridge request deadline. The desktop can hold the last viewport
frame while processing a correction. Input, cancellation and revision
checks continue. Send the chosen recipe to `propose_modelling` for a
separate model preview. Set `waitForPreview: false` and poll
`get_proposal` when staging a large change. Use `start_preview_job` with
the proposal ID for a background X-ray draft. Only the user can approve
the exact plan in the browser.
Corrections have no direct MCP apply tool. After `apply_approved_proposal`,
call `verify_correction` using the receipt revision. Verification checks
current geometry against the recipe thresholds and can run after reopening.
It does not attest to which operation produced the geometry.

Verification distinguishes `verified`, `remaining_issues`,
`insufficient_evidence` and `mesh_mismatch`. Review `coverage`, `access`,
`warnings` and individual post measurements. A model check covers the
selected inspection scope. The optional [STL check](../src/post-verification.ts)
measures the base's linked posts on the fast 192 export. It samples eight
diameters at 25% and 75% of each post height. Each line must resolve both
walls. Clearance uses the nearer bore edge relative to the board hole axis
minus the shank radius. A wide bore can still have too little clearance on
one side. The rest of the mesh, intermediate sections, printer behaviour,
hardware tolerances and final fit require their own checks.

## 15.10 · Semantic model

Select a post in **Layers** and open **Layer role and purpose**. Expand
**Linked objects** to find its board, base, bore and mounting hole. Hole
coordinates are in the board's local frame in millimetres. Use **Set
intent** to add a short description, for example “Keep this post clear of
the cable clip”. **Clear intent** restores the construction description.
Both changes support Undo and Redo.

The [semantic model](../src/semantic-model.ts) reads the current hierarchy,
enclosure recipes, Boolean operations, reference presets, constraints and
feature associations. It works on older projects. Changing a layer name
does not change its role. Reading the model creates no voxels, history
entries or additional persisted links. Every query returns a detached
snapshot at the requested revision.

```ts
const expectedRevision = api.revision;
const result = api.inspectSemantics({
  expectedRevision, focus: { kind: "layer", id: postId },
});
if (result.ok) {
  const { nodes, relationships } = result.value;
  const [post] = nodes;
  const alignment = relationships.find(link =>
    link.from === post.key && link.kind === "aligned_with" && link.status === "current");
  const hole = nodes.find(node => node.key === alignment?.to);
  if (hole?.kind === "hole") console.log(post.baseId, post.componentId, hole.holeLocalMM);
}
```

The version 1 report contains `projectId`, `nodes`, `relationships` and
`warnings`. Join `from` and `to` to the opaque node `key` within the report.
Use the object's `id` for commands. Omit `focus` for the whole model, or
specify a layer, group or component to receive that node first, its direct
neighbours and the links among them. A hole belongs to a board and a
zero-based slot in its ordered hole pattern. A preset connector belongs
to a component and feature ID. User-measured ports also include the opening
ID because several ports can share a name. Reinspect after edits or duplication.

| Source | Direction and meaning |
| --- | --- |
| Post | `supports` the PCB, `aligned_with` a hole, `attached_to` and `adds_to` the base |
| Bore | `cuts` its post and shares the hole alignment |
| USB opening | `cuts` the base and is `aligned_with` the connector |
| Board | `attached_to` its host, optionally `controlled_by` the base's constraints |
| Hole or connector | `part_of` the board |
| Lid | `paired_with` a uniquely matched base |
| Printable plunger | `actuates` a button and is `aligned_with` its opening |

The saved source order pairs each post and bore with a mounting slot.
[Link validation](../src/semantic-links.ts) also drives design issue checks.
It compares the current board, host, source profiles, poses and enabled
Boolean operations with the saved feature. Treat an alignment or support
as valid only when its status is `current`. A changed source can make the
whole mounting pattern `stale`. Other statuses include `missing`, `manual`,
`unlinked` and `disabled` for an inactive Boolean. Check reasons and
warnings. Printable buttons also check the cap, shaft and optional
retainer pair against the measured opening and their Boolean operations.
Missing targets never produce dangling edges. A current link
describes the construction. Use fit, assembly and STL checks for clearance.

`editability.via` describes the editing route for geometry. Host permissions,
locks, constraints and revision checks still apply at execution. A layer's
optional `semantics` holds a descriptive custom role and purpose. The
machine role stays intact. Only annotated projects require
[native version 31](NATIVE_PROJECT_FORMAT.md#version-31-layer-intent).
Worker recovery and Library copies preserve intent. Library duplication
remaps the complete construction to fresh IDs. Duplicating an individual
attachment in Layers makes an independent copy with its own sources and
no live board association.

MCP clients can call `inspect_semantics` with read access. To request
review of an annotation, use `propose_changes` with a title, description,
`expectedRevision` and the following step. The browser shows the exact
role and purpose. After approval, call `apply_approved_proposal` once.

```json
{ "command": { "type": "object.semantics", "id": "<post ID>",
  "semantics": { "role": "support", "purpose": "Keep this post clear of the cable clip" } } }
```

## 15.11 · Manufacturing profiles

Open **Export → Manufacturing profiles** and choose an object or printable
part. To reproduce the example, select the USB housing base, select the lid
under **Check fit against**, enter a 1.8 mm screw diameter and keep the +Y
build direction. Choose **Inspect model**. Expand **Limits and test coupons**
to edit settings, or choose **No comparison** for a single profile.
**Download profiles** saves a JSON array of one or two complete profiles.
**Load profiles** validates that array before replacing the form values.

Sculpting stays the default. The [panel](../src/manufacturing-ui.ts) loads
on first expansion. Inspecting is an explicit read at 1:1 project scale.
The tool never adds constraints, rotates the model, changes dimensions,
prepares an export or writes the Undo stack. Changing the target or inputs
clears the results. Closing the panel cancels the inspection. Profiles are
separate from project files, recovery data and slicer settings.

### Shared inspection contract

```ts
const result = await api.analyse({
  type: "manufacturing",
  id: baseId,
  otherId: lidId,
  buildAxis: "+Y",
  screwDiameterMM: 1.8,
  profiles: ["fdm", "resin"],
}, { expectedRevision: api.revision, signal });
if (result.ok && result.value.type === "manufacturing") {
  for (const difference of result.value.differences) console.log(difference.message);
}
```

MCP callers use `inspect_manufacturing` with the same fields except
`type`, plus `expectedRevision`. Read access is sufficient. The optional
`otherId` selects an independent object or a matching friction-fit lid.
The optional `screwDiameterMM` checks linked PCB posts on the selected base.
An omitted build direction means +Y. Choose any signed X, Y or Z axis
pointing away from the build plate in sculpture coordinates.

Supply one or two preset names or full [profile objects](../src/manufacturing.ts).
A custom profile needs a `name`, a `process` of `fdm`, `resin` or `other`
and all six limits. The following example values illustrate how to compare
two sets of assumptions. Calibrate them for the printer, orientation and material.

| Setting | FDM example | Resin example | Interpretation |
| --- | ---: | ---: | --- |
| `minWallMM` | 1.2 | 0.6 | Minimum wall, including post walls |
| `minFeatureMM` | 0.8 | 0.4 | Minimum solid or void width |
| `minClearanceMM` | 0.35 | 0.08 | Surface gap or per-side screw clearance |
| `holeCompensationMM` | 0.2 | 0 | Signed diameter allowance, positive for undersized holes |
| `maxBridgeMM` | 20 | 5 | Longest permitted unsupported span |
| `maxOverhangDeg` | 45 | 35 | Maximum angle from vertical, 90° for a flat underside |

The [printability sampler](../src/printability-analysis.ts) evaluates one
bounded grid for both profiles. [Support analysis](../src/manufacturing-support.ts)
uses it before the connectivity pass reuses its memory. It skips the first
occupied plane and probes up to 32,768 transitions into solid. Horizontal
ceilings with material underneath both ends count as bridges. The shorter
supported span wins when both transverse axes qualify. Other undersides
use the field gradient to measure overhang. Diagonal anchors, oblique and
sub-grid features can be missed. This is a screening model without slicer
toolpaths or generated supports.

[Fit analysis](../src/manufacturing-fit.ts) uses local sections for
friction-fit lids to separate intended seating contact from side clearance.
It uses the spatial pair inspection for unrelated objects. Linked mounting
posts reuse the source section checks from 15.9. Stale links, incomplete
sections and unsupported lid types produce warnings or unknown values.
The report includes grid resolution, sample counts, positions of extrema,
hole identifiers, threshold values and check statuses of `ok`, `issue`
or `unknown`. A null span or angle means no matching surface was resolved.
The `differences` list compares checks that changed status. Both sets of
limits and predictions remain in `results` even when the statuses match.

### Comparing and calibrating the example

On the saved Pi 4 housing, a 15.22 mm USB bridge met the 20 mm example
limit and exceeded the 5 mm limit. The 0.300 mm lid gap missed the 0.35 mm
target and met the 0.08 mm target. With a 1.8 mm shank, the four 2 mm bores
gave predicted radial clearances of 0 mm and 0.1 mm respectively. That
accounts for six changed checks. Turning the lid from +Y to −Y in the
inspection removed its sampled 57.4 mm bridge and 90° overhang.

1. Run `node scripts/manufacturing-coupon.mjs`. The generator saves an
   editable project, a Z-up STL and the digital verification report under
   `work/phase-15/manufacturing/hole-coupon.*`. The plate is 25 × 10 × 4 mm
   with three through holes of 2, 3 and 4 mm.
2. Print the STL at 100% in millimetres using the intended process. Measure
   a hole and enter the nominal and measured diameters under **Calibrate
   with a hole coupon**. The optional `coupon` object uses
   `nominalDiameterMM` and `measuredDiameterMM`. Their difference replaces
   the manual allowance. Predicted bore diameter subtracts this allowance
   from the measured model diameter. Radial clearance subtracts half.
3. Use another hole under **Validate with a second hole**. The optional
   `validationCoupon` uses the same two fields plus `toleranceMM`. If the
   absolute prediction error exceeds tolerance, the report flags the
   calibration and marks the affected hole and screw predictions unknown.
   Save the tested profile as JSON. Check the final mesh and the physical
   assembly separately. One diameter offset cannot characterise every
   hole size or orientation.

## 15.12 · Desktop and WebXR visual inspection

Open **Build → Assembly → Visual inspection** on desktop.
Choose a visible layer, part or group. Click the model to
probe a surface. Right drag and zoom still control the view. Escape,
**Close inspection** or switching tools releases the canvas. Choose
**Sculpt** to resume with the same brush. In WebXR
hold the Support stick down, open **World → Visual inspection** and
use the Tool trigger to cycle controls or point away from the panel at
the model. Release the Support stick to return to the brush. A held
trigger must be released before a new stroke starts.

| Mode | Interaction and evidence |
| --- | --- |
| Point probe | A click or trigger pull returns a local surface normal, point and approximate thickness along the inward normal. |
| Wall thickness | Set a minimum in mm and run the scan. Teal meets the threshold, amber falls below it and grey marks an unresolved distance. Point at a sample to read it. |
| Clearance | Select a second independent object. Red indicates a shared interior. Touching alone gives a zero gap. Counts describe samples and can include several points on one overlap. |
| Section | Choose a sculpture axis and a percentage across the first object's bounds. Cyan and lavender show occupied cells in that plane. Red cells contain both solids. Empty space stays transparent. |
| Design issues | Choose an enclosure base, matching lid and attached board. Supply a measured screw diameter or leave it unknown. Pick a marker or select a finding in the list. A white halo identifies the current issue. |

The [entry point](../src/inspection-port.ts) loads one
[session](../src/visual-inspection.ts) on request. The [desktop controls](../src/inspection-ui.ts)
and [XR menu](../src/xr-visual-inspection.ts) share the same choices,
issue IDs and actions. Each pointing ray passes through the inverse
sculpture transform and project calibration. Movement or hover never
starts a scan. The [overlay](../src/inspection-overlay.ts) lives in a
temporary sibling of the model groups. Its instanced markers, section
plane, witnesses and ghosts have no place in the project, history, brush
hit tests or export meshes. Closing or losing tracking aborts pending work
and disposes the scene resources. A new revision or calibration invalidates
results before another action. The host waits for a live transaction to
finish before observing its revision.

### Sample contract

```ts
const map = await api.analyse(
  { type: "visual", mode: "clearance", id: base, otherId: lid, thresholdMM: 0.3 },
  { expectedRevision: api.revision, signal },
);
const section = await api.analyse(
  { type: "visual", mode: "section", id: base, axis: "y", position: 0.5, thresholdMM: 0 },
  { expectedRevision: api.revision, signal },
);
```

For MCP, send these fields without `type` alongside `expectedRevision`.
`inspect_visual` requires only read access. It returns data without
opening a panel. `thresholdMM` ranges from 0 to 1000. Only `section`
takes `axis` and `position`, a fraction from 0 to 1. The defaults are
Y and 0.5. Use `otherId` for clearance and optionally for sections.

The [sampler](../src/inspection-samples.ts) reuses evaluated SDFs and
the printability grid. It retains up to 1,280 surface samples including
pair evidence, or up to 44 × 44 section cells. Each entry has `pointMM`,
`normal`, `status`, nullable `valueMM` and an optional `oppositeMM`.
Interior and section normals orient the marker. The result includes
`minimumMM`, counts, nominal `spacingMM`, `effectiveResolutionMM`,
bounds and warnings. Missing values stay unknown. A wall measurement
follows the first resolved exit. Clearance combines local projections
with a pair search so a completely embedded object can still be detected.
Both paths check projected points for a genuine material boundary.
Coincident Boolean cutters can leave a zero field where material is absent.
Thin, grazing or sub-grid features can still be missed.

### Reviewing the fixture

Open `USB-housing.form`, choose **USB housing Base** and run **Design
issues** with a 1.8 mm screw. The review uses the existing 0.2 mm radial
clearance, 1.5 mm post wall and 2.5 mm side wall examples. A 2 mm bore
needs at least 2.2 mm nominal diameter for that gap. Select the bore
issue and choose **Preview correction**. Gold outlines mark previous
sources. Cyan shows the proposed sources, including cutters. A moved
PCB uses its oriented substrate box. Issues without a measured witness
use the source centre. The list can distinguish coincident markers.

The preview evaluates an isolated draft and reports resolved, remaining
and new issues. **Dismiss preview** clears the ghost. **Apply correction**
rechecks that recipe at the same revision and commits one editable
transaction. **Undo correction** is available while it is the latest edit.
Normal Undo and Redo remain available after closing. Use the separate
STL check in **Review corrections** before relying on a printed fit.

## Acceptance fixture and reproduction

The [Pi 4 fixture](../scripts/fixtures/intelligent-enclosure.mjs) takes a
component ID so the same workflow can run in different projects. It uses
four holes, a USB 3 connector, a 100 × 64 × 30 mm cavity, 5.5 mm floor gap,
6 mm posts with 2 mm bores and a 0.3 mm nominal lid gap. The connector Y
and allowances are example inputs.

```sh
npm test -- spatial-analysis intelligent-placement intelligent-modelling printability-analysis precision-analysis constraint-format assembly-analysis post-verification design-issues correction-alternatives semantic- manufacturing
npm test -- inspection-samples inspection-overlay visual-inspection
npm run check
node scripts/intelligent-enclosure.mjs
node scripts/example-correction.mjs
node scripts/example-semantics.mjs
node scripts/example-manufacturing.mjs
node scripts/manufacturing-coupon.mjs
node scripts/manufacturing-browser-smoke.mjs
node scripts/visual-inspection-browser-smoke.mjs
node scripts/component-references-browser-smoke.mjs
node scripts/agent-smoke.mjs --intelligent
```

The production browser tests need the build from `npm run check`. The
development smoke uses a disposable Chromium session, loopback port 5271
and the real stdio adapter. It leaves X-ray PNGs and structured measurements
under ignored `work/phase-15/browser/`. It reviews and approves centring,
building the housing, constraining the board, correcting the bores and annotating a post separately, then undoes
each edit. The [headless example](../scripts/intelligent-enclosure.mjs)
creates a v30 project and JSON report in `work/phase-15/`. It changes the
floor gap from 5.5 to 5 mm and measures the reopened 14-source project.

The [semantic example](../scripts/example-semantics.mjs) saves an annotated
`USB-housing.form` and `model.json` under `work/phase-15/semantics/`.
It checks every post against its board, mounting hole and host, and the
opening against USB 3, after reopening and after Library duplication.

The [profile comparison](../scripts/example-manufacturing.mjs) reopens
that project read-only and writes `comparison.json` and importable
`example-profiles.json` to `work/phase-15/manufacturing/`. The
[desktop smoke](../scripts/manufacturing-browser-smoke.mjs) also checks
real strokes, Undo, retained brush settings and on-demand module loading.

The [inspection smoke](../scripts/visual-inspection-browser-smoke.mjs)
checks the rendered map, marker removal, probes, sections and a correction
round trip. It saves screenshots under `work/phase-15/visual/`. To compare
idle sculpting, preserve the previous production `dist` under `work/`
before rebuilding. Pass that directory to
`node scripts/benchmark-inspection-idle.mjs <previous-dist>`. It alternates
build order and measures frame intervals during the same Subtract strokes
and the delay from pointer down to the next frame callback. These Chromium
measurements exclude headset tracking and display latency.

| Centred fixture observation | Result |
| --- | --- |
| X/Z translation | −1.55 / −1.25 mm |
| USB opening | Right wall, 15.22 × 17.40 mm |
| Probe from below | 3.00 mm floor, normal [0, −1, 0], 0° to requested axis |
| Connected base | One body, approximately 2 mm minimum post wall and 2 mm bore |
| Print scan | 218,889 samples at 1.093 mm spacing |
| Base and lid | Rim contact, no sampled interior overlap, 3.3125 mm pair spacing |

With a 0.3 mm threshold on the entire pair, the report flags
`insufficient_clearance` at the intended rim contact. The zero separation
there tells us nothing about the side gap. Its nominal 0.3 mm width is
below both scan spacings. The refined lid probes separately observed 0.300 mm
side gaps with a local 0.000625 mm numerical uncertainty. All twelve STL
side sections measured between 0.299997 and 0.300002 mm.

In the centred, constrained example, the first nominal 2 mm bore measured
1.993 × 1.967 mm in the fast STL. The original off-centre 5.5 mm fixture
measured 1.956 × 1.920 mm at its first bore. Both triggered a mesh mismatch
at 0.001 mm tolerance. The assembly test flags all four 1.8 mm screw shanks
at a 0.2 mm clearance target because the model provides only 0.1 mm per
side. The 4 mm driver, 10 × 8 × 20 mm plug and 4 mm straight cable cleared
the sampled paths. Printed fit and sustained headset performance remain open.

The [correction example](../scripts/example-correction.mjs) repeats the
centred 5 mm gap fixture with a 1.5 mm minimum post wall. The following
minima cover all four posts and 64 sections per export at 0.567 mm grid spacing.

| Model bore (mm) | STL bore (mm) | STL radial clearance (mm) | STL post wall (mm) | Meets both thresholds |
| ---: | ---: | ---: | ---: | --- |
| 2.0 | 1.880 | 0.030 | 1.991 | No |
| 2.2 | 2.113 | 0.139 | 1.899 | No |
| 2.3 | 2.204 | 0.185 | 1.842 | No |
| 2.4 | 2.291 | 0.238 | 1.792 | Yes |

The script explicitly selects 2.4 mm for this fixture, checks Undo and Redo,
reopens the native file and repeats the measurements. It writes
`USB-housing.form`, `evidence.json`, `base.stl` and `lid.stl` under
`work/phase-15/corrected/`. Export warnings for bore and opening dimensions
and a lid gap smaller than the grid spacing remain in the report.
