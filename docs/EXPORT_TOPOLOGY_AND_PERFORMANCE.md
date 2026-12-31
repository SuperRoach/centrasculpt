# Pliant export topology and performance

For the current desktop default, see [Curved surface reduction in High STL](EXPERIMENTAL_CURVED_DETAIL.md). The measurements here cover the earlier High path. To reproduce those files in the dialog, turn off **Advanced settings → Reduce curved surfaces**. Calibrated printable parts already bypass the additional step.

The benchmarks below predate the [Phase 11.9 capacity changes](PHASE_11_9_SCULPT_CAPACITY.md). The integrated Fast preset admits up to 3,500,000 triangles for STL and GLB. Standard accepts 2,000,000 prepared triangles and High accepts 1,200,000. These limits apply to the input to each encoder. Standard welds and cleans the mesh, so a clean STL may have as many triangles as Fast. Above 1,000,000 input triangles, High STL first simplifies flat regions of committed meshes one chunk at a time, preserving the boundaries between chunks. This also applies to single-object 3MF exports. If the prepared mesh is still too large, try Standard or Fast. The editor and compact buffers count toward the export budget, which now goes up to 1024 MiB (1 GiB). Memory admission applies to every preset. The STL continuity check uses the bit width of the largest welded vertex ID, including meshes with more than 4,194,304 distinct vertices.

Run `node scripts/fast-export-capacity-smoke.mjs --full-chromium` after a production build to check the current ceiling. A painted 3,500,000-triangle indexed layer used Auto 768 MiB for both formats. The downloaded Fast STL and GLB preserved every position and the GLB also preserved every vertex colour. Both declined a fixed 384 MiB budget. Fully expanded triangle arrays with paint can still exceed the top tier at the same triangle count.

All presets count the snapshot buffers, including indices and unreferenced vertices. Standard reserves 152 bytes per corner for processing and High reserves 264 to include planar cleanup. Both use typed arrays to look up exact vertex and face matches, accumulate normals and track edges. Welded GLB exports also budget for the largest possible indexed output during packing. Auto starts at 256 MiB. An expanded or heavily painted mesh can require more memory than an indexed mesh at the same triangle count.

Run `node scripts/high-export-capacity-smoke.mjs` to check High at 1,000,000 and 1,200,000 triangles and Standard at 2,000,000. It reserves 64 MiB for the editor and verifies a closed torus in both the binary STL and the GLB index accessor.

## GLB colours

Since 0.10.16, Fast, Standard and High use each layer's sRGB swatch independently of the viewport mode. Solid layers share a material when their colours match. The exporter converts the swatch to a linear glTF base colour. On painted layers it blends paint over that base and writes the result to `COLOR_0` with a white material. Both routes keep the standard export roughness and metalness.

Unified Boolean GLB uses the colour of the layer that supplies each surface, including a cutter on a subtraction face. A uniform result uses a solid material. Mixed colours use vertex sampling at the evaluated mesh resolution, so a transition can interpolate across a triangle. High preserves vertex colour boundaries by skipping planar simplification on those meshes. STL remains geometry only.

## Recommendation

Use **High STL** at actual size for printable mechanical parts. Keep the existing part scope, grid and fit checks. Start with 192³ and use the 256³ cap only if an independent measurement warrants its cost and the original limits admit the job. For the 0.1 × 2 mm opening, use **Refine narrow slots** and **Refine slot faces** together. For posts or cut edges that are present but displaced, compare **Refine surface crossings** separately. These remain opt-in. Fast GLB retains the full sampled colour and normal data.

All comparisons are against detached `5bf9856d7297e329f687c60256a970483168486e` plus the frozen [Phase 11.10 accuracy files](PHASE_11_10_EXPORT_ACCURACY.md), SHA-256 `767e02522af3c803467265c226803bf43c9f4723d91c179f847701da3d8f58a1`. The unmodified overlay and initial status are under ignored `work/export-performance/baseline/` and `baseline.status`. The baseline tree used for measurements has identical production sources plus the benchmark recording changes. No user project, original file, live scene or headset was used.

## What changes

