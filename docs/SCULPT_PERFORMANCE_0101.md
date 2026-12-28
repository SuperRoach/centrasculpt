# Pliant 0.10.1 sculpt performance

29 December 2026 · Compared with 0.10.0 at `0e8868b`. These measurements use an Apple M5 Pro, Chromium 158 on Metal and Node 26.8.1. They replay a saved Quest project on desktop. A physical Quest run is still needed.

## Editing the saved Quest sculpture

The two visible layers contained 1,178,548 native triangles. The editor submitted 1,178,545 triangles in 548 draws. The active lattice measured 256 × 289 × 209 samples. Each run opened the same archive in memory with the defaults of the respective build. No edit in this test crossed a growth boundary.

### Clay

Four pairs alternated build order in fresh browser contexts. Each stroke followed the same 24 poses with the same 1/90 s simulation step, strength 0.8 and hardness 0.6. Every sample changed the field. Each row pools 96 samples per build. The last column counts CPU samples above the length of one 90 Hz interval. Times are milliseconds, with 0.10.0 on the left and 0.10.1 on the right.

| Free-space brush | Median application | Application p95 | Median through draw submission | Through submission p95 | Over 11.11 ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| Add 0.09 | 0.60 → 0.40 | 1.2 → 0.8 | 3.80 → 3.60 | 5.2 → 4.8 | 0 → 0 |
| Add 0.25 | 2.50 → 1.30 | 4.6 → 1.5 | 5.50 → 4.30 | 8.2 → 5.5 | 0 → 0 |
| Add 0.50 | 11.20 → 5.50 | 12.0 → 6.1 | 14.35 → 8.40 | 15.6 → 9.7 | 96 → 0 |
| Subtract 0.50 | 7.65 → 3.50 | 9.7 → 4.6 | 10.70 → 6.45 | 13.1 → 8.4 | 37 → 4 |

The browser ran one 640 × 480 camera at about 60 callbacks/s. The wider measurement includes the live mesh slice, overlays and draw submission. It excludes GPU completion, controller sampling, stereo rendering and the compositor. All four remaining slow Subtract samples were the first dab of a stroke. Median times use the middle pair for even counts. Percentiles use nearest rank.

**The surface still needs time to catch up.** The live allowance stayed at two chunks in 3 ms. Broad Add left 37 chunks pending on both builds. The median age of the oldest pending chunk at stroke end was 340 → 338 ms. That chunk can be far from the tip. Release to full drain was 95.9 → 101.9 ms, with overlapping ranges of 88.8–103.4 and 89.4–103.0 ms. Subtract left 18 chunks on both builds and drained in 51.3 → 51.0 ms. The queue remains a separate target for improvement.

The earlier desktop review measured 16.5 ms p95 through submission for Add 0.50. Its three Add archives and small Move archive matched the new replays byte for byte. Alternating builds within a session reduces the effect of host load changes.

**Isolated dabs.** A second test in Node alternated two process pairs. Each process applied each radius at 24 surface locations, fully drained the mesh and undid each change. The field digest returned to its original value. Each median pools 48 dabs per build. No growth occurred.

| Add radius | Application ms | Begin through full drain ms |
| --- | ---: | ---: |
| 0.09 | 0.54 → 0.28 | 8.31 → 7.75 |
| 0.25 | 3.63 → 1.47 | 23.25 → 20.87 |
| 0.50 | 21.81 → 8.86 | 76.84 → 63.81 |

At radius 0.50, the median drain alone was 50.69 → 51.92 ms. These dabs each started on restored clay. Held strokes overlap earlier edits.

### Fast Move

Each trial started a dedicated worker and rendered while waiting. The small pull had four alternating pairs. The wider X-mirrored pull had three. Times are medians in milliseconds from the editor's commit request through publication. Both builds used indexed geometry and compact reconstruction.

| Radius and +Z displacement | Changed voxels | Dirty chunks | Worker wait | Commit wall time | Reduction |
| --- | ---: | ---: | ---: | ---: | ---: |
| 0.12, 0.035 | 1,227 | 6 | 981.5 → 388.3 | 1,089.7 → 482.1 | 56% |
| 0.30, 0.085, mirrored | 10,327 | 23 | 4,466.4 → 1,520.1 | 4,592.4 → 1,637.4 | 64% |

All seven pairs improved. Every pull produced the same archive for its case and passed reopen, Undo and Redo. The earlier opt-in result of 483 ms on the small pull reproduced with the new default. The median longest foreground slice there stayed near 16 ms and the worker still received 37.74 MiB. Wide pulls still take seconds.

