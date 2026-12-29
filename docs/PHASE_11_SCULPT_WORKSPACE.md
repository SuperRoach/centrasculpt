# Phase 11 · Sculpting workspace and performance

[Sculpt enclosure detail, paired grips, MCP and measured limits](PHASE_11_SCULPT_DETAIL.md)

[Continue Phase 11 with the remaining work and acceptance checks](PHASE_11_CONTINUATION.md)

13 December 2026 · Local implementation on b591cc2 with the existing fit, export and capacity changes in the working tree. The measurements below use the pre-Phase 11 working tree for comparison. Headset and first-time user validation remain open.

## First five minutes

1. Start with the sphere. Click once for a dab or drag to add clay. Choose **Subtract** to cut a groove, then **Smooth** to soften one edge. Change **Brush Radius** and try a smaller stroke. **More brushes** exposes the remaining modes.
2. Right-drag to orbit. Use **Frame sculpture** if the work moves out of view. Toggle **Layers** to make room. Try **Undo** and **Redo**.
3. Save with the header button. **Saved in browser** means the Library has a local copy. A recovery checkpoint is separate. Download a portable `.form` backup for another browser or device.
4. **Build** brings the layer panel back and links to Enclosure, Components, Primitives and Assembly. **Sculpt** returns to the brush. Switching layouts keeps the same project and history.
5. Dismiss tips with × or restart them from **Pliant → Replay sculpting tips**. Progress follows actions in any order, including actual clay commits. This resets desktop tips only.

### First visit in VR

As of 0.10.17, point either controller at **Left hand** (blue) or **Right hand** (amber) and press its trigger. Choose the hand you want to sculpt with. The Support hand turns the work. Its four arrows show Undo, Redo, the Tool wheel and Layers. A missed tap keeps your current hand assignment. You can change it in the headset with **Swap Tool / Support**.

Tap **?** to try a separate practice sphere or start working to dismiss the invitation. Both prompts appear once per browser profile across Studio and headset Passthrough. You can start fresh from **World → Preferences → Start sculpting tutorial** at any time.

Make two eyes with the Tool trigger. For the smile, hold the Support trigger first to switch to Subtract. Keep it down while dragging with the Tool trigger. Release both triggers, hold Support grip, turn the face and release. **Learn more** offers brush size, smoothing and Undo in any order. Choose **Finish** to save a new Library copy or leave without saving. Either way your project stays open. **Exit** ends practice early and discards the practice sphere.

### Choosing detail

| Goal | Action | Cost and limits |
| --- | --- | --- |
| Extend a shape | Continue adding to sparse clay | Growth preserves spacing. It shares untouched pages until a write, with conservative memory admission. Logical bounds and memory limits still apply. |
| Add a small feature | Choose **Place detail sphere**, then click the active surface. Escape cancels. | A scaled 64³ clay layer has its own spacing and history. It costs a layer. Undo removes it. Inspect joins before printing. |
| Use finer strokes across a layer | Choose **Refine a copy** on independent additive sparse clay | A 64³ starting lattice becomes 127³. The original is hidden and retained. Undo returns to it. An initial resolution over 96, dependencies, locked sources or insufficient budget can prevent refinement. |
| Assess a cut | Check Boolean preview spacing and the detail cap | A draft or capped preview can obscure small clearances. Check the actual export and print diagnostics separately. |

Refinement doubles the signed lattice origin and maps each dimension to `2d − 1`. The original samples land on even indices. Midpoints interpolate the field, mask and paint, including data outside occupied SDF pages. It creates room for later edits. It cannot recover features absent from the input. Memory use can grow substantially even for a sparse layer. Fine brush radii below 0.12 are session settings. Reopening uses the established file-compatible minimum for the brush setting and preserves the geometry.

## Engineering decisions

