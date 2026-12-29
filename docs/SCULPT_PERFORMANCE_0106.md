# Repeated Clay contact and sustained mesh processing

29 December 2026 · local 0.10.5 → 0.10.6 · physical Quest 3 and desktop

**Broad Add taps took 22% less brush time at the median on Quest 3. Subtract taps took 21% less.** After the opening four callbacks, the editor submitted 20% more mesh updates per second. The median age of the oldest pending change fell from 239 to 190 ms. The whole-stroke callback rate rose from 45.3 to 47.6 Hz. The active brush still misses the 90 Hz display budget.

Most of the time saved on repeated edits came after release as the mesh caught up. The slowest Add tap was longer, and the first Subtract after opening took more time in this session. These are measurements from a single scripted comparison.

## Quest 3 results

The headset opened one temporary copy of the same December sculpture for each editor. It ran the [0.10.5 protocol](SCULPT_PERFORMANCE_0105.md) in one immersive session. The baseline is the exact measured 0.10.5 source, fingerprint `0a90a2b07fbe`. The candidate is `9e009f380494`. Both use the Git parent `485d329` with the appropriate local changes. The two layers contain 1,178,548 native triangles and the editor draws 1,178,545 per eye across 548 chunks. Timings are milliseconds, with 0.10.5 first.

### Repeated contacts

Following two passes of the main strokes per build, the same warmed copies ran 52 additional pairs. Every trial began a new stroke, applied one or four poses, completed the mesh and undid the stroke. The build order alternated each pair. The first 18 pairs followed the prior Add, Subtract, Add sequence. Another 18 used Subtract alone. The final 16 alternated two four-pose Add pairs with two four-pose Subtract pairs.

| Trial | Pairs | Apply median | Faster apply | CPU through draw | Release median | Start to final draw | Faster overall |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Add tap | 12 | 14.90 → 11.60 | 10 | 24.45 → 19.55 | 195.15 → 173.75 | 228.20 → 201.55 | 10 |
| Subtract tap | 24 | 11.90 → 9.45 | 21 | 21.25 → 18.80 | 184.35 → 161.25 | 212.10 → 187.65 | 20 |
| Add × 4 | 8 | 44.30 → 35.75 | 8 | 80.70 → 70.10 | 184.60 → 163.60 | 291.80 → 261.65 | 8 |
| Subtract × 4 | 8 | 39.90 → 32.65 | 8 | 70.85 → 65.25 | 172.75 → 159.15 | 271.00 → 254.85 | 7 |

Apply measures the layer edit. CPU through draw includes stroke setup, application, meshing, overlay updates and draw submission. For four poses, both columns sum within each trial before computing medians. The elapsed measure adds the outgoing callback intervals and a single release through the last draw. It excludes verification and Undo. “Faster” counts shorter times on 0.10.6 within each pair.

Across the 52 trials per editor, summed elapsed time fell from 12,480.9 to 11,214.1 ms. Release accounted for 1,051.4 of the 1,266.8 ms saved. Median savings **within** each elapsed-time pair were 19.25, 20.00, 33.40 and 18.00 ms in table order. These differ from subtracting two medians.

- **Subtract variability.** Application p95 fell 20.7 → 15.4 ms. The maximum fell 25.2 → 15.5 ms and the count over 20 ms fell from 2 to 0. The first six interleaved taps improved from 12.8 to 9.4 ms at the median. The remaining 18 improved from 11.9 to 9.45 ms. The previous 0.10.5 recording gave a median of 12.05 and p95 of 18.8 ms.
- **Add variability.** The median improved but p90 rose 18.4 → 20.3 ms and the maximum rose 20.9 → 23.3 ms. Two taps exceeded 20 ms on the candidate against one on the baseline. At 12 trials the nearest-rank p95 is the maximum. The earlier 0.10.5 recording measured 15.25 ms at the median and 23.2 ms at worst.
- **Moving after contact.** Application was faster for all 16 four-pose pairs. Median first-pose time fell 15.00 → 9.95 ms for Add and 14.75 → 10.15 for Subtract. The later three poses also improved at the median for each mode.

### Sustained processing

The main replay uses 24 Add poses, 24 Subtract poses and a 96-pose Add ellipse per pass. The order was 0.10.5, 0.10.6, 0.10.6, 0.10.5. Each stroke drained and undid before the next one. To isolate sustained work we exclude the first four callbacks of each stroke. That leaves 264 poses per build, 184 of them on the ellipse. Rates use total work divided by total outgoing callback time, including the last interval into release.

