# Phase 11.5 · Responsive Boolean editing and local inspection

14 December 2026 · Uncommitted changes over clean main at cd183a1. See [creating grips](PHASE_11_SCULPT_DETAIL.md) and the [continuation plan](PHASE_11_CONTINUATION.md).

## Using it

Select a visible enclosure sculpt region in Sculpt. Choose **Inspect local Boolean** below the region settings. Check the step, estimated work and available memory, then **Build inspection**. Drag to orbit, scroll to zoom. **Cancel inspection**, Escape or **Back to sculpt** returns to the same camera, layer and project. This desktop viewer is read-only and has no MCP endpoint. Quest retains the existing stroke and layer controls. No new headset menu or on-device inspection was tested.

- A **draft** is temporary and can hide fine marks. The **settled preview** rebuilds the scene within the selected cap and existing work budget. Brush diameter divided by world step gives samples across a stroke. For independent sparse clay the refine control now shows the proposed world and calibrated step, full-occupancy field cost and preview cap. The hidden original stays in history and out of visible export.
- **Inspection** evaluates just the selected printable part using the existing ordered part sources, including hidden cutters, sibling effects, cavity, mating exclusions and through-opening extensions. Other printable parts are excluded. The world-aligned cube encloses the transformed region, with two extra samples per side for gradients and interpolation. The halo is visible. Edges are open. Never use the crop to infer a closed shell or clearance to other parts.
- The crop has at most 127 interior intervals plus halo, or 132³ total. A 12 mm 128³ grip gives 0.09449 mm and a 17.55 MiB grid. Rotation and 192³ regions can produce a coarser step, flagged before building. Admission uses the existing 64M source-sample estimate and the smaller of 96 MiB and remaining editor preview allowance for grid and mesh. Estimates count operand visits, not every primitive operation, GPU buffer or temporary allocation. Mesh growth can still refuse a build. Opening the viewer suspends normal polling. Building interrupts outstanding scene work. A separate composite, material, camera and renderer are disposed on exit. Abort, revision, selection and editor lifetime checks protect publication.
- **Export** resamples the whole part independently at existing limits. Check actual output and the spacing warnings. A locally visible feature can be lost. The viewer cannot change the export cap, original fields, layer slots, undo, recipe, native schema or access permissions.

## Measurements

Apple M5 Pro, macOS arm64, Node 26.8.1, Chromium 158.0.8127.18. AC attached at 80% when checked. Thermal telemetry unavailable. Disposable copies of the [previous electronics fixtures](PHASE_11_SCULPT_DETAIL.md), fresh browser contexts and an isolated MCP process. No live project used. Node wall times in ms include cooperative scheduling. They exclude rendering, polling delay and hardware input latency. Host load varied. Compare within this run, especially since the earlier two-grip median was 255 / 4,542 ms.

| Fixture | First draft before → after | Settled from start before → after | Worst recorded slice before → after | Peak published geometry bytes |
| --- | ---: | ---: | ---: | ---: |
| 20 sources | 168 → 138 | 2,255 → 1,809 | 10.57 → 9.93 | 60,365,088 |
| 22 with grips | 221 → 170 | 3,396 → 2,258 | 9.49 → 9.51 | 60,380,208 |
| Box | — | 178 → 138 | 3.03 → 5.72 | 3,556,224 |
| Pattern | 131 → 101 | 955 → 806 | 8.45 → 9.63 | 33,934,896 |
| Repeated cutter | 63 → 56 | 237 → 156 | 4.85 → 9.12 | 3,556,224 |
| Dense | — | 549 → 405 | 5.28 → 6.96 | 22,415,184 |
| Last moved cutter | — | 149 → 76 | 5.74 → 3.52 | 3,556,224 |
| 192³ slot | 130 → 86 | 1,716 → 1,368 | 5.26 → 5.05 | 72,380,736 |

One warmup, three measured electronics builds each, medians at 128³ and 0.86423 mm. Settled triangles stayed at 558,936 and 559,076. Peak tracked bytes stayed at 112,195,008 and 121,017,944. Other rows use one measured run with V8 heap sampling after warmup. The three interactive cutter publications took 128/132/130 → 82/98/94 ms. Recorded sampling or meshing slices increased in several cases despite faster completion. The 3 ms cooperative target cannot preempt a chunk. Sampled cumulative allocation MB for box, pattern, repeated, dense, last move and slot respectively were 302→370, 2,890→2,940, 363→420, 1,208→1,166, 251→212 and 4,958→4,868. These include collected objects and profiler noise. Tracked peak rose 53,568 bytes for repeated cutters. No general allocation or tail-latency improvement is established.

All 30 paired run/edit records including warmups matched field, position/normal and colour SHA-256, including both transient poses normally exempted by the benchmark. A second instrumented comparison against archived cd183a1 hashed the field and each attribute at every publication, including drafts. All 36 passes matched. Native bytes stayed unchanged within each build.

### Editing profile