- In the first electronics base profile, extraction took 0.61 ms, chunk cleanup 19,933 ms and the entire High STL 25,042 ms. A holder CPU sample also identified repeated source metadata serialization, duplicate-face keys and one-ring tests. The old staged path could rebuild an editor-wide JSON revision for each inner-loop progress poll.
- Boolean preparation still checks revisions on entry, per chunk/pass, on actual yields, on resumption and before returning. Every poll checks for cancellation. Avoid serializing the entire source again between those checkpoints. All sampling, winding, geometry, work and memory gates remain in place. A microtask edit between synchronous polls can take until the next checkpoint to be reported.
- Exact welding uses a short hash chain over Float32 coordinates, confirms each coordinate and colour, treats signed zeros as equal and uses exact string keys on overflow. Compact numeric face and unordered edge keys stay within the safe integer range. Large face IDs use strings. Typed incident lists retain the first-face order and require one closed directed cycle. Lookups involving two large fans use a separate edge set. A pass that cannot remove any faces stops. GLB keeps its preset, transforms, layer IDs, colour and normal semantics. STL and GLB retain independent output paths.
- The STL validator groups exact physical Float32 coordinates and edge pairs with stable radix passes. It still counts every edge, direction, degenerate triangle, component and signed component volume. Equal coordinates stay equal across chunk boundaries. No epsilon weld is used. The benchmark's 600,000-triangle ceiling bounded corner IDs to 21 bits. Each sort uses two typed index buffers and 2,048 counters.
- High STL can reuse the validator's vertex IDs and opposite directed edges. Only a single unpainted source with one closed outward shell and clean initial checks is eligible. After unit conversion and precision stabilization, exchange diagonals only inside strictly convex quads with an exactly constant coordinate. Require matching winding, a better worst length-to-altitude ratio and no known competing diagonal. Revisit neighbouring edges on a bounded stack. The search caps are 256 incident steps and 12 attempts per input corner overall.
- In up to 12 passes, remove an interior vertex along an existing edge only when its complete oriented fan is flat in a coordinate plane or every incident face contains a common axis direction with an opposite collinear spoke. This permits reducing straight creases while retaining the crease itself. Verify the link condition, unchanged facing and summed fan area within relative 1e-12. Each surviving replacement triangle must have longest edge under 64 times its altitude. Lock touched endpoints for that pass. Candidate degrees are 4–32 and target degrees at most 128. No new positions, smoothing or normal-based approximation. Curved sections with no such exact redundancy remain.
- Validate the candidate from its **actual Float32 mm corners again**. Require clean topology, equal dimensions, the same Euler characteristic and no increase in triangles whose longest edge exceeds 1,000 times its altitude. A failed candidate keeps the validated original. Cancellation or stale state aborts delivery. The optional curved stage follows this check. Existing enclosure inspection still reads the final binary after encoding. The optional print report field `exactPlanarRemoved` counts just this physical step. `printPlanarMs` excludes both validation passes.
- The benchmark used 2M intermediate evaluated triangles, 1M / 600k / 500k Fast / Standard / High admission, 600k final STL, 64M work per sampling stage and 256M overall. No new grid or budget choice. That benchmark reserved 480 bytes per admitted High corner. The extra plane pass uses 8 bytes per corner for IDs and twins, 8 for indices and incident links, 5 for the queue, 21 per unique vertex for fan state and 12 per output corner, plus small fixed arrays. It reuses the physical validation stage within High's existing estimate. Admission estimates exclude JS/runtime and diagnostic overhead.

## Measurement contract

All geometry rows compare like-for-like exports. Physical size is 1:1. The grid is the **evaluated** value, which can be below the requested cap. Raw counts come from the staged compositor. High STL means the same preset on both sides including existing chunk preparation. The assembly cases use `exportPartSTL` with the inherited 768 MiB option. Isolated part GLB uses `prepareBooleanExport`, `physicalGLBSources` and `encodeExport` at Fast in the accuracy harness. Edge-only GLB is a diagnostic comparison. It does not add a new UI mode. Synthetic fixtures use the Phase 7.5 diagnosis harness at its 512 MiB research budget, including High GLB where indicated. This is a headless budget, separate from the current 256, 384, 768 and 1024 MiB UI choices.

Measured with Node 26.8.1 on macOS arm64, Apple M5 Pro, 15 logical processors. One process per fixture/configuration and repeat, no discarded warmup. The synthetic timer covers real Boolean preparation, measuring, cleanup, validation and encoding. The assembly timer includes physical checks and the final report. Both exclude fixture setup, writing files and offline reloading. The assembly GLB follows STL reload, lid follows base and peak process RSS is cumulative at return. Synthetic RSS is sampled at encoder return. Figures include runtime and setup overhead. They cannot be compared directly to the tracked export budget. Independent checks and browser measurements use separate processes.

