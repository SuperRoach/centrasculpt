# Move and Clay after refinement

See [Quest sculpting switches](VR_FACE_PERFORMANCE.md#quest-sculpting-switches) for the editor URL, individual controls, how to turn them off and the sculptor’s hands-on feedback.

The tested starting point is [1b7567d](https://github.com/SuperRoach/pliantsculpt/commit/1b7567dade7f3caada4f69fd46bf7993146016d5). The [earlier Quest trial](VR_FACE_PERFORMANCE.md) covered broad shaping and controller use. The paired measurements below are local. A separate [Quest session and capacity study](#quest-session-and-capacity-study) covers the combined settings.

## Sculpting workflow

Start with the 64³ sphere. Use broad Move pulls and Clay to establish the skull, jaw, nose and cheek volumes. Keep the working resolution while those forms are changing. When the proportions are right, choose **Refine a copy** on desktop. The 64³ lattice becomes 127³, with the old samples retained and the coarse source hidden. Choose **Refine a copy** a second time for 253³. In VR use **Layers → More → Increase Res → Refine a copy**. Each step uses a layer slot. Reduce brush size as you move to finer features.

Move used to stop at a radius of 0.12 even when the layer supported a smaller Clay brush. On a fine layer where two sample intervals span 0.08 model units or less, Move can now use the two-sample minimum, subject to the existing 0.005 floor. At the default scale this gives a minimum near 0.051 on the refined head. Try 0.065 for a nostril rim or lip corner. The existing Move precision option still gives quarter sensitivity for hand movement.

At radii up to 0.14 on fine layers, small stick deflections adjust Move, Clay and Smooth more slowly. Full deflection keeps its existing speed. Small radius menu increments are 0.005. Returning to a coarse layer restores the effective Move minimum. Switching back to the finer copy recalls the smaller session radius. Native saves retain the existing 0.12 lower bound for brush settings. Sculpture data, paint, masks and project format are unchanged.

## Move release

In the 197-second hands-on recording, the six distinct completed Move times visible in the sampled diagnostics were 5168, 1120, 1016, 1102, 3814 and 2956 ms. Move holds its preview during asynchronous reconstruction. The regular Clay queue can be empty for that entire wait. These snapshots cannot count every gesture.

**Fast Move is on by default.** The dedicated reconstruction worker runs without timer pauses. Use `?fastMove=0` to restore the earlier scheduling or `?fastMove=1` to select the default explicitly. The main thread can terminate this worker on cancellation or source invalidation. The cooperative fallback and main-thread meshing still yield as before. Ordinary packed Float32 positions can be copied in one typed-array operation per chunk. Indexed input still expands in triangle order. The distance calculation and atomic publication are unchanged.

The local Move benchmark exercises actual XR input handlers with a Node worker shim. It blocks out a nose on the 64³ sphere, refines the edited copy and tests two pulls against that same 127³ source. Each pair starts from an identical archive. Timing begins at release and ends when the tool stops processing, with 1 ms polling. Three pairs per case alternate order. The preview column gives the median of each run's maximum held update on the candidate. Each held sequence uses 18 poses.

| Grid | Radius | Displacement | Preview update ms | Median release ms | Improvement |
| --- | ---: | ---: | ---: | ---: | ---: |
| 64³ | 0.300 | 0.085 | 0.02 | 204.7 → 167.1 | 18% |
| 127³ | 0.150 | 0.040 | 0.02 | 268.4 → 208.4 | 22% |
| 127³ | 0.065 | 0.018 | 0.02 | 157.9 → 133.0 | 16% |

All 18 runs matched the native data and expanded positions and normals for their case after release and Undo. Redo restored the same final hashes. The figures include thread startup, worker transfer, reconstruction and display publication. The source report is `work/vr-face/move-1797600805381.json`. This is a smaller workload than the long manual headset pulls.

### Desktop browser check

Headless Chromium 158 ran the existing 64³ sparse WebGL fixture in `scripts/persistent-move-browser.html`. Each case used one warm-up and three alternating baseline/candidate pairs. The values are medians of the editor's Move commit wall time, which excludes controller polling and display scanout. Each run verified a changed source and native round trip. The separate browser smoke test also checked cancellation and Undo/Redo with indexed rows enabled.

| Pull | Changed voxels | Commit ms | Worker wait ms | Commit reduction |
| --- | ---: | ---: | ---: | ---: |
| Single | 3,208 | 526.0 → 407.8 | 338.6 → 244.3 | 22% |
| Mirrored | 7,097 | 756.0 → 453.3 | 636.4 → 319.3 | 40% |

The browser probe and raw timings are in `work/vr-face/browser-move-probe.mjs` and `work/vr-face/browser-move-probe.json`. The worker wait fell in all six comparisons. A new tracked Quest run is needed to quantify the effect on headset frame delivery and on the multi-second Move commits seen during the hands-on trial.

## Clay experiments

Foreground row reuse now also covers Scrape, Inflate and Flatten. Their staged release behavior is retained. The tests exercise repeated mirrored edits and exact undo and redo with the following two experiments.

- `?localClayMesh=1&indexedLiveMesh=1` reuses indexed geometry. The cache records triangle corner offsets. When publishing, the mesher remaps referenced vertices separately for retained and newly extracted triangles. It preserves the original corner order and discards unused vertices. A change of representation or an exhausted 16-bit index range falls back to a complete extraction.
- `?localClayMesh=2` splits each X row into four-cell runs. A change near an end of a row can leave the far end untouched. Normal sampling and clipped chunk boundaries still use the original halo.

The paced 90 Hz controller simulation compares each candidate to whole-row reuse alone at the same grid. Each value is the median of three alternating run statistics. The first and continuous columns measure p95 time to a nearby publication in ms. The test omits GPU submission.

| Grid | Candidate | First p95 | Continuous p95 | CPU p99 | Peak tracked MiB |
| --- | --- | ---: | ---: | ---: | ---: |
| 64³ | Indexed rows | 3.49 → 3.11 | 14.25 → 13.41 | 5.55 → 4.86 | 5.29 → 1.99 |
| 64³ | Short runs | 3.79 → 3.63 | 14.62 → 14.33 | 5.02 → 5.10 | 5.29 → 5.32 |
| 128³ | Indexed rows | 5.26 → 3.67 | 18.35 → 15.95 | 6.74 → 6.22 | 21.13 → 7.58 |
| 128³ | Short runs | 4.43 → 4.18 | 18.04 → 16.81 | 7.12 → 6.53 | 21.13 → 21.24 |
| 192³ | Indexed rows | 39.06 → 13.81 | 41.22 → 35.58 | 8.41 → 6.90 | 48.15 → 17.27 |
| 192³ | Short runs | 40.44 → 32.13 | 39.02 → 41.45 | 8.56 → 7.73 | 48.15 → 48.27 |

All 864 scripted presses committed. All 6,264 changed samples were covered. The 36 final and Undo signatures also matched the earlier Quest replay at the corresponding grids. At 192³ the indexed row comparison had substantial run-to-run variation. One pair got slower and two improved. The smaller runs made sustained lag slightly worse at 192³. Prefer testing indexed rows next on the headset. Keep these experiments optional until the tracked and long-session checks pass.

## Reproduction

The complete project check passed all 1,942 tests. The quick suite passed all 21 tests. The browser smoke test covered ordinary and mirrored sparse Move, exact cancellation, Undo/Redo and native reopening.

```sh
npm run benchmark:vr-move
INDEXED_COMPACT=1 npm run benchmark:vr-move
VR_FACE_DETAIL=1 npm run benchmark:vr-clay -- paced
npm run benchmark:vr-clay -- report work/vr-face/paced-1797600858032.json
VR_FACE_DETAIL=1 npm run benchmark:vr-clay -- serve
FAST_MOVE=1 LOCAL_CLAY_MESH=1 INDEXED_LIVE_MESH=1 node scripts/sparse-move-browser-smoke.mjs
FAST_MOVE=0 node scripts/sparse-move-browser-smoke.mjs
```

Use the JSON path printed by a new run when repeating the report command. The server prints the Quest URL with `?detail=1`. The headset procedure is in [VR facial sculpting](VR_FACE_PERFORMANCE.md#repeating-the-headset-test). For manual testing of the fast worker with indexed rows, open the full editor with `?fastMove=1&localClayMesh=1&indexedLiveMesh=1`. The scripted Clay replay does not measure Move releases.

## Quest session and capacity study

On 19 December 2026, the full Quest 3 editor ran with fast Move, row reuse and indexed geometry together. Capture began during the session. The 422 samples span 430.2 seconds and average 67.7 XR callbacks per second at a 90 Hz target. This session has no paired baseline. The local recording is `work/vr-face/quest-fast-1797601419-final.json`.

- During coarse shaping the seven distinct sampled Move completion times had a median of 1.67 seconds. The roughly one-second sampling interval can miss gestures.
- At the worst observed Clay backlog the oldest pending chunk was 1.94 seconds old. The brush radius was 0.5 on a layer with 128³ starting spacing. That sample recorded a 255.5 ms brush update and a 190.4 ms expansion, including 165.5 ms rebinding existing data. The rebind includes Undo, paint and mask channels, mesh and other bookkeeping. Profile these separately before changing allocation or scheduling.
- From 330 to 390 seconds the tracked mesh stayed at 1,138,417 triangles. Every sampled queue was empty. The callback rate averaged 59.5 Hz and the renderer reported 484 to 1,114 draw calls per sampled frame. Measure submission and GPU costs separately. Test batching unchanged neighboring chunks while retaining independent near-brush updates, clipping and picking. The samples alone cannot establish the cause of the lower rate.

The previous 1,000,000-triangle limit blocked recovery in the live tab. With the updated recovery worker the editor saved 9.9 MiB. The native validator counted 1,178,548 triangles across two sparse layers, while the display mesh had 1,178,545. Admission uses the field count. The backup passed checksum verification and a byte-identical native round trip. Local Chromium also imported, rebuilt and downloaded it with both default and experimental settings. Every voxel matched after accounting for implicit default pages.

### Testing larger projects locally

The editor now allows **3,500,000 native triangles**. The exact boundary regression includes a hidden layer, rejection after adding another isolated sample, and refusal of an over-limit archive on open. Older builds can reject larger files. The 256 MiB working limits, file layout and independent export limits are unchanged.

An isolated Node build raised only the project triangle limit to 2,000,000 for the following comparison. The two synthetic cases each use one 192³ sparse field with 27 disjoint spheres. The sphere centers are 31.5, 95.5 and 159.5 along each sample axis. The radii are 22.1976318359375 and 25.62628173828125 samples, with positive distances beyond four samples left implicit. Each case starts from a fresh native archive, applies one radius 0.09 Clay dab, captures recovery data, reopens it, undoes the dab and tests a radius 0.12 Move pull by 0.035 units on a surface vertex. Tests ran on copies. The larger synthetic cases exercise capacity rather than face sculpting realism.

| Display triangles | Non-indexed geometry MiB | Indexed geometry MiB | Indexed session including recovery reservation MiB | Original Move with indexed geometry |
| ---: | ---: | ---: | ---: | --- |
| 1,178,545 across two layers | 80.92 | 21.22 | 73.12 | Passed on the 1,097,709-triangle active layer |
| 1,492,992 | 102.52 | 26.99 | 105.20 | Memory refusal |
| 1,997,784 | 137.18 | 35.99 | 136.54 | Memory refusal |

Clay, recovery re-encoding, reopening and Undo passed in all six cases. The original non-indexed path refused Move in all three. These figures describe editor accounting. Browser process memory, GPU allocations and sustained headset frame rates require separate measurements.

### Move memory prototype

The original Move path (`compactMove=0`) estimates 48 bytes per triangle corner across the entire active layer before building its distance index. At 1,997,784 triangles, that alone comes to 274.35 MiB. Reducing the brush radius reduces patch storage but leaves this estimate unchanged.

A second isolated build reused both 32-bit radix sort code arrays as one 64-bit ray-distance buffer after sorting. It tracked winding during intersection, sorted absolute distances to retain the ambiguity test and reset both counters on retries. The experimental estimate charges 53 bytes per triangle for expanded positions, changed flags and four 32-bit sort arrays, plus 48 bytes per padded leaf for hierarchy boxes, 24 bytes per affected sample for patch staging and 8 MiB for other overhead. That last allowance still needs validation. The existing 256 MiB guard remained in force.

At 1,997,784 triangles the estimate including the small patch was 121.24 MiB against 153.35 MiB available. All three indexed probes completed a Move, native reopen, Undo and Redo with matching voxel digests. The largest pull took 2.10 seconds in one local cooperative run. This prototype is outside the editor build. Before considering a larger default, verify parity on ambiguous surfaces, mirrors, masks, paint, cancellation and long pulls, measure peak allocation, and compare paired Quest runs. Local probe scripts and results are under `work/vr-face/probe-budget.*` and `work/vr-face/probe-compact.*`.

## Compact Move, sparse growth and XR batching

At the time of this study the editor admitted **1,500,000 native triangles** across the whole project. Pliant 0.10.13 adopted the 2 million candidate. Pliant 0.10.14 raised the project limit to 2.5 million, 0.10.15 to 3 million and 0.10.16 to 3.5 million. Keep the 256 MiB working guard, separate export limits, native format and 64³ → refined copy workflow. A file from a raised-limit experiment may fail to open in the regular editor.

New sessions use indexed live geometry, compact Move, fast Move worker scheduling, faster sparse growth and faster broad Clay strokes. To isolate worker scheduling, compare the default URL with `?fastMove=0`. To restore the settings before the original three defaults changed, use `?indexedLiveMesh=0&compactMove=0&fastGrowth=0&fastMove=0&fastClay=0`. XR batching and mesh row reuse remain opt-in.

### Move reconstruction

`compactMove=1` gives the worker one expanded Float32 position buffer in triangle order. Ownership transfers to the worker, which deforms it in place. The live chunk attributes remain owned by the editor. Sparse reconstruction reads only pages touching the clipped sample regions, including the normal halo and reflected region. The mask still covers the entire source. Sparse candidates share unchanged pages through the existing two-sided copy-on-write mechanism. Admission still reserves the full candidate. Worker cancellation continues to terminate the job. A snapshot that would exceed the remaining budget falls back to cooperative reconstruction before allocating any worker input.

For T triangles, let B be the next power of two at or above ceil(T/8). The compact estimate includes 36T bytes for positions, T for flags, 16T for four radix arrays, 48B for hierarchy bounds, 8T for possible numeric sort scratch and 8 MiB of **estimated** overhead. The latter covers small allocations and does not measure engine memory. The two code arrays become one Float64 distance buffer after sorting. Counting oriented hits separately permits sorting by positive distance, checking coincident intersections and resetting both hit count and winding on retries. The retained index arrays occupy 49T + 48B bytes.

Both backends account for 24 bytes per potentially affected sample for the full patch and its history copy. The worker also reserves field and mask copies. Move admission includes the source, candidate, channel remapping, geometry including index buffers and history staging. The reported peak is an editor estimate across stages. Process memory also includes code, workers, heap space and other allocations.

### Stable geometry

`batchChunks=1` applies to the active sparse layer in the separate view during XR rendering. A tile spans up to 2 × 2 × 2 globally aligned chunks. After 12 unchanged frames the renderer can prepare up to three tiles per idle frame, checking a 0.6 ms deadline between attempts. A single merge can overrun that deadline. Batch arrays are limited to 1 MiB per tile and 24 MiB total, with an additional 8 MiB of working headroom. The editor counts the arrays and releases them before Move, on layer changes, on leaving XR and on disposal.

The renderer uses one member to draw a merged tile and hides its other members for the synchronous draw only. A `finally` block restores each original geometry and visibility before the next editor operation. Updates immediately discard affected tiles. Incompatible attributes, paint or mask buffers, transparent materials, mixed representations and oversized tiles retain independent submissions. Replacement geometry can refit the affected branch of the chunk spatial index. An insertion or removal rebuilds the tree. Larger culling bounds can submit more off-screen triangles, so compare GPU load as well as calls.

### Sparse Clay expansion

`fastGrowth=1` keeps completed voxel actions in their original strides and updates their bounds at growth. Replay and boundary checks translate indices directly into the current lattice, even after multiple expansions. Pending writes and mergeable stamp patches still use current indices. Mask and paint snapshots move in X spans split at source rows and destination page boundaries. The destination pages remain subject to the usual allocation checks. Diagnostics split rebinding into channels, history, mesh preparation and publication. Mesh preparation was a small fraction of the test case, so the existing growth boundary and normal-halo checks remain in force.

### Reproduction

Run each benchmark separately for timing. The capacity script copies compiled test modules to a fresh directory inside `work/vr-face` and selects the larger sphere fixture with `--2m` at the normal project limit. Set `VR_FACE_ARCHIVE` to a **copy** of a sparse project to replace the sphere fixture. Each representation uses the same sampled point. The script checks edited and reopened field digests, recovery, Undo and Redo, ignoring only extra all-default resident pages. It samples process RSS every 4 ms and on progress, so short peaks may be missed. Results are stored locally.

```sh
COMPACT_MOVE=1 npm run benchmark:vr-move
node --expose-gc scripts/benchmark-vr-capacity.mjs
node --expose-gc scripts/benchmark-vr-capacity.mjs --2m
node --expose-gc scripts/benchmark-vr-growth.mjs
VR_FACE_BATCH=1 npm run benchmark:vr-clay -- desktop
VR_FACE_BATCH=1 npm run benchmark:vr-clay -- serve
node scripts/sparse-move-browser-smoke.mjs
COMPACT_MOVE=0 FAST_GROWTH=0 INDEXED_LIVE_MESH=0 node scripts/sparse-move-browser-smoke.mjs
npm test -- sculpt-defaults compact-move chunk-batches fast-growth
```

The original Move benchmark disables indexing and compact reconstruction to compare `fastMove=0` with `fastMove=1`. Use `INDEXED_COMPACT=1` for the same comparison with indexing and compact reconstruction enabled. Use `COMPACT_MOVE=1` separately to compare the two reconstruction paths with indexing and fast scheduling enabled.

The batch replay pairs whole-row reuse with indexed rows, then indexed rows with and without batching. Both sides of the second comparison warm up for 60 frames. Browser reports include actual WebGL calls from the renderer. Run the [tracked Quest protocol](VR_FACE_PERFORMANCE.md#repeating-the-headset-test) in a separate session to assess sustained performance. Include long pulls, mirrored features, painted and masked surfaces, radius 0.5 Clay expansion, edits immediately after growth and a 30-minute session with memory and compositor traces.

### Paired desktop WebGL replay

On the M5 Pro in headless Chromium, the 36 runs committed 864 out of 864 strokes and covered all 6,264 changed samples. Native data, expanded triangle positions and normals and Undo/Redo signatures agreed within each resolution. Each entry is the median of three runs. Times are milliseconds. The source is `work/vr-face/desktop-1797603473632.json`. The replay ran alongside other local checks, particularly during 192³ batching. Use the latency results as observations under variable load. The replay preceded the final separation of batch preparation from drawing.

| Grid | Change | Calls p50 | First p95 | Continuous p95 | CPU p99 | Callback p95 | Queue p95 | Peak tracked MiB |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 64³ | Add indexing to rows | 34 → 34 | 3.1 → 2.1 | 21.8 → 21.2 | 3.8 → 2.8 | 20.6 → 20.0 | 59.6 → 54.8 | 5.29 → 1.99 |
| 128³ | Add indexing to rows | 82 → 82 | 64.3 → 66.2 | 128.0 → 132.7 | 7.0 → 5.5 | 69.8 → 70.4 | 253.8 → 213.9 | 21.18 → 7.59 |
| 192³ | Add indexing to rows | 209 → 209 | 281.2 → 283.9 | 279.6 → 170.9 | 9.1 → 7.6 | 148.3 → 150.8 | 972.4 → 862.4 | 48.18 → 17.28 |
| 64³ | Batch indexed rows | 34 → 22 | 2.0 → 1.9 | 20.9 → 21.2 | 3.3 → 3.4 | 19.9 → 19.7 | 57.5 → 54.7 | 1.99 → 2.45 |
| 128³ | Batch indexed rows | 82 → 58 | 72.2 → 66.1 | 135.2 → 128.6 | 5.5 → 5.1 | 71.2 → 67.0 | 213.7 → 211.7 | 7.59 → 9.09 |
| 192³ | Batch indexed rows | 209 → 83 | 343.2 → 430.0 | 310.9 → 279.8 | 8.1 → 8.4 | 233.4 → 220.2 | 1113.0 → 1200.3 | 17.28 → 22.17 |

Indexing reduced tracked memory by about 62–64% but missed the 25% first-feedback goal at 128³ and 192³. Batching reduced calls at every grid. At 192³ first feedback and queue age both worsened in the loaded run. Neither result establishes Quest frame delivery.

### Settled views and browser edits

The final implementation ran in separate headless Chromium contexts with the other checks stopped. The 640 × 480 WebGL view framed the whole project. Both sides used indexed geometry. The cache was prepared before timing. Each side had six warm-up frames and 24 measured callbacks per pair. The sculpture copy used three alternating pairs and the 192³ sphere array used one pair. The table reports median trial statistics in milliseconds. The synthetic scene used a separate 2 million limit.

| Scene | Triangles drawn on both sides | Calls | Added MiB | Draw CPU p95 | Callback p95 | Callback p99 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Saved sculpture copy | 1,178,545 | 548 → 162 | 19.47 | 1.0 → 0.6 | 811.3 → 583.2 | 827.3 → 594.8 |
| 27 spheres | 1,997,784 | 1,512 → 642 | 23.89 | 2.2 → 1.3 | 943.7 → 945.5 | 947.3 → 953.3 |

On the copy, the third pair went the other way, from 811.3 to 1,020.2 ms at p95. Draw calls fell consistently, but the callback times varied widely and the largest scene showed no improvement. These are desktop WebGL submission and callback measurements. They omit stereo, tracking and the Quest compositor.

Both scenes then accepted a Clay dab and a compact worker Move. Move commit took 1,009 ms on the copy and 1,838 ms on the sphere array, including maximum foreground slices of 16.0 and 25.2 ms. Native reopen succeeded. Redo restored the edited archive digest after each tool. The raw observations are in `work/vr-face/next/copy-stable.json` and `candidate-stable.json`.

### Paired Move and growth timings

The Node simulation used the XR gesture with 18 held updates, a module worker, fast Move and indexed live geometry. Each row compares three alternating pairs with compact reconstruction off and on. Release includes publication. Native, expanded geometry and Undo signatures agreed across all 18 trials. Redo restored the edited state. The fixed allowance for the compact index raises the estimate on the smallest scene.

| Grid | Radius | Changed voxels | Median release ms | Estimated peak MiB |
| --- | ---: | ---: | ---: | ---: |
| 64³ | 0.300 | 3,335 | 158.1 → 155.2 | 7.60 → 11.81 |
| 127³ | 0.150 | 2,323 | 203.9 → 192.9 | 33.05 → 23.84 |
| 127³ | 0.065 | 451 | 144.9 → 130.5 | 32.92 → 23.52 |

The Clay stress test started at 128³ with a 0.5 radius, twelve prior Clay actions and two dabs in the open stroke. The third dab crossed the positive X boundary. The second fixture also had two mask and two paint actions. The medians below compare three alternating pairs each, in milliseconds. The dab includes field editing and expansion, excluding the later mesh drain. Final, Undo and Redo archives matched between paths.

| Channels | History | Mask and paint | Mesh preparation | Expansion | Whole dab |
| --- | ---: | ---: | ---: | ---: | ---: |
| Empty | 8.47 → 3.02 | 0.06 → 0.11 | 0.24 → 0.21 | 13.42 → 8.16 | 59.10 → 42.26 |
| Mask and paint | 8.83 → 3.07 | 17.37 → 10.27 | 0.24 → 0.22 | 31.48 → 18.43 | 77.05 → 66.59 |

Boundary validation still took about 4.2 ms. Even after the change a whole stress dab exceeds the 11.1 ms interval at 90 Hz. The two local reports are `work/vr-face/move-1797604380390.json` and `work/vr-face/growth-1797604390226.json`.

### Capacity and memory checks

Each Node capacity run used the same point per scene for a radius 0.09 Clay dab and, after Undo, a radius 0.12 Move with 0.035 displacement. Each configuration ran once. Clay time includes the mesh drain. Compact worker and cooperative Move produced the same field, reopened correctly and passed Undo and Redo. Clay, recovery and history checks passed in all twelve configurations. The table shows the indexed compact worker trials and the forced cooperative Move times.

| Triangles | Mesh MiB | Clay ms | Move worker ms | Move cooperative ms | Reconstruction MiB | Editor peak estimate MiB | Sampled process RSS before → peak MiB |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1,178,545 | 21.22 | 22.6 | 502 | 995 | 84.09 | 125.42 | 380.55 → 448.36 |
| 1,492,992 | 26.99 | 29.3 | 1,108 | 1,546 | 107.27 | 168.48 | 405.69 → 491.28 |
| 1,997,784 | 35.99 | 40.4 | 958 | 1,325 | 136.68 | 219.62 | 437.52 → 544.33 |

With indexing alone, the sculpture copy fell back to cooperative Move at 618 ms and a 192.20 MiB estimate. Both sphere arrays refused Move. With compact reconstruction alone, the non-indexed configurations refused Move on all three scenes. The 1,997,784-triangle mesh alone occupied 137.18 MiB without indexing. The 256 MiB check remained active. Its estimate does not bound process RSS, browser heap or GPU memory. The three reports are in `work/vr-face/capacity-YCKpam`, `capacity-zM3Whu` and `capacity-yidjES` as `results.json`.

### Larger pulls near the candidate limit

A local follow-up used the same 1,997,784-triangle array, selected a vertex near (0.42, 0, 0) and pulled along positive Z. Each trial started from the original archive. Both indexed compact backends agreed on the edited voxels, native reopen, Undo and Redo. Times are single observations. See `work/vr-face/next/broad.mjs` and `work/vr-face/capacity-onYZZ8/results.json`.

| Radius | Pull | Mirror X | Samples | Changed voxels | Worker seconds | Cooperative seconds | Editor peak estimate MiB |
| ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 0.15 | 0.055 | Yes | 37,700 | 8,344 | 2.15 | 2.93 | 219.97 |
| 0.30 | 0.120 | No | 96,492 | 31,531 | 5.13 | 8.99 | 220.94 |
| 0.30 | 0.120 | Yes | 192,984 | 63,251 | 16.60 | 16.50 | 222.45 |

The largest mirrored pull finished at 1,997,932 triangles. Reconstruction latency remains too high for repeated broad pulls. Block out broad forms on the coarse layer before refining a copy. Prioritize reducing the cost per reconstructed sample for large regions in the next Move experiment.

### Verification and rollout

Before the default change, the quick suite passed 21 tests and the focused suite passed 222. Another 65 tests passed with the experimental settings forced for sparse, rotational and persistent Move. The browser smoke covered sparse and mirrored pulls, cancellation, native round trips and Undo/Redo. The full `npm run check` passed formatting, lint, strict types, production build and all 1,953 tests in an isolated copy with identical source, scripts and tests. This kept the existing preview and its worker URLs intact.

The default change passed all 1,955 tests in the isolated build. Chromium checked both the plain URL and all three opt-outs, including mirrored Move, cancellation, Undo, Redo and native reopening. In a separate local check, a copy of the 1,178,545-triangle project completed Clay and compact worker Move with no switches, matching the edited field after reopening and Redo.

Following [hands-on feedback](VR_FACE_PERFORMANCE.md#quest-sculpting-switches), indexed geometry, compact Move and faster Clay expansion are now enabled by default. Indexing has the clearest memory benefit for detailed sculpts. Batching costs extra memory and still needs paired frame measurements. The follow-up benchmarks in this section ran locally. For longer-term validation, repeat the tracked comparisons at 90 Hz on Quest 3 and complete the 30-minute controller session, including frame and memory traces, recovery, export and checks for missed presses.