Starting from the settled two-grip fixture, the edit harness drew two real 11-sample Add strokes on the first recess at local Z ±0.44. It drove desktop view transitions, then drained the source mesh and requested publication directly. The original transition to interactive quality invalidated the whole grid even on an interior edit. Each release sampled a new 44³ draft and 128³ refinement. Refinement sampling alone took 1,455 / 1,461 ms and meshing 491 / 478 ms.

With a settled layout the editor now keeps its lattice during detail strokes, polls for partial work every 32 ms and replays queued dirty boxes if superseded. Each stroke sampled **300 points** in 1.68 / 0.84 ms and rebuilt four / two chunks in 16.2 / 7.4 ms. Boolean evaluation through settlement took **3,412 / 3,371 → 40 / 18 ms** (sum of pass elapsed times excluding hashing). Both settled output hashes matched full rebuilds. Brush plus synchronous source drain took 160 / 131 → 154 / 129 ms. This remains substantial. A separate regression interrupts an in-flight stroke and compares the replacement to an unconditional full rebuild.

Full scene work uses immediate or MessageChannel task yields in bounded previews. A conservative exterior-distance test skips detail folds only when the operand cannot win. This relies on positive exterior extension and max-only protection. Intersections, arrays and nested modifiers bypass that shortcut. Boundary edits, first occupation changing layout, changed sources and missing caches can still require a full pass after release. Continuous edits may supersede intermediate work. No change to worker, paging, indexing, reader or export defaults.

## Accuracy and checks

Tests compare local lattice zero crossings with the ordered part SDF sampled eight times more finely along the same lines. A 10 mm region at 64³ gave 0.15873 mm spacing and 4.151 mm material across the raised mark. The 128³ recess at 0.07874 mm left 1.845 mm. A separate 0.8 mm wall and 0.8 mm rectangular opening measured 0.800 mm each. The opening section had four crossings, including a second 1.364 mm gap where the recess pierced the thinner wall. Crossing counts matched and maximum location error was below 0.00001 mm on these aligned sections. This tests sampled profiles, not arbitrary off-axis surfaces or whole-mesh topology.

Quick tests passed 21/21. The sandbox denied six loopback tests. The full check with loopback access passed 1,904/1,904, including formatting, lint, strict types and production build. The production smoke cancelled and rebuilt a 132³ inspection, displayed 304,588 triangles, returned and decoded the downloaded project with 64 populated pages. Workspace smoke completed all seven guide actions. Isolated component MCP passed nine scenarios in 130 calls. Tests cover transformed masked and painted refinement refusal, cancellation, visible export, native reopen and undo, plus inspection refusal and stale selection.

The export verifier separately evaluated default base and lid with a raised mark and recess on the base. It encoded each part's prepared sources as High STL and physical GLB, reloaded both, and checked dimensions, edge incidence, winding, components and a mating section. Both formats gave 31.308 × 17 × 26 mm and 30 × 7 × 26 mm respectively, one component apiece and zero boundary, non-manifold, inconsistent or inverted results. STL triangle counts were 201,458 and 34,164. Comparing cavity and lip widths 2 mm into the mating band gave 0.0500 mm per side in both formats. Export steps were 0.1872 and 0.5 mm. One section below sampling resolution cannot establish physical fit. Print a tolerance coupon and check all mating surfaces. A USB Quest 3 reported asleep. Immersive frame times, sustained memory, headset interaction and physical validation remain open.

## Reproduce

Run from the repository root. Use fresh ignored output directories and unoccupied ports. The electronics inputs below are copies of the previous isolated fixtures. To recreate them use the component smoke and paired stroke recipe linked above. Run benchmarks on both revisions with separate paths. Copy the edit harness into the disposable baseline checkout for the same stroke sequence.

```sh
npm run test:quick
npm test -- sculpt-detail sparse-sdf transform-preview live-boolean
npm run check
node scripts/sculpt-detail-smoke.mjs
npm run test:studio:browser
CENTRA_COMPONENT_REPORT=work/115/components CENTRA_COMPONENT_MCP_PORT=5296 node scripts/component-mcp-smoke.mjs --model-only
node scripts/verify-detail-export.mjs
node scripts/benchmark-detail-edit.mjs work/115/grips.form
for f in base grips; do
  BOOLEAN_BENCH_FIXTURES=enclosure BOOLEAN_BENCH_ENCLOSURE=work/115/$f.form node --expose-gc scripts/benchmark-boolean-rendering.mjs work/115/$f-after.json work/115/$f-before.json
done
BOOLEAN_BENCH_ALLOCATIONS=1 BOOLEAN_BENCH_REPEATS=1 BOOLEAN_BENCH_FIXTURES=box,pattern,repeated,dense,moving,192 node --expose-gc scripts/benchmark-boolean-rendering.mjs work/115/all-after.json work/115/all-before.json
```

For the initial baseline omit the last argument and name the output with the before suffix. For strict comparisons include every colour field in the paired JSON. Local logs and disposable comparison scripts are in work/115.
