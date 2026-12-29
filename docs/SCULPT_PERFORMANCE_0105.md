# The first four Clay callbacks and Subtract variability

29 December 2026 · 0.10.4 → local 0.10.5 · Quest 3 and desktop

**All six main Quest strokes started faster.** Across the six starts, median brush application time for the first four callbacks fell from 62.95 to 48.40 ms (23%). Median elapsed time from the first callback to the fifth fell from 128.2 to 108.0 ms (16%). The first Add after opening still took 137 ms to reach the fifth callback.

**Subtract became more consistent at a cost.** Of 24 paired single taps, 5 exceeded 20 ms on 0.10.4 and 1 did on 0.10.5. The 95th percentile fell from 35.5 to 18.8 ms. Median application time increased by 2.30 ms. Repeated four-callback trials also had slower medians. The gain is strongest at the start of the main replay and in the slowest taps.

## Physical Quest 3

The same headset ran both editors in one immersive Quest Browser session with the [previous study’s](SCULPT_PERFORMANCE_0104.md) 1,178,548-triangle sculpture. The 0.10.4 source fingerprint starts with `857ce1b294ca`. The 0.10.5 fingerprint starts with `0a90a2b07fbe`. Both used the 0.10.2 Git parent `485d329` plus the respective measured changes, isolated from parallel work in the checkout.

### Main replay

We replayed 24 Add poses, 24 Subtract poses and a 96-pose Add ellipse. Each stroke ended with a full mesh drain and Undo. The order was 0.10.4, 0.10.5, 0.10.5, 0.10.4. Each editor retained its own copy between passes. Only the first Add of pass 1 was the first edit since opening. Times are milliseconds, with 0.10.4 first. All columns except the first pose measure the opening four callbacks together.

| Stroke | Pass | Apply first pose | Apply four | CPU through draw, sum | Elapsed to fifth callback |
| --- | ---: | ---: | ---: | ---: | ---: |
| Add | 1 | 30.4 → 28.4 | 96.7 → 71.9 | 137.5 → 108.6 | 165.0 → 137.0 |
| Add | 2 | 37.4 → 24.5 | 81.3 → 52.1 | 114.8 → 86.0 | 142.4 → 111.0 |
| Subtract | 1 | 25.4 → 14.6 | 53.4 → 34.9 | 85.2 → 68.0 | 114.0 → 98.4 |
| Subtract | 2 | 25.8 → 11.7 | 49.4 → 35.0 | 78.6 → 66.1 | 105.1 → 90.6 |
| Add ellipse | 1 | 32.2 → 19.7 | 62.2 → 44.7 | 100.8 → 79.9 | 133.1 → 105.0 |
| Add ellipse | 2 | 28.4 → 23.6 | 63.7 → 56.6 | 98.5 → 92.6 | 123.3 → 119.8 |
| **Median across starts** | | **29.40 → 21.65** | **62.95 → 48.40** | **99.65 → 82.95** | **128.2 → 108.0** |

Median apply time by callback across the six starts was 29.40 → 21.65, 14.05 → 9.00, 9.60 → 8.50 and 10.45 → 8.05 ms. We sum within each trial before taking the median of the four-callback totals. CPU through draw includes stroke setup, brush application, mesh work and draw submission. The elapsed interval also includes browser scheduling.

The earlier 0.10.4 run measured 111.2 and 67.5 ms across the first four short Add poses, against 96.7 and 81.3 ms for the fresh baseline here. Its first Add took 48.4 ms compared with 30.4 ms here. Compare builds within the same session. The two passes give limited evidence about variation between sessions.

### Additional starts after Undo

The same two warmed copies performed 52 further pairs without the main replay’s nearest-change instrumentation. These trials came later in the session and had a different mix of work. Each began with a new stroke and ended with full release and Undo. The order reversed within every other pair. Faster pairs count strictly lower application time. For four-callback trials the comparison uses the sum over the four poses, with release timed separately. All samples are included.

| Trial | Pairs | Faster pairs | Median apply | Worst apply | Median CPU through draw | Median elapsed | Median release |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Add tap | 12 | 3 | 12.30 → 15.25 | 32.8 → 23.2 | 23.25 → 26.10 | 29.85 → 33.45 | 189.80 → 196.60 |
| Subtract tap | 24 | 7 | 9.75 → 12.05 | 43.3 → 23.3 | 18.40 → 21.05 | 25.30 → 27.60 | 180.30 → 189.20 |
| Add × 4 | 8 | 4 | 43.65 → 48.00 | 74.9 → 64.5 | 78.85 → 83.55 | 108.00 → 109.30 | 187.95 → 182.00 |
| Subtract × 4 | 8 | 2 | 34.50 → 37.70 | 71.9 → 39.1 | 65.05 → 68.05 | 92.35 → 93.90 | 182.60 → 168.65 |

