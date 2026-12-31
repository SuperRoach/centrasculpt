# Curved surface reduction in High STL

## Decision

**Reduce curved surfaces** is on by default for High STL in the desktop export dialog. Ordinary STL projects start on High. Open **Export → Advanced settings** to turn the switch off or adjust the surface tolerance. The initial tolerance is **0.025 mm**. The switch applies even if Advanced settings stays collapsed. Turning it off invalidates any prepared file and restores the previous High path, including planar cleanup. The switch alone never enables the older experimental simplifier.

Your on/off preference is saved in this browser when storage is available. If storage is unavailable, it lasts for the session. Slider changes last for the session. GLB and projects with marked printable parts still start on Fast. The dialog remembers the quality selection separately for these and ordinary STL. Fast and Standard hide the switch. Marked printable part exports bypass automatic curved reduction even at High. Unified Boolean can use the switch on its combined STL.

Use one closed surface with no colour attributes in the STL input. The high-resolution example needed 768 MiB. Leave memory on **Auto** to let the editor choose 256, 384, 768 or 1024 MiB as needed. A fixed choice stays binding. High accepts up to 1,200,000 prepared triangles. Above 1,000,000 input triangles, High STL first simplifies flat regions in chunks. Standard can weld and clean up to 2,000,000 triangles. Fast accepts up to 3,500,000. All three limits depend on available memory. If High itself cannot fit, turning off curved reduction alone will not lower the cost of the initial mesh. A failed check or an unaffordable extra stage keeps the validated High mesh. The legacy method remains under **Experiments** and starts at 0.05 mm. It requires an explicit selection with automatic reduction off.

At 0.025 mm the local depth checks removed 29.35% of the dense curve and 19.11% of the sculpted relief after the earlier [High STL optimisations](EXPORT_TOPOLOGY_AND_PERFORMANCE.md). The largest measured surface change was 0.00454 mm. The profiles retained all measured peaks and troughs. Export took longer. Removing a noncoplanar vertex changes the surface. Turn the switch off when preserving the previously sampled mesh takes priority. In the paired benchmark, “normal” denotes the previous High path with the switch off, and “local” denotes the new default.

## Matched measurements

The comparison point is the earlier 13-file performance patch with SHA-256 `69f1af93d6da36bcde7af3fe45fdcce3205dee77ccb6bb3475e18364e45c67cb`, on the frozen Phase 11.10 files over detached `5bf9856d7297e329f687c60256a970483168486e`. The isolated original sources, tests, scripts and patch are retained in ignored `work/export-performance/curves/baseline`. The ordinary dense and grips controls reproduced the previously delivered STL hashes. Both sides used actual size, equal input, High STL, a 192³ grid cap, unchanged sampling, no crossing or slot refinement, and 768 MiB. The table gives evaluated grids and raw counts. Reductions use the **delivered** High controls. Vertices are unique physical positions. Aspect is longest edge divided by its altitude. Slivers above 1,000 are counted over the whole file and stayed unchanged in these pairs.

| Fixture | Grid | Raw | Delivered triangles | Fewer | Vertices | File bytes | Aspect >10 | Slivers |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Coarse clay | 69³ | 34,048 | 34,028 → 32,802 | 3.60% | 17,016 → 16,403 | 1,701,484 → 1,640,184 | 2667 → 2504 | 33 |
| Dense curve | 192³ | 293,776 | 292,364 → 206,544 | 29.35% | 146,184 → 103,274 | 14,618,284 → 10,327,284 | 22472 → 15011 | 162 |
| Sculpted relief | 149³ | 165,544 | 165,544 → 133,902 | 19.11% | 82,774 → 66,953 | 8,277,284 → 6,695,184 | 12393 → 9284 | 580 |
| Grip base | 192³ | 900,636 | 30,094 → 30,094 | 0.00% | 15,043 → 15,043 | 1,504,784 → 1,504,784 | 15003 → 15003 | 908 |

The first two inputs are the same asymmetric clay field stored at 65³ and 192³. The new 144³ stored field has an embossed mark, a recessed mark and a train of shallow ridges. The grip base comes from the disposable Phase 11.10 fixture. For this diagnostic only, the harness isolates its base and passes it through ordinary Boolean preparation and High encoding. The calibrated parts UI still excludes both curved experiments. The new method declined the base because less than 1% could be removed. The result was byte-identical, including the recess. The previous sparse grip probes still cannot isolate the +X mark.

