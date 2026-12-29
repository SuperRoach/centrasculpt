# First-use Clay computation and row publication on Quest 3

29 December 2026 · local Pliant 0.10.9 → 0.10.10 · December Quest sculpture

**Eight of nine main strokes used less CPU over the first four callbacks.** Together, those starts fell from 649.1 to 612.3 ms, a 5.7% saving. Computing the new field values got faster in every pair. Publishing the rows still took longer on the first Add in both fresh sessions. The first-contact hitch remains visible in the timings.

## Quest 3 results

The [previous editor](SCULPT_PERFORMANCE_0109.md) ran again alongside 0.10.10 on separate in-memory copies of the original 10,344,150-byte December project. Quest Browser used immersive WebXR at 90 Hz with a 2,688 × 1,408 stereo framebuffer and Adreno 740. The main session logged 2,676 tracked frames in 61.47 seconds. A new browser page tested the opposite build order over 492 tracked frames. Neither lost tracking or visibility during the comparison.

Each pass included 24 Add poses, 24 Subtract poses and a 96-pose Add ellipse at radius 0.50. The main session ran two passes per editor, reversing build order between them, with 52 extra paired strokes afterwards. The separate confirmation session ran one pass per editor. There are nine paired main strokes, including **two** fresh Add pairs. All times below are milliseconds, always 0.10.9 → 0.10.10.

### The first press on a fresh sculpture

| First Add after static rendering | 0.10.9 ran first | 0.10.10 ran first |
| --- | ---: | ---: |
| Read field samples | 0.5 → 0.6 | 0.5 → 0.5 |
| Compute new field values | **7.4 → 4.7** | **6.3 → 4.1** |
| Find and reserve Undo pages | 3.4 → 3.2 | 2.9 → 2.7 |
| Prepare writable pages | 1.1 → 0.8 | 0.7 → 0.7 |
| Record, invalidate and publish rows | **9.6 → 11.5** | **9.1 → 11.9** |
| Brush application including entry and exit | 25.8 → 24.4 | 21.7 → 20.6 |
| Generate live mesh | 4.1 → 5.1 | 3.4 → 3.3 |
| **Entire callback through draw submission** | **35.4 → 35.2** | **31.1 → 29.7** |
| Interval to the next callback | 44.8 → 44.4 | 37.5 → 35.5 |
| CPU through the first four callbacks | 99.2 → 93.9 | 87.5 → 81.0 |
| Elapsed time until callback five | 126.3 → 120.5 | 111.2 → 103.8 |

The field calculation fell 36% and 35% on the two first presses. The time spent publishing rows rose 1.9 and 2.8 ms, offsetting much of the improvement. Both builds published one chunk and requested 63,024 bytes of WebGL buffer updates in six calls. Each kept 170 Undo pages in three backing buffers, with the same 1,273,928-byte pending history estimate and 524,288 bytes of scratch. Each visited 42 unique chunks and retained 37 meshes totalling 1,707,480 bytes for Undo.

The full first callback improved by just 0.2 and 1.4 ms. Two pairs cannot establish a reliable first-press gain. Even 29.7 ms is well above the 11.11 ms CPU budget at 90 Hz. The earlier 0.10.9 study recorded 39.2 and 28.5 ms on separate pages. The comparisons here use the new, matched baseline.

### First four callbacks

| Median of per-stroke sums | Main session, six pairs | Reversed session, three pairs |
| --- | ---: | ---: |
| Field computation | 14.10 → 12.55 | 15.40 → 12.90 |
| Row publication | 17.00 → 15.85 | 15.50 → 17.10 |
| Brush application | 39.30 → 37.60 | 42.50 → 39.00 |
| Whole callback CPU | 67.45 → 64.50 | 69.70 → 67.30 |
| Elapsed intervals | 88.50 → 88.25 | 92.90 → 88.80 |

