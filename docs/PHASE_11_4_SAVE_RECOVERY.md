# Phase 11.4 · Save, reopen and recovery

18 December 2026 · Dedicated worktree on `a0b8c60`, plus the supplied staged 35-file snapshot. No format bump, background migration or changes to original projects.

## Decisions

- **Default open.** Keep the last desktop frame behind the Library modal during reconstruction. The previous loop often rendered a whole obscured scene between two-chunk batches. Now the loader works across layers in approximately 4 ms slices, at most eight chunks per call, checking cancellation and tracked memory around batches. It yields via MessageChannel instead of nesting zero-delay timers. Assembly restoration uses the same task queue with its original sampling, mesh and resolution rules. A chunk can still overrun the slice.
- **Primitive displays and recovery.** The validated primitive already replaces its entire voxel display with the generated primitive mesh. Skip extraction only for a pristine initial dense queue on staged restoration. Edits, rebinds and normal live meshing keep the existing path. Previously the discarded voxel display remained owned by the mesher. With 20 high-resolution sources this could prevent a checkpoint even though a direct manual save fit. For consecutive assembly projects, release the previous derived assembly before evaluating its replacement. On cancellation dispose the candidate, rebuild the previous assembly and keep the previous source project and Undo history.
- **Default validation.** Sparse surface admission uses the existing page cell reader with its x-fastest samples reordered into tetrahedron winding. Sample, padding, boundary and aggregate triangle checks stay in place. The test compares all 256 sign configurations at a three-axis page seam against dense counting.
- **Default storage.** Carry the save's original interruption signal and expected write token into the strict IndexedDB transaction. This catches a deleted and recreated record even at the same revision. A forced database close now drops the cached connection for both stores. Library and recovery remain independent. Success means transaction completion. A browser or storage device can still lose data. Keep portable backups.
- **`?reuseNativeRecords=1`.** A worker keeps the last successful generation for up to 15 seconds. The editor charges 12 MiB for retained records and evicts before edit admission, replacement, interruption or a snapshot refusal. Without that headroom it uses the ordinary encoder. Transfer always owns a fresh archive. One generation can contain a mix of hits and misses. This deliberately favours consecutive Save, Download and checkpoint operations. A modelling command can clear even reusable records.
- Only the field and its validation result are cached. Compare version, stable layer ID, grid, signed origin, extent, spacing, sparse descriptor and primitive parameters, then compare every Float32 with signed zero and every ordered page address. Analytic records retain exact input samples as witnesses. No revision or fingerprint alone can grant a hit. The encoder always validates and emits fresh project settings, poses, hierarchy, Boolean links, assembly and source metadata, masks, paint, reference bytes and offsets. Aggregate budgets are recomputed even for hits. Oversized fields miss. Optional record allocation failure drops the cache.
- **`?deferHiddenMeshes=1`.** Desktop Library Open provides a separate orbit camera inside the modal. Right-drag to inspect. The prior view stays available through decode. Where hidden work or assembly restoration remains, the modal shows a labelled source preview first. It can include raw operands before final cuts. The view uses temporary lighting and orbit changes do not overwrite the saved camera. Combine flags with `&`.
- Fields, references and channels are validated eagerly. The first display pass includes the active layer, effectively visible layers, enabled Boolean operands recursively, hierarchy ancestors, attached detail and printable part members. Other hidden display meshes wait for the second pass. **Editing waits for atomic publication** including hidden work and any assembly preview attempt. The candidate never enters the live pick graph, Show controls, Undo, export or MCP during staging. The existing busy gate and modal own input, and abort identity is checked across yields and before swapping editors. Cancellation disposes the candidate and temporary orbit controls. The old sources and history stay live, with display reconstruction on rollback if memory pressure required eviction. An assembly preview failure can still open editable sources with a warning.

## Measurement method

Use a fresh disposable Chromium context per fixture. Cold means the first import in that context. Warm repeats the same input in the same tab after saving and checkpointing. Both import a new independent Library record. Each row is one observation. The project and workers are new on each import. Warm does not mean the operating system's file cache was cleared or that an entire project can skip validation.

