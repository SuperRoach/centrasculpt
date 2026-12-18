# Phase 11.9 · Sculpt capacity

19 December 2026, Melbourne. Baseline `5bf9856`, branch `codex/phase-11-9-sculpt-capacity`. All inputs were generated in this checkout. No headset or original project was used.

## What changes for sculptors

- Keep the 64³ blockout and refine-a-copy workflow. The existing defaults are indexed chunks, compact Move and fast sparse growth. All three original opt-outs still work. The 1,500,000 aggregate native triangle cap, 256 MiB working guard and page limits stay in place. Only files with adaptive edits use the new v27 encoding.
- **Fast**, **Standard** and **High** default to **Auto** for GLB and STL. Each export uses the smallest of the existing 256, 384 and 768 MiB budgets that covers its estimated work. To enforce a fixed cap, use **Advanced settings → Export memory**. The fixed choice stays in effect across quality changes until you return to Auto. Leave experimental reduction off to keep the full surface.
- With **Cache the latest sculpt Undo** enabled, a small sparse brush stroke now reserves only the chunks it can change. The optional acceleration can be discarded under pressure. The actual Undo action remains available. Broad strokes also use less space while held and after release.
- Near an axis or sample limit, Add tries growth without a spare block if the usual plan is too large. It still needs the entire stroke, spacing, grid alignment and sampling halo. One regression grows 1,137 × 65 × 65 to 1,153 × 65 × 65 at 1 mm. The next out-of-range edit fails while preserving Redo.
- The desktop warning gives estimated free MiB, axis samples before block alignment, page or sample headroom, or the mesh count against the project limit. Idle XR uses the same priority and short advice. The last 15% triggers a warning. Memory takes priority. Save before adding detail near the triangle limit. Hidden source layers count. A new layer can help an axis limit, but it shares the project triangle budget. If saving fails after adding geometry, Undo and save a copy.
- The count is advisory. It sums published layer meshes, which can lag current edits, include analytic display geometry or differ from native sign counting on degenerate cells. Native validation still decides save/open admission. There is no full-volume recount on every dab. A large individual stroke can cross the threshold before a warning appears.

## Isolated browser follow-up

The earlier browser results mixed renderer cost, queue scheduling and concurrent host load. **The previous 135.5 → 151.2 ms brush-to-pixel regression did not repeat in quiet baseline comparisons.** A four-chunk release could still take three callbacks. The change below targets that delay. The earlier Node and browser tables farther down describe the initial implementation.

### What was measured

I ran the same 1,492,992-triangle, 1,026-draw fixture in headless Chromium 158.0.8127.18 at 864 × 540. The default Playwright shell reported ANGLE SwiftShader, a CPU renderer. Full Chromium (`--full-chromium`) reported ANGLE Metal on the Apple M5 Pro. The script records the actual WebGL renderer on each run. A browser executable alone does not establish acceleration.

Each recording alternates four baseline/candidate pairs, reversing order on even pairs. Each side has four fresh contexts, 48 release dabs and 16 separate front-surface probes. The benchmark holds the mesh request at 3 ms and waits for drain before the next stroke. Each timed render must submit the entire mesh. Every pixel probe first checks two unchanged draws for stability. Its clock starts at brush input and stops on the first changed 96 × 96 centre readback. The timed second unchanged draw gives a control for renderer and synchronisation cost. The probe still excludes presentation and scanout. All reported pixel probes changed on slice one, and paired painted canvas hashes agreed. No headset measurements or mobile extrapolations.

### Diagnosis and change

With the original script and the host 84% idle before the run, SwiftShader median brush-to-pixel time was 121.90 → 120.60 ms. Queue age was 124.10 → 125.45 ms. Adding instrumentation showed that an unchanged SwiftShader frame alone took about 115 ms. Across the next four pairs, both builds had 15 additional callbacks, yet their median run p95 queue ages were 136.30 → 179.30 ms. Pooling individual service samples instead gave 125.50 → 120.30 ms. With fewer than 20 callbacks the nearest-rank p95 is the maximum. A single cold stroke can move it by a full frame.

On Metal before the fix, median run p95 queue age was 30.50 → 31.15 ms, and visible latency was 8.80 → 7.90 ms. All four runs per build took three callbacks for the first release. The 2 ms limit for a queue younger than 16 ms could apply again on the next callback, leaving a single chunk to wait one more frame. The trace records input, initial and remaining chunk counts, oldest age, time between callbacks, extraction plus publication, draw submission and time before the pixel draw.

**Fix.** A fresh sparse foreground queue that fits the existing batch size (up to five chunks) can use up to the existing 3 ms Clay budget within caller headroom. Larger fresh queues, dense layers, background and resumable modes keep the 2 ms cap. The depth cap, FIFO age, held-brush path and older queue budgets are unchanged. One indivisible chunk can still overrun the request. The regression covers zero and reduced headroom, coalesced age, the larger backlog cap and the 16 ms boundary.

### Paired results

Times in ms. Queue, near submission and drain are medians of four per-context p95s. Extra callbacks count service passes after the first for each of the 48 dabs on that side. Pixel and static control are medians over 16 readbacks each. Near submission on the centre island can be occluded. Only the separate front-surface probe checks visible change.

