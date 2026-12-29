# Holding a broad Clay stroke on Quest 3

29 December 2026 · local Pliant 0.10.7 → 0.10.8 · December Quest sculpture

**The final build delivered 20.7% more brush callbacks per second while held.** All six main strokes finished sooner. Their combined time from first input to the last submitted draw fell from 6.51 to 5.43 seconds, a 16.5% reduction. The largest saving came from applying Clay to the field. The first Add after opening still hitched.

## Physical Quest 3

The final comparison ran both editors in the same immersive Quest Browser session. The headset requested 90 Hz and used a 2,688 × 1,408 stereo framebuffer. The 63.8-second measurement recorded 2,661 tracked frames with no tracking or visibility losses. The editors used temporary in-memory copies of the 10,344,150-byte December project. The source SHA-256 remained unchanged.

The [previous study](SCULPT_PERFORMANCE_0107.md) measured 46.83 callbacks/s in 0.10.7. Here 0.10.7 ran again alongside the new build. Each editor performed 24-pose Add, 24-pose Subtract and a 96-pose Add ellipse at radius 0.50. Both repeated the sequence in reverse build order, with Undo and a complete drain after each stroke. All 288 poses per build changed the field. Rows show 0.10.7 → 0.10.8, with times in milliseconds.

| Main strokes | 0.10.7 | 0.10.8 |
| --- | ---: | ---: |
| Held callbacks per second | 47.10 | **56.86** |
| CPU per held callback, median / p95 | 13.9 / 17.9 | **11.5 / 15.0** |
| Callbacks above 11.11 ms | 287 / 288 | **174 / 288** |
| Nearest changed chunk submitted, median / p95 | 14.15 / 37.3 | **11.60 / 29.2** |
| Nearest waits above 50 ms | 12 | 5 |
| Oldest queued work p95 after pose four | 256.8 | 213.2 |
| Changed chunks per second after pose four | 161.3 | 197.0 |
| Total held time | 6,115.1 | 5,065.3 |
| Total release through last draw | 391.1 | 364.3 |
| **Total through last draw** | **6,506.2** | **5,429.6** |

The held rate divides the pose count by elapsed time from the first pose to the release callback. Callback CPU stops immediately after draw submission. Waiting between callbacks accounts for the difference. The nearest measurement ends when a draw includes the nearest chunk that actually changed within the brush. Later dabs can contribute to that change. These are scripted callbacks and draw submissions. Display latency, tracking-to-pixel latency, controller feel and extended thermal behaviour remain unmeasured.

### Where the time went

Both editors timed every phase with the same probes. Sums across 288 callbacks show how much each phase contributed. These are comparisons of complete builds. The changes interact, so each row cannot isolate the effect of a single optimisation.

| CPU phase | Median per pose | 0.10.7 sum | 0.10.8 sum | Saved |
| --- | ---: | ---: | ---: | ---: |
| Begin stroke and sample setup | 0.1 → 0.1 | 19.4 | 20.8 | −1.4 |
| Apply Clay, record Undo and mark chunks | 6.3 → 4.8 | 1,983.3 | 1,555.8 | 427.5 |
| Live meshing | 3.6 → 3.5 | 1,055.1 | 1,047.7 | 7.4 |
| Paint and mask updates | 0.2 → 0.0 | 67.5 | 9.0 | 58.5 |
| Submit stereo draw | 3.5 → 2.8 | 1,043.9 | 820.5 | 223.4 |
| **Whole callback** | **13.9 → 11.5** | **4,169.2** | **3,453.8** | **715.4** |

An overlay median of 0.0 means the measurement often fell below timer resolution. Mean CPU per callback fell 14.48 → 11.99 ms. The new build still missed the 90 Hz CPU target on 60% of main poses. At rest, median draw CPU improved from 3.85 to 3.10 ms while measured callback cadence slipped from 87.1 to 85.6 Hz across 64 frames per version.

### Differences between paths

