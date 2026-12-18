# Phase 11.3 · Sparse stroke responsiveness and working area

18 December 2026 · Baseline main a0b8c60 with the existing uncommitted Phase 11.7 release and enclosure/MCP preview work.

## Decision

This trial used the foreground scheduler and non-indexed extraction. The [current editor](VR_FACE_PERFORMANCE.md#quest-sculpting-switches) defaults to indexed geometry and selects non-indexed geometry for the resumable experiment. Enable the new foreground slab experiment for a session using `?resumableLiveMesh=1`. It is independent of the existing background experiment, which takes priority, and is disabled for indexed and contiguous-cell extraction. There is also a separate `?focusReleasedBrush=1` scheduling probe. It preserves the final brush address only for the first release slice, then restores normal FIFO servicing. It does not require the slab experiment. Both options remain disabled by default. There is no native file format or MCP command change.

The experiment extracts one Z slab of cells at a time in the original Z/Y/X order, retaining one unfinished 16-cell chunk per mesher. It captures the same two-sample normal halo once. The budget is checked between slabs, using the existing live frame headroom. A slab, halo capture or completed mesh publication can still exceed the requested budget. Scratch accounting includes the halo and accumulated position and normal values. Runtime allocator overhead is estimated separately by process RSS.

The old mesh stays installed and pickable while extraction is unfinished. Only a complete replacement passes through the existing publication path, including colour and mask updates. Overlapping sample or stencil invalidation abandons the partial chunk. Growth, Undo cache restoration, synchronous staging and disposal discard partial work. Dirty IDs retain their existing insertion age and current brush focus; the 50 ms oldest-first rule stays in place. An invalidated aged head can fall back to a complete synchronous rebuild. That fallback bounds starvation from repeated edits at the cost of a possible long frame. Project replacement disposes the old runtime.

Sparse diagnostics report remaining axis samples, signed negative coordinate allowance, resident pages, configured logical sample allowance and estimated project bytes. A visible desktop warning appears when a limit has 15% or less remaining, prioritising memory. The idle XR shortcut card checks once per second and uses the same warning. Active controller feedback takes precedence. Spacing and logical admission remain fixed. The desktop warning names **Place detail sphere** for local layers where layer and memory admission permit. Memory warnings suggest saving a copy and reopening to release session Undo history.

## Reproduced mixed traces

The archived working tree includes tracked and untracked files (excluding ignored generated data and private projects). Its SHA-256 is `db70dd600831f3efa9a092acd0a0735fd04121e84cbf129aad06b01b48807a41`. Local archive:
`work/phase-11-3/baseline/source.tar.gz`. No commit, reset or push was performed.

Apple M5 Pro, Node v26.8.1. The original uninstrumented compact run measured 10.32 / 18.02 / 30.77 ms p50/p95/p99 against the prior report's 30.39 ms historical p99. Three alternating archived-baseline / opt-in candidate native runs used the matching 1 mm compact, tube, branch and island workloads. The native runs drained the queue without waiting for a display frame. No intentional concurrent build or test ran during the measured sequences. Host-wide idle conditions and thermal equivalence were not independently established. Later enclosure smoke tests observed a load average above 40, and thermal telemetry was unavailable. Native measurements cannot establish display frame delivery.

All 30 candidate results matched their paired baseline mesh SHA-256 (ordered chunk positions and normals), dimensions, origin, spacing and topology. The harness independently verified decoded resident page equality, remesh identity and the last stroke through Undo and Redo.

Median of each run's percentile (milliseconds). The tube and branch below are the 1 m traces. The islands have only five strokes per run and are excluded from latency decisions.

| Trace | Strokes | Full stroke p50 / p95 / p99 baseline | Candidate | Remesh slice p99 baseline → candidate | Queued work age p99 baseline → candidate |
| --- | ---: | --- | --- | --- | --- |
| Compact | 132 | 10.44 / 18.31 / 31.38 | 11.09 / 18.10 / 31.91 | 5.60 → 3.10 | 24.18 → 18.30 |
| Tube | 143 | 7.75 / 12.74 / 13.77 | 8.23 / 13.35 / 18.29 | 3.93 → 2.36 | 9.50 → 10.68 |
| Branch | 268 | 8.42 / 15.44 / 18.48 | 7.80 / 14.68 / 17.82 | 4.34 → 2.34 | 12.09 → 11.68 |

| Stage, median of run p99s | Compact baseline → candidate | Tube baseline → candidate | Branch baseline → candidate |
| --- | ---: | ---: | ---: |
| Apply and record stroke | 9.41 → 9.51 | 6.64 → 7.39 | 8.80 → 9.74 |
| Release (history plus first rebuild) | 6.13 → 4.12 | 5.04 → 4.44 | 5.31 → 4.09 |
| Drain after release | 17.20 → 16.69 | 5.87 → 7.64 | 7.07 → 7.56 |
| First post-release publication proxy | 19.98 → 17.39 | 13.19 → 12.87 | 15.90 → 15.46 |
| Diagnostics | 0.07 → 0.03 | 0.03 → 0.03 | 0.06 → 0.05 |

The original three instrumented runs recorded the first publication *after* release; a mesh already published by release could be missed. The current reproduction script records that case as well. Surface revision is only a publication proxy until a frame actually displays it. Queue age was sampled during draining. Release contains history accounting and publication; comparisons do not isolate causal effects of changes in Phase 11 page sharing or scratch reuse.

Peak settled tracked bytes matched exactly (compact 23,020,184, tube 66,449,684, branch 85,716,812). Sampled process RSS medians were 345.74 → 341.49 MB, 421.22 → 436.31 MB and 462.26 → 500.55 MB respectively. Measurements are process-wide and include previously completed fixtures. Max queued chunk counts were 20, 12 and 13 with either build. Native drain throughput regressed for the 1 m tube; the slice reduction alone is insufficient to promote this scheduling strategy.

## Page sharing, scratch reuse, history and diagnostic cost

Two alternating pairs for each cost probe used only the archived baseline. Each probe changed one implementation or one observation setting. The compact, 1 m tube and 1 m branch traces all produced identical geometry and topology on both runs (24 comparisons). Values are the median of the two measured run percentiles. Compare within each pair.

| Probe (current → reverted) | Compact | Tube | Branch |
| --- | ---: | ---: | ---: |
| Full stroke p50, revert extraction scratch reuse | 10.84 → 12.98 | 8.16 → 9.43 | 7.71 → 8.94 |
| Full stroke p99, revert extraction scratch reuse | 33.60 → 31.74 | 16.93 → 20.50 | 18.24 → 20.71 |
| Extraction and geometry p99, revert scratch reuse | 5.32 → 5.58 | 4.15 → 5.00 | 3.96 → 4.47 |
| Growth page copy p99, restore copying instead of sharing | No growth | 0.30 → 3.64 | 0.63 → 7.53 |
| Full stroke p99, restore page copies | 31.01 → 32.56 | 17.00 → 23.29 | 19.31 → 25.35 |
| Full stroke p99, restore repeated history timeline enumeration | 32.88 → 32.78 | 16.58 → 15.03 | 19.69 → 20.35 |
| Extra post-stroke diagnostic p99, omit diagnostic call | 0.03 → 0.01 | 0.07 → 0.01 | 0.05 → 0.00 |

Phase 11 page sharing produces a strong growth-specific improvement. Scratch reuse reduces typical stroke CPU, while compact p99 remains mixed. Restoring the repeated history timeline enumerations did not reveal a consistent tail effect in these short, single-layer cases. The optional post-stroke diagnostic call cost little in this workload. Internal resident admission still measures memory.

## Near-brush priority and publication

A second two-pair native stage run evaluated final-brush priority by itself and the slab experiment by itself. Each release uses the same final dab position and radius. The instrumented surface update separates non-empty published chunks overlapping that local brush AABB from distant chunks. This bounds the observation to the brush vicinity without requiring a display readback. All 12 candidate outputs matched the archived mesh hashes. Timing headers use p99, medians across the two runs.

| Trace | First near publication baseline / focus / slabs | First distant publication baseline / focus / slabs | All edits/s baseline / focus / slabs |
| --- | --- | --- | --- |
| Compact | 19.47 / 20.28 / 19.27 | 21.71 / 29.04 / 23.51 | 77.40 / 75.53 / 71.42 |
| Tube | 13.97 / 13.66 / 17.24 | 18.85 / 21.95 / 16.54 | 101.21 / 97.97 / 92.57 |
| Branch | 15.58 / 15.44 / 18.62 | 16.90 / 19.88 / 16.41 | 97.31 / 94.38 / 93.66 |

The near-publication sample counts were 129 / 143 / 268 and distant counts were 91 / 97 / 202, identical between builds. Focus at release yielded small gains on the long traces while delaying distant publication. The slab experiment did not improve near feedback consistently. The additional instrumented runs captured peak retained partial estimates of about 0.53 MB compact, 0.83 MB tube and 0.74 MB branch. Neither scheduling option warrants promotion.

## Desktop browser replay

Two alternating pairs, fresh isolated Chromium contexts, same 1 mm compact and branch input traces, 1440 × 1000 viewport. The animation callback replay waits for every release to settle before the next stroke. The results include Undo and Redo. A first published frame is the next replay callback that observes a changed surface revision. It is a proxy for visibility, and the headless browser does not establish screen-to-eye latency. Estimated missed 60 Hz opportunities are computed from the rounded inter-callback interval; they are not compositor-reported dropped frames. The headless renderer has long frame intervals even at baseline.

| Trace / pair | Frame p95/p99 baseline → candidate | First published frame p99 | Drain p99 | Queue age p99 | Estimated missed 60 Hz intervals | Strokes/s |
| --- | --- | --- | --- | --- | --- | --- |
| Compact 1 | 66.7/66.8 → 66.7/66.7 | 66.8 → 66.7 | 166.7 → 200.1 | 113.7 → 150.7 | 593 → 685 | 8.74 → 7.50 |
| Compact 2 | 66.7/66.7 → 66.7/66.8 | 66.7 → 66.8 | 166.7 → 216.6 | 118.2 → 161.4 | 624 → 728 | 8.34 → 7.14 |
| Branch 1 | 183.4/200.0 → 183.4/200.0 | 200.0 → 216.6 | 533.3 → 566.7 | 357.7 → 383.1 | 2436 → 3174 | 5.57 → 4.28 |
| Branch 2 | 183.4/200.0 → 183.4/200.1 | 200.0 → 216.7 | 566.7 → 583.4 | 372.0 → 382.0 | 2712 → 3169 | 5.01 → 4.28 |

All four pairs matched final triangle counts (compact 109,432 and branch 461,934). Sampled tracked peaks were compact 23.07–23.09 → 23.56–23.70 MB and branch 82.81 → 82.64–82.83 MB. The slab prototype improved native slice times but worsened frame-facing queue drain and throughput. Retain the foreground default.

### Overlapping strokes

A further two alternating compact browser runs submit the next trace stroke every animation callback while the earlier queue is still dirty, then wait after the final stroke before Undo and Redo. All six runs overlapped 131 of 132 strokes, settled at 109,432 triangles, and finished with zero pending regions. Queue age and missed interval counts are sampled during this saturated headless replay, separate from the release-by-release trials.

| Build / pair | Frame p95/p99 ms | Queue age p99 ms | Peak queue | Estimated missed 60 Hz intervals | Strokes/s | Near-frame observations (of 132) |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Baseline 1 | 116.8 / 133.4 | 1057.6 | 31 | 664 | 9.81 | 62 |
| Focus 1 | 116.7 / 133.4 | 914.9 | 33 | 670 | 9.74 | 71 |
| Slabs 1 | 150.0 / 216.6 | 2165.3 | 39 | 746 | 8.85 | 49 |
| Baseline 2 | 116.6 / 133.4 | 915.6 | 31 | 636 | 10.17 | 66 |
| Focus 2 | 116.7 / 166.6 | 891.6 | 30 | 660 | 9.86 | 69 |
| Slabs 2 | 150.0 / 166.7 | 2240.6 | 39 | 693 | 9.41 | 45 |

Sampled tracked peaks were 15.20–15.29 MB baseline, 15.23–15.25 MB focus, and 15.30–15.48 MB slabs. With overlapping input, an earlier stroke can be coalesced before a frame ever displays its own replacement, so near-frame observations are incomplete and should not be treated as a full per-stroke p99 latency distribution. Final-brush focus increased the observed near-change coverage with slightly lower queue-age tails, but frame tails and throughput remained mixed. Slabs increased queue age in both runs. The 50 ms rule is an overdue-service priority, not a hard bound on elapsed queue age under sustained overload. The matching drain and exact native tests establish eventual progress for these short traces only.

## Working area evidence

At 1 mm local spacing the compact trace settled at 129³; the 1 m tube extended to 1057 × 65 × 65, branch to 1057 × 705 × 769, and islands to 1073 × 689 × 769. All exceeded the legacy cube where appropriate, and the long traces crossed signed page seams. The 1153-axis limit leaves at most 96 extra samples on the longest tube and branch axes, and 80 on the islands axis. The branch retained 3921 logical resident pages of the standard 13,824-page limit. Its peak settled tracked estimate was 85.72 MB. Existing admission can still refuse a particular growth footprint due to history, memory, boundary values or local detail restrictions.

The second browser branch candidate showed an early axis warning before any stroke refusal. The final warning was moved outside the collapsed mesh details. A production browser smoke then imported a generated ±0.5 m signed fixture, verified that the axis warning and **Place detail sphere** advice were visible, and checked that the warning cleared upon adding a new clay layer. The idle headset card remains physically unverified.

## Reproduction

From the repository, with the existing local Phase 8.3 trace. Extract the baseline into an isolated directory outside the repository so its Biome configuration is outside the release-check traversal. Link the repository dependencies and compile the isolated inputs once. Copy the current measurement script to the archived tree; its instrumentation is shared by both runs. Keep every output distinct.

```sh
repo="$PWD"
trace="$repo/work/narrow-band-perf/cost-aware/growth-exact-3-narrow-cap8-1-1.json"
reports="$repo/work/phase-11-3"
base="$(mktemp -d /tmp/centra-phase-11-3.XXXXXX)"
tar -xzf "$reports/baseline/source.tar.gz" -C "$base"
ln -s "$repo/node_modules" "$base/node_modules"
cp scripts/benchmark-sparse-persistence.mjs scripts/profile-sparse-editor.mjs "$base/scripts/"
(cd "$base" && node scripts/compile-core.mjs)
for run in 1 2 3; do
  (cd "$base" && node scripts/benchmark-sparse-persistence.mjs "$trace" "$reports/base-$run.json")
  RESUMABLE_LIVE_MESH=1 node scripts/benchmark-sparse-persistence.mjs "$trace" "$reports/candidate-$run.json"
done
```

For the cost probes use `sh work/phase-11-3/run-cost-probes.sh` (local recorded driver). It creates a disposable copy of the archived source, and changes only one file or measurement setting at a time. Recreate the historical source variants with `git show b591cc2:src/mesh-extraction.ts` and `git show b591cc2:src/sparse-sdf.ts`. The history probe changes only `memoryEstimate`, removing the cached `timeline = this.historyEntries()` local and restoring the five independent `this.historyEntries()` calls. Restore the archived source files between each variant and compile before running. The diagnostic probe sets `STROKE_BENCH_SKIP_DIAGNOSTICS=1`. All four probes use `STROKE_BENCH_CORE=1` and run two baseline/probe pairs. The stage report also supports `STROKE_BENCH_DISABLE_UNDO_CACHE=1` for an independent Undo-cache comparison.

Repeat the near-brush probe using `STROKE_BENCH_CORE=1`; run the archived baseline followed by `FOCUS_RELEASED_BRUSH=1` and separately `RESUMABLE_LIVE_MESH=1` on the candidate. The current benchmark distinguishes publication inside the final brush AABB, publication outside it and the total queue drain. The browser replay also records the corresponding next-frame proxies.

For frame replay, use the same isolated source tree and scripts. The sparse-only mode uses the same 1 mm lattice and captures compact and branch separately.

```sh
(cd "$base" && SPARSE_ONLY=1 PROFILE_KINDS=compact,branch node scripts/profile-sparse-editor.mjs "$trace" "$reports/browser-base.json")
SPARSE_ONLY=1 PROFILE_KINDS=compact,branch RESUMABLE_LIVE_MESH=1 node scripts/profile-sparse-editor.mjs "$trace" "$reports/browser-candidate.json"
# For overlapping input, set CONTINUOUS_REPLAY=1 and PROFILE_KINDS=compact for each build.
# Compare FOCUS_RELEASED_BRUSH=1 and RESUMABLE_LIVE_MESH=1 independently.
npm run test:quick
npm run check
# Create a disposable copy of the candidate including its uncommitted source.
candidate="$(mktemp -d /tmp/centra-phase-11-3-candidate.XXXXXX)"
git ls-files -co --exclude-standard -z | tar --null -T - -cf - | tar -xf - -C "$candidate"
ln -s "$repo/node_modules" "$candidate/node_modules"
cd "$candidate"
node scripts/compile-core.mjs
npm run build
STUDIO_SMOKE_PORT=53717 npm run test:studio:browser
RESUMABLE_LIVE_MESH=1 FOCUS_RELEASED_BRUSH=1 WORKING_AREA_WARNING=1 SPARSE_PERSISTENCE_SMOKE_PORT=53703 node scripts/sparse-persistence-browser-smoke.mjs
RESUMABLE_LIVE_MESH=1 FOCUS_RELEASED_BRUSH=1 SPARSE_SMOKE_PORT=53799 node scripts/sparse-csg-browser-smoke.mjs
RESUMABLE_LIVE_MESH=1 FOCUS_RELEASED_BRUSH=1 SPARSE_MOVE_SMOKE_PORT=53709 node scripts/sparse-move-browser-smoke.mjs
ENCLOSURE_SMOKE_PORT=53796 ENCLOSURE_SMOKE_TIMEOUT_MS=120000 node scripts/enclosure-preview-smoke.mjs
CENTRA_COMPONENT_MCP_PORT=53782 CENTRA_COMPONENT_REPORT="$reports/components" node scripts/component-mcp-smoke.mjs --model-only
```

## Verification

The focused suite passed 87 tests. The quick suite passed 21. The initial repository check completed with 1,915 passing tests across 143 files, including strict TypeScript, format, lint and production build. The final clean Phase 11.3 overlay passed `npm run check` in full with **1,917 of 1,917 tests** (143 files, normal four-file concurrency, 176.91 s test wall time). Final logs are `work/phase-11-3/check-isolated-retry.log` and `quick-final-2.log`. Six focused resumable/live scheduling tests also passed, including a deterministic 50 ms aged-head fallback test and release of unfinished work when retiring a project. Candidate Move and Cut tests ran with both experimental flags enabled (10 tests), using isolated source and compiled fixtures.

The default production Studio smoke passed the seven guided actions, short taps/drags, layout navigation, refinement, local detail placement, Undo/Redo and save. Production persistence, sparse CSG and Move/Cut All ran in a disposable build with both experimental flags. They passed archive, worker, Boolean, and recovery round trips, and the capacity warning described above. The isolated model-only MCP run passed all nine scenarios with 143 calls, including expected refusals, stale revision, native round trip, component refit and paired detail approvals. No browser errors were reported. The first standalone enclosure smoke timed out waiting 30 seconds for the evaluated assembly view after applying the recipe. The archived pre-change build passed the same create and evaluated-view step in 46.59 s with the longer allowance, establishing that the original timeout can also occur before Phase 11.3. The candidate completed the evaluated view in 126.39 s during a later period with host load above 40. The differing conditions do not support attribution of that timing difference to this patch. With the longer wait, the candidate completed the full standalone production smoke, including rapid dimension changes, Solid/X-ray/Technical views, create, update, cutout attachment, cancellation and manual preview. The smoke script exposes its timeout and port as optional environment settings; the default timeout remains 30 seconds.

The first preservation check found no existing source outside the scoped Phase 11.3 files differed from the captured working tree. During later verification, an independent sculpt-sound change appeared in the shared checkout, including new audio assets and source changes in the desktop and XR tool paths. The sound changes have been preserved, including its additions to the shared main, UI and XR experience files. The original continuation sections outside 11.3 remained byte-for-byte identical at the preservation check. No live editor or personal project was opened.

To reproduce Phase 11.3 independently of the concurrent changes, apply the local code overlay after extracting the captured baseline. The overlay includes the scoped source and verification scripts/tests (documentation is in this handoff) and the final capacity guidance guards. Its SHA-256 is `407be56f1d02820d4a6f78268b6fc5068970cd8dbd919a1aeacb9c73399efdc3`.

```sh
verified="$(mktemp -d /tmp/centra-phase-11-3-final.XXXXXX)"
tar -xzf work/phase-11-3/baseline/source.tar.gz -C "$verified"
tar -xzf work/phase-11-3/phase-11-3-overlay.tar.gz -C "$verified"
ln -s "$PWD/node_modules" "$verified/node_modules"
(cd "$verified" && TEST_CONCURRENCY=2 npm run check)
```

The shared-checkout and isolated-overlay run logs are separate so the concurrent code is not accidentally attributed to this phase. A later shared-tree check passed 1,915 of 1,917 tests. One existing test asserted the default concurrency while the documented environment override was set, and one existing planar-export cancellation test relied on a real 5 ms sleep to cross a 5 ms deadline. Both tests now exercise those conditions deterministically; their 11 focused tests passed with the same concurrency override. The first isolated full run had already loaded the old timer test before the correction and finished with 1,916 passing tests. The final full run started with the corrected overlay and passed all 1,917, including both corrected tests. Production export and test-runner behavior are unchanged.

## Remaining acceptance

- A physical device inventory was attempted with ADB. The successful device listing contained no attached devices. No Quest frame, thermal, input, controller-to-display or secure-preview result can be claimed. Repeat the documented matched 90 Hz protocol on a connected Quest 3 and test the secure preview before promotion.
- Repeat first-visible-change and overlapping-input measurement using representative desktop rendering and physical display instrumentation. Test bounded queue age and memory in a sustained headset session, including tracking loss and real frame delivery.
- Test capacity warnings and use of detail layers with first-time desktop and headset users. Keep Phase 11.4 separate.