### Cost at 0.025 mm

Three fresh process pairs per fixture, ordered normal first, experiment first, normal first. All repeated files were deterministic by SHA-256. The benchmark measures production preparation through final encoding. It excludes source construction, file I/O and independent decoding. Process CPU includes all threads. Times are median milliseconds with elapsed min–max. The extra stage includes candidate work and revalidation. Peak is the highest process RSS recorded at encoder return across three runs. It includes setup and runtime overhead. These peaks vary with GC. There is no claim of a memory saving. Node 26.8.1, Apple M5 Pro, macOS arm64, 15 logical processors. One-minute load at launch ranged from 3.92 to 4.74 during these pairs. Other development work was running. Later single-run sweeps overlapped builds and tests.

| Fixture | Normal ms | Local ms | CPU ms | Extra stage ms | Peak MiB |
| --- | ---: | ---: | ---: | ---: | ---: |
| Coarse clay | 224 (222–254) | 562 (548–621) | 482 → 1008 | 341 | 206 → 216 |
| Dense curve | 2181 (2086–2206) | 3903 (3809–3962) | 3070 → 5003 | 1852 | 552 → 544 |
| Sculpted relief | 906 (851–919) | 2167 (2037–2175) | 1495 → 3002 | 1231 | 375 → 357 |
| Grip base | 6519 (6321–7847) | 6660 (6526–8795) | 7796 → 7935 | 36 | 503 → 543 |

### How far to push it

All distances below are millimetres. **Surface** is the largest nearest-triangle distance from every decoded STL corner and every facet centroid, in both directions. **Six directions** is the largest sampled depth or interval change across model axes and a rotated frame. **Extra view** uses three further axes omitted from candidate selection. Values in bold exceed the requested tolerance in that independent view. The 0.01, 0.05 and 0.1 rows each have one fresh matched pair. The file comparison for 0.025 uses the first of the three pairs.

| Setting | Fixture | Triangles | Fewer | Surface | Six directions | Extra view |
| ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 0.01 | Coarse clay | 33,500 | 1.55% | 0.001233 | 0.00338 | 0.002462 |
| 0.01 | Dense curve | 251,536 | 13.96% | 0.001811 | 0.006264 | 0.003678 |
| 0.01 | Sculpted relief | 155,352 | 6.16% | 0.001848 | 0.004284 | 0.002369 |
| 0.025 | Coarse clay | 32,802 | 3.60% | 0.003649 | 0.009789 | 0.008074 |
| 0.025 | Dense curve | 206,544 | 29.35% | 0.004503 | 0.018104 | 0.016643 |
| 0.025 | Sculpted relief | 133,902 | 19.11% | 0.004538 | 0.014771 | 0.014776 |
| 0.05 | Coarse clay | 31,702 | 6.84% | 0.007372 | 0.031516 | 0.01852 |
| 0.05 | Dense curve | 172,094 | 41.14% | 0.007186 | 0.033435 | **0.062614** |
| 0.05 | Sculpted relief | 112,610 | 31.98% | 0.007845 | 0.024182 | 0.041763 |
| 0.1 | Coarse clay | 29,014 | 14.73% | 0.01663 | 0.03808 | 0.044558 |
| 0.1 | Dense curve | 141,532 | 51.59% | 0.01424 | 0.03908 | 0.098052 |
| 0.1 | Sculpted relief | 91,968 | 44.44% | 0.014218 | 0.068263 | **0.10426** |

A ray grazing a curved edge can change its travel through the solid appreciably for a very small normal displacement. In particular 0.05 and 0.1 mm settings both had a failure in an additional view despite passing the runtime checks. They remain research settings. For these inputs, 0.025 was the highest setting that passed all of the additional section checks across all tested cases. The 0.1 mm dense result is the largest measured saving. It has a 0.09805 mm interval shift in the additional view.

## Detail and topology

