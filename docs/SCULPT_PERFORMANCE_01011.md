# Broad Clay on Quest 3 · closing the 0.10 series of brush experiments

29 December 2026 · Pliant 0.10.9, 0.10.10 and the isolated 0.10.11 experiment

**Pliant 0.10.10 is the release for this round.** Restoring the 0.10.9 row writer lowered the typical repeated press by 1.5 ms versus 0.10.10. It failed to shorten the first Add after opening, and the three builds were within 1% of each other during sustained strokes. The 0.10.11 control stays experimental. Keep 0.10.9 as the comparison point for future tests. Three fresh presses per build leave considerable uncertainty.

## What changed

| Build | Field computation | Recording and writing changed rows |
| --- | --- | --- |
| 0.10.9 | Separate tap and sweep work | Original writer |
| 0.10.10 | One row loop for taps and sweeps | Reuses writable pages across adjacent rows |
| 0.10.11 | Same loop as 0.10.10 | Original writer |

Only [sparse-sdf.ts](../src/sparse-sdf.ts) differs among the measured production sources. For the experiment, the source through reservation matches 0.10.10 byte for byte and the rest matches 0.10.9. That includes the original sample reads. The product contains no benchmark clocks. Mesh budgets, precision, brush paths, shape, Undo behavior, batching and rendering settings remained fixed.

## Fresh Add on the physical Quest 3

Each page opened three in-memory copies of the December sculpture. Each version ran first, second and third once. Each built the idle caches and drew the static sculpture before receiving Clay. The first page was the slowest for **all three**. The numbers below are milliseconds of CPU time through stereo draw submission.

| Session and order | 0.10.9 | 0.10.10 | 0.10.11 |
| --- | ---: | ---: | ---: |
| 1 · 9 → 10 → 11 | 35.0 | 44.3 | 38.4 |
| 2 · 10 → 11 → 9 | 29.4 | 27.7 | 30.2 |
| 3 · 11 → 9 → 10 | 27.2 | 26.2 | 29.8 |
| **Median first callback** | **29.4** | **27.7** | **30.2** |
| Median field calculation | 6.6 | 5.4 | 5.2 |
| Median publication | 8.3 | 8.8 | 10.7 |
| Median brush application | 22.2 | 18.6 | 20.9 |
| Median interval to next callback | 35.9 | 34.1 | 36.7 |

0.10.11 lost all three first callbacks to 0.10.9 and two to 0.10.10. Its best result was 29.8 ms against an 11.11 ms interval at 90 Hz. The 44.3 ms observation for 0.10.10 matters. That build had both the best median and the worst individual result. Three comparisons cannot establish a dependable winner. Component medians do not add to the total. Application includes computation and publication.

### The first four callbacks

Each build performed three 24-pose Add strokes, three 24-pose Subtract strokes and three 96-pose Add ellipses. Only Add started on a freshly opened project. The table sums the opening four callbacks of all nine strokes, 36 poses per build.

| CPU sum in ms | 0.10.9 | 0.10.10 | 0.10.11 |
| --- | ---: | ---: | ---: |
| Field computation | 135.9 | 122.3 | 122.2 |
| Publish rows | 134.3 | 139.3 | 146.2 |
| Entire brush application | 365.8 | 363.1 | 371.6 |
| Live mesh | 138.6 | 140.5 | 138.3 |
| Draw submission | 109.0 | 109.6 | 109.7 |
| **Full callbacks** | **622.5** | **622.1** | **627.4** |

Against 0.10.9, the calculation saved 13.7 ms (10.1%) and publication used an extra 11.9 ms. The 0.10.11 full start was faster on two of nine strokes against 0.10.9 and three against 0.10.10. On the three fresh Add strokes its brush application took longer than 0.10.10 through pose four every time. Other work reversed that ordering on two of those three full starts.

The [previous comparison](SCULPT_PERFORMANCE_01010.md) measured 5.7% less CPU over the first four callbacks with 0.10.10 versus 0.10.9. That size of gain did not repeat here. This study used three fresh pages, three simultaneous copies and no second main pass on each page. Compare matched builds within each study.

## Repeated contact, sustained work and release

The first session added 52 sets per build after Undo. There were 36 single contacts and 16 four-pose strokes. The first-callback metrics use pose one in every set. The elapsed totals include every pose through the draw that cleared the queue.

