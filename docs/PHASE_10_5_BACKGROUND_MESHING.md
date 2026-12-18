# Phase 10.5 · Persistent background meshing

Enable the experiment on the regular editor with `?backgroundLiveMesh=1`.
Use `&indexedLiveMesh=0` to disable the default indexed geometry independently. The
foreground mesher and current scheduler are the defaults.

One persistent module worker handles live 16-cell sparse chunks. The editor
gathers up to four snapshots at a time. Each snapshot contains the inclusive
cell samples and the same clamped two-sample halo used by the foreground
normal stencil. A complete interior snapshot is 21³ Float32 samples
(36,996 bytes). The worker uses the same extractor, global lattice coordinates
and triangle order. The editor transfers the snapshot arrays and receives
typed position, normal and optional index arrays. It alone updates geometry,
picking, paint, mask and render state.

Chunks stay in the dirty queue until publication. Edits that intersect a
snapshot remove its publication eligibility while keeping its queue age.
Growth invalidates in-flight snapshots. Results stay bound to the source
runtime, and disposal invalidates publication. Brush-local selection and oldest-queue priority remain active.
A superseded head that reaches 50 ms can make synchronous progress. The
foreground path also handles cached Undo restoration, construction, staging,
worker failure and a two-second watchdog. Native saves take committed field
data while a surface is pending. Move commit and mesh export require a ready
surface. The last published mesh remains available for picking.

At most one batch occupies the worker or the main-thread publication queue.
Each transfer is capped at four chunks. The indexed path reserves up to
4.42 MiB for input plus result buffers while a batch is in flight, then
accounts for the actual waiting result bytes. Worker JavaScript scratch and
runtime allocation are reflected only in sampled process RSS.

## Desktop replay

Headless Chromium 158.0.8127.18 on macOS arm64, WebGL 2, 1440 × 1000 and
pixel ratio 1. Each row starts in a fresh browser. The compact bust runs
132 Clay edits and settles at 109,432 triangles. The sustained metre branch
runs 268 edits at 1 mm spacing and settles at 481,950 triangles. Both append
Undo/Redo, paint, mask, Move preview, cancellation and native v25 encoding.
Browser recovery remains active.

First submission spans an injected edit to a renderer submission showing a
surface revision change. Release drain spans release to submission with an
empty dirty queue. These distributions cover the Clay edits. Frame
intervals and frame CPU cover the full active replay. The capture ends at CPU submission.
Percentiles use nearest rank.

Worker extraction includes transfer-array packing. Snapshot wall time
includes queue selection and gathering. Dispatch measures the main-thread
`postMessage` call. Delivery and inbound timing together measure the
round trip less worker extraction, including scheduling and message
delivery. This sum cancels the clock offset between worker and editor.
The timings combine scheduling delay and buffer transfer. Packing and
surface publication are per-frame main-thread timers with idle stages
counted as zero.

Sampled tracked memory includes field, history, geometry, overlays, recovery,
the native archive while held, and the worker reservation or waiting
payload. Chromium RSS includes the worker runtime and scratch when sampled.
Process totals can count shared memory more than once. WebGL byte counts
cover requested buffer payloads. Driver allocations are outside those totals.

F is foreground and W is worker. Latency cells are p50/p95/p99 in ms.

| Run | First submission | Release drain | Callback interval | Frame CPU | Active frames | First submissions |
| --- | --- | --- | --- | --- | --- | --- |
| Bust 1 F | 8.7/11.4/18.9 | 57.5/109.2/119.2 | 50.0/66.7/99.9 | 6.8/10.7/18.9 | 279 | 129/132 |
| Bust 1 W | 51.9/54.9/56.7 | 102.4/163.1/187.3 | 50.0/50.1/66.7 | 1.8/5.1/11.4 | 481 | 129/132 |
| Branch 1 F | 8.9/19.4/24.0 | 19.1/191.0/222.6 | 116.6/200.0/216.7 | 7.7/18.2/23.2 | 414 | 268/268 |
| Branch 1 W | 106.6/193.1/205.0 | 220.3/521.9/573.3 | 100.0/183.4/200.0 | 2.5/11.2/14.9 | 910 | 268/268 |
| Bust 2 W | 52.5/55.4/57.1 | 103.6/165.6/188.1 | 50.0/50.1/66.7 | 1.8/5.1/12.4 | 481 | 129/132 |
| Bust 2 F | 8.5/11.5/19.7 | 57.0/112.3/115.5 | 50.0/66.7/100.1 | 6.5/10.5/19.7 | 275 | 129/132 |
| Branch 2 W | 109.9/199.2/212.0 | 226.3/533.1/599.3 | 100.0/200.0/216.6 | 2.2/10.8/16.0 | 910 | 268/268 |
| Branch 2 F | 8.0/18.3/23.3 | 9.1/193.8/204.3 | 116.6/200.0/216.7 | 7.0/17.5/23.3 | 412 | 268/268 |

