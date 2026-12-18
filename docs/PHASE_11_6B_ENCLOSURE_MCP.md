# Phase 11.6b · Desktop enclosures and local MCP

19 December 2026 · Based on `5bf9856` · Headset-free verification

## Size and revise a housing

1. In **Build → Components**, insert references and apply any measured dimensions, positions and rotations. For a new housing leave them on **Sculpture**. For an existing housing attach them to its base. Use **Snap to enclosure surface** for a PCB with a known underside gap.
2. Open **Build → Enclosure**. For an existing pair select the base or lid and choose **Edit selected**. Set wall, floor, outer corner radius, lid style, clearance and thickness. In **Guide me through an enclosure → Size from components**, select the references and enter the margin. The default 1 mm is an editable allowance for this calculation. It does not change the lid clearance.
3. Review **How the size was calculated**. Typing an inside dimension marks it under **Keep my inside sizes**. Untick a field to include it in sizing again. **Use suggested sizes** fills the unlocked dimensions in the draft. Inspect both parts with **Frame preview**, X-ray, Technical or Solid. With live preview off, stage manually. Confirm once to commit. During the subsequent assembly rebuild **Stop view update · keep changes** preserves the edit. Use Undo to reverse it.
4. Use **Components** for linked features and **Cutouts & mounting** for explicit features. Snapped full-size boards with one to four measured holes and Y rotation can generate posts. After changing placement, preview and apply updated posts and each stale opening separately. A post refit replaces centres and height, retains name and diameters, and refuses changed hole counts. Existing manual patterns have no implied board link. Moving a component does not rewrite cutters automatically.
5. Read the guide warnings before exporting. **Review fit** jumps to Assembly. Choose **Check fit**, pick the base and lid, inspect the markers and compare the target gap with sample spacing. Export marked parts independently and review each mesh report. Retain a native backup to keep the recipe editable.

## What is measured

The project scale must be finite and positive. The calculation uses millimetres relative to the unscaled base, or the sculpture origin for new housings. It accepts multiple references, including hidden ones if selected. It excludes lid-mounted and unrelated references. Apply unsaved component edits first. The calculator never repositions, rotates or attaches anything.

The displayed board, preset housings and tactile cap supply rotated bounds at the reference scale. User-defined boxes and conservative boxes around frustums rotate in component space before the reference pose is applied. These volumes extend the clearance check without changing the floor snap. Each horizontal half-size covers the furthest absolute extent on that axis plus the margin and any extra rounded-corner allowance. The inner radius is outer radius minus wall, clamped at zero. The added allowance is the positive excess of that radius over the margin times (1 − 1/√2). Width and depth also leave the lip ring open.

The floor rises or falls with base height. A snapped board follows it. Increasing height cannot repair a short underside gap. A free reference keeps its Y coordinate, so the floor and ceiling each move by half the height change. The calculation reserves the whole lift-off lip or the slide slot including half a wall, lid thickness and two clearances. Computed dimensions round up to 0.1 mm before overrides. Recipe validation and the existing source dry run still decide whether an edit is admissible.

Envelope crossings flag possible interference, including apparently overlapping keep-outs. They do not model cables, true connector mating, exact travel, sculpt penetration or the printed surface. A sampled result can miss contact or report apparent contact near the resolution limit. Inspect sections, confirm measured hardware dimensions and check a physical sample before relying on fit.

## Local MCP

Use a fresh development server and refresh the client's tool list. Approve the editor connection. Read `get_capabilities`, `scene_summary` and `inspect_components`. Check the project, revision, calibration, modelling and detail slots, preview cap, busy state and pending desktop work. A pending enclosure draft must be resolved on desktop. For a revision, read `inspect_enclosure` for the current parameters and pair.

`suggest_enclosure` is read-only. Pass the current `expectedRevision`, complete draft `parameters`, selected `componentIds`, `marginMm`, optional `baseId` and optional `keep` array of inside field names. Omit the base for unhosted references. Review both `current` and `suggested` bounds and issues, fixed gap warnings and committed link warnings. The result's `parameters` are suitable for a separate create or update proposal.

Enable **Allow editing** for direct changes. Use `create_enclosure` or `update_enclosure` for the housing and `apply_component_feature` for posts or openings. To refit an existing link, use `component-update` with the `attachmentId` returned by `inspect_components`. Its `mountings` and `openings` lists include stale and deleted-reference flags.

For separate review, use `propose_enclosure` or `propose_component_feature`. Turning on **Review before applying** blocks direct changes to these features. Inspect the preview and preflight, then use `capture_enclosure_preview` for the housing. Each proposal requires its own browser approval. Apply once with `apply_approved_proposal`. Re-read the scene after changes and reconnect with fresh approval after native open. Use `inspect_parts` or the diagnostics job path for samples.

## Integration

