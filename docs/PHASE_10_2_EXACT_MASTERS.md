# Phase 10.2 · Lossless storage for exact masters

30 November 2026, Australia/Melbourne. Baseline commit `d8cc1fe`. The hybrid
reduced retained field storage by **25–51% at 128³** and **28–53% at 192³** versus
dense values. Both original source-inclusive savings targets were missed.
Retained memory fell while measured process peaks rose versus dense.

## Storage and compatibility

An occupied 8³ page can use exact Float32 word offsets from the page minimum,
a bit-packed index into a palette of exact Float32 words, or 512 raw Float32
values. The encoder chooses the smallest payload, including its base and
palette. It uses a fixed 5 KiB dictionary workspace and preserves signed zero
and non-default positive values. The page map keeps the same signed IDs.
A resident volume qualifies for compaction when at least 75% of the pages
intersecting its lattice are present. A changed packed page promotes to raw
on first write. Admission still reserves full raw editable page capacity,
so promotion adds no edit-time refusal. Low-occupancy editable layers, new
edits and the opt-in OPFS cache use raw pages.

Personal Stamp can retain an immutable packed source. A dense high-resolution
master is tiled directly from decoded values using one raw tile as scratch.
The dense capture falls back to a contiguous exact copy if aggregate tiles
and their directory would exceed dense data size. Sparse Stamp captures share
immutable packed pages and detach raw pages. Reopened high-occupancy v25
volumes use the same page reader for transformed Boolean sampling. The
Library worker now packs eligible pages during decode and transfers their
buffers directly to the editor. The v25 writer streams pages in signed address order. Files continue to carry
independent 2,060-byte v25 records. Dense masters keep their native encoding
and existing native/geometry/Stamp admission checks apply.

## Memory

The Phase 9.7 lookup benchmark ran unchanged on the original eleven archives
at 128³ and 192³, three pairs per case. A second matrix used the same fixtures
and traces, with one fresh Node v26.8.1 process per backend and case.
The smallest retained footprint was the hybrid on every case, including
ties with the range encoder. Tracked field MiB includes the original 96-byte
allowance per sparse directory entry. It covers payload and directory
accounting. Actual JavaScript allocations are reflected in process RSS.

| Grid | Dense values MiB | Raw sparse MiB | Palette MiB min / median / max | Range MiB min / median / max | Hybrid MiB min / median / max |
| --- | ---: | ---: | ---: | ---: | ---: |
| 128³ | 8.00 | 8.38 | 4.83 / 8.28 / 8.38 | 5.91 / 5.95 / 6.06 | 3.89 / 5.91 / 5.98 |
| 192³ | 27.00 | 28.27 | 15.61 / 27.64 / 28.27 | 19.30 / 19.53 / 19.78 | 12.63 / 19.18 / 19.55 |

The hollow part and slots benefit from palettes. The horn, organic curve
and long thin parts mostly use word offsets. Hybrid compaction took
16–26 ms at 128³ and 49–80 ms at 192³. The range-only option was faster to
build and saved less on the repeated words. The palette-only option often
fell back to raw pages on continuously varying distances.

Both processes decode the same 192³ original source and charge its 27 MiB
of values and 27 MiB of scratch. The original comparison charges a full
target scratch array to dense working storage and none to sparse read-only
lookup. The equal-scratch comparison charges the same full target scratch
to both, independently of whether the lookup actually accesses it.

| Hybrid as share of baseline | 128³ min / max | 192³ min / max | Result |
| --- | ---: | ---: | --- |
| Target field only vs dense values | 48.6% / 74.7% | 46.8% / 72.4% | At least 25% savings in 22/22 |
| Original working vs dense plus scratch, both with decoded source | 82.7% / 85.7% | 61.7% / 68.1% | 50% savings in 0/22 |
| Original values-only comparison, both with decoded source | 93.4% / 96.7% | 82.3% / 90.8% | 25% savings in 0/22 |
| Retained working with equal target scratch | 94.1% / 97.1% | 86.7% / 93.1% | No retained case above dense |
| Compaction peak with original scratch treatment | 89.1% | 76.2% | No modeled peak above dense |
| Compaction peak with equal target scratch | 100.5% | 101.2% | Exceeds dense in all cases |