The first 18 pairs followed the earlier Add, Subtract, Add sequence. The six interleaved Subtract taps ranged from 7.0–43.3 to 9.7–14.8 ms. The next 18 Subtract-only pairs had medians of 10.35 → 12.25 ms and maxima of 35.5 → 23.3 ms. Pooling all 24 Subtract pairs gives a p90 of 26.9 → 17.5 ms and p95 of 35.5 → 18.8 ms. With nearest-rank p95 this is the second slowest of 24. The previous six-tap 0.10.4 median of 18.4 ms was higher than either median here.

The last 16 pairs used four callbacks of the short path. Median first-pose time rose 13.10 → 18.45 ms for Add and 12.40 → 14.85 for Subtract. The other three callback medians differed by at most 1.35 ms each. The median within-pair application difference was +0.4 ms for four-pose Add. The two four-pose Subtract wins both came when 0.10.4 spiked above 65 ms, with 0.10.5 first in the pair. A stationary tap after many Undo operations is the clearest remaining regression.

### Whole strokes and rendering

| Stroke | Apply median | CPU median | CPU p95 | Nearest change median | Nearest p95 | Release median |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Add × 24 | 9.60 → 9.05 | 18.25 → 17.25 | 37.9 → 34.0 | 18.30 → 17.35 | 37.9 → 35.8 | 149.80 → 145.55 |
| Subtract × 24 | 5.10 → 5.75 | 12.60 → 13.75 | 21.1 → 16.9 | 12.80 → 13.80 | 33.5 → 24.1 | 68.05 → 63.00 |
| Add ellipse × 96 | 6.40 → 6.70 | 14.30 → 14.75 | 18.7 → 17.3 | 14.85 → 15.15 | 66.7 → 57.5 | 87.85 → 102.00 |

The aggregate held callback rate rose from 44.90 to 45.59 Hz over 288 poses per editor. Static callback rates were 87.08 → 85.58 Hz. The active brush still misses the 90 Hz target. The short Add rate rose from 36.97 to 40.26 Hz. Subtract held 48.80 Hz and the ellipse moved from 46.47 to 46.36 Hz. Each release median is based on two trials.

Over both Subtract passes, the first four outgoing intervals totalled 219.1 → 189.0 ms. The rest took 764.5 → 794.6 ms, giving back the entire 30.1 ms saving. Both editors therefore took 983.6 ms over all 48 intervals. Short Add retained its gains at 1,298.2 → 1,192.3 ms across the two passes. The ellipse took 4,132.1 → 4,141.9 ms.

Nearest change ends at draw submission for the closest changed chunk box intersecting the brush. It includes merged edits and normal changes. Release starts in the following callback and includes commit and final mesh drain. Scripted callbacks measure neither controller feel nor display presentation.

### Conditions and correctness

- Quest Browser 158.0.0.43.14.1137530722 on Adreno 740 ran immersive WebXR at 90 Hz with a 2688 × 1408 stereo buffer, render scale 0.8 and foveation 1. Each static draw submitted 2,357,090 triangles in 1,096 calls. No tracking or visibility losses occurred over 76.9 seconds and 3,182 tracked callbacks. The 45 available one-second VrApi samples all fall within the additional pairs and mix both versions. Their median was 59 application FPS.
- The replay used radius 0.50, strength 0.8, hardness 0.6, one pose per callback and a fixed simulation step of 1/90 s. Free placement, Mirror off, empty mask. No lattice expansions occurred.
- All 12 main archives and meshes matched their paired counterpart and the corresponding earlier 0.10.4 pass. Independent replay reproduced the saved outputs and checked Undo. The generic pooled archive check flags the short strokes across passes. Both versions keep 38 empty pages after undoing the ellipse. Those pages explain every one of the extra 78,280 bytes on the short saves in pass 2. The populated fields and meshes match across passes.
- Add changed 42,694 samples on contact and made 128,842 writes over four poses. Subtract changed 31,949 and made 71,353 writes respectively. The two editors matched pending history bytes and revision deltas after every additional pose. All 20 headset save checkpoints matched. Independent host replay verified field, mesh, archive and Undo results for all 104 additional starts. The source project’s SHA-256 remained unchanged.