| Repeated contact in ms | 0.10.9 | 0.10.10 | 0.10.11 |
| --- | ---: | ---: | ---: |
| First callback median | 18.40 | 18.05 | 16.55 |
| First callback p95 | 27.4 | 26.1 | 23.7 |
| First publication median | 4.90 | 4.95 | 4.25 |
| Single Add application median | 11.30 | 9.95 | 9.00 |
| Single Subtract application median | 9.90 | 9.05 | 9.20 |
| Four-pose Add application median | 36.05 | 34.00 | 32.00 |
| Four-pose Subtract application median | 29.55 | 30.15 | 25.90 |
| **Total through release** | **7,340.5** | **7,320.4** | **7,112.7** |

0.10.11 improved first-callback CPU in 29 of 52 sets against 0.10.9 and 33 against 0.10.10. Through release it won 28 and 33 sets respectively. The repeated total fell 2.8% against 0.10.10. Four-pose Subtract improved during application in seven of eight comparisons against 0.10.10, yet finished earlier in just three. This one session rotates all six orders. Mode and position still overlap, so small differences by tool are uncertain.

As a check, the first 48 sets used each of the six build orders exactly eight times. First-callback medians stayed in the same order at 18.20 / 17.75 / 16.65 ms. Within this subset 0.10.11 beat 0.10.9 on 26 of 48 and 0.10.10 on 29 of 48. The lower median describes a typical saving with substantial variation across individual presses.

| Nine main strokes per build | 0.10.9 | 0.10.10 | 0.10.11 |
| --- | ---: | ---: | ---: |
| Held callbacks per second | 57.03 | 57.13 | 57.46 |
| CPU over 11.11 ms, out of 432 | 228 | 232 | 227 |
| CPU median / p95, ms | 11.2 / 14.5 | 11.3 / 15.0 | 11.2 / 14.8 |
| Changed chunks in range per second | 171.48 | 174.29 | 176.49 |
| Oldest pending work while held, p95 in ms | 229.3 | 236.2 | 218.5 |
| Pending chunks at release, median | 19 | 18 | 18 |
| Release through last draw, median in ms | 54.9 | 53.2 | 52.3 |
| Total release in ms | 534.5 | 513.6 | 518.4 |
| **Total through last draw in ms** | **8,109.7** | **8,075.5** | **8,037.3** |

Each session held 90 Hz at 2,688 × 1,408 in immersive Quest Browser. No page, tracking or visibility loss was recorded. Rates above pool outgoing held intervals. They do not measure displayed frames. The pending ages describe work in the queue. They cannot tell us when the user saw a specific edit.

## Previous benchmarks on the Mac

The six original suites ran separately against each baseline. Each arrow compares a fresh baseline with its own 0.10.11 measurement. These are desktop results.

| Metric | 0.10.9 → 0.10.11 | 0.10.10 → 0.10.11 |
| --- | ---: | ---: |
| Chromium first Add callback median, 8 pairs in ms | 14.30 → 15.50 | 13.15 → 16.05 |
| Chromium warm first four CPU median, 12 pairs in ms | 16.55 → 16.55 | 16.10 → 16.10 |
| Time through drain for 576 broad poses, ms | 9,790.9 → 9,790.6 | 9,789.1 → 9,778.5 |
| Node isolated repeated Add, CPU median in ms | 2.539 → 2.223 | 2.137 → 2.409 |
| Node isolated repeated Subtract, CPU median in ms | 2.403 → 2.056 | 1.903 → 2.131 |
| 1,492,992 triangles in Chromium, median per-trial settled p95 in ms | 7.80 → 7.75 | 7.80 → 7.85 |

The additional single-editor Chromium check rotated all six orders twice across 36 new pages. Median first publication was 2.20 / 2.60 / 2.35 ms for 9 / 10 / 11. The old writer won eight of 12 publication comparisons against 10, down from 11 of 12 in the preceding desktop control. Whole first callback wins were six of 12 against each baseline. That control uses the flat instrumented WebXR driver. It cannot substitute for the physical runs.

## Verification