The profiler compiles local production bundles with probes under ignored `work/phase-11-4`. No profiler globals are included in the shipped editor. File change starts the open clock. Library import validates and remaps IDs before its transaction. Open reads and decodes again. First surface is a candidate mesh draw callback, including the opt-in source preview. It measures submission to the renderer, not display latency. Edit is the release of the editor busy gate, before any later Boolean refinement or automated interaction. A locked or hidden selection keeps its normal restrictions. Save runs from header click to transaction completion. Download runs from menu click through Playwright reading the completed file. Recovery runs from a forced urgent dirty tick to checkpoint commit, excluding normal debounce. Thumbnail time covers optional capture, which can be skipped when no suitable preview exists. Worker overhead includes startup, transfer and queueing. Decode includes input validation. Validation on save includes analytic eligibility and metadata work. Pack includes output allocation and optional record retention. Remaining worker time includes hydration and checksum.

Sampled heap is Chromium's main-page JS heap. Tracked memory uses the larger of the sampled live editor plus composite and the staged old-plus-candidate measurements at admission checks. It includes conservative reservations. These are separate estimates, not process RSS, GPU use or an instantaneous peak across workers. Long tasks are main-thread PerformanceObserver entries of 50 ms or more. Times in milliseconds, memory in MiB.

## Findings

The three original rails all reproduced the memory failure. Cold Library saves used the direct fallback and **all three cold checkpoints were refused**. Warm opens could not fit both assembly previews. They opened editable sources with a warning and the subsequent files omitted the saved preview intent. In the new runs, all six downloads retained the preview intent, their binary payloads matched the input and every checkpoint committed under the existing limit.

In the controlled comparison, first safe edit for the rails advanced from **18.3–22.8 s to 7.2–8.6 s**. With the experimental view, first submitted source surfaces appeared in 1.49–2.94 s. Assembly evaluation still consumed roughly 5–6 s. Its preview is derived data. No modelling source, quality cap or print resolution was reduced.

First saves have a cost. The new cold rail Library commits took 532–550 ms versus 473–483 ms on the prior direct path. The new route includes snapshot copy and worker communication. Repeat rail downloads fell from 399–585 ms to 337–357 ms with reuse. New rail recovery took 330–354 ms. Tracked peak rose to about 240 MiB with working snapshot and cache reservations, versus 222–225 MiB before. The 256 MiB admission estimate does not constrain Chromium's total heap.

Base is the supplied staged code. New uses both experiments unless specified. Runs were sequential, new then base, on a heavily shared development host with other test or profiling jobs active. The browser contexts were isolated. Use per-stage results to interpret the wall times. These are single observations under varying load and do not establish typical latency or frame tails.

### Separate electronics repeat

The earlier 10.64 s result used a development browser during a full suite. Here the exact 29,290-byte v24 input ran in a fresh 900 × 640 headless browser with normal rendering, both experiments off and no MCP connection. No other job from this worktree ran during this pair. The pre-run process check found no other Node test or profiling command. One-minute host load averages were 16.2 and 16.5 for base, 15.8 and 16.0 for new. These are idle-browser timings on a shared host. The older development observation and these production builds have different load and automation overhead.

| Build | Run | Playwright import and open | Surface | Edit | Mesh | Save | File | Recovery | Tracked MiB |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Base | Cold | 2,474 | 2,247 | 2,237 | 1,743 | 50 | 52 | 47 | 37.9 |
| Base | Warm | 1,243 | 1,074 | 1,065 | 864 | 48 | 52 | 50 | 54.4 |
| New | Cold | 773 | 545 | 533 | 9 | 49 | 54 | 51 | 17.3 |
| New | Warm | 374 | 211 | 201 | 4 | 48 | 51 | 50 | 17.3 |

One long task was observed per full cycle (174, 159, 175 and 157 ms respectively). An earlier repeat while a two-worker test invocation ran elsewhere measured 2,704/1,419 ms before and 803/402 ms after for cold/warm automated opens.

The automation clock starts before supplying the file and ends after the dialog closes and the script checks for errors. The timing improvement is concentrated in source meshing. Additional loaded baseline runs at 1440 × 1000 reached 19.68 and 14.20 seconds for the electronics project. A loaded, continuously rendering rail run at 900 × 640 exceeded 240 seconds during assembly reconstruction. These observations prompted a separate, controlled comparison.

### End-to-end results

Load is the one-minute host load average at the start of the sample on 15 logical CPUs. Tasks and longest cover file change through the attempted checkpoint, including intervening UI actions. A refused checkpoint has no commit time.

