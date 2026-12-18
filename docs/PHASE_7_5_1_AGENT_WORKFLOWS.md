# Phase 7.5.1 — Agent workflow and tool discoverability

## Start with live discovery

1. Call `get_connection_status` for bridge state and next action. Start `npm run dev:agent` if disconnected. Reapprove only when the current session requires it. An adapter restart preserves the same approved editor grant. If status is busy or a previous call lost its ID, use `list_agent_jobs` to find active work and recent outcomes. Call `scene_summary` and retain its exact `revision`. After a code/schema update, refresh the client's MCP tools or restart its connection.
2. Read `get_capabilities`; compare its adapter `version`, `buildVersion` and
   non-secret `sessionId` with the MCP server info. Compare its `tools` list with
   the actual `tools/list`. A changed build/session or missing tool means the
   client is stale or attached to a different server; refresh/reconnect before
   drawing conclusions. Credentials are never part of this report.
3. Query only what the task needs: `list_objects`, `get_object`, `get_booleans`,
   `get_array`, `get_bounds`, or `get_geometry_diagnostics`. These reads do not
   edit. Bounds can be conservative source bounds; diagnostics only evaluates the
   documented sampled/export representations.
4. For direct multi-object edits, use `preview_changes` then `apply_changes` with
   the same revision and commands. Both require browser editing permission under
   the current API. A successful `apply_changes` is one atomic Undo entry.
5. For a user-reviewed plan, submit the whole supported command batch to
   `propose_changes`. It previews source caches and stages without changing the
   scene or history. Wait for the person to inspect and approve that exact plan in
   the active browser. Only then call `apply_approved_proposal`; it cannot approve
   its own proposal. Application is one Undo entry. For ordinary direct modelling, use `create_enclosure` with optional `features`, `update_enclosure`, and individual feature tools. A complete shell and mounting/opening recipe is one transaction. Use `get_transaction` or `get_proposal` to recover the retained terminal outcome before retrying.
6. After commit, inspect stable output IDs, transforms and Boolean/array graphs;
   query bounds/diagnostics as appropriate, then capture scoped `front` and
   `isometric` views at the same revision. `capture_scene_preview` is read-only.
   Set exactly one `objectId` or `partId` for independently evaluated scope.
   Captures report evaluated visible bounds but do not certify topology or fit.

## Holder example: proposal batch

This plan creates five source layers (body, base, three cutters), then adds one
Union and three Difference modifiers. All dimensions and translations are mm.
The body has source dimensions 90 × 20 × 40, centred at `[0,13,0]`. The base is
110 × 16 × 50 centred at `[0,4,0]` and overlaps the body by 9 mm. Three 8 × 22 × 14
cutters at X = −24, 0 and +24 pass through the body. The expected evaluated
composite bounds are 110 × 27 × 50 mm (X/Y/Z). This is a precise editable test
fixture; it is not a print-fit claim.