All nine paired four-callback starts improved for both field computation and whole brush application. Total field computation across these starts fell 143.6 → 118.1 ms. Total row publication rose 143.1 → 144.7 ms. The full callback sum improved in five of six primary pairs and all three reverse pairs. One ellipse start took 0.8 ms longer. These starts follow the same paths on the same project, so they are not nine independent fresh loads.

### Held strokes and release

| Main session | 0.10.9 | 0.10.10 |
| --- | ---: | ---: |
| Held callbacks per second | 57.03 | 57.11 |
| Held CPU median / p95 | 11.40 / 14.7 | 11.45 / 14.5 |
| Callbacks above 11.11 ms | 170 / 288 | 173 / 288 |
| Poses with changed geometry submitted in brush range | 287 / 288 | 288 / 288 |
| Changed chunks per second after pose four | 187.1 | 196.4 |
| Oldest queued work, maximum | 337.6 | 259.6 |
| Total held intervals | 5,049.9 | 5,043.3 |
| Total release time through final draw | 340.3 | 345.5 |
| **Time through the last draw** | **5,390.2** | **5,388.8** |

The six main strokes were effectively tied overall. The candidate submitted 962 changed chunks while held, up from 918. Measured buffer updates through release rose 45.52 → 48.77 MB. Short Add release fell 89.95 → 84.25 ms at the median. Short Subtract rose 35.45 → 35.75 ms and the ellipse rose 44.75 → 52.75 ms. The shorter reverse session improved from 55.97 to 57.76 callbacks/s, finishing 94.6 ms sooner through release with 100 → 86 of 144 callbacks over budget.

The first four callbacks are included in held time. An interval includes the wait for the next callback. Release begins on the commit callback and ends after the last draw with no work queued. The coverage count uses submitted changes to geometry or normals within one brush radius. A change can include earlier dabs. Both editors skip some repeat queue calls, which makes the old per-dab nearest measurement incomplete while moving. No test measured display latency, GPU execution or controller feel.

### Repeated contacts

The 52 additional pairs use only the first pose for the start timings, including four-pose trials. Percentiles use nearest rank. Small groups make p95 sensitive to a single outlier.

| Stroke | Pairs | First brush median | First CPU median | First CPU p95 | Release median |
| --- | ---: | ---: | ---: | ---: | ---: |
| Add tap | 12 | 10.95 → 12.75 | 18.10 → 19.95 | 24.1 → 26.2 | 110.65 → 101.70 |
| Subtract tap | 24 | 8.25 → 8.40 | 15.75 → 16.05 | 22.6 → 21.1 | 99.05 → 93.70 |
| Add × 4 | 8 | 9.35 → 10.70 | 16.80 → 18.60 | 22.5 → 25.4 | 99.30 → 95.45 |
| Subtract × 4 | 8 | 10.25 → 9.60 | 17.55 → 17.80 | 22.3 → 27.3 | 97.40 → 85.45 |

Across the 52 starts, median row publication rose 4.15 → 4.40 ms. Median first callback rose 16.65 → 17.20 ms and p95 rose 22.8 → 25.4 ms. Through release, 38 of the 52 pairs finished sooner. Total elapsed time fell 7,434.5 → 7,068.4 ms. The 398.3 ms release saving outweighed 32.2 ms of extra held time. The release policy did not change, so this result should be checked again before attributing it to the brush changes.

## Implementation and controls

The [sparse volume](../src/sparse-sdf.ts) uses a single row loop to evaluate the first sphere and the swept capsules that follow. The common calculation avoids a call per sample. Ambiguous Float32 rounding still uses the original exact distance calculation. For broad strokes the writer temporarily reuses already detached writable pages across adjoining rows in one page band. Each span records originals before writing. Ordinary listeners retain per-sample ordering. Memory admission, renderer settings, mesh scheduling, brush strength and resolution are unchanged.

The two benchmark bundles took seven clock readings around each brush application. The product contains no added profiling calls or synthetic warmup strokes. Publication includes history recording, mesh invalidation and field writes. Mesh extraction and draw submission are separate.