| Fixture | Run | Build | Load | Surface | Edit | Save | File | Recovery | Tasks | Longest | Tracked | Heap |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Bevel | cold | base | 40.9 | 21901 | 21871 | 473 | 444 | refused | 29 | 819 | 224.9 | 276.8 |
| Bevel | cold | new | 51.1 | 2258 | 7755 | 532 | 337 | 339 | 2 | 94 | 240.1 | 204.9 |
| Bevel | warm | base | 34.4 | 18648 | 18625 | 411 | 399 | 394 | 1 | 294 | 222.3 | 385.3 |
| Bevel | warm | new | 43 | 1506 | 7216 | 537 | 350 | 341 | 0 | 0 | 240.1 | 244.3 |
| Bevel 015 | cold | base | 28.9 | 18342 | 18313 | 477 | 467 | refused | 3 | 933 | 224 | 274.4 |
| Bevel 015 | cold | new | 41.7 | 2551 | 8062 | 538 | 339 | 336 | 8 | 97 | 239.5 | 203.6 |
| Bevel 015 | warm | base | 29.8 | 21016 | 20986 | 610 | 585 | 575 | 1 | 387 | 221.5 | 386.1 |
| Bevel 015 | warm | new | 41.9 | 1494 | 7215 | 532 | 352 | 339 | 0 | 0 | 239.5 | 256.2 |
| Retention | cold | base | 33.4 | 22813 | 22782 | 483 | 460 | refused | 29 | 1133 | 224 | 272.6 |
| Retention | cold | new | 43.1 | 2938 | 8608 | 550 | 351 | 330 | 24 | 205 | 239.6 | 203.3 |
| Retention | warm | base | 33.8 | 20984 | 20957 | 568 | 556 | 548 | 1 | 426 | 221.5 | 386 |
| Retention | warm | new | 39.2 | 1487 | 7374 | 552 | 357 | 354 | 0 | 0 | 239.6 | 319.7 |
| 20 sources | cold | base | 36.7 | 2713 | 2695 | 77 | 68 | 76 | 16 | 295 | 37.9 | 66.1 |
| 20 sources | cold | new | 38.4 | 1370 | 1354 | 83 | 19 | 8.2 | 2 | 279 | 29.3 | 39.3 |
| 20 sources | warm | base | 37.1 | 1309 | 1293 | 74 | 74 | 72 | 1 | 296 | 54.7 | 87.4 |
| 20 sources | warm | new | 38.8 | 282 | 266 | 72 | 19 | 7.9 | 1 | 277 | 29.3 | 48 |
| 64 | cold | base | 37.1 | 1844 | 1829 | 68 | 65 | 56 | 20 | 227 | 5.1 | 34.1 |
| 64 | cold | new | 38.8 | 1487 | 1475 | 52 | 18 | 7.9 | 6 | 202 | 15.9 | 32 |
| 64 | warm | base | 38.2 | 343 | 330 | 58 | 68 | 63 | 1 | 171 | 5.1 | 38.5 |
| 64 | warm | new | 39.4 | 234 | 224 | 36 | 19 | 4 | 1 | 175 | 14.5 | 42.2 |
| 128 | cold | base | 38.2 | 2640 | 2624 | 123 | 123 | 123 | 27 | 290 | 15.8 | 43.4 |
| 128 | cold | new | 39.4 | 1829 | 1815 | 91 | 20 | 15 | 14 | 328 | 27.8 | 46.2 |
| 128 | warm | base | 40 | 750 | 731 | 117 | 141 | 127 | 1 | 284 | 20.5 | 53.8 |
| 128 | warm | new | 39.5 | 391 | 379 | 81 | 19 | 10 | 1 | 339 | 27.8 | 56.9 |

### Open stages

Read is File.arrayBuffer. Import and Decode are the two worker decode passes. Transfer sums both startup and message overheads. DB covers the import write, list and selected record read. Mesh includes the staged draw when used. Preview is the assembly restore attempt. Automation and modal transitions explain much of the remaining time.

