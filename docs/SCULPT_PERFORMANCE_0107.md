# Clay release latency and outstanding mesh work

29 December 2026 · local 0.10.6 → 0.10.7 · physical Quest 3 and desktop

**Release took 31% less time across 52 repeated trials on Quest 3.** Median release fell from 162.25 to 111.60 ms. With the time spent holding the brush included, those trials finished 23% sooner in total. Six longer strokes saved 26% on release and 2.2% overall. The brush still ran near 47 callbacks per second while held.

The clearest improvement was how quickly the mesh caught up. At the 95th percentile the oldest outstanding work fell from 365 to 255 ms during sustained sculpting. Several brush starts took longer, particularly the first Add and the repeated Subtract taps.

## Quest 3 results

The Quest opened one temporary copy of the December sculpture in each editor. The two layers contain 1,178,548 native triangles. Static draws use 1,178,545 triangles per eye across 548 chunks. Each version ran the same paths in the [0.10.6 protocol](SCULPT_PERFORMANCE_0106.md). All timings below are milliseconds and compare 0.10.6 → 0.10.7 within one immersive session.

Release starts on the first callback after the last brush input. It ends when the editor submits a draw with no outstanding mesh work. It includes committing the stroke and any waiting between callbacks. The full stroke starts at the first brush callback and includes release. Both measurements exclude file verification and Undo. The last draw is a submission time. The display can present the result later.

### Repeated contacts

After the main strokes, each editor ran 52 additional trials. Each trial applied one or four brush poses, finished the stroke, drained the queue and undid the edit. The build that ran first alternated each pair. The first 18 pairs interleaved Add and Subtract, the next 18 used Subtract alone and the last 16 used four poses. Values are medians except the paired win count.

| Trial | Pairs | Queued at release | Release callbacks | Release time | Reduction | Stroke through last draw | Faster releases |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Add tap | 12 | 37 → 37 | 11 → 7 | 172.40 → 115.40 | 33.1% | 202.70 → 145.55 | 12 |
| Subtract tap | 24 | 30 → 29 | 10 → 7 | 156.20 → 111.30 | 28.7% | 182.65 → 139.05 | 23 |
| Add × 4 | 8 | 37 → 37 | 9.5 → 7 | 155.10 → 120.30 | 22.4% | 257.05 → 224.25 | 8 |
| Subtract × 4 | 8 | 30 → 28 | 10 → 6 | 158.05 → 94.05 | 40.5% | 255.25 → 186.55 | 8 |

- **51 of 52 pairs** finished sooner both on release and end to end. The exception was Subtract pair 8, which took 126.1 → 134.7 ms on release and 150.7 → 161.8 ms overall. Across all pairs the median saving within a pair was 50.65 ms on release and 48.05 ms overall.
- Release p95 fell 186.3 → 139.3 ms. By workload in table order, release p95 was 188.9 → 160.2, 186.3 → 134.7, 185.3 → 139.3 and 178.9 → 110.4 ms. Nearest-rank p95 is the maximum at 8 or 12 trials.
- The earlier 0.10.6 session recorded Add and Subtract tap release medians of 173.75 and 161.25 ms. The current comparison uses the rerun of that version to reduce between-session variation.

### Where the time went

| Total over 52 trials per editor | 0.10.6 | 0.10.7 | Saved |
| --- | ---: | ---: | ---: |
| Commit stroke and history | 248.2 | 138.2 | 110.0 |
| Release callback work after commit | 5,014.1 | 3,531.6 | 1,482.5 |
| Between release callbacks | 3,180.9 | 2,157.7 | 1,023.2 |
| **Whole release** | **8,443.4** | **5,828.1** | **2,615.3** |
| Time while held | 2,550.4 | 2,636.8 | −86.4 |
| **Start to last draw** | **10,993.8** | **8,464.9** | **2,528.9** |

The callback work after commit includes mesh processing, overlays and draw submission. Separate final timer reads account for the sub-millisecond difference between the component sums and release totals. These timings compare the complete builds. They cannot isolate how much each code change saved.

The editor completed 1,723 → 1,679 outstanding updates in 513 → 356 release callbacks. Throughput rose from 3.36 to 4.72 chunks per callback, or 204 → 288 per elapsed second. Median callback CPU time rose slightly from 10.2 to 10.4 ms. Its p95 fell from 13.1 to 12.3 ms. Faster completion came primarily from using fewer callbacks.