| Reference → final build | Queue | Extra callbacks | Near submission | Drain | Pixels | Static control |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Metal, `5bf9856` | 31.05 → 14.45 | 14 → 4 | 9.15 → 8.75 | 37.40 → 20.10 | 9.15 → 7.90 | 5.10 → 5.10 |
| SwiftShader, `5bf9856` | 124.80 → 123.25 | 14 → 5 | 8.80 → 8.50 | 135.25 → 128.60 | 121.65 → 120.05 | 117.90 → 117.30 |
| Metal, pre-fix Phase 11.9 | 30.70 → 14.25 | 26 → 4 | 7.90 → 9.00 | 36.00 → 20.05 | 8.20 → 7.40 | 5.15 → 5.10 |
| SwiftShader, pre-fix Phase 11.9 | 121.85 → 123.85 | 13 → 4 | 7.65 → 9.10 | 128.80 → 130.05 | 119.65 → 119.35 | 117.15 → 117.15 |

The Metal improvement held in both orders against both references. All four candidate contexts in each comparison used two callbacks for the cold dab and one for each subsequent dab. The tradeoff against the pre-fix build was 1.10 ms more at p95 before nearby submission. Full drain p95 improved by 15.95 ms. No Metal callback gap exceeded 33.4 ms. An earlier direct run showed the same queue improvement (31.15 → 14.00 ms) and a larger submission cost (8.10 → 10.00 ms). It had one candidate CPU slice above 11.11 ms. In that run the median time to changed pixels and the unchanged redraw both increased by 0.35 ms. The two direct runs do not establish a consistent change in pixel latency from scheduling alone.

SwiftShader still waits for a roughly 117 ms redraw on every spill. All callback gaps exceeded 33.4 ms. In the direct comparison there were nine fewer extra callbacks, but median run p95 queue age rose 2.00 ms. One candidate pixel probe reached 173.90 ms in a pair with reduced CPU headroom. These results do not support a software frame-rate claim. The four-chunk synthetic replay also cannot predict sustained controller input, complex material shading, thermals or headset performance.

**Isolation and raw reports.** The Mac was on AC. The primary comparisons above ran serially with no concurrent checks in this checkout. The original host-wide check found no active test suites. The final script samples host CPU idle time immediately before and after every context. Samples for both Metal comparisons were 75–93% idle. SwiftShader samples were 85–92% idle against Git and 64–94% idle against the pre-fix build. Sampling leaves periods of unknown load inside the replay. An unrelated native build occupied all CPU cores during an earlier direct SwiftShader run (`web-1797612626067.json`). It was excluded in full, including its later, quieter pairs.

Reports in `work/phase-11-9` have the following IDs. The original replay, first SwiftShader trace and pre-fix Metal trace are `web-1797612280262.json`, `web-1797612366058.json` and `web-1797612423171.json`. The first post-fix Metal and SwiftShader pairs against Git (`web-1797612505247.json`, `web-1797612532728.json`) measured 30.35 → 14.45 and 124.65 → 124.50 ms queue p95 respectively. The first direct Metal result is `web-1797612597694.json`. The final table uses the repeat recordings with per-context idle samples. In table order these are `web-1797613114838.json`, `web-1797613161193.json`, `web-1797613081522.json` and `web-1797613020959.json`.

Browser tracked peak over the twelve strokes remained 70.02 → 43.15 MiB compared with `5bf9856`. The mesh remained 26.99 MiB. Undo cache peaked at 26.99 → 0.13 MiB and retained voxel history was 38,016 → 33,720 bytes. The direct comparison checks exact parity of mesh bytes, cache, peak, pending and retained history, scratch and halo against the previous Phase 11.9 build.

## Engine decisions