| Fixture | Run | Build | Read | Import | Decode | Transfer | DB | Hydrate | Mesh | Preview |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Bevel | cold | base | 176 | 512 | 519 | 290 | 543 | 8.9 | 5415 | 13683 |
| Bevel | cold | new | 85 | 488 | 484 | 117 | 352 | 6.5 | 163 | 5341 |
| Bevel | warm | base | 1.5 | 486 | 441 | 29 | 16 | 3.7 | 4952 | 12220 |
| Bevel | warm | new | 5.3 | 477 | 488 | 29 | 22 | 3.5 | 76 | 5632 |
| Bevel 015 | cold | base | 56 | 396 | 390 | 73 | 182 | 4.3 | 4460 | 12368 |
| Bevel 015 | cold | new | 105 | 485 | 494 | 132 | 443 | 5.8 | 166 | 5348 |
| Bevel 015 | warm | base | 7.7 | 501 | 502 | 30 | 10 | 2.9 | 5401 | 14010 |
| Bevel 015 | warm | new | 1.8 | 486 | 483 | 30 | 15 | 3.5 | 75 | 5642 |
| Retention | cold | base | 209 | 543 | 534 | 285 | 763 | 8 | 5582 | 13685 |
| Retention | cold | new | 167 | 479 | 500 | 211 | 521 | 8.8 | 186 | 5490 |
| Retention | warm | base | 2.2 | 500 | 510 | 27 | 16 | 3 | 5359 | 14074 |
| Retention | warm | new | 2.5 | 498 | 475 | 29 | 16 | 3 | 80 | 5807 |
| 20 sources | cold | base | 113 | 49 | 50 | 114 | 655 | 6.7 | 1009 | 0.1 |
| 20 sources | cold | new | 67 | 49 | 51 | 127 | 357 | 6.8 | 13 | 0.1 |
| 20 sources | warm | base | 0.3 | 54 | 56 | 34 | 13 | 2.3 | 1016 | 0.1 |
| 20 sources | warm | new | 0.4 | 55 | 49 | 25 | 12 | 2.1 | 7 | 0.1 |
| 64 | cold | base | 149 | 41 | 50 | 173 | 678 | 1.6 | 139 | 0.1 |
| 64 | cold | new | 71 | 16 | 18 | 159 | 446 | 1.7 | 49 | 0.1 |
| 64 | warm | base | 3.7 | 43 | 39 | 25 | 15 | 0.9 | 119 | 0 |
| 64 | warm | new | 0.5 | 22 | 18 | 29 | 14 | 1 | 46 | 0.1 |
| 128 | cold | base | 188 | 93 | 97 | 247 | 762 | 2.9 | 445 | 0.1 |
| 128 | cold | new | 92 | 51 | 52 | 160 | 458 | 2.7 | 147 | 0 |
| 128 | warm | base | 3.2 | 85 | 92 | 29 | 16 | 2.3 | 438 | 0.1 |
| 128 | warm | new | 2.4 | 51 | 52 | 32 | 17 | 2 | 120 | 0 |

### Save, download and recovery stages

Copy through Thumbnail refer to the first Library save. Direct indicates the memory fallback on the main thread. In that case, Codec is validation plus packing. Otherwise Codec is total time inside the worker, including both. File CPU and Recovery CPU are the respective codec times. Recovery DB is the checkpoint transaction. Hits are field records reused on download and checkpoint respectively. The first save after opening starts with an empty cache.