Stage times are in ms. Packing and publication are p95/p99 per frame.
Round-trip overhead is the total and mean across batches.

| Run | Foreground extraction (regions) | Worker extraction | Batches | Snapshot / post | Round-trip overhead total / mean | Packing | Publication | WebGL upload calls |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Bust 1 F | 958.7 (1199) | 0.0 | 0 | 0.0/0.0 | — | 0.3/0.4 | 0.2/0.3 | 4.6 |
| Bust 1 W | 6.5 (2) | 848.6 | 340 | 31.0/10.2 | 13283.3/39.1 | 0.1/0.2 | 0.1/0.2 | 5.7 |
| Branch 1 F | 1143.1 (2225) | 0.0 | 0 | 0.0/0.0 | — | 0.3/0.3 | 0.6/0.9 | 8.3 |
| Branch 1 W | 13.3 (7) | 1098.9 | 633 | 50.9/15.5 | 63347.9/100.1 | 0.1/0.1 | 0.3/0.4 | 9.4 |
| Bust 2 W | 6.4 (2) | 848.6 | 340 | 31.8/8.7 | 13406.9/39.4 | 0.1/0.2 | 0.1/0.2 | 6.9 |
| Bust 2 F | 934.9 (1199) | 0.0 | 0 | 0.0/0.0 | — | 0.3/0.4 | 0.2/0.3 | 4.6 |
| Branch 2 W | 9.9 (7) | 1005.9 | 633 | 46.8/16.2 | 65019.6/102.7 | 0.1/0.2 | 0.3/0.3 | 8.2 |
| Branch 2 F | 1087.2 (2225) | 0.0 | 0 | 0.0/0.0 | — | 0.3/0.4 | 0.5/0.7 | 6.4 |

Memory values are MiB. Request/result is the cumulative transfer volume.
Reserved/completed reports separate batch peaks.

| Run | Tracked peak | Batch reserved / completed peak | Transferred request / result | Live CPU mesh / WebGL peaks | RSS peaks total / renderer / GPU |
| --- | --- | --- | --- | --- | --- |
| Bust 1 F | 12.94 | 0.00/0.00 | 0.00/0.00 | 2.74/2.74 | 785/411/217 |
| Bust 1 W | 15.38 | 4.41/0.22 | 42.29/36.85 | 2.74/2.74 | 850/472/220 |
| Branch 1 F | 68.68 | 0.00/0.00 | 0.00/0.00 | 11.06/11.06 | 877/471/248 |
| Branch 1 W | 68.73 | 4.41/0.18 | 74.68/40.58 | 11.11/11.12 | 960/559/242 |
| Bust 2 W | 15.38 | 4.41/0.22 | 42.29/36.85 | 2.74/2.74 | 862/483/222 |
| Bust 2 F | 12.94 | 0.00/0.00 | 0.00/0.00 | 2.74/2.74 | 794/420/217 |
| Branch 2 W | 68.95 | 4.41/0.18 | 74.68/40.58 | 11.33/11.34 | 968/563/245 |
| Branch 2 F | 68.98 | 0.00/0.00 | 0.00/0.00 | 11.36/11.36 | 920/511/251 |

All four pairs matched the settled native field, paint and mask payload
hash and expanded position, normal, paint colour and mask weight hashes
in chunk and triangle order. The desktop replay drains each stroke before
injecting the next. The pending-work regression covers superseded batches
and worker failure with overlapping operations.