| Stroke | Poses | Updates/s | Changed chunks | Callbacks/s | Median apply | CPU p95 | Oldest pending p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Add | 40 | 135.0 → 162.8 | 103 → 122 | 42.52 → 44.91 | 8.60 → 7.45 | 19.2 → 17.4 | 472.9 → 385.2 |
| Subtract | 40 | 157.8 → 192.6 | 103 → 122 | 50.90 → 52.06 | 5.55 → 4.90 | 15.1 → 14.9 | 334.5 → 271.5 |
| Add ellipse | 184 | 141.4 → 168.4 | 414 → 467 | 46.38 → 48.95 | 6.80 → 5.70 | 17.7 → 16.1 | 440.3 → 338.5 |
| **Pooled** | **264** | **142.6 → 170.9** | **620 → 711** | **46.37 → 48.73** | **6.80 → 5.75** | **18.2 → 16.7** | **456.7 → 349.1** |

Both the total publication rate and the rate of changed geometry improved on all six path/pass comparisons. The 812 → 926 chunk updates took place over 5,693.5 → 5,417.8 ms. Comparing triangle positions and normals in draw order, including removals, gives 108.9 → 131.2 changed chunks per second. A replacement can incorporate several brush requests.

Median time spent on meshing per callback was 3.8 → 3.9 ms, with p95 falling 6.3 → 5.4 ms. More chunks finished in a similar time slice. Median latency to submit the nearest changed chunk intersecting the brush fell 15.1 → 14.0 ms, with p95 falling 56.3 → 52.0 ms. Same-callback submissions rose from 220 to 231 of 264. The longest observed wait for the oldest pending chunk fell 526.2 → 426.6 ms. These clocks end at draw submission and cannot establish when a particular pixel reached the display.

### Whole strokes, including the first four callbacks

| Stroke | Opening four apply, pass 1 | Opening four apply, pass 2 | Held callbacks/s | CPU p95 | Median release | Both passes through final draw |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Add | 67.4 → 67.0 | 60.4 → 37.7 | 40.16 → 42.86 | 34.0 → 23.1 | 163.10 → 142.70 | 1,521.3 → 1,405.2 |
| Subtract | 35.3 → 44.7 | 36.1 → 32.8 | 48.98 → 49.76 | 15.9 → 17.1 | 84.35 → 58.75 | 1,148.6 → 1,082.1 |
| Add ellipse | 46.8 → 38.8 | 54.5 → 49.8 | 45.85 → 48.41 | 17.9 → 16.8 | 101.20 → 81.35 | 4,389.8 → 4,129.0 |

Only the first Add on pass 1 was the first edit since opening. Its first pose took 24.9 → 27.6 ms. The first Subtract of that pass also rose from 15.9 to 19.3 ms. Full-stroke Subtract application p95 rose 7.8 → 9.8 ms. Across all six starts, median application for four poses fell 50.65 → 41.75 ms. Median elapsed time to the fifth callback fell 109.9 → 101.55 ms.

Across all 288 held poses per build, the callback rate rose 45.27 → 47.60 Hz. Total time over the six main strokes including release fell 7,059.7 → 6,616.3 ms. Static rates were 85.57 → 85.64 Hz. CPU through draw exceeded 11.11 ms on 288 → 287 of 288 held callbacks. The test measures scripted callback rates and does not measure manual controller latency or long-session thermal behaviour.

### Headset conditions and correctness

- Quest Browser 158.0.0.43.14.1137530722 on Adreno 740 ran WebXR at 90 Hz, 2688 × 1408 stereo, render scale 0.8, foveation 1. Static draws used 2,357,090 triangles in 1,096 calls. The measured session spanned 76 seconds and 3,126 tracked callbacks, including 1,013 in the main replay. There were no tracking or visibility losses. The 76 browser VrApi samples had a median of 52 application FPS across both versions and all phases.
- Both copies used radius 0.50, strength 0.8, hardness 0.6, free placement, an empty mask, Mirror off and a 1/90 s simulation step. One pose was submitted per callback. There was no lattice expansion. Main strokes used the nearest-change probe. Additional trials omitted it.
- All 12 main saves and meshes matched the paired version and the corresponding earlier 0.10.5 pass. Host replay independently reproduced the archives and checked the populated field after Undo. Pooling across passes flags different saves for the short strokes. Both versions retain 38 empty pages after undoing the ellipse, accounting for exactly 78,280 extra bytes in those second-pass saves. The populated field and meshes match.
- All 104 further trials matched the paired field, mesh and archive on host replay. All 20 headset archive checkpoints agreed. Revision deltas and pending history bytes matched per pose. The original sculpture’s SHA-256 was unchanged.

## Desktop and previous benchmarks

The host ran Node 26.8.1 and Chromium 158.0.8127.18 on an Apple M5 Pro with Metal. Other work, including low-priority checks, ran on the Mac during these tests. The six suites alternated build order within workloads. The Quest ran its own rendering and brush calculations.