- The [Boolean baseline](PHASE_8_9C_BOOLEAN_RENDERING.md) already culls cutters and limits eligible moves to affected regions. The new colour pass shares evaluation of a cutter at one position and reuses exact repeated vertex colours within a chunk. Cache misses evaluate normally. Source order and tie handling stay intact.
- [Phase 9](PHASE_9_CLOSURE.md) established sparse clay, fixed spacing and signed growth. Growth now detaches shared raw pages on first write on either side. Non-indexed extraction reuses scratch storage and avoids temporary corner arrays. There is no change to the file format.
- [Paging](PHASE_10_1_SPARSE_PAGING.md), [indexed geometry](PHASE_10_3_10_4_INDEXED_LIVE_MESH.md), [background extraction](PHASE_10_5_BACKGROUND_MESHING.md) and the [contiguous reader](PHASE_10_6_HARDWARE_PERFORMANCE.md) retain their prior opt-in status. Keep [exact masters](PHASE_10_2_EXACT_MASTERS.md). Phase 10.6 found that faster extraction alone did not reliably improve Quest frame tails.
- Snapshot validation runs at slice boundaries, including after yielding. The Library commits before optional thumbnail generation. A changed project, failed preview or stale write token can skip the preview. The previous image may remain. Loading prioritises active and visible meshes while still finishing staged validation before replacing the open project.
- MCP `scene_summary` exposes layer and source triangle counts and limits, tracked bytes, active dimensions and spacing in mm, pending reconstruction and preview state. Use these before adding more sources or interpreting a draft. Tracked bytes are an estimate. The existing approval, transaction and fit workflows remain in place.

## Measurements

Apple M5 Pro, macOS arm64, Node v26.8.1. Times in milliseconds. These are separate workloads. No browser storage, headset frame rate or end-to-end save claim follows from these numbers.

### Editable projects

One warmup and five measured runs per fixture, medians. Setup times the editor constructor after decode. Each run checks canonical reopen and resave byte equality. The rail and enclosure inputs also match across builds. Fresh starters get new IDs.

| Project | Snapshot before → after | Editor setup before → after |
| --- | ---: | ---: |
| Starter 64 | 0.59 → 0.15 | 23.60 → 20.66 |
| Starter 128 | 1.77 → 0.38 | 84.87 → 73.96 |
| Electronics, 20 sources | 52.03 → 1.61 | 1057.78 → 949.68 |
| Rail bevel 015 | 59.90 → 1.35 | 1017.49 → 915.00 |
| Rail bevel | 61.51 → 1.13 | 1033.41 → 911.54 |
| Rail stronger retention | 60.78 → 1.15 | 1023.80 → 910.74 |

The short rail copies went from 500 recovery-key checks to two. Longer copies still check at each yield. Rail encoding went from 336–344 to 344–345 ms and decoding from 347–350 to 350–354 ms. These costs still dominate snapshot copying. A future codec change should measure the whole Library transaction, including peak memory and cancellation.

### Boolean preview and sparse strokes

Boolean times are cumulative from the start of an edit, with one warmup and three measured repeats. All field, mesh and colour hashes matched across the four fixtures, including intermediate cutter poses.

| Live preview | Median before → after | Time saved |
| --- | ---: | ---: |
| Box, settled | 171.35 → 147.72 | 13.8% |
| Electronics, first draft | 291.59 → 153.12 | 47.5% |
| Electronics, settled | 3886.53 → 2193.66 | 43.6% |
| Repeated cutter, first draft | 136.19 → 46.80 | 65.6% |
| Repeated cutter, settled | 375.32 → 212.25 | 43.4% |
| Moving cutter, five subsequent edits | 130–181 → 99–158 | 12.8–24.1% per edit |

Sparse timings include the stroke and draining the mesh queue. The 1 mm traces reproduced the original meshes, topology, dimensions and origins in every case. Each timing column contains the baseline followed by two separate runs of the changed code. The island cases contain just five strokes each, so their tail is the slowest stroke.

| Trace and span in mm | Strokes | p50 · base / run 1 / run 2 | p95 · base / run 1 / run 2 | p99 · base / run 1 / run 2 |
| --- | ---: | ---: | ---: | ---: |
| Compact 128 | 132 | 12.67 / 13.09 / 11.65 | 21.22 / 21.05 / 21.89 | 30.39 / 34.67 / 42.48 |
| Tube 100 | 15 | 8.60 / 9.51 / 9.17 | 17.98 / 20.56 / 16.26 | 17.98 / 20.56 / 16.26 |
| Tube 500 | 72 | 9.62 / 9.43 / 9.32 | 15.27 / 14.08 / 14.19 | 34.92 / 19.75 / 20.02 |
| Tube 1000 | 143 | 8.96 / 10.36 / 9.87 | 15.52 / 17.17 / 17.45 | 22.46 / 20.14 / 18.72 |
| Branch 100 | 27 | 8.13 / 10.67 / 8.69 | 11.54 / 15.22 / 12.13 | 15.29 / 21.51 / 19.28 |
| Branch 500 | 134 | 8.26 / 10.10 / 8.81 | 13.97 / 16.34 / 14.90 | 20.06 / 20.33 / 24.45 |
| Branch 1000 | 268 | 9.07 / 10.89 / 9.71 | 17.90 / 20.37 / 18.12 | 27.01 / 22.91 / 21.77 |
| Islands 100 | 5 | 9.87 / 14.22 / 12.96 | 15.59 / 19.74 / 19.27 | 15.59 / 19.74 / 19.27 |
| Islands 500 | 5 | 7.94 / 9.89 / 8.82 | 8.05 / 12.85 / 9.23 | 8.05 / 12.85 / 9.23 |
| Islands 1000 | 5 | 7.94 / 9.93 / 10.71 | 8.55 / 11.09 / 17.31 | 8.55 / 11.09 / 17.31 |

