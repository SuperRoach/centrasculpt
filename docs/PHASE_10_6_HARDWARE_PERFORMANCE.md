# Phase 10.6 · Hardware-aware performance

Keep foreground meshing and the default scheduler. The contiguous cell reader
is available for resident sparse foreground meshes with
`?contiguousMeshCells=1`. Leave it opt-in. Its extraction savings on Quest 3
were repeatable, but the display-facing latency tails did not improve
consistently. The background worker's separate Quest comparison remains open.

## Rendering capability audit

Desktop and immersive Studio use Three.js r180's WebGLRenderer with alpha and
antialiasing. Desktop sizes the canvas to the viewport and caps device pixel
ratio at 2. It uses a single view. Studio uses the immersive frame callback and
passes its measured refresh rate into the foreground scheduler's budget.
Three.js creates an XR compositor layer, sets renderer pixel ratio to 1 and
draws the two eye cameras separately. The manager uses an XRProjectionLayer
when the browser provides that API and otherwise creates an XRWebGLLayer. It
sets the framebuffer scale before session creation and applies fixed foveation
on the layer when supported.

| Quest 3 observation at 90 Hz | Result |
| --- | --- |
| Backend and layer | WebGL 2, XRProjectionLayer, 2,688 × 1,408 texture, pixel ratio 1 |
| Framebuffer scale | Requested 0.8, browser VrApi rows showed SF=0.80, native projection scale reported 1 |
| Fixed foveation | Manager and projection layer read back 1. Browser VrApi rows showed Fov=0. Layer readback does not independently verify the compositor's shading pattern. |
| Refresh controls | Session advertised 72, 80, 90 and 120 Hz and exposed updateTargetFrameRate. Centra makes no update request. All paired runs reported 90 Hz. |
| Multiview | Context advertised OVR_multiview2 and OCULUS_multiview. The installed WebGLRenderer traverses the ArrayCamera subviews and submits one scene draw sequence per eye. Its XR layer creation and render path expose no multiview toggle. |

The render loop spends time on edit application, extraction, publication and
render submission on the same thread. The pre-change Quest baseline extracted
1,199 compact regions in 5.43 s and 2,225 branch regions in 6.76 s.
WebGL buffer-upload calls accounted for 44 and 56 ms respectively. The paired
baseline compositor rows below show app GPU p95 of 1.17–3.21 ms at a nominal
11.11 ms refresh interval. The pre-change desktop baseline took 1.26 s and 1.55 s in extraction and
8 and 10 ms in upload calls. This motivated a CPU experiment. GPU timings here
are compositor statistics, while the WebGL upload and render timers are host
wall time.

## Experiment

Compute one offset in the existing gathered Float32 halo for each cube, then
load the eight corners by fixed offsets. The same halo reader still serves
occupancy and gradient interpolation. The experiment creates no extra sample
buffer. Dense extraction and background worker batches use their existing
paths. The clipped-halo regression covers both indexed and non-indexed
triangle output.

Each workload held sparse resident storage, non-indexed live geometry, default
scheduler, 1 mm sample spacing and rendering settings constant. Non-indexed
geometry matches the shipped default. The compact bust contains 132 Clay edits
and the sustained diagonal metre branch contains 268. After Clay the harness
replays Undo, Redo, paint, mask, Move preview, cancellation and native save.
Each pair ran baseline then contiguous or the reverse. Both modes used the
normal foreground editor. All Quest pose frames in the eight runs reported
physical tracking. Fresh desktop launches used 1440 × 1000 at pixel ratio 1.

“First” runs from the first injected sample to the submission callback that
observes a changed surface revision. “Drain” runs from release to submission
with an empty dirty queue. These statistics use Clay actions and exclude
missing first-submission observations. They are submission proxies for visible
feedback and do not measure scanout. Callback and CPU percentiles include
the appended workload. All latency values are nearest-rank p95/p99 in ms.

## Paired results

B is baseline and C is contiguous.

### Quest 3