## Desktop and previous benchmarks

The host ran Node 26.8.1 and Chromium 158.0.8127.18 on Apple M5 Pro with Metal. We alternated the editor order within each workload. Desktop work continued during measurement, including host verification during the initial Node run and the low-priority production check and smoke tests during additional diagnostics. Compare paired values in each workload. The headset ran its own compute and rendering.

### Opening and switching brush sizes

Each of eight pairs opened the sculpture on fresh pages, drew the scene and applied eight single-pose Add strokes with full release and Undo. For the first Add, median application fell 12.60 → 7.10 ms, p95 fell 15.30 → 10.40 ms and median CPU through draw fell 17.95 → 12.35 ms. Over the remaining 56 taps per build, median application rose 2.80 → 3.00 ms and p95 rose 6.20 → 6.70 ms.

In four additional pairs, each page replayed the five previous strokes in order using a single camera at 640 × 480. All entries are medians in milliseconds. The first four broad Add applications after the two smaller brushes were faster in every pair. The display interval was about 16.7 ms, keeping most first-to-fifth callback intervals around 67 ms.

| Path | First apply | Apply over four | CPU over four | Apply per held pose | Release |
| --- | ---: | ---: | ---: | ---: | ---: |
| Add 0.09 | 2.05 → 1.90 | 3.35 → 3.15 | 15.60 → 14.55 | 0.30 → 0.30 | 1.65 → 1.85 |
| Add 0.25 | 2.15 → 1.75 | 5.40 → 5.50 | 20.75 → 21.35 | 0.60 → 0.60 | 2.60 → 3.00 |
| Add 0.50 | 5.35 → 2.60 | 13.05 → 8.95 | 27.05 → 23.10 | 2.40 → 2.10 | 50.80 → 50.75 |
| Subtract 0.50 | 5.45 → 2.45 | 10.95 → 7.15 | 25.65 → 22.75 | 1.20 → 1.40 | 18.35 → 18.60 |
| Add 0.50 ellipse | 3.70 → 2.90 | 10.85 → 9.00 | 26.35 → 24.50 | 1.50 → 1.60 | 19.00 → 26.95 |

In four further instrumented pairs, the corresponding broad first-four application sums were 13.80 → 10.40, 13.05 → 7.85 and 13.45 → 10.30 ms. Median nearest submission went from 6.8 → 6.3 ms for short Add, 4.9 → 5.0 ms for Subtract and 5.7 → 5.9 ms on the ellipse. The ellipse release median rose here as well, from 27.65 to 34.75 ms.

### Subtract-first diagnostic

Four fresh Chromium pairs started with 24 broad Subtract poses, then Add, then Subtract again. Application over the opening four poses fell 35.65 → 26.30 ms for the first Subtract and 21.10 → 15.25 ms for Add. The second Subtract was nearly flat at 12.10 → 12.20 ms. On the first Subtract the first pose alone fell 12.30 → 10.50 ms, and CPU through draw across four fell 57.05 → 47.20 ms.

Each page then ran eight isolated Subtract taps. The first tap per page had a median of 3.05 → 3.35 ms, and the 28 remaining taps per build had a median of 8.30 → 5.35 ms and p95 of 16.80 → 7.50 ms. Host load was high during this diagnostic. The reversal from first to subsequent taps makes this a poor predictor of the headset median.

A separate Node replay used 32 pairs per mode after four warmup rounds. Median thread CPU for a stationary Add rose 3.822 → 4.641 ms and Subtract rose 3.228 → 4.085 ms. The candidate was faster in 3 of 32 pairs for each mode. This supports the warm-tap cost seen on the headset.

The separate Node dab test measured median application of 0.228 → 0.277 ms at radius 0.09, 1.039 → 1.016 ms at 0.25 and 4.059 → 4.875 ms at 0.50. With a synchronous drain the broad edit median was 27.42 → 31.42 ms.

### Extent, detail and capacity

Phase 8.3 and compact workloads replayed 806 actions per editor three times. Values below are the median of each workload’s three p95s in milliseconds. Application includes setup and growth up to release. The five-action p95 is the maximum. All ten workloads retained the prior mesh digests, topology, archive sizes, dimensions, page counts and completed strokes.

