# Phase 11.7 · Desktop release checks and handoff

14 December 2026 · Clean starting revision `34db381` on main. This pass changed the field guide, What's New, comparison tooling and test harnesses. The app's modelling engine, export budgets, file format and MCP permissions are unchanged. No deployment or tag was made.

## Decision at release

The [current sculpting defaults](VR_FACE_PERFORMANCE.md#quest-sculpting-switches) supersede the indexed geometry recommendation below.

The automated desktop checks passed. Retain existing defaults. Use ordinary sparse clay and foreground extraction. Keep [paging](PHASE_10_1_SPARSE_PAGING.md), [indexed geometry](PHASE_10_3_10_4_INDEXED_LIVE_MESH.md), [background extraction](PHASE_10_5_BACKGROUND_MESHING.md) and [contiguous reads](PHASE_10_6_HARDWARE_PERFORMANCE.md) opt-in. No paired headset evidence supports changing them. For an unexpected result, reopen the portable project in the regular editor with experimental options off. A downloaded mesh cannot restore the recipe.

The most important remaining fit question is whether a real lid, rail and connector opening meet the intended clearance. The electronics base and lid used a 0.567 mm export step for a nominal 0.3 mm gap. Inspect the exported meshes, print a coupon and measure it before changing fit defaults. If admission refuses an export, try one part at a time and recheck spacing. Local inspection is useful for editing a mark but cannot certify print geometry.

## Browser and editor checks

Apple M5 Pro, macOS arm64, Node 26.8.1, Playwright 1.65.0 and Chromium 158.0.8127.18. AC connected, battery 80% when checked. Thermals uncontrolled. Browser suites used fresh profiles and local origins. The component harness uses a temporary discovery file, development bridge and SwiftShader. No live editor or private model was used. Each suite ran once successfully unless specified below. Some checks overlapped, so elapsed times reflect variable load.

| Check | Observed result |
| --- | --- |
| Quick and full | 21/21 quick and 1,907/1,907 full, including strict TypeScript, formatting, lint and production build. Existing warnings include broken links in ignored browser profiles. |
| Workspace | Seven starter actions, refinement, undo, save, narrow layouts, invalid housing dimension, preview cancellation, guided creation, feature picker and access to fit and export. |
| Sparse | Dense and sparse creation, Library, worker reopen, portable v25, autosave recovery, Stamp, Bake, Boolean diagnostics, mirrored and ordinary Move with simulated input, mixed Cut All and four-piece download. |
| Isolated MCP | Nine scenarios in 130 calls. Pi 4 with four posts and USB opening, rotated ESP32, tactile button, invalid and stale requests, approval, cancellation, stable cutter IDs on refit after reopen, undo/redo, paired grip creation. Production JS scan found no bridge session route or proposal tool names. |
| Export lifecycle | Blur and hidden document preserved a High unified download. Explicit Cancel and Escape cancelled it. Injected errors showed an alert and left history intact. |
| Production downloads | Actual-size STL, 100 and 200 mm STL targets and calibrated GLB passed. The 300 mm cube went from 29,292 Fast to 18,132 High triangles. Rotated cube went from 169,480 to 92,440. Bounds agreed within 0.001 mm. |
| Public guide | Eight guide tests and 29 browser routes passed, including automated accessibility checks, Pagefind search, keyboard navigation, themes and 320/390 px layouts. |

Three export scripts had selected a retired 512 MiB option. They now select the existing 768 MiB High option. Default remains 256 MiB. The lifecycle script now targets the live status paragraph separately from the detailed report. The guide test now checks the authoritative 24 modelling and eight sculpt slots. The comparison command displays native tails and rejects changed file sizes, missing file or Boolean hashes and unequal Boolean source or pass counts.

## Separate browser export

One successful run reopened a disposable Phase 11.6 electronics fixture. A second reopened the fresh Phase 11.7 MCP download in another browser. Both used the bounded 17³ seed, High STL, 192³ maximum and 768 MiB admission. Both cancelled the first attempt before any downloads appeared, then prepared all four parts. Cancellation took 63 / 221 ms and export including downloads took 27.79 / 32.26 s. These are two observations, with slower cancellation and completion in the second run. They do not isolate a code change.

| Part | Dimensions in mm, XYZ | Triangles | Step in mm |
| --- | --- | ---: | ---: |
| Base | 106 × 33 × 70 | 146,342 | 0.567 |
| Lid | 106 × 7 × 70 | 112,606 | 0.567 |
| Plunger | 7.998 × 7.998 × 8.5 | 33,962 | 0.198 |
| Retainer | 7.997 × 7.997 × 3 | 24,802 | 0.217 |

Each pair of downloaded STLs had identical SHA-256. File lengths matched the triangle counts. Each print report showed one component and zero boundary edges, non-manifold edges, inconsistent edges, degenerate triangles or inverted components. The reports do not rule out self-intersections, point contacts or thin walls. Raw files and reports remain in ignored `work/117/{exports,model}`.

## Paired checks

Native baseline is the [sculpt detail](PHASE_11_SCULPT_DETAIL.md) report from d76564f plus working diff digest 26582504…828c5. Candidate is 34db381, clean diff at capture. One warmup and five repeats for each fixture. Entries show median / maximum milliseconds before → after. With five samples the nearest-rank p95 and p99 are both the maximum. All recorded native maxima were lower on this run. Host scheduling and thermal state differed, so no speedup is attributed to the release work.

| Native fixture | Snapshot | Encode | Decode | Editor setup |
| --- | --- | --- | --- | --- |
| Starter 64 | 0.28/0.37 → 0.15/0.20 | 14.31/14.75 → 9.20/11.02 | 15.20/15.98 → 9.13/10.43 | 35.54/39.71 → 20.48/20.91 |
| Starter 128 | 0.65/0.73 → 0.39/0.61 | 59.65/113.98 → 38.32/75.15 | 63.37/82.16 → 37.49/52.50 | 116.77/134.96 → 73.81/78.14 |
| Electronics | 1.08/1.23 → 0.58/0.76 | 29.98/31.10 → 19.66/19.84 | 31.67/33.70 → 21.02/21.63 | 436.31/452.38 → 264.15/268.38 |
| Paired grips | 1.45/1.59 → 0.75/0.95 | 77.95/81.12 → 49.62/51.27 | 79.56/81.01 → 50.85/52.07 | 597.41/611.27 → 372.67/374.74 |

Canonical resaves matched within each run. File digests and sizes matched for the 29,290 and 822,149 byte electronics fixtures. Generated starters have fresh IDs, so the cross-run check compares sizes only. These timings exclude browser storage, display and input.

Boolean baseline is the [11.5 candidate](PHASE_11_5_BOOLEAN_INSPECTION.md) over cd183a1, subsequently committed as d132c2f. Candidate uses the same two files at 34db381. One warmup and three repeats with exposed GC, 128³ cap. All eight paired records matched final field, mesh and colour hashes. Tracked peaks stayed at 112,195,008 and 121,017,944 bytes. Draft times are measured separately. The hash check here covers settled output.

| Fixture | Median draft ms | Median settled ms | Worst settled ms | Worst recorded slice ms |
| --- | ---: | ---: | ---: | ---: |
| Electronics | 138 → 122 | 1,809 → 1,662 | 1,811 → 1,675 | 9.93 → 9.43 |
| Paired grips | 170 → 147 | 2,258 → 2,041 | 2,287 → 2,077 | 9.51 → 8.72 |

These limited runs cannot establish frame latency. Keep the higher worst slices and allocation observations on other fixtures in the 11.5 report open for investigation.

## Reproduce locally

Run the [release checklist](PHASE_11_CONTINUATION.md) first. Use fresh output paths and free ports. Baseline reports and disposable fixtures are machine-local. To regenerate them run the same benchmarks on the earlier builds with the same fixture copies. Preserve the original basenames for pairing.

```sh
npm --prefix read-the-docs-pls run build
npm --prefix read-the-docs-pls test
npm --prefix read-the-docs-pls run test:browser
EXPORT_SMOKE_PRODUCTION=1 node scripts/export-lifecycle-smoke.mjs
EXPORT_SMOKE_PRODUCTION=1 EXPORT_SMOKE_PORT=5271 EXPORT_SMOKE_REPORT=work/117/browser-exports node scripts/export-browser-smoke.mjs
cp work/phase-11-detail/bench.json work/117/before.json
STUDIO_REPORT=work/117/after.json npm run benchmark:studio -- work/phase-11-detail/components/electronics-enclosure.form work/phase-11-detail/grips.form
npm run benchmark:studio:compare -- work/117/before.json work/117/after.json
for f in base grips; do
  BOOLEAN_BENCH_FIXTURES=enclosure BOOLEAN_BENCH_ENCLOSURE=work/115/$f.form node --expose-gc scripts/benchmark-boolean-rendering.mjs work/117/$f.json work/115/$f-after.json
  npm run benchmark:studio:compare -- work/115/$f-after.json work/117/$f.json
done
```

## Next validation

Observe first-time users completing and revising the same populated electronics design on desktop and via MCP. Exercise disconnect and reapproval across a reopened project. Repeat sustained interaction and tracking-loss tests on an awake Quest. Record the printer, material, slicer settings, measured clearance and assembly outcome separately. Keep those items open in the continuation plan.