| Fixture | Run | Build | Copy | Transfer | Validate | Pack | Codec | Store | Thumbnail | File CPU | Recovery CPU | Recovery DB | File hits | Recovery hits |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Bevel | cold | base | direct | – | 457 | 3.9 | 460 | 9.7 | 0.1 | 433 | – | – | – | – |
| Bevel | cold | new | 14 | 20 | 468 | 14 | 494 | 2.6 | 0.1 | 317 | 325 | 2.2 | 13 | 13 |
| Bevel | warm | base | 16 | 15 | 365 | 3.4 | 377 | 1.8 | 0 | 378 | 379 | 1.9 | 0 | 0 |
| Bevel | warm | new | 16 | 13 | 477 | 15 | 504 | 2.8 | 0 | 323 | 327 | 6 | 13 | 13 |
| Bevel 015 | cold | base | direct | – | 460 | 3.7 | 463 | 11 | 0 | 455 | – | – | – | – |
| Bevel 015 | cold | new | 14 | 22 | 474 | 14 | 498 | 2.4 | 0 | 318 | 328 | 2.5 | 13 | 13 |
| Bevel 015 | warm | base | 8.8 | 35 | 546 | 4.7 | 562 | 3.2 | 0 | 543 | 542 | 4.6 | 0 | 0 |
| Bevel 015 | warm | new | 16 | 14 | 473 | 14 | 499 | 2.4 | 0.1 | 329 | 332 | 2.7 | 13 | 13 |
| Retention | cold | base | direct | – | 465 | 3.8 | 469 | 11 | 0 | 450 | – | – | – | – |
| Retention | cold | new | 11 | 22 | 487 | 15 | 513 | 2.7 | 0 | 320 | 322 | 2.5 | 13 | 13 |
| Retention | warm | base | 15 | 27 | 501 | 4.4 | 518 | 6.3 | 0 | 517 | 528 | 2.7 | 0 | 0 |
| Retention | warm | new | 15 | 14 | 490 | 15 | 518 | 2.6 | 0 | 332 | 347 | 2.8 | 13 | 13 |
| 20 sources | cold | base | 1.3 | 21 | 43 | 0.1 | 50 | 0.9 | 0 | 50 | 55 | 0.7 | 0 | 0 |
| 20 sources | cold | new | 1.3 | 21 | 44 | 5 | 57 | 0.6 | 0 | 6.2 | 4.2 | 0.8 | 20 | 20 |
| 20 sources | warm | base | 1.1 | 15 | 48 | 0 | 55 | 1.2 | 0 | 51 | 55 | 0.8 | 0 | 0 |
| 20 sources | warm | new | 1 | 12 | 44 | 4.6 | 56 | 0.6 | 0 | 6.8 | 4.4 | 0.7 | 20 | 20 |
| 64 | cold | base | 0.5 | 20 | 41 | 1.7 | 45 | 1 | 119 | 45 | 42 | 1 | 0 | 0 |
| 64 | cold | new | 0.7 | 23 | 20 | 1.8 | 25 | 1.4 | 169 | 3.2 | 2.4 | 4 | 1 | 1 |
| 64 | warm | base | 0.3 | 14 | 38 | 1.6 | 43 | 1 | 111 | 46 | 43 | 1.1 | 0 | 0 |
| 64 | warm | new | 0.2 | 14 | 15 | 1.8 | 20 | 1.1 | 104 | 3.3 | 2 | 0.9 | 1 | 1 |
| 128 | cold | base | 1 | 21 | 85 | 4.7 | 97 | 2.6 | 151 | 100 | 101 | 4 | 0 | 0 |
| 128 | cold | new | 1.1 | 19 | 54 | 6.8 | 67 | 2.8 | 142 | 7.8 | 5.8 | 2.6 | 1 | 1 |
| 128 | warm | base | 0.8 | 14 | 87 | 4.8 | 99 | 3 | 127 | 120 | 109 | 2.7 | 0 | 0 |
| 128 | warm | new | 0.9 | 12 | 53 | 5.2 | 65 | 2.7 | 174 | 6.8 | 5.7 | 2.9 | 1 | 1 |

## Verification and limits

- `npm test -- save-reopen analytic-project project-library recovery` passed 70 tests. Quick passed 21. The complete check passed 1,921 tests in 144 files after the primitive and assembly changes. Formatting and lint also ran after the final instrumentation edits. Biome reported non-blocking warnings and information.
- The actual six fixture copies passed `verifyCanonicalProject` and were byte-identical to their own full resaves. Two encodes with the optional cache matched the full output including every original byte. The second reused one record on each starter, 20 on electronics and 13 on each rail. Retained estimates were 330,480, 1,385,202, 2,891,038 and 12,342,946 bytes respectively. All rail files have 21 layers with one deferred hidden layer. The 20-source electronics archive has three associated features. These six files have no nonempty paint or mask channels. Dedicated mixed fixtures cover both.
- Real Undo, redo and divergent strokes, colour, mask, paint, pose, same-sized changed reference bytes, sparse signed zero, invalid samples, primitive parameter and cache corruption, Save As remapping, format transitions and oversize eviction are tested against full encoding. Staging tests compare the generated primitive positions and normals and exact export positions, admission, cancellation and the normal rebuild path after later invalidation.
- Legacy import tests cover v1–3, an older STL reference project and migration. Existing suites exercise native component and enclosure association restoration, worker transfer, duplicate and remap, editable links, v24 dense and analytic, v25 sparse and v26 detail. No attempt was made to manufacture every historical version or connect a live MCP session.
- Failure coverage includes aborted transactions, quota, stale concurrent writes and thumbnails, rapid Save clicks, stale loads, forced IndexedDB disconnect and reconnect, corrupt input, worker interruption, retention of earlier checkpoints and restoration after reload. Browser interruption is simulated with a blur event. These tests do not simulate physical power loss or storage-device failure.
- Production Chromium passed sparse persistence including actual recovery after reload, corrupt input, repeat downloads, right-drag staging, cancel during rail reconstruction and interruption during decode. A second open cancelled from the staged source view restored the prior evaluated rail assembly and an identical portable download. The production workspace smoke passed all seven guide actions, refinement, Undo, save and guided enclosure navigation with its original timeouts and pixel ratio on an isolated rerun. Loaded attempts timed out on the first Undo and refinement. A separate half-scale diagnostic raced the layout-width assertion. No assertions were removed.
- Neither switch is promoted. The worker reservation and record comparisons can hurt first saves, with large fields falling back or partially missing the cache. The preview can reduce time to a visible source while editing still waits for the final assembly. Keep the two switches separate for further testing. More pairs on an unloaded device, actual Quest navigation and cancellation, sustained memory, headset timing and real storage eviction remain open.