| Path | Held callbacks/s | CPU median / p95 | Nearest median / p95 | Release median | Full stroke median |
| --- | ---: | ---: | ---: | ---: | ---: |
| Add · 24 | 41.8 → 48.7 | 16.15 / 28.8 → 13.0 / 26.1 | 16.15 / 28.8 → 13.0 / 26.1 | **91.80 → 98.55** | 666.10 → 591.30 |
| Subtract · 24 | 50.1 → 60.1 | 12.55 / 18.6 → 10.6 / 15.0 | 12.6 / 18.6 → 10.6 / 15.0 | 48.60 → 33.55 | 528.10 → 432.85 |
| Add ellipse · 96 | 47.9 → 58.5 | 13.7 / 17.1 → 11.3 / 13.6 | 14.0 / 55.2 → 11.5 / 31.6 | 55.15 → 50.05 | 2,058.90 → 1,690.65 |

The two passes per path give only two release observations. Four of six releases improved. The first Add release rose from 94.0 to 112.2 ms. The second improved from 89.6 to 84.9 ms. All main strokes cleared their queues, with 128 → 123 outstanding updates at release and 26 → 27 release callbacks.

**First contact remains uneven.** On the first Add after opening, application rose 25.3 → 31.1 ms and callback CPU rose 37.1 → 41.8 ms. On the second pass, the first Add callback improved 29.1 → 26.1 ms. Across six starts the median CPU sum for the first four callbacks fell 76.35 → 66.35 ms. From pose five onward, cadence rose 48.19 → 58.78 callbacks/s.

### Repeated contacts

Each of 52 pairs used the same pose sequence with the leading editor alternating. Every trial finished, drained and undid the edit. The first 18 pairs interleaved Add and Subtract. Pairs 19–36 used Subtract exclusively. The last 16 used four poses. Each row reports medians of trial totals. CPU and application sum all poses within each trial.

| Trial | Pairs | Apply | Held CPU | Release | Start to last draw | Faster overall |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Add tap | 12 | 12.15 → 10.05 | 20.45 → 16.95 | 116.80 → 101.65 | 142.90 → 125.85 | 10 |
| Subtract tap | 24 | 10.40 → 9.20 | 18.60 → 16.80 | 108.80 → 95.05 | 135.75 → 117.30 | 21 |
| Add × 4 | 8 | 44.70 → 34.50 | 74.95 → 63.40 | 111.00 → 98.50 | 214.30 → 192.65 | 8 |
| Subtract × 4 | 8 | 32.45 → 24.55 | 63.95 → 51.65 | 97.20 → 81.20 | 188.15 → 156.80 | 8 |

- **47 of 52** trials finished sooner end to end. Median time fell 143.15 → 124.70 ms. Total time fell 8,246.0 → 7,140.4 ms, or 13.4%. Release improved in 44 pairs and took 5,710.1 → 4,977.0 ms overall. Both builds needed 354 release callbacks, with 1,675 → 1,695 outstanding chunks.
- Repeated Subtract application improved in 19 of 24 pairs. The median moved 10.5 → 9.8 ms in the six mixed Subtract taps and 10.3 → 8.85 ms in the 18 consecutive Subtract taps. Pooled Subtract tap p95 fell 18.8 → 14.0 ms. Add tap application p95 rose 22.2 → 23.5 ms. At 12 trials that p95 is the maximum.
- The 761 release callbacks across the main and repeated trials accounted for every queued update. Every final draw had zero outstanding work.

### Reproducibility and limits

An earlier headset pass measured 47.35 → 57.16 callbacks/s, 13.8 → 11.4 ms median held CPU and 45 of 52 faster repeated trials. In that pass, pooled nearest p95 **rose** 38.8 → 42.3 ms even as waits above 50 ms fell from 14 to 7. The final pass improved both. The first Add after opening was slower in both sessions. Variation across two passes warrants caution about rare delays.

Between the sessions we corrected which freshly published chunks receive mask attributes and moved cache eviction ahead of Undo page allocation. The main results above use the final build. The warmup prepares both editors before timing. This measures a prepared cache and excludes its initial construction cost. The full editor may take longer to find idle frames. The two recordings share one headset and one saved project.

## Implementation