The modeled compaction peak charges the raw sparse target, fixed encoder
workspace and one overlapping encoded page. The original 54 MiB source
charge consumes 77% of the entire 128³ dense working denominator and 50% at
192³. At 128³ that same charge alone exceeds the 75% values-only threshold.
Streaming the detached dense Stamp capture avoids a full raw target before
compaction. The original native v25 open staged raw records before
compacting. The follow-up below benchmarks streaming that step.

| Grid and stage | Dense RSS MiB min / median / max | Raw sparse RSS MiB min / median / max | Hybrid RSS MiB min / median / max |
| --- | ---: | ---: | ---: |
| 128³ through lookup | 237.7 / 238.8 / 240.6 | 240.0 / 240.8 / 243.0 | 246.3 / 248.6 / 250.2 |
| 192³ through lookup | 257.6 / 258.5 / 259.1 | 264.2 / 265.8 / 298.2 | 261.3 / 263.4 / 291.1 |
| 128³ through save/open | 254.2 / 255.3 / 257.1 | 259.4 / 260.3 / 261.5 | 261.6 / 265.8 / 296.9 |
| 192³ through save/open | 258.5 / 259.5 / 260.6 | 326.3 / 360.3 / 363.3 | 311.0 / 323.0 / 329.5 |

Median lookup peaks for palette-only and range-only were 243.0 and
249.2 MiB at 128³ and 269.0 and 281.9 MiB at 192³.

RSS is the isolated process high-water mark. It includes archive staging,
runtime objects and scratch to the extent the process physically committed
it. Hybrid lookup RSS exceeded its paired dense process in 22/22. The
no-case-above-dense requirement passes for original modeled accounting and
fails for the equal-scratch construction peak and for measured RSS.

## Lookup and operations

Ratios use the paired dense process. Cold is the first invocation after
setup with the OS cache intact. Warm is each process's last-three median.
Transformed traces use the original twenty poses and the same exterior
sampling. The 22 paired observations for each cell are shown as p50 / p95.

| Trace | Raw sparse cold | Hybrid cold | Raw sparse warm | Palette warm | Range warm | Hybrid warm |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Random | 1.46 / 2.73 | 1.83 / 2.89 | 1.42 / 1.57 | 1.55 / 1.77 | 1.66 / 1.84 | 1.66 / 1.85 |
| Local | 1.36 / 1.83 | 1.52 / 1.90 | 1.24 / 1.46 | 1.29 / 1.50 | 1.25 / 1.45 | 1.33 / 1.56 |
| Scan tile | 1.13 / 1.79 | 1.38 / 1.93 | 1.25 / 1.43 | 1.32 / 1.47 | 1.39 / 1.62 | 1.41 / 1.63 |
| Transformed 0.5× | 1.27 / 1.46 | 1.43 / 1.52 | 1.40 / 1.59 | 1.47 / 1.64 | 1.59 / 1.77 | 1.57 / 1.79 |
| Transformed 1× | 1.38 / 1.46 | 1.52 / 1.65 | 1.38 / 1.45 | 1.42 / 1.52 | 1.53 / 1.59 | 1.55 / 1.64 |
| Transformed 2× | 1.29 / 1.42 | 1.46 / 1.52 | 1.33 / 1.47 | 1.36 / 1.45 | 1.45 / 1.54 | 1.44 / 1.59 |

All hybrid random/local/scan warm observations stayed under 2×. Five of 22
cases stayed at or below 1.5× across all transformed bounds. Packed random
access adds bit extraction and a palette lookup or exact word reconstruction.

| Grid | Operation p50 ms | Dense input | Raw sparse input | Hybrid input |
| --- | --- | ---: | ---: | ---: |
| 128³ | Save | 23.7 | 56.0 | 56.1 |
| 128³ | Open | 23.3 | 59.9 | 72.6 |
| 128³ | Transformed Boolean sample batch | 10.8 | 23.1 | 25.4 |
| 128³ | Personal Stamp setup / sample batch | 73.1 / 15.0 | 70.8 / 21.5 | 46.7 / 20.2 |
| 192³ | Save | 83.9 | 130.9 | 128.9 |
| 192³ | Open | 268.4 | 131.9 | 192.2 |
| 192³ | Transformed Boolean sample batch | 12.9 | 28.0 | 31.1 |
| 192³ | Personal Stamp setup / sample batch | 185.6 / 19.2 | 155.0 / 27.4 | 75.9 / 24.7 |

