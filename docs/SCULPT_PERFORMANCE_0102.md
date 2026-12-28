# Pliant 0.10.2 mesh generation

29 December 2026 · [Previous Clay and Fast Move comparison](SCULPT_PERFORMANCE_0101.md) · [Physical Quest 3 results](QUEST_SCULPT_0102.md)

**Broad Clay now redraws more of the area under the brush during a stroke.** On the saved Quest sculpture, a 24-pose Add stroke at radius 0.50 went from about two to nearly seven chunk updates per draw. The closest changed chunk reached draw submission in 9.4 ms at the median, down from 150.5 ms. The first change somewhere within the brush was already fast. Some of the surrounding surface still takes multiple frames to settle.

These are **desktop replays of a Quest file** on an Apple M5 Pro with Chromium 158 on Metal and Node 26.8.1. All arrows compare the previous local 0.10.1 build with 0.10.2 in the same session unless indicated. The file stayed unchanged. The active layer displayed 1,097,709 triangles (1,097,712 native) on a 256 × 289 × 209 lattice. Both visible layers together had 1,178,548 native triangles. The initial scene submitted 1,178,545 triangles in 548 draws.

## Held Clay on the saved sculpture

Each browser test alternated build order across four pairs of fresh contexts. Each opened a copy in memory and ran the same five strokes, undoing each after the mesh drained. The four short strokes used the previous 24 poses. The longer stroke followed an ellipse over 96 poses. All used free placement, strength 0.8, hardness 0.6, no mask, no mirroring and one 1/90 s simulation step per callback. All poses changed the field without lattice growth. One 640 × 480 camera drew at about 60 callbacks/s.

### How quickly does the mesh change near the brush?

A separate instrumented replay matched each dab to the chunks it invalidated. After the stroke, it compared old and new triangle positions and normals in draw order. The table gives times from callback start through submission of the relevant draw in ms. Each short row pools 96 samples per build and the ellipse pools 384. Medians average the middle two observations for even samples. Percentiles use nearest rank.

| Stroke | First change anywhere in brush, median | Closest changed chunk, median | Closest changed chunk, p95 | All overlapping work, p95 |
| --- | ---: | ---: | ---: | ---: |
| Add 0.09 | 3.7 → 4.0 | 3.75 → 4.0 | 53.7 → 5.0 | 67.8 → 5.2 |
| Add 0.25 | 4.75 → 5.2 | 21.35 → 5.2 | 71.0 → 7.0 | 87.4 → 55.4 |
| **Add 0.50** | 9.15 → 9.4 | **150.45 → 9.4** | **326.0 → 10.4** | 358.8 → 143.2 |
| **Subtract 0.50** | 8.5 → 7.3 | **88.9 → 7.3** | **255.6 → 9.8** | 288.5 → 109.8 |
| **Add 0.50, ellipse** | 7.8 → 8.0 | **104.55 → 8.05** | **322.5 → 25.8** | 373.8 → 110.0 |

“Closest” uses distance from the dab centre to the box of the nearest touched chunk that intersects the brush and eventually changes. Ties use the first submission. Changes can be removals or normal updates, can occur elsewhere in that chunk, and can incorporate several dabs. For example, 1,549 of 2,176 overlapping requests in the new short broad Add runs shared a later update. The last column also includes unchanged replacements. For the small 0.09 brush, 24 of 96 poses per build had no changed overlapping publication and are excluded from the first three metrics.

A complementary check counted held draws with at least one changed chunk overlapping the current brush. Broad Add rose from **76 to 96 of 96**, Subtract from **74 to 96 of 96**, and the ellipse from **330 to 384 of 384**. These checks cannot tell whether a specific pixel at the tip changed or when the headset displayed a frame.

### How much work remains?

These measurements use the same strokes with tracing disabled. Updates per draw are means and include empty replacements. End counts, oldest outstanding request age and release time are medians over the four strokes. A fractional count reflects the middle two runs. Release starts at the next callback and includes commit, drawing and waits through the final drain draw.