| Workload | Pair | Mode | First | Drain | Callback | Frame CPU | Extraction total ms | Regions | Missed slots |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| compact | 1 | B | 35.30/110.90 | 162.20/240.60 | 32.68/39.68 | 28.20/36.00 | 5390 | 1199 | 413 |
| compact | 1 | C | 33.30/49.60 | 143.00/152.60 | 30.71/36.63 | 27.10/33.30 | 5242 | 1199 | 347 |
| branch | 1 | B | 69.10/75.80 | 105.60/129.30 | 51.76/74.55 | 46.10/69.80 | 7191 | 2225 | 1126 |
| branch | 1 | C | 69.30/76.10 | 97.30/118.20 | 50.66/75.70 | 46.40/70.90 | 6857 | 2225 | 1027 |
| compact | 2 | C | 34.70/69.90 | 142.80/168.10 | 31.90/38.29 | 27.70/34.60 | 5392 | 1199 | 362 |
| compact | 2 | B | 34.50/42.80 | 149.30/164.50 | 31.86/38.04 | 27.80/34.50 | 5591 | 1199 | 389 |
| branch | 2 | C | 68.50/74.80 | 99.50/135.60 | 49.45/75.08 | 45.40/69.60 | 6743 | 2225 | 1029 |
| branch | 2 | B | 68.30/77.70 | 101.50/117.30 | 47.47/74.38 | 41.30/69.60 | 7147 | 2225 | 1074 |

### Desktop Chromium 158

| Workload | Pair | Mode | First | Drain | Callback | Frame CPU | Extraction total ms | Regions |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| compact | 1 | B | 11.30/19.80 | 113.80/140.00 | 66.70/100.00 | 11.00/15.60 | 1253 | 1199 |
| compact | 1 | C | 12.20/18.90 | 113.90/122.70 | 66.70/100.00 | 11.40/16.80 | 1230 | 1199 |
| branch | 1 | B | 20.50/23.80 | 245.60/362.60 | 200.00/216.60 | 18.30/22.20 | 1636 | 2225 |
| branch | 1 | C | 21.20/23.70 | 202.70/339.80 | 200.00/216.60 | 19.90/23.40 | 1567 | 2225 |
| compact | 2 | C | 12.10/22.60 | 123.80/144.10 | 66.70/100.00 | 11.50/18.30 | 1321 | 1199 |
| compact | 2 | B | 13.10/17.80 | 126.30/145.10 | 66.70/116.60 | 11.80/16.90 | 1389 | 1199 |
| branch | 2 | C | 20.80/24.10 | 205.60/346.60 | 200.00/216.60 | 19.50/23.80 | 1544 | 2225 |
| branch | 2 | B | 21.40/23.10 | 258.70/383.70 | 200.00/216.70 | 18.70/22.90 | 1632 | 2225 |

Desktop extraction fell 1.9–4.9% for compact and 4.2–5.4% for branch.
Save-inclusive tracked peaks were 21.95 MiB for compact and approximately
94–95 MiB for branch. Desktop GPU execution timing was unavailable.
The browser's WebGL buffer accounting measured about 11.37 MiB for compact
and 37 MiB for branch.

### Quest compositor and memory

VrApi rows use the browser PID and epoch timestamps. The table includes
one-second samples fully within each active replay window and excludes the
post-replay recovery hold. A stale frame is a compositor re-display.
Estimated missed slots come from WebXR callback intervals and represent a
different measurement. Memory uses ADB samples fully inside the same
windows. PSS and GPU allocation include Quest Browser processes and can
include other tabs, retained resources and shared graphics allocations.
These are sampled peaks, in MiB.

| Workload | Pair | Mode | VrApi samples | FPS median | Stale p95/p99 | App GPU p95/p99 ms | TimeWarp p95/p99 ms | Memory samples | PSS peak | GPU allocation peak |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| compact | 1 | B | 13 | 58.00 | 63.00/63.00 | 1.17/1.17 | 0.74/0.74 | 8 | 1754 | 551 |
| compact | 1 | C | 12 | 58.00 | 49.00/49.00 | 1.42/1.42 | 0.74/0.74 | 7 | 1778 | 527 |
| branch | 1 | B | 24 | 45.00 | 64.00/66.00 | 3.21/3.30 | 0.73/0.75 | 13 | 1872 | 595 |
| branch | 1 | C | 24 | 43.00 | 66.00/71.00 | 3.13/3.73 | 0.73/0.73 | 13 | 1888 | 618 |
| compact | 2 | C | 13 | 59.00 | 74.00/74.00 | 1.10/1.10 | 0.72/0.72 | 8 | 1917 | 610 |
| compact | 2 | B | 13 | 60.00 | 51.00/51.00 | 1.30/1.30 | 0.77/0.77 | 8 | 1865 | 613 |
| branch | 2 | C | 23 | 45.00 | 64.00/67.00 | 3.39/3.67 | 0.73/0.74 | 14 | 1920 | 622 |
| branch | 2 | B | 24 | 45.00 | 65.00/69.00 | 2.91/3.24 | 0.73/0.73 | 14 | 1919 | 621 |