Save and open measure the native codec, including validation, and exclude
filesystem I/O and editor publication. Dense and sparse validation paths
differ. Stamp setup includes preview mesh generation and source capture.
All three Stamp inputs use the production detached capture path. The
already-packed input can share pages and avoids encoding a second source.
The Boolean and Stamp sampling batches each use 81,920 probes.

The horn, organic curve and hollow part also ran through complete Stamp
publication and Boolean sampling with mesh extraction. The same sparse 64³
Stamp destination and sparse 96³ Boolean bake destination were used for
all three input backends. Stamp includes the edit, history and mesh drain
after source setup. Bake includes cooperative yields and mesh extraction.
Every result matched field and mesh bytes across input backends.

| Master grid | Operation p50 ms | Dense input | Raw sparse input | Hybrid input |
| --- | --- | ---: | ---: | ---: |
| 128³ | Personal Stamp apply | 89.2 | 99.1 | 94.7 |
| 128³ | Boolean Bake and mesh | 175.6 | 304.9 | 339.5 |
| 192³ | Personal Stamp apply | 73.7 | 103.2 | 92.2 |
| 192³ | Boolean Bake and mesh | 173.8 | 308.3 | 351.2 |

## Reproduction

Use `d8cc1fe` for the unmodified baseline command and the Phase 10.2
checkout for the other commands. Both need the original Phase 9.7 master
archive set.

```sh
mkdir -p work/phase-10.2
MASTERS=work/personal-stamp-baseline/2026-11-10T12-23-20.143Z
node scripts/benchmark-sparse-readiness-lookup.mjs "$MASTERS" work/phase-10.2/baseline.json
PHASE102_HYBRID=1 PHASE97_LOOKUP_PAIRS=1 node scripts/benchmark-sparse-readiness-lookup.mjs "$MASTERS" work/phase-10.2/final.json
PHASE102_HYBRID=1 PHASE102_APPLY=1 PHASE97_LOOKUP_PAIRS=1 node scripts/benchmark-sparse-readiness-lookup.mjs "$MASTERS" work/phase-10.2/apply.json
npm run test:quick
npm test -- sparse-sdf sparse-page-cache sparse-move-cut project-library project-workflow personal-stamp personal-shapes shape-backup recovery analytic-project
npm run check
node scripts/sparse-paging-browser-smoke.mjs --sustained --warm --repeat
node scripts/sparse-paging-browser-smoke.mjs --sustained --warm --wide
node scripts/sparse-csg-browser-smoke.mjs
node scripts/sparse-persistence-browser-smoke.mjs
```

## Paging and Library handoff

OPFS paging stays behind `/paging.html`. A paging checkpoint now records the
Library revision and write token from the session's last successful Library
save. Reopen uses that binding for the next transactional comparison. A
fresh fixture or a legacy checkpoint without a binding can create an
absent Library entry. Existing entries require a matching binding. The
write token also catches a deleted and recreated entry whose numeric
revision happens to match. An interrupted checkpoint leaves its previous
binding in place, so a Library save that finished before an interrupted
checkpoint can cause a safe conflict on reopen. The portable download
remains available.

The Phase 10.1 repeated-region and wide warm-reserve traces ran on Chromium
158.0.8127.18. Both matched the resident-only Float32 fields, ordered mesh
positions and normals, GLB bytes and the reloaded checkpoint. The original
interruption, quota, corruption and stale-tab cases ran with each replay.
Save-inclusive tracked peaks matched Phase 10.1 to the shown precision.
The measured first-visible p95 varied across replays.

| Trace | Policy | First-visible p95 ms | Save-inclusive peak MiB |
| --- | --- | ---: | ---: |
| Repeat | Resident only | 31.1 | 4.14 |
| Repeat | LRU 16 | 40.9 | 3.98 |
| Repeat | LRU 16 + warm 64 | 48.2 | 3.98 |
| Repeat | LRU 80 | 48.7 | 3.98 |
| Wide | Resident only | 17.2 | 24.04 |
| Wide | LRU 16 | 49.2 | 21.92 |
| Wide | LRU 16 + warm 64 | 49.8 | 22.00 |
| Wide | LRU 80 | 49.2 | 21.92 |

## Verification

All 22 matrix cases matched whole-field Float32 digests, ordered position
and normal bytes within each chunk, and sampled Stamp and Boolean results.
The raw and hybrid sparse saves were byte-identical and sparse reopen/save
reproduced the archive. The signed-lattice regression verifies page IDs,
padding and signed zero across reopen, and a detached reader keeps the
original bits after the editable page promotes on write.

