# Phase 11 continuation plan

[Sculpt enclosure detail, paired grips, MCP and measured limits](PHASE_11_SCULPT_DETAIL.md)

Use this as the handoff for the next implementation session. Start with [the implemented work and benchmark tables](PHASE_11_SCULPT_WORKSPACE.md). The section numbers below are proposed work packages. Check off an item only after recording the relevant test, measurement or user observation. A connected headset alone does not establish performance.

## Starting point

The aim is for someone new to sculpt, inspect, correct and save a recognisable object within five minutes on desktop and Quest. Keep the current SDF architecture, editable enclosure sources and MCP approval flow. Existing work includes Sculpt and Build layouts, a seven-action guide, scale-aware brush sizing, desktop detail spheres and refinement, shared sparse growth pages, Boolean colour reuse, staged open ordering, faster snapshots and deferred thumbnails. The green canvas readout now starts with a rounded triangle count. The right chevron reveals exact counts and diagnostics. The left chevron collapses the bar. Preserve this behaviour across layer changes and test narrow screens with the bar open.

Before changing code, read AGENTS.md and inspect the working tree. The original baseline was a modified b591cc2 with existing fit, native staging, export and layer capacity changes. Preserve those changes. Record the actual revision, diff, host, browser, battery state, thermal conditions and flags for each new run. Use disposable projects and a separate origin for automated replay. Keep the user's active project and private files out of fixtures and reports.

## 11.1 · First five minutes and usable canvas

- [ ] Observe first-time users without coaching. Ask them to make a face with two eyes and a mouth, look behind it, undo one change, save and reopen. Record time to first intentional mark and completed task, unsuccessful inputs, requests for help and accidental tool changes. Test mouse, trackpad, narrow screens and both Quest hand assignments separately.
- [x] Make tips respond to the current selection. Handle empty clay, hidden or locked layers, assemblies and a selected analytic source. Show the next safe action, including a route back to editable clay. Preserve dismissal, replay and out-of-order progress. Avoid marking progress for a failed edit.
- [x] Check available canvas at laptop sizes, portrait and browser zoom. Keep compact statistics, saving feedback and the brush reachable without covering the contact point. Test keyboard focus, touch targets, reduced motion and help discovery. Make recovery and portable backup distinctions clear.
- [x] Validate short taps, continuous strokes, quick changes of direction, orbit, frame and Undo while reconstruction is pending. Track lost first marks, gaps, duplicate dabs and unexpected jumps. Extend the production browser smoke for each reproduced issue.

[Phase 11.1 implementation, production checks and uncoached protocol](PHASE_11_1_FIRST_FIVE_MINUTES.md). The checked items cover desktop Chromium and automated input tests. Physical device trials, Quest interaction and unassisted completion remain open.

**Exit evidence** Record actual unassisted completion rates and time distributions by device. Verify that the saved object reopens correctly. A scripted guide pass only establishes that the controls work.

## 11.2 · Quest interaction and hardware measurements

- [ ] Capture compact and 1 m branch workloads using the [10.6 protocol](PHASE_10_6_HARDWARE_PERFORMANCE.md). Establish a current default run first. Pair the reader experiment in alternating order, then repeat the separate [10.5 worker comparison](PHASE_10_5_BACKGROUND_MESHING.md). Verify the instrumentation still matches the current source. Record actual session rate, render size, foveation readback and runtime version.
- [ ] Compare per-edit application and history, growth validation/copy/rebind, extraction, publication, pending age, CPU frame intervals, missed frames, memory peaks and long pauses. Use p50/p95/p99, worst case and sample counts. Separate compositor telemetry from host callbacks. Use through-lens capture if making controller-to-display latency claims.
- [ ] Test 30 minutes of sculpting, movement, growth, tool switching, Undo, save and reopen. Check thermal changes, sleep/resume, tracking loss, controller swaps, grip/trigger release, recentering and leaving XR mid-operation. Confirm no stuck brush or accidental commit after a lost pose.
- [ ] Revise menu hit targets, distance, contrast and occlusion from observed misses. Keep frequent actions within reach. Test one-handed menu pointing, support-hand navigation, fine radius control and alternate carve feedback. Verify tips never hide warnings. Explore headset equivalents of detail placement and refinement with preview, explicit cancel and one Undo.

