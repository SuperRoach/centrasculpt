# Broad Clay first contact on Quest 3

29 December 2026 · local Pliant 0.10.8 → 0.10.9 · December Quest sculpture

**The first Add did less work, but it still hitched.** Two fresh Quest Browser sessions gave opposite timing results. Both reduced requested upload bytes by 51% and history backing buffers by 98% on the first draw. The slower end of repeated contacts improved. The typical repeated contact and the number of callbacks missing the 90 Hz CPU budget got worse. Keep this as a local candidate while investigating the remaining CPU delay.

## Quest 3 results

The headset ran the actual [0.10.8 editor](SCULPT_PERFORMANCE_0108.md) and this candidate on separate in-memory copies of the 10,344,150-byte December project. The main 61.35-second recording used immersive WebXR, 90 Hz, a 2,688 × 1,408 stereo framebuffer and Adreno 740. It logged 2,657 tracked frames. A new page ran the three main strokes in reverse build order with 491 tracked frames. Neither session lost visibility or tracking.

All times below are milliseconds. The first Add was a radius 0.50 press after static rendering, before any other Clay input. Each build published one chunk on that callback. The table always compares 0.10.8 → 0.10.9.

| Fresh Add | 0.10.8 ran first | 0.10.9 ran first |
| --- | ---: | ---: |
| Setup | 2.1 → 1.4 | 0.7 → 0.7 |
| Brush and history | 26.1 → 28.0 | 24.1 → 20.2 |
| Mesh | 4.0 → 3.9 | 3.5 → 3.6 |
| Overlay and draw submission | 3.0 → 5.9 | 5.2 → 4.0 |
| **Callback through draw** | **35.2 → 39.2** | **33.5 → 28.5** |
| Interval to next callback | 43.8 → 45.2 | 44.7 → 34.7 |
| CPU over the first four callbacks | 99.3 → 99.1 | 86.5 → 83.7 |

Averaging those two fresh callbacks gives 34.35 → 33.85 ms. The change is smaller than the variation between recordings. Even the fastest callback took over twice the 11.11 ms budget. The [previous session](SCULPT_PERFORMANCE_0108.md) measured 41.8 ms for 0.10.8. Using that historical value as today's baseline would overstate the gain.

### Work removed at first contact

| Fresh Add on both Quest runs | 0.10.8 | 0.10.9 |
| --- | ---: | ---: |
| History pages / backing buffers | 170 / 170 | 170 / 3 |
| Pending history estimate | 1,273,928 B | 1,273,928 B |
| Brush scratch | 524,288 B | 524,288 B |
| Unique chunks checked / saved | 42 / 37 | 42 / 37 |
| Mesh bytes retained for Undo | 1,707,480 | 1,707,480 |
| WebGL buffer updates | 18 | 6 |
| Bytes requested by buffer updates | 128,592 | 63,024 |
| Stereo draw calls | 660 | 654 |

- [Sparse history](../src/sparse-stroke-history.ts) allocates exact blocks of up to 64 pages after memory admission. Each 4 KiB view owns its own values. The number of views and the amount charged stay the same. [Clay publication](../src/sparse-sdf.ts) and history reuse row addresses.
- [Mesh invalidation](../src/mesh.ts) skips repeat visits to dirty chunks already captured for this stroke. It still handles outstanding live and partial work. [Undo](../src/independent-layers.ts) counts the original attributes and indices directly. The Mac diagnostic found 591 → 42 calls into the capture callback on all 12 first Add pairs. Both versions retained the same 37 original meshes.
- [Automatic XR batches](../src/chunk-batches.ts) keep the larger contiguous group of at least two untouched indexed chunks when an edit splits a batch. A draw range selects the surviving indices. The complete allocation counts toward the 8 MiB cap until eviction or idle rebuilding. Ordinary meshes remain authoritative between draws. Resolution, brush strength, mesh budgets and release policy are unchanged.

The GPU benefit depends on what has already been uploaded. Both builds had 350 idle cache preparation calls before drawing. The Mac WebGL control measured 275,112 fewer requested bytes in each of four prepared pairs with the same work published. With the original chunks drawn once before grouping, three pairs published equal amounts and requested identical bytes. The fourth published different amounts. Disabling grouping also removed the byte difference at equal work. Removing redundant uploads can save work only when those original buffers would otherwise need uploading.

History probing took 1.20 → 1.05 ms at the median across the 12 diagnostic pairs on the Mac. Reservation took 0.30 → 0.20 ms. These instrumented timings include extra callbacks and cannot be used to divide up the headset's application time. Upload counts measure requested typed buffer transfers. Driver copies, GPU completion, displayed frames and controller feel remain unmeasured.

### Repeated contact and sustained strokes

The main session used two passes per build, reversing order after the first pair. Each pass drew 24 Add poses, 24 Subtract poses and a 96-pose Add ellipse with Undo between strokes. The second Add after Undo took 27.8 → 21.6 ms on its first callback. Across the six starts per build, median callback time fell 24.3 → 21.8 ms. Their median first-four CPU sum fell 69.30 → 68.25 ms, while the corresponding elapsed interval rose 91.90 → 97.75 ms.