Quest publication p95/p99 was 0.60/0.70–0.80 ms for compact and
1.80–1.90/2.30–2.60 ms for branch. CPU render-submission p95/p99 was
2.00–2.20/2.50–2.70 ms and 4.30–4.50/5.00–5.40 ms respectively.
Tracked application peak was 21.95 MiB for each compact run and
81.75 MiB for the branch except for the second candidate run, which
peaked at 105.49 MiB during the save-inclusive trace. Both CPU mesh and
WebGL buffer peaks stayed within 1 MiB within each Quest pair. Browser
memory and GPU allocation showed no consistent reduction.

Quest extraction time fell 2.7–3.6% for compact and 4.6–5.7% for branch.
All four Quest pairs used fewer estimated missed callback slots. Release
p95 declined in both orders for both fixtures. First submission, release p99
and compositor stale tails were mixed. The desktop callback p95 stayed at
66.7 ms for compact and 200 ms for branch. Keep the experiment available
for profiling and retain the existing defaults. The experiment used the
same rendering quality and refresh rate throughout.

## Exactness

The four desktop and four Quest pairs matched the v25 native payload digest
(Float32 field, paint and mask) and all four expanded attribute digests
(position, normal, paint colour and mask weight) in chunk and triangle order.
The digests also matched across platforms and trial orders. The settled
meshes contained 109,432 and 481,950 triangles. Every run stayed at 1 mm,
and all runs reported zero background live-mesh batches or failures.
Compact produced 129 first submissions in 132 Clay edits, and branch
produced 268 in 268.

## Reproduction

All commands run from the project root. Generate the pinned fixture if needed
with `node scripts/benchmark-narrow-band-perf.mjs work/narrow-band-perf/cost-aware cost`.

```sh
mkdir -p work/phase-10.6
TRACE=work/narrow-band-perf/cost-aware/growth-exact-3-narrow-cap8-1-1.json
CENTRA_INDEX_PROFILE=hardware PHASE97_GROWTH=1 node scripts/profile-sparse-readiness.mjs desktop "$TRACE" work/phase-10.6/desktop-paired.json
CENTRA_INDEX_PROFILE=hardware PHASE97_GROWTH=1 node scripts/profile-sparse-readiness.mjs serve "$TRACE" work/phase-10.6/quest-paired.json
```

Run the Quest server, forwarding, logging and memory sampling in separate
terminals. Start both captures before launching Quest Browser, then establish
room tracking and enter Studio with the headset on and controllers idle.
The eight runs end the session automatically. Close other browser tabs for
the cleanest process-memory comparison.

```sh
adb reverse tcp:5387 tcp:5387
adb logcat -v epoch -s VrApi > work/phase-10.6/quest-logcat.log
node scripts/research/sample-quest-memory.mjs work/phase-10.6/quest-memory.jsonl 600
adb shell 'am start -a android.intent.action.VIEW -d "http://127.0.0.1:5387/?phase97Replay=1&phase97Auto=1" -p com.oculus.browser'
adb reverse --remove tcp:5387 # After playback
```

Use the browser's PID in VrApi and align the log timestamps with
`stages[].epochMs`. Use only samples fully inside the active window
from the first stage through the last stage's CPU duration. The diagnostics
capture requested layer properties and the runtime's advertised controls.
Raw baseline, paired, compositor and browser memory captures from this run
are in `work/phase-10.6/`. The worker-only comparison uses the Phase 10.5 instructions. WebGPU compute
and adaptive resolution remain separate research.

## Validation

Quick checks passed 21 tests. The focused suite passed 58 tests, including
the clipped-halo equality check. `npm run check` passed formatting, lint,
strict TypeScript, the production build and all 1,876 tests.
The production persistence smoke ran with contiguous cell reads enabled
and passed Library import, selected GLB export, native download, save
and recovery. The Move smoke passed ordinary and mirrored worker previews
with Undo/Redo and native round trips, plus production Cut All.

```sh
npm run test:quick
npm test -- contiguous-mesh-cells background-live-mesh indexed-live-mesh sparse-sdf sparse-move-cut mesh-quality
npm run check
CONTIGUOUS_MESH_CELLS=1 node scripts/sparse-persistence-browser-smoke.mjs
node scripts/sparse-move-browser-smoke.mjs
```
