# First contact with broad Clay

29 December 2026 · measured 0.10.3 → local 0.10.4 · Quest 3 and desktop

**Repeated broad Add taps on Quest took 17.95 → 14.40 ms to apply at the median, a 19.8% reduction.** The first Add after opening the project improved less, from 50.6 to 48.4 ms. The short-stroke replay also improved on the second pass. The first-contact hitch is still visible in the timings. Isolated Subtract taps were slower at the median, and desktop tests found a slower first broad stroke after two smaller brushes.

## Physical Quest 3

We used the same 1,178,548-triangle sculpture and scripted paths as the [previous study](SCULPT_PERFORMANCE_0103.md). The baseline is the exact local 0.10.3 source used there. Its source digest starts with `bd2aa45bf645`. The Git parent at `485d329` alone would give 0.10.2. Both builds used temporary in-memory copies on the headset. The original file stayed unchanged.

### First pose of each stroke

The order was 0.10.3, 0.10.4, 0.10.4, 0.10.3. Each pass ran 24 Add poses, 24 Subtract poses and a 96-pose Add ellipse. Between strokes the test finished all mesh work and undid the stroke. Times are in milliseconds with 0.10.3 first. The two pass columns keep the observations separate because each stroke has only two first poses per build.

| Stroke | Apply, pass 1 | Apply, pass 2 | Median apply | Median CPU through draw | Median gap to next callback |
| --- | ---: | ---: | ---: | ---: | ---: |
| Add | 50.6 → 48.4 | 35.6 → 30.3 | 43.10 → 39.35 | 55.20 → 50.60 | 64.00 → 57.75 |
| Subtract | 26.3 → 28.3 | 29.6 → 14.7 | 27.95 → 21.50 | 37.55 → 29.20 | 45.75 → 36.30 |
| Add ellipse | 18.0 → 23.6 | 26.5 → 19.2 | 22.25 → 21.40 | 32.35 → 31.40 | 38.75 → 39.15 |
| All six starts | | | 28.05 → 25.95 | 38.25 → 35.40 | 45.75 → 43.90 |

Only the first short Add in pass 1 is the first edit since opening that copy. It follows static rendering and scene preparation. On that pose CPU through draw submission fell from 67.0 to 60.8 ms. The following Add pose took 24.2 → 27.8 ms to apply. Summing application time for the first four poses gives 98.6 → 111.2 ms in pass 1 and 85.7 → 67.5 ms in pass 2. A faster opening sample did not consistently shorten the entire start of a stroke. The [last 0.10.3 recording](SCULPT_PERFORMANCE_0103.md) measured 45.6 and 34.5 ms for the two Add starts. Run-to-run variation is larger than the first pass improvement. Use the fresh paired measurements above for the comparison.

### Repeated single contacts

After the main replay we alternated the order within 18 additional pairs at the starting point of the short stroke. Each tap started its own history transaction, applied one pose, submitted a draw, drained the queue on release and undid the change. Both copies were already warm. A faster pair means application alone took less time in 0.10.4. Medians include all samples.

| Tool | Pairs | Faster pairs | Apply | CPU through draw | Next callback | Release through drain |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Add | 12 | 9 | 17.95 → 14.40 | 27.70 → 24.45 | 34.95 → 31.15 | 203.05 → 208.95 |
| Subtract | 6 | 3 | 13.05 → 18.40 | 21.55 → 27.20 | 28.15 → 34.25 | 173.95 → 174.80 |
| Combined | 18 | 12 | 17.50 → 14.40 | 27.35 → 24.45 | 33.85 → 31.15 | 193.85 → 195.85 |

One new-build Add tap reached 40.2 ms, above the old maximum of 35.7 ms. Subtract ranged from 10.9 to 42.3 ms on 0.10.3 and 9.7 to 47.8 ms on 0.10.4. The six paired Subtract results split evenly. Together with the mixed first-pose results, this leaves Quest Subtract performance uncertain.

### Whole strokes and rendering

| Stroke | Apply median | CPU median | CPU p95 | Nearest change median | Nearest p95 | Release median |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Add, 24 | 11.55 → 11.50 | 19.90 → 19.30 | 32.5 → 35.2 | 20.1 → 19.4 | 46.5 → 40.4 | 170.95 → 164.40 |
| Subtract, 24 | 5.75 → 5.80 | 14.40 → 13.60 | 25.7 → 20.1 | 14.7 → 13.9 | 35.6 → 36.2 | 80.85 → 80.95 |
| Add ellipse, 96 | 7.40 → 7.55 | 15.80 → 15.60 | 19.6 → 20.9 | 16.4 → 16.5 | 75.9 → 84.2 | 102.65 → 106.85 |

Held callback throughput was effectively flat at 42.08 → 42.12 per second. The previous 0.10.3 recording measured 41.85. Throughput divides the number of poses by the sum of elapsed intervals through each following callback, excluding release work. Static rates were 86.52 → 85.19 callbacks per second. CPU through submission across all 288 held poses per build was 16.0 → 15.9 ms at the median. Every held pose exceeded the 11.11 ms budget for 90 Hz.