| Main recording | 0.10.8 | 0.10.9 |
| --- | ---: | ---: |
| Held callbacks per second | 55.95 | 55.69 |
| Median / p95 CPU | 11.60 / 15.7 | 11.95 / 15.1 |
| Above 11.11 ms | 181 / 288 | 226 / 288 |
| Held poses with a changed chunk in brush range | 285 / 288 | 286 / 288 |
| Changed chunks per second after pose four | 184.8 | 193.1 |
| Maximum age of outstanding work | 333.8 | 289.7 |
| Time through release entry, all six | 5,147.7 | 5,171.1 |
| Time from release through last draw, all six | 339.2 | 324.4 |
| Total through last draw | 5,486.9 | 5,495.5 |
| Bytes requested through last draw | 47,211,252 | 48,142,092 |

The short Add finished in 596.8 → 575.3 ms and Subtract in 448.65 → 441.3 ms at the median. The longer ellipse rose 1,698.0 → 1,731.15 ms and accounted for 42 of the 45 extra callbacks over budget. The separate reverse check ran at 55.51 → 56.17 callbacks/s with 100 → 109 of 144 callbacks over budget. The new build submitted more changed chunks during the main held period, 926 → 958. The saving on the first draw did not carry through to lower total traffic.

The historical nearest-change probe tracks calls to enqueue. A previously queued chunk no longer generates every repeat call. Four candidate ellipse poses have no nearest observation. Even when a value exists, the attributed chunk set can differ. For moving strokes the table counts draws that submitted changed geometry intersecting the current brush instead. This measure includes work from prior poses. Nearest timings remain comparable at drained stroke starts.

The main session then ran 52 more paired strokes. Only pose one contributes to the start columns, including in the four-pose trials. Release is elapsed time from the commit callback through the last empty-queue draw.

| Repeated stroke | Pairs | First CPU median | First CPU p95 | Release median |
| --- | ---: | ---: | ---: | ---: |
| Add tap | 12 | 17.8 → 20.05 | 32.9 → 26.7 | 96.0 → 101.85 |
| Subtract tap | 24 | 16.6 → 17.5 | 24.5 → 20.2 | 90.95 → 97.15 |
| Add × 4 | 8 | 19.75 → 19.25 | 30.9 → 24.8 | 96.45 → 95.6 |
| Subtract × 4 | 8 | 19.0 → 15.2 | 22.7 → 23.8 | 79.45 → 82.15 |

Pooled first-callback p95 fell 29.4 → 24.8 ms. Five → two starts exceeded 25 ms. Median rose 17.25 → 18.20 ms. Only 23 of 52 pairs finished sooner through release, with 131.6 ms more time across all pairs. Small groups make p95 sensitive to single outliers. All comparisons use nearest-rank percentiles.

## Earlier desktop benchmarks

All six timing suites ran with the same 0.10.8 and 0.10.9 sources. The Mac used Node 26.8.1 and Chromium 158. Workload and timing differ from the headset. The first contact, standard browser and trace runs finished before the full repository checks began. Some Node and diagnostic tests overlapped builds, WebGL controls or tests. Machine load varied substantially. Read small changes cautiously.

### First contact and brush order

| One-view WebGL | Pairs | Apply median | Callback median | Callback p95 |
| --- | ---: | ---: | ---: | ---: |
| Fresh Add | 8 | 9.75 → 8.95 | 14.45 → 13.90 | 17.2 → 15.7 |
| Further Add taps after Undo | 56 | 2.85 → 2.60 | 6.10 → 5.30 | 8.2 → 9.1 |
| Fresh Subtract | 4 | 9.20 → 8.50 | 14.70 → 13.80 | 18.8 → 17.0 |
| Subtract after Add | 4 | 4.10 → 5.65 | 8.55 → 9.80 | 9.1 → 10.7 |
| Further warmed Subtract taps | 28 | 4.50 → 4.50 | 8.75 → 8.65 | 11.9 → 10.7 |

The isolated 32-pair Node application test moved in the opposite direction. Median thread CPU rose 3.51 → 3.89 ms for Add and 2.99 → 3.32 ms for Subtract. The timing results depend on input order and runtime. A separate experiment that reused the field's count of changed samples shortened isolated history probing but had inconsistent whole-brush results. It was left out of the measured candidate.

### Moving strokes

Four alternating pairs ran the five established WebGL paths. These are the plain timing runs. The same paths ran again with the geometry trace. Separately, the exact headset script in flat Chromium gave median CPU of 3.95 → 3.90 ms over 288 held poses per build.

