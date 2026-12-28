# VR facial sculpting and mesh latency

## Interaction changes

Free-space XR Clay Add, Subtract and Smooth finish their history transaction on release. The next valid press can start on the next controller update, including while the previous display mesh is in the queue. The field already contains the edit. Each changed stroke owns one Undo entry. Tracking loss before release cancels only the open stroke. The existing frame loop processes released sparse and dense chunks with the time remaining after input. Export of a visible surface waits for its committed mesh to finish.

Steady and Straight Line retain their buffered replay for Clay. Smooth still ignores those path filters. Surface follow, rotating turntable sweeps and staged tools retain their existing processing. The XR feedback hook still refreshes sculpture information on a brush change. The desktop layer list and export estimate refresh on unlock. Desktop light, world, assembly, enclosure, component and reference controls skip their regular updates during immersive editing. Scene lighting and reference objects still update.

## Mesh generation in 0.10.2

The normal indexed sparse XR Clay path can finish up to eight chunks in the existing 3 ms extraction slice. The time check runs between chunks. Older work keeps its turn after 50 ms. When time allows another chunk, the second choice favors the current brush. Desktop pointer drawing keeps its four-chunk, 2 ms slice and shares that priority rule. The [0.10.2 comparison](SCULPT_PERFORMANCE_0102.md) measures nearby changes separately from full mesh completion.

## Quest sculpting switches

**Hands-on feedback, 19 December 2026.** The sculptor reported excellent results with indexed geometry on the headset, compact Move and faster Clay expansion. XR batching remains a separate experiment. The feedback records how the tools felt. The exact combination of switches, paired timings and session duration were not recorded with that feedback.

**Fast Move and faster broad Clay strokes are on by default**, alongside indexed geometry, compact Move and faster sparse growth. XR batching and local mesh row reuse remain off. To restore the 0.10.0 brush and Move settings, open the same saved copy in a fresh tab and append this query to the editor URL. The 0.10.2 extraction and queue changes stay active with these switches.

```text
?fastMove=0&fastClay=0
```

To measure Move alone, compare the plain URL with `?fastMove=0` while keeping the pull, radius and layer identical. For Clay, `?fastClay=0` restores the earlier brush calculation. The faster Undo page lookup stays active with either setting. Use the [paired builds](SCULPT_PERFORMANCE_0101.md) to include that change in a comparison.

Use `=0` to switch a feature off and `=1` to switch it on. Remove a key to restore its default. Join additional parameters with `&` and use each key only once. Switches belong to the URL and are never saved in the `.form` file.

| Feature | Default | URL override | What it does | What to check during review |
| --- | --- | --- | --- | --- |
| Indexed geometry | On | `indexedLiveMesh=0` | Shares vertices within chunks to reduce live mesh memory and uploads. | Check fine Clay strokes and frame timing. Smaller buffers have not always improved the slowest frames. |
| Compact Move | On | `compactMove=0` | Reduces reconstruction memory for detailed layers in both the worker and cooperative paths. | Compare time from release to commit. Small layers can have a higher memory estimate. Broad mirrored pulls can still take seconds. |
| Faster Clay expansion | On | `fastGrowth=0` | Reduces history, paint and mask work when a sparse layer expands. | Extend Clay beyond the current bounds, then check Undo and Redo across the boundary. Strokes inside the existing bounds skip this work. |
| Fast Move worker | On | `fastMove=0` | Skips timer pauses in the dedicated Move worker. The foreground fallback still yields. | Measure release to commit, cancellation and frame timing. Hold `compactMove` fixed. |
| Faster Clay | On | `fastClay=0` | Processes free-space Add and Subtract strokes on sparse clay in rows when the mask is empty and Mirror is off. | Compare the brush update and time for the mesh to catch up separately. |
| Local row reuse | Off | `localClayMesh=1` | Reuses unchanged rows when rebuilding the surface after a stroke. Use `2` to try four-cell runs instead. | Compare first feedback and continuous strokes. This controls remeshing independently of `fastGrowth`. |
| XR batching | Off | `batchChunks=1` | Groups stable chunks on the active sparse layer in XR Separate Layers view. | Compare draw calls, frame intervals and brush lag. The cache can use up to 24 MiB and larger batches may draw more off-screen triangles. |