The nearest-change measure ends when the renderer submits a replacement for the closest changed chunk box intersecting the brush. It can include removals, normal changes and merged edits from successive poses. Release starts at the following callback and includes the history commit and final mesh draw. Each full-stroke release median uses two trials. These timings cannot measure a particular pixel, controller latency or compositor presentation.

### Conditions and correctness

- Quest Browser 158.0.0.43.14.1137530722 used immersive WebXR on Adreno 740, 90 Hz, 2688 × 1408 stereo, scale 0.8 and foveation 1. Static draws submitted 2,357,090 triangles in 1,096 calls. The measured portion spanned 47.1 seconds and 1,755 tracked callbacks, including 1,019 in the main replay. There were no tracking or visibility losses. Browser VrApi counters gave 47 median application FPS over 42 samples spanning all phases and both builds.
- Each timed pose used radius 0.50, strength 0.8, hardness 0.6, free placement, Mirror off, an empty mask and a fixed 1/90 s simulation step. One scripted pose ran per callback. No stroke expanded the lattice. Longer thermal sessions and manual controller feel remain untested.
- All 12 full-stroke archive and mesh hashes matched the corresponding 0.10.3 pass from this run and the earlier recording. Independent replay reproduced the archives and checked the nonempty field after Undo. On both builds the first ellipse left 38 empty pages after Undo. These explain the extra 78,280 bytes on the two short saves in pass 2.
- Every tap pair changed the same sample count, 42,694 for Add and 31,949 for Subtract, with identical pending history bytes. Eight device archive checkpoints matched. Host replay compared all 36 fields, meshes, archives and Undo results.

## Desktop and previous benchmarks

We used Node 26.8.1, Chromium 158.0.8127.18 with Metal on the Apple M5 Pro and the same sculpture. The main timing suites compared the two builds in alternating order. Other jobs were active on the Mac, particularly during fresh-page tests. The secondary repeats overlapped the production check. Treat absolute host times and differences between sessions with caution. The Quest ran its own computation and rendering.

### Starting with a large brush

| Measurement | Trials per build | Median apply | Apply p95 | Median CPU through draw |
| --- | ---: | ---: | ---: | ---: |
| First Add in a fresh Chromium page | 8 | 21.80 → 16.45 | 27.2 → 26.1 | 29.10 → 25.35 |
| Subsequent single Add strokes after Undo | 56 | 6.70 → 5.40 | 17.2 → 22.4 | 12.35 → 11.10 |

One camera rendered the sculpture at 640 × 480. Each page applied eight single-pose Add strokes at radius 0.50 with a full drain and Undo after each. All 128 archive and mesh comparisons agreed at corresponding tap numbers. Release medians were 98.10 → 98.15 ms on the first tap and 87.05 → 95.70 ms afterwards.

A separate Node test measured CPU consumed by the editing thread during each application, excluding mesh drain and draw. It used four warmups followed by 32 alternating pairs for each tool at the same contact point. Add improved in 30 pairs with a median of 6.20 → 4.65 ms. Subtract improved in 31 pairs with a median of 5.15 → 3.92 ms. These measurements help isolate brush cost and cannot resolve the conflicting Quest Subtract results.

The earlier restored-point fixture ran 48 Add dabs per radius and build. Median application was 0.323 → 0.351 ms at 0.09, 1.627 → 1.740 ms at 0.25 and 9.100 → 6.562 ms at 0.50. At radius 0.50 the p95 was 14.27 → 13.44 ms. Including the complete synchronous mesh drain, median time was 50.90 → 50.63 ms.

### Changing brush size

The [previous WebGL sequence](SCULPT_PERFORMANCE_0103.md) starts at 0.09 and then 0.25 before the broad strokes. Each of four paired pages per build ran 24 poses per short stroke and 96 on the ellipse. A separate four-pair replay added mesh tracing. Every native archive and mesh digest matched the earlier 0.10.3 reference. All columns give medians in milliseconds.

| Stroke | First apply | Remaining poses | First apply, traced | All poses CPU | Release |
| --- | ---: | ---: | ---: | ---: | ---: |
| Add 0.09 | 2.45 → 2.20 | 0.30 → 0.30 | 2.10 → 2.65 | 4.10 → 4.10 | 2.15 → 2.20 |
| Add 0.25 | 2.35 → 2.65 | 0.80 → 0.80 | 2.80 → 3.10 | 4.90 → 5.10 | 4.40 → 4.15 |
| Add 0.50 | 3.80 → 7.25 | 3.20 → 3.30 | 4.00 → 7.15 | 7.50 → 7.60 | 52.05 → 52.80 |
| Subtract 0.50 | 6.75 → 7.25 | 1.65 → 1.85 | 7.00 → 7.50 | 5.65 → 6.30 | 19.30 → 27.55 |
| Add 0.50 ellipse | 4.70 → 5.80 | 2.10 → 2.10 | 5.00 → 5.50 | 6.40 → 6.50 | 35.25 → 35.60 |

