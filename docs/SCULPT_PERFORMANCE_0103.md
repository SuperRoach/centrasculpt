# Broad Clay application on a large sparse sculpture

29 December 2026 · Pliant 0.10.2 (`485d329`) → local 0.10.3

**On the physical Quest 3, median brush application took 28% less time for Add, 41% less for Subtract and 35% less for sustained Add.** Over all three strokes, CPU time through stereo draw submission fell from 20.50 to 16.00 ms at the median. The browser delivered 34.82 → 41.85 held callbacks per second. Every measured held callback still exceeded the 11.11 ms CPU budget at 90 Hz.

## Quest 3 on the saved sculpture

We ran the [earlier headset protocol](QUEST_SCULPT_0102.md) again, with two in-memory copies of the same 1,178,548-triangle project. The order was 0.10.2, 0.10.3, 0.10.3, 0.10.2. Each pass followed the same 24-pose Add, 24-pose Subtract and 96-pose Add ellipse. Undo and complete mesh drain separated strokes. All 288 poses per build changed the field. None expanded the lattice.

Times below are milliseconds. Each pair gives 0.10.2 first. Median and nearest-rank p95 pool the two passes per build. CPU covers input processing from the scripted pose, the brush, mesh updates, overlays and draw submission. The mesh column measures just the held mesh slice.

| Stroke | Apply median | Apply p95 | Mesh median | CPU median | CPU p95 | Held callbacks/s |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Add, 24 | 16.15 → 11.70 | 37.2 → 27.0 | 4.35 → 4.40 | 24.70 → 20.25 | 45.8 → 34.5 | 29.40 → 35.34 |
| Subtract, 24 | 10.15 → 6.00 | 13.8 → 8.2 | 3.60 → 3.95 | 17.70 → 13.95 | 22.2 → 17.4 | 38.64 → 45.95 |
| Add ellipse, 96 | 11.80 → 7.70 | 15.6 → 11.8 | 4.00 → 3.90 | 20.30 → 15.90 | 24.1 → 20.8 | 35.59 → 42.87 |

Both passes improved for each brush. The [previous 0.10.2 session](QUEST_SCULPT_0102.md) measured 14.95, 10.00 and 11.35 ms for the same applications and 36.4 held callbacks/s. The paired comparison above accounts for a slower baseline this time. Pooled application fell from 12.00 to 7.75 ms and the median interval between callbacks from 27.50 to 22.70 ms. Rates divide pose count by the sum of outgoing intervals through the next callback. Static callback rates were 85.11 → 85.87 per second.

The first Add pose remained expensive. Application alone took 53.5 and 42.5 ms on 0.10.2, then 45.6 and 34.5 ms on 0.10.3. Excluding the first pose of each short Add pass gives a p95 of 24.4 → 16.6 ms. The main table includes all poses.

### When the surface catches up

| Stroke | Nearest change median | Nearest p95 | Same callback | All overlaps p95 | Oldest queued at release | Release to final draw |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Add, 24 | 24.70 → 20.45 | 51.3 → 43.4 | 47 → 46 of 48 | 670.6 → 520.9 | 520.25 → 414.25 | 183.25 → 170.95 |
| Subtract, 24 | 18.10 → 14.10 | 43.2 → 35.4 | 43 → 45 of 48 | 454.0 → 361.4 | 323.45 → 239.85 | 83.85 → 79.95 |
| Add ellipse, 96 | 21.00 → 16.80 | 104.1 → 80.5 | 151 → 147 of 192 | 614.3 → 479.2 | 214.20 → 174.05 | 105.40 → 108.85 |

The nearest measure ends at submission for the closest changed chunk box under the brush. It can include changes to normals, removed geometry and edits merged with later poses. All overlaps includes unchanged replacements. The probe cannot tell when a particular pixel reached the display. The mesh still published about three chunks per callback. Median pending counts at the end were 36 → 36, 16 → 16 and 18.5 → 18. Release starts on the next callback and includes commit and waits through the final draw. There are only two release samples per build per stroke. The sustained release cost rose by 3.45 ms.

### Device and limits

Quest Browser 158.0.0.43.14.1137530722 used Adreno 740 and immersive WebXR at 90 Hz, 2688 × 1408, requested scale 0.8 and foveation 1. Static stereo draws submitted 2,357,090 triangles in 1,096 calls. The session recorded 1,019 tracked callbacks with no tracking or visibility losses. Browser VrApi counters measured 43 median application FPS over 23 one-second samples spanning both builds, static views, Undo, hashing and transitions. Those counters cannot separate builds.