[Phase 9](PHASE_9_CLOSURE.md) established signed sparse clay. Keep [exact packed masters](PHASE_10_2_EXACT_MASTERS.md), the separate [paging trial](PHASE_10_1_SPARSE_PAGING.md) and the [indexed corner ordering](PHASE_10_3_10_4_INDEXED_LIVE_MESH.md). [Worker meshing](PHASE_10_5_BACKGROUND_MESHING.md), [contiguous reads](PHASE_10_6_HARDWARE_PERFORMANCE.md), [resumable slabs](PHASE_11_3_SPARSE_RESPONSIVENESS.md), [row reuse and XR batching](VR_MOVE_AND_CLAY_DETAIL.md) have mixed frame or memory results. Their defaults are unchanged. See [the current switches](VR_FACE_PERFORMANCE.md#quest-sculpting-switches).

**History.** The sparse open stroke uses absolute 8³ page addresses. It records the first and last Float32 values and uses NaN only as a private unwritten marker. The field accepts finite samples. The existing read-only dab pass identifies all needed history pages before publication. Reserve 4,096 bytes of values and an estimated 384 bytes of overhead per page, plus 12 bytes per changed sample for worst-case compaction. Tiny scattered edits can cost more than the prior 160-byte per-sample estimate. Pressure tests cover both cache eviction and a refusal with the partial stroke unchanged, followed by cancellation, Redo and worker recovery.

On release, store two Float32 values per change plus either a Uint32 index or an X-run start and exclusive value end per run, whichever requires fewer words. Runs never cross rows. Signed growth rebinds the open page coordinates without copying entries. Replay translates completed starts from the original strides. Boundary checks inspect moving faces, including history, packed pages and explicit positive distances. The history soft byte and action limits remain intact. Dense actions and sorted stamp/Move patches retain their original representation.

**Geometry.** Capture a sparse Undo chunk on its first brush invalidation. Remember initially empty IDs too, so an intermediate mesh cannot become its own Undo target. A pending source queue skips capture. Growth, cancellation, subsequent edits, disposal and disabling the cache retire it. A pressure probe at a 1,434,068-byte working guard found a 264,384-byte optional cache could block +X growth. Release it before staging. The pressure regression exercises this exact allowance. Missing chunks follow normal extraction. The cache charge is a reservation and includes references that can still alias the display. Its reduction is not an equivalent drop in process RSS. Dense snapshot admission remains all-or-nothing.

Stable chunk membership allows refitting the changed picking tree branches even without batching. Insertions, removals and failed refits still rebuild the index. Mesher accounting now subtracts only the bytes actually charged at publication or adoption. Previously, overlay attributes attached later could make the owned-byte total drift down after replacements.

Sparse chunks with no possible paint contribution in the trilinear stencil can share immutable base-colour Float32 storage within a refresh. Each chunk has its own attribute and GPU buffer. A repaint detaches before writing. A missing bounding box, nonzero channel default or any possibly contributing channel page uses normal sampling. The reported CPU paint payload counts distinct backing buffers. Admission continues to reserve logical colour capacity for later writes. This does not reduce GPU allocation or draw calls.

## How the measurements were made

Apple M5 Pro, arm64, Node 26.8.1, headless Chromium 158.0.8127.18. One power sample during verification showed AC charging at 58%. The system reported no recorded thermal or performance warning. Frequency and thermal equivalence were not measured. Other work ran on this host. One-minute load averages rose from about 3 early in baseline testing to over 200 during verification. Timing comparisons are descriptive, especially tails. The 64 MiB cap is a constrained **desktop simulation** of editor admission. It is not a measurement of a mobile device or headset.

The new paired script uses compiled baseline modules archived before editing and current modules. It uses 64-sample sphere tiles, centres at 31.5 per tile axis, with implicit exterior beyond four samples. Grids 64³, 128³ and 192³ have 1, 8 and 27 islands. Radius is 22.1976318359375 samples except the 1,097,064 case at 19. Each Node trial starts from the same archive for its fixture. There are two alternating pairs per size, 24 small Subtract strokes per run, four-sample radius, deferred release and a 3 ms mesh service request per slice. The next stroke waits for drain. This is a bounded stress fixture, not a human face or continuous input trace.

Node verifies SHA-256 of native bytes and ordered position, normal, index and available overlay arrays after the stroke sequence, after Undo, again after Redo and after painting and masking. Reopening and re-encoding must match byte-for-byte. All 16 runs matched within fixture. The primary measurements below come from `work/phase-11-9/node-1797611576739.json`, run after the full suite, with load averages of 16.6–23.3. The earlier `node-1797610352336.json` also matched in all 16 runs.

### Retained memory

MiB, baseline → candidate. Live shape is unchanged. Cache is the maximum reserved latest Undo mesh during the 24 dabs. Tracked is the maximum sampled after draining each stroke, before painting. Overlay is the median distinct CPU paint and mask payload after one local stroke of each kind. Buffer sharing depends on how many chunks fit in each refresh. Tracked and overlay columns are separate.

| Triangles | Chunks | Guard | Live mesh | Cache | Tracked | Overlay |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 55,296 | 38 | 256 | 1.00 | 1.00 → 0.13 | 2.70 → 1.82 | 0.37 → 0.09 |
| 442,368 | 304 | 256 | 8.00 | 8.00 → 0.13 | 20.84 → 12.96 | 2.76 → 0.17 |
| 1,097,064 | 864 | 64 | 19.84 | 19.84 → 0.25 | 49.05 → 29.45 | 6.81 → 0.38 |
| 1,492,992 | 1,026 | 256 | 26.99 | 26.99 → 0.13 | 70.05 → 43.18 | 9.25 → 0.21 |

At 1,492,992 triangles paint plus mask processing through a complete refresh took 264.0 → 17.7 ms (median). This deliberately drains all pending overlays. The normal frame loop budgets this work. Small-stroke retained voxel history was 76,032 → 67,416 bytes. Brush scratch remained 4,096 bytes plus the 37,044-byte mesher halo. JS extraction temporaries, GC and driver memory are outside these payloads.

### Brush response

Median of the two per-run p95s in ms. Near measures input through a nonempty publication intersecting the brush AABB. Queue is the oldest dirty age before service. Slice includes input, release and mesh work when applicable. Long counts aggregate CPU slices above 11.11 ms. No GPU, waiting between callbacks or compositor is modelled here.

| Triangles | Near | Publication alone | Queue | Slice | Drain from input | Long / total |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 55,296 | 4.67 → 3.83 | 0.07 → 0.03 | 4.29 → 3.87 | 3.91 → 3.52 | 6.77 → 5.48 | 0/88 → 0/85 |
| 442,368 | 4.70 → 4.01 | 0.87 → 0.04 | 4.37 → 3.04 | 4.43 → 4.01 | 6.62 → 4.65 | 0/87 → 0/73 |
| 1,097,064 | 6.12 → 3.60 | 2.08 → 0.03 | 10.73 → 6.30 | 5.70 → 3.53 | 14.87 → 7.87 | 0/152 → 0/147 |
| 1,492,992 | 6.67 → 4.12 | 2.66 → 0.03 | 6.35 → 3.25 | 6.67 → 4.01 | 10.28 → 5.09 | 0/76 → 0/81 |

The smallest fixture ran first and includes cold work. Both final 1.49M pairs improved near p95. Opening a stroke there took 0.73 → 0.12 ms p95, applying a dab took 1.14 → 1.02 and release took 0.12 → 0.22. The earlier 1.49M run had mixed near results, worse dab time (1.12 → 2.38) and older queues (6.72 → 8.81). Its smallest fixture also recorded more long slices (8/112 → 10/120). Extra admission checks and scanning partially filled history pages are candidates for further profiling. The 50 ms FIFO priority is no guarantee of queue age.

### Expansion with broad strokes

Three alternating pairs per case, 128³, twelve retained Clay actions and two dabs in flight. The third radius 0.5 dab crosses +X. Both builds have fast growth, indexing and row reuse enabled. The channel case also has two paint and two mask actions. Final, Undo and Redo bytes matched. Medians from `growth-1797611643414.json` in the phase folder. Scratch after growth remained 0.5 MiB. Release includes the first live mesh slice. Times are ms.

| Channels | Retained voxel history MiB | Open estimate MiB | Boundary checks and admission | History rebind | Channel rebind | Whole expansion | Dab incl. expansion | Release |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Empty | 7.03 → 5.42 | 8.57 → 1.47 | 3.22 → 1.27 | 2.73 → 0.02 | 0.10 → 0.12 | 7.23 → 2.10 | 38.60 → 30.32 | 10.60 → 7.78 |
| Paint and mask | 7.19 → 5.55 | 8.85 → 1.55 | 3.12 → 1.15 | 2.39 → 0.05 | 7.74 → 7.87 | 13.94 → 9.57 | 53.84 → 44.44 | 11.13 → 7.48 |

Large dabs still span multiple 90 Hz intervals. Rebinding channel snapshots and evaluating the broad footprint remain expensive.

### Initial browser submission and frame intervals before the scheduling fix

Headless WebGL, 864 × 540, 1,492,992 triangles and 1,026 calls. Four warm-up frames and twelve strokes per fresh context. The replay asserts the renderer submitted every triangle. The original pilot omitted the surface from the scene and reported zero calls. That pilot was discarded. The timings below include the submission of a nearby replacement on the centre island, which can be occluded by the front island. They exclude compositor and scanout. A separate probe measures changed pixels. Queue age is sampled once per callback before service. Long intervals count callback gaps above 33.4 ms.

| Recording and order | Near p95 ms | Publication p95 ms | Queue age p95 ms | Callback p95 ms | Long gaps |
| --- | ---: | ---: | ---: | ---: | ---: |
| Initial handoff, baseline then candidate | 9.2 → 9.1 | 2.6 → 0.1 | 145.5 → 154.5 | 150.0 → 183.2 | 14/14 → 16/16 |
| Initial handoff, candidate then baseline | 9.6 → 7.8 | 2.6 → 0.1 | 143.2 → 206.8 | 150.0 → 216.6 | 16/16 → 14/14 |
| First, baseline then candidate | 12.7 → 9.7 | 2.6 → 0.1 | 176.9 → 310.7 | 183.3 → 316.6 | 24/24 → 23/23 |
| First, candidate then baseline | 14.2 → 11.4 | 3.2 → 0.1 | 195.5 → 713.1 | 200.0 → 716.6 | 24/24 → 24/24 |
| Heavier load, baseline then candidate | 14.9 → 11.6 | 2.9 → 0.1 | 2,281.3 → 1,351.2 | 2,333.1 → 1,666.7 | 23/23 → 23/23 |
| Heavier load, candidate then baseline | 13.7 → 23.2 | 3.8 → 0.1 | 4,648.5 → 4,509.8 | 4,649.9 → 4,583.2 | 24/24 → 23/23 |

All arrows show baseline → candidate. The initial handoff run (`web-1797611614857.json`, load averages 15.9–21.3) showed worse queue ages and longer frame gaps in both orders. Every callback gap exceeded 33.4 ms in both builds.

**Visible response.** After the timed replay the final probe applied four extra Subtract dabs per context on the front centre sphere with a lighting gradient. A 96 × 96 pixel readback checks two stable control draws per dab, then measures input to the first changed RGB pixels after a mesh slice. All 16 dabs changed 139–190 pixels on slice one. Median across eight dabs per build was 135.5 → 151.2 ms and maximum was 145.4 → 203.8 ms. Most of the regression came from the first pair. The readback blocks on GPU completion and pending commands. It confirms a visible difference but cannot estimate motion-to-photon latency. The two subsequent painted frame hashes matched across all four contexts.

The first recording (`web-1797610409198.json`) had one-minute load averages of 28–33. Both queue and frame tails regressed. The second (`web-1797610555761.json`) ran under extreme contention, load averages 61–177, overlapping other repository checks. It also sampled two painted canvas frames after timing. The hashes changed between the first and second strokes and matched across builds, including a write to previously unpainted chunks after GPU upload. Use this as a correctness check. The lower publication cost is consistent. The overall frame and queue results do not support promoting a different scheduler or promising smooth sustained input.

### Move and recovery checks

The existing capacity benchmark enables fast worker scheduling and local row reuse. It leaves the editor's optional Undo mesh cache off. At 1,492,992 triangles the compact indexed worker result changed 4,092 of 11,616 sampled voxels. The cooperative path agreed. Both builds refused the legacy indexed Move and non-indexed compact Move on this fixture without changing the field. Clay, re-encoded recovery snapshot, reopen, Undo and Redo passed. No raised-limit build ran.

| Indexed compact worker | Baseline | Candidate under concurrent load |
| --- | ---: | ---: |
| Recovery reservation including tracked project, MiB | 105.20 | 105.19 |
| Reconstruction estimate, MiB | 107.27 | 107.27 |
| Peak editor estimate, MiB | 168.48 | 168.47 |
| Process RSS before → sampled peak, MiB | 407.66 → 493.33 | 362.12 → 425.00 |
| Commit wall ms, worker / cooperative | 760 / 1,028 | 3,059 / 3,678 |

Separate runs, different host load. RSS includes the process and worker, samples every 4 ms and on progress, and may miss spikes. The 256 MiB estimate cannot bound actual process or GPU memory. Compact reconstruction and distance queries are unchanged. In the existing `COMPACT_MOVE=1` simulated gesture pairs, the compact-path median release times at 64³ radius 0.30, 127³ radius 0.15 and 127³ radius 0.065 were 105 / 126 / 87 ms before and 284 / 435 / 190 ms under concurrent load. Each run checks native and expanded geometry digests through Undo/Redo against the other reconstruction path. Repeat in isolation before drawing conclusions about the timing differences. Local logs are `cap-{base,final}.log` and `move-{base,final}.log`.

## Local adaptive detail

The [local detail handoff](PHASE_11_9_ADAPTIVE_DETAIL.md) covers the integrated main viewport, GLB and STL exports, native persistence and measured memory costs. On eligible desktop clay choose **Sculpt Brush → Local detail · Experimental**. Place a box, sculpt in the main canvas and choose **Done** to leave the fine mesh on screen. Native open and autosave recovery rebuild it. **Edit local detail** resumes sculpting. Direct layer exports use the stitched surface. Multiple layers requiring uniform Boolean evaluation cannot preserve adaptive detail and are refused. Use `?adaptiveDetail=0` to hide new creation without disabling existing files.

With the 64 MiB guard, the starter sphere supported 16× finer spacing in a 50.79 mm region, including a pair of 0.289 mm deep marks 1.270 mm apart. The 1,492,992-triangle fixture supported 4× detail across 10.05 mm at 1,498,668 triangles. These combinations include transfer headroom. The earlier direct crop with 52 unmatched vertices remains a negative control. A shared transition shell now closes both interfaces. The default brush still uses uniform sparse clay. On the 1.49M fixture 46 edited fine samples added 521 bytes to the native archive. Recovery needed an estimated 107.90 MiB with the brush active. The normal 256 MiB guard admitted it. The 64 MiB test guard refused recovery but allowed direct manual save and exact reopen after closing. At 1,498,668 triangles the idle viewport retains an extra 0.76 MiB of display data. Both Fast mesh formats now export this surface intact.

## Fast export at the viewport limit

The previous GLB cap of 1,000,000 triangles and STL validation cap of 600,000 rejected detail the viewport could display. Fast and native projects now share the 1,500,000 constant in `src/triangle-limits.ts`. The cap counts the prepared triangles across the entire export, including indexed chunks. Standard and High quality retain their separate limits of 600,000 and 500,000. The Boolean intermediate limit remains 2,000,000 and the estimate now reports that value separately from each preset’s input limit.

The browser checks memory before copying geometry. The worker repeats the check. Fast GLB reserves 112 bytes per triangle corner plus 4 KiB per source. STL takes the larger of that estimate and 128 bytes per corner for validation and packing. At the limit with one source this is 480.66 MiB for GLB or 549.32 MiB for STL, before editor and preparation costs. Large scenes may still exceed 768 MiB. A fixed memory choice is binding. Reaching the upper limit does not trigger a lower-detail encoding. The existing typed topology checks, cancellation and validation failures still apply. The estimates exclude browser, driver and process overhead.

### How Auto selects memory

Each automatic export starts at 256 MiB. `ExportBudget` checks the current scope’s indexed or unindexed triangle corners, source count, format and live editor cost, including retained history and other layers. Optional STL curved reduction can request its existing workspace for eligible sizes. For a current-layer export the encoder counts only that surface. The rest of the open project still occupies memory.

For evaluated meshes the final count is unknown at the start. The existing Boolean grid, meshing and compacted chunk checks request space as needed. The same budget covers the resulting buffers and the encoder. Stages can reuse temporary space. The reported tier covers the largest request in that job. Printable parts account for previously retained downloads and still enforce the 32 MiB download cap. The chosen value appears in **Extra info** and the performance report. Auto recalculates on the next job. Switching quality keeps the current memory choice. Explicit limits in the dialog and programmatic calls remain binding.

### Automatic budgets across quality presets

After `npm run build`, run `node scripts/fast-export-capacity-smoke.mjs --presets` with port 5433 free. This opens one generated native 128³ project containing eight spheres with 361,728 input triangles. All six downloads used the same current layer at actual size. The encoder estimates below exclude editor memory. Auto includes that memory when selecting the tier. The generated fixture tracked 9.71 MiB in the Node editor before the native save.

| Preset | Prepared triangle cap | GLB estimate | STL estimate | Auto for both | Fixed limit refused for both |
| --- | ---: | ---: | ---: | ---: | ---: |
| Fast | 1,500,000 | 115.91 MiB | 132.47 MiB | 256 MiB | — |
| Standard | 600,000 | 298.06 MiB | 298.06 MiB | 384 MiB | 256 MiB |
| High | 500,000 | 496.76 MiB | 496.76 MiB | 768 MiB | 384 MiB |

Standard reserves 288 bytes per corner and High 480, plus 4 KiB per source. Both already exceed the STL validation estimate. Auto uses the input count before welding or simplification. It keeps the requested quality. The Standard and High downloads were byte-identical to their respective fixed 768 MiB runs for both formats. The lower fixed limits refused work without a download even after changing quality and switching back. The next Fast export used 256 MiB. Checks at the exact 600,000 and 500,000 cutoffs use indexed inputs across two sources, with separate one-triangle and one-byte overflow tests. See `work/phase-11-9/presets-browser.log`.

### Fast export capacity checks

After `npm run build`, run `node scripts/fast-export-capacity-smoke.mjs` with port 5433 free. It opens three generated native files in separate desktop Chromium contexts. The adaptive clay fixture has two 4× local cuts. The other fixtures have isolated interior samples with 24 triangles each. Each export uses the current layer at actual size.

| Fixture | Viewport and each file | GLB Auto | STL Auto | GLB bytes | STL bytes | Fixed cap refused for both |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Format comparison | 690,000 | 256 MiB | 384 MiB | 49,681,124 | 34,500,084 | — |
| Adaptive clay | 1,498,668 | 768 MiB | 768 MiB | 107,905,304 | 74,933,484 | 256 MiB |
| Exact limit | 1,500,000 | 768 MiB | 768 MiB | 108,001,124 | 75,000,084 | 384 MiB |

At 690,000 triangles, STL validation and packing alone need an estimated 252.69 MiB. Adding the editor crosses 256 MiB. GLB needs 221.10 MiB before editor memory. The browser exported STL first and stepped back down for GLB without changing settings. On the 1,498,668-triangle sculpt, the two estimates including editor memory were 523.97 MiB for GLB and 592.57 MiB for STL.

The test hashes all vertex positions in triangle order after reading each download. GLB matched the original positions in model space and binary STL matched the centred, calibrated millimetre coordinates. All three STL reports showed zero open edges, non-manifold edges, winding conflicts, degenerate triangles and inverted components. These are multi-shell fixtures. An exact geometry match does not establish printability for arbitrary models. Cancelling the adaptive STL during indexing left no file and retry succeeded. Focused tests cover 1,500,001 triangles, byte boundaries, fixed caps, rechecked memory after cache release and refusal when editor plus encoder exceeds 768 MiB.

The four GLB and STL position hashes for the two largest cases matched the earlier manual 768 MiB runs. Compare `work/phase-11-9/fast-capacity-final.log` and `auto-capacity.log`. Desktop verification only. Concurrent tests make these worker timings unsuitable for speed comparisons.

## Reproduction and handoff

Use a disposable checkout with dependencies. Store baseline modules before applying the changes, or extract just the baseline compiler and source to a temporary directory in the ignored phase folder. Run reports separately for timings. Use a fresh phase folder so the baseline copy is unambiguous.

```sh
mkdir -p work/phase-11-9
base=$(mktemp -d "$PWD/work/phase-11-9/source.XXXXXX")
git archive 5bf9856 src scripts/compile-core.mjs | tar -x -C "$base"
(cd "$base" && node scripts/compile-core.mjs)
cp -R "$base/work/test-build" work/phase-11-9/base
node --expose-gc scripts/benchmark-sculpt-capacity.mjs
SCULPT_PAIRS=4 node scripts/benchmark-sculpt-capacity.mjs --browser
SCULPT_PAIRS=4 node scripts/benchmark-sculpt-capacity.mjs --browser --full-chromium
node --expose-gc scripts/benchmark-vr-growth.mjs --capacity
node --expose-gc scripts/benchmark-vr-capacity.mjs
COMPACT_MOVE=1 node scripts/benchmark-vr-move.mjs
node --expose-gc scripts/benchmark-local-refinement.mjs
node --expose-gc scripts/benchmark-adaptive-native.mjs
npm run test:quick
TEST_CONCURRENCY=2 npm test -- export-budget adaptive-viewport export-quality stl.test staged-boolean-export native-adaptive adaptive-detail recovery project-library history-project analytic-project project-workflow sculpt-capacity fast-growth sparse-sdf compact-move indexed-live-mesh chunk-spatial-index local-clay-mesh background-live-mesh resumable-live-mesh undo-cache-app-parity sculpt-defaults xr-free-clay
TEST_CONCURRENCY=2 npm run check
node scripts/fast-export-capacity-smoke.mjs --presets
node scripts/fast-export-capacity-smoke.mjs
PATCH_SCREENSHOT=1 node scripts/adaptive-detail-browser-smoke.mjs
EXPORT_SMOKE_REPORT=work/phase-11-9/viewport-exports EXPORT_SMOKE_PORT=5434 EXPORT_SMOKE_PRODUCTION=1 node scripts/export-browser-smoke.mjs
WORKING_AREA_WARNING=1 SPARSE_PERSISTENCE_SMOKE_PORT=5431 node scripts/sparse-persistence-browser-smoke.mjs
SPARSE_MOVE_SMOKE_PORT=5432 node scripts/sparse-move-browser-smoke.mjs
BACKGROUND_LIVE_MESH=1 WORKING_AREA_WARNING=1 SPARSE_PERSISTENCE_SMOKE_PORT=5433 node scripts/sparse-persistence-browser-smoke.mjs
```

The paired replay uses port 5437, disposable browser contexts and no live editor project. `SCULPT_PAIRS` accepts 1–4, default 2. Reports are ignored under `work/phase-11-9`. Unmodified report conventions for the original Move and capacity commands also use `work/vr-face` in this checkout. The optional growth comparison uses one native archive and both compiled editors at the same settings. Without `--capacity` it keeps the existing fast-growth comparison.

For a direct scheduling comparison add `--compare-scheduling`. This mode uses `work/phase-11-9/pre-scheduling` in place of the Git baseline. This checkout has that archived build. Only the compiled independent layers module and compiler cache changed. To reconstruct it in another disposable copy, restore the previous `drainReleasedMesh` and `drainSparseMeshes` methods from `5bf9856` in the Phase 11.9 source and remove the added Clay budget import. Compile and save that output separately before compiling the final code. The old policy passed `Math.min(2, headroomMs)` for every queue younger than 16 ms.

Run one command at a time with other builds stopped. The final browser script records host idle percentage for one second before each page and one second after closing its context. These samples can catch contention but cannot guarantee a quiet GPU or stable clocks. Retain paired runs and inspect control-frame time, service counts, spikes and build order alongside p95.

Integration needs `sculpt-capacity.ts`, `sparse-stroke-history.ts`, the adaptive modules and stylesheet, v27 native codec, recovery, project staging, `export-budget.ts`, the shared triangle limits, ten compiler entries, scripts, fixtures and five focused test files. Keep the main camera, viewport tool, recovery and indexed STL changes in `main.ts` with the layer and export changes. Direct mesh export uses the mixed surface, including its indices. The extraction options leave ordinary mesh callers unchanged. No changes to package scripts or enclosure operations. Remaining work includes isolated desktop and GPU profiling with real organic traces, long overlapping strokes under pressure, faster broad Move reconstruction, and repeatable tracked controller, thermal and compositor measurements on a device in a separate session.

## Verification

For Auto across Fast, Standard and High, quick tests passed 21/21, focused tests passed 132/132 and the rebuilt field guide passed 9/9. `TEST_CONCURRENCY=2 npm run check` passed formatting, lint with 788 warnings, strict TypeScript, production build and 1,989/1,989 tests across 157 files. No tests were skipped. The test stage took 432 seconds under shared load. The benchmark’s optional isolated limit probe now targets the shared constants module. A disposable copy confirmed the experimental override leaves the editor cap at 1,500,000.

Production Chromium passed the six cross-preset downloads, manual-budget comparisons and fixed-budget refusals. The 690,000-triangle project triggered both lower preset caps, while Fast still preserved the exact 1,500,000-triangle surface. Physical sizing, cancellation, planar optimisation, Undo and worker errors passed. See `work/phase-11-9/{quick,focused,check}-presets-final.log`, `presets-guide-test.log`, `presets-browser.log`, `presets-capacity-final.log` and `presets-export-control.log`. No headset was used.

For automatic Fast memory selection, quick tests passed 21/21 and focused tests passed 129/129. The printable-part test also passed with a simulated 256 MiB editor footprint and Auto selecting 384 MiB. `TEST_CONCURRENCY=2 npm run check` passed formatting, lint with 788 warnings, strict TypeScript, the production build and 1,986/1,986 tests in 157 files with zero skips. The full test stage took 240 seconds alongside browser work.

Two desktop Chromium runs matched all six position hashes in the table above. At 303,408 triangles, both exports chose 256 MiB after autosave recovery and preserved the full count. Library reopen, physical sizing, planar optimisation, Undo and worker failure controls passed. Logs in `work/phase-11-9` include `{quick,focused,check}-auto-final.log`, `auto-part.log`, `auto-capacity-final.log`, `auto-export-control.log` and `auto-view-browser.log`. The adaptive memory report is `auto-adaptive-capacity.jsonl`.

For the Fast limit update, quick tests passed 21/21 and focused tests passed 255/255. `TEST_CONCURRENCY=2 npm run check` passed formatting, lint with 789 warnings, strict TypeScript, production build and 1,981/1,981 tests across 156 files. No tests were skipped. The test stage took 247 seconds with concurrent browser work. Production Chromium repeated the full-size checks above and passed the 303,408-triangle recovery, native reopen and default-budget exports. The physical scale, Undo and worker failure controls also passed. A separate Node worker probe split the 1,500,000-triangle fixture into two transformed sources with generated indexed colours. The 162,002,148-byte GLB retained all positions, colours and translations. Logs in `work/phase-11-9` include `{quick,focused,check}-fast-final.log`, `fast-view-browser.log`, `fast-export-control.log` and `fast-colour-probe.log`.

For the integrated viewport, quick tests passed 21/21 and focused tests passed 243/243. `TEST_CONCURRENCY=2 npm run check` passed format, lint with 789 warnings, strict TypeScript, production build and 1,980/1,980 tests across 156 files, zero skips. The test stage ran for 228 seconds under shared host load. Logs are in `work/phase-11-9/{quick,focused,check}-viewport-final.log`.

Chromium passed automatic reconstruction after recovery, a second stroke after Library import and 303,408-triangle GLB and STL downloads at 256 MiB on port 5436. The viewport and both files agreed on the exact count. The earlier 1,498,668-triangle refusal on port 5433 served as the baseline for the successful [Fast export checks](#fast-export-at-the-viewport-limit). The normal production export tests on port 5434 passed 1:1 and target sizing, planar reduction, Undo and worker failure reporting. The dense and sparse persistence controls passed again on port 5431. See `view-browser.log`, `viewport-million.log`, `viewport-export-control.log`, `viewport-persistence-control.log` and `viewport-capacity.jsonl` in the phase folder.

After native integration the quick suite passed 21/21 and the focused suite passed 191/191. `TEST_CONCURRENCY=2 npm run check` passed formatting, lint with 787 warnings, strict TypeScript, production build and 1,977/1,977 tests in 155 files, zero skips. The test stage took 265 seconds under concurrent host load.

The production test on port 5436 recovered a 16× edit after reload while the dialog was open, downloaded native v27 and reopened the file through Library with creation disabled. Re-editing preserved access to the fine layer. Chromium on port 5431 passed the v25 control including dense reopen, the axis warning, sparse Library import, native download, worker autosave and recovery. A separate in-memory probe combined 8× and 4× layers and a PNG reference, with byte-identical re-encoding and exact samples and image bytes after Library ID remapping. Logs in `work/phase-11-9` include `{quick,focused,check}-native-final.log`, `native-browser-final.log` and `persistence-native-final.log`.

After the earlier companion-file prototype the quick suite passed 21/21, the focused suite passed 95/95 and `TEST_CONCURRENCY=2 npm run check` passed formatting, lint with 788 warnings, strict TypeScript, production build and 1,971/1,971 tests in 154 files with zero skips. The test stage took 202 seconds. Three sequential local detail matrices agreed on every non-timing field. Both Chromium runs passed on the final build, covering patch creation and reopen on port 5436 and normal sparse persistence, the axis warning, dense reopen, portable download, worker autosave and recovery on port 5431. Logs in `work/phase-11-9` include `{quick,focused,check}-local-final.log`, `patch-browser-final.log` and `persistence-local-final.log`.

After the isolated follow-up, the quick suite passed 21/21 and the expanded focused suite passed 89/89 including the ten Phase 11.9 tests. `TEST_CONCURRENCY=2 npm run check` passed again, including the build and 1,965/1,965 tests in 153 files, zero skips and 788 lint warnings. The test stage took 224 seconds.

A separate pair per size against the pre-fix build (`node-1797612994214.json`) passed the exact native, ordered mesh, paint, mask, Undo, Redo, reopen and memory checks. The 24-dab 1.49M replay held the same 43.18 MiB tracked peak and 0.13 MiB peak Undo cache on both sides. Its distinct overlay buffers varied from 201,004 to 210,520 bytes with refresh grouping, well below the 9,699,856-byte original baseline. At the 64 MiB guard, the 1.10M case held 29.45 MiB on both sides. The editor estimates exclude process and GPU overhead.

Before the scheduling follow-up the quick suite passed 21/21, and the focused suite passed 76/76 including nine new phase regressions. `TEST_CONCURRENCY=2 npm run check` passed formatting, lint with 788 warnings, strict TypeScript, the production build and 1,964/1,964 tests in 153 files with no skips. The test stage took 251 seconds. The earlier full run before the additional cache-pressure test took 590 seconds. The later browser-only pixel probe also passed a separate Biome check and the paired Chromium run.

Chromium passed the production working-area warning, dense and sparse Library reopen, download, save, worker autosave and recovery after reload. The initial run timed out on a dense fixture import at the default 30 seconds under heavy load. A disposable Playwright setup in the ignored phase folder set the default timeout to 150 seconds for the retry. Assertions were unchanged. The final production build then passed with ordinary timeouts. Sparse Move passed with ordinary timeouts for single and mirrored preview, cancellation, worker commit, Undo, Redo and native round trip. The same run passed Cut All on a generated mixed-source project and verified four pieces after download.

The optional background mesher run first timed out trying to click the hidden layer Sculpt control at 1024 × 640. The smoke test now selects the brush workspace with the existing B shortcut. This test-only change passed Biome and the full Chromium smoke script, including a live worker reply, an empty queue, changed project bytes, the warning and recovery. The background mesher remains opt-in.
