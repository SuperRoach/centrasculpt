# Phase 11.9 · Local adaptive detail

19 December 2026, Melbourne · `codex/phase-11-9-sculpt-capacity` · [Capacity handoff](PHASE_11_9_SCULPT_CAPACITY.md)

**Result.** With a 64 MiB editor guard the starter sphere accepted 16× finer spacing in a 50.79 mm box. It held two 0.289 mm deep recesses 1.270 mm apart with the intervening ridge unchanged. The identical strokes missed both the original and the whole-layer 2× copy. The 1,492,992-triangle project accepted 4× detail in a 10.05 mm box and finished at 1,498,668 triangles. The existing 1,500,000-triangle cap and memory, axis and page limits remain in effect.

## Try it

1. Select a visible, unlocked, uniformly scaled additive sparse clay layer. In **Sculpt Brush**, choose **Local detail · Experimental**. A tool strip appears over the existing desktop viewport. The app keeps its normal camera, scene, lighting, other layers and WebGL context. The tool is available by default. `?adaptiveDetail=0` hides new creation while keeping saved layers editable.
2. Start with 16 cells at 4×. Click the clay to place a box and focus the camera. Right-drag to orbit and use the wheel to zoom. Try 8 cells at 16× for a small mark on 64³ clay or 6 cells at 4× near the benchmark triangle ceiling.
3. Drag inside the box with Add, Subtract or Smooth. The radius control uses fine steps and displays millimetres. Escape cancels a held stroke. Each completed stroke updates the project. Autosave can checkpoint between strokes while the brush is active. Check the status in the tool strip.
4. Choose **Done**. The fine surface stays visible and pickable. **Edit local detail** brings back the box and brush controls. Use **Download .form** or **Save in Browser** to keep a durable editable copy. Native open, Library open and recovery automatically rebuild the detailed surface. Old experiments can use **Import old .cpatch…** on localhost or HTTPS with the matching parent.
5. To share a mesh, finish the brush and open **Export**. Choose GLB for colour or STL for printing. Choose **Fast** for up to 1,500,000 prepared triangles and leave experimental reduction off to keep the existing triangles. Leave **Export memory** on **Auto**. Fast, Standard and High each choose 256, 384 or 768 MiB based on the preset, scope, format and current editor memory. To enforce a smaller limit, choose a fixed value under **Advanced settings**. Choose the layer or all visible additive layers. Standard and High still perform their normal cleaning or optimisation, with [separate input limits](PHASE_11_9_SCULPT_CAPACITY.md#automatic-budgets-across-quality-presets).

**Scope.** One fixed box per eligible layer. Local sculpting is an explicit desktop brush mode. The parent field stays protected. Choose **Remove detail** and confirm to return to coarse sculpting. Project Undo can restore it. Undo and Redo in the brush operate on individual strokes. Each editing visit that publishes changes makes one project Undo entry on close. Reopening starts fresh history. **Done** changes the in-memory project. Save a native copy when recovery reports pressure.

## Main viewport and mesh delivery

- `src/adaptive-surface.ts` publishes the stitched blocks to the original layer group, with its existing material, pose, shadows and spatial index. It borrows unchanged coarse geometry. Removed coarse chunks remain in the mesher for rollback. During a stroke it updates only changed draw objects and refits or rebuilds the index. Cancellation and local Undo republish the restored geometry. The brush ray is transformed into layer space before querying the index.
- After Done, the layer keeps only the owned draw buffers and block descriptions in addition to its parent and compact edit record. The temporary fine field, scratch and stroke history can be collected. Native opening drives the same reconstruction in cancellable slices, including hidden and locked layers, and checks staging against the available working budget. If rebuilding fails the previous project remains available. Project Undo/Redo rebuilds synchronously, which can stall on a large patch.
- GLB and STL sources borrow the committed mixed mesh directly. The normal worker snapshot takes copies. Direct STL preparation keeps the index arrays when dropping paint. Export checks include the layer revision, fine spacing and mesh counts. An unfinished local session or an unavailable reconstruction blocks delivery. Inspection of a single detailed object uses the same layer geometry.
- A single visible additive adaptive layer already represents its union, so the unified export command can use those triangles directly. Multi-layer Boolean evaluation, cutters and live modifiers use a uniform SDF that can erase marks. Evaluation involving visible adaptive detail is refused with guidance. Use direct layer exports or hide the detailed layers before Boolean preview. Visible additive layers retain the existing separate-shell behaviour. No changes to enclosure operations or device workflows.

### Working memory with the viewport active

The generated native benchmark now keeps the mesh in the main viewport. “After Done” includes the full parent, compact record, history and retained display. “Extra display” counts owned geometry and a per-block allowance. “Rebuild” is the highest estimated editor allocation during staged mesh reconstruction. “Resume” includes the existing view while the next edit prepares. Figures are MiB. The 64 MiB cases are constrained desktop tests. The two Fast columns include the editor after Done plus the encoder’s memory estimate. Auto selects 256 MiB for the first three inputs and 768 MiB for the other three. The same 690,000-triangle control needs 384 MiB for STL and 256 MiB for GLB. See the [format comparison](PHASE_11_9_SCULPT_CAPACITY.md#fast-export-at-the-viewport-limit). Values use the same per-corner costs as before.

| Input | Box | Edit guard | Brush active | After Done | Extra display | Rebuild | Resume | Fast GLB | Fast STL |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 64³ | 8 at 16× | 64 | 16.60 | 4.55 | 3.60 | 28.60 | 32.20 | 64.99 | 73.62 |
| 64³ | 10 at 16× | 64 | 28.42 | 6.52 | 5.57 | 40.42 | 45.99 | 95.74 | 108.48 |
| 64³ | 20 at 8× | 64 | 29.04 | 7.14 | 6.19 | 41.04 | 47.23 | 107.72 | 122.08 |
| 1.10M | 24 at 4× | 64 | 37.21 | 31.87 | 2.73 | 49.21 | 51.94 | 415.60 | 470.41 |
| 1.49M | 6 at 4× | 64 | 44.00 | 43.74 | 0.76 | 56.00 | 56.76 | 523.97 | 592.57 |
| 1.49M | 6 at 4× | 256 | 44.00 | 43.74 | 0.76 | 56.00 | 56.76 | 523.97 | 592.57 |

All six cases matched the SHA-256 of the combined positions, normals, other attributes and indices after Done, staged native reopen and brush resumption. Native re-encoding was exact. Native recovery after Done needed 7.92, 9.89 and 10.51 MiB on the three starter cases. On 1.49M it required 107.64 MiB, compared with 107.90 MiB during editing. Both million-triangle projects still refused worker recovery at 64 MiB and passed direct native saves. The native and Fast limits now agree at 1,500,000 triangles. Standard stays at 600,000 and High at 500,000. Memory and triangle limits apply independently. A larger allocation cannot bypass a triangle refusal.

Staged reconstruction including base meshing took 592–1,369 ms in this run. Load was shared with other work and a browser run. Treat these as observations. Raw output is in `work/phase-11-9/viewport-capacity.jsonl`, with the selected tiers and updated estimates in `work/phase-11-9/auto-adaptive-capacity.jsonl`. Memory estimates exclude GPU resources, browser internals, garbage collection and process overhead.

## Native format and default decision

Only projects with fine edits write **FORM v27**. Placing a box alone leaves the native file unchanged. Projects without adaptive data keep their existing v24, v25 or v26 encoding. Earlier builds cannot open v27 files. Keep a copy in the older format if needed. Removing the last box makes the normal writer eligible again.

- `src/adaptive-record.ts` merges changed rows at stroke boundaries. Each stored sample uses eight bytes for a global fine-grid index and the exact Float32 replacement bits. The writer records a box, factor, count, byte offset and checksum per layer. Sorted little-endian pairs follow paint and precede reference assets. The file carries no fine mesh, full interpolated tile or stroke log. The exact coarse SDF, paint and masks remain in their usual sections.
- `src/project-adaptive.ts` checks layout, source eligibility, ordered unique indices, finite bounded values, counts and offsets. A 32-bit checksum covers the layout, nearby parent SDF and override words. Project and layer IDs can change on Library import. This checksum detects accidental corruption and provides no authentication. The reader rebuilds a compact record. Project staging regenerates the mesh. Activating the local brush reconstructs the editable field and fine mask.
- Both reader and writer recount the fine grid using two sign planes and count the transition shell one cell at a time. They charge the positive difference over the replaced coarse cells on top of the full base count. The 1,500,000 limit includes hidden layers. A cached base record never bypasses this validation. The editor also checks aggregate fine samples against `MAX_PROJECT_VOXELS`, the 1,153-sample axis guard and the existing page budget.
- Completed records are immutable in the live editor. Project history counts unique records once. Snapshot capture copies the record, including while the local brush is active, and worker transfer moves only owned buffers. Starting a stroke interrupts background work. Cancelled or rejected strokes restore the previous mesh and record. The worker and manual save paths include record bytes and a 2 MiB validation allowance. The native reconstruction guard remains 256 MiB. Optional worker record reuse also respects a smaller working limit.

**Decision.** Show the desktop control by default. An explicit placement or local edit request allocates the working field. Existing records automatically restore a visible mesh. Automatic placement for ordinary brush strokes would change file compatibility and can trigger page or triangle limits.

## Native persistence measurements before viewport integration

Historical baseline with the previous separate dialog. Its closed measurements exclude fine geometry. Use the main viewport table above for current totals. The on-disk format is unchanged.

Generated Node fixtures, two three-dab Subtract strokes per row. The script compared the reopened mesh attributes and index bytes by SHA-256, required byte-identical re-encoding, and compared successful recovery worker output with the native file. All six manual round trips passed. The same recovery worker ran with the dialog open and after Done. Numbers for memory are editor estimates in MiB. “Recovery” includes tracked editor state plus the snapshot and serialization estimate. “Refused” means admission failed before the worker copy.

| Input | Box | Guard | Changed samples | Original → saved bytes | Added bytes | Tracked open → closed | Recovery open → closed |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 64³ | 8 at 16× | 64 | 46 | 330,374 → 330,894 | 520 | 16.60 → 0.94 | 19.98 → 4.32 |
| 64³ | 10 at 16× | 64 | 46 | 330,374 → 330,894 | 520 | 28.42 → 0.94 | 31.79 → 4.32 |
| 64³ | 20 at 8× | 64 | 46 | 330,374 → 330,892 | 518 | 29.04 → 0.94 | 32.41 → 4.32 |
| 1.10M | 24 at 4× | 64 | 38 | 8,899,981 → 8,900,440 | 459 | 37.21 → 29.13 | Refused both |
| 1.49M | 6 at 4× | 64 | 46 | 15,574,381 → 15,574,902 | 521 | 44.00 → 42.99 | Refused both |
| 1.49M | 6 at 4× | 256 | 46 | 15,574,381 → 15,574,902 | 521 | 44.00 → 42.99 | 107.90 → 106.88 |

The 10-cell 16× file previously needed a 16,693,220-byte companion. Its new native overhead was 520 bytes for these marks. At 46 edits the closed editor retained 624 additional tracked bytes, including a 256-byte allowance. Cost grows with the number of changed samples. On a fully rewritten box the index and value pairs can exceed a dense tile. The editor still reserves the previous conservative transfer allowance during editing. The separate worker snapshot can dominate on large parents. At 64 MiB both million-triangle cases kept the previous checkpoint and passed direct native save after closing. Use manual save when the recovery status warns. Increasing the guard was unnecessary.

In this pass the twelve stroke commits took 0.13–0.57 ms each. Direct native encode took 204–437 ms and decode 197–424 ms, excluding the later fine mesh rebuild. These are single-pass Node observations on a shared machine, unsuitable as browser latency estimates. See `work/phase-11-9/native-capacity.jsonl`.

A repeat on the final code matched every non-timing field across all six rows, including the two constrained refusals. Each run independently checked exact re-encoding and mesh hashes after reopening. Host one-minute load averages reached 82.75 on this 15-core machine. Under this contention the repeat measured 0.16–1.01 ms per commit, 672–1,705 ms to encode directly and 619–2,830 ms to decode. Keep these separate from the first pass. The synchronous manual fallback can pause the editor under load. See `work/phase-11-9/native-capacity-final.jsonl`.

## Capacity at fixed budgets

The original geometry matrix below ran with the project attachment disabled. The transfer column measures the old companion-file allowance, which the editor still reserves as headroom. The main viewport and native persistence tables above cover the attached path.

The generated starter sphere uses a 64³ field with 31,536 triangles, 5.079 mm spacing and 0.94 MiB tracked. The normal **Refine a copy** path made a full 127³ field at 2.540 mm, 126,144 active triangles, 157,680 including the hidden source and 5.08 MiB tracked. Over a 16-cell region the local 2× path kept the same sample spacing at **1.99 MiB** including the parent. The 16× local grid gives eight times as many intervals per axis as that uniform copy. It does not restore detail missing from the input. It supplies samples for new marks.

The two 192³ fixtures repeat a signed-distance sphere 3 × 3 × 3. Radii of 19 and 22.1976318359375 cells give 1,097,064 and 1,492,992 triangles at 1.675 mm spacing. The benchmark edits the front of the centre sphere, beginning the ray between spheres. Source tracking was 29.13 and 42.99 MiB, respectively. The scale here is 100 mm per model unit.

All memory columns below are MiB. **Box** gives parent cells per side and the refinement factor. **Field** counts the additional allocated SDF pages. **Mesh** counts additional owned CPU geometry. **Reserved** includes the project, possible fine pages across the full padded box, masks, scratch, history, metadata and owned geometry. **Work** is the highest working estimate including extraction and staged replacements. **Transfer** is the high estimate reserved to save or reopen. These operations run separately. The larger peak must fit the guard. Triangle counts after the paired strokes include the combined mesh and other layers.

| Input | Guard | Box | Width mm | Step mm | Triangles | Field | Mesh | Reserved | Work | Transfer |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 64³ | 64 | 16 at 2× | 81.27 | 2.540 | 40,612 | 0.30 | 0.43 | 1.99 | 14.38 | 14.51 |
| 64³ | 64 | 16 at 4× | 81.27 | 1.270 | 72,698 | 1.44 | 1.00 | 4.24 | 16.58 | 17.63 |
| 64³ | 64 | 16 at 8× | 81.27 | 0.635 | 200,244 | 8.35 | 3.31 | 16.79 | 29.11 | 37.30 |
| 64³ | 64 | 8 at 16× | 40.63 | 0.317 | 188,608 | 11.63 | 3.09 | 16.60 | 28.69 | 36.87 |
| 64³ | 64 | 10 at 16× | 50.79 | 0.317 | 278,420 | 19.51 | 4.71 | 28.42 | 40.50 | 60.34 |
| 64³ | 64 | 20 at 8× | 101.59 | 0.635 | 313,914 | 13.78 | 5.36 | 29.04 | 41.36 | 61.20 |
| 64³ | 256 | 8 at 16× | 40.63 | 0.317 | 188,608 | 11.63 | 3.09 | 16.60 | 28.69 | 36.87 |
| 64³ | 256 | 32 at 4× | 162.54 | 1.270 | 273,224 | 6.43 | 4.92 | 18.39 | 30.73 | 38.92 |
| 1.10M | 64 | 16 at 2× | 26.81 | 0.838 | 1,105,754 | 0.29 | 0.41 | 30.57 | 42.93 | 43.07 |
| 1.10M | 64 | 16 at 4× | 26.81 | 0.419 | 1,136,908 | 1.28 | 0.97 | 32.60 | 44.93 | 45.98 |
| 1.10M | 64 | 24 at 4× | 40.21 | 0.419 | 1,197,516 | 3.02 | 2.08 | 37.21 | 49.54 | 53.02 |
| 1.10M | 256 | 32 at 4× | 53.61 | 0.419 | 1,300,524 | 5.56 | 4.11 | 45.52 | 57.86 | 66.05 |
| 1.49M | 64 | 8 at 2× | 13.40 | 0.838 | 1,495,278 | 0.10 | 0.17 | 43.90 | 55.99 | 56.01 |
| 1.49M | 64 | 6 at 4× | 10.05 | 0.419 | 1,498,668 | 0.13 | 0.24 | 44.00 | 56.14 | 56.20 |
| 1.49M | 256 | 8 at 2× | 13.40 | 0.838 | 1,495,278 | 0.10 | 0.17 | 43.90 | 55.99 | 56.01 |

**Refusals and fallbacks**

- At 1.10M, 32 cells at 4× needed 66.05 MiB including transfer. That size was refused under 64 MiB even though its working estimate alone would fit. Reducing to 24 cells retained 4× spacing and left room to save.
- At 1.49M, 16 cells at 4× exceeded the triangle ceiling even at 256 MiB. Six cells at 4× passed with 1,332 triangles to spare. More strokes can still hit the limit. Reduce width or factor, or free space elsewhere in the project.
- At 64³, 16 cells at 16× would require too many pages. Ten cells at 16× passed. At 192³, 8× would require 1,529 samples per logical axis, above 1,153. Narrowing the box cannot fix an axis refusal. Lower the factor.
- Mask density, surface complexity, placement relative to pages, expanded axes, existing history, paint and other layers change the answer. The rows are observed working combinations. They do not guarantee admission on arbitrary projects.

**Accounting.** The editor keeps the source available for cancellation and borrows unaffected chunks. The adaptive triangle count replaces the active mesh once. Memory includes both retained parent data and new arrays. Each extraction is bounded to a 16³ fine block, a coarse chunk fragment, or a transition block of at most 16 fine intervals per side. Estimates include a 12 MiB extraction allowance, 512 bytes per part and a 96 KiB cache for shading. The original companion file check covers a bounded source fingerprint, the payload, sequential digest copies and the read buffer during re-extraction. File transfer can dominate on large patches. These are editor estimates. Process RSS, garbage collection, browser download objects, extra WebGL buffers, driver allocations and the offline audit maps are outside the guard. The integrated brush uses the main WebGL context. The 64 MiB setting is a desktop constraint test. There is no mobile or headset performance claim.

## Did the smaller brush actually work?

Each trial uses two three-dab Subtract strokes, radius 1.7 fine intervals and per-dab amount 0.45 intervals. The centres lie four intervals apart. Vertical ray intersections on the indexed triangles measure each depression and the ridge before editing and after both strokes. The script verifies that Undo restores the second site and Redo restores all three heights exactly. Counts in the last column are distinct changed samples on two fresh control fields at identical world positions, radius and amount.

| 64³ local factor | Separation mm | Depth on each side mm | Ridge change mm | Changed samples on 64³ / 127³ |
| --- | ---: | ---: | ---: | ---: |
| 2× | 10.159 | 2.355 | 0 | 8 / 40 |
| 4× | 5.079 | 1.370 | 0 | 0 / 4 |
| 8× | 2.540 | 0.640 | 0 | 0 / 0 |
| 16× | 1.270 | 0.289 | 0 | 0 / 0 |

The centres deliberately fall between sample columns at coarse spacing. Different alignment changes the control outcome. The smallest demonstrated separation applies to these strokes and this alignment. At 1.49M the 4× mark pair was 1.675 mm apart and 0.420 mm deep, again with zero measured ridge change.

## How the join works

The old cropped-tile test remains as a negative control. The minimum X cut has 39 coarse and 75 fine contour vertices. Of those, 52 fine vertices have no coarse match. That cut still cannot be spliced directly. The original field-only cost comparison of 458,304 and 1,906,496 bytes excludes meshes and is separate from the live accounting above.

- `src/adaptive-detail.ts` keeps the signed lattice and refines a box by 2, 4, 8 or 16. Each initial sample is interpolated once from its parent. The fine field includes two halo samples for gradients. Brush writes are clipped at the inner boundary. The active mask is interpolated and paint follows the original continuous channels. Painting and mask editing are unavailable on a layer while local detail is attached.
- `src/adaptive-transition.ts` partitions the exterior into disjoint ranges. A one-parent-cell shell connects the inner and outer meshes. Each shell cell joins its triangulated faces to its centre. The inner face uses actual edited fine values, the outer face uses the untouched coarse diagonal, and split sides use the same edge subdivision and face centre from both cells. Intersections use canonical endpoint order. There are no skirts or tolerance welds.
- A sphere with a pole on an exact grid point initially exposed eight open edges. Fine and coarse regions were classifying machine roundoff differently. `src/mesh-extraction.ts` now accepts the same parent zero tolerance across the patch and shell. Ordinary calls keep their previous tolerance and normal evaluation.
- Differentiating the subdivided field directly produced faint grid bands. Shading now starts with the parent normal and adds the gradient of the local displacement. Untouched clay preserves its original shading. The shell interpolates back to the coarse normal across the first fine interval. The tests compare normals across duplicate positions, check the smooth parent on untouched fine vertices and exercise a stroke at a 16× split edge.
- An editor lease protects the source. Dabs replace only affected fine and transition blocks including the normal stencil. Retained originals restore the stroke if a replacement exceeds either guard. A failed Undo or Redo reverses the history change. Build cancellation and close release the lease. Native geometry, source samples, masks and paint stay intact.
- `src/adaptive-file.ts` retains a legacy reader and a writer for compatibility tests. Import verifies the old SHA-256 digest of the field and a second digest of the nearby lattice, extent, SDF, paint and mask. It converts the field into a normal native edit. The desktop brush saves edits in `.form`.

## Evidence and reproduction

Run the benchmark outside other jobs for timing comparisons. Keep the production build and preview in the task checkout.

```sh
mkdir -p work/phase-11-9
node --expose-gc scripts/benchmark-local-refinement.mjs > work/phase-11-9/local-detail.jsonl
node --expose-gc scripts/benchmark-adaptive-native.mjs > work/phase-11-9/auto-adaptive-capacity.jsonl
npm test -- adaptive-viewport native-adaptive adaptive-detail recovery project-library export-budget export-quality stl.test
npm run build
PATCH_SCREENSHOT=1 node scripts/adaptive-detail-browser-smoke.mjs
node scripts/fast-export-capacity-smoke.mjs
```

The offline audit welds only identical Float32 positions and counts directed triangle edges. It checks the whole starter and the entire edited component on each repeated fixture. The latter checks its triangle count against the project minus 26 untouched spheres. Across 15 accepted cases, including repeat budgets, there were 12,038 inner and 2,460 outer shared edges. Counts for open, nonmanifold, misoriented and collapsed triangles or edges, conflicting normals and conflicting paint were all zero. This is coverage of the tested surfaces. It cannot certify arbitrary pathological input. The focused suite also covers all six face orientations, corners, exact zeros, signed expansion, mask protection, paint, picking, cancellation, pressure rollback, corruption, mismatched sources, and exact native plus companion reopen.

The painted hollow regression also exercises an uneven surface, a concave rim, eight Add and Subtract dabs at a side face, and incomplete source paint. It exposed 960 conflicting colour components before the refresh was allowed to finish. The 8× version also produced four triangles whose distinct intersections rounded to coincident Float32 endpoints and five conflicting normal components. The adaptive path now finishes pending paint in bounded slices, computes fine normals at rendered positions and removes only triangles with a repeated rendered endpoint. On this shape 2×, 4× and 8× all passed the audit before and after editing, with matching Undo/Redo and reopened geometry. The permanent test covers 8×.

The production Chromium run on port 5436 used the original canvas and a 16×, eight-cell box. It checked a page refusal, Escape cancellation, Undo/Redo, autosave while the brush was active, reload before Done and native recovery. The angled main camera placed this box differently from the earlier separate dialog. The restored surface appeared before the brush was active, with 303,408 triangles. With Auto selecting 256 MiB, Fast visible GLB produced 21,846,600 bytes and Fast selected STL produced 15,170,484 bytes. Both parsed back to exactly 303,408 triangles. The STL report had zero boundary, non-manifold or inconsistent edges. The native download grew from 331,286 to 332,400 bytes, including changed camera metadata and 110 sample replacements. Library import with new placement disabled retained exact samples and accepted another stroke.

The [Fast capacity run](PHASE_11_9_SCULPT_CAPACITY.md#fast-export-at-the-viewport-limit) on port 5433 used the same 15,574,902-byte v27 project as the earlier 1M GLB refusal. The viewport reported 1,498,668 triangles before reactivating the 4× brush, after Done and after the exports. Auto selected 768 MiB for each format. The GLB and STL both preserved every position. Cancelling during STL topology validation produced no download and retry succeeded. The original refusal is recorded in `work/phase-11-9/viewport-million.log`.

A separate in-memory 32³ fixture with a six-cell 4× patch exercised all three quality settings under 64 MiB. Each GLB reloaded with its centre ray at the same 0.83389628 model-unit height as the visible recess. All three STLs had 13,730 triangles with zero open edges, non-manifold edges, winding conflicts or blocking issues. Optimisation may change counts on different surfaces.

Two regressions surfaced during this run. Local zoom could put the recovery camera below the supported distance. Recovery now uses the same bounded portable camera as manual save without moving the live camera. A focus change from the palette to the canvas could also cancel the first stroke after reopening. Only a window-level blur now triggers that interruption. See `work/phase-11-9/view-browser.log`, `patch.png` and `reopened.png` in the same folder.

Before native integration, a separate 64 MiB legacy companion transfer probe applied one Subtract dab at the fixture centre with radius three fine intervals and amount 0.45 intervals. It hashed all attributes and indices, saved the file, disposed the patch, reopened it and verified the same hash. The 10-cell 16× and 20-cell 8× starter files both occupied 16,693,220 bytes. Reopen working estimates were 56.34 and 56.96 MiB. The 6-cell 4× patch on the 1.49M fixture occupied 62,596 bytes and its reopen estimate was 56.06 MiB.

The three viewport tests check ray hits against the spatial index, recovery from interrupted staging, Undo refusal under pressure, hidden layers, transformed and painted GLB positions, and the depth of a recess measured on the downloaded STL geometry. Six mesh and six native tests cover the underlying paths. The native suite includes cancellation, snapshot isolation, Library ID remapping, cached fields, session Undo, memory pressure, corrupt payloads and an over-budget checkerboard on a hidden layer with a forged zero triangle cost. See [final verification](PHASE_11_9_SCULPT_CAPACITY.md#verification) for suite results and logs.

### Timing and limitations

Three consecutive Node 26.8.1 runs of the full matrix with explicit garbage collection between cases gave identical non-timing records, including memory bytes, rejection reasons, feature heights and seam counts. The ignored reports are `work/phase-11-9/patch-final-{1,2,3}.jsonl`. One-second host CPU idle readings before, between and after were 41.8%, 73.7%, 55.5% and 27.1%. No project build or other test in this checkout ran alongside the measurements. Concurrent host load was significant. Treat the times as observations. The capacity and exact geometry checks are the basis for the conclusions.

Build time covers staging and meshing in the engine with the cooperative pause replaced by an immediately resolved promise. It excludes WebGL, file I/O and the offline audit. Each run records six small dabs including updates to the mesh. The table reports the median build across runs, the median of the three per-run dab medians and the largest observed dab, in ms.

| Input under 64 MiB | Width in cells | Factor | Build | Median dab | Slowest dab |
| --- | ---: | ---: | ---: | ---: | ---: |
| 64³ | 16 | 2× | 62.8 | 14.7 | 132.8 |
| 64³ | 16 | 4× | 132.6 | 11.7 | 44.2 |
| 64³ | 16 | 8× | 1,039.7 | 8.4 | 21.0 |
| 64³ | 8 | 16× | 589.4 | 3.2 | 5.6 |
| 64³ | 10 | 16× | 937.7 | 2.7 | 3.9 |
| 64³ | 20 | 8× | 854.8 | 6.5 | 23.4 |
| 1.10M | 24 | 4× | 617.7 | 15.8 | 38.9 |
| 1.49M | 8 | 2× | 32.3 | 3.7 | 5.7 |
| 1.49M | 6 | 4× | 35.6 | 3.5 | 4.5 |

The brush shrinks in world space as the factor rises. Location relative to block boundaries changes the amount of work. The 2× starter is also the first case after the control. Its largest outlier occurred on run three. A larger factor does not guarantee faster edits. The uniform copy took 278.1 ms at the median through its usual asynchronous editor path. This is a different scheduling path. The capacity run does not measure browser input-to-pixel time. The earlier [1.49M browser queue measurements](PHASE_11_9_SCULPT_CAPACITY.md#isolated-browser-follow-up) apply to ordinary clay only.

### Remaining work

The transition extends one coarse cell outward and follows the edited inner boundary. Strong cuts near an edge can change the apparent slope through that band. Automatic growth, adjoining patches, detailed multi-layer Boolean evaluation, faster synchronous history reconstruction, efficient dense overrides and device validation remain open. The default brush continues to use the original sparse clay path. All experiments ran on disposable fixtures without a headset, live MCP scene or user project.