The 180 × 100 × 80 mm case has an offset cavity and an 8 mm floor opening. The 443 mm holder and Boolean array use their original synthetic cutters. The asymmetric curved fixture is a stored 192³ SDF. The small analytic box and sphere use the production feature heuristic. The electronics and grips inputs are disposable archive copies. Rails and slot are generated by the Phase 11.10 harness. Repeated runs compare hashes of the same case and preserve the native serialization and undo history. Only synthetic fixtures use the Phase 7.5 harness's explicit redo count comparison.

Host load changed considerably during the work. Concurrent builds, browser tests and other development work ran on this Mac. Raw data records the one-minute load average per launch, not CPU utilization. Compare timings within the same row. Do not multiply stage ratios by the polygon savings.

## Delivered geometry at the 192 cap

All rows are High STL. Vertices count unique decoded positions, not the three corners stored per STL facet. A sliver has longest edge divided by its corresponding altitude greater than 1,000. Totals cover the whole file. Reductions here are **relative to the existing High files**. Raw-to-final ratios would overstate the gains.

| Fixture | Grid | Raw faces | Delivered faces | Fewer | Vertices | File bytes | Slivers |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Electronics base | 192³ | 900732 | 146342 → 23648 | 83.84% | 73167 → 11820 | 7317184 → 1182484 | 6425 → 804 |
| Electronics lid | 192³ | 449716 | 112606 → 15864 | 85.91% | 56305 → 7934 | 5630384 → 793284 | 10825 → 1352 |
| Rail base | 192³ | 601872 | 102394 → 10266 | 89.97% | 51199 → 5135 | 5119784 → 513384 | 5424 → 749 |
| Rail lid | 192³ | 288116 | 33924 → 8476 | 75.01% | 16964 → 4240 | 1696284 → 423884 | 2890 → 1194 |
| Grips | 192³ | 900636 | 154804 → 30094 | 80.56% | 77398 → 15043 | 7740284 → 1504784 | 5728 → 908 |
| Slot + faces | 192³ | 415888 | 68426 → 9300 | 86.41% | 34213 → 4650 | 3421384 → 465084 | 4569 → 355 |
| 180 mm case | 192³ | 927464 | 84848 → 12304 | 85.50% | 42424 → 6152 | 4242484 → 615284 | 5169 → 596 |
| Boolean array | 104³ | 107896 | 45758 → 3046 | 93.34% | 22881 → 1525 | 2287984 → 152384 | 2832 → 0 |
| 443 mm holder | 192³ | 361420 | 81942 → 5870 | 92.84% | 40973 → 2937 | 4097184 → 293584 | 5048 → 295 |
| Box | 23³ | 8488 | 4480 → 296 | 93.39% | 2242 → 150 | 224084 → 14884 | 14 → 0 |
| Sphere | 16³ | 3120 | 3120 → 2712 | 13.08% | 1562 → 1358 | 156084 → 135684 | 0 → 0 |
| Curved SDF | 192³ | 293776 | 293776 → 292364 | 0.48% | 146890 → 146184 | 14688884 → 14618284 | 162 → 162 |

## End-to-end timing under mixed load

Three fresh runs per configuration. Times are median milliseconds with min–max. Speed is before median divided by after median. Peak MiB is the largest observed process high-water mark at return. The one-minute load averages at launch spanned 4.53–85.40. This matrix is useful for **variability and repeatability**. In particular the 7.08× case result includes unusually slow baseline runs and both lid medians regressed. Use the alternating-order measurements below for a second comparison.

| Fixture | Before ms | After ms | Ratio | Peak MiB |
| --- | ---: | ---: | ---: | ---: |
| Electronics base | 29747 (25472–39324) | 15459 (7909–24679) | 1.92× | 661 → 577 |
| Electronics lid | 5405 (4772–6373) | 10311 (4655–24121) | 0.52× | 1726 → 1563 |
| Rail base | 14052 (13296–29010) | 8525 (5299–20144) | 1.65× | 583 → 491 |
| Rail lid | 4610 (4016–5885) | 5231 (3963–12211) | 0.88× | 1270 → 1150 |
| Grips | 33033 (29044–85850) | 12742 (8297–25270) | 2.59× | 599 → 571 |
| Slot + faces | 6200 (3121–9753) | 3043 (2670–8067) | 2.04× | 645 → 586 |
| 180 mm case | 30554 (11870–32117) | 4315 (3812–10644) | 7.08× | 492 → 430 |
| Boolean array | 3933 (2786–6062) | 995 (961–3063) | 3.95× | 295 → 256 |
| 443 mm holder | 10766 (6644–14821) | 2709 (2620–9706) | 3.97× | 432 → 383 |
| Box | 373 (265–536) | 136 (135–404) | 2.74× | 195 → 150 |
| Sphere | 72 (52–86) | 54 (51–69) | 1.33× | 147 → 149 |
| Curved SDF | 5140 (3583–7186) | 2615 (2436–11942) | 1.97× | 702 → 522 |

