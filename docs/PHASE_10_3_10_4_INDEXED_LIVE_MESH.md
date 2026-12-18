# Phase 10.3 and 10.4 · Indexed live sculpt geometry

**Indexed geometry is now on by default.** Use `?indexedLiveMesh=0` for
the original non-indexed baseline. See the [current sculpting switches](VR_FACE_PERFORMANCE.md#quest-sculpting-switches).
Indexed meshes reduce live payload substantially. Frame delivery still has long
tails, and controller-to-display latency awaits through-lens instrumentation.

Baseline commit `0e5c089`. Extraction reuses exact lattice-edge intersections
and their normals within each 16-cell chunk. A chunk uses a 16-bit index if
it saves position and normal bytes after index overhead. Triangle order and
gradient halos are preserved. Undo retains and accounts for the index. Move
reconstruction visits the same triangle corners in order and keeps its
expanded-corner memory checks. Export admits by corner count and transfers
compact source buffers to the worker. Indexed buffers are runtime data.
The dense/sparse field storage, native encoding and memory limits still apply.

## Workloads and measurement

The existing Phase 9.7 playback completed all ten 1 mm growth cases before the
mesher change. The instrumented profiles used the compact bust (132 Clay
edits, 109,432 triangles) and the sustained 1,000 mm diagonal branch (268 edits,
481,950 triangles), the largest metre fixture by edit and chunk count.
Both use the regular editor with resident sparse fields, OPFS paging off and
the same master-storage settings. Each profile adds Undo, Redo, paint, mask,
a shader-based Move preview, preview and Clay cancellation, and native v25
encoding. Normal recovery runs alongside the profile. The preview preparation
budget was 200 ms in both variants. Actual Move commits and browser Library
save, recovery and export run in separate smokes.

First submission starts immediately before the first injected sample and
ends at renderer submission after a surface revision change. Samples without
a revision change have no first-submission reading. Release starts before
finishing the stroke and ends at submission with an empty dirty queue.
Latency percentiles cover Clay edits and use nearest rank. Frame intervals and
frame CPU include the appended workload through save submission. The browser
records CPU wall time in the region extractor and WebGL upload calls.
Extractor time includes occupancy, intersection and normal computation.
Geometry packing, overlay sampling and GPU execution have separate costs.

CPU mesh bytes are live chunk attribute and index typed arrays sampled at frame
boundaries. Undo mesh cache is peak payload. Tracked memory includes field,
history, mesh, overlays, recovery reservations and the native archive buffer
when present. WebGL bytes are array and element buffer payloads requested or
uploaded by the scene, including a small constant scene contribution.
They do not expose driver allocation or GPU completion. Desktop process RSS
is sampled approximately every 350 ms. Its total can count shared mappings
twice and includes runtime overhead and scratch if a sample overlaps it.
Neither scripted latency metric measures scanout or photons.

## Desktop

Fresh headless Chromium 158.0.8127.18 on macOS arm64, WebGL 2, 1440 × 1000,
device pixel ratio 1 and identical rendering defaults. The callback intervals
describe the headless renderer. Before changing the mesher, the instrumented
bust and branch took 1,214 and 1,486 ms total extraction and 7.4 and 10.6 ms
inside upload calls. Their upload volumes were 147.16 and 159.69 MiB.
First submission p50/p95/p99 was 9.1/11.4/19.6 and 9.2/19.8/24.3 ms.
Release to empty queue was 60.6/113.5/115.3 and 86.2/203.1/377.2 ms.
Callback intervals were 50.0/66.7/100.0 and 116.5/200.0/200.1 ms.
Live CPU peaks were 11.37 and 36.84 MiB, and requested GPU buffer peaks were
11.37 and 36.84 MiB. Save-inclusive tracked peaks were 21.95 and 95.15 MiB.

Pair 1 ran baseline then indexed. Pair 2 ran indexed then baseline. B is
baseline and I is indexed. Timing triplets are p50/p95/p99 in milliseconds.

| Run | First mesh submission | Release to empty queue | Callback interval | Frame CPU | First submissions |
| --- | --- | --- | --- | --- | --- |
| Bust 1 B | 9.4/11.2/17.9 | 59.6/111.7/118.1 | 50.0/66.7/116.6 | 7.4/10.9/15.4 | 129/132 |
| Bust 1 I | 8.7/11.1/17.3 | 57.5/111.4/114.2 | 50.0/66.7/100.0 | 6.5/10.4/17.3 | 129/132 |
| Branch 1 B | 9.9/20.9/25.3 | 107.9/225.7/368.3 | 116.6/200.0/216.7 | 7.4/19.1/24.6 | 268/268 |
| Branch 1 I | 8.7/19.7/24.3 | 24.6/196.2/268.9 | 116.6/200.0/216.6 | 7.8/18.5/24.0 | 268/268 |
| Bust 2 I | 8.9/11.4/19.7 | 56.4/110.2/113.0 | 50.0/66.7/116.7 | 6.9/10.6/19.7 | 129/132 |
| Bust 2 B | 9.8/12.4/21.0 | 62.2/116.4/127.0 | 50.0/66.7/100.0 | 7.6/11.9/17.5 | 129/132 |
| Branch 2 I | 8.7/19.7/23.9 | 22.9/195.0/262.9 | 116.6/200.0/216.7 | 7.6/17.9/23.5 | 268/268 |
| Branch 2 B | 10.1/20.6/24.7 | 101.8/269.2/371.9 | 116.5/200.0/216.7 | 7.2/18.2/22.9 | 268/268 |

| Run | Extraction ms | Regions | Upload calls ms | Upload MiB, total / indices |
| --- | --- | --- | --- | --- |
| Bust 1 B | 1157.3 | 1199 | 10.4 | 147.03 / 0.00 |
| Bust 1 I | 943.1 | 1199 | 6.2 | 38.04 / 11.65 |
| Branch 1 B | 1684.0 | 2225 | 10.1 | 159.32 / 0.00 |
| Branch 1 I | 1180.4 | 2225 | 10.0 | 43.24 / 12.91 |
| Bust 2 I | 942.6 | 1199 | 5.5 | 38.08 / 11.65 |
| Bust 2 B | 1239.3 | 1199 | 7.7 | 147.45 / 0.00 |
| Branch 2 I | 1162.9 | 2225 | 9.2 | 43.33 / 12.91 |
| Branch 2 B | 1675.5 | 2225 | 9.9 | 159.80 / 0.00 |

| Run | Live CPU retained / peak | WebGL retained / peak | Retained CPU / WebGL indices | Peak Undo cache | Tracked retained / peak | RSS peaks total / renderer / GPU |
| --- | --- | --- | --- | --- | --- | --- |
| Bust 1 B | 11.37 / 11.37 | 11.37 / 11.37 | 0.00 / 0.00 | 7.51 | 21.57 / 21.95 | 825/438/229 |
| Bust 1 I | 2.74 / 2.74 | 2.74 / 2.74 | 0.63 / 0.63 | 2.02 | 12.94 / 12.94 | 784/415/214 |
| Branch 1 B | 36.86 / 36.86 | 36.86 / 36.86 | 0.00 / 0.00 | 32.82 | 94.48 / 94.48 | 931/501/271 |
| Branch 1 I | 11.01 / 11.01 | 11.01 / 11.01 | 2.76 / 2.76 | 8.66 | 68.63 / 68.63 | 887/487/242 |
| Bust 2 I | 2.74 / 2.74 | 2.74 / 2.74 | 0.63 / 0.63 | 2.02 | 12.94 / 12.94 | 782/410/215 |
| Bust 2 B | 11.37 / 11.37 | 11.37 / 11.37 | 0.00 / 0.00 | 7.51 | 21.57 / 21.95 | 830/451/229 |
| Branch 2 I | 11.02 / 11.02 | 11.02 / 11.02 | 2.76 / 2.76 | 8.66 | 68.64 / 68.64 | 899/498/242 |
| Branch 2 B | 37.31 / 37.31 | 37.31 / 37.31 | 0.00 / 0.00 | 32.82 | 94.93 / 94.93 | 940/510/271 |

Indexing cut desktop CPU mesh payload by about 76% for the bust and 70%
for the branch. Total upload volume fell about 74% and 73%. Extraction
fell 19–24% and 30–31%. The branch release p95 fell from 226–269 ms to
195–196 ms. Desktop callback medians and p95 remained unchanged at the
shown precision. Significant gains in payload and extraction coexist with
long renderer callback gaps.

## Quest 3

Physical Quest 3, Quest Browser 157.0.0.22.15.1116689667 and 90 Hz WebXR.
Both accepted orders used the same WebGL backend, pixel ratio and XR
foveation (1, as reported by Three.js). All accepted pose frames had
non-emulated tracking. USB was available before coding, but the pre-change
replay did not enter a tracked session. The first physical baseline here
uses the non-indexed mode of the paired build.

The first session captured both baseline-first pairs. A later reversed
compact attempt differed in the stored mask payload and was excluded.
The dedicated reversed-order repeat matched the accepted first-order
native and all four expanded attribute digests. These also match the
desktop’s settled digests.

Replay timing and memory use the desktop definitions. Device process PSS
and GPU allocation peaks use ADB meminfo and the available gpumeminfo
allocation rows for Quest Browser processes. The samples can include other tabs and shared
allocations. They cannot isolate driver-level mesh memory. VrApi logs
directly report application FPS, TimeWarp GPU time, application GPU time
and stale frame counts at roughly one-second intervals. Compositor
samples use the active replay window and exclude the final recovery hold.
Stale frames count re-displays. Estimated missed WebXR slots use callback
intervals. CSV recording did not produce an accessible report on this run.
[Meta VrApi statistics](https://developers.meta.com/vr/documentation/native/android/ts-logcat-stats/)


| Run | First mesh submission | Release to empty queue | Callback interval | Frame CPU | First submissions |
| --- | --- | --- | --- | --- | --- |
| Bust 1 B | 25.7/38.3/92.2 | 96.9/174.6/259.1 | 16.3/33.8/61.1 | 12.2/29.1/47.1 | 129/132 |
| Bust 1 I | 22.2/31.8/43.2 | 75.0/126.4/163.7 | 14.2/29.9/39.1 | 10.2/25.4/35.6 | 129/132 |
| Branch 1 B | 27.5/69.8/79.3 | 74.9/107.4/127.4 | 18.3/47.7/77.5 | 13.1/43.7/71.8 | 268/268 |
| Branch 1 I | 23.3/62.1/68.6 | 56.3/87.3/100.4 | 16.8/50.0/69.7 | 11.6/45.4/64.0 | 268/268 |
| Bust 2 I | 21.5/31.6/92.3 | 70.6/121.0/225.6 | 14.3/30.6/43.7 | 10.2/25.9/35.1 | 129/132 |
| Bust 2 B | 26.9/37.1/50.2 | 96.1/162.3/188.4 | 15.7/33.3/40.6 | 11.9/29.1/36.8 | 129/132 |
| Branch 2 I | 22.8/61.0/66.7 | 54.0/78.3/96.7 | 17.3/50.2/67.9 | 11.7/46.2/62.3 | 268/268 |
| Branch 2 B | 27.4/68.2/74.5 | 73.2/106.5/123.3 | 17.9/48.6/74.2 | 13.0/43.6/68.8 | 268/268 |

| Run | Extraction ms | Regions | Upload calls ms | Upload MiB, total / indices |
| --- | --- | --- | --- | --- |
| Bust 1 B | 5667.1 | 1199 | 45.0 | 149.66 / 0.06 |
| Bust 1 I | 3948.6 | 1199 | 35.4 | 38.50 / 11.67 |
| Branch 1 B | 7708.2 | 2225 | 50.9 | 142.88 / 0.00 |
| Branch 1 I | 4877.4 | 2225 | 50.1 | 36.34 / 10.31 |
| Bust 2 I | 3731.0 | 1199 | 37.2 | 38.62 / 11.70 |
| Bust 2 B | 5949.2 | 1199 | 42.8 | 149.53 / 0.03 |
| Branch 2 I | 4761.7 | 2225 | 47.1 | 39.61 / 11.24 |
| Branch 2 B | 7575.4 | 2225 | 53.5 | 152.61 / 0.00 |

| Run | Live CPU retained / peak | WebGL retained / peak | Retained CPU / WebGL indices | Peak Undo cache | Tracked retained / peak |
| --- | --- | --- | --- | --- | --- |
| Bust 1 B | 11.37 / 11.37 | 11.65 / 11.65 | 0.00 / 0.06 | 7.51 | 16.81 / 21.95 |
| Bust 1 I | 2.74 / 2.74 | 3.16 / 3.16 | 0.63 / 0.71 | 2.02 | 8.18 / 10.97 |
| Branch 1 B | 47.66 / 47.66 | 40.80 / 40.80 | 0.00 / 0.08 | 32.82 | 105.28 / 105.28 |
| Branch 1 I | 11.73 / 11.73 | 10.05 / 10.05 | 2.76 / 2.34 | 8.66 | 36.04 / 36.04 |
| Bust 2 I | 2.74 / 2.74 | 3.01 / 3.01 | 0.63 / 0.68 | 2.02 | 8.18 / 10.97 |
| Bust 2 B | 11.37 / 11.37 | 11.79 / 11.79 | 0.00 / 0.08 | 7.51 | 16.81 / 21.95 |
| Branch 2 I | 11.73 / 11.73 | 10.73 / 10.73 | 2.76 / 2.50 | 8.66 | 69.35 / 69.35 |
| Branch 2 B | 47.99 / 47.99 | 42.51 / 42.51 | 0.00 / 0.08 | 32.82 | 72.30 / 81.75 |

| Run | VrApi samples | FPS p50 | Stale p50/p95 | TimeWarp GPU ms p50/p95 | App GPU ms p50/p95 | Estimated missed XR slots | Browser PSS peak MiB | GPU alloc. peak MiB | ADB samples |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Bust 1 B | 0 | — | — | — | — | 547 | 1518 | 431 | 11 |
| Bust 1 I | 0 | — | — | — | — | 256 | 1511 | 408 | 9 |
| Branch 1 B | 25 | 47 | 58/63 | 0.73/0.74 | 2.96/3.86 | 1142 | 1639 | 443 | 16 |
| Branch 1 I | 19 | 49 | 52/72 | 0.73/0.74 | 2.47/3.18 | 809 | 1595 | 440 | 13 |
| Bust 2 I | 11 | 64 | 36/56 | 0.73/0.83 | 0.99/1.47 | 277 | 1981 | 689 | 8 |
| Bust 2 B | 13 | 58 | 42/49 | 0.72/0.73 | 1.24/1.68 | 461 | 2041 | 687 | 9 |
| Branch 2 I | 19 | 46 | 55/62 | 0.72/0.78 | 2.38/3.63 | 805 | 2059 | 700 | 12 |
| Branch 2 B | 23 | 45 | 55/66 | 0.72/0.75 | 2.68/3.88 | 1085 | 2044 | 703 | 14 |

Quest compact release p95 fell from 162–175 ms to 121–126 ms. Branch
release p95 fell from about 107 ms to 78–87 ms. Branch callback p95
increased from 48–49 ms to about 50 ms despite lower p99 and fewer
estimated missed callback slots. TimeWarp GPU time stayed within 0.11 ms
at p95 where both sides had compositor samples. Stale-frame tails varied
and leave a frame-delivery acceptance gap.

### Tracked-controller input

A person used the right Touch Plus controller in Studio to make eight
successful Clay dabs per variant on the same starter sphere. The app reset
the project between variants. The timer uses the tracked WebXR selectstart
event and ends at the renderer submission that first observes a mesh
revision. Release uses selectend and waits for an empty queue. These are
actual controller-event-to-submission samples, with manual trajectories.
p95 and p99 are both the maximum at this sample count. Physical trigger
switch time and first displayed pixel were unavailable.

| Variant | Dabs | Event to submission ms p50/p95/p99 | Release to drain ms p50/p95/p99 |
| --- | --- | --- | --- |
| Baseline | 8 | 20.7/30.6/30.6 | 45.5/106.5/106.5 |
| Indexed | 8 | 15.8/18.8/18.8 | 26.6/52.4/52.4 |

## Exactness and validation

Settled native field, paint and mask payload hashes and expanded position,
normal, paint color and mask weight digests matched for the accepted pairs.
Chunk IDs and draw order are included in the mesh comparison. An early
desktop branch run compared attributes while budgeted overlay updates could
still be in flight. The final harness settles overlays outside the timed
window before hashing each attribute. The focused regressions also compare
full native v24/v25 archives, a cross-chunk exact-zero plane, picking,
dirty-chunk publication, Clay and Move cancellation, Move reconstruction,
Undo/Redo and the three export presets.

Quick checks passed 21 tests, focused checks passed 94, and the full
npm run check passed formatting, lint, strict TypeScript, production
build and 1,873 tests. Chromium passed indexed ordinary and mirrored
worker Move, preview cancellation, Undo/Redo, native round-trip, mixed
Cut All publication, selected GLB download and Library save/recovery.

## Reproduction

```sh
mkdir -p work/phase-10.3
TRACE=work/narrow-band-perf/cost-aware/growth-exact-3-narrow-cap8-1-1.json
CENTRA_INDEX_PROFILE=paired PHASE97_GROWTH=1 node scripts/profile-sparse-readiness.mjs desktop "$TRACE" work/phase-10.3/desktop-paired-final.json
npm run test:quick
npm test -- indexed-live-mesh sparse-sdf sparse-move-cut move-worker export
npm run check
INDEXED_LIVE_MESH=1 node scripts/sparse-move-browser-smoke.mjs
INDEXED_LIVE_MESH=1 node scripts/sparse-persistence-browser-smoke.mjs
```

The Phase 8.3 trace can be regenerated in a fresh output directory using
`node scripts/benchmark-narrow-band-perf.mjs work/narrow-band-perf/cost-aware cost`.
To repeat the pre-change capture, copy the profiling harness to a separate
checkout of `0e5c089` and use `CENTRA_INDEX_PROFILE=baseline`.

For physical playback, use a dedicated loopback server and an authorized USB
connection. Close other Quest Browser tabs, keep rendering settings fixed,
wear the headset and establish room tracking. Select **Enter Studio** and
let the replay drive edits with the controllers idle. Validate the reported
refresh rate, foveation, pose tracking coverage and settled digests per pair.

```sh
CENTRA_INDEX_PROFILE=paired PHASE97_GROWTH=1 node scripts/profile-sparse-readiness.mjs serve "$TRACE" work/phase-10.3/quest-paired.json
# In separate terminals
adb reverse tcp:5387 tcp:5387
adb logcat -v epoch -s VrApi > work/phase-10.3/quest-logcat.log
node scripts/research/sample-quest-memory.mjs work/phase-10.3/quest-memory.jsonl 600
adb shell 'am start -a android.intent.action.VIEW -d "http://127.0.0.1:5387/?phase97Replay=1&phase97Auto=1" -p com.oculus.browser'
```

Use `CENTRA_INDEX_PROFILE=reverse` for only the reversed pair. To capture
controller events, serve to a separate output and open
`/?phase97Replay=1&phase97Controller=1` instead. Enter Studio and use the
tracked tool controller to make eight short clay dabs on the sphere with
the queue empty between dabs. The sphere resets before eight indexed dabs.

To measure physical trigger-to-pixel latency, use synchronized high-speed
recording of trigger actuation and the through-lens display. Use the same
native fixture, tool, radius and target, undo between dabs and alternate
variant order. Collect at least 100 samples per variant for p99, record
capture resolution, and count to the first displayed changed surface.
Meta’s OVR Metrics Tool Report Mode or Performance Analyzer can supply
additional compositor counters when available. Remove the USB port
forwarding with `adb reverse --remove tcp:5387`.
[Meta performance tools](https://developers.meta.com/vr/documentation/native/android/ts-mqdh-logs-metrics/)

Raw results and logs are under `work/phase-10.3/`. Persistent background
meshing and hardware acceleration remain Phase 10.5 and 10.6 work.

## Released-queue scheduler follow-up

The desktop replay now records per-frame extraction, typed geometry packing,
chunk publication, paint refresh, mask refresh and host render submission.
Frame records carry a wall-clock timestamp, the preceding callback interval
and queue depth before and after the frame. WebGL upload time is included
inside host render submission. The timers do not measure asynchronous GPU
execution or explain browser callback gaps on their own.

The experiment keeps indexed live geometry on for both variants. The
predictive scheduler checks the next chunk's recent cost before starting
it, uses 0.75 ms for an unfamiliar chunk and always services the first
chunk. Its estimate rises immediately and decays by 30% toward a lower
sample. It keeps the existing brush-local priority, oldest released-layer
selection, FIFO order within a released queue and frame budget. New
foreground queries can opt in with predictMeshCost=1. The current
scheduler remains the default.

Both pairs use fresh Chromium contexts, the same traces and quality
settings, and opposite run orders. Native payload and expanded attribute
digests matched. Each latency cell is p50/p95/p99 in ms. Trace interaction
percentiles exclude the extra profiling operations.

| Fixture and scheduler | First submission | Release to empty | Callback interval | Frame CPU | Active frames | Peak queue |
| --- | --- | --- | --- | --- | --- | --- |
| Compact 1 Current | 8.9/11.6/19.2 | 57.7/110.9/113.7 | 50.0/66.7/116.7 | 6.8/10.7/19.2 | 285 | 20 |
| Compact 1 Predict | 7.8/9.9/20.5 | 59.5/111.4/114.3 | 50.0/66.7/116.6 | 6.1/9.4/14.8 | 320 | 20 |
| Branch 1 Current | 8.7/19.2/23.8 | 24.5/200.4/346.0 | 116.6/200.0/216.6 | 7.7/17.8/23.8 | 423 | 13 |
| Branch 1 Predict | 8.4/18.9/23.7 | 75.7/196.4/309.0 | 100.0/199.9/216.6 | 6.8/17.6/23.3 | 485 | 13 |
| Compact 2 Predict | 7.8/10.3/17.6 | 59.0/111.7/113.5 | 50.0/66.7/116.6 | 6.1/9.7/16.4 | 318 | 20 |
| Compact 2 Current | 8.8/11.6/19.5 | 57.3/109.3/111.7 | 50.0/66.7/116.7 | 6.5/10.9/19.5 | 282 | 20 |
| Branch 2 Predict | 8.2/18.6/23.0 | 83.6/194.6/339.4 | 100.1/200.0/216.7 | 6.6/17.2/22.4 | 487 | 13 |
| Branch 2 Current | 8.7/20.0/23.4 | 24.4/195.1/262.1 | 116.6/200.0/216.7 | 7.5/17.8/23.3 | 423 | 13 |

Stage p95 across all active frames in milliseconds. Zero-work frames are
included. Stage p95s represent separate distributions.

| Fixture and scheduler | Extraction | Packing | Publication | Paint | Mask | Host render |
| --- | --- | --- | --- | --- | --- | --- |
| Compact 1 Current | 5.8 | 0.3 | 0.2 | 0.1 | 0.1 | 0.5 |
| Compact 1 Predict | 5.1 | 0.3 | 0.2 | 0.1 | 0.0 | 0.5 |
| Branch 1 Current | 5.2 | 0.3 | 0.6 | 0.1 | 0.1 | 0.9 |
| Branch 1 Predict | 4.5 | 0.2 | 0.6 | 0.1 | 0.1 | 0.9 |
| Compact 2 Predict | 5.2 | 0.3 | 0.2 | 0.1 | 0.1 | 0.5 |
| Compact 2 Current | 5.7 | 0.3 | 0.2 | 0.1 | 0.1 | 0.5 |
| Branch 2 Predict | 4.4 | 0.2 | 0.5 | 0.1 | 0.1 | 0.9 |
| Branch 2 Current | 5.1 | 0.3 | 0.5 | 0.1 | 0.1 | 0.9 |
Keep the existing scheduler as the default. Extraction was the largest
measured stage at p95. Predictive slicing lowered branch extraction p95
from 5.1–5.2 ms to 4.4–4.5 ms and slightly reduced frame CPU p95. Branch
release median increased from 24–25 ms to 76–84 ms. Callback p95 stayed at
about 200 ms, and release p99 moved in opposite directions in the two pairs.
Compact first-submission p95 improved from 11.6 ms to 9.9–10.3 ms, while
callback p95 stayed at 66.7 ms and release p95 changed by at most 2.4 ms.
These results support retaining the predictor as an opt-in experiment.

The Quest was disconnected during this follow-up. Use the physical replay
commands above with CENTRA_INDEX_PROFILE=scheduler and a fresh output
file. Align each device stage frame's epochMs to the VrApi log intervals,
then compare the two scheduler modes in the same 90 Hz session. Start
the log before entering Studio for coverage of the first pair.

```sh
TRACE=work/narrow-band-perf/cost-aware/growth-exact-3-narrow-cap8-1-1.json
CENTRA_INDEX_PROFILE=scheduler PHASE97_GROWTH=1 node scripts/profile-sparse-readiness.mjs desktop "$TRACE" work/phase-10.3/desktop-scheduler-final.json
CENTRA_INDEX_PROFILE=scheduler PHASE97_GROWTH=1 node scripts/profile-sparse-readiness.mjs serve "$TRACE" work/phase-10.3/quest-scheduler.json
```

The focused suite passed 37 tests, including a deterministic test for the
predictor's budget, progress and dirty-chunk publication order.
The full check passed 1,874 tests. The indexed browser Move and Cut All
smoke also passed.