**The first broad Add after two smaller strokes regressed in every plain pair.** The first large contact enters a different recording path after 48 scalar samples. Engine compilation may contribute, but we did not measure compilation directly. To test the transition, three additional sets rotated the reference, the measured build and an experimental build that grouped rows at all sizes. This follow-up ran under heavier host load.

| First contact | 0.10.3 | 0.10.4 | Experiment with no size threshold |
| --- | ---: | ---: | ---: |
| Add 0.09 | 3.2 | 3.5 | 3.5 |
| Add 0.25 | 3.9 | 3.9 | 4.8 |
| Add 0.50 | 6.0 | 10.0 | 5.0 |
| Subtract 0.50 | 10.4 | 9.9 | 9.3 |

The alternative reduced the broad transition cost but shifted some work to medium contact. It remains a desktop experiment. The implementation retains the size threshold tested on the headset.

### Extent, growth, detail and capacity

The Phase 8.3 and compact workloads ran 806 actions per build three times. The table takes the median of the three p95 values for each workload. Application includes stroke setup and any growth up to release. All paired checkpoints retained matching mesh digests, topology, archive sizes, dimensions, page counts and completed strokes. In the five-action cases p95 is the slowest action.

| Scene | Actions | Application p95, ms | Complete edit p95, ms |
| --- | ---: | ---: | ---: |
| Compact 128 mm | 132 | 10.33 → 9.49 | 21.96 → 19.72 |
| Tube 100 mm | 15 | 12.08 → 14.85 | 25.44 → 30.04 |
| Tube 500 mm | 72 | 3.25 → 3.40 | 12.39 → 10.87 |
| Tube 1,000 mm | 143 | 3.69 → 3.09 | 10.60 → 8.75 |
| Branch 100 mm | 27 | 3.36 → 2.67 | 13.31 → 10.28 |
| Branch 500 mm | 134 | 2.95 → 2.76 | 8.70 → 9.54 |
| Branch 1,000 mm | 268 | 3.98 → 3.30 | 11.77 → 9.58 |
| Islands 100 mm | 5 | 5.49 → 4.18 | 18.16 → 15.90 |
| Islands 500 mm | 5 | 2.13 → 1.73 | 9.53 → 5.72 |
| Islands 1,000 mm | 5 | 5.15 → 2.16 | 14.22 → 5.97 |

- **Detail.** The 24-gesture facial fixture had no missed gestures. The median continuous p95 was 5.36 → 5.04 ms at 64³ over three pairs, 6.03 → 5.74 at 128³ over eight further pairs and 11.37 → 10.75 at 192³ over eight further pairs. The initial three 192³ pairs were slower at 8.21 → 9.35 ms.
- **Growth.** In eight additional 128³ pairs the median wall time rose from 37.32 to 44.97 ms without channels and 92.78 to 93.53 ms with paint and mask history. The initial three pairs also had higher wall times. The growth algorithm is unchanged.
- **Capacity.** On 1,492,992 triangles across four Chromium pairs, the four-cell surface brush had the same median per-trial application p95 at 3.25 ms, nearby submission 10.00 → 10.05 ms and complete drain 14.45 → 14.45 ms. All 16 pixel probes per build changed in the first slice. Tracked peak memory remained 43.148 MiB. In the six Node pairs at that size, application p95 was 2.80 → 2.44 ms and nearby mesh p95 6.09 → 6.59 ms. The small surface brush uses the general path.
- **Empty erase.** On an empty 128³ volume the median cost per Subtract was 0.407 → 0.402 ms over eight batches of 100 after warmup. Both versions skipped edits without allocating pages or scratch.

## What changed

The first free-space Add in this project examines 93,150 samples and changes 42,694. The [sparse brush](../src/sparse-sdf.ts) can skip segment projection for a stationary contact. When the footprint contains at least 32,768 samples, it groups work into clipped X rows within eight-sample pages. The [editor](../src/independent-layers.ts) enables this recorder for the first sample. The existing fast path still requires free placement, Mirror off and an empty mask.

[Open history](../src/sparse-stroke-history.ts) reads changed spans in the original order. It reserves space before the first write, stores each original value once and preserves the signed page coordinates and compact Undo format. The field records the number of actual writes in each row so its revision and page generations match the scalar path. The ordinary listener still reports individual writes. No change to the mesh budget, resolution, brush spacing, project format or memory limits was needed.

The new [direct history test](../tests/contact-history.test.mjs) covers signed and clipped rows, overlapping edits, budget refusal and retry. The [editor test](../tests/broad-clay.test.mjs) compares row and scalar recording, including the field, mesh queue, pending bytes, Undo, Redo and small-brush fallback. A separate comparison of six positions on a signed, partly packed volume after shared growth matched 0.10.3 and the general brush over 7,495,357 recording and replay events. The earlier 800 randomized and 660 numerical and listener cases also matched. Those older cases exercise scalar compatibility.

## Next measurement

Measure the first four contacts together on the headset, including a change from a small brush to a large one. Separate time spent reserving history pages, publishing field changes and preparing the first draw. Keep the original three strokes and increase the number of independent Subtract taps. The biggest remaining uncertainty is how often a slower second or third callback offsets the first-contact gain.