| Stroke | Chunks per draw | Pending at end | Oldest at end, ms | Release through final draw, ms |
| --- | ---: | ---: | ---: | ---: |
| Add 0.09 | 2.00 → 4.83 | 6 → 0 | 36.65 → 0 | 17.70 → 2.25 |
| Add 0.25 | 1.96 → 5.98 | 8 → 4.5 | 54.45 → 29.70 | 20.70 → 4.35 |
| Add 0.50 | 2.00 → 6.85 | 37 → 29.5 | 337.85 → 71.35 | 101.20 → 52.60 |
| Subtract 0.50 | 1.98 → 7.40 | 18 → 10 | 252.40 → 36.75 | 51.65 → 19.15 |
| Add 0.50, ellipse | 2.00 → 6.94 | 24 → 13 | 167.50 → 38.70 | 70.90 → 35.50 |

### What does that cost during the stroke?

The mesh gets more CPU time per callback. The total includes applying Clay, generating and publishing chunks, updating mask overlays and submitting the draw. It excludes GPU completion, controller sampling, stereo rendering and the compositor. The final column uses 11.11 ms as a 90 Hz reference interval. The [physical Quest run](QUEST_SCULPT_0102.md) measures stereo callback intervals and application FPS separately.

| Stroke | Median mesh work, ms | Median total, ms | Total p95, ms | Above 11.11 ms |
| --- | ---: | ---: | ---: | ---: |
| Add 0.09 | 2.30 → 2.65 | 3.50 → 3.90 | 5.2 → 5.4 | 0 → 0 |
| Add 0.25 | 2.25 → 3.20 | 4.40 → 5.20 | 6.7 → 6.8 | 0 → 0 |
| Add 0.50 | 2.30 → 3.20 | 8.60 → 9.10 | 10.2 → 10.2 | 0 → 0 |
| Subtract 0.50 | 2.30 → 3.10 | 6.70 → 7.15 | 11.5 → 8.8 | 6 → 4 |
| Add 0.50, ellipse | 2.30 → 3.20 | 7.20 → 7.80 | 10.3 → 9.2 | 12 → 4 |