The pilot also changed sample reads. Two Quest sessions showed higher first-read costs. A 36-page Chromium test compared 0.10.9, the pilot and the same pilot with only the earlier reads restored. Median fresh read time was 0.20, 0.40 and 0.15 ms respectively. At 0.1 ms precision, restoring the earlier reads made the first brush application faster in nine of 12 pairs, slower in two and tied in one. The final version restores those reads. All six host suites and both Quest recordings were repeated on the final source. The pilot launch page displayed the previous comparison's version numbers in its heading. Its running labels and source fingerprints were correct. The final launch page used the corrected heading.

A second 36-page Chromium control held the field loop constant and tested the old writer directly. Across 12 balanced blocks, median first-row publication was 3.05 ms for 0.10.9, 3.75 ms for the final candidate and 3.05 ms for the field loop with the original writer. The original writer was faster than the new one on 11 of 12 first presses. First callback medians were 12.95, 14.00 and 12.80 ms respectively. Through four callbacks the medians were 37.75, 37.25 and 36.25 ms. All three variants produced the same project and mesh hashes. This control ran on the Mac only. It supports testing the original writer with the new computation on the headset.

## Previous desktop benchmarks

All six suites ran on the Mac with Node 26.8.1 and Chromium 158. All timing sessions used the same measured sources. The final fresh-contact suite ran ahead of the other host jobs. Parts of the other suites overlapped local browser, build and verification work. Machine load varied. Small differences and high percentiles merit caution.

### Contact and order

| One-view WebGL | Pairs | Apply median | CPU median | CPU p95 |
| --- | ---: | ---: | ---: | ---: |
| Fresh Add | 8 | 8.20 → 8.10 | 13.30 → 13.15 | 15.1 → 15.8 |
| Further Add after Undo | 56 | 2.65 → 2.20 | 5.25 → 4.60 | 8.5 → 9.7 |
| Fresh Subtract | 4 | 7.95 → 7.95 | 13.10 → 12.95 | 14.0 → 13.7 |
| Subtract after Add | 4 | 4.60 → 4.35 | 8.75 → 8.95 | 9.5 → 9.6 |
| Further warmed Subtract | 28 | 4.25 → 4.10 | 8.50 → 8.25 | 9.5 → 9.4 |

The existing 32-pair host application test reduced median thread CPU from 3.47 to 2.93 ms for Add and 3.02 to 2.63 ms for Subtract, winning 29 and 28 pairs respectively.

A separate Node experiment used the same 428-page decoded footprint with fresh sparse field and history modules for each pair. It measured field computation separately from uninstrumented brush calls with sparse history and no mesh invalidation. Field-only first Add fell 2.78 → 2.23 ms and Subtract 2.63 → 2.00 ms, improving in 13 of 13 pairs for each. First whole-brush CPU fell 7.66 → 6.98 ms for Add and 7.29 → 6.67 ms for Subtract. Summing the first four gave 21.16 → 18.92 ms and 19.71 → 17.83 ms. These trials exclude drawing and mesh invalidation, two sources of variation in the full editor.

### Moving strokes

Four alternating pairs ran each WebGL path. The geometry trace reran them separately. In a flat Chromium rehearsal of the exact headset driver, held median CPU moved from 4.0 to 4.1 ms.

| Path | Apply median | CPU median / p95 | Release median |
| --- | ---: | ---: | ---: |
| 0.09 Add | 0.3 → 0.3 | 2.4 / 3.4 → 2.5 / 3.2 | 1.50 → 1.55 |
| 0.25 Add | 0.6 → 0.6 | 3.35 / 4.4 → 3.5 / 4.6 | 1.80 → 2.05 |
| 0.50 Add | 2.0 → 1.9 | 4.65 / 5.9 → 4.65 / 5.5 | 35.20 → 35.45 |
| 0.50 Subtract | 1.4 → 1.3 | 3.7 / 5.2 → 3.8 / 4.9 | 3.70 → 3.85 |
| 0.50 Add ellipse | 1.6 → 1.5 | 4.2 / 5.4 → 4.2 / 5.4 | 11.80 → 11.90 |

### Capacity, growth and spatial extent

