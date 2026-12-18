# Phase 11.10 · Export precision and dimensional accuracy

Based on `5bf9856` on `codex/phase-11-10-export-accuracy`. Desktop and Node validation only. No print, slicer trial, headset or live project was involved.

## What to use

Choose **Export → STL → Actual size (1:1) → Marked printable parts**. Open **Dimensions and warnings** or **Dimensions and print checks** under the file. The base and lid each have a downloadable print report with the final triangle count, shell checks, effective spacing, part ID, measured and intended spans, signed error in mm and the actual intersections. The summary above the files compares matching sections from the two STLs. The sides are in negative then positive recipe-axis order. Signed gaps at or below zero and deviations beyond the review threshold trigger review. A prepared pair represents the saved assembly alignment even if the editor shows an exploded view. It does not test the current world pose, insertion path, corners or the whole mating surface.

Start with ordinary High. When the mesh has retained the feature but its edges have moved, compare **Advanced settings → Experiments → Refine surface crossings** on the same part and grid. This is a session control for calibrated printable STL parts, initially off. It is disabled for GLB and refuses a unified export. Existing curved reduction remains separate and unavailable on printable parts. The normal resolution, quality and memory choices still apply. Changing the control invalidates previous downloads. For a missing narrow rectangular cut, try **Refine narrow slots** separately. If the slot opens but flares at the wall, additionally enable **Refine slot faces** and compare the [near-face measurements](#reducing-inner-face-flare). Check in a slicer and print a representative coupon before committing to a full assembly.

## What was measured

The electronics fixture used a 106 × 33 × 70 mm base and a 106 × 7 × 70 mm lid, with a 3 mm floor and walls. Both 192³ parts had **0.566845 mm spacing** against **0.300 mm nominal clearance per side**. The two surfaces live in separate files. A sub-step design clearance can survive exactly on sampled planes while another feature is wrong by a material fraction of that clearance. Spacing alone cannot predict the error.

All values below come from encoded High STL in mm. U and V are local wall axes. Posts use X and Z cuts at mid-height across all four mounting posts. Rounded values are for comparison. More digits in JSON describe the numerical result and do not specify manufacturing precision.

| Section | Intended | 192 ordinary | 192 refined | 256 ordinary |
| --- | ---: | ---: | ---: | ---: |
| Floor and four walls | 3.000 | 3.000 | 3.000 | 3.000 |
| Cavity X × Z | 100 × 64 | 100 × 64 | 100 × 64 | 100 × 64 |
| Lip X × Z | 99.4 × 63.4 | 99.4 × 63.4 | 99.4 × 63.4 | 99.4 × 63.4 |
| Per-side X and Z gaps at mid-lip | 0.300 | 0.300 | 0.300 | 0.300 |
| Pi USB U × V at 50% depth | 14.620 × 16.800 | 14.620 × 16.800 | 14.620 × 16.800 | 14.620 × 16.800 |
| Pi USB at 85% depth | 14.620 × 16.800 | 14.711 × 16.804 | 14.620 × 16.800 | 14.642 × 16.835 |
| DevKitC USB at 50% depth | 7.400 × 4.800 | 7.400 × 4.800 | 7.400 × 4.800 | 7.400 × 4.800 |
| DevKitC USB at 85% depth | 7.400 × 4.800 | 7.451 × 4.841 | 7.400 × 4.800 | 7.411 × 4.800 |
| Button at 50% depth | 4.600 × 4.600 | 4.587 × 4.577 | 4.590 × 4.580 | 4.583 × 4.587 |
| Button at 85% depth | 4.600 × 4.600 | 4.593 × 4.700 | 4.590 × 4.580 | 4.583 × 4.587 |
| Post outside diameters | 6.000 | 5.975–5.996 | 5.985–5.999 | 5.986–5.996 |
| Post bores | 2.000 | 1.913–1.988 | 1.958–1.997 | 1.956–1.989 |
| Largest absolute span error | 0 | 0.09989 | 0.04230 | 0.04438 |
| Largest individual edge displacement | 0 | 0.12589 | 0.03028 | 0.03482 |

All three centre lines remained open. Eight of 30 ordinary 192³ base lines required dimensional review. All 30 refined lines and the three lid lines fell within the 0.05 mm review threshold. The clearance warning still applies. The 256³ steps were 0.422311 and 0.423529 mm for base and lid. Increasing the global limit alone did not bring the spacing below clearance.

### Additional fixtures

- **Slide-on lid and thin walls.** The synthetic 44 × 20 × 10 mm cavity exported with 0.243850 mm base and 0.237630 mm lid spacing. The five 0.8 mm wall and floor cuts measured 0.800 mm and the plate measured 1.600 mm. At 20, 50 and 80% of plate height, channel widths were 44.6021, 44.4000 and 44.1979 mm. Corresponding plate widths were 44.3021, 44.1000 and 43.8972 mm, with the last changing to 43.8979 under refinement. Measured rail webs were 0.499, 0.600 and 0.701 mm. At the highest station the ordinary gaps were 0.15074 / 0.15000 mm and both refined gaps rounded to 0.15000 mm for a nominal 0.150 mm per side. At other stations the gap rounded to 0.150 mm. These stations share a single longitudinal position.
- **Sculpted grips.** At the selected −X recess the ordered source field had 1.80093 mm of material. The ordinary file had 1.84331 and the refined file 1.83288 mm. No distinct isolated +X relief was found by the sparse probes. This is explicitly listed as unresolved. The export spacing warning for fine sculpt marks remains.
- **Lost opening.** A 0.100 × 2.000 mm slot in a 2 mm wall of a 52 × 10 × 16 mm shell was open at the source centre on the inner, middle and outer planes. At a 0.278075 mm grid step both STL and GLB closed it in ordinary and edge-only modes. The separate local option recovered the opening as detailed below. Both STLs still had one closed shell and clean edge checks. The report detected material on the through line, four missing cross sections and a width below two steps. Topology checks alone would have missed the failure.

### Local slot recovery

**The slot was recovered on the original 192³ grid.** Enable **Advanced settings → Experiments → Refine narrow slots**. This separate option defaults off, needs no surface-crossing toggle and applies to calibrated printable STL parts or Unified Boolean GLB. For the GLB comparison the base was visible and the lid hidden. Selecting an incompatible scope reports the required scope. Changing the setting clears prepared downloads.

The headless comparison and production Chromium downloads used the same disposable 52 × 10 × 16 mm base and 2 mm front wall. The original global step was 0.278075 mm in all runs, with exactly 7,077,888 global field samples per preparation. Each entry below refers to an independently decoded file. Section depth runs from the outer face to the inner face.

| Mode | High STL triangles | Fast GLB triangles | Through rays clear per file | Euler characteristic per file |
| --- | ---: | ---: | ---: | ---: |
| Ordinary | 67,906 | 410,676 | 0 / 273 | 2 |
| Refine surface crossings only | 67,904 | 410,676 | 0 / 273 | 2 |
| Refine narrow slots only | 68,574 | 412,732 | 273 / 273 | 0 |
| Refine narrow slots and slot faces | 68,426 | 415,888 | 273 / 273 | 0 |

The following sections are for the centred width-only control.

| Slot depth | STL width × height, mm | GLB width × height, mm |
| --- | ---: | ---: |
| 5% | 0.10000 × 2.00000 | 0.10000 × 2.00000 |
| 50% | 0.10000 × 2.00000 | 0.10000 × 2.00000 |
| 85% | 0.10000 × 2.00000 | 0.10000 × 2.00000 |
| 95% | 0.11027 × 2.15277 | 0.11027 × 2.15277 |

The dimensional report adds 5% and 95% cuts for locally sampled openings and flags the **0.153 mm height error** near the inner face. Only the narrow axis was refined. Transverse spacing can still round corners and flare an opening. The seven X coordinates were 0, ±0.020, ±0.040 and ±0.049 mm. At each, 39 rays ran from the cavity through the wall at Y offsets −0.95 to +0.95 mm in 0.05 mm increments. Four further rays outside the intended slot confirmed remaining material. The rays are discrete checks. They do not certify the full rectangle, a tool path, or a printable 0.1 mm gap.

Each file passed exact edge pairing and orientation checks. Browser reloads yielded a single component and no boundary, non-manifold, inconsistent, inverted or degenerate counts. With two faces per undirected edge, V − F/2 was 0 after local refinement, consistent with one through-hole. GLB normals at all 1,188 tested central slot-wall corners pointed into the opening and the vertex colours matched the cutter. Chromium and Node SHA-256 prefixes matched on the STL (`c0c3b664898c082c`) and GLB (`b716efd5894eb42f`). The 410,158 Fast GLB triangles with no corner in the local test region (absolute X below 0.2 mm, absolute Y below 2 mm and Z above 4.8 mm in the uncentred mesh attribute frame scaled to mm) had identical ordered position, normal and RGB bytes in ordinary and local runs. The synthetic native fixture snapshots the layer palette before reopen. Omitting that snapshot originally caused a colour difference when the editor reassigned palette entries in layer order.

### Reducing inner-face flare

Enable **Refine narrow slots** and then **Refine slot faces**. Both switches start off. Clearing the first switch clears the second. Either change invalidates prepared downloads. The second switch targets the wall-depth direction of an eligible rectangular cutter. It adds 0.05% and 99.95% sections to the calibrated part STL report when it actually samples both faces. On the 2 mm wall those lines are 0.001 mm from the respective faces. The unified GLB summary identifies the sampled axes. The GLB measurements below come from reopening the files.

**The original 0.153 mm height excess at 95% depth fell below 0.0001 mm in both formats.** The 192³ sample count, 0.278075 mm step and 768 MiB export budget stayed fixed. Each row compares two newly exported and decoded pairs. Width-only dimensions are at 95% depth, in mm. For all eight rows, both face-refined formats measured **0.10000 × 2.00000 mm** there, to five decimal places. Extra hits produce an ambiguous width, even if the height is measurable.

| Slot U offset, mm | Width-only STL | Width-only GLB | Refined STL triangles | Refined GLB triangles | Extra lattice positions |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 0.000 | 0.11027 × 2.15277 | 0.11027 × 2.15277 | 68,426 | 415,888 | 3,304 |
| 0.035 | 0.11042 × 2.15277 | 0.11042 × 2.15277 | 68,426 | 415,888 | 3,304 |
| 0.070 | ambiguous × 2.15277 | ambiguous × 2.15277 | 68,426 | 415,888 | 3,304 |
| 0.104 | 0.11010 × 2.15277 | 0.11010 × 2.15277 | 68,394 | 415,888 | 3,304 |
| 0.139 | 0.11025 × 2.15321 | 0.11025 × 2.15321 | 68,426 | 414,544 | 2,296 |
| 0.174 | 0.11040 × 2.15277 | 0.11040 × 2.15277 | 68,426 | 415,888 | 3,304 |
| 0.209 | 0.12290 × 2.15277 | 0.12289 × 2.15277 | 68,426 | 415,888 | 3,304 |
| 0.243 | 0.11008 × 2.15277 | 0.11008 × 2.15277 | 68,400 | 415,888 | 3,304 |

A second sweep held U at 0.139 mm, near a grid line. It moved the front wall in Z by the seven nonzero distances above by increasing the inner depth by twice the offset. This preserves the slot, wall thickness and grid step while changing the depth alignment. The sweeps cover 15 distinct face-refined placements and eight width-only controls, 46 files in total. Other combinations of U and Z remain untested.

- **Through path and profile.** All 46 files passed 273 clear rays and four material witnesses each. Each of the 30 face-refined files had two crossings per axis at 15 distances from 0.001 to 0.300 mm inside each face. The largest absolute span error there was 0.0000032 mm. The four original section depths also passed. At 0.001 mm inside the inner face, width-only height was 2.45943–2.47435 mm. The face-refined height was 2.00000 mm. This is digital agreement on specific lines. It cannot establish a minimum throat or printed clearance.
- **Remaining flare.** The harness also records exploratory lines 0.0005 and 0.0001 mm from each face. At 0.0001 mm inside the inner face, face-refined widths were 0.11428–0.11642 mm and heights were 2.26662–2.27373 mm. The edge still rounds over. These very shallow sections are sensitive to coordinate rounding and tangencies. They are retained in the profile even when ambiguous.
- **Topology and slicing.** All files had exact opposite directed edge pairs, positive volume, no degenerate triangles and Euler characteristic zero. Each STL passed the single-shell check. GLBs retained the expected metre calibration, vertex colour and inward-facing cut normals at 1,188–1,320 central wall corners per file. The harness also counts triangles with longest edge over 1,000 times the corresponding altitude among triangles whose bounds intersect the probe region. In the centred fixture the counts rose from 221 to 533 in High STL and from 0 to 51 in Fast GLB. Some cleaned STL triangles already had altitudes below 0.00001 mm. Very thin triangles can be merged or dropped by a slicer. Inspect the slice preview and test a coupon. No physical fit is claimed.
- **Locality and repeatability.** For each lateral pair, the ordered position, normal and colour bytes of the GLB triangles outside the slot neighbourhood matched between width-only and face sampling. Exclude triangles with any corner within 1 mm of the slot centre in X, within 2 mm in Y and above Z = 4.8 mm, after centring in mm. This left 408,766–408,940 triangles per pair. Production Chromium downloads matched Node SHA-256 values at U = 0, 0.070, 0.139 and 0.209 mm, plus the centred width-only control. The centred face-refined hashes start with `1c7310f51af3dda7` for STL and `f71ff9cd5f141b2a` for GLB. The isolated native bytes and undo counts stayed unchanged.
- **Costs under concurrent load.** Across the 15 placements, High STL took 2.91–4.39 s and Fast GLB took 0.90–1.32 s. Node process high-water marks at return were 586,640–722,048 KiB and 839,280–922,368 KiB respectively, including prior preparation and verification in the process. The centred STL tracked 86,567,040 derived bytes. The longest observed meshing slice was 13.8 ms. Chromium prepared the four face-refined STLs in 3.35–3.38 s, with a maximum sampled process RSS sum of 1,207,920 KiB. Cancellation during evaluation took 103–121 ms. These figures include competing work and RSS can double-count shared pages.

### How face sampling is bounded

Probe the ordered field half a global step beyond each shoulder, along the cutter's transformed local Z axis. Require exactly two matching sign transitions on each line. Locate each transition by ten bisections and require agreement to one bin of size 1/1024 step. Each affected depth edge gets **at most two extra positions**, one on either side of the bracket where there is room. A failed match or a cutter whose thin axis is local Z yields a visible width-only result. A pair of transitions does not establish a through channel. Blind cuts, complex neighbours and arbitrary source edits still require inspection.

Within the fully split width columns, sweep the thin boxes in the depth direction at those two bands only. Retain the original face diagonals on the transition rows. A shallow band can clip the field to a small value for most of a long transverse edge, stalling the five-step secant solver. Only edges local to a matched patch may finish with up to 16 bisections inside the original sign bracket. Preserve exact lattice zeros and the original interpolation wherever an unpatched cell shares an edge.

Uniform eight-way depth subdivision removed the 95% height error, yet left about 0.315 mm of height excess 0.01 mm inside the inner face. Fitting the samples to the faces and using the bracket fallback improved that line. An initial 1/128-step locator still left about 0.240 mm excess 0.001 mm from the inner face. The tighter locator retained the same position limit. At U = 0.139 mm a narrow independent probe passed while the wider STL report found six width hits near the inner face. Including one neighbouring coarse cell on each side in the local edge solves removed the extra intersections without adding lattice positions there. A regression retains the full ±0.55 mm probe.

The face mode pads each side of the narrow dimension by 0.75 global steps. The centred fixture used 3,024 width positions plus 280 depth positions in a region of 845 visited cells. Across all offsets it visited 676–845 cells and made 103,914–134,436 additional field calls including probes, repeated visits, crossings and normals. The limits on four patches, 4,096 extra positions, temporary memory and field evaluations still apply. A request exceeding a cap refuses the export. Disable face sampling or isolate fewer cuts to retry.

### Local sampling bounds

`src/export-slots.ts` looks for reachable, enabled subtractive box leaves with a single sub-step dimension. It uses the transformed cutter bounds to place samples and queries the full ordered field to determine material. The tool itself is never stamped into the mesh. Axis-aligned quarter turns are supported. Oblique, rounded, arrayed and nested-modifier cutters or boxes with either other dimension below three steps are ineligible. A summary identifies unused or skipped narrow boxes. A request for overlapping regions, more than four patches, more than 16 subdivisions per edge or more than 4,096 additional lattice positions is refused.

The width-only control added 1,008 distinct sample positions in 169 cells, using eight intervals along X for a local spacing of 0.034759 mm. Every affected cube is split on the original transverse diagonal. Each resulting triangular prism has three ordered columns. Advancing the next sample in order creates one tetrahedron at a time. A deterministic tie order retains the original coarse face diagonals. Shared faces see the same two-column merge across cells and chunks, including the one-cell transition to ordinary columns. The mesher also visits affected regions with uniform coarse signs. No second global grid or post-export welding is required.

New crossings and central-difference normals use the ordered field. Unchanged coarse edges use the ordinary interpolator unless the user separately enables crossing refinement. The width-only control used 45,290 extra field calls including repeated positions, edge solves and normals. They share the existing refinement work budget. During meshing, local refinement requires 32 MiB of temporary headroom, with the usual admission and cancellation checks still active. Tracked derived buffers rose by 148,032 bytes from 86,191,776 to 86,339,808 bytes.

In one sequential Node comparison, ordinary / edge-only / local High STL took 2.74 / 3.06 / 3.34 seconds and Fast GLB took 0.85 / 0.95 / 0.94 seconds. The local process high-water marks at return were 679,360 / 884,320 KiB, including earlier work in that process. Production Chromium prepared the local STL in 3.37 s with a sampled process RSS sum of 1,165,328 KiB. A separate cancellation responded in 131 ms. Concurrent tests affect these timings.

## Implementation and limits

### Reading the delivered file

`inspectEnclosureSTL` in `src/enclosure-export-inspection.ts` runs after encoding and normal print validation, including worker encoding. It reconstructs the saved recipe frame in each centred, mm-scaled STL, using the root transform and file centre. It checks the blank and handles rigid transforms and matching uniform scale. A missing primitive, array or inconsistent blank dimensions leads to a manual inspection message. The saved dimensions are the reference for an enclosure. A deliberate subsequent sculpt or cutter edit can therefore produce a genuine deviation from the recipe. Generic parts get their usual print checks without invented dimensional targets. Internal coarse diagnostic jobs retain their existing behaviour.

`src/export-accuracy.ts` intersects bounded line segments with final little-endian Float32 triangles, including any retriangulation. There is no second mesh or vertex hash in the application. At most 64 lines, 64 raw hits per line and the existing 600,000-triangle STL ceiling bound the scan. It pauses every 4,096 triangles for cancellation, progress and source revision checks. Signed offsets are relative to the reported line centre along its axis. Duplicate shared-edge hits closer than 0.00001 mm collapse on the measurement line only. Ambiguous facing, opposing coincident crossings, extra hits and overflow produce uncertainty. A short hit list flags missing surfaces. A ray from beyond the part through the opening centre flags obstructions, including a test where disabling the Boolean exposed the cutter as solid. Tangencies, coplanar faces, other nearby cuts or material outside the segment can confound any one line.

- Review a span or an individual edge if the absolute discrepancy exceeds the smaller of 0.050 mm and a quarter of the scaled design clearance. This is a review heuristic. It cannot bound the surface between lines.
- Warn when a span or nominal clearance spans fewer than two steps. Keep the existing sub-step clearance warning. Measure both U and V at 50% and 85% wall depth, including the nominal flare there. Compare the matching signed edges of exactly one base and lid with equal parameters and matching scaled clearance. Do not infer a pairing among multiple enclosures.
- For sculpt regions, compare with the full ordered source field. Probe the centre and offsets of ±20% of the region size along both face tangents. Keep the strongest distinct outer relief with a single material interval. Each of the nine lines has up to 1,024 intervals and 16 bisections per detected transition. A two-million estimated source-visit budget bounds this additional search. An unisolated mark, an over-budget search or truncated coverage is identified in limitations. This reference is sampled too.
- A clean section report says nothing definitive about global minimum wall, bore cylindricity, self-intersections, vertex-only contacts, mechanical strength, printer compensation or shrinkage. Always inspect unresolved sections.

### Opt-in surface crossing refinement

The implementation uses the existing staged, ordered Boolean field and a single conforming lattice. `src/export-refinement.ts` attaches only to the disposable staged export mesher through `prepareBooleanExport`. For each detected sign-changing tetrahedron edge with an interior linear crossing, evaluate the original field at the interpolated point. Use bracketed secant updates and keep the best tested residual. Allow at most five evaluations, stop near 0.00001 of a grid step and reject candidate movements over 45% of that edge. Preserve exact lattice zeros, canonical endpoint order, cell signs, gradients and final-position colour evaluation. A tie within one billionth of a step keeps the earlier crossing. This fixed an observed 0.054 mm Node/Chromium difference at two plunger vertices on a flat residual interval.

This path needs no second grid, stitch faces, persistent edge cache or change to the live preview scheduler. The raw triangle counts in the fixtures stayed fixed. The cleaned counts can change because planar compaction and final optimization see different positions. An uncut edge is never probed. Multiple zero crossings, thin features between samples and upstream sculpt resolution remain limitations. The separate slot option adds new signs on local columns and shares the same crossing solver on new edges. The existing staged global 256³ path was measured as a comparison.

The additional work is bounded by the smaller of 64 million estimated source visits and the remainder of 256 million after grid work, accounting for enabled instances and shared references. Exhaustion or nonfinite samples refuse refinement. Counters include repeated edge visits, not unique vertices. The electronics base used 1,166,982 extra field evaluations and improved 71,528 edge placements. The lid used 565,890 and 27,377 respectively. No existing work, memory, topology or quality ceiling was raised. Sampled step is reported unchanged. The existing clearance-targeted 256³ admission retry remains in place. There is no silent fallback from a refused refinement to an ordinary file.

Enclosures still require one closed manifold shell with consistent outward winding. Refined generic parts also refuse open, degenerate, inverted, non-manifold or inconsistently wound results. The current compositor allows two million intermediate triangles. Fast GLB accepts up to one million and final STL validation accepts up to 600,000, with stricter quality or memory limits possible. The 256³ electronics base produced 1,622,200 raw triangles. High STL passed after planar compaction. Fast GLB refused as expected. The estimate now describes the final limits and a Fast refusal suggests fewer layers or a lower resolution. A separate ordinary STL regression exposed that stripping paint a second time dropped indices on the indexed starter. Both preparation paths already exclude STL paint. Keeping those indices restored the ordinary download.

## Validation and resource costs

Node v26.8.1, arm64 macOS, Apple M5 Pro. The 192³ runs used a 768 MiB export budget and one disposable project per configuration. Time is wall time through encoding and application checks, excluding the independent offline reload. The first 192³ measurements preceded the additional centre rays. Repeat runs included those rays and reproduced the bytes. Other development threads and test suites ran concurrently. Treat all timings as observations under variable load.

| Electronics | Raw triangles | High STL triangles | High STL seconds | Fast GLB seconds | STL / GLB process high-water MiB |
| --- | ---: | ---: | ---: | ---: | ---: |
| 192 base | 900,732 | 146,342 | 30.13 | 4.30 | 601 / 1,331 |
| 192 lid | 449,716 | 112,606 | 6.60 | 1.73 | 1,486 / 1,599 |
| 192 refined base | 900,732 | 146,230 | 37.90 | 8.86 | 590 / 1,199 |
| 192 refined lid | 449,716 | 112,206 | 8.66 | 3.20 | 1,584 / 1,587 |
| 256 base | 1,622,200 | 214,248 | 186.54 | refused | 599 / — |
| 256 lid | 802,068 | 145,900 | 76.10 | untested | 599 / — |

The original 192³ base and lid before the new reports took 23.83 and 4.09 s. The original 256³ pair took 44.58 and 21.54 s. Default STL hashes matched these original bytes. Under heavier load the repeated 192³ base took 84.78 s ordinary and 161.05 s refined. The final refined base run took 86.54 s. The refined base had a maximum observed meshing slice of 110 ms in that run. Cancellation remains cooperative between synchronous work slices. These timings do not isolate the cost of the report or establish a performance ratio.

High-water figures use Node `process.resourceUsage().maxRSS` in KiB rounded up to MiB at each return, cumulative within each process. The GLB run follows STL reload and lid follows base, so they include earlier allocations and offline checks. The last refined run reached 1,873 MiB by lid GLB return. The application budget governs tracked buffers and admission estimates. It does **not** cap total process RSS, runtime overhead or verification tooling. The derived composite held 121,475,808 / 89,002,656 bytes at 192³ for both modes versus 251,016,128 / 191,966,624 bytes at 256³. The new edge search adds scalar work, without another full-resolution volume.

- **Binary validation.** Reload STL through STLLoader and run print validation again. Every accepted enclosure and browser part tested here had one connected component, zero boundary, non-manifold, inconsistent, degenerate or inverted counts. The separate test reader reproduced each reported STL intersection within 0.00001 mm.
- **GLB.** Evaluate the isolated part through the real Boolean colour path, apply metre calibration, encode Fast, reopen through GLTFLoader, apply transforms and convert to mm. Compare bounds and the same local sections after centring. Verify one mesh, finite per-vertex RGB in range, exact opposite directed edge pairs in position space, positive signed volume and zero degenerate triangles. The largest observed crossing difference from STL across the successful 192³ cases was under 0.000004 mm. This establishes agreement on these lines only. The electronics edge-only GLB route is a test harness comparison. The separate local slot option is available for Unified Boolean GLB. Ordinary GLB scopes, part naming and colour semantics are unchanged.
- **Button parts.** In the refined Chromium downloads, cuts at mid-height along X and Y gave a 3.999 mm shaft (nominal 4), 4.596 mm blind socket (4.6) and 7.997 mm outside retainer (8). The cap 0.5 mm below its upper face measured 7.999 mm (8). The plunger and retainer were 8.500 and 3.000 mm tall. These are separate inspection readings. Generic part reports contain no inferred button recipe.
- **Browser.** In an isolated production Chromium run the four refined downloads took 51.02 s to prepare, with a 229 ms cancellation response in a separate sampling attempt. Peak sampled sum of RSS across this browser's processes was 1,325,840 KiB, sampled every 500 ms through CDP process IDs and macOS ps. Shared pages can be counted twice and short peaks missed. A prior run took 49.31 s, with 69 ms cancellation and 1,281,872 KiB. A final production repeat took 39.56 s with 71 ms cancellation and 1,448,608 KiB. Checked the 390 px dialog, signed gaps, JSON reports, wrong-scope refusal, cancellation before download, invalidation, GLB disable, unchanged history and input file. The ordinary browser suite also covered the indexed starter, 1:1 / 200 / 100 mm sizing, metre-calibrated GLB, planar and oblique cases and a worker failure.
- **Repeatability.** Repeated 192³ STL and GLB SHA-256 prefixes for base / lid were `e70f3cef56aa` / `37a7f78b2293` and `3effecc2e339` / `bf5db44b00eb` ordinary. Refined values were `6cbe5dfb90e9` / `b7c0b829d880` and `ad111633afe8` / `2896cb2fb68e`. Refined Node and Chromium matched on all four STL files including `e9616e715e30` and `0e240e414779` for the buttons. The 256³ STL pair repeated as `d5e4c18b5f07` and `7550a926ab70`. Native serialization and undo count were unchanged. These fixture hashes do not establish platform-independent determinism for arbitrary projects.

## Printable trial

`scripts/component-fit-coupons.mjs` now creates nine separate Z-up STL files, a native project, `coupon-geometry.json` and `PRINT-CHECKLIST.md`. It derives three wall openings and both button pieces from the example electronics project. The pin stands on a rounded square foot and the rings have rounded square exteriors. Two independent runs produced identical SHA-256 values for all nine printable files. Each oriented file was decoded again, checked for topology and measured. The two USB coupon apertures were 14.620 × 16.800 and 7.400 × 4.800 mm. The round wall chord measured 4.582 mm at 0.137 mm off centre and the retainer floor measured 1.000 mm.

| Nominal radial gap | Measured X / Y gap | Measured X / Y bore |
| ---: | ---: | ---: |
| 0.200 | 0.19956 / 0.19971 | 6.39775 / 6.39851 |
| 0.300 | 0.29956 / 0.29971 | 6.59775 / 6.59852 |
| 0.400 | 0.39956 / 0.39971 | 6.79775 / 6.79852 |

The 6 mm pin measured 5.99863 / 5.99910 mm. These small independent models have different sampling layouts from a full assembly. Print two sets at 100% in mm. Label the three rings before removal. Record printer, material, slicer, orientation, nozzle, wall count, temperatures, layer height and compensation. Once cool, zero the calipers, note their resolution and measure three times in X and Y at 5 mm up the pin and midway through each bore. Record ranges and compute (bore − pin) / 2 per axis. Test both entry faces and rotate 90° without forcing. Record binding, play and first-layer flare. Test the real cable housings, button travel, retention and return separately. Recheck the chosen fit on the intended mating parts in production orientation. No printed fit or hardware dimensions were verified here.

## Reproduction and integration

Run from the task checkout. The ignored folder holds disposable copies of the Phase 11 generated fixtures. Electronics SHA-256 starts with `c6db91a5cff9` and grips with `4ee9f4708acd`. Use the generated samples only. The headless scripts import the compiled test modules, so run the quick suite first. Each verification invocation makes a fresh subdirectory for its files and JSON. The slot and rail fixtures are generated in memory.

```sh
npm run test:quick
TEST_CONCURRENCY=2 npm test -- export-slots export-accuracy export-estimate export-quality staged-boolean-export export-resolution
TEST_CONCURRENCY=2 npm test -- enclosure-recipe enclosure-features sculpt-detail export-resolution staged-boolean-export
TEST_CONCURRENCY=2 npm run check

fixtures=/Users/brettjames/development/vrappPOC/work/phase-11-detail
out=work/phase-11-10
mkdir -p "$out"
cp "$fixtures/components/electronics-enclosure.form" "$fixtures/grips.form" "$out/"
for fixture in electronics-enclosure grips rails slot
do
  for mode in baseline refined
  do
    node --expose-gc scripts/verify-export-accuracy.mjs "$fixture" "$mode" || exit 1
  done
done
for u in 0 0.035 0.070 0.104 0.139 0.174 0.209 0.243
do
  node --expose-gc scripts/verify-export-accuracy.mjs slot local "$u" || exit 1
  node --expose-gc scripts/verify-export-accuracy.mjs slot faces "$u" || exit 1
  if [ "$u" != 0 ]
  then
    node --expose-gc scripts/verify-export-accuracy.mjs slot faces 0.139 "$u" || exit 1
  fi
done
node --expose-gc scripts/verify-export-accuracy.mjs electronics-enclosure 256

for batch in first second
do
  mkdir -p "$out/$batch"
  node scripts/component-fit-coupons.mjs "$out/$batch" ../electronics-enclosure.form || exit 1
done
shasum -a 256 "$out"/first/*-coupon.stl "$out"/second/*-coupon.stl

npm run build
EXPORT_SMOKE_PORT=5451 node scripts/export-accuracy-browser-smoke.mjs
EXPORT_SMOKE_PORT=5453 node scripts/export-accuracy-browser-smoke.mjs --slot
for u in 0 0.070 0.139 0.209
do
  SLOT_OFFSET_MM="$u" EXPORT_SMOKE_PORT=5455 node scripts/export-accuracy-browser-smoke.mjs --slot-faces || exit 1
done
EXPORT_SMOKE_PORT=5452 EXPORT_SMOKE_PRODUCTION=1 EXPORT_SMOKE_REPORT="$out/ordinary" node scripts/export-browser-smoke.mjs
```

The verification directory includes `report.json` with per-stage profiles, errors, checksums, GLB edge counts and section hits. The browser run keeps downloaded STLs, individual print reports, a narrow screenshot and `browser.json`. Compare downloaded file hashes to the headless refined base, lid and buttons. The generated native coupon projects may have fresh IDs. Compare the printable files directly.

- Quick suite passed 21/21. Focused export tests passed 41/41 and the enclosure, feature, sculpt, resolution and staging group passed 63/63. Full check passed 1,965/1,965 tests across 154 files, including format, lint, strict types and production build.
- The six tests in `tests/export-slots.test.mjs` cover per-axis and off-centre chunk boundaries, combined edge refinement, disabled and oblique cutters, overlapping patches, work and memory bounds, cancellation and the decoded High STL. The `--slot` and `--slot-faces` production browser checks generate disposable native fixtures and reopen both downloads. The slot-only runs do not need either copied fixture.
- The four new tests in `tests/export-accuracy.test.mjs` exercise missing, shifted, obstructed, ambiguous and thin geometry, transform and part identity, no invented pair on ambiguous inputs, unchanged native bytes, cancellation, stale work, exhausted refinement and memory budgets, colour placement, repeated bytes and the residual tie.
- Integration touches the export dialog and printable download handling in `src/main.ts`, plus retention of ordinary indexed STL chunks. Preserve any concurrent unrelated UI work. The optional edge and local cell callbacks on the dense export path in `src/mesh.ts`, `src/mesh-extraction.ts` and `src/compositor.ts` must remain absent for live editing. No project format, enclosure authoring, sculpt scheduling, package scripts, public MCP tool or fit defaults changed.
- Keep local refinement experimental. Future work includes reducing sliver triangles and residual rounding, handling multiple narrow axes and non-aligned geometry, testing combined offsets and validating printed parts.