The [previous comparison](SCULPT_PERFORMANCE_0101.md#clay) recorded 37 pending, 338 ms oldest and 101.9 ms release for broad Add on 0.10.1. Its total p95 was 15.6 → 9.7 ms between 0.10.0 and 0.10.1. The new paired run reproduces the backlog, with some variation in CPU time. Subtract p95 on 0.10.1 varied from 8.4 ms in that report to 11.5 ms in this one.

The final native archive and active nonempty mesh hashes matched per stroke across all 16 browser runs. The mesh digest covers chunk identity, positions, normals and indices. The four original archive hashes also matched the earlier study. The harness draws every release but requests a drain only while work remains. An extra idle call could otherwise discard eight empty storage pages in just one build and change archive bytes without altering the field. Production cleanup is unchanged.

## Independent extraction and restored dabs

Five alternating Node pairs extracted all 652 candidate regions of the active layer, including 500 with triangles. Median time fell from **587.56 to 225.59 ms** (2.60× throughput). Median per-run p95 for a nonempty chunk fell from 2.54 to 0.99 ms. The initial region-by-region comparison against 0.10.1 matched the output arrays exactly, covering 589,264 indexed vertices. All 6,561 combinations of negative, zero and positive corners and a 16³ checkerboard also matched in indexed and expanded form.

Two alternating process pairs each applied 24 dabs per radius at restored surface locations. We drained the queue, undid each dab and checked the final field digest. Medians pool 48 dabs per build. The earlier 0.10.1 study measured 63.81 ms through drain at radius 0.50.

| Add radius | Application, ms | Mesh drain alone, ms | Begin through drain, ms | Begin through drain p95, ms |
| --- | ---: | ---: | ---: | ---: |
| 0.09 | 0.28 → 0.26 | 7.01 → 2.81 | 7.66 → 3.28 | 17.54 → 6.92 |
| 0.25 | 1.54 → 1.37 | 19.44 → 7.72 | 21.47 → 9.70 | 33.49 → 15.13 |
| 0.50 | 8.94 → 8.07 | 53.30 → 21.84 | 66.14 → 32.87 | 95.64 → 44.14 |

## Previous large-scale and detail benchmarks

### Long sparse models

The [persistence benchmark](../scripts/benchmark-sparse-persistence.mjs) replayed the same 1 mm Phase 8.3 trace on each build. All 806 actions across ten checkpoints completed. Each checkpoint matched the prior study and the new baseline for expanded mesh hash, topology, triangles, pages, dimensions and archive length. The fixture also checks reopening, a fresh rebuild and Undo/Redo.

| Trace | Actions | Mesh generation per slice p95, ms | Complete edit p95, ms | Earlier 0.10.1 edit p95, ms |
| --- | ---: | ---: | ---: | ---: |
| Compact 128 mm | 132 | 4.35 → 2.51 | 24.11 → 10.50 | 20.54 |
| Tube 1,000 mm | 143 | 4.21 → 2.36 | 12.90 → 5.92 | 13.12 |
| Branch 1,000 mm | 268 | 4.24 → 1.93 | 13.96 → 5.60 | 12.13 |
| Islands 1,000 mm | 5 | 3.97 → 2.91 | 11.08 → 6.10 | 10.52 |

Both p95 measures improved at all ten checkpoints, including the 100 and 500 mm variants. Each checkpoint ran once per build, baseline first. Five-action p95 is the maximum. Mesh generation includes creating geometry and excludes publication.

### Near the triangle limit

The [capacity benchmark](PHASE_11_9_SCULPT_CAPACITY.md) subtracts on a surface at a radius of four sample intervals, then uses the release queue. At 1,492,992 triangles, Node ran two alternating pairs of 24 dabs. Chromium ran four pairs of 12 dabs in two runs. These are medians of per-run p95 values in ms. With 12 dabs, p95 is the maximum.

| Host | Application | Nearby publication | Oldest queue age | Complete drain from input |
| --- | ---: | ---: | ---: | ---: |
| Node | 1.43 → 1.49 | 5.92 → 4.02 | 6.19 → 1.81 | 7.45 → 4.03 |
| Chromium | 3.40 → 3.25 | 10.55 → 9.90 | 30.45 → 1.85 | 36.45 → 10.20 |

The prior 0.10.0 → 0.10.1 comparison measured browser drain increasing from 29.40 to 36.40 ms. The new 0.10.2 runs ranged from 9.8 to 18.2 ms. A separate blocking GPU readback saw changed pixels on the first slice in all 32 front-surface checks, with median input through readback of 8.95 → 7.90 ms. This check uses different dabs from the free-space replay.

Peak editor estimates sampled after drain stayed at 43.18 MiB in Node and 43.15 MiB in Chromium. The VR capacity fixture confirmed recovery of the prior Clay edit, matching indexed compact worker and cooperative Move results (4,092 changed voxels, 168.47 MiB peak estimate), reopen and Undo/Redo. The other two configurations refused safely. These estimates exclude browser, GPU and temporary JavaScript overhead.

### Facial detail, growth and Move

The [XR face fixture](../scripts/fixtures/vr-face.mjs) mixes Add, Subtract, Mirror and Smooth with indexed geometry. All 432 gestures committed without missed presses. Final and history signatures matched. These are median per-run p95 times in ms for three alternating Node pairs per lattice.

| Lattice | Trigger to nearby mesh | Continuous update | Release to ready | Frame CPU |
| --- | ---: | ---: | ---: | ---: |
| 64³ | 4.60 → 3.65 | 4.56 → 3.69 | 0.38 → 0.13 | 4.71 → 3.66 |
| 128³ | 3.87 → 4.61 | 4.40 → 4.83 | 0.92 → 0.52 | 5.82 → 4.82 |
| 192³ | 10.45 → 7.40 | 11.10 → 6.62 | 3.42 → 2.81 | 7.05 → 6.99 |

Nearby and continuous updates were slower on 128³. Eight additional alternating pairs at that size confirmed the tradeoff across 384 more gestures with no misses. Median per-run p95 rose from 3.49 to 3.90 ms for nearby response and from 3.76 to 4.33 ms for continuous updates. Frame CPU fell from 5.32 to 4.28 ms, improving in all eight pairs. Release to ready fell from 0.69 to 0.31 ms. Results vary across runs. The previous study recorded 5.17 ms for trigger to nearby mesh at 192³, below both numbers here. Fine edits merit a separate check on the headset.

- **Growth.** Three paired runs crossed +X on a 128³ lattice at radius 0.50 with indexed geometry, local mesh rows and fast growth. Median expanding dab time fell from 28.35 to 20.67 ms without extra channels and from 53.03 to 47.49 ms with paint and mask. Median finish time before the remaining drain changed from 9.35 to 8.55 ms and 8.76 to 9.16 ms respectively. Final, Undo and Redo bytes matched. Scratch stayed at 0.5 MiB.
- **Fast Move.** The [existing release benchmark](VR_MOVE_AND_CLAY_DETAIL.md#move-release) compared worker schedules within 0.10.2 using indexed compact geometry. Fast Move median release times for the three cases were 148.8, 187.9 and 123.2 ms, compared with 153.8, 204.9 and 129.6 ms in the previous 0.10.1 report. These are separate runs of the 64³ radius 0.300 and 127³ radii 0.150 and 0.065 gestures. The mesh work made no change to Move scheduling.

## Implementation and limits

- [Extraction](../src/mesh-extraction.ts) classifies a row of up to 16 sparse cells at once, skips cells without a sign crossing and uses precomputed triangle lists for the 256 sign patterns. Two adjacent lattice planes hold shared edge intersections. Normals use the samples already gathered around the chunk. This avoids a persistent project cache and keeps the same tetrahedra, interpolation, triangle order, winding and handling of collapsed triangles.
- [Invalidation and queueing](../src/mesh.ts) skip repeated chunk lookups along X while the affected neighbours and sign-change flag stay the same. Pending snapshots still receive individual rejections. The oldest queued chunk keeps priority after 50 ms. The second choice in a focused live indexed sparse batch larger than two favours the brush even with an aged backlog. Subsequent choices use the usual age rule.
- [XR Clay](../src/independent-layers.ts) allows up to eight chunks in the existing 3 ms slice for foreground indexed sparse reconstruction. The limit covers extraction, is checked between chunks and can overrun on an expensive chunk. Dense, unindexed, local-row and background Clay paths keep the two-chunk cap. Desktop pointer drawing keeps its four-chunk, 2 ms slice. Release keeps the existing headroom rules. The [URL switches](VR_FACE_PERFORMANCE.md#quest-sculpting-switches) for brush math and worker scheduling leave the new mesher in place.
- The project format, brush resolution, 1.5 million native triangle cap and 256 MiB editor guard are unchanged. [Regression tests](../tests/broad-live-mesh.test.mjs) cover aged queues, signed growth, exact zeros, the last bit in a 16-cell row, overlapping strokes, partial release, Undo and Redo.

## Reproduction and headset follow-up

The local replay bundle contains the saved-project harness, trace, raw samples and a script to recreate the 0.10.1 baseline from `0e8868b` plus its earlier local edits. The private sculpture stays outside the repository. For the shared fixtures, compile both trees with `node scripts/compile-core.mjs` and set `SCULPT_BASE` to the baseline's repository-relative `work/test-build` directory. Use the [previous commands](SCULPT_PERFORMANCE_0101.md) with that baseline. Run `npm test -- broad-live-mesh broad-clay sparse-sdf clay mesh` for the focused suite.

The [physical Quest comparison](QUEST_SCULPT_0102.md) now covers short and sustained holds. Check rapid restarts, facial-detail lag, brush input timing, lattice growth and prolonged thermal load in the full editor. The next performance target on this headset is broad brush application.