### Main strokes

The headset ran Add, Subtract and an Add ellipse, then repeated the sequence with the build order reversed. Each pass used 24, 24 and 96 poses respectively. Queue and callback counts below sum both passes. Release and full stroke times are the medians of two trials per path.

| Path | Queued chunks | Release callbacks | Release, pass 1 | Release, pass 2 | Median release | Reduction | Full stroke |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Add | 68 → 68 | 16 → 12 | 139.4 → 101.6 | 127.5 → 93.2 | 133.45 → 97.40 | 27.0% | 716.90 → 671.70 |
| Subtract | 27 → 26 | 8 → 5 | 60.6 → 44.4 | 58.0 → 27.5 | 59.30 → 35.95 | 39.4% | 535.20 → 516.50 |
| Add ellipse | 36 → 37 | 10 → 8 | 77.4 → 68.1 | 77.8 → 63.5 | 77.60 → 65.80 | 15.2% | 2,097.15 → 2,085.95 |

All six pairs improved on release and end to end. Both editors had 131 queued chunks in aggregate, with some differences in which chunks remained on each pass. They took 34 → 25 callbacks to complete. Total release fell 540.7 → 398.3 ms, including commit at 76.2 → 51.5 ms, callback work after commit at 285.3 → 219.2 ms and gaps at 179.2 → 127.6 ms. Median CPU time per release callback rose 9.8 → 10.3 ms while p95 fell 17.3 → 16.5 ms. Whole strokes took 6,698.5 → 6,548.3 ms in total.

### Outstanding work while sculpting

Excluding the first four poses of each main stroke leaves 264 poses per build. The ellipse contributes 184 of those. Rates divide total publications by total outgoing callback time, including the last interval into release. Changed chunks compare ordered triangle positions and normals, including removals. Several edits can share a replacement. An empty queue contributes zero to the age measurement.

| Path | Updates/s | Changed chunks | Mesh time per pose | Oldest pending, median | Oldest pending, p95 | Nearest change, p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Add | 154.5 → 203.8 | 119 → 148 | 3.90 → 3.60 | 297.15 → 179.50 | 400.1 → 290.4 | 18.4 → 18.7 |
| Subtract | 184.4 → 240.0 | 117 → 146 | 3.95 → 3.40 | 205.75 → 106.90 | 308.3 → 213.1 | 14.7 → 14.1 |
| Add ellipse | 163.6 → 212.9 | 459 → 577 | 3.80 → 3.50 | 190.70 → 128.55 | 342.3 → 235.4 | 74.3 → 54.8 |
| **Pooled** | **165.0 → 215.2** | **695 → 871** | **3.80 → 3.50** | **198.40 → 133.05** | **365.2 → 254.6** | **56.0 → 37.1** |

After the first four poses, both publication rate and changed geometry rate improved in all six pass comparisons. In 5,533.6 → 5,497.2 ms the editor submitted 913 → 1,183 updates. Counting only changes to geometry gives 125.6 → 158.4 chunks per second, a 26.2% gain.

The nearest changed chunk overlapping the brush reached draw submission in the same callback on 229 → 239 of 264 poses. Its median latency changed little at 14.25 → 14.20 ms. Time to the last overlapping publication for a pose, including unchanged and combined requests, fell 202.75 → 140.00 ms at the median and 337.3 → 225.4 ms at p95. The maximum age of any pending chunk fell 423.0 → 321.9 ms.

### Where response did not improve

- Over all 288 held poses, recorded callback rate barely moved at 46.77 → 46.83 Hz. Median CPU through draw rose 14.1 → 14.2 ms and p95 rose 17.9 → 18.2 ms. CPU time exceeded the 11.11 ms display interval on 288 → 287 poses. Static callback rates were 84.31 → 86.39 Hz.
- The first Add after opening took 24.9 → 28.4 ms to apply. Median application over the opening four poses of the six main strokes rose 44.55 → 48.15 ms. Time to the fifth callback rose 100.55 → 107.25 ms.
- Repeated Add tap application was 14.60 → 14.45 ms at the median, with a slower maximum of 20.6 → 28.1 ms. Median Subtract tap application rose 10.25 → 11.95 ms, while p95 fell 19.0 → 18.2 ms. For four poses the Add application sum rose 40.10 → 43.95 ms. Subtract fell 35.50 → 32.40 ms. The field evaluation code was unchanged.
- Subtracting recorded mesh time from each sustained callback leaves a median of 9.9 → 10.5 ms. In 0.10.7, 79 of 264 such residuals already exceed the 11.11 ms target. Subtracting brush time as well leaves 3.6 → 4.0 ms at the median for setup, overlays, draw submission and instrumentation. These differences identify where to profile next. They are not predictions of a different rendering pipeline.