- The independent reader uses Three STLLoader, facet-normal checks, exact string-keyed vertices, reverse-directed edge pairing, component traversal, Euler characteristic, bounds, area and signed volume. All 13 comparisons passed those checks. No new open edge, non-manifold edge, inverted facet, zero-area triangle or extra shell was detected. The 0.025 mm area and volume changes were each under 0.0001%. Pre-existing slivers survive, including positive altitudes below 0.000001 mm in the coarse and grip files.
- All nine 300² masks and nine 96² crossing-count grids matched for each comparison. The oblique regression uses XYZ Euler angles (0.37, −0.62, 0.21) radians. The extra view uses (−0.92, 0.19, 1.68). The offline tool measures this last view separately. It deliberately reports its discrepancies even when every production check succeeds.
- At 0.025 mm the dense pair used 1,995,632 corner and centroid queries. The relief used 1,197,784. Two front profiles at Y = 0.013 and 29.013 mm each used 801 samples with 0.1 mm spacing. Both retained the same nine sampled turning points at exactly the same sample indices. The largest changes were 0.000021 mm across the marks and 0.000307 mm across the ridges. At the two mark centres the measured heights went from 86.888329 to 86.888329 and 70.164439 to 70.164435 mm.
- The measurements compare to the sampled High file. The ordered-field residual on the most detailed synthetic relief was already 0.50977 mm and stayed there. The dense field residual stayed at 0.03214 mm. These are field values. They cannot establish Euclidean accuracy against an original design. No proof of continuous equivalence, self-intersection freedom, minimum wall, feature survival at arbitrary scale or print fit. No headset or physical print was tested.

## Implementation and rejected candidates

1. The legacy meshoptimizer experiment at 0.05 mm reduced coarse clay to 33,686 and the grip base to 29,792. It declined the dense case for memory and the relief for a 0.13829 mm section change. The new method reuses exact indexed physical STL positions after planar cleanup. No second string weld or WASM mesh copy is needed.
2. A trial checking only three axes reached 124,508 dense and 86,036 relief triangles at 0.05 mm. It changed one pixel on each rotated silhouette and shifted a relief interval by 0.71638 mm. That version was rejected. The selected method protects the same rotated frame as a regression and caps new triangle aspect at 12. Separate accumulated budgets per direction saved just 28 additional dense faces at 0.05 mm and cost five extra doubles per face. One conservative budget was retained.
3. The solver removes a vertex only through a single closed directed ring of 4–16 neighbours and a valid edge link with an existing neighbour of degree at most 64. It keeps boundary coordinates and rejects grazing and inconsistent facet directions. Old and replacement normals must stay in a six-degree cone about the first incident normal. Affected faces are disjoint within each of eight bounded passes. Earlier passes spend smaller portions of the error budget.
4. In each projection, a valid ring winds once. Heights are piecewise linear on the old and proposed patches. Check their difference at the removed centre, the fixed perimeter and every crossing of an old spoke with a new diagonal. Each new triangle inherits the largest prior error of the replaced faces plus this edit’s largest depth change. Keep this sum below 47% of tolerance to leave margin for the other side of a wall. This is local floating-point accounting in six directions. It does not constrain every viewing direction.
5. Reopen the candidate topology in the physical Float32 coordinate system. Require matching Euler characteristic, no increase in severe slivers, clean oriented connectivity and matching dimensions. Keep the existing bidirectional runtime samples, silhouettes, section depths, intervals, crossing counts and 64M diagnostic work cap. The local path partitions the distance tree spatially with a balanced fallback and cooperative polls. The nearest-point test stays the same. A reduction below 1%, failed checks, unsupported input or insufficient workspace retains the original file. Stale inputs and cancellation abort the export.
6. The 300,000 input triangle ceiling remains. Local workspace admission reserves 768 bytes per face plus 16 MiB above ordinary encoder admission. The legacy allowance stays at 1,024 bytes per face plus 16 MiB. For F faces and V vertices, the new typed solver adds 32F + 21V bytes for its adjacency, index copy, state and error arrays plus a 36-byte output per surviving face and fixed scratch. The reservation also covers revalidation and distance trees. At a diagnostic 512 MiB total budget the dense case refused the extra stage and returned its exact starting hash. Auto includes the method-specific allowance when the input falls within the curved reduction limit. A fixed memory choice never increases.

## Verification and reproduction