Keep the worker opt-in. Bust callback p95 fell from 66.7 to 50.1 ms in
both orders. Branch callback p95 fell from 200.0 to 183.4 ms in the first
order and held at 200.0 ms in reverse. Branch frame CPU p95 fell from
17.5–18.2 to 10.8–11.2 ms. Branch first submission p95 rose from
18.3–19.4 to 193.1–199.2 ms, and release drain p95 rose from 191.0–193.8
to 521.9–533.1 ms. Both worker runs needed 910 active callbacks versus
412–414 foreground callbacks.

Gathering and dispatch took about 0.10–0.12 ms per batch. The dominant
worker wait was round-trip overhead of 39–40 ms per bust batch and
100–103 ms per branch batch. The sequential replay spent substantially
more time waiting for mesh publication. Total process RSS peaks increased
by 48–83 MiB across pairs, while the tracked reservation peaked at
4.41 MiB and the largest single returned batch was 0.22 MiB. Preserve the
foreground baseline for Phase 10.6 and evaluate hardware acceleration
against callback pacing, first submission and release drain together.

Full traces are in `work/phase-10.5/desktop-final.json`.

## Reproduction

Start with the original 1 mm trace. In a fresh workspace, generate it with
`node scripts/benchmark-narrow-band-perf.mjs work/narrow-band-perf/cost-aware cost`.
The replay uses the regular editor, resident sparse storage, indexed meshing
and the current default scheduler for both variants. Order is foreground
then worker in pair 1 and worker then foreground in pair 2 for each workload.

```sh
mkdir -p work/phase-10.5
TRACE=work/narrow-band-perf/cost-aware/growth-exact-3-narrow-cap8-1-1.json
CENTRA_INDEX_PROFILE=worker PHASE97_GROWTH=1 node scripts/profile-sparse-readiness.mjs desktop "$TRACE" work/phase-10.5/desktop-final.json
npm test -- background-live-mesh indexed-live-mesh sparse-sdf sparse-move-cut move-worker export
npm run check
BACKGROUND_LIVE_MESH=1 INDEXED_LIVE_MESH=1 node scripts/sparse-persistence-browser-smoke.mjs
INDEXED_LIVE_MESH=1 node scripts/sparse-move-browser-smoke.mjs
```

## Validation

The focused regression checks exact native archives and expanded attributes
through pending save, Undo/Redo, growth, cancellation, project replacement,
paint and mask refresh, picking, the Move and export readiness guards, and
worker failure followed by synchronous progress. Quick checks passed 21
tests and the focused suite passed 96 tests. `npm run check` passed
formatting, lint, strict TypeScript, the production build and all 1,875
tests. Chromium exercised the production worker on a desktop Clay stroke,
selected GLB export, native download, Library save and recovery. The
separate smoke passed ordinary and mirrored worker Move with Undo/Redo
and a v25 round trip, then production Cut All with mixed sources.

## Physical Quest 3

The USB device list was empty. Repeat the pairs on Quest 3 with compositor
logging running before opening the replay. Close other Quest Browser tabs,
wear the headset, establish room tracking and enter Studio. Use 90 Hz and
hold the controllers idle. Validate refresh rate, pose tracking, renderer
settings and exact settled digests for each pair. The automated pairs reuse
one browser session, so the reversed foreground trials may retain an idle
worker from a preceding trial. Record that when comparing process memory.

```sh
CENTRA_INDEX_PROFILE=worker PHASE97_GROWTH=1 node scripts/profile-sparse-readiness.mjs serve "$TRACE" work/phase-10.5/quest.json
# Separate terminals. Start the two captures before launching Quest Browser.
adb reverse tcp:5387 tcp:5387
adb logcat -v epoch -s VrApi > work/phase-10.5/quest-logcat.log
node scripts/research/sample-quest-memory.mjs work/phase-10.5/quest-memory.jsonl 600
adb shell 'am start -a android.intent.action.VIEW -d "http://127.0.0.1:5387/?phase97Replay=1&phase97Auto=1" -p com.oculus.browser'
```

Match replay frame `epochMs` to VrApi samples over the active windows. Compare
application FPS, stale frames, TimeWarp and application GPU timing along with
callback intervals, first submission, release drain, and Browser/GPU memory.
Remove forwarding after playback with `adb reverse --remove tcp:5387`.

Hardware acceleration remains Phase 10.6 work.