### Headset setup and output checks

The physical Quest 3 ran Quest Browser 158.0.0.43.14.1137530722 on Adreno 740. WebXR used 90 Hz stereo at 2688 × 1408, framebuffer scale 0.8 and foveation 1. The timed run spanned 70.6 seconds and 2,862 tracked callbacks, with no tracking or visibility loss. The 70 browser VrApi samples had a median of 49 application FPS across both versions and phases. This scripted comparison cannot establish controller feel or sustained thermal performance.

Both builds used radius 0.50, strength 0.8, hardness 0.6, free placement, Mirror off, an empty mask and one pose per callback with a fixed 1/90 s simulation step. No lattice expansion occurred. The build order for the main passes was 0.10.6, 0.10.7, 0.10.7, 0.10.6. Only these paths used the nearest-change probe.

- All 928 release callbacks reported exactly the reduction in pending count. Every queue reached zero. The 12 main saves and mesh digests matched both their paired version and the corresponding earlier 0.10.6 recording.
- As in the previous study, pooling the short strokes across both passes flags two different archives. Both editors retain 38 extra empty pages after undoing the first ellipse, adding 78,280 bytes to the shorter saves on pass 2. Populated fields and meshes match.
- Independent host replay verified the field, mesh, archive and Undo for 104 additional trials. All 20 sampled headset archives matched the replay, along with every pose’s revision delta and pending history estimate. The source file remained unchanged.

## Desktop and previous benchmarks

The six paired suites ran on Apple M5 Pro using Node 26.8.1 and Chromium 158.0.8127.18 with Metal. The Mac had other jobs running, particularly during the Subtract-first, capacity and extent follow-ups. The headset did its own computing and rendering. Treat the supplementary desktop timings as directional.

### First and repeated Add taps

Eight pairs of fresh Chromium pages opened the same sculpture, rendered it, then did eight isolated Add taps with a full release and Undo each time.

| Trial | Pairs | Median application | CPU through draw | Release callbacks | Median release | Start to last draw |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| First Add | 8 | 6.80 → 8.35 | 12.05 → 13.50 | 5 → 4 | 67.90 → 52.60 | 84.80 → 69.10 |
| Further Add taps | 56 | 2.70 → 2.70 | 5.60 → 5.10 | 4 → 3 | 51.70 → 37.20 | 68.40 → 53.95 |

All eight first taps finished release sooner, despite slower initial brush application. Of the following 56 releases, 46 were faster and two tied. Application p95 was 10.1 → 10.6 ms on first contact and 4.8 → 4.7 ms afterwards.

### Mixed brush sizes and long strokes

Four alternating pairs replayed all five paths at 640 × 480, one camera, near 60 callbacks/s. Opening application sums four brush poses per stroke. Mesh time and CPU p95 cover poses five onward. Queued chunks are measured after the last held draw. Times are milliseconds. Values are medians unless marked p95.

| Path | Opening apply | Mesh per pose | CPU p95 | Queued | Release callbacks | Release time |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Add 0.09 | 3.50 → 3.50 | 2.00 → 1.60 | 3.7 → 3.4 | 0 → 0 | 1 → 1 | 1.75 → 1.75 |
| Add 0.25 | 5.45 → 5.55 | 2.60 → 2.10 | 5.0 → 4.2 | 2.5 → 2 | 1 → 1 | 2.70 → 2.15 |
| Add 0.50 | 9.40 → 9.25 | 2.50 → 1.90 | 7.1 → 6.4 | 31 → 31 | 4 → 3 | 50.70 → 35.10 |
| Subtract 0.50 | 7.25 → 8.00 | 2.00 → 1.60 | 5.6 → 5.1 | 11 → 11 | 2 → 1 | 18.60 → 3.80 |
| Add 0.50 ellipse | 9.10 → 9.40 | 2.50 → 1.90 | 6.2 → 5.6 | 12 → 12 | 2.5 → 1 | 26.90 → 6.80 |