## Previous benchmarks

**[XR Move gestures](VR_MOVE_AND_CLAY_DETAIL.md#move-release).** Three alternating pairs per case in Node, from trigger release to the tool becoming ready. Each result includes worker startup and 1 ms polling. The columns show the previous worker schedule → Fast Move in ms. The original configuration uses expanded geometry and legacy reconstruction. The final column keeps indexing and compact reconstruction on. All 36 fresh trials checked native and expanded mesh digests through Undo and Redo.

| Grid and radius | Earlier report | Original configuration rerun | Indexed and compact rerun |
| --- | ---: | ---: | ---: |
| 64³, 0.300 | 204.7 → 167.1 | 224.1 → 177.2 | 199.0 → 153.8 |
| 127³, 0.150 | 268.4 → 208.4 | 259.1 → 199.7 | 244.3 → 204.9 |
| 127³, 0.065 | 157.9 → 133.0 | 164.3 → 135.3 | 150.9 → 129.6 |

**[Growth at radius 0.50](PHASE_11_9_SCULPT_CAPACITY.md#expansion-with-broad-strokes).** Three alternating pairs per case on 128³, with indexing, fast growth and local mesh rows enabled on both builds. The third dab crossed +X after twelve retained edits. The table gives medians in ms. Final, Undo and Redo bytes matched. Scratch stayed at 0.5 MiB.

| Channels | Earlier candidate dab | Paired dab including growth | Growth alone | Release |
| --- | ---: | ---: | ---: | ---: |
| Empty | 30.32 | 34.11 → 28.48 | 2.51 → 2.40 | 8.59 → 9.16 |
| Paint and mask | 44.44 | 58.69 → 53.07 | 12.30 → 12.74 | 9.04 → 8.68 |

The masked case uses the general brush calculation. Its new dab times ranged from 40.73 to 53.80 ms. History lookup reuse applies here, but channel rebinding alone still took 10.46 ms. Cross-session differences include machine load.

**Sparse persistence at 1 mm spacing.** The earlier 0.10.0 review and this rerun used the same saved Phase 8.3 trace. All 806 actions across ten checkpoints completed. Expanded mesh hashes, topology, dimensions, page counts and archive lengths matched. The replay checks reopen, a fresh rebuild and Undo/Redo. Both measurements expand indexed triangles in draw order before comparing positions and normals with a fresh mesh. The tracked [persistence benchmark](../scripts/benchmark-sparse-persistence.mjs) now handles this directly.

| Trace | Actions | Application p95 ms | Full edit p95 ms |
| --- | ---: | ---: | ---: |
| Compact 128 mm | 132 | 20.79 → 5.88 | 31.54 → 20.54 |
| Tube 1,000 mm | 143 | 4.04 → 2.46 | 13.95 → 13.12 |
| Branch 1,000 mm | 268 | 4.00 → 2.74 | 13.26 → 12.13 |
| Islands 1,000 mm | 5 | 4.34 → 1.90 | 10.39 → 10.52 |

These are separate runs, with one measurement per checkpoint. Application includes opening the stroke and applying up to two endpoints. It improved at all ten checkpoints. Full edit p95 rose on the 100 and 500 mm branches (11.78 → 13.29 and 11.07 → 11.79 ms) and the 1,000 mm islands. For five actions p95 is the maximum.

**Facial sculpting.** The [existing XR Clay trace](../scripts/fixtures/vr-face.mjs) mixed Add, Subtract, Mirror and Smooth. Three alternating Node pairs per resolution used indexed geometry and one warm-up frame. All 432 gestures committed with zero missed presses. Native and expanded mesh signatures agreed across builds, including Undo and Redo. Median per-run p95s in ms show mixed changes on this fine-detail trace.

| Lattice | Trigger to nearby mesh | Continuous updates | CPU per frame |
| --- | ---: | ---: | ---: |
| 64³ | 4.23 → 4.26 | 4.34 → 4.30 | 4.39 → 4.43 |
| 128³ | 3.65 → 3.80 | 4.00 → 4.06 | 5.38 → 5.16 |
| 192³ | 5.02 → 5.17 | 9.11 → 8.08 | 6.65 → 6.69 |

**[Capacity fixture](PHASE_11_9_SCULPT_CAPACITY.md) at 1,492,992 triangles.** This fixture subtracts on the surface at a radius of four sample intervals. It exercises the general brush and shared history code. Node used two alternating pairs of 24 dabs. Chromium used four pairs of 12 dabs in two runs. These are medians of per-run p95s in ms. With 12 dabs, the slowest sample determines p95.

| Host | Application | Nearby publication | Oldest queue age | Complete drain from input |
| --- | ---: | ---: | ---: | ---: |
| Node | 1.23 → 1.76 | 5.58 → 6.21 | 6.84 → 6.27 | 7.92 → 7.63 |
| Chromium | 3.65 → 3.75 | 10.65 → 10.85 | 23.55 → 30.05 | 29.40 → 36.40 |

Browser drain and queue tails worsened. A 17.1 ms first update on the new build included 7 ms in release. Its two repeat runs peaked at 10.9 and 10.8 ms. Separate blocking readbacks showed changed pixels on the first slice for all 32 front-surface dabs, with median input-to-readback of 9.15 → 8.55 ms. This includes GPU synchronization. Neither the readback nor nearby submission establishes headset frame delivery.

Peak editor estimates sampled after each drain stayed at 43.18 MiB in Node and 43.15 MiB in Chromium. The separate VR capacity fixture verified recovery of the preceding Clay edit, then identical indexed compact worker and cooperative Move outcomes (4,092 changed voxels), native reopening and Undo/Redo. Both retained the 168.47 MiB peak estimate. The two higher-memory configurations refused Move without changing the source. These estimates exclude browser and GPU overhead.

## Implementation and controls

- [The brush](../src/sdf.ts) selects the [sparse path](../src/sparse-sdf.ts) for free-space Add and Subtract on ordinary sparse layers with an empty mask and Mirror off. It gathers the entire swept box into existing scratch storage, preserves the positive exterior and Float32 rounding, reserves history and pages before writing and publishes in X order. Packed and shared pages detach on first write. Dense, mirrored, masked, adaptive-detail and ordinary surface-follow strokes keep the general calculation. Separate [detail layers](../src/independent-layers.ts) use free-space Add and Subtract internally.
- [Pending Undo](../src/sparse-stroke-history.ts) reuses a page lookup across adjacent X samples. The cache stops at a page or row boundary and resets after reservation, refusal and growth. A trial that selected the new calculation only for boxes of at least 4,096 samples made isolated small dabs slower. All eligible radii now use the same path.
- [Fast Move](../src/move-worker-client.ts) removes timer pauses in the dedicated reconstruction worker. The cooperative fallback retains its yields. The native format, 1.5 million triangle limit and 256 MiB editor guard are unchanged.
- Use [the URL switches](VR_FACE_PERFORMANCE.md#quest-sculpting-switches) to isolate either calculation. Undo lookup reuse stays enabled with both switches off.

## Physical Quest checks still needed

Start from fresh copies of the same file in each build. Clear the mask, turn Mirror off and use Free placement. Alternate builds and repeat radius 0.50 Add and Subtract in the same view, including a long hold and rapid restarts. Compare time to first visible response at the tip, the oldest pending chunk and full drain after release. Repeat at radius 0.09 and on the surface near the triangle limit.

Time short and wide mirrored Move pulls separately, then cancel during reconstruction. Check the original state after cancellation, repeat with Undo/Redo and reopen the saved result. Record controller response, stereo frame intervals, dropped frames, memory and any slowdown after sustained work.

## Repeating the public fixtures

Run from the repository root with dependencies installed. Use a fresh directory under `work` for the compiled baseline. Run timings serially.

```sh
base=$(mktemp -d work/sculpt-base.XXXXXX)
git archive 0e8868b src scripts | tar -xf - -C "$base"
(cd "$base" && node scripts/compile-core.mjs)
export SCULPT_BASE="$base/work/test-build"
node --expose-gc scripts/benchmark-vr-growth.mjs
node --expose-gc scripts/benchmark-sculpt-capacity.mjs
for repeat in 1 2
do
  SCULPT_PAIRS=2 node --expose-gc scripts/benchmark-sculpt-capacity.mjs --browser --full-chromium
done
node --expose-gc scripts/benchmark-vr-capacity.mjs
INDEXED_COMPACT=1 npm run benchmark:vr-move
npm run benchmark:vr-move
```

`SCULPT_BASE` is a repository-relative directory of compiled modules used by the growth and sculpt capacity comparisons. The Move commands compare worker scheduling within the same build. The VR capacity command checks admission and reconstruction parity. The saved sculpture is private and is excluded from the repository.