### Stage profiles

Independent medians in ms, before / after. Sampling and meshing are compute counters. Extraction and chunk processing are elapsed time. The new physical pass has one value. Validation includes precision stabilization and candidate revalidation when applicable. Setup, cooperative yields, measuring, scaling, report generation and other costs prevent summing these into total duration. A sub-millisecond chunk time usually indicates the existing direct admission path.

| Fixture | Sample | Mesh | Extract | Chunk | Optimise | New pass | Validate | Encode |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Electronics base | 1731.3 / 3081.4 | 614.9 / 1184.1 | 0.9 / 0.9 | 23238.4 / 5096.1 | 2309.5 / 1162.2 | 937.6 | 748.8 / 790.3 | 28.9 / 7.3 |
| Electronics lid | 528.7 / 869.9 | 308.4 / 562.2 | 0.5 / 0.8 | 0.3 / 0.7 | 3570.1 / 4877.6 | 1750.5 | 440.3 / 546.6 | 25.9 / 6.2 |
| Rail base | 2532.1 / 3607.6 | 361.4 / 569.6 | 1 / 0.8 | 9611.3 / 2207.7 | 1183.3 / 595.7 | 399.5 | 172 / 262.1 | 14.9 / 3.5 |
| Rail lid | 2497.4 / 3222.2 | 213.9 / 261.3 | 0.5 / 0.7 | 0.3 / 0.5 | 1535 / 939.5 | 119.9 | 72 / 86.7 | 4.6 / 3.3 |
| Grips | 2230.8 / 2489.2 | 984.3 / 1184 | 0.9 / 1.1 | 26402.1 / 3510 | 2028.4 / 1452.5 | 1253.4 | 654.8 / 1245.1 | 25.7 / 13.1 |
| Slot + faces | 408.5 / 376.8 | 393.2 / 378.5 | 0.8 / 0.8 | 0.7 / 0.6 | 4649 / 1563.7 | 267.7 | 146.3 / 145.2 | 11.3 / 3.5 |
| 180 mm case | 454.8 / 320.4 | 881.8 / 659.2 | 0.7 / 0.7 | 25690.2 / 2069.4 | 1779.8 / 493.4 | 210.3 | 135 / 127.4 | 12.5 / 3.7 |
| Boolean array | 198.9 / 205.1 | 85.1 / 84.6 | 0.4 / 0.4 | 3076.8 / 383 | 439.6 / 126.7 | 64.7 | 71 / 72.7 | 6.8 / 1.6 |
| 443 mm holder | 577.2 / 572.2 | 299.2 / 336.6 | 0.8 / 0.7 | 7797.5 / 968.5 | 1442.6 / 291.3 | 195.8 | 159.4 / 127.3 | 11.2 / 2.2 |
| Box | 1.1 / 1.2 | 16.9 / 19 | 0.2 / 0.2 | 282.7 / 65.7 | 46.4 / 15.3 | 11.4 | 13.5 / 15.4 | 1.4 / 0.2 |
| Sphere | 0.5 / 0.5 | 6.1 / 5.8 | 0.2 / 0.2 | 13.9 / 8 | 25.2 / 9.8 | 6.7 | 18 / 15.6 | 1.1 / 1 |
| Curved SDF | 210.8 / 208.4 | 300.2 / 274.7 | 0.6 / 0.8 | 628.1 / 108.7 | 3254 / 674.7 | 110.6 | 432.9 / 943.2 | 21.2 / 26.2 |

### GLB

The delivered bytes matched before and after in each repeated row. No GLB face savings are claimed. High shows the indexed vertex count. Fast shows unique positions, with three attribute corners per triangle on disk. The same high load affected GLB, including large slowdowns in some Fast runs. Sampling and colour work remain substantial. The assembly values are cumulative process peaks after the preceding STL inspection.