Release improved in all 12 broad pairs. The change from two callbacks to one can save a whole desktop frame. Whole-stroke median times for broad Add, Subtract and ellipse were 450.65 → 435.15, 418.60 → 403.75 and 1,627.10 → 1,606.75 ms. For broad Add the commit itself was slightly slower at 1.85 → 2.30 ms.

Four further pairs with the nearest-change probe also improved on all 12 broad releases. In the same order their release medians were 51.35 → 35.35, 18.60 → 3.95 and 35.30 → 6.85 ms. Nearest-change p95 across each held stroke was 7.0 → 7.1, 6.2 → 5.9 and 7.3 → 6.5 ms.

### Subtract-first and isolated CPU tests

- Four fresh page pairs replayed Subtract, Add and Subtract, each for 24 broad poses. Median release fell 36.75 → 19.35, 61.15 → 37.30 and 35.55 → 6.95 ms. All 12 releases finished sooner. Median application over the first four poses was 27.20 → 25.45, 16.15 → 16.25 and 12.45 → 12.75 ms.
- Those pages then ran 32 pairs of isolated Subtract taps. Median release fell 68.85 → 39.30 ms, with 30 faster releases. Median application for the first tap on each page rose 3.30 → 3.75 ms. For the 28 following taps it rose 4.55 → 6.00 ms. Application p95 stayed at 8.2 ms for the latter.
- In the 32-pair Node test after four warmups, single-contact thread CPU was 3.170 → 3.186 ms for Add and 2.704 → 2.635 ms for Subtract. The candidate won 14 and 15 pairs respectively. There is no consistent brush-only gain.
- In the separate 48-dab test at each radius, median application was 0.203 → 0.166 ms at 0.09, 0.664 → 0.612 ms at 0.25 and 3.397 → 3.391 ms at 0.50. With synchronous drain, the totals were 2.319 → 1.675, 6.004 → 4.521 and 19.129 → 14.913 ms.
- On two Node opens per build, median decode was 245 → 227 ms, construction and initial meshing 227 → 167 ms and re-encoding 236 → 231 ms. Both versions reproduced the original project bytes. Tracked memory stayed at 33,370,542 bytes.

### Extent, detail and capacity

Phase 8.3 and the compact fixture replayed 806 actions three times per editor. Each value is the median of three p95s in milliseconds. Application includes setup and growth up to release. The five-action p95 equals the maximum. All ten workloads retained the reference mesh digests, topology, archive sizes, dimensions, page counts and completed strokes.

| Workload | Actions | Application p95 | Complete edit p95 |
| --- | ---: | ---: | ---: |
| Compact 128 mm | 132 | 8.03 → 8.95 | 14.22 → 13.70 |
| Tube 100 mm | 15 | 7.38 → 12.65 | 21.57 → 24.63 |
| Tube 500 mm | 72 | 2.78 → 2.27 | 7.74 → 5.61 |
| Tube 1,000 mm | 143 | 3.10 → 3.00 | 9.94 → 6.95 |
| Branch 100 mm | 27 | 2.50 → 4.26 | 9.75 → 9.47 |
| Branch 500 mm | 134 | 2.47 → 2.96 | 7.03 → 7.42 |
| Branch 1,000 mm | 268 | 2.87 → 3.72 | 7.89 → 7.35 |
| Islands 100 mm | 5 | 4.07 → 4.19 | 13.57 → 14.50 |
| Islands 500 mm | 5 | 1.38 → 2.01 | 12.94 → 8.67 |
| Islands 1,000 mm | 5 | 1.53 → 2.24 | 7.40 → 5.57 |