| Workload | Actions | Application p95 | Complete edit p95 |
| --- | ---: | ---: | ---: |
| Compact 128 mm | 132 | 8.57 → 8.83 | 28.96 → 28.07 |
| Tube 100 mm | 15 | 9.28 → 12.62 | 19.58 → 21.51 |
| Tube 500 mm | 72 | 5.44 → 2.66 | 12.68 → 10.44 |
| Tube 1,000 mm | 143 | 3.27 → 2.99 | 10.55 → 11.29 |
| Branch 100 mm | 27 | 2.92 → 2.67 | 11.04 → 12.11 |
| Branch 500 mm | 134 | 3.16 → 2.83 | 9.51 → 9.37 |
| Branch 1,000 mm | 268 | 3.55 → 3.32 | 9.21 → 10.75 |
| Islands 100 mm | 5 | 3.56 → 4.39 | 19.87 → 17.26 |
| Islands 500 mm | 5 | 3.42 → 1.24 | 12.90 → 8.90 |
| Islands 1,000 mm | 5 | 1.53 → 2.55 | 4.54 → 5.76 |

- **Extent.** Application p95 improved in six workloads. Complete edit p95 improved in five. The 100 mm tube was slower on both measures. With just five actions the island results are especially sensitive to one slow edit.
- **Detail.** All 24 facial gestures completed per trial. Median continuous p95 rose 3.78 → 4.04 ms at 64³ over three pairs. The eight-pair follow-ups measured 4.37 → 4.45 ms at 128³ and 11.61 → 10.84 ms at 192³. The initial 192³ pairs gave 6.20 → 5.74 ms.
- **Growth.** Across eight extra 128³ pairs the median wall time fell 46.53 → 30.04 ms without channels and 90.54 → 75.03 ms with paint and mask history. Initial three-pair medians were 19.39 → 15.50 and 44.59 → 44.54 ms respectively. Growth logic is unchanged.
- **Capacity.** On 1,492,992 triangles across four Chromium pairs, the four-cell surface brush’s median application p95 was 2.85 → 2.50 ms. Nearby submission fell 8.70 → 8.20 ms and complete drain fell 8.75 → 8.20 ms. All 16 pixel probes per build changed in the first slice. Peak tracked memory stayed at 43.148 MiB. The six Node pairs at that size gave application p95 of 1.71 → 1.67 ms and nearby mesh p95 of 4.24 → 3.71 ms.
- **Empty erase.** On an empty 128³ volume the median batch average for Subtract was 0.360 → 0.350 ms over eight batches of 100 after warmup. Neither build allocated scratch or pages.

## Implementation and checks

The [sparse brush](../src/sparse-sdf.ts) evaluates short X rows separately from allocation and publication. A stationary pose has zero projected displacement. A signed comparison lets Add and Subtract use the same arithmetic. A conservative Float32 bound skips unchanged samples, with the prior exact distance expression used when rounding is uncertain. The [editor](../src/independent-layers.ts) offers row recording throughout the stroke. The brush uses it at footprints of 4,096 samples and above, down from 32,768 on the first pose alone. This threshold counts samples in the whole bounding box.

[Stroke history](../src/sparse-stroke-history.ts) still reserves all required pages and history bytes before the first write. The [mesher](../src/mesh.ts) reuses the Y and Z chunk neighbourhood as X advances, preserving per-sample rejection of pending snapshots. The mesh scheduler, brush spacing, project format, memory limits and resolution are unchanged. Small footprints retain scalar recording. Masked, mirrored and surface-follow brushes retain their existing field calculation.

The [regression tests](../tests/broad-clay.test.mjs) compare each of four broad callbacks to the general brush with `fastClay=0`. They reverse travel and change operation within one history entry, checking field values, revisions, reservations, memory, pending chunk order, final mesh, save, Undo and Redo. Six signed, partly packed cases after shared growth also matched across 7,495,357 recording and replay events. The earlier 800 randomised cases and 660 numerical and listener cases also matched.

## Next measurement

Keep separate measurements for the first stroke, repeated taps and sustained movement. Focus on stationary evaluation, history publication and clipping costs during repeated contacts. A local experiment reinstating the stationary projection branch saved roughly 0.3 ms per warm tap but made the next three poses slower overall in both operations. It was excluded from the headset build. Measure sustained release on the ellipse and the rest of Subtract before changing mesh budgets. The headset test used scripted input in one session. Manual controller feel and long thermal sessions remain open.
