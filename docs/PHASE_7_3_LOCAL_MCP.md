# Phase 7.3 — optional local MCP access

[Phase 15 MCP measurements, placements, component designs and reviewed corrections](PHASE_15_INTELLIGENT_MODELLING.md#153--mcp-and-review)

Use [`inspect_semantics`](PHASE_15_INTELLIGENT_MODELLING.md#1510--semantic-model)
with the current revision to trace attachments and check editability.
For a reviewed layer annotation, put `object.semantics` in `propose_changes`.

[`inspect_manufacturing`](PHASE_15_INTELLIGENT_MODELLING.md#1511--manufacturing-profiles)
takes a read grant, the current revision, an object ID and one or two
profiles. Include `otherId` for part fit or `screwDiameterMM` for linked
post clearance. Review unresolved checks and the limits of sampling.

[`inspect_visual`](PHASE_15_INTELLIGENT_MODELLING.md#1512--desktop-and-webxr-visual-inspection)
returns the same sampled measurements used by desktop and WebXR. Pass
`expectedRevision`, `id`, `mode` and `thresholdMM`. Clearance requires a
second object. A section accepts an optional second object, axis and
fractional position. The read grant allows this query without changing
the viewport. Use `inspect_spatial` for a single pointing ray and
`inspect_design_issues` for stable issue IDs. Corrections still require
separate proposal review.

The development bridge uses the official `@modelcontextprotocol/sdk` stdio
server and Zod schemas. It delegates operations to the same `ModellingAPI`,
enclosure recipes and component helpers as the editor. See
[feature tools and limits](PHASE_7_2_FEATURES.md) for associative wall
cutouts, explicit floor mounting patterns and named frames.

## Enclosure previews for MCP clients

Restart the development agent server and reconnect the stdio adapter after upgrading. Approve the current tab and refresh the client's tool list. The server supplies startup instructions, tool descriptions and a machine-readable `get_capabilities.featureAvailability.enclosurePreview` entry. Confirm both new tools are listed and `scene_summary` returns `enclosurePreview`. Older running sessions can have stale schemas.

1. Call `scene_summary`. If `enclosurePreview.processing` is true, wait for `busy` to clear. If `enclosurePreview.pending` is true, keep the desktop draft intact. Ask the user to apply or dismiss it before changing the model. Independent captures use committed geometry. With editing permission, `set_enclosure_preview_mode` takes `expectedRevision` and `mode` to change the current desktop preview without applying anything.
2. With editing enabled, use `create_enclosure` with `parameters` and optional `features` for direct atomic creation. For an independent preview, call `capture_enclosure_preview` with `expectedRevision`, `parameters`, `features` and `mode`; it does not stage a proposal. For existing housings use `update_enclosure` with optional `parameters` and `featureChanges` for an atomic resize and attachment edit, or the individual feature tools. Dry-run before applying if desired. For long captures use `start_preview_job` and retrieve the PNG with `get_preview_image`.
3. If the user requests review before applying or checks **Review before applying** in Local agent access, use `propose_enclosure`. Wait for `awaiting approval`, then capture the proposal by `proposalId`. The exact staged proposal requires separate browser approval and `apply_approved_proposal`. After either workflow, use `inspect_enclosure` and capture at the **new** revision with `baseId` and `lidId`. Committed capture is available read-only. Use `inspect_parts` for fit and `start_diagnostics_job` for mesh topology.
4. Use `solid` for sampled geometry including sculpt detail, `xray` for translucent construction primitives and `technical` for edges and overall base dimensions in millimetres. The latter two show source shapes including cutting volumes, omit sculpt fields and do not represent the final surface. The renderer isolates the enclosure from unrelated scene objects. Image sizes are 256–512 px per side. Proposal captures support create, update, feature-set and feature-remove. For sculpt regions or component proposals inspect the proposal metadata and capture the committed pair after approval.

## Start and connect

1. Run `npm install` in the repository (Node 22+ recommended).
2. Normal editing: `npm run dev`. No bridge or MCP process starts.
3. Agent editing: `npm run dev:agent`. This starts Vite on **0.0.0.0:5173** and a
   loopback-only bridge for the MCP client. Open the editor via the machine's
   `.local` hostname or private LAN IP. On the host Mac, `localhost` and
   `127.0.0.1` also work. Browser agent traffic uses the editor's existing HTTP
   port. If 5173 is occupied, use `npm run dev:agent -- --port 5197`.
4. Configure the MCP client once with the adapter script path below. The server discovers
   the current session automatically through ignored `work/agent-session.json`.
   Credentials still rotate on every startup; no session path needs copying.
5. Configure your MCP client below and let that client launch the stdio server.
   `npm run mcp:agent` is the equivalent manual
   server entry point, but is intended to be launched by a client, not interactively.
6. Open the printed browser origin. Choose **Approve connection** in **Local agent
   access (development)**. This approves the current editor tab and shares scene
   metadata with local MCP clients holding this session credential. Default is read-only.
7. Check **Allow editing (includes Undo)** to allow writes. Uncheck it to revoke
   write permission; choose **Revoke access** to revoke all access. Revocation aborts
   in-flight cooperative operations. Closing or restarting an MCP client preserves
   the same browser and project grant. A new bridge session requires approval. These controls are development tools, not project data.

Only one browser tab owns the bridge at a time. Revoke the original tab before
approving another. Multiple MCP clients share the one approved session. Each adapter identifies its own outstanding request so closing one client leaves other clients and background jobs connected. The browser still owns the shared grant. Only one transport request is admitted at a time. This is local developer access, not an internet or multi-user security boundary.
The development editor and temporary bridge are reachable by devices on the local
network. Approve only a browser session you control and stop the server when finished.

## Codex

The examples use `pliant` as the local server label. If you already configured the adapter under a different label, keep that entry.

For a new connection, edit `~/.codex/config.toml` and replace the repository path in this example.

```toml
[mcp_servers.pliant]
command = "node"
args = ["/ABS/REPO/scripts/agent-mcp.mjs"]
tool_timeout_sec = 20
```

You can also run `codex mcp add pliant -- node /ABS/REPO/scripts/agent-mcp.mjs`.
Use an absolute Node executable if the app cannot find `node` on PATH. Refresh or
restart the client's MCP connection after changing its configuration. No Codex
configuration or permissions are modified automatically by this repository.

Configuration syntax follows [official OpenAI MCP documentation](https://learn.chatgpt.com/docs/extend/mcp).

## Cursor

Add to your local `.cursor/mcp.json` or user `~/.cursor/mcp.json` (use a local configuration):

```json
{
  "mcpServers": {
    "pliant": {
      "command": "node",
      "args": ["/ABS/REPO/scripts/agent-mcp.mjs"]
    }
  }
}
```

Enable/restart the server in Cursor's MCP settings, then approve the browser connection.
See [Cursor MCP configuration](https://prod.cursor.com/docs/mcp).

## Tool contracts

The exact strict executable schemas are in [`scripts/agent-schemas.mjs`](../scripts/agent-schemas.mjs)
and are published by MCP `tools/list`. Unknown fields, nonfinite numbers, missing
units and unsupported commands are rejected before bridge admission. All mutations
require `expectedRevision` from the most recent scene/object result. All object
results use stable IDs and mm dimensions. Results are returned as both MCP text JSON
and `structuredContent`: `{ok:true, revision, value}` or
`{ok:false, revision?, error:{code,message}}`. Errors set MCP `isError`.

| Tool | Arguments in addition to `expectedRevision` for writes |
| --- | --- |
| `scene_summary` | `{}`; project ID, object count, calibration, busy state and revision |
| `list_objects` | `{}`; detached object metadata |
| `get_object` | `{id}`; primitive, hierarchy, flags, world/local pose, physical dimensions |
| `create_primitive` | `{unit, source}` |
| `update_primitive` | `{id, unit, source}`; primitive type must stay the same |
| `transform_object` | `{id, unit, transform:{position:[x,y,z], rotation:[x,y,z], scale:[x,y,z]}}` |
| `move_object` | `{id, unit, translation:[x,y,z], mode?:"by" or "set"}`; default adds a world-axis offset |
| `rotate_object` | `{id, rotationDegrees:[x,y,z], mode?:"by" or "set"}`; default composes world XYZ rotation about object origin |
| `scale_object` | `{id, scale:[x,y,z]}`; absolute world scale, preserving position/orientation |
| `get_connection_status` | `{}`; bridge/grant state, background busy state and next action, even before editor approval |
| `list_agent_jobs` | Optional `limit` (1–50, default 20); active and recent transactions, proposals, diagnostics and artifact job IDs and outcomes |
| `create_enclosure` | `{parameters, features?, dryRun?, transactionId?, waitForApply?}`; shell and up to ten feature definitions, one Undo |
| `update_enclosure` | `{baseId, lidId, parameters?, featureChanges?, dryRun?, transactionId?, waitForApply?}`; atomic dimensions and add/update/remove features |
| `get_transaction` / `cancel_transaction` | `{transactionId}`; progress, retained result or cancellation request |
| `start_preview_job` | `{jobId, capture:{type, options}}`; revision-pinned async scene/enclosure/print PNG |
| `start_save_job` | `{jobId, name?}`; background save of current project |
| `start_export_job` | `{jobId, format?, partId?, quality?, resolution?}`; native form or selected printable-part STL download |
| `get_artifact_job` / `cancel_artifact_job` / `get_preview_image` | `{jobId}`; artifact progress, cancellation or retained current PNG |
| `save_current_project` | `{name?}`; save current project in its bound Library record, optionally naming it |
| `export_current_project` | `{}`; request a native `.form` browser download |
| `preview_changes` | `{steps:[{command, as?:alias}]}`; isolated Phase 7.0 dry-run |
| `apply_changes` | `{steps:[{command, as?:alias}]}`; one logical Undo transaction |
| `undo` | no additional fields; undoes the editor's last action, including user actions |

For the canonical read → batch/proposal → browser approval → apply → bounds,
diagnostics and scoped-capture workflow, see the [Phase 7.5.1 agent guide](PHASE_7_5_1_AGENT_WORKFLOWS.md).
The guide includes the automated 90 × 40 × 20 mm holder body, three slot cutters
and wider-base example. `tools/list` is the executable schema source; call
`get_capabilities` after connecting to compare its tool inventory, build and
session identity. If these disagree with the MCP panel, refresh/restart the
client's MCP connection. Codex/Cursor cache behavior is client-owned.

`unit` is `mm`, `cm` or `in`. `source` is a strict union:

```json
{"kind":"box","width":20,"height":30,"depth":40}
{"kind":"sphere","diameter":20}
{"kind":"cylinder","diameter":20,"height":30}
```

Source dimensions must be positive, finite and at most 10,000 (in the specified
unit); the engine applies its tighter physical/aspect/resource limits. The adapter
also exposes capsule, torus and pyramid, plus zero-tip Cone via cylinder end parameters; rounded boxes remain available through
the existing enclosure API/UI. Translations are world coordinates in the explicit
unit, rotations XYZ radians, scale dimensionless. These do not move the VR workspace.

`steps` contains 1–64 safe Phase 7.0 commands (see the Phase 7.3.1 expansion below
and `get_capabilities`). Each adds a `type` field matching its command name. Optional
unique `as` identifiers match `[a-zA-Z][a-zA-Z0-9_]{0,63}`. An `id` may refer to an
earlier result as `$alias`. Preview IDs are provisional; apply the original commands,
not the preview IDs. Preview currently also requires editing permission because
the authoritative API gates dry-run. It validates source caches, not final evaluated
Boolean topology or physical printability. For separately approved modelling plans, use the [Phase 7.4 proposal workflow](PHASE_7_4_AGENT_PROPOSALS.md).

Example `apply_changes` arguments (replace the revision):

```json
{
  "expectedRevision": "LATEST_REVISION",
  "steps": [
    {"as":"box","command":{"type":"primitive.create","unit":"mm","source":{"kind":"box","width":20,"height":30,"depth":40}}},
    {"command":{"type":"object.transform","id":"$box","unit":"mm","transform":{"position":[150,0,0],"rotation":[0,0,0],"scale":[1,1,1]}}}
  ]
}
```

Enclosure parameters (all lengths in mm; recipe validation also checks geometric relationships):

```json
{
  "units":"mm", "name":"Enclosure",
  "innerWidthMm":24, "innerDepthMm":20, "innerHeightMm":14,
  "wallThicknessMm":3, "floorThicknessMm":3, "cornerRadiusMm":4,
  "lid":{"type":"friction-fit","clearanceMm":0.3,"lipDepthMm":4,"thicknessMm":3}
}
```

Names are 1–90 characters; lengths are finite and positive (corner radius may be
zero). Phase 7.1 requires 0.05–1000 mm and validates walls, rim, lip and clearance.
No save, load, export, arbitrary code, filesystem or network tools are exposed.
Agent changes participate in normal local recovery/autosave like manual edits;
the adapter cannot silently overwrite a manually saved `.form` project.

Scene capacity is now **16 independent layers**, shared by editor, recipes, connectors,
VR controls and native save/load. Existing voxel, triangle and memory budgets still
apply; 16 large/high-resolution sources may exceed those budgets. Projects containing
more than eight layers will be refused by older app versions with the eight-layer cap.

The convenience move/rotate/scale tools preserve unspecified pose components and use
the same revision-checked transaction. Rotate `by` composes a quaternion in world axes;
`set` replaces XYZ Euler orientation. It does not orbit the object around the world origin.
For a multi-step single Undo transaction, use `apply_changes` with full `object.transform`
commands.

`apply_changes` accepts strict commands for primitive creation/update, exact
world transforms, Boolean modifiers, linear/radial arrays, hierarchy and parts.
Use `as` aliases for created IDs and `$alias` references for dependent commands.
`propose_changes` stages this same supported command batch for separate approval
in the active browser. Proposal application cannot approve itself and produces
one Undo entry. Enclosure recipes execute directly through their standalone tools; `propose_enclosure` is available for optional exact-plan review. The internal expanded enclosure plan has a separate 256-command cap while generic caller batches remain capped at 64; the same actual layer, mesh, memory and feature limits still apply.

## Boundaries and errors

- The editor server checks the request host and browser origin before forwarding
  browser requests to the loopback bridge. The bridge requires distinct random
  256-bit browser and MCP bearer tokens. The browser token is delivered by
  same-origin discovery. MCP credentials are stored in a private temporary
  directory in a mode-0600 session file.
- Browser approval and write grants live in memory. No credentials, permissions or
  agent-specific data go into native projects, recovery metadata or production assets.
- 64 KiB caller request bodies; separate 512 KiB authenticated non-image result uploads for active delivered requests; 64-command caller batches; one in-flight request; 10-second browser
  operation deadline, 12-second bridge timeout, 15-second MCP HTTP timeout. Editor
  heartbeat expires after 2.5 seconds; 250 ms polling (subject to browser scheduling).
  Background-tab throttling may disconnect. Keep the approved editor visible.
- An interrupted request is never replayed. The browser aborts cooperative work on editor connection loss or local revocation. Closing a stdio adapter releases its own outstanding request; an admitted asynchronous operation can finish under the existing browser grant. Query `get_transaction` for an interrupted write with a transaction ID, or `get_proposal` for an interrupted reviewed change. Retained results include the commit revision, stable changes and part IDs. For direct modelling or dry-runs, a transaction ID and `waitForApply:false` support asynchronous application for up to five minutes, with `cancel_transaction` and polling. The receipt includes command progress and the current engine stage for expensive generation, baking or bounds evaluation. If a receipt ID was lost, `list_agent_jobs` identifies active and recent work even while scene queries are busy. Full results are retained for the newest 16 terminal jobs of each kind; older jobs keep compact outcomes, revisions and IDs. Transaction and artifact retry fingerprints remain for the project instance, and old IDs never start a duplicate job. A brief heartbeat interruption can reuse the same approved
  browser, project and bridge session for up to 30 seconds after heartbeat expiry.
- `permission_denied` / read-only: approve the tab and enable editing. `busy`: finish
  an existing stroke, modal, transform, project operation or transaction. `revision_conflict`:
  inspect again and rebuild the request. HTTP 401: old/wrong credential; restart agent mode and reload the editor. HTTP 403: wrong origin/host, expired or unapproved access. HTTP 409:
  another tab/request or an expired result. HTTP 400: malformed/schema-invalid request.
  HTTP 413: oversized request. `cancelled`: timed out or revoked; query before retrying.
- Closing an MCP client leaves the approved editor grant available to another client or a restarted adapter. Use the browser’s **Revoke access** control to clear the shared grant. Stopping Vite closes the bridge, settles pending transport work and deletes the temporary directory. Forced OS termination can leave an inert credential file; it has no running listener and can be deleted manually.

## Verify

```bash
npm run check
npm run test:agent
npx playwright install chromium
npm run test:agent:browser
npm run test:agent:codex
```

Browser smoke uses a fresh browser profile and port 5197, creates/inspects/transforms/
updates a real box through stdio MCP, checks editor rows, Undo and ordinary Redo after
disconnect, then verifies normal startup and scans the production assets from `npm run
build`. It never restores/discards existing browser recovery. Optional overrides:
`AGENT_SMOKE_PORT`, `AGENT_SMOKE_HOST` (use `127.0.0.1` if local DNS is unavailable), `PLAYWRIGHT_CHROMIUM_EXECUTABLE` (absolute Chromium executable).
Evidence/screenshots are written under ignored `work/phase-7-3/`.

## Disable or remove

Use **Revoke access**, stop the MCP client server, stop agent Vite, then use `npm run
dev`. Remove/disable the MCP client configuration. No application preference or
project conversion is needed.

Complete removal: delete `scripts/agent-*.mjs`, `src/agent-access.ts`,
`src/agent-browser.ts`, `src/agent-access.css`, `tests/agent-access.test.mjs` and this guide; remove the
`__AGENT_ENABLED__` dynamic-import block in `src/main.ts`, declarations in
`src/vite-env.d.ts`, conditional agent plugin/define in `vite.config.ts`, agent
scripts from `package.json`, and the `agent-access` entry in `scripts/compile-core.mjs`.
Run `npm uninstall --save-dev @modelcontextprotocol/sdk zod @playwright/test` to
update dependencies/lockfile, then `npm run check`. No sculpting engine, command API,
native codec or project schema needs modification.

WebMCP, Quest synchronisation, pairing indicators and cloud relay remain deferred.
[Phase 7.4 proposals](PHASE_7_4_AGENT_PROPOSALS.md) add separate desktop consent for supported batches.

Automatic discovery reads credentials afresh for every call, so an MCP process can
remain running while Vite restarts. Browser approval still starts read-only each
session. An explicit session-file argument remains available for isolated tests.
`CENTRA_AGENT_DISCOVERY_FILE` overrides the pointer location for isolated test servers.
Only the latest agent-enabled server in a checkout is discovered; use explicit paths
for simultaneous sessions. Cleanup from an older server cannot delete a newer pointer.

## Phase 7.3.1 expanded modelling tools — 2026-11-06

The strict schemas published by `tools/list` are authoritative. Added:

- `get_capabilities`: implemented tool names, batch command types, availability,
  units, limits and limitations. Read-only, but requires browser connection approval.
- `boolean_create`, `boolean_update`, `boolean_remove`, `get_booleans`,
  `list_booleans`. Update supplies the complete ordered modifier stack; change
  `enabled` to disable/enable and reorder the array to reorder evaluation.
- `array_create`, `array_update`, `array_remove`, `get_array`, `list_arrays`.
  Definitions are the engine's linear/radial definitions, including `scalePerItem`.
  Create may omit definition ID; update requires the returned ID. `unit` is required.
  `spacingModelUnits` is a legacy field name interpreted in that explicit unit;
  radial `pivot` uses the same unit. Radius is the source offset from that pivot.
  Axis is a nonzero vector; angles are radians; count is 1–16. There is no separate
  gap parameter in the authoritative array API. Linear spacing and radial angle/
  pivot provide its supported spacing controls.
- `group_create`, `object_parent`, `object_flag`, `object_duplicate`,
  `object_delete`, `object_rename`, `get_hierarchy`. Null parent detaches while
  preserving world pose. Group duplication is unsupported. Hierarchy snapshot
  transforms use model units; object metadata has explicit mm transforms.
- `part_define`, `part_assign`, `part_remove`, `part_clearance`, `part_mate`,
  `get_part`, `list_parts`, `inspect_parts`, `create_connector`. Physical assembly
  fields end in `MM`; normals and axes use model-world coordinates. Connector
  options include optional independent `socketPositionMM`.
- `inspect_enclosure`, `sample_enclosure`, `update_enclosure`; update takes
  `baseId`, `lidId`, complete `parameters` and optional `dryRun`. Existing recipe
  validation and generated-source preservation/refusals apply unchanged.
- `get_bounds`, `get_source_diagnostics`, `get_geometry_diagnostics`. Source
  diagnostics explicitly return `not_evaluated`. Evaluated diagnostics accept
  `id`, optional `otherId` and `clearanceMM`; STL topology requires a marked part.
  Topology describes the sampled exported mesh; clearance is approximate.
- Explicit `primitive_bake`, `boolean_bake`, `array_bake` tools; no implicit Bake.

Command tools use the command name with its dot replaced by underscore and accept
its documented fields plus `expectedRevision`. Existing friendly primitive and
transform tools remain compatible. `dry_run_changes` aliases `preview_changes`.
Both and `apply_changes` now accept every safe command type in `commandFields` in
`agent-schemas.mjs`, including grouping, flags, Booleans, arrays and assembly edits.
Named references work in nested reference fields through the authoritative API.
Results retain `changes.created/modified/deleted`, aliases and source-cache labels.
Connector generation, part inspection, selection and enclosure recipes are excluded
from batch schemas; connector and enclosure calls retain their own atomic engine
transactions. No adapter transaction implementation was introduced.

For example, append this to a batch after creating aliases `body` and `cutter`:

```json
{"command":{"type":"boolean.create","id":"$body","sourceId":"$cutter","operation":"difference"}}
```

Standalone equivalent (use actual IDs and the latest revision):

```json
{"expectedRevision":"LATEST_REVISION","id":"BODY_ID","sourceId":"CUTTER_ID","operation":"difference"}
```

Geometry queries and sampled inspection are read-only. `inspect_parts` additionally
requires an exact revision; it uses the same bounded diagnostics path and can return
primary-part topology too. Dry-runs still require editing permission. All mutations
retain backend effective visibility/lock checks and explicit show/unlock recovery
semantics. The bridge's existing authentication, origin checks, deadlines, size,
cancellation and editor-lifetime controls are unchanged. Capability limits are
admission ceilings, not guaranteed simultaneous capacity. No actual printer fit
or physical Quest acceptance is claimed.


## Phase 7.4 plan tools — 2026-11-06

See [proposal usage and exact limitations](PHASE_7_4_AGENT_PROPOSALS.md).
`propose_changes` accepts `{expectedRevision,title,description,steps}` and returns
an isolated preview plus proposal ID. `get_proposal`, `cancel_proposal`, and
`apply_approved_proposal` accept only `{proposalId}`. Only the browser user can
approve; no MCP tool can approve or edit retained commands. Editing means cancel
and submit a revised plan, with a new preview and consent. Approval expires after
two minutes and never overrides stale revision/editor identity or write permission.
All ordinary immediate write tools operate with editing permission. Optional standalone `propose_enclosure` reviews require exact browser approval. Connectors remain standalone direct transactions.


Desktop access now starts behind a small sparkle button in the lower-left corner.
Click it to approve the connection or review a plan; the green dot indicates an
approved connection. Incoming proposals never open the panel automatically. Enabling
editing collapses it. Per-plan approval remains separate from the general write grant.


## Tapered cylinders and source scaling — 2026-11-06

Primitive create/update and command/proposal batches accept cylinders with independent
end diameters, for example `{ "kind":"cylinder", "topDiameter":10,
"bottomDiameter":20, "height":30 }` in the request's explicit unit. Top means local
+Y, bottom local −Y. Legacy `{kind:"cylinder",diameter,height}` still creates a straight
cylinder. If `diameter` is supplied with one end override, the other end uses that
legacy diameter. Inspection includes the resolved legacy fallback and explicit ends.
Either cylinder end diameter may be zero; at least one must be positive. Dimension/aspect/resource limits remain; elliptical ends are excluded. Use tapered sources as editable
Boolean cutters for flared/countersunk openings.

`scale_primitive({expectedRevision,id,factors:[x,y,z]})` multiplies local source
dimensions in one Undo transaction and preserves pose. Boxes allow independent XYZ;
cylinders allow independent axial Y and radial X/Z with X=Z, preserving both end
radii proportionally; spheres/ellipsoids allow independent XYZ dimensions. This differs from `scale_object`,
which sets world scale and retains the engine's uniform-transform edit restrictions.
For an approved proposal, supply the desired dimensions through `primitive.update`;
`scale_primitive` is a convenience immediate tool, not a new batch command type.

Tapered source/original metadata writes native `.form` v17. Existing projects without
those fields retain their earlier versions. Older apps refuse v17 rather than showing
a straight cylinder with the wrong geometry. Current native open, recovery, Undo/Redo
and source geometry use the same validated source contract.


## Stretched spheres / ellipsoids — 2026-11-06

The sphere source now supports independent local dimensions, including through strict
primitive command schemas and approved proposal batches:

```json
{"kind":"sphere","width":40,"height":20,"depth":10}
```

The request still supplies explicit `unit`. Legacy `{kind:"sphere",diameter:20}`
remains a round sphere with byte-compatible source sampling. Optional `diameter`
is a fallback for unspecified dimensions; if it is absent, all three dimensions
must be present. Returned validated metadata resolves the fallback diameter too.
`scale_primitive({expectedRevision,id,factors:[1.5,1,2]})` stretches each local sphere
axis independently while preserving pose and stable ID, with one Undo entry.
Use `primitive.update` with explicit dimensions inside an approved plan. World
`scale_object` edits still require uniform XYZ; source dimensional stretching is the
supported path. This does not change arbitrary sculpt-layer/group affine scaling.

Desktop Primitives and VR numeric fields show Width, Height and Depth for spheres;
source Scale handles edit the individual local axis. Unequal dimensions are evaluated
as an ellipsoid by a bounded 56-iteration closest-point distance solve, including
centre/medial-axis cases. Geometry, directional support, conservative staging,
STL/GLB exports and source-cache validation share the resulting source dimensions.
The existing positive-dimension and 8:1 aspect/resource admission limits remain.
Native `.form` v18 is used when source/original sphere axis overrides are present;
older tags with those fields are refused. Ordinary spheres keep earlier versions.
No new metadata is used for MCP access, consent or scaling history.


## Phase 7.4.1 — recent changes and remembered editing choice

Open the sparkle panel for Recent changes and Show me navigation after agent commits.
The last 20 attempts are session-only, clearing on revocation/lost connection/editor
replacement. Successful visible changes receive a two-second presentation outline;
previews and failures do not. No additional MCP read or write tool is introduced.

Remember editing choice on this browser is an optional desired-mode preference.
Choose it beneath Allow editing, then set editing as desired. New connections still
require Approve connection; that explicit click can restore the saved edit/read
choice. The preference stores only `edit`/`read` locally for this browser origin,
never actual access or proposal consent. Unchecking removes it; blocked storage
falls back to read-only defaults. This preference is an exception to earlier
statements that no agent UI preference is stored; native/recovery data are unchanged.
Full guide: [Phase 7.4.1 feedback](PHASE_7_4_1_AGENT_FEEDBACK.md).

## Phase 7.2 attachment tools — 2026-11-07

Read-only `enclosure_anchors`, `list_enclosure_features`, `get_enclosure_feature`
and standalone `set_enclosure_feature` / `remove_enclosure_feature` use the shared
typed recipe. `propose_enclosure` accepts `feature-set` / `feature-remove` recipes
with separate browser consent. The editor is available on the LAN through the
machine's `.local` hostname or private IP.
Recipes stay outside mixed command batches. [Exact contracts](PHASE_7_2_FEATURES.md).

## Phase 7.4.2 visual inspection — 2026-11-07

Read-only `capture_scene_preview({expectedRevision?,viewpoint?,width?,height?})`
returns a model-only PNG **MCP image block** and structured provenance. Nine preset
angles: `front`, `back`, `left`/`left-side`, `right`/`right-side`, `top`,
`isometric` and `underside`; the side-name forms are aliases. Default 384²,
64–512 pixels per edge, 512 KiB PNG maximum. Whole visible
model only; neutral untextured material, no references, guides or UI. Uses current
browser geometry and a separate camera; Boolean/array captures require a ready
Boolean display. Pending/stale/busy/XR/context loss refuse without stale imagery.
The 64 KiB JSON request limit is unchanged: one exact-owner/job authenticated binary
PNG upload carries the image separately; capture HTTP responses cap at 768 KiB.
No write grant, source evaluation, view switch or additional background polling.
Use with `get_geometry_diagnostics` and source accuracy labels. Screenshots cannot
establish watertightness, exact dimensions or physical fit. Full contracts, resource
limits, errors and repeatable smoke: [visual inspection guide](PHASE_7_4_2_VISUAL_INSPECTION.md).

### Expanded primitives (2026-11-07)

`create_primitive`, `update_primitive`, strict command/proposal batches and dry-runs
accept `capsule {diameter,height}`, `torus {majorRadius,tubeDiameter}` and
`pyramid {width,height,depth}` in explicit physical units. Capsule height is overall
height ≥ diameter. Torus major radius is the ring centreline radius, not its outer
radius; it must exceed half the tube diameter. Cone is the canonical cylinder preset
`{kind:"cylinder",bottomDiameter:20,topDiameter:0,height:30}` in mm.
`get_capabilities` includes these conventions. `scale_primitive` permits independent
pyramid axes and capsule axial/radial sizing (X=Z); torus requires equal XYZ, with
explicit parameter updates available. Same-kind edits preserve stable IDs and use
existing revision, permission, consent and single-Undo transaction guards.
See [full geometry/native/export contract](PRIMITIVE_EXPANSION.md).

Torus `tyre` is an optional dimensionless 0–100 percentage, accepted by strict
primitive/command/proposal schemas and preserved by `scale_primitive`. Zero retains
the round torus; 100 creates firmer rounded shoulders. Native v21 stores the field.

## Phase 7.5 isolation

`capture_scene_preview` accepts either `objectId` or `partId` (stable layer IDs).
Object scope includes its hierarchy and required Boolean dependencies; printable
part scope uses the same membership boundary as part export. Disposable evaluation
includes Boolean cuts and arrays, independently of the desktop preview mode. Only
the scoped result is rendered; no crop substitutes for isolation. Missing/hidden
roots, invalid parts and unavailable evaluation return errors.

All camera presets and automatic framing apply. Metadata identifies the root,
visible input IDs, evaluated geometry, bounds and mesh/triangle counts. Sampling
can omit small features; this image does not certify topology or fit. Evaluation
shares export admission limits and can refuse under memory pressure. It does not
evict desktop caches. Camera, selection, native data, history and permissions are
preserved. Omit both IDs for the existing whole-scene display capture. PNG remains
64–512 pixels per axis and at most 512 KiB.

### Restarting dev:agent without losing the scene

Agent mode disables automatic development reloads so a server restart leaves the
in-memory sculpture intact. Once the server is running again, open Local agent
access and click **Approve connection**. The existing tab discovers fresh local
credentials and requires explicit approval; editing preference alone grants no
access. Pending jobs/proposals are cancelled on disconnect. Manual reloads can
still discard unsaved work. Normal development mode retains hot reload behavior.

A tab loaded before this fix needs one saved-project reload to install it: save the
native project first, reload after restarting the updated server, then reopen it.
Agent-mode source changes likewise require a deliberate saved-project reload.

When the connection is interrupted, Agent Access shows **Reconnecting** and can
restore the existing permission for the same project and bridge. A new project,
new bridge session or expired approval shows **Approval required**. The tab
checks for the server with exponential backoff. Explicit revocation disables
automatic reconnect.

## Exact tier edits and print inspection

Desktop numeric positions are absolute world millimetres. Press Enter or leave the
field to commit. The field is refreshed from the editor pose when an edit is refused.
MCP transform commands accept explicit `mm`, `cm` or `in`; XYZ rotations in a full
transform are radians, and returned object poses include `positionMM` and
`rotationRadians`.

Use `apply_changes` for one Undo across creation, naming, positioning, viewport
colour and Boolean union. For example, these steps build a transition that widens
along X and narrows along Z as it rises:

```json
{
  "expectedRevision": "LATEST_REVISION",
  "transactionId": "holder-tiers-01",
  "measureBounds": "$base",
  "steps": [
    {"as":"base","command":{"type":"primitive.create","unit":"mm","source":{"kind":"box","width":20,"depth":20,"height":10}}},
    {"command":{"type":"object.rename","id":"$base","name":"Base"}},
    {"command":{"type":"object.transform","id":"$base","unit":"mm","transform":{"position":[0,5,0],"rotation":[0,0,0],"scale":[1,1,1]}}},
    {"as":"transition","command":{"type":"primitive.create","unit":"mm","source":{"kind":"tapered-box","bottomWidth":20,"bottomDepth":20,"topWidth":30,"topDepth":16,"height":10}}},
    {"command":{"type":"object.transform","id":"$transition","unit":"mm","transform":{"position":[0,14,0],"rotation":[0,0,0],"scale":[1,1,1]}}},
    {"command":{"type":"object.colour","id":"$transition","colour":"#c68d40"}},
    {"command":{"type":"boolean.create","id":"$base","sourceId":"$transition","operation":"union"}}
  ]
}
```

The response includes committed object poses, colours and IDs. Optional
`measureBounds` measures the specified object or alias after all edits using
evaluated triangles. If the measurement cannot finish, the batch rolls back.
An empty evaluated result has null min/max. Bounds describe the sampled mesh,
and they do not certify topology. Layer colour is the viewport colour.

After a lost response, reconnect to the same editor and call
`get_transaction({transactionId})`. A committed receipt contains the original
result and revision, even if the user has since edited or undone the batch.
Repeating the identical request returns that result without applying a second
edit. A different request with the same retained ID is refused. The last 32
identified commits are kept in memory for that project instance across bridge
restarts. If a receipt is unknown, inspect the current scene before retrying;
the tab may have been reloaded, the project replaced, or the receipt evicted.

Tapered box ends are centred on local X/Z, at −Y and +Y respectively. Both end
widths and depths are editable and subject to the usual dimension, aspect and
memory limits. Native projects containing one use `.form` version 22.

For an upright print check through the sloped profile, use
`inspect_print_mesh({expectedRevision,objectId,direction:[0,1,0],sectionNormal:[0,0,1],sectionOffsetMM:0,viewpoint:"front"})`.
Choose `partId` for a printable part or omit both IDs for the visible composition.
The tool evaluates geometry independently of the desktop preview. The cross-section
plane is `dot(worldPositionMM, normalizedSectionNormal) = sectionOffsetMM`; the
normal defaults to the build direction. The PNG shows overhang faces in red and
the section trace in blue. Use the `underside` viewpoint to see downward faces. The report includes flagged face count and area,
section segment count and up to 64 sample segments. A threshold of 45° from
vertical is the default. Downward faces on the lowest plane are excluded, since
they rest on the assumed build plate. Use a section offset inside the mesh to
inspect a profile; coincident faces are counted separately. Checks describe the
evaluated mesh at the reported sampling, without modelling bridging or supports.


To run just this browser workflow in a disposable profile:
`AGENT_SMOKE_HOST=127.0.0.1 npm run test:agent:browser -- --precision-print`.

### Mechanical diagnostics

Call `start_diagnostics_job` with the part ID and exact expected revision, then poll
`get_diagnostics_job` for phase, progress and results. A slow call can be followed
by another poll using the same ID. Jobs run in the approved editor session.
`cancel_diagnostics_job` cancels the calculation. A revision change invalidates
the result for the new revision. Disconnecting clears the jobs.

Use `coarse: true` for a 64³ maximum mesh diagnostic or scoped scene preview.
Inspect the achieved spacing. The report flags a requested clearance below that
spacing. Run full diagnostics separately when you need greater detail.

`edit_component` accepts measured PCB dimensions and mounting holes on insert or
configure. A reference can also carry named box or frustum envelopes for
connectors, lens or focus travel, ribbon exits and screw heads. Their poses are
relative to the board underside origin. Envelopes are shaded gray by default.
Choose Wireframe or adjust opacity in the component panel or via `edit_component`.
Envelopes are excluded from printed geometry. `inspect_component_fit` compares one envelope to
an evaluated solid at an exact revision and returns sampled clearance, overlap
and a section through the closest sample. Measurements and tolerances depend on
the supplied envelopes. `inspect_enclosure` reports each mounting group's radial
clearance to the rounded cavity wall in the enclosure's local millimetres.


`edit_enclosure_opening` resolves an exact opening name or any of its source IDs.
The default dry run returns the old and proposed dimensions, nominal material
remaining to the floor, rim and corner limits, and bounding gaps to other openings
on the same wall. `resize` uses total dimension changes and can keep a named edge
fixed. `move-away` increases center-to-center separation and keeps the moved
opening on its original wall. Use `dryRun: false` to apply in one Undo step.


## Asynchronous modelling, refinement and artifacts

Every tool listed in `get_capabilities.featureAvailability.transactionReceipts.tools`
accepts `transactionId` and `waitForApply:false`. Submit the original exact revision
and a unique ID, then poll `get_transaction`. The receipt holds the operation's
revision, command `progress`, optional `stageProgress` and terminal result. A retry
with the original ID and inputs returns that receipt. Use `cancel_transaction` to
request rollback of an active modelling operation. Preview-only results have status
`previewed`; use a fresh ID for the actual commit. Editing permission, exact review
when selected, the layer/mesh budgets, and transactional Undo still apply.

`update_enclosure` accepts `parameters`, `featureChanges`, or both. Each feature
change is `{type:"set", attachmentId?, definition}` (omit the attachment ID to add)
or `{type:"remove", attachmentId}`. Obtain existing attachment IDs through
`list_enclosure_features`. Updating an attachment retains its source IDs when its
kind and source count stay the same. Remove and add to replace a different kind
or count. The complete requested plan is validated before one atomic batch; a
resize and every addition, modification and deletion share one Undo. Optional
review uses the same `featureChanges` in the `propose_enclosure` update recipe.
For a draft image use `capture_enclosure_preview` with the pair IDs and the new
parameters or feature changes.

For a long preview, use `start_preview_job` with a unique `jobId` and
`capture:{type:"scene"|"enclosure"|"print", options:{...}}`. Options match the
corresponding existing capture tool, including the exact `expectedRevision`.
Poll `get_artifact_job` for phase, progress, elapsed time and terminal receipt.
`get_preview_image` returns the current completed PNG without repeating evaluation.
PNG payloads are capped at 512 KiB each and the latest eight images are retained.
An older revision or revoked draft permission prevents retrieving a stale image.

Use `start_save_job` to save or name the active project and `start_export_job` with
`format:"form"` for its native download or `format:"stl", partId` for a single
printable part. STL uses the existing bounded part export engine, returns the
print report, and requests a browser download only if mesh validation permits.
Optional `quality` and `resolution` select the existing STL export choices.
Project saves and exports require editing permission and an exact revision.
Use `cancel_artifact_job` to request cancellation before publication. A completed
save or download request remains successful. Retry with the same job ID and
inputs to recover the result without saving or requesting a download twice.

`get_connection_status` and `get_capabilities` publish a SHA-256 fingerprint of the
registered tool names, descriptions and JSON input schemas. Compare
`adapter.schemaFingerprint`, `adapter.bridgeSchemaFingerprint`, and
`adapter.schemaMatch`; a null match indicates a bridge without fingerprint support.
When fingerprints match and Codex still omits tools, refresh or restart that client
session. The repeatable local `npm run test:agent:codex` starts a new Codex app-server
against a synthetic editor and checks the exact catalogue fingerprint, creation,
refinement, approval and Undo. It requires the local `codex` executable, or set
`CODEX_EXECUTABLE` to its path. It does not alter a real editor session.

### Refit linked component features

After moving one or more references on the same enclosure base, inspect `inspect_components` for stale mounting patterns and measured openings. Call `refit_component_features` with `expectedRevision`, `baseId`, `lidId`, and `componentIds` (one to ten distinct references). This recomputes every existing link for those references, including independently printable button pieces, using the current placements and saved measurement data. It keeps attachment and printable-part IDs and applies in one Undo. Explicit unlinked features are unaffected. If any selected component is detached, has no links, has an incompatible hole count or fails fit validation, the plan is refused atomically.

Use `dryRun:true` to check the whole plan or a fresh `transactionId` with `waitForApply:false` to apply and poll a long refit. For exact human review use `propose_component_feature` with `recipe: {type: "component-refit", baseId, lidId, componentIds}`, then obtain approval and apply. Moving the reference itself is a separate undoable `edit_component` operation. Reinspect the resulting openings and posts at the committed revision; manufacturer nominal dimensions still require measurement for physical fit.

### Selecting an editor across worktrees

Call `get_connection_status` with no arguments. Compare the adapter checkout with
the bridge origin, checkout, Git commit and schema. Changing the Vite port is
supported. If schemas differ, run the adapter and dev:agent from the same checkout
and refresh the MCP tool catalog. Restarting the editor requires fresh browser
approval.

Use `{"selectSessionId":"<listed session ID>"}` on that same tool to pin this
adapter process. Subsequent calls stay on that session until it ends or you
select another. If it stops, calls fail closed. Use `{"selectSessionId":"default"}`
to resume following the local discovery pointer. Explicit session-file adapters
stay fixed. Linked Git worktrees are listed only for default discovery. A custom
CENTRA_AGENT_DISCOVERY_FILE isolates the catalog to that pointer and its
.instances directory. The last published pointer remains the automatic default.
Older checkouts have only a single pointer and may omit identity fields.

Versioned peers choose the highest mutually supported protocol (currently 1).
Unversioned peers retain the previous request format. Only a legacy 404 Unknown
endpoint on /status triggers a read-only scene_summary probe. A successful probe
indicates connectivity, never editing permission. No write is retried.