- **Extent.** Application p95 fell in 2 of the ten workloads and complete edit p95 fell in 7. Complete edits were slower on the 100 mm tube, the 500 mm branch and the 100 mm islands. The island fixtures have only five actions each.
- **Detail.** The 24-gesture facial trace completed on each run. The median continuous p95 over three pairs was 3.302 → 2.623 ms at 64³, 3.180 → 2.745 ms at 128³ and 5.312 → 4.830 ms at 192³. The eight-pair follow-ups measured 3.746 → 3.101 ms at 128³ and 16.128 → 16.807 ms at 192³. The initial 192³ improvement reversed during the heavier Mac workload.
- **Growth.** Across eight extra 128³ pairs, median wall time was 32.87 → 32.39 ms without channels and 88.67 → 93.47 ms with paint and mask history. The initial three pairs measured 14.92 → 15.63 ms and 40.35 → 36.49 ms respectively.
- **Capacity.** On 1,492,992 triangles, the four-cell surface brush recorded slightly lower timings across four Chromium pairs. Median application p95 was 3.10 → 2.70 ms, nearby submission 8.95 → 7.85 ms, final drain 9.00 → 7.95 ms and pixel feedback 7.10 → 6.80 ms. All 16 pixel probes per build changed in the first slice. Peak tracked memory stayed at 43.148 MiB. The six Node pairs at that size gave application p95 of 1.71 → 1.60 ms and nearby mesh p95 of 4.14 → 3.56 ms.
- **Empty erase.** On an empty 128³ volume the median batch average for Subtract was 0.343 → 0.365 ms over eight batches of 100 after warmup. Neither build allocated scratch or pages.

## Changes and validation

1. [Sparse Undo history](../src/sparse-stroke-history.ts) counts runs and changed bounds in eight-sample rows, then fills the exact-size arrays directly. It retains the signed page order, row breaks, restored samples, signed-zero comparison and the original flat versus run storage rule. It needs no new scratch buffer.
2. [Indexed extraction](../src/mesh-extraction.ts) visits crossing cells in their original order. It reuses shared intersections by direct offsets on two planes and keeps the output index with each vertex. Generic and indexed paths share case classification and triangle winding. [Chunk publication](../src/mesh.ts) calculates both the picking box and render sphere from the same Float32 positions, avoiding a repeated bounds scan.
3. The [release scheduler](../src/independent-layers.ts) lets an indexed sparse queue with at most 12 chunks use the remaining caller budget once its oldest chunk has waited at least 16 ms. This may be the first release callback if the work is already old. Previously six waiting chunks could process at most five. The cutoff is still cooperative. The first chunk makes progress at zero headroom and a running chunk may overrun its slice. Fresh, dense, worker, local reuse and resumable paths retain their prior limits. The 3 ms held Clay budget, resolution, spacing, Undo limits and file format are unchanged.

The [history tests](../tests/broad-clay-history.test.mjs) cover clipped pages, signed zero, restored values, growth and run boundaries. [Extraction tests](../tests/contiguous-mesh-cells.test.mjs) and [bounds checks](../tests/indexed-live-mesh.test.mjs) compare shared vertices, positions, normals and published bounds. [Budget tests](../tests/sculpt-capacity.test.mjs) exercise fresh and aged queues, headroom and zero-budget progress. One [XR re-entry test](../tests/xr-free-clay.test.mjs) assumed some work would always remain on a fast host. It now uses a real one-chunk slice to guarantee that the next press is tested while work is pending.

A separate replay on the December file left 40 chunks queued after Add and 44 after an overlapping Subtract. The two builds agreed at 11 checks of saved archives, populated fields and packed history, plus five fully drained mesh checks. These included cancellation, Undo/Redo before completion, cached Undo superseded by Redo and a refused edit under memory pressure. After undoing all changes, both builds retained 17 extra empty pages and restored the original 4,342 populated pages and 1,097,709-triangle active mesh.

The six suites also checked six signed brush placements with 7,495,357 record and replay events, 800 randomized cases and 660 numerical dabs. The source for 0.10.6 was the exact measured build (`9e009f380494`). The candidate (`529ce9d60c51`) includes the previous void-return lint adjustment. Isolated builds excluded concurrent Connector and desktop development in the shared tree. The candidate passed 63 quick tests and 241 focused tests. The full `npm run check` completed formatting, lint, strict TypeScript, the production build and 2,442 tests across 220 files with zero failures and zero skips. Biome reported 877 warnings. The build reported dependency annotation and large-chunk warnings. Production Chromium checks passed for sparse persistence, graphics recovery, touch sculpting, Move, mirrored Move, Undo/Redo and Cut All.

## Next work

The next target is the time spent **while the brush is held**. Separate application, overlay updates and draw submission for the first Add and repeated Subtract. Then test whether drawing the same changed geometry with fewer submissions improves cadence. Keep the nearest-change and full-drain measurements together. Repeat on independent headset sessions to check the tail of the distribution, especially on first contact.