```json
{
  "expectedRevision": "LATEST_REVISION",
  "title": "90 mm three-slot holder with 110 mm base",
  "description": "Create a 90 × 20 × 40 mm body, three 8 × 22 × 14 mm slot cutters at X −24/0/+24 mm, and a 110 × 16 × 50 mm base at Y 4 mm. Union the base, subtract the cutters, then inspect bounds and front/isometric captures.",
  "steps": [
    {"as":"body","command":{"type":"primitive.create","unit":"mm","source":{"kind":"box","width":90,"height":20,"depth":40}}},
    {"command":{"type":"object.transform","id":"$body","unit":"mm","transform":{"position":[0,13,0],"rotation":[0,0,0],"scale":[1,1,1]}}},
    {"as":"base","command":{"type":"primitive.create","unit":"mm","source":{"kind":"box","width":110,"height":16,"depth":50}}},
    {"command":{"type":"object.transform","id":"$base","unit":"mm","transform":{"position":[0,4,0],"rotation":[0,0,0],"scale":[1,1,1]}}},
    {"as":"slot1","command":{"type":"primitive.create","unit":"mm","source":{"kind":"box","width":8,"height":22,"depth":14}}},
    {"command":{"type":"object.transform","id":"$slot1","unit":"mm","transform":{"position":[-24,13,0],"rotation":[0,0,0],"scale":[1,1,1]}}},
    {"as":"slot2","command":{"type":"primitive.create","unit":"mm","source":{"kind":"box","width":8,"height":22,"depth":14}}},
    {"command":{"type":"object.transform","id":"$slot2","unit":"mm","transform":{"position":[0,13,0],"rotation":[0,0,0],"scale":[1,1,1]}}},
    {"as":"slot3","command":{"type":"primitive.create","unit":"mm","source":{"kind":"box","width":8,"height":22,"depth":14}}},
    {"command":{"type":"object.transform","id":"$slot3","unit":"mm","transform":{"position":[24,13,0],"rotation":[0,0,0],"scale":[1,1,1]}}},
    {"command":{"type":"boolean.create","id":"$body","sourceId":"$base","operation":"union"}},
    {"command":{"type":"boolean.create","id":"$body","sourceId":"$slot1","operation":"difference"}},
    {"command":{"type":"boolean.create","id":"$body","sourceId":"$slot2","operation":"difference"}},
    {"command":{"type":"boolean.create","id":"$body","sourceId":"$slot3","operation":"difference"}}
  ]
}
```

The batch uses 14 commands and five of the app's 16 layer slots. Proposal
staging and browser approval are separate calls. The three cutters remain
independent editable source layers; their IDs and aliases are returned after
apply. Query `get_booleans` on the body to verify the ordered modifier graph.
One `undo` at the returned revision removes the entire applied proposal.

For a non-staged direct edit, send the same `steps` to `preview_changes`, inspect
the source-cache dry-run, then pass the same steps/revision to `apply_changes`.
Preview IDs are provisional. Do not stage a proposal and expect to put it inside
`apply_changes`: proposal and batch APIs are separate, and standalone recipe APIs
cannot be nested in command batches.

## Failure recovery

- `permission_denied`: browser connection approval and editing permission are
  separate; `propose_changes` also needs editing permission to stage.
- `revision_conflict`: reacquire `scene_summary`, repeat reads and rebuild the
  complete plan against its current revision.
- `busy`: finish the active editor operation; do not submit a second mutation.
- `agent_access`/disconnected: restart `dev:agent` if needed, refresh/reconnect
  MCP, then approve the current browser session.
- Timeout or lost response during a write: its commit state can be uncertain.
  Inspect `scene_summary`, `list_objects`, proposal state and Undo history before
  deciding what action to take. No automatic write retry is safe.
- Layer/resource refusal: the editor supports 16 source/group layers, but the
  existing voxel, triangle, memory, Boolean and export limits still apply.

Codex and Cursor load tool definitions through their own MCP connection/cache.
This repository verifies the official stdio MCP server's published schemas; it
cannot prove a separate client's current cache or tool-selection policy. After
refreshing, verify `tools/list`/tool details in that client's MCP panel.

## Final hostname acceptance — 2026-11-09

The full browser workflow passed over the printed machine `.local` HTTP address,
including read-only approval, explicit editing, official stdio tools, staged holder
proposal, source dimensions, ordered Booleans, scoped front/isometric captures,
evaluated bounds, one Undo, restart/shutdown cleanup and production isolation.
Agent client/proposal/activity IDs use the existing cryptographic `newId` fallback
on HTTP origins where `crypto.randomUUID` is unavailable; server credentials and
approval rules are unchanged. A focused regression covers the missing UUID API.

The canonical holder uses a 110 × 16 × 50 mm base at Y 4 to respect the existing 8:1 source
aspect limit while retaining the expected overall bounds. Metadata assertions
allow 1e-9 mm numeric noise; evaluated Float32 bounds allow 0.0001 mm. Session
activity is append-only: proposal apply and Undo each add one committed record.
Native Undo still removes all five created holder layers in one action.

Final full checks 1,667/1,667 and focused agent 19/19 passed. Evidence:
`/tmp/centra-handoff-final-check.log`, `/tmp/centra-handoff-lan-focused.log`,
`/tmp/centra-handoff-agent-browser.log`. Client-specific cached tools and Quest
acceptance remain separate. No original user project/recovery data was used.