| Fixture | Quality | Faces | Vertices | Bytes | Before ms | After ms | Optimise ms | Pack ms | Peak MiB |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Electronics base | Fast | 900732 | 450362 | 97280416 | 3465 (3290–4199) | 9259 (3756–10769) | 53.9 / 103.5 | 197.6 / 508.8 | 1355 / 1189 |
| Electronics lid | Fast | 449716 | 224860 | 48570684 | 1793 (1356–2565) | 1939 (1526–5418) | 50.5 / 52.5 | 149.8 / 137.7 | 1926 / 1802 |
| Rail base | Fast | 601872 | 300938 | 65003540 | 4128 (3219–6280) | 6344 (3577–10455) | 44.6 / 81.9 | 138.2 / 244.5 | 997 / 977 |
| Rail lid | Fast | 288116 | 144060 | 31117920 | 2969 (2817–3164) | 5018 (2996–8497) | 28.9 / 42.5 | 83.3 / 122.8 | 1315 / 1324 |
| Grips | Fast | 900636 | 450314 | 97270048 | 4118 (4017–9402) | 8065 (4287–13124) | 59.1 / 105.8 | 212.6 / 537 | 1266 / 1240 |
| Slot + faces | Fast | 415888 | 207944 | 44917268 | 1209 (890–1520) | 1245 (1054–4349) | 46.2 / 43.4 | 117.7 / 131.2 | 864 / 820 |
| Boolean array | High | 107896 | 53950 | 2591020 | 846 (570–974) | 549 (440–2683) | 407.8 / 137.7 | 14.9 / 14.9 | 292 / 277 |
| Box | High | 4480 | 2242 | 81880 | 103 (73–119) | 72 (64–270) | 70.7 / 39.3 | 4.5 / 4.9 | 144 / 140 |
| Sphere | High | 3120 | 1562 | 57532 | 45 (33–51) | 28 (25–143) | 28.6 / 11.3 | 4.2 / 4.4 | 151 / 145 |

## Alternating-order timing checks

Three additional pairs for each row, ordered baseline first, candidate first, baseline first. Each synthetic run used a fresh process. Each lid pair used a fresh process per version for the two lids together, electronics then rail, without a preceding base or GLB export. All outputs matched their own version’s earlier file hashes. Process CPU is user plus system time across threads during export. It can exceed wall time. Load averages ranged from 31.32 to 64.65. Values in parentheses are elapsed min–max. Ratios use the respective medians.

| High STL | Before ms | After ms | Wall ratio | CPU ms | CPU ratio |
| --- | ---: | ---: | ---: | ---: | ---: |
| Boolean array | 8784 (6745–10218) | 1409 (1073–2375) | 6.23× | 5618 → 1808 | 3.11× |
| 443 mm holder | 16121 (10697–20627) | 6700 (2808–7874) | 2.41× | 12002 → 3972 | 3.02× |
| 180 mm case | 45704 (16528–54900) | 7483 (4413–8496) | 6.11× | 21767 → 5871 | 3.71× |
| Curved SDF | 8621 (6016–10200) | 2919 (2697–11241) | 2.95× | 6261 → 3904 | 1.60× |
| Box | 450 (359–711) | 148 (142–258) | 3.04× | 741 → 371 | 2.00× |
| Sphere | 77 (62–144) | 86 (60–104) | 0.90× | 161 → 163 | 0.99× |
| Electronics lid | 20913 (6879–21929) | 9713 (8821–12788) | 2.15× | 9009 → 7528 | 1.20× |
| Rail lid | 11252 (11048–18605) | 7134 (6688–8157) | 1.58× | 7205 → 5921 | 1.22× |

The Boolean array and 180 mm case showed the strongest repeated wall-time gains. Both also used about a third of the CPU time. That distinction matters on this host. The two lids used about 16–18% less CPU in isolation, though the full matrix includes slower lid medians. The sphere shows no reliable speed gain. The curved case illustrates the separation between cheaper processing and a much smaller change in file size.

## Larger grid and slot controls

At the 256³ cap the ordinary electronics base had 1,622,200 raw faces. Both versions refused Fast GLB at the unchanged one-million limit. The single High STL runs went from 214,248 to 35,902 triangles and 146.34 to 46.63 seconds. The lid had 802,068 raw faces and went from 145,900 to 34,632 delivered, 89.98 to 22.26 seconds. Process peaks at base/lid return increased from 550/550 to 664/716 MiB in those runs. This is a real observed memory trade-off under heavy concurrent load. The base had 8,165 → 1,286 slivers. No resolution fallback or higher admission was introduced.