### Contact and sustained strokes on the December sculpture

On eight fresh pairs of Chromium pages, first Add application fell 11.65 → 10.65 ms at the median and 12.8 → 12.0 ms at p95. Median CPU through draw fell 19.25 → 16.90 ms. Across 56 further Add taps per build, median application changed little at 4.65 → 4.60 ms. Application p95 fell 11.1 → 8.7 ms and median CPU through draw fell 10.35 → 9.40 ms.

Four pairs of pages then replayed the previous five paths in a single 640 × 480 view. All ran near 60 callbacks/s. Opening application sums four poses per stroke. Mesh time, CPU p95 and publication rates cover the remaining poses. Times are medians in milliseconds unless marked p95.

| Path | Opening application | Mesh per pose | CPU p95 | Updates/s | Release |
| --- | ---: | ---: | ---: | ---: | ---: |
| Add 0.09 | 3.25 → 3.85 | 2.15 → 2.00 | 4.5 → 4.1 | 327.0 → 329.4 | 1.95 → 1.95 |
| Add 0.25 | 5.40 → 5.75 | 3.00 → 2.80 | 4.8 → 4.9 | 441.7 → 465.2 | 3.00 → 2.50 |
| Add 0.50 | 9.45 → 9.05 | 3.00 → 2.65 | 7.4 → 6.9 | 444.0 → 473.2 | 51.40 → 51.15 |
| Subtract 0.50 | 7.00 → 7.30 | 2.35 → 2.00 | 5.5 → 5.8 | 468.3 → 472.6 | 18.60 → 18.50 |
| Add 0.50 ellipse | 9.20 → 9.00 | 2.95 → 2.50 | 6.6 → 6.0 | 452.3 → 466.9 | 19.25 → 26.90 |

Desktop mesh time fell at every size. Brush application per pose after the opening four was 2.1 → 2.2 ms for broad Add, 1.4 → 1.4 ms for Subtract and 1.6 → 1.6 ms for the ellipse. Ellipse release was slower in this sample. Four more pairs with the nearest-change probe gave 27.05 → 26.65 ms for ellipse release. The traced mesh medians after the opening four were 2.6 → 2.4, 2.2 → 2.0 and 2.8 → 2.3 ms on the three broad paths. Across the entire path, nearest-change p95 was 7.1 → 7.4, 6.0 → 5.7 and 21.5 → 7.7 ms respectively.

### Subtract-first and isolated CPU tests

Four more page pairs began with Subtract, then Add, then Subtract again, each over 24 poses. Median application over the opening four poses rose from 16.75 to 17.30 ms, 9.35 to 10.25 ms and 7.40 to 8.10 ms, respectively. CPU through draw for the same four poses measured 33.30 → 33.35, 24.40 → 23.00 and 22.35 → 21.75 ms. Each page then did eight single Subtract taps. Median application for the first tap was 2.05 → 1.85 ms. The remaining 28 taps per build had identical medians of 2.60 ms and p95 of 4.20 ms.

In Node, after four warmup rounds, single-contact thread CPU fell at the median for Add (3.231 → 2.862 ms, faster in 26/32 pairs) and Subtract (2.881 → 2.454 ms, faster in 23/32). Add p95 fell 7.915 → 3.378 ms, while Subtract p95 rose 3.833 → 6.268 ms. The separate 48-dab test at each radius gave median wall times for application of 0.292 → 0.260 ms at 0.09, 1.010 → 0.807 ms at 0.25 and 5.147 → 4.294 ms at 0.50. Including synchronous drain, the broad median fell 33.126 → 24.141 ms.

Opening the project was slower on the host in two Node runs per build. Decode medians were 255 → 291 ms, editor construction 287 → 302 ms and re-encoding 271 → 308 ms. Both builds saved the input byte-for-byte and tracked the same 33,370,542 bytes. The small sample and changes in decode and save time make it difficult to separate editor costs from other activity on the Mac.

### Extent, detail and capacity

The Phase 8.3 and compact fixtures replayed 806 actions three times per build. Each row shows the median of the three p95s in milliseconds. Application includes setup and growth up to release. The five-action p95 is the maximum. All ten workloads retained their previous mesh digests, topology, archive sizes, dimensions, page counts and completed strokes.