- [Free Clay](../src/sparse-sdf.ts) skips the segment projection division outside the end planes and scans past unchanged runs. [Sparse history](../src/sparse-stroke-history.ts) still records every changed sample. Only the editor’s [mesh invalidator](../src/mesh.ts) can reuse a span with the same sign-change classification and chunk halo. Pending worker selections, partial extraction and small chunks keep individual visits.
- [Mask updates](../src/mask-overlay.ts) and [paint updates](../src/independent-layers.ts) skip rescanning settled empty channels after plain geometry changes. Publication revisions distinguish previously visible plain chunks from chunks arriving during a mask edit.
- [XR batching](../src/chunk-batches.ts) combines eligible stable neighbours on the active opaque indexed sparse layer with at least 256 chunks. It favours the most saved calls per byte. Preparation requires idle time. Draws restore the original meshes even if submission fails. The editor can release the cache before a new history allocation. The [switches](VR_FACE_PERFORMANCE.md#quest-sculpting-switches) include `batchChunks=0` for disabling it and `batchChunks=1` for the earlier 24 MiB experiment.
- The prepared cache retained 8,356,038 bytes (7.97 MiB) of extra CPU geometry at peak and 7,088,718 bytes after the first sequence. GPU storage is additional. The automatic ceiling is 8 MiB with 32 MiB of estimated headroom at build time. Fully visible stereo draws dropped from 1,096 to 650 on the first pass and 708 on the second. Both submitted 2,357,090 triangles at rest. Mean held draws fell 1,109 → 717. Larger combined bounds can admit more off-screen geometry in a cropped view.
- Stroke spacing, sample precision, resolution, live mesh budget, release scheduling, file format and Fast Move defaults are unchanged.

## Previous desktop benchmarks

The final measurements below used the Mac, Node 26.8.1 and headless Chromium with two alternating orders. The WebGL comparison and the instrumented nearest-change trace each used four paired pages. Application and CPU come from the plain run. Nearest timing comes from the separate trace. Browser here means the benchmark's one-view rendering of the XR path. The normal desktop canvas does not enable XR batching.

| Brush | Apply median | CPU median / p95 | Nearest median / p95 | Release median |
| --- | ---: | ---: | ---: | ---: |
| 0.09 Add | 0.4 → 0.4 | 3.8 / 4.8 → 3.4 / 4.7 | 2.85 / 4.5 → 2.6 / 3.8 | 2.2 → 2.1 |
| 0.25 Add | 0.9 → 0.9 | 5.1 / 7.0 → 4.7 / 7.5 | 3.7 / 6.1 → 4.2 / 6.2 | 3.2 → 3.0 |
| 0.50 Add | 3.4 → 2.9 | 7.4 / 9.0 → 6.7 / 8.3 | 5.5 / 8.1 → 5.4 / 6.9 | 38.0 → 37.75 |
| 0.50 Subtract | 2.3 → 1.9 | 6.0 / 7.3 → 5.2 / 6.4 | 4.2 / 6.4 → 4.0 / 5.7 | 5.3 → 5.0 |
| 0.50 Add ellipse | 2.7 → 2.2 | 6.7 / 7.9 → 5.9 / 6.8 | 5.0 / 9.2 → 4.3 / 6.4 | 20.4 → 20.4 |

At radius 0.09, 24 of 96 poses in each build had no qualifying nearest change. The nearest statistics exclude those poses. The exact headset script in flat Chromium also reduced median held CPU from 6.5 to 5.7 ms. Neither run measures headset display rate.

**Contact makes a difference.** In the final eight fresh-page pairs, the first Add took 7.1 → 10.3 ms to apply and 12.3 → 15.7 ms for the callback at the median. The following 56 taps took 2.75 → 2.80 ms to apply, 1.8 → 2.4 ms for mesh work and 5.5 → 6.25 ms overall. The pilot also regressed on repeated Add CPU (5.45 → 6.55 ms). The separate pilot Subtract diagnostic improved on the 28 repeated taps (11.75 → 10.7 ms). The two diagnostics ran at different times on a shared machine.

**Capacity.** The 1,492,992-triangle browser test had four runs per version. Median run p95 for nearby updates rose 11.45 → 12.55 ms and application rose 3.95 → 4.15 ms. The earlier pilot's six Node pairs at that size gave 4.62 → 4.10 ms for nearby updates and 1.70 → 2.04 ms for application. Machine load varied, especially during the pilot follow-ups and the final WebGL test. The final contact and Node suites ran after the full checks and production smoke tests.

On the final Node run, the same 1.49 million triangle fixture improved from 4.73 to 3.96 ms for nearby updates and 1.98 to 1.84 ms for application across two pairs. Peak tracked memory was 43.18 MiB in both. The 24-gesture facial fixture gave continuous p95 of 2.15 → 2.47 ms at 64³, 2.69 → 2.80 ms at 128³ and 4.77 → 3.68 ms at 192³. In the eight extra 128³ pairs, continuous p95 was nearly unchanged at 2.61 ms, while trigger-to-near p95 rose 2.44 → 2.83 ms.

On the December project, 48 restored radius 0.50 Add dabs per version gave median application of 3.24 → 3.13 ms. Median full edit rose 14.19 → 15.14 ms, with p95 falling 24.36 → 21.41 ms. During sparse growth, median wall time moved 12.37 → 13.17 ms on plain geometry and 36.77 → 36.28 ms with mask and paint history.

### Large spatial extents

The pilot ran the established ten extent workloads in three pairs. Application p95 improved in six workloads and complete edit p95 improved in four. Each island case has only five edits. Small sample counts and concurrent work make their tails particularly sensitive to noise. The last two columns show the final build's separate single pair, with its own 0.10.7 rerun. Complete edit p95 improved on five of the ten final checkpoints. Both versions completed 806 edits per run. Lower is faster.

| Shape and span | Edits | Pilot apply p95 | Pilot edit p95 | Final apply p95 | Final edit p95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Compact 128 mm | 132 | 6.74 → 8.66 | 13.81 → 15.38 | 5.72 → 5.58 | 10.31 → 9.92 |
| Tube 100 mm | 15 | 8.58 → 8.20 | 19.93 → 25.33 | 5.95 → 5.29 | 17.77 → 17.61 |
| Tube 500 mm | 72 | 2.00 → 4.06 | 6.85 → 9.85 | 1.68 → 2.12 | 4.31 → 5.38 |
| Tube 1000 mm | 143 | 2.83 → 2.56 | 6.71 → 5.94 | 2.14 → 2.74 | 4.76 → 6.42 |
| Branch 100 mm | 27 | 4.42 → 3.96 | 7.63 → 6.57 | 2.82 → 3.76 | 5.64 → 6.67 |
| Branch 500 mm | 134 | 2.70 → 2.42 | 6.80 → 7.00 | 1.56 → 1.57 | 3.73 → 4.16 |
| Branch 1000 mm | 268 | 2.84 → 3.14 | 6.18 → 6.88 | 2.45 → 2.50 | 4.64 → 4.98 |
| Islands 100 mm | 5 | 5.99 → 6.84 | 17.66 → 15.50 | 8.36 → 3.28 | 17.88 → 11.33 |
| Islands 500 mm | 5 | 2.15 → 1.57 | 4.32 → 3.94 | 2.00 → 1.02 | 9.08 → 5.10 |
| Islands 1000 mm | 5 | 1.39 → 1.18 | 5.38 → 5.48 | 4.50 → 2.76 | 8.43 → 6.61 |

## Correctness and verification

- All 12 main headset outputs matched the prior mesh reference and their paired native saves. The 24-pose files differ between passes because Undo retains 38 extra all-default pages after the ellipse. Both builds have the same pages on the same pass. The populated fields matched. No original project data was overwritten.
- Independent replay compared 104 additional strokes and Undo, including 20 sampled headset saves. The flat and headset replays agreed on all saved checkpoints and changed sample counts. Final browser and trace runs matched the pilot across 80 completed strokes for final submitted triangles, active mesh hashes and native saves.
- The overlapping-stroke test passed 11 field, history and archive checks and five fully drained mesh checks. It also exercised cancellation, allocation refusal and rendering while work was pending. An 800-dab parity replay and 660-dab differential test passed.
- The final isolated build passed 63 quick tests, 365 focused tests and all 2,447 tests across 220 files in `npm run check`. Formatting, lint, strict TypeScript and the production build passed. Biome reported 877 warnings. Vite retained dependency annotation and bundle size warnings. Production Chromium passed sparse persistence, touch editing, graphics recovery, mirrored and ordinary Move, Undo/Redo and Cut All.
- Isolated comparisons used the measured 0.10.7 source and matching installed dependencies. The working tree retains independent Connector and desktop changes outside this study.

## Next measurement

Profile the first Add immediately after opening with the same history and mesh capture, once with automatic grouping and once with `batchChunks=0`. Time scratch allocation, history reservation, first page writes, chunk capture, first mesh publication and the first upload separately. Repeat with the editor still preparing the cache and with a recently painted layer. Preserve the improvement in held cadence, compare release separately, and check nearest-change tails across multiple sessions before relying on the p95 change.