**Exit evidence** Compare at matched refresh and workload with identical output digests. Keep foreground defaults if tail latency, memory or stability worsens. Report controller usability and automated replay separately.

### Short Quest smoke run

This isolated two-trace run checks that the headset can finish a default replay. Use the longer alternating protocol above for performance decisions. Check for an existing listener and USB mapping before starting another one. Use a fresh output path for every capture.

```sh
adb devices -l
adb reverse --list
mkdir -p work/phase-11
TRACE=work/narrow-band-perf/cost-aware/growth-exact-3-narrow-cap8-1-1.json
CENTRA_INDEX_PROFILE=baseline PHASE97_GROWTH=1 node scripts/profile-sparse-readiness.mjs serve "$TRACE" work/phase-11/quest-default.json
```

In a second terminal, with the headset awake and tracking, open the dedicated localhost page.

```sh
adb reverse tcp:5387 tcp:5387
adb shell 'am start -a android.intent.action.VIEW -d "http://127.0.0.1:5387/?phase97Replay=1&phase97Auto=1" -p com.oculus.browser'
```

Enter Studio in the headset, leave controllers idle and keep the headset on until the session exits. Verify that the JSON state is `complete` with two results. Stop the server with Ctrl+C and remove only the mapping created for this test with `adb reverse --remove tcp:5387`. Use the original trace generator in the Phase 10.6 notes if the fixture is missing.

## 11.3 · Sparse stroke responsiveness and working area

[Phase 11.3 implementation, paired measurements and remaining verification](PHASE_11_3_SPARSE_RESPONSIVENESS.md)

[VR facial sculpting, rapid trigger presses, local row reuse and Quest replay](VR_FACE_PERFORMANCE.md)

- [x] Capture the dirty working-tree baseline and repeat three alternating 1 mm native traces. The original compact p99 reproduced at 30.77 ms. The slab experiment reduced remesh slice tails while the 1 m tube completion tail regressed. All 30 paired outputs matched.
- [x] Prototype resumable foreground extraction at a stable Z-cell slab boundary, keeping the complete pickable mesh installed. Preserve brush focus, aged FIFO priority and the synchronous fallback for repeatedly superseded head work. Keep the experiment session-only.
- [x] Verify ordered positions and normals, signed growth, archive round trips, cancelled overlapping edits, mask, paint and Undo/Redo in isolated fixtures. Add early axis, page and memory capacity diagnostics while preserving local spacing.
- [x] Isolate earlier page sharing, scratch reuse, history enumeration and diagnostic sampling in two matched pairs each. Compare first-release brush focus separately from resumable extraction. Record near/distant publication, queue age, throughput and memory.
- [x] Replay overlapping compact strokes in two alternating browser comparisons. Final-brush focus improved near-publication coverage with mixed frame tails; slabs increased queue age. Every queue drained and the final triangle counts matched.
- [ ] Repeat near/distant and sustained continuous-input scheduling on representative desktop rendering and physical Quest. Validate backlog bounds in longer sessions.
- [x] Verify transformed group growth and Undo, and add persistent desktop capacity feedback with the existing detail action. Add an idle XR shortcut card warning.
- [x] Complete focused, quick and final isolated full check (1,917 tests), production Studio/persistence/CSG/Move/Cut All/enclosure smoke tests, and isolated nine-scenario MCP verification.
- [ ] Evaluate early capacity messaging and local detail placement with new desktop and physical Quest users.
- [ ] Run the physical Quest paired 90 Hz protocol with secure preview, actual tracking and both controller roles before considering scheduler promotion.