Quick checks passed 21/21. Focused regressions passed 142/142. The full
check passed formatting, lint, strict TypeScript, production build and
1,869 tests. Production Chromium also passed analytic and Personal Stamp,
Boolean Bake and Undo/Redo, plus sparse Library import, save, native
download, and recovery after reload. Raw benchmark and browser output is
under `work/phase-10.2/`.

## Streaming native open follow-up

The v25 decoder validates each eligible record in one reusable 2 KiB buffer
and retains its packed encoding or a raw fallback. Signed address, padding,
Float32 and surface budget validation still complete before publication.
The open worker transfers packed buffers and the editor hydrates them
directly. Native admission still charges raw editable capacity.

A fresh-process test reopened the same 22 v25 archives with both pipelines.
The staged comparison uses the current record validator, transfers raw pages
and packs after hydration, as the original worker path did. Streaming packs
before transfer. The same Node process simulates the message boundary with
a transferable structured clone. The peak excludes save, browser UI and
mesh generation. Both paths re-saved byte-identical v25 archives.

| Grid | Median decode ms, staged / streamed | Median open through hydration ms, staged / streamed | Median peak RSS MiB, staged / streamed | Median transferred field MiB, staged / streamed |
| --- | ---: | ---: | ---: | ---: |
| 128³ | 61.6 / 67.4 | 95.0 / 81.1 | 129.8 / 120.9 | 8.00 / 5.52 |
| 192³ | 129.7 / 144.1 | 253.4 / 222.0 | 218.6 / 205.6 | 27.00 / 17.86 |

Peak RSS fell in all 22 isolated open cases. Total time fell in all eleven
128³ cases and eight of eleven at 192³. More work happens before the worker
responds and the editor no longer packs synchronously. In the broader
save/open matrix, streamed hybrid median peak RSS was 265.2 MiB at 128³ and
320.9 MiB at 192³, compared with 265.8 and 323.0 MiB in the original run.
The broader peak still includes the preceding save and decoded source.
The original source-inclusive memory targets remain unmet.

The full matrix matched fields, ordered position and normal bytes, Stamp
and Boolean samples and independent native records after transfer and
hydrate. The signed-lattice regression also verifies that transferred buffers
detach and that an edit promotes only the editable page.

```sh
PHASE102_OPEN_ONLY=1 node scripts/benchmark-sparse-readiness-lookup.mjs "$MASTERS" work/phase-10.2/isolated-open.json
PHASE102_HYBRID=1 PHASE97_LOOKUP_PAIRS=1 node scripts/benchmark-sparse-readiness-lookup.mjs "$MASTERS" work/phase-10.2/streaming-open.json
```

## Stamp setup and sampling-cache follow-up

Stamp preparation now releases accumulated preview chunk buffers before it
captures detached field data. The source field remains live through preview
extraction and exact capture. Dense input retains its full values and
allocated scratch until setup returns. A packed sparse source shares
immutable pages with the token, so only newly allocated capture buffers
count toward its peak.

The horn, organic curve and hollow part at both resolutions ran through
the exact Stamp and Boolean Bake comparison. The setup estimates count
source values and scratch, preview buffers and newly allocated capture
buffers. They compare both operation orders using the same observed
buffer sizes and exclude codec staging, runtime overhead and GC timing.

| Source grid and backend | Median setup peak before / after, MiB |
| --- | ---: |
| 128³ dense | 25.88 / 23.28 |
| 128³ raw sparse | 17.54 / 14.91 |
| 128³ packed sparse | 9.66 / 9.54 |
| 192³ dense | 82.53 / 76.54 |
| 192³ raw sparse | 54.30 / 48.28 |
| 192³ packed sparse | 27.64 / 27.30 |

Dense and raw sparse have the largest overlap to remove. Already-packed
sources share almost all field payloads, so their modeled improvement is
small. The original source-inclusive targets remain unmet.

A benchmark-only cache decoded a tile after 32 consecutive references and
retained the two or eight most recently admitted tiles, with 4 or 16 KiB
of decoded payload capacity. Bulk decoding bypassed the cache. All
variants preserved exact fields, meshes and archive bytes. Neither cache
improved hybrid Stamp or Bake time in this matrix, and warm transformed
lookup also slowed. The production sampler keeps direct packed reads.