- The original 10,344,150-byte sculpture was unchanged. The three editors submitted 1,178,545 triangles per eye at rest. All 27 main project and mesh hashes matched the prior first pass. All 30 sampled repeat saves matched. Every stroke passed Undo and drained. Device runs do not separately hash the field after Undo.
- The audit checked 1,596 held samples and 1,200 release callbacks across 183 strokes. Independent host re-entry tests compared 11 project and history checkpoints and five settled mesh states against each baseline, including cancellation, budget refusal and overlapping edits.
- Each desktop comparison covered 800 seeded cases, 660 extreme-value cases and six packed-page checks. Two additional Node runs verified field and history signatures on 1,456 four-pose strokes. A clean reconstruction reproduced all three measured source hashes and the instrumented browser bundle.
- The isolated 0.10.11 production build passed 63 quick tests, 371 focused tests and all 2,453 tests through `npm run check`. The initial test environment blocked loopback and omitted a workflow fixture. The rerun used the original workflow and loopback access. Biome reported 877 warnings. The production browser checks covered persistence, touch, graphics recovery and Cut All. The development WebGL harness verified ordinary and mirrored Move with Undo/Redo. The 0.10.11 comparison patch remains unapplied in the main checkout.

## What to carry forward

| Earlier change | Evidence and remaining work |
| --- | --- |
| [0.10.1 · broad Clay and Fast Move](SCULPT_PERFORMANCE_0101.md) | Dedicated worker scheduling shortened desktop Move commit by 56% for the smaller pull and 64% for a wide mirrored pull. Wide commits still took 1.64 s. No Move timings were collected in this round. |
| [0.10.2 · extraction and brush priority](QUEST_SCULPT_0102.md) | On Quest the nearest changed chunk reached submission in the same callback for 45 of 48 broad Add poses, up from two. Later dirty-chunk deduplication changes what that probe observes. Use actual submissions within brush range for moving strokes. |
| [0.10.3 · application](SCULPT_PERFORMANCE_0103.md) and [0.10.4 · first contact](SCULPT_PERFORMANCE_0104.md) | Held cadence rose from 34.82 to 41.85 callbacks/s in the 0.10.3 comparison. Row recording later reduced median repeated Add application by 19.8%. |
| [0.10.5 · initial movement](SCULPT_PERFORMANCE_0105.md) and [0.10.6 · sustained edits](SCULPT_PERFORMANCE_0106.md) | First-four brush application fell 23% in the former. The latter submitted 20% more mesh updates per second after pose four. Retain separate tests for first touch, movement and repeated Undo. |
| [0.10.7 · release](SCULPT_PERFORMANCE_0107.md) and [0.10.8 · held Clay](SCULPT_PERFORMANCE_0108.md) | Total release across 52 trials fell 31% in the first study. Idle batching and less per-row work raised held cadence from 47.10 to 56.86 callbacks/s in the second. These were the clearest recent gains. |
| [0.10.9 · history and uploads](SCULPT_PERFORMANCE_0109.md), [0.10.10 · calculation](SCULPT_PERFORMANCE_01010.md) and this control | Fewer allocations and smaller upload requests reduced work. Neither these changes nor either writer reliably brought first contact close to 11.11 ms. |

These rows describe individual historical comparisons. Different orders, warm-up and harnesses make them unsuitable for adding percentage gains together.

## Priorities for a future round

1. **Measure the first visible change.** Use fresh pages with balanced order for Add-first and Subtract-first trials. Record trigger, first changed draw in brush range, the next callback and compositor timing together. Separate loading, browser warm-up and a genuine first trigger after idle. Report individual trials as well as median and p95 when sample size permits.
2. **Split the publication cost before rewriting it.** Replay the exact same changed rows against disposable snapshots. Time complete passes for copying samples, recording Undo and marking dependent chunks. Avoid per-sample timers. Use the real application path to confirm the result with matching field, archive, mesh and Undo checks.
3. **Measure mesh freshness under sustained pressure.** Beyond pose four the median callback was already 11.1 ms and oldest queued work still exceeded 200 ms at p95. Compare scheduling by changed geometry in range, oldest pending age, release through final draw and latency when a new stroke interrupts release. Keep one Undo transaction per stroke and preserve cancellation.
4. **Keep a separate large-scene and Move check.** Repeat the long ellipse and wide mirrored pulls on a second large, painted or masked sculpture before generalising. Track CPU and GPU memory, frame pacing and time to the next usable tool. The current device study covers one project and scripted inputs.

Stop this line of writer experiments here. Reopen it only if a component accounts for enough of the first-use delay to justify a change that survives fresh-start, sustained and release comparisons.