- The 1,492,992-triangle browser test gave nearby-update p95 of 7.30 → 7.80 ms and application p95 of 2.55 → 2.80 ms. Tracked peak memory held at 43.15 MiB. Across six Node pairs, nearby-update p95 was 4.34 → 3.94 ms and application p95 was 1.70 → 1.74 ms.
- For 48 restored broad Add dabs per build on the December project, median Node application improved 3.79 → 3.42 ms. Full edit median improved 19.40 → 18.51 ms and p95 improved 31.71 → 27.64 ms. The smaller radii were mixed.
- Continuous p95 for the face fixture was 3.10 → 3.19 ms at 64³, 3.48 → 3.55 ms at 128³ and 5.77 → 5.30 ms at 192³. Eight further 128³ and 192³ pairs gave 3.53 → 3.64 and 6.57 → 6.43 ms respectively. Eight sparse growth pairs gave 17.83 → 16.93 ms on plain geometry and 50.25 → 47.02 ms with paint and mask history. Empty Subtract averaged 0.294 → 0.298 ms at the median across warmed batches.

Across three 806-edit persistence runs per build, median application p95 improved in seven of ten cases. Complete edit p95 improved in five. Each island case has just five edits per run.

| Shape and span | Edits | Apply p95 | Complete edit p95 |
| --- | ---: | ---: | ---: |
| Compact 128 mm | 132 | 4.53 → 4.79 | 7.67 → 8.15 |
| Tube 100 mm | 15 | 4.96 → 4.13 | 15.37 → 13.50 |
| Tube 500 mm | 72 | 1.72 → 1.47 | 4.45 → 4.19 |
| Tube 1,000 mm | 143 | 2.01 → 1.82 | 4.63 → 4.48 |
| Branch 100 mm | 27 | 2.62 → 2.09 | 5.19 → 5.97 |
| Branch 500 mm | 134 | 1.60 → 1.38 | 4.64 → 3.83 |
| Branch 1,000 mm | 268 | 2.27 → 2.43 | 4.52 → 5.22 |
| Islands 100 mm | 5 | 5.36 → 6.01 | 13.43 → 14.74 |
| Islands 500 mm | 5 | 3.32 → 1.13 | 5.11 → 3.17 |
| Islands 1,000 mm | 5 | 0.94 → 0.94 | 2.78 → 3.64 |

## Correctness and scope

- The 12 primary and six reversed main strokes matched the corresponding native saves, active geometry and triangle counts. The two pooled warnings on short strokes are explained by the same 38 extra all-default pages after undoing the ellipse in both builds. Populated fields and same-pass archives matched. The original sculpture checksum did not change.
- All 104 additional strokes and Undo matched independent replay, including 20 sampled headset saves. Release accounting passed on 776 primary and 26 reversed callbacks. The overlapping-stroke test checked 11 project and history states and five drained meshes, including cancellation, rejection and Undo/Redo.
- [Regression tests](../tests/broad-clay.test.mjs) cover clipped signed coordinates, packed, raw and implicit samples, scratch bounds, page detachment, field generations and listener order. The previous 800 parity cases, 660 differential cases, six packed-page checks and 728 additional four-pose CPU comparisons passed.
- The isolated final editor passed 63 quick and 371 focused tests plus all 2,453 tests in 220 files through `npm run check`. Formatting, lint, strict TypeScript and production build passed with 877 Biome warnings and existing build warnings. Chromium passed touch, persistence, graphics recovery, ordinary and mirrored Move, Undo/Redo and Cut All. Strict TypeScript and 83 focused tests also passed in the working checkout alongside separate Connector and desktop edits.

## Release decision

The [three-build Quest comparison](SCULPT_PERFORMANCE_01011.md) completed the field-only control. Restoring the earlier writer helped repeated presses but did not reliably shorten first contact. Pliant 0.10.10 keeps the shared computation loop and page reuse. The 0.10.11 control remains experimental. Future measurements should separate recording Undo values, invalidating mesh chunks and copying the changed samples.