Each callback advanced a scripted pose at a fixed simulation step of 1/90 s, radius 0.50, strength 0.8 and hardness 0.6 in free space with Mirror off and an empty mask. Timings include the same lightweight mesh trace on both builds. This short headset session tests stereo rendering and actual brush application. Manual controller feel, extended thermal behaviour and motion-to-photon latency remain unmeasured.

### Output checks

All 12 headset results matched the corresponding 0.10.2 native archive and active mesh digests, including the earlier session at the same pass. Desktop replay independently reproduced every archive and confirmed the same nonempty field after each Undo. A strict comparison *across* passes flags both shorter strokes on **both builds**. Undo of the first ellipse leaves 38 empty pages, adding 78,280 bytes to those second-pass saves. Every nonempty page and the mesh stayed identical. The input file remained unchanged.

## Desktop comparison on the same sculpture

We reran the [0.10.2 host workloads](SCULPT_PERFORMANCE_0102.md) on an Apple M5 Pro with Node 26.8.1 and Chromium 158.0.8127.18 using Metal. Four alternating pairs rendered a 640 × 480 single-camera view with 1,178,545 triangles. Each short case had 96 poses per build and the sustained case had 384. Application and CPU use the plain WebGL replay. A second four-pair replay measured the nearest affected chunk with tracing enabled. Each run ended with a full drain and Undo. All 80 saves and active meshes matched the earlier outputs.

| Stroke | Application median | Application p95 | CPU median | CPU p95 | Nearest median, traced | Release median |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Add 0.09 | 0.40 → 0.30 | 1.0 → 1.0 | 3.85 → 3.80 | 5.2 → 5.6 | 3.95 → 4.00 | 2.15 → 2.15 |
| Add 0.25 | 1.10 → 0.80 | 1.6 → 2.5 | 5.15 → 4.90 | 6.2 → 6.8 | 5.40 → 4.95 | 4.10 → 4.50 |
| Add 0.50 | 5.10 → 3.10 | 5.5 → 3.7 | 9.20 → 7.10 | 10.0 → 8.2 | 9.70 → 7.50 | 52.15 → 51.95 |
| Subtract 0.50 | 3.20 → 1.60 | 4.0 → 2.7 | 6.95 → 5.40 | 9.0 → 7.2 | 7.20 → 5.50 | 19.05 → 18.70 |
| Add 0.50 ellipse | 3.75 → 2.00 | 4.7 → 2.8 | 7.70 → 6.10 | 9.2 → 7.3 | 8.20 → 6.30 | 34.20 → 35.85 |

Node isolated one Add dab at a time with Undo and full drain, using 48 points per radius per build. At radius 0.50 application fell from 7.88 to 5.44 ms at the median and 10.93 to 7.51 ms at p95. Total time including drain fell from 32.18 to 29.61 ms at the median. At 0.09 and 0.25 median application fell from 0.25 to 0.19 and 1.37 to 0.93 ms. An empty 128³ lattice cost 0.744 → 0.242 ms per broad Subtract, measured as the median of eight 100-dab averages after warmup. Both builds allocated zero brush scratch and zero pages in this empty case.

## Previous benchmark fixtures

### Sparse persistence and extent

We repeated the 806-action suite three times per build, reversing the order in the middle pair. The table gives the median of each run’s p95 in milliseconds. The application stage here includes the benchmark’s history and growth work. Each checkpoint retained its mesh digest, topology, page count, dimensions and archive size. Small traces are especially sensitive to a single slow operation. For five actions the p95 equals the maximum.

| Scene | Actions | Application p95 | Complete edit p95 |
| --- | ---: | ---: | ---: |
| Compact 128 mm | 132 | 4.72 → 4.22 | 10.57 → 9.93 |
| Tube 100 mm | 15 | 7.20 → 7.67 | 16.75 → 19.41 |
| Tube 500 mm | 72 | 2.37 → 1.78 | 6.27 → 5.08 |
| Tube 1,000 mm | 143 | 2.24 → 1.71 | 5.87 → 5.00 |
| Branch 100 mm | 27 | 2.36 → 1.96 | 8.32 → 6.54 |
| Branch 500 mm | 134 | 1.95 → 1.46 | 4.85 → 4.48 |
| Branch 1,000 mm | 268 | 2.36 → 1.97 | 5.75 → 5.33 |
| Islands 100 mm | 5 | 3.16 → 2.84 | 12.16 → 12.38 |
| Islands 500 mm | 5 | 1.76 → 1.37 | 4.73 → 5.14 |
| Islands 1,000 mm | 5 | 1.57 → 1.21 | 5.90 → 3.43 |