The ordinary centred 0.1 × 2 mm opening still closed at the 0.278075 mm global step. The ordinary report still identified the missing opening despite clean topology. Its STL went from 67,906 to 9,190 faces. Width-only refinement gave 68,574 → 9,178. At 95% depth the latter still measured 0.11027 × 2.15277. With face refinement at the same 7,077,888 global samples the centred file measured 0.10000 × 2.00000 at 5%, 50%, 85% and 95%. The 533 slivers in the slot neighbourhood became zero, with minimum local altitude improving from 3.70e−9 to 0.000390 mm. That local count differs from the 355 slivers in the whole new file. At just 0.0001 mm inside the inner face its height still reached 2.27373 mm. Neither reduction nor the accuracy controls eliminate the very last rounding at the mouth.

The offset sweep covered eight width-only placements and 15 face-refined placements. Lateral shifts were 0, 0.035, 0.070, 0.104, 0.139, 0.174, 0.209 and 0.243 mm. At 0.139 lateral shift, seven further samples used the nonzero shifts along the depth axis. All 23 baseline STL/GLB pairs matched their frozen hashes. The 23 new GLBs were byte-identical to their controls. In each refined placement the two delivered formats retained 273 clear through rays, surrounding material witnesses and clean edge checks. No sampled profile changed its crossing count between STL versions, including ambiguous width-only sections. Largest change in a matched crossing was under 1e−12 mm. With both controls on, the maximum width or height error at the checked stations at least 0.001 mm inside the face was 0.0000032 mm across both formats.

Face-refined STL went from 66,268–69,062 to 8,486–16,852 faces. Fourteen of the 15 placements finished with zero slivers in the slot neighbourhood. The remaining one at 0.139 lateral and 0.035 depth retained one local sliver with an altitude of 1.48e−8 mm. The offset files also passed the independent silhouette, section and surface comparisons below. At 256³ both electronics parts passed those checks with maximum sampled distance and depth differences below 1e−12 mm.

## Geometry, fit and repeatability

All 12 ordinary High STL files above passed an independent check using Three STLLoader, string-keyed exact vertex and opposite directed edge pairing, component traversal, facet normal comparison and positive signed volume. The comparator also checked both directions with up to 4,096 vertex/centroid-to-triangle samples per direction, three 300² silhouette masks and three 96² grids of depth and successive interval measurements. No changed pixels, changed crossing counts, new shell, changed bounds or Euler change. Maximum observed distance below 1e-12 mm, maximum section difference below 1e-12 mm and relative area/volume differences below 1e-9. Existing needle faces can make the ordinary Three closest-point calculation report a 0.00001372 mm discrepancy on the very same lid. The new offline comparator uses oriented edge half-spaces and clamped segment distances, retaining the 0.000001 mm comparison threshold. The existing curved gates remain unchanged.

Measurements in mm on reopened files agree across the two pipelines on the inspected lines. They measure agreement with the **sampled baseline**. They do not certify continuous surface equality to the design, printability or physical fit.

- Electronics base and lid measure 106 × 33 × 70 and 106 × 7 × 70. The 3 mm floor and walls, 100 × 64 cavity, 99.4 × 63.4 lip and 0.300 gaps on both axes survived. Three opening centre lines stayed clear. At 50% wall depth the two ordinary USB apertures measured 14.620 × 16.800 and 7.400 × 4.800. At 85% depth their widths were still 14.711 and 7.451. The 4.6 button was 4.587 × 4.577 in the middle. Four post pairs measured 5.975–5.996 outside and 1.913–1.988 at the bore. All eight existing ordinary review lines still warrant review. Crossing refinement retained the improved 1.958–1.997 bores, nominal USB widths at 85% and a largest span error of 0.0423. The 192 step is 0.567, larger than the design clearance.
- Rail walls and floor measured 0.800, plate 1.600. Channel widths at 20/50/80% were 44.6021, 44.4000 and 44.1979, with webs 0.499, 0.600 and 0.701. The corresponding ordinary slide widths 44.3021, 44.1000 and 43.8972 retain the approximately 0.150 gaps. One longitudinal station cannot establish the full sliding fit.
- The sculpted −X grip section retained 1.84331 ordinary and 1.83288 refined against the 1.80093 sampled source. The +X mark could not be isolated by the inherited sparse probes. The large reduction on the grips case includes its flat enclosure. The dense curved SDF gives a better indication for purely curved artwork.
- The holder and array retain three 18 and three 45 openings respectively and a 50.500 floor interval on the named cuts. Synthetic maximum absolute ordered-field residuals at decoded corners and centroids were unchanged, including 1.04557 holder, 1.66072 array, 0.41635 large case and 0.03214 dense curved. The coarse box and sphere already had 2.67161 and 0.78928 residuals. These are field magnitudes, not Euclidean error bounds. Removing redundant triangles cannot restore missing source detail.
- Single 192³ edge-refined STL comparisons gave 146,230 → 20,472 electronics base, 112,206 → 14,590 lid, 102,394 → 8,696 rail base, 33,570 → 9,972 rail lid and 154,438 → 26,452 grips. The two button parts went from 33,868 → 8,722 and 24,802 → 6,032. Some inherited slivers remain, including extremely small positive altitudes below 0.000001 mm. A slicer may discard these. Inspect the slice preview and trial a coupon. No print, self-intersection certification, vertex-only contact proof, headset or mobile memory claim.