The quick suite passed 21/21, focused export tests passed 92/92 and the two-worker full check passed 1,973/1,973. Tests include worker equality, source and history preservation, cancellation, stale edits, budget fallback, hard edges, colour exclusions, output statistics and six projected depth grids. In separate 192³ Node probes, timer delay was 0.25–5.63 ms and the interval from abort to rejection was 0.37–0.47 ms during reduction, distance and silhouette checks. These were individual event-loop observations.

Production Chromium used fresh disposable profiles on ports 5483–5487. The first High export with Advanced settings closed had 32,802 triangles on the coarse clay. With the switch off the download matched the previous 34,028-triangle High file byte for byte. Switching back on restored the same 32,802-triangle file. A page reload preserved the saved opt-out. The independent 192³ run at 768 MiB reproduced the 206,544 and 292,364 triangle files with identical hashes to the headless controls. Tests cover separate tolerance values, invalidation, narrow layout, 1:1 and target sizing, GLB exclusion, history, cancellation and fallback. The four refined electronics STLs and the face-refined slot STL and GLB retained their earlier hashes. The slot still had 9,300 STL and 415,888 GLB triangles, 273 clear rays and four material witnesses.

Use the same checkout and dependencies. The grip and electronics tests use only the inherited disposable files under `work/phase-11-10`. For each command the paired harness prints a new directory. Substitute that directory for `run` when rechecking its delivered files.

```sh
npm run test:quick
TEST_CONCURRENCY=2 npm test -- curved-decimation export-topology export-quality export-experiment export-accuracy export-slots export-resolution export-estimate export-benchmark planar-patches stl.test staged-boolean-export
TEST_CONCURRENCY=2 npm run check
node scripts/benchmark-curved-detail.mjs 3 0.025 clay curved-192 relief-144 grips
for t in 0.01 0.05 0.1
do
  node scripts/benchmark-curved-detail.mjs 1 "$t" clay curved-192 relief-144 || exit 1
done
run=work/export-performance/curves/paired-thhqbR
for f in clay curved-192 relief-144 grips
do
  node scripts/compare-export-topology.mjs "$run/$f-normal-0/$f-192-high.stl" "$run/$f-detail-0/$f-192-high.stl" --curved-mm 0.025 "$f" --all-corners || exit 1
done
npm run build
EXPORT_SMOKE_PORT=5483 EXPORT_SMOKE_REPORT=work/export-performance/curves/advanced-browser node scripts/export-controls-browser-smoke.mjs
EXPORT_SMOKE_PORT=5484 node scripts/export-accuracy-browser-smoke.mjs --slot-faces
EXPORT_SMOKE_PORT=5485 node scripts/export-accuracy-browser-smoke.mjs
EXPORT_SMOKE_PORT=5486 EXPORT_SMOKE_PRODUCTION=1 EXPORT_SMOKE_REPORT=work/export-performance/curves/advanced-ordinary node scripts/export-browser-smoke.mjs
```

Local evidence is in ignored `work/export-performance/curves`. The 0.01 / 0.025 / 0.05 / 0.1 folders are `paired-KBF8nw`, `paired-thhqbR`, `paired-8vz6X3` and `paired-39MfD3`. Each has per-run data and independent output checks including `*-all.json`. The cancellation probe is `cancellation.mjs`. Local snapshots and fixtures stay out of the patch.

## Integration

Choose one patch in `work/export-performance/curves` to match the code already present. Run `git apply --check` first. Each patch was checked against a disposable copy of its baseline. The earlier opt-in patches are archived in `opt-in/`.

| Starting point | Patch to use |
| --- | --- |
| Frozen Phase 11.10 accuracy overlay | `combined.patch` |
| Prior 13-file performance patch already applied | `local-depth.patch` |
| Previous opt-in curved reduction work already applied | `default.patch` |

The dialog applies the default in `src/export-dialog.ts`. The `selectedCurvedReduction` call in `src/main.ts` follows the calibrated part route. Both worker and direct encoders use the same `encodeSTL` entry point. Low-level callers still supply an explicit option to request the reduction. No change to dependencies, project files, undo history, live sculpt scheduling or authoring. The integration with Phase 11.9 preserves the independent Fast, Standard and High limits and automatic memory selection.

The 0.05 and 0.1 mm settings remain experimental due to the extra-view overruns. Before relying on a close fit, check the actual wall thickness, bores and clearances in the slicer at the intended scale.