## Direct Pi 5 enclosure example

The executable [Pi 5 recipe fixture](../scripts/fixtures/pi5-enclosure.mjs) uses a
90 × 61 × 28 mm cavity, 2.4 mm floor/walls/lid, 3 mm corner radius, 3 mm lip,
0.35 mm radial clearance, four bored 5.4 mm posts and seven openings. It is one
atomic creation with 20 modelling sources, even though its expanded recipe has
more than 64 internal commands. Port openings are illustrative test placements.
The `pi5` component preset includes dimensions and nominal mounting data from the
[manufacturer drawing](https://pip-assets.raspberrypi.com/categories/892-raspberry-pi-5/documents/RP-008347-DS-1-raspberry-pi-5-mechanical-drawing.pdf).
The drawing dimensions USB stack centres, Ethernet centre along the board edge, and USB-C/HDMI centres along the long edge. The preset exposes these partial fields and leaves unknown connector dimensions blank. Board thickness is illustrative. Measure connector envelopes and cable clearance on the physical board.

- Approve the connection, enable editing, and read `scene_summary`.
- Call `create_enclosure` with `expectedRevision`, the fixture's `parameters` and
  `features`, a unique `transactionId` and `waitForApply:false`. Poll
  `get_transaction` until terminal. For a long dry run use `dryRun:true` and a separate transaction ID; its receipt becomes `previewed` with provisional IDs. Repeat the original commit request with the same ID
  to recover its result. A committed receipt includes the new revision, part IDs
  and all changed source IDs; it does not recreate the enclosure.
- Use `capture_enclosure_preview` with returned base/lid IDs and revision. Call
  `inspect_parts` for a quick fit check. Exact matching friction-fit recipes use
  nominal radial clearance and intended rim seating; actual altered geometry uses
  sampled fit. Neither certifies physical printing. For full mesh topology start
  a diagnostic job and poll its progress; export and fit sampling spacings are
  reported independently.
- Call `save_current_project` with that revision and the requested name, then
  `export_current_project` to request a native browser download if desired. No
  arbitrary path or target Library ID is accepted.
- For a separate review, use `propose_enclosure` with the same recipe instead of
  direct creation. A pending proposal only applies after exact browser approval.

The isolated browser smoke is `AGENT_SMOKE_HOST=127.0.0.1 npm run test:agent:browser -- --pi5`.


## Refine an existing enclosure in one transaction

After reading an enclosure's committed IDs and its `features`, send an update such as:

```json
{
  "expectedRevision": "CURRENT_REVISION",
  "baseId": "BASE_ID",
  "lidId": "LID_ID",
  "featureChanges": [
    {
      "type": "set",
      "attachmentId": "USB_OPENING_ID",
      "definition": {
        "kind": "cutout", "name": "USB-C", "anchor": "enclosure.base.wall.front",
        "shape": "rectangle", "uMm": -31, "vMm": 8,
        "widthMm": 12, "heightMm": 5, "insetMm": 0
      }
    },
    { "type": "remove", "attachmentId": "OLD_VENT_ID" }
  ],
  "transactionId": "pi5-refine-01",
  "waitForApply": false
}
```

This is `update_enclosure`. Include complete `parameters` in the same request
when resizing as well. Poll `get_transaction` with the transaction ID, and use a
different ID for a `dryRun:true` first. Retry the original request to recover a
lost receipt. The change is one Undo, with retained IDs for changed attachments.
For a revision-pinned image of this plan without applying it, use
`start_preview_job` with `capture.type:"enclosure"` and the same pair IDs,
parameters and/or feature changes in `capture.options`; poll `get_artifact_job`
and call `get_preview_image`. Native save/download and printable part STL jobs use
the same artifact polling and cancellation path. `npm run test:agent:codex` checks
discovery and basic direct and reviewed modelling through a fresh Codex app-server.
The full browser acceptance is `AGENT_SMOKE_HOST=127.0.0.1 npm run test:agent:browser -- --followup`.