**Exit evidence** Preserve samples, triangle order, normals, topology, archive round trips, cancellation and one-stroke Undo. Report dropped frames and queue age as well as throughput. Keep experiments switchable until the desktop and Quest results agree.

## 11.4 · Save, reopen and recovery

- [x] Profile click to durable Library commit, portable download, recovery, import to first visible surface and first safe edit. Split validation, copy, worker transfer, encode, decode, IndexedDB, mesh build, preview and thumbnail. Report cold and warm timings, long tasks and peak live bytes. Repeat the loaded 10.64 s electronics import observation on an idle browser.
- [x] Prototype reuse of unchanged encoded layer or page records. Include geometry, metadata, transforms, masks, paint, references, source dependencies and format version in invalidation. Bound cache size and evict before rejecting an edit. Compare canonical bytes with full encoding after Undo, Save As and branching history. Keep full encoding as fallback.
- [x] Prototype deferred reconstruction of hidden layers. Resolve visible Boolean operands, hierarchy and assembly dependencies first. Allow camera navigation during staging. Only admit edits once the target and dependencies are safe. Gate picking, show, export, MCP and Undo on the correct generation. Ensure cancellation restores the previous project and releases reservations.
- [x] Exercise interrupted writes, stale thumbnails, rapid successive saves, quota exhaustion, interrupted import, corrupt input, disconnection and reload. Check older native projects against [format documentation](NATIVE_PROJECT_FORMAT.md). Preserve previous valid saves and recovery checkpoints.

[Phase 11.4 implementation, paired measurements, compatibility checks and integration](PHASE_11_4_SAVE_RECOVERY.md). Desktop staging prioritises dependencies. Editing waits for the entire candidate. Orbitable source preview and encoded record reuse remain opt-in. The measurements use isolated desktop browser profiles on a shared host. Physical Quest timing and adoption of either experiment remain open.

**Exit evidence** Compare end-to-end times and memory on starter 64/128, the 20-source enclosure and all three local rail files if available. Never overwrite originals. Verify canonical reopen and resave, editable associations, colour and masks.

## 11.5 · Resolution and Boolean inspection

- [x] Explain world spacing, physical spacing, brush diameter in voxels, preview cap and expected memory cost before refinement. Test cancellation and refusal with transformed, masked and painted clay. Ensure the retained original is recoverable and excluded from unintended output.
- [x] Prototype a separate user-requested high-detail Boolean inspection for a selected region. Estimate sample and memory cost, include the required halo and dependencies, allow cancellation, discard stale revisions and identify draft versus settled results. Keep editable sources and export settings unchanged.
- [x] Benchmark box, enclosure, repeated and moving cutters, patterns, dense and 192 fixtures. Compare draft and settled publication separately, including worst slice, allocations and peak geometry. Check cutter colour at transient poses, subtraction order, seams, thin walls and the smallest openings.
- [x] Verify STL and GLB dimensions, winding, manifold checks, part identity and clearances against actual exports. Document when a locally finer clay layer becomes limited by final sampling. Keep preview quality separate from print quality.

[Phase 11.5 implementation, measurements, regression results and remaining limits](PHASE_11_5_BOOLEAN_INSPECTION.md). Desktop inspection and aligned section checks are complete. Open work includes off-axis accuracy, Quest interaction and frame times, and a printed fit coupon.

**Exit evidence** Require field, mesh and colour equality for performance-only changes. For deliberate quality changes use measured dimensional error and topology against the agreed reference. A nicer preview cannot establish printable fit.

## 11.6 · Guided enclosures and MCP

14 December 2026 · First increment over d132c2f. In **Build → Enclosure**, open **Guide me through an enclosure**. The five links lead to existing tools. Choose a component or work from measurements, set the housing dimensions, then preview and create the parts. For an existing pair, select its base or lid and choose **Edit selected**. Posts and cutouts, fit review and export become available in the guide once a pair is selected. Preview each feature separately. The guide leaves expert controls available.