## Experiments and trade-offs

1. Numeric lookup and incident lists alone reproduced the same High bytes on the box, Boolean array, holder, large case and dense curve. Repeated whole-scene revision serialization also showed up in a CPU sample. The final speed work addresses both. No extra one-ring passes were added.
2. Contractions alone reduced the centred face-refined slot to 20,092 triangles, yet 4,473 of its original 4,569 slivers remained. A fixed 24-sweep diagonal prototype got 17,530 faces and 3,514 slivers. The bounded affected-edge stack followed by contractions reached 9,300 and 355. On the small box it kept 296 triangles versus the intermediate prototype's 278. The selected algorithm favours consistent quality across fixtures. Counts are not a mathematical minimum.
3. Offline meshoptimizer trials with extrema and crease locks targeted 99% retention on the dense curve and 90% on the holder and array. The curve 292,364 → 289,440 failed the 0.1 mm gate with a 0.27049 mm interval shift, despite a sampled surface maximum under 0.009 mm. Holder 5,870 → 5,282 and array 3,046 → 2,740 passed the offline proxies but had measurable sampled changes up to 0.0532 and 0.0205 mm. These extra reductions were excluded from all claimed gains. No new lossy setting or relaxation of curved acceptance was adopted.

## Browser and tests

Disposable production Chromium profiles on loopback ports 5470–5475 exercised the actual worker and downloads. The four 1:1, 192³, High, 768 MiB crossing-refined marked electronics files took 39.91 → 16.10 s to prepare in individual browser trials. Sampled Chromium RSS sums were 1,411,536 → 1,144,816 KiB. Evaluation cancellation took 61 → 196 ms. For the centred face-refined slot the corresponding values were 3.364 → 3.381 s, 1,110,400 → 1,107,744 KiB and 116 → 93 ms. The new 0.139 lateral case took 3.492 s and cancelled in 131 ms. The RSS samples can miss peaks and double-count shared pages. Times exclude user download interaction. Cancellation is cooperative. In separate Node slot exports, abort from the progress callback to rejection took 21.9 ms during vertex sorting, 5.3 ms during balancing and 0.31 ms during fan reduction. Those exclude the wait to reach a callback.

All four refined part downloads matched the new headless SHA-256 values. Prefixes are `29692838699c`, `71526c86d8c8`, `663c53429365` and `ebc6ab8fde02`. The first two correspond to the base and lid. They differ from the old STL hashes by design. The ordinary worker suite also passed 1:1, 200/100 mm targets, metre-scaled GLB, failure reporting, history, axis and oblique checks. Fast/High counts for the browser cube were 29,292/3,194 with unchanged 300 mm bounds. These different presets are a smoke test only.

Quick suite 21/21. Five new tests cover indexed chunk seams, clean physical footprint, exclusions, abort/stale rejection, colour collisions, signed zero and a tiny off-plane recess. Full `TEST_CONCURRENCY=2 npm run check` passed formatting, lint, strict types, production build and 1,970/1,970 tests in 155 files with zero skips or cancellations. The test runner reported 357.04 s wall. Existing nonblocking lint and build diagnostics remain.

## Reproduction and handoff

Use the detached checkout, its local dependencies and the three disposable inputs extracted into `work/phase-11-10`. For a new comparison, materialize **two** isolated copies of the same frozen code with those inputs, one with this delta. Use the same measurement scripts on both sides. The original CLI predates the box and sphere entries. The measurement side adds only fixtures, recording and index-aware prepared counts. The copied baseline's production sources remain untouched.