Several tails regressed in the first run, including compact p99 and 1 m branch p95. Treat sparse speed as unresolved. Repeat alternating builds under the same thermal conditions before attributing a change to growth, extraction or scheduling.

## Functional verification

The release check passed 1,895 tests across 140 files. Production Chromium covered all seven guide actions, short taps and drags, layout changes, Enclosure and Components navigation, refinement and Undo, detail placement and Library save. Separate browser suites covered sparse persistence, recovery, CSG, Move and Cut All.

The development proxy now forwards the existing authenticated editing permission request. The bridge still checks the approved editor and project. The integration test waits for the permission response before reopening the automatically collapsed status panel. The model-only MCP run passed eight scenarios with 116 calls including expected refusals, native round trip, corrupt import, cancellation and component refit after reopening. The reopened scene reported 20 of 24 layers and a capped Boolean draft pending, a reason to wait before assessing the final cuts.

The same development-browser test observed a roughly 0.81 s portable download and 10.64 s import and open of its 29,290-byte electronics fixture, with 55 long tasks and a longest task of 266 ms. The full test suite was running concurrently. This is a single loaded observation, with browser automation and no paired browser baseline. It flags a loading issue worth isolating. The native numbers above cover only parts of that path.

## Reproduction

Run from the repository root. The native benchmark accepts any number of local projects after `--` and includes two generated starters. The enclosure fixture defaults to `work/phase-8-9a/electronics-default-20-compact.form`. Set `BOOLEAN_BENCH_ENCLOSURE` to use a different local file. The sparse benchmark needs the local Phase 8.3 trace. Keep output paths distinct for each build.

```sh
npm run test:quick
npm run check
npm run test:studio:browser
node scripts/sparse-persistence-browser-smoke.mjs
node scripts/sparse-csg-browser-smoke.mjs
node scripts/sparse-move-browser-smoke.mjs
CENTRA_COMPONENT_REPORT=work/phase-11/components node scripts/component-mcp-smoke.mjs --model-only

mkdir -p work/phase-11
STUDIO_REPORT=work/phase-11/native.json npm run benchmark:studio
BOOLEAN_BENCH_FIXTURES=box,enclosure,repeated,moving node scripts/benchmark-boolean-rendering.mjs work/phase-11/boolean.json
node scripts/benchmark-sparse-persistence.mjs work/narrow-band-perf/cost-aware/growth-exact-3-narrow-cap8-1-1.json work/phase-11/sparse.json
npm run benchmark:studio:compare -- work/phase-11/before.json work/phase-11/boolean.json
```

Use the comparison command with any matched pair of native, Boolean or sparse reports. It checks fixture coverage and output identity before reporting changes. Keep local project files and raw logs outside version control.

## Remaining validation and engineering work

- Give a new user the task of making a face with two eyes and a mouth, inspecting the back, undoing one edit and saving it. Record first successful stroke, wrong actions, help requests, successful reopen and completion within five minutes. Repeat independently on desktop and Quest with both controller roles. Automated interaction tests do not measure learnability.
- Repeat the [hardware protocol](PHASE_10_6_HARDWARE_PERFORMANCE.md) on Quest. Pair identical compact and branch traces at matched refresh, measure queue age, frame p95/p99, dropped frames and memory through a 30-minute session. Check tracking loss, menu overlap, small brush control, recovery and reopen. Keep experimental defaults unchanged until those results are available.
- The existing performance capture now includes sparse application, growth and publication timings plus the latest Library preparation, store and optional thumbnail times. Compare first input through visible change and save through verified reopen. Sampling and queue age are proxies for controller-to-display latency.
- Still open are incremental encoded records, deferred hidden meshes, finer scheduling within a chunk, interaction during staged loading, separate higher-detail Boolean inspection, guided enclosure creation and headset menu target revisions. Physical fit needs a printed sample.