New housing estimates use the recipe source count, including rails, retention bumps and any initial MCP features. Read `scene_summary` before proposing and use the returned revision. Enclosure and component proposals include `preflight` with free modelling slots, calibration and reconstruction status, including the selected `previewCap`. A creation plan also reports required slots and usable height. For edits that reuse sources, the existing dry run determines capacity. A pending display rebuild is advisory. A busy editor, invalid scale, stale revision or insufficient creation capacity refuses the request. Approval still applies only to the exact staged plan.

The quick suite passed 21 tests and the full check passed 1,905. The production workspace smoke exercised invalid input, preview cancellation, creation, feature selection and navigation to fit and export. The isolated component MCP smoke passed nine scenarios in 131 calls with `CENTRA_COMPONENT_REPORT=work/116/components CENTRA_COMPONENT_MCP_PORT=5297 node scripts/component-mcp-smoke.mjs --model-only`. Production JavaScript contained no agent session route or proposal tool names.

Keep the remaining checklist open for desktop and MCP parity on the same populated design, first-time use, reconnect after reopening and physical measurements. The guide provides navigation and checks, without automatically sizing a housing to a reference or certifying fit.

- [ ] Build an optional guided path through component selection, housing dimensions, wall and lid clearance, posts, cutouts, fit review and export. Reuse the current recipe and validation code. Preserve direct expert editing. Show a repairable reason for a blocked step and preview the affected parts before committing.
- [ ] Use the existing scene summary to check capacity, units, pending work, preview cap and current revision before a proposal. Give actionable refusal messages. Keep connection approval, edit permission and exact-plan approval distinct. Test revoke, disconnect, stale project, cancelled proposal, Undo/Redo and reconnect after reopen.
- [ ] Exercise the same design through desktop and MCP. Check Pi 4, rotated ESP32, tactile button, refit after moving a reference, stable cutter identity, native reopen and independent exports. Verify production builds still exclude the development bridge.
- [ ] Print a representative lid, rail and opening coupon. Record material, printer, settings, measured tolerances and assembly result before changing fit defaults.

**Exit evidence** A fresh user can create and revise an enclosure without losing editable relationships. A rejected plan leaves the scene untouched. Approved changes remain reversible. Store measured physical evidence separately from simulation.

## 11.7 · Release and next handoff

[14 December 2026 release results, timing comparisons, limitations and next validation](PHASE_11_7_RELEASE.md). The desktop release checks passed. Earlier open tasks, including headset, usability and printed fit validation, remain open.

Run these from the repository root. The browser checks need a current production build, Playwright and local ports. See the [benchmark recipes](PHASE_11_SCULPT_WORKSPACE.md#reproduction) for trace and fixture paths.

```sh
npm run test:quick
npm run check
npm run test:studio:browser
node scripts/sparse-persistence-browser-smoke.mjs
node scripts/sparse-csg-browser-smoke.mjs
node scripts/sparse-move-browser-smoke.mjs
mkdir -p work/117
CENTRA_COMPONENT_REPORT=work/117/model CENTRA_COMPONENT_MCP_PORT=5299 node scripts/component-mcp-smoke.mjs --model-only
CENTRA_COMPONENT_REPORT=work/117/model CENTRA_COMPONENT_MCP_PORT=5298 node scripts/component-mcp-smoke.mjs --export-only --cancel-first
STUDIO_REPORT=work/117/starters.json npm run benchmark:studio
```

- [x] Run the component browser export scenarios separately without `--model-only`. Compare matched JSON reports with `npm run benchmark:studio:compare -- before.json after.json`. Save raw traces under an ignored work directory.
- [x] Update the user guide, status, roadmap and this checklist. For each change record the fixture, revision, device, repetitions, baseline, candidate, tail regressions, correctness evidence, fallback and next unresolved question.
- [x] Keep paging, indexed live geometry, background workers and contiguous reads opt-in unless paired evidence supports promotion. WebGPU, adaptive resolution and replacing the SDF engine remain separate research.