## Reproduction

Use the dedicated checkout with installed dependencies. Keep the staged starting snapshot unchanged for `SAVE_PROFILE_INDEX=1`. That switch reads the original editor modules from the Git index in a Vite transform. It leaves the worktree and index alone. A different index gives a different baseline. All servers bind strict, separate loopback ports. Point the smoke at a disposable local copy. Run timings sequentially and away from other builds.

```sh
mkdir -p work/phase-11-4
npm test -- save-reopen analytic-project project-library recovery
npm run test:quick
npm run check
SPARSE_PERSISTENCE_SMOKE_PORT=53946 node scripts/sparse-persistence-browser-smoke.mjs
SAVE_SMOKE_PORT=53944 node scripts/save-reopen-browser-smoke.mjs work/phase-11-4/rail-test-bevel.form
sed -e 's/const port = 5217/const port = 53948/' -e 's#work/phase-11-6#work/phase-11-4/studio#g' scripts/sculpt-workspace-smoke.mjs >work/phase-11-4/studio.mjs
node work/phase-11-4/studio.mjs
set -- rail-test-bevel rail-test-bevel-015 rail-test-stronger-retention electronics-enclosure 64 128
SAVE_PROFILE_HOLD=1 SAVE_PROFILE_INDEX=1 node scripts/profile-save-reopen.mjs verified-before "$@"
SAVE_PROFILE_HOLD=1 SAVE_PROFILE_QUERY='deferHiddenMeshes=1&reuseNativeRecords=1' node scripts/profile-save-reopen.mjs verified-after "$@"
SAVE_PROFILE_INDEX=1 node scripts/profile-save-reopen.mjs quiet-before electronics-enclosure
node scripts/profile-save-reopen.mjs quiet-after electronics-enclosure
```

The profile script generates the 64 and 128 starters in ignored storage. Other arguments are basenames of local copies under `work/phase-11-4`, without `.form`. Retain the 29,290-byte electronics-enclosure file and the three named rail copies. Each invocation writes its own JSON report. Use `SAVE_PROFILE_PORT` to change port 53941. The controlled comparison holds the obscured WebGL frame on both builds while the Library loads and suppresses redundant desktop draws after the first candidate draw through the next import. It still runs the real file reader, workers, IndexedDB, mesh, assembly, UI and download code. A direct staged draw still occurs when requested. This control removes most of the old redraw penalty and cannot measure orbit responsiveness. The separate production smoke exercises actual orbit input.

## Integration with Phase 11.3

The base is the supplied index on `codex/phase-11-4-save-recovery`. Verify its binary cached diff with `git diff --cached --binary | shasum` (expected `b7d2034df574f2421871ca30eff1ab6ee2417c08`). The staged files belong to the other work. Do not integrate the branch's entire working directory. A plain `git diff` omits new files. Generate a patch from the unstaged diff plus the five new files as follows.

```sh
p="$PWD/work/phase-11-4/only.patch"
git diff --binary > "$p"
for f in docs/PHASE_11_4_SAVE_RECOVERY.md src/project-staging.ts scripts/profile-save-reopen.mjs scripts/save-reopen-browser-smoke.mjs tests/save-reopen.test.mjs
do
  git diff --no-index --binary /dev/null "$f" >> "$p" || test $? = 1
done
```

In the intended integration checkout use `git apply --check "$p"` with the absolute patch path first. Apply with `git apply "$p"` only after review. If 11.3 has moved nearby code, reconcile the individual hunks for `main.ts`, `independent-layers.ts`, `mesh.ts`, `style.css`, `compile-core.mjs` and the 11.4 checklist against its new state. Preserve the other work's scheduler, history and input paths. Re-run the checks and both production smokes there. No fixture, raw report or generated site belongs in the patch.