### Detail and boundary growth

- The [face fixture](VR_FACE_PERFORMANCE.md) ran 24 gestures per build per pair. All gestures committed, with no missed strokes. Every final and Undo digest matched. Median continuous p95 was 3.56 → 3.60 ms at 64³ over three pairs, 4.42 → 4.38 at 128³ over eight follow-up pairs, and 6.66 → 6.34 at 192³ over eight follow-up pairs. The initial three 192³ pairs were slower at 6.00 → 6.55 ms. These CPU-only results give limited evidence of any change for small detail work.
- Across eight further 128³ boundary growth pairs, median wall time without channels was 27.33 → 23.51 ms and with paint and mask history was 51.79 → 48.86 ms. Initial three-pair wall times were 19.81 → 25.75 and 46.39 → 44.12 ms. Growth itself took 2.05 → 2.17 and 12.81 → 12.69 ms in the longer run. The project, Undo and Redo checks passed. No change to the growth algorithm is claimed.

### Near the triangle limit

The capacity test places small four-cell Subtract dabs on the surface. This uses the general brush path. On 1,492,992 triangles across four Chromium pairs, median per-run p95 for application was 3.30 → 3.20 ms, nearby submission 10.20 → 10.25 ms and complete drain 10.25 → 10.70 ms. All 16 pixel probes per build changed on the first slice. Tracked peak memory remained 43.148 MiB.

Node ran six alternating pairs across three processes with 24 dabs per trial. The table gives medians of the per-trial statistics. The two additional processes ran under substantially higher host load than the first. Small-dab median application improved at each size, but each p95 got worse. The largest scene showed this trade-off even in the first two pairs, where application p95 rose from 1.53 to 1.81 ms. Recheck this tail under controlled load before making claims for Surface placement.

| Triangles | Application median | Application p95 | Nearby mesh p95 | Complete drain p95 |
| --- | ---: | ---: | ---: | ---: |
| 55,296 | 0.775 → 0.568 | 1.802 → 2.129 | 6.722 → 6.362 | 8.400 → 7.517 |
| 442,368 | 0.981 → 0.898 | 1.475 → 1.735 | 4.647 → 4.676 | 4.650 → 4.677 |
| 1,097,064 | 0.953 → 0.864 | 1.303 → 1.512 | 4.119 → 4.456 | 5.308 → 5.972 |
| 1,492,992 | 0.896 → 0.846 | 1.544 → 1.861 | 3.817 → 4.077 | 3.819 → 4.079 |

## Implementation and next target

- [Sparse Clay](../src/sparse-sdf.ts) computes capsule distance with a square root. If a conservative error interval could change Float32 rounding or reach zero, it evaluates the original scaled distance with `Math.hypot`. The fast path reuses existing scratch to mark unchanged samples. It reserves pages and history before publication and skips redundant reads. Dirty page generations coalesce within a run of writes, with the latest generation available whenever a reader asks for it.
- [Free-space erasing](../src/sdf.ts) still rejects an empty footprint before editing. The sparse volume skips absent and known positive page spans. Smooth retains the one-sample halo. [Open stroke history](../src/sparse-stroke-history.ts) uses smaller signed page keys and caches each row’s offset. Stored project addresses and formats are unchanged.
- The specialised capsule path still requires free placement, Add or Subtract, no Mirror and an empty mask. `?fastClay=0` selects the general brush calculation. The shared history and dirty generation changes remain active. Use the Git baseline for the complete comparison. Mesh budgets, stroke spacing, resolution and Fast Move settings remain unchanged.
- Additional comparisons checked 800 randomized operations with 1,573,667 changes and 80 field/history comparisons, plus 660 numerical and callback cases with 634,401 changes. See the [brush tests](../tests/broad-clay.test.mjs) and [history tests](../tests/broad-clay-history.test.mjs).

**Next measurement.** Split broad Add time between reading the field, distance evaluation, recording Undo and publishing changes on the headset. Also time stereo draw submission separately. Subtracting measured mesh time from each pose still leaves median CPU of 15.85, 10.15 and 11.60 ms on 0.10.3. Every short Add and 136 of 192 sustained poses exceed 11.11 ms even by that calculation. Changing the mesh budget alone is unlikely to reach 90 Hz. Check longer controller-driven strokes and release latency before drawing conclusions about sustained use.