```sh
npm run test:quick
TEST_CONCURRENCY=2 npm test -- export-topology export-quality export-experiment export-accuracy export-slots export-resolution export-estimate export-benchmark planar-patches curved-decimation stl.test staged-boolean-export
TEST_CONCURRENCY=2 npm run check

out=work/export-performance
node scripts/benchmark-export-diagnose.mjs --fixtures box,sphere,boolean-array,holder-443,curved-192,enclosure --resolutions 192 --formats stl --repeats 3 --warmup 0 --output "$out/replay"
node scripts/benchmark-export-diagnose.mjs --fixtures box,sphere,boolean-array --resolutions 192 --formats glb --repeats 3 --warmup 0 --output "$out/replay"
for fixture in electronics-enclosure grips rails
do
  node --expose-gc scripts/verify-export-accuracy.mjs "$fixture" baseline || exit 1
  node --expose-gc scripts/verify-export-accuracy.mjs "$fixture" refined || exit 1
done
node --expose-gc scripts/verify-export-accuracy.mjs electronics-enclosure 256
node --expose-gc scripts/verify-export-accuracy.mjs slot baseline
for u in 0 0.035 0.070 0.104 0.139 0.174 0.209 0.243
do
  node --expose-gc scripts/verify-export-accuracy.mjs slot local "$u" || exit 1
  node --expose-gc scripts/verify-export-accuracy.mjs slot faces "$u" || exit 1
  if [ "$u" != 0 ]
  then
    node --expose-gc scripts/verify-export-accuracy.mjs slot faces 0.139 "$u" || exit 1
  fi
done
node scripts/compare-export-topology.mjs "$BEFORE_STL" "$AFTER_STL"
node scripts/experiment-export-curves.mjs --minimal "$out"/after/results/curved-192-0/*.stl
node scripts/experiment-export-curves.mjs --gentle "$out"/after/results/{holder-443,boolean-array}-0/*.stl

npm run build
EXPORT_SMOKE_PORT=5472 node scripts/export-accuracy-browser-smoke.mjs --slot-faces
EXPORT_SMOKE_PORT=5473 node scripts/export-accuracy-browser-smoke.mjs
EXPORT_SMOKE_PORT=5474 SLOT_OFFSET_MM=0.139 node scripts/export-accuracy-browser-smoke.mjs --slot-faces
EXPORT_SMOKE_PORT=5475 EXPORT_SMOKE_PRODUCTION=1 EXPORT_SMOKE_REPORT="$out/ordinary-replay" node scripts/export-browser-smoke.mjs
```

The general CLI includes Fast. Use its High rows for the synthetic results here. The timed matrix called the same child directly with `--child`, choosing High only. Repeat the ordinary part runs and centred faces case three times for the main timing matrix. Set `BEFORE_STL` and `AFTER_STL` to the two matching delivered files. The offline comparator expects single closed, outward binary STLs. In this checkout the ignored `work/export-performance` folder retains the two source snapshots, launchers, measurements and logs. Run `node work/export-performance/summarise.mjs` to rebuild the per-run ledger and aggregate results. Rerunning benchmark launchers in place would replace evidence. Use fresh output directories for new measurements.

For the exact comparison used here, the ignored `before` and `after` snapshots each contain their own compiled core. Keep the baseline compiler list and source-hash list when using the measurement scripts on Phase 11.10. That version has no `src/print-planar.ts`. The direct child mode skips the hash list. For an isolated rerun with copies of both snapshots, the following commands use the existing per-version reference hashes and write new paired records under the copied folder.

```sh
node work/export-performance/pairs.mjs boolean-array holder-443 enclosure curved-192 box sphere
node work/export-performance/lids.mjs
node work/export-performance/slots.mjs
```

The final focused run passed all 89 tests, including the five new regressions. The ignored `work/export-performance/integration.patch` contains only the 13 files changed since the overlay, with SHA-256 values in `integration.json`. Check applicability from the root of a separate checkout containing the same Phase 11.10 baseline using `git apply --check "$PATCH"` with `PATCH` set to the absolute patch path. The two measurement snapshots and inputs stay local.

Integrate **after Phase 11.10**. The performance delta touches `src/boolean-export.ts`, `src/export-mesh.ts`, `src/planar-patches.ts`, new `src/print-planar.ts`, `src/stl-export.ts`, the test compiler list, diagnosis and accuracy scripts, two benchmark helpers, the new comparison script, topology tests and this handoff. Keep the inherited accuracy files and any concurrent unrelated UI or test-suite work. The older `optimisedChunks` diagnostic switch does not disable these changes. To isolate the additional physical pass set its `eligible` condition false and rebuild. To remove the full delta, omit the performance patch from integration. No schema, dependency, UI setting, live mesher, enclosure authoring or source resolution change is required. The original accuracy, performance and curved reduction changes are available separately in Git as `d0c1269`, `4d69bf1` and `9e43424`.