| Path | Apply median | CPU median / p95 | Release median |
| --- | ---: | ---: | ---: |
| 0.09 Add | 0.3 → 0.3 | 2.2 / 3.1 → 2.2 / 3.3 | 1.35 → 1.40 |
| 0.25 Add | 0.6 → 0.6 | 3.2 / 5.1 → 3.0 / 4.3 | 1.85 → 1.70 |
| 0.50 Add | 1.8 → 1.7 | 4.3 / 5.9 → 4.05 / 5.2 | 35.35 → 35.15 |
| 0.50 Subtract | 1.2 → 1.3 | 3.4 / 4.4 → 3.4 / 4.8 | 3.20 → 3.40 |
| 0.50 Add ellipse | 1.4 → 1.4 | 3.7 / 4.9 → 3.7 / 4.8 | 6.20 → 6.00 |

### Large scenes and history

- The separate 1,492,992-triangle capacity fixture gave a nearby update p95 of 6.25 → 5.11 ms and application p95 of 2.52 → 2.39 ms across six Node pairs. The four browser runs per build gave 7.55 → 7.70 ms and 2.55 → 2.60 ms respectively, with the same 43.15 MiB peak tracked memory. The 442,368-triangle Node case regressed from 5.03 to 6.37 ms for nearby updates.
- On the December sculpt, 48 restored radius 0.50 Add dabs per version in Node gave median application of 3.59 → 3.60 ms. Median complete edit was 17.53 → 17.37 ms, p95 26.87 → 25.70 ms. Median application rose for detail and medium dabs.
- The scripted face test gave continuous p95 of 3.12 → 2.78 ms at 64³, 3.60 → 3.61 ms at 128³ and 6.15 → 5.88 ms at 192³. Additional eight-pair runs at 128³ and 192³ gave 4.46 → 4.15 and 8.12 → 7.33 ms. The eight growth pairs gave wall times of 22.10 → 21.54 ms on plain geometry and 57.05 → 55.08 ms with paint and masks. Empty Subtract averaged 0.392 → 0.391 ms per call at the median across warmed batches.

Each build completed 806 edits per run of the ten persistence workloads. Medians of three run p95s improved for application on 5 of ten shapes and complete edit on 6. The island samples each contain only five edits.

| Shape and span | Edits | Apply p95 | Complete edit p95 |
| --- | ---: | ---: | ---: |
| Compact 128 mm | 132 | 6.70 → 6.61 | 11.16 → 12.46 |
| Tube 100 mm | 15 | 6.35 → 7.39 | 20.96 → 21.90 |
| Tube 500 mm | 72 | 2.27 → 2.21 | 6.16 → 5.26 |
| Tube 1,000 mm | 143 | 2.79 → 2.55 | 6.49 → 5.98 |
| Branch 100 mm | 27 | 3.77 → 4.21 | 8.24 → 8.61 |
| Branch 500 mm | 134 | 2.31 → 2.45 | 6.69 → 6.50 |
| Branch 1,000 mm | 268 | 2.73 → 2.58 | 5.74 → 5.48 |
| Islands 100 mm | 5 | 4.02 → 7.25 | 14.66 → 15.49 |
| Islands 500 mm | 5 | 1.44 → 1.51 | 6.07 → 6.01 |
| Islands 1,000 mm | 5 | 3.17 → 1.74 | 7.43 → 4.05 |

## Correctness and scope

- Both headset runs matched the saved projects, active mesh hashes and triangle counts for equivalent passes. After the ellipse, both builds retain 38 extra all-default pages through Undo. This explains two cross-pass warnings when the generic report pools the short strokes. Populated fields match. The original sculpture's SHA-256 stayed unchanged.
- All 104 additional strokes and Undo passed independent replay, including 20 saves sampled on the headset. The release checks covered 757 main-session and 25 reversed-session callbacks without queue-count mismatches or stalls. Overlapping strokes, rejection, cancellation, Undo and Redo passed 11 project and history checkpoints and five drained mesh comparisons.
- The benchmark checks included 800 parity dabs, 660 differential dabs, six packed-page cases, and exact rendering and archive comparisons. Both measured source trees were reconstructed from commit `485d329` and the archived overlays and patches.
- The isolated candidate passed 63 quick tests, 369 focused tests and all 2,451 tests in 220 files through `npm run check`. Formatting, lint, strict TypeScript and production build passed with 877 Biome warnings and existing build warnings. Production Chromium passed persistence, touch, recovery, Move, mirrored Move, Undo/Redo and Cut All. Strict TypeScript and 62 focused tests also passed in the working tree with the separate Connector and desktop edits present.

## Recommendation

Keep 0.10.8 as the performance reference. A fresh 0.10.9 Add still spent 20.2–28.0 ms in application alone. Measure field evaluation, history reservation and row publication separately on fresh Quest pages. Run the history and capture changes with and without the new draw ranges, alternating order and drawing originals before grouping. Compare the first four callbacks, repeated tap release and the long ellipse before deciding which changes to promote. For the 52 repeated pairs, release accounted for 129.9 ms of the 131.6 ms extra time. Of that, 80.7 ms was spent in later release callbacks. That makes submission during the drain a useful second measurement.