Only projects containing a linked mounting pattern write native version 28. Earlier readers reject these files. Existing explicit patterns remain unlinked, avoiding guesses based on names or coincident holes. Files without the new link retain their existing version selection, including version 27 for adaptive detail. The Library remaps component, host, operand and printable IDs on import or duplication. Duplicating just a feature clears its association. Consent and size field choices stay outside saved projects.

Version 28 can store both adaptive detail and linked mounting posts. The mixed-project test in `tests/enclosure-sizing.test.mjs` checks that both survive a save, reopen and second save.

## Reproduce

Run in a disposable checkout with copied dependencies and Playwright Chromium. Use the same fresh output directory for the three component runs, in order. The first creates the electronics model. The desktop run adds two marked 128³ grip regions, serves the production build and saves checkpoint files. The last run opens the same generated input in a separate profile through a loopback development server and isolated stdio discovery path.

```sh
npm run test:quick
TEST_CONCURRENCY=2 npm test -- enclosure-sizing agent-access component-references enclosure-recipe enclosure-features assembly.test sculpt-detail
TEST_CONCURRENCY=2 npm run check
CENTRA_COMPONENT_SMOKE_PORT=5412 node scripts/component-references-browser-smoke.mjs
STUDIO_SMOKE_PORT=5414 npm run test:studio:browser
ENCLOSURE_SMOKE_PORT=5415 ENCLOSURE_SMOKE_TIMEOUT_MS=240000 node scripts/enclosure-preview-smoke.mjs
export CENTRA_COMPONENT_REPORT=work/phase-11-6b/components
CENTRA_COMPONENT_MCP_PORT=5411 node scripts/component-mcp-smoke.mjs --model-only
CENTRA_COMPONENT_MCP_PORT=5413 node scripts/component-mcp-smoke.mjs --desktop-parity
CENTRA_COMPONENT_MCP_PORT=5416 node scripts/component-mcp-smoke.mjs --mcp-parity
```

For a resource-constrained software renderer, add `--reduced-scale` to the
`--model-only` command to use the same 0.5 device scale as the two parity runs.
This keeps the CSS viewport, modelling inputs and permission checks unchanged.
The model-only command defaults to full scale.

## Original Phase 11.6b verification before integration

These measurements describe the original checkout. The integrated editor uses v28 for linked posts and can return the original receipt when a client retries an applied proposal. The parity test now checks that the retry leaves the scene revision unchanged and one Undo restores the initial model. See the [integration results](DEVELOPMENT_STATUS.md) for the combined checks.

This is a deliberately crowded regression model. The isolated component harness built a fresh electronics project in nine scenarios and 132 tool calls. The parity harness added two opposing 12 mm difference regions, each with an 11-sample stroke at 128³. Both runs imported the same `populated.form`. The production run used desktop controls. The second used stdio proposals, explicit browser approvals, a separate profile and its own loopback discovery file. Neither used a live project, a live agent session or a headset.

| Check | Observed result |
| --- | --- |
| Housing | At 100 mm per model unit the original inside size was 100 × 64 × 30 mm. With all three references and a 2 mm margin the calculation gave 95.2 × 66 × 29.1 mm. The explicit width of 104 survived on both paths, yielding a 110 × 32.1 × 72 mm outside base in XYZ. Wall and floor stayed 3 mm, lip depth 4 mm and radial clearance 0.3 mm. |
| Revision and cancellation | The production guide applied sizes to a live draft. Cancelling it restored the original graph. During the second attempt, stopping the assembly view update left the committed revision intact. MCP captured a 512 × 512 technical preview and applied the approved revision once. Undo and Redo restored the corresponding saved states in both runs. |
| Component refits | The Pi 4 snapped 5.5 mm above the floor and moved 1 mm along X. Its first post centre moved from (−39, −24.5) to (−38, −24.5) mm. Its USB 3 opening retained the correct wall coordinates. The 90° Y-rotated ESP32 moved 1 mm along Z and its Micro USB opening moved from 16.9746 to 15.9746 mm across the wall. The 90° X-rotated tactile switch moved to X = 2 mm. Its opening followed, and the captured button shaft grew from 7 to 8 mm. No stale links remained after refit and reopen. |
| Saved state | All seven pairs matched at initial import, cancellation, revision, Undo, Redo, refit and native reopen. Checked the 22 layer records, 16 Boolean modifiers in order, hierarchy, three references, feature associations and both grip field SHA-256 digests. Actual IDs remained stable through edits and history. Cross-import comparison maps generated IDs by index and rounds numbers to nine decimal places. Camera and incidental file metadata are outside this comparison. |
| Permissions | Four parity scenarios passed in 110 MCP calls, including 15 expected refusals. Read-only estimation worked. A pending 102 mm desktop draft rejected the MCP edit as busy and kept its value. Cancelled, stale, unapproved, already applied, permission-downgraded and revoked plans could not edit. Native reopen and replacing the stdio client each required renewed consent. Earlier plans remained unusable after reapproval. A 403 response during disconnect was expected. |
| Fit | The initial 1.5 mm Pi and 1.03 mm ESP32 wall margins fell below 2 mm. Resizing cleared the wall warnings. The guide still flagged the ESP32 and switch envelopes overlapping the Pi. On the final model, the assembly inspection sampled 32,768 points, flagged possible overlap and reported a 0 mm minimum at 4.045 mm effective resolution. This cannot resolve a 0.3 mm gap. |
| Production isolation | Scanned all 13 built JavaScript assets for development routes, MCP and proposal symbols and checked the editor DOM for the agent panel. None were present. |

