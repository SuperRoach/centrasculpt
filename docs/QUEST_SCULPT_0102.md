# Quest 3 broad Clay replay

29 December 2026 · [Desktop comparison](SCULPT_PERFORMANCE_0102.md) · Local 0.10.1 → 0.10.2

**The mesh followed the brush much sooner on the headset. Overall frame rate improved modestly.** For the 24-pose broad Add stroke the nearest changed chunk reached draw submission in the same callback on 45 of 48 poses, up from 2. The application still missed its 90 Hz time budget on every held pose.

## Physical headset results

These are scripted strokes on the physical Quest 3 in immersive WebXR. The test used two in-memory copies of the same 1,178,548-triangle native sculpture. Each build ran twice, first in baseline then edited order and then in reverse order. Each pass followed the desktop radius 0.50 Add, Subtract and sustained Add ellipse paths, with Undo and full drain between strokes.

| Stroke | Nearest changed chunk median, ms | Nearest p95, ms | Same callback | First changed overlap median, ms | Release to full drain median, ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| Add, 24 poses | 497.85 → 23.60 | 868.6 → 51.0 | 2 → 45 of 48 | 31.50 → 23.60 | 328.75 → 172.55 |
| Subtract, 24 poses | 301.30 → 17.65 | 611.5 → 44.0 | 4 → 46 of 48 | 44.10 → 17.65 | 145.70 → 65.65 |
| Add, 96 poses | 270.20 → 20.70 | 786.0 → 95.7 | 12 → 148 of 192 | 25.55 → 19.60 | 179.30 → 111.45 |

The probe times the callback that submits a changed replacement for the closest affected chunk box intersecting the brush. A change can affect another part of the box, change a normal or remove geometry. Repeated edits can merge into one replacement. “First changed overlap” accepts any changed box under the brush. These measures stop at draw submission and cannot establish when the user saw a particular pixel. Release starts on the next callback after the last pose and includes commit and waits through the final draw. Each release median averages two trials.

| Stroke | Chunks per held draw | Pending at end | Oldest at end, ms | All overlapping work p95, ms |
| --- | ---: | ---: | ---: | ---: |
| Add, 24 poses | 1.33 → 3.02 | 41.5 → 36 | 809.25 → 480.10 | 918.9 → 610.7 |
| Subtract, 24 poses | 1.44 → 3.17 | 21 → 16 | 600.65 → 270.05 | 638.5 → 429.3 |
| Add, 96 poses | 1.46 → 2.98 | 23.5 → 19 | 437.50 → 199.85 | 869.3 → 558.0 |

The faster build completed about three chunks per draw, below its eight-chunk ceiling. It usually reached the cooperative time limit first. Pending counts and oldest ages are medians at the end of each held stroke. The last column includes unchanged replacements.

## Where the frame time went

| Stroke | Apply median, ms | Mesh median, ms | Total CPU median, ms | Total CPU p95, ms | Held callbacks/s |
| --- | ---: | ---: | ---: | ---: | ---: |
| Add, 24 poses | 17.60 → 14.95 | 5.10 → 3.85 | 26.85 → 23.20 | 50.5 → 33.5 | 27.8 → 31.5 |
| Subtract, 24 poses | 10.65 → 10.00 | 5.70 → 3.70 | 20.05 → 17.65 | 25.6 → 21.7 | 36.4 → 39.2 |
| Add, 96 poses | 12.60 → 11.35 | 4.60 → 3.95 | 21.20 → 19.40 | 26.5 → 24.4 | 35.5 → 37.1 |

- Held callback throughput over all three strokes rose from **34.1 to 36.4 per second**. Static throughput was 85.7 per second on both builds. The calculation divides callback count by elapsed time, using each pose’s outgoing interval through the following callback. It excludes warmup, hashing, Undo and release.
- The test targeted 90 Hz and the session reported 90 Hz. The Quest VrApi counters for the browser process showed **39 median application FPS** across 31 samples. Those samples span both builds, static views, edits, hashing, Undo and transitions. They cannot isolate one stroke. The headset also reported stale frames.
- Total CPU includes edit, mesh, overlay updates and submission. Subtracting each measured mesh slice still leaves median CPU of **18.85, 13.65 and 15.25 ms** respectively on 0.10.2. All 288 new-build poses still exceeded the 11.11 ms interval after that subtraction. This arithmetic isolates recorded costs and does not predict the behaviour of a different renderer.
- **Next target.** Profile the broad field update, especially sample traversal, writes and history, then stereo submission. Radius 0.50 Add alone spent 14.95 ms applying the brush at the median. The remaining mesh queue matters for coverage around the tip. Raising the chunk cap alone is unlikely to improve cadence.

## Verification and context

Quest Browser 158.0.0.43.14.1137530722 used WebGL 2, a 2688 × 1408 stereo framebuffer, requested scale 0.8 and foveation readback 1. The measured rows covered 1,049 tracked callbacks including warmup, release and Undo, with zero recorded tracking or visibility losses. Each static draw submitted 2,357,090 triangles across both eyes in 1,096 calls. The two builds shared the same renderer. Poses advanced once per callback with a fixed 1/90 s simulation step, strength 0.8, hardness 0.6, free placement, Mirror off and no mask. No stroke expanded the lattice. Held CPU timings include the lightweight trace hooks. Geometry comparisons, hashing and USB reporting ran outside timed holds.

All 576 poses changed the field. All 12 final active mesh hashes matched the corresponding desktop results. Each paired comparison matched native save bytes. The strict across-pass archive check flagged the two short strokes on both builds. An independent replay reproduced all 12 on-device archive digests. The first ellipse had allocated 38 additional pages that Undo returned to empty values. The second short-stroke saves retained those pages and grew by 78,280 bytes. The nonempty field hashes matched for each stroke across both passes and builds. Undo returned the original field every time. The original file’s SHA-256 stayed unchanged.

The [earlier hands-on session](VR_MOVE_AND_CLAY_DETAIL.md#quest-session-and-capacity-study) observed an oldest pending sample of 1.94 seconds during expansion and 59.5 callbacks/s with an empty queue in the full editor at 1.14 million triangles. This replay isolates the brush and renderer on an existing lattice. The scene, workload and statistics differ. It does not test controller-to-display latency, the full editor UI, sustained thermal behaviour, boundary growth or fine facial edits.