| Workload | Actions | Application p95 | Complete edit p95 |
| --- | ---: | ---: | ---: |
| Compact 128 mm | 132 | 7.27 → 5.46 | 16.01 → 12.33 |
| Tube 100 mm | 15 | 10.45 → 7.14 | 22.25 → 21.20 |
| Tube 500 mm | 72 | 2.70 → 1.87 | 8.20 → 7.43 |
| Tube 1,000 mm | 143 | 2.26 → 2.52 | 8.04 → 6.91 |
| Branch 100 mm | 27 | 2.30 → 2.71 | 8.49 → 8.00 |
| Branch 500 mm | 134 | 1.93 → 2.24 | 6.15 → 6.46 |
| Branch 1,000 mm | 268 | 2.36 → 2.57 | 7.01 → 6.83 |
| Islands 100 mm | 5 | 9.10 → 4.87 | 20.39 → 17.27 |
| Islands 500 mm | 5 | 1.51 → 1.35 | 5.01 → 5.57 |
| Islands 1,000 mm | 5 | 1.43 → 2.57 | 6.84 → 9.44 |

- **Extent.** Application p95 fell in 5 of the ten workloads and complete edit p95 fell in 7. All three branch sizes took longer at p95 for application, but two completed the full edit sooner. Complete edit p95 went up most on the 1,000 mm islands. Each islands fixture has only five actions.
- **Detail.** The 24-gesture facial trace completed on each run. The median continuous p95 over three pairs was 3.960 → 3.978 ms at 64³, 4.288 → 4.021 ms at 128³ and 7.364 → 10.312 ms at 192³. The eight-pair follow-ups measured 4.593 → 4.360 ms at 128³ and 8.189 → 8.018 ms at 192³.
- **Growth.** Across eight extra 128³ pairs, median wall time was 16.48 → 17.26 ms without channels and 56.30 → 56.34 ms with paint and mask history. The initial three pairs measured 17.70 → 16.74 ms and 39.83 → 39.08 ms respectively.
- **Capacity.** On 1,492,992 triangles, the four-cell surface brush recorded slightly higher timings across four Chromium pairs. Median application p95 was 2.65 → 2.70 ms, nearby submission 8.50 → 8.80 ms, final drain 8.60 → 8.90 ms and pixel feedback 6.20 → 6.45 ms. All 16 pixel probes per build changed in the first slice. Peak tracked memory stayed at 43.148 MiB. The six Node pairs at that size gave application p95 of 2.81 → 1.85 ms and nearby mesh p95 of 6.32 → 4.69 ms.
- **Empty erase.** On an empty 128³ volume the median batch average for Subtract was 0.333 → 0.327 ms over eight batches of 100 after warmup. Neither build allocated scratch or pages.

## Implementation and checks

- [Sparse field](../src/sparse-sdf.ts) uses separate loops along X for stationary and moving contacts. The stationary loop omits projection. The moving loop shares work across a row while retaining the evaluation order. Both use the same signed distance and conservative Float32 comparison for Add and Subtract. The mesh sampler reads clipped page rows by stride and keeps the existing packed, missing and unavailable page rules.
- [Mesh extraction](../src/mesh-extraction.ts) appends indexed normals directly to the output. Interior samples use central differences, retaining one-sided differences along the lattice boundary. If any cross-product component already clears the area tolerance, a triangle needs no length calculation. Near-degenerate cuts retain the original length test.
- [Surface publication](../src/surface.ts) updates affected branches of the [picking index](../src/chunk-spatial-index.ts) when chunks appear or disappear. Leaves hold at most eight entries. An insertion into a full leaf or removal from a depleted tree triggers one rebuild for the batch. Brush spacing, display scale, geometry resolution, history limits, mesh scheduling and time budgets are unchanged.
- The new [page tests](../tests/broad-clay.test.mjs) and [picking tests](../tests/chunk-spatial-index.test.mjs) exercise cross-page reads, unavailable data, membership and bounds changes, removals and rebuilds. A separate deterministic comparison checked 13,600 sphere and ray queries against full scans across 1,112 edit batches. The brush checks matched across six signed placements with 7,495,357 record and replay events, 800 randomized cases and 660 numerical dabs.
- The benchmark used isolated copies of the two local versions to exclude concurrent changes in the shared checkout. Following measurement, the only adjustment to the candidate code was to express the return from a void mesh helper as a separate statement for lint. The final code matched every original host replay check, including Undo. The measured build passed 63 quick and 218 focused tests. The final isolated `npm run check` passed formatting, lint, strict TypeScript, production build and 2,438 tests across 220 files with no failures or skips. Biome reported 877 warnings and the bundler reported dependency annotation and large-chunk warnings. Production Chromium checks passed sparse persistence, graphics recovery, touch sculpting, Move, mirrored Move, Undo/Redo and Cut All.

## Next work

Profile release and the oldest pending chunks together. Release accounted for 83% of the time saved on repeated contacts and still takes about 160–174 ms at the median on single taps. Track the nearest changed mesh independently so that bringing the queue down does not delay the part under the brush. Keep the first Add after opening and the first Subtract separate from warmed trials. Repeat across independent headset sessions before drawing conclusions about the slowest Add taps.