The quick suite passed 21/21. Six focused regression files passed 135/135 and the new sizing and refit file passed 4/4. The final `npm run check` passed formatting, lint, strict types, production build and all 1,959 tests with two concurrent test files. Test command time was 352 s. The component browser smoke passed picking, dragging, mounting, connector updates, captured parts and native reopen. The studio smoke passed the guide, fit and export navigation, narrow and touch checks and save/reopen. The live preview smoke passed creation, cancellation, Solid, X-ray, Technical, cutout editing and manual staging. Its evaluated view after creation took 16.1 s.

The parity runs took 85.4 s on desktop and 145.7 s through MCP. These include startup, interaction waits, downloads and native opens, and MCP exercises additional denial paths. They are observations under concurrent load on an Apple M5 Pro with 15 logical CPUs, Node 26.8.1 and Chromium 158.0.8127.18. Initial browser attempts timed out during reconstruction when the one-minute load average reached 203. The successful runs used one smoke browser at a time, and parity used a 1500 × 1000 CSS viewport at 0.5 device scale. No controlled latency comparison was made.

Local artifacts are ignored under `work/phase-11-6b/components/`. See `integration.json`, `desktop-parity.json`, `mcp-parity.json`, `suggestion.png`, the input and the fourteen native checkpoints.

## Independent part exports

The existing `exportPartSTL` path ran headlessly on both final checkpoints with high quality, a 256 target and a 768 MiB memory limit. The export probes overlapped. All four pairs of mesh reports matched. Each part had a single closed shell with no inconsistent or non-manifold edges, degenerate triangles, inverted components or blocking issues. The four generated MCP binary files also passed triangle header and byte length checks. See `work/phase-11-6b/exports.log` and `exports-agent.log`. The dimensions below are mesh bounds, rounded to 0.001 mm.

| Printable root | XYZ in mm | Triangles | Effective spacing in mm |
| --- | --- | ---: | ---: |
| Base | 110 × 32.1 × 72 | 228,298 | 0.438 |
| Lid | 110 × 7 × 72 | 154,244 | 0.439 |
| Plunger | 8 × 8 × 9.5 | 37,464 | 0.198 |
| Retainer | 7.997 × 7.997 × 3 | 24,802 | 0.217 |

Both housing exports warned that 0.3 mm is below their sampling spacing. The base also warned that fine sculpted marks may disappear. Preserved native fields cannot establish fidelity in a sampled mesh. The reports omit self-intersection, vertex-only non-manifold contact and minimum wall thickness checks.

To repeat the comparison after the browser checks, leave `CENTRA_COMPONENT_REPORT` set as above and run from the checkout root.

```sh
node --input-type=module <<'JS'
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { installFileReader } from "./scripts/fixtures/export-node.mjs";
import { IndependentLayers } from "./work/test-build/independent-layers.mjs";
import { openSculptProject } from "./work/test-build/project.mjs";
import { exportPartSTL } from "./work/test-build/assembly-tools.mjs";
installFileReader();
const reports = [];
for (const route of ["desktop", "agent"]) {
  const path = process.env.CENTRA_COMPONENT_REPORT + "/" + route + "-final.form";
  const model = openSculptProject(Uint8Array.from(await readFile(path)).buffer);
  const editor = new IndependentLayers(model);
  const parts = [];
  try {
    for (const part of model.layerStack.layers.filter(l => l.assemblyPart)) {
      const { data, report } = await exportPartSTL(
        editor, part.id, undefined, "high", 768 * 1024 ** 2, undefined, 256
      );
      assert.equal(data.byteLength, 84 + report.triangles * 50);
      assert.equal(new DataView(data).getUint32(80, true), report.triangles);
      parts.push([part.name, report]);
    }
    assert.equal(parts.length, 4);
    reports.push(parts);
  } finally {
    editor.dispose();
  }
}
assert.deepEqual(reports[0], reports[1]);
console.log(reports[0]);
JS
```

## Remaining validation

- Observe first-time users independently choosing components, interpreting margin and clearance, noticing a stale link, correcting it and exporting separate parts. Automated navigation cannot establish discoverability.
- Separate the overlapping references and verify connector dimensions, cable approach and button travel against measured hardware. Validate wall, lip, rail, opening and retention tolerances with the physical-test owner before making fit claims or changing defaults. This fixture is unsuitable for print sign-off.
- Recheck performance on a quiet machine at normal display scale. A stopped view rebuild leaves a committed edit. Confirm users understand that distinction. Headset behaviour was outside this round.