To reproduce the settings of the [earlier Quest recording](VR_MOVE_AND_CLAY_DETAIL.md#quest-session-and-capacity-study) in this build, use `?fastMove=1&localClayMesh=1&indexedLiveMesh=1&compactMove=0&fastGrowth=0&fastClay=0`. Change one value at a time. Record the full query, active-layer triangle count, brush radius, symmetry and session length with each result. These switches leave the 1.5 million project limit and 256 MiB working guard unchanged.

The experimental resumable mesher needs non-indexed triangles. `?resumableLiveMesh=1` selects them automatically. Explicit `indexedLiveMesh=1` takes precedence and disables resumable extraction.

See the [indexed geometry measurements](PHASE_10_3_10_4_INDEXED_LIVE_MESH.md#quest-3), [Move, growth and batching measurements](VR_MOVE_AND_CLAY_DETAIL.md#compact-move-sparse-growth-and-xr-batching) and [tracked Quest procedure](#repeating-the-headset-test). The physical Quest results below cover indexing and row reuse separately at the [tested checkpoint](https://github.com/SuperRoach/centrasculpt/commit/1b7567dade7f3caada4f69fd46bf7993146016d5).

## Optional geometry paths

Foreground row reuse supports sparse Add, Subtract, Smooth, Flatten, Inflate and Scrape on the active layer. It retains the current 16-cell chunks, renderer, scalar field and project format. It stays off with background, resumable or contiguous extraction. Dense layers, local detail layers, mask and paint tools, stamps, Pinch, Crease and Move use the existing path. Use `?localClayMesh=1&indexedLiveMesh=1` for indexed rows.

Each cache entry holds a bit-exact copy of the last sampled field, including the clipped two-sample normal halo, and offsets into the installed geometry. No second mesh is retained. On the next extraction, changed Y/Z sample rows dirty the X runs of cells that can read them directly or through gradient sampling. Comparing against the last publication covers several edits to a queued chunk. Adjacent clean runs are copied from the old positions and normals in Z/Y/X order. New arrays keep any Undo snapshot immutable.

Missing entries and changes covering at least 75% of runs use full extraction. Empty regions drop the entry. Invalidation, growth, incompatible rebuilds, cancellation, Undo/Redo, changing active layers and disposal clear or detach cached data. The least recently used entry is evicted at 32 chunks. The live-mesh memory estimate counts the retained typed arrays, at most 1,218,304 bytes for whole rows or 1,316,608 bytes for short runs. This excludes transient allocation and JavaScript object overhead. The cache skips admission when the layer budget has insufficient headroom.

The earlier [Quest measurements](PHASE_10_6_HARDWARE_PERFORMANCE.md) and [sparse responsiveness experiments](PHASE_11_3_SPARSE_RESPONSIVENESS.md) describe the worker, resumable extraction, focus, budget and continuity trade-offs. No scheduling budget or surface resolution was raised for this comparison.

## Replay

Run from the repository root. Reports go to `work/vr-face/`. Set `VR_FACE_REPORT` to choose a fresh output path. `VR_FACE_QUICK=1` runs one 64³ pair per candidate for smoke testing only.

```sh
npm run benchmark:vr-clay
npm run benchmark:vr-clay -- paced
npm run benchmark:vr-clay -- desktop
npm run benchmark:vr-clay -- report work/vr-face/desktop-1797598488554.json
npm test -- vr-face local-clay-mesh xr-free-clay headset-feedback
npm run check
```

Use the printed JSON path from any completed run in the report command. The host mode runs as fast as possible. Paced mode schedules host callbacks at approximately 90 Hz. Both omit rendering. Desktop uses a 640 × 480 Chromium WebGL scene and real animation callbacks. The same isolated fixture can render in WebXR. It exercises the real XR stroke handler, layer history, live mesher, queue drain and surface publication. It omits the full editor, menus and physical input pipeline. All modes advance scripted pose timestamps by 1/90 second per sample, even if callbacks arrive late.

Each resolution starts each run with a fresh sparse sphere. Each candidate has its own three foreground comparisons in baseline/candidate, candidate/baseline, baseline/candidate order. The baseline includes the new release behavior. There are three bursts of eight strokes and 174 held samples in total. The exercises include building the nose and mirrored cheeks, carving sockets and repeated nostrils, drawing eyelids and lips, cutting the lip line, adding mirrored brows and smoothing the cheeks and forehead. Radii have a two-sample minimum. Only the three burst boundaries wait for full drain. Releases and the next presses within a burst are consecutive callbacks.

- `triggerToNear` measures a press through the first render return with a replaced or removed surface chunk whose bounds touch the brush or reflected brush. `continuous` measures the subsequent changed samples independently. Adjacent edits can share a submission. An overlapping chunk is a proximity proxy and does not prove that every affected triangle is already visible. Host timings stop at publication. Browser timings exclude GPU completion, compositor latency and display scanout.
- `releaseToReady` measures the release handler until the stroke is inactive. `releaseFrame` includes mesh work and submission. `burstDrain` includes the last release through a settled burst. `missed` counts presses that did not enter drawing. The replay fails on an unaccepted press, missing committed stroke, late release or uncovered edit.
- `frameCPU` covers the measured update and render call. `callback` measures actual intervals. `queueAge` samples the oldest remaining queued chunk on frames with backlog. `peakBytes` is tracked project memory. Browser process memory, thermal behavior and sustained frame delivery require device measurement.
- The replay hashes the native project and ordered expanded positions and normals after settling and after Undo. It checks these across all runs at the same resolution and verifies Redo reproduces the final result. Regression tests additionally compare pending consecutive Add/Subtract/Smooth Undo states, cancellation, signed chunk seams, masks, paint, exports, growth, eviction and reopening.

## Local results

Apple M5 Pro, Node 26.8.1, headless Chromium 158, working tree based on `e5c8d36`. Each arrow compares the median of three run statistics for the baseline with that for the named candidate. Percent changes use those medians. Latencies are in milliseconds. Each run has 24 first submissions, so its p95 is the second slowest stroke. These are small samples and queue timing varies with the callback rate.

### Desktop WebGL

All 864 presses committed. All 6,264 changed samples were covered. The saved field, expanded ordered geometry and normals, Undo and Redo checks passed at every resolution. The report is `work/vr-face/desktop-1797598488554.json`. The browser run used the same freehand release logic before its call site was narrowed to XR. Later test assertions explicitly check coverage and the number of commits, which were also recorded here.

| Grid | Candidate | First p95 | Reduction | Continuous p95 | Release to ready p95 |
| --- | --- | ---: | ---: | ---: | ---: |
| 64³ | Indexed | 6.8 → 4.2 | 38% | 24.5 → 23.1 | 0.3 → 0.2 |
| 64³ | Rows | 6.5 → 2.7 | 58% | 25.0 → 21.5 | 0.4 → 0.3 |
| 128³ | Indexed | 134.5 → 73.6 | 45% | 131.8 → 129.3 | 0.9 → 0.4 |
| 128³ | Rows | 135.6 → 64.4 | 53% | 131.0 → 126.0 | 0.5 → 0.6 |
| 192³ | Indexed | 707.5 → 550.7 | 22% | 422.3 → 288.4 | 1.9 → 0.8 |
| 192³ | Rows | 703.4 → 563.1 | 20% | 423.9 → 282.8 | 2.0 → 2.0 |

| Grid | Candidate | CPU p99 | Callback p95 | Queue age p95 | Peak tracked MiB |
| --- | --- | ---: | ---: | ---: | ---: |
| 64³ | Indexed | 8.1 → 5.7 | 23.8 → 22.2 | 64.1 → 58.3 | 5.02 → 1.69 |
| 64³ | Rows | 7.1 → 4.0 | 23.6 → 19.9 | 63.9 → 55.7 | 5.02 → 5.29 |
| 128³ | Indexed | 8.3 → 7.0 | 67.8 → 68.9 | 263.7 → 247.9 | 20.37 → 6.74 |
| 128³ | Rows | 7.3 → 7.0 | 67.4 → 65.8 | 263.7 → 193.3 | 20.37 → 21.18 |
| 192³ | Indexed | 9.5 → 8.1 | 146.8 → 149.8 | 1113.3 → 869.9 | 47.02 → 15.98 |
| 192³ | Rows | 9.5 → 8.6 | 146.9 → 146.3 | 997.1 → 964.5 | 47.02 → 48.21 |

The 192³ row runs reused a median 357 chunks and extracted 70 in full. Their first-submission p95s were 563.1, 689.7 and 553.0 ms. Neither candidate reached the 25% goal at this resolution. At 128³ the row cache helped initial feedback much more than continuous lag. Callback intervals were well above the 11.11 ms budget, especially at 192³. A single extra callback can dominate the result. Indexed geometry used substantially less tracked memory across all grids. This initial WebGL comparison evaluated each flag in isolation.

### Paced controller simulation

The paced Node run also accepted 864 presses, recorded 864 commits and matched all 6,264 changed samples to publications. The report is `work/vr-face/paced-1797599071542.json`. The median run p95 for actual callback intervals ranged from 12.12 to 12.33 ms across the comparisons. The timer and an empty render callback approximate a 90 Hz input stream on this host.

| Grid | Candidate | First p95 | Continuous p95 | Ready p95 | CPU p99 | Queue age p95 |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 64³ | Indexed | 6.08 → 3.95 | 17.08 → 15.47 | 0.14 → 0.21 | 7.70 → 6.83 | 56.67 → 56.63 |
| 64³ | Rows | 6.93 → 4.14 | 17.55 → 14.68 | 0.46 → 0.51 | 7.55 → 5.28 | 56.79 → 56.59 |
| 128³ | Indexed | 4.99 → 4.22 | 19.02 → 18.26 | 1.13 → 1.16 | 7.19 → 7.13 | 61.19 → 63.74 |
| 128³ | Rows | 15.65 → 4.92 | 26.47 → 18.08 | 0.92 → 1.02 | 7.11 → 7.20 | 61.81 → 61.94 |
| 192³ | Indexed | 82.88 → 36.00 | 60.38 → 30.38 | 1.48 → 0.91 | 9.14 → 7.66 | 103.60 → 80.25 |
| 192³ | Rows | 82.71 → 40.77 | 60.46 → 29.95 | 1.87 → 2.08 | 9.16 → 8.36 | 104.03 → 94.87 |

First publication improved by 40%, 69% and 51% with rows. The 128³ baseline was variable, crossing a callback boundary in two of the three row comparison runs. Compare each candidate only with its own baseline. The small 128³ row CPU tail increase and the indexed queue age increase also warrant checking on the headset.

### Unpaced CPU replay

The unpaced run is `work/vr-face/host-1797599167784.json`. Its first-publication p95 with rows went from 5.90 to 3.61 ms at 64³, 4.42 to 3.60 ms at 128³ and 13.84 to 11.34 ms at 192³. Without display pacing, the queue ages differently. These figures measure host work including deferred chunks. The three local modes together recorded 2,592 accepted presses, zero missed presses, 2,592 commits and coverage for all 18,792 changed samples. A separate comparison of the reports found one distinct set of final and Undo field and expanded mesh hashes per resolution across the 108 runs.

## Quest 3 verification

Quest 3, Quest Browser 158.0.0.43.14.1137530722, WebGL 2, 2688 × 1408 XR framebuffer, requested scale 0.8, manager foveation readback 1. The first startup waited for a refresh switch before submitting an XR layer and showed a black screen. The corrected fixture renders a teal starter sphere, requests the rate once a layer is available and waits for ten visible tracked frames at 90 Hz before measuring.

The corrected run completed 36 trials with 7,691 tracked callbacks, 864 presses, 864 commits, zero missed presses and 6,264 covered changed samples. All final and Undo field and expanded mesh hashes also matched the desktop reports. These are scripted controller inputs on the physical headset. Each baseline is paired only with the candidate next to it. The report is `work/vr-face/serve-1797599247660.json`.

| Grid | Candidate | First p95 | Reduction | Continuous p95 | Release to ready p95 |
| --- | --- | ---: | ---: | ---: | ---: |
| 64³ | Indexed | 18.4 → 8.0 | 57% | 30.4 → 29.1 | 1.1 → 0.6 |
| 64³ | Rows | 10.4 → 7.2 | 31% | 25.1 → 18.4 | 0.7 → 0.8 |
| 128³ | Indexed | 82.8 → 66.1 | 20% | 60.4 → 49.3 | 1.0 → 2.0 |
| 128³ | Rows | 93.1 → 27.9 | 70% | 66.8 → 28.5 | 1.0 → 2.2 |
| 192³ | Indexed | 154.7 → 96.4 | 38% | 133.3 → 85.1 | 2.7 → 2.4 |
| 192³ | Rows | 136.8 → 119.3 | 13% | 136.3 → 85.9 | 2.7 → 2.5 |

| Grid | Candidate | CPU p99 | Callback p95 | Queue age p95 | Peak tracked MiB |
| --- | --- | ---: | ---: | ---: | ---: |
| 64³ | Indexed | 12.8 → 11.5 | 16.0 → 14.6 | 68.9 → 63.7 | 5.02 → 1.69 |
| 64³ | Rows | 12.5 → 10.7 | 15.5 → 14.5 | 67.7 → 62.3 | 5.02 → 5.29 |
| 128³ | Indexed | 12.1 → 11.0 | 16.1 → 17.6 | 121.1 → 92.2 | 20.36 → 6.69 |
| 128³ | Rows | 12.1 → 11.6 | 17.3 → 17.2 | 117.2 → 99.1 | 20.37 → 21.13 |
| 192³ | Indexed | 19.9 → 17.2 | 23.0 → 19.7 | 253.8 → 208.5 | 46.89 → 15.87 |
| 192³ | Rows | 20.3 → 18.7 | 22.5 → 21.5 | 238.5 → 239.6 | 46.89 → 48.08 |

At 128³, first feedback with row reuse improved in every pair (93.1 → 27.9, 91.1 → 21.4 and 97.6 → 30.7 ms). That makes it the strongest candidate for small facial strokes at this grid size. At 192³ the indexed path made larger gains in first feedback and used less memory. Row reuse missed the 25% threshold there, and indexing missed it at 128³. The 192³ row queue tail increased by 1.1 ms. Indexed callback p95 increased by 1.5 ms at 128³. Row reuse with indexing still needs a separate paired headset comparison.

The 90 Hz setting describes the requested refresh rate. VrApi logged dropped or stale frames. Approximate per-grid windows from the first browser frame through the last result of each grid yielded 81, 79 and 62 median application FPS, with 31, 42 and 65 one-second browser samples. These include sphere creation, hashing, Undo, Redo and transitions. Browser process PSS peaks over the same windows were 858, 902 and 961 MiB, including other browser activity. The windows use host result arrival times and headset log timestamps, so they cannot isolate individual edits. See `work/vr-face/quest-vrapi.log`, `quest-timing.jsonl` and `quest-memory-02.jsonl`. Memory across successively larger grids cannot establish sustained memory stability.

### Hands-on controller check

The user chose a short check in the full editor at `?localClayMesh=1`. The capture spanned 197.4 seconds and 16,743 frame intervals with the Quest running at a 90 Hz target. It covered Clay, Smooth, Move, Scrape, changing brush radius, sparse growth and both 64³ and 128³ starting grids. The recorded average was 84.8 callbacks per second. Browser VrApi reported a median of 88 FPS across 197 one-second samples. The hands-on session had no paired baseline.

The built-in capture recorded 196 overlapping windows of up to 240 frames. Median window p95 and p99 callback intervals were 14.5 and 21.4 ms respectively. The highest observed tracked project memory was 11.29 MiB. The once-per-second queue samples saw up to seven pending chunks. The oldest pending chunk reached 70 ms in Clay, 79.6 ms in Smooth and 121 ms in Scrape. The final sample had an empty queue. These samples cannot count physical trigger presses or precisely time each edit. The raw diagnostics are in `work/vr-face/quest-hands-on.json`.

The 30-minute endurance check remains outstanding. No default switch is justified by this short run. For facial work, try the 64³ sphere for blocking, then a refined copy near 128³ and a smaller brush with row reuse. The 128³ trial used a fresh sphere, so performance of a particular refined 127³ project may vary.

### Project checks

`npm run test:quick` passed 21 tests. The initial full run caught six turntable cases that require staged meshing. After restricting early release to ordinary freehand work, all 47 related tests and the final `npm run check` passed, including all 1,935 project tests. `npm run test:studio:browser` passed the editor, guidance, Undo during reconstruction, refinement, save, reopen and enclosure checks.

### Repeating the headset test

With an authorized headset and a free loopback port, use separate terminals for the server and USB mapping. Check existing mappings first and remove only the one created for this run.

```sh
adb devices -l
adb reverse --list
npm run benchmark:vr-clay -- serve
adb reverse tcp:5391 tcp:5391
```

Open `http://127.0.0.1:5391/scripts/fixtures/vr-face.html` in Quest Browser. Choose **Run in VR at 90 Hz**, establish room tracking and keep the controllers idle. The replay requests 90 Hz, uses 0.8 framebuffer scale and full requested foveation, and rejects lost tracking, emulated position, hidden frames or changed refresh during measured callbacks. Check the report for a completed immersive run, 36 rows, tracked frames and the device settings. Close the server after capture and remove the temporary mapping with `adb reverse --remove tcp:5391`.

For the follow-up comparison, start the server with `VR_FACE_BATCH=1 npm run benchmark:vr-clay -- serve` and open the printed URL ending in `vr-face.html?batches=1`. This pairs whole-row reuse with and without indexing, then indexed rows with and without batching. Record these results separately from the original two comparisons.

Also perform a 30-minute session in the regular editor with tracked controllers. Start with the 64³ sphere, enlarge the work in VR, disable Steady and Straight Line, and repeat rapid taps, short eyelid and lip strokes, mirrored carving, smoothing and immediate Undo/Redo at each resolution. Include both hands, tracking interruption, switching layers, returning to desktop, native reopen and export. Collect frame tails, queue age, missed presses, browser memory and compositor drops. Use three consecutive 600-second captures with fresh filenames from `scripts/research/sample-quest-memory.mjs` for the memory trace. The [controller capture procedure](PHASE_10_3_10_4_INDEXED_LIVE_MESH.md#tracked-controller-input) explains physical event timing and through-lens measurement.

For future comparisons, check the original target of at least 25% lower p95 near-brush submission latency, zero missed valid presses, equivalent data and history, and no material frame-tail, queue-age or sustained-memory regression through the manual session. Keep row reuse and batching optional during review.