| Decoded tiles | Hybrid Stamp apply median ms | Hybrid Bake and mesh median ms | Hybrid warm transformed 0.5× / 1× / 2×, ratio to paired dense |
| --- | ---: | ---: | --- |
| 0 | 89.7 | 352.0 | 1.52 / 1.54 / 1.51 |
| 2 | 115.7 | 434.6 | 1.91 / 1.86 / 1.79 |
| 8 | 108.8 | 406.1 | 2.08 / 1.87 / 1.81 |

```sh
for CACHE in 0 2 8; do
  PHASE102_HYBRID=1 PHASE102_APPLY=1 PHASE102_PAGE_CACHE="$CACHE" PHASE97_LOOKUP_PAIRS=1 node scripts/benchmark-sparse-readiness-lookup.mjs "$MASTERS" "work/phase-10.2/setup-cache${CACHE}.json"
done
```

The Chromium paging regression reopens a bound checkpoint, saves from it,
writes a newer Library payload in the ordinary editor, then reloads the
older checkpoint. Its attempted save is refused and the newer payload's
SHA-256 is preserved. A focused Library regression also tests a deleted
and recreated entry at the same numeric revision.

## Eight-sample interpolation follow-up

Boolean and Personal Stamp now use a reusable eight-value buffer for paged
source interpolation. When all corners lie in one 8³ tile, the reader
resolves the raw, packed, or implicit page once. Cells across a page
boundary use the exact scalar reads. Each sampler allocates a 32-byte
buffer. The interpolation arithmetic, accumulation order, exterior distance
and storage encoding are preserved.

The A/B used fresh processes for each backend and the original 11 masters
at 128³ and 192³. The scalar run used commit `25ea956`. The transformed
batches used the original probe points with the production Boolean sampler.
The table shows medians after the first invocation. The application-level
Stamp and Bake comparison used the horn, organic curve and hollow part at
both resolutions. Bake includes mesh extraction and cooperative yields.

| Packed source workload | Scalar median ms | Eight-sample median ms | Faster cases |
| --- | ---: | ---: | ---: |
| Warm transformed 0.5× | 24.9 | 18.4 | 22/22 |
| Warm transformed 1× | 23.1 | 15.3 | 22/22 |
| Warm transformed 2× | 21.9 | 13.4 | 22/22 |
| Personal Stamp sample batch | 19.6 | 18.0 | 21/22 |
| Personal Stamp apply and mesh drain | 97.1 | 85.9 | 6/6 |
| Boolean Bake and mesh extraction | 356.5 | 272.4 | 6/6 |

Raw sparse Bake fell from 322.1 to 233.7 ms, and dense Bake was effectively
flat at 173.5 versus 171.7 ms. Dense-input Stamp also varied between runs,
so the smaller Stamp gains are less conclusive than the Bake gains. Warm
transformed sampling from packed sources remains 1.63–2.30× the paired
dense time at the three bounds. Field, mesh, Stamp, Boolean and archive
digests matched across both runs.

Use the same benchmark harness with the scalar commit and the eight-sample
checkout. Pass the same original master archive directory to both.

```sh
PHASE102_CELL=1 PHASE102_HYBRID=1 PHASE102_APPLY=1 PHASE97_LOOKUP_PAIRS=1 node scripts/benchmark-sparse-readiness-lookup.mjs "$MASTERS" work/phase-10.2/cell-batch.json
```

The recorded comparison is in `work/phase-10.2/cell-scalar.json` and
`work/phase-10.2/cell-batch.json`.

### Interior distance experiment

A prototype skipped the exterior-distance calculation for samples inside
the source bounds. Outside points kept the existing calculation and Stamp
kept its addition of positive zero. The horn, organic curve and hollow
part at both grid sizes matched field, mesh, sample and archive digests.

Packed Boolean Bake median time was 267.3 ms with the batch reader and
273.4 ms with the extra bounds check. Packed Stamp apply medians were
87.3 and 82.2 ms, but only two of six paired cases got faster and the
isolated Stamp sample batch slowed from 18.4 to 19.5 ms. Transformed
Boolean batch medians were effectively flat. The bounds-check prototype
was dropped. Raw results are in `work/phase-10.2/interior-before.json` and
`work/phase-10.2/interior-after.json`.
