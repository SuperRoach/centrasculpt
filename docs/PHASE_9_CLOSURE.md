# Phase 9 closure — Sparse clay by default

29 November 2026, Australia/Melbourne. Baseline
`05728ebaf640e1bef6e90c6bc15355b012a808e3`.

## Production default

The fresh desktop viewport, Project Library on desktop and WebXR, and new
editable clay layers use one storage policy. **Starter sphere** and **Empty
clay volume** create sparse layers. **Starter sphere (dense)** and **Empty
clay volume (dense)** are available in the project form and desktop Layers.
The WebXR Add New Layer action creates an empty sparse 64³ layer. MCP
operates on the open browser project. Its primitive creation remains
analytic, and derived Bake and Merge retain their storage controls and
existing defaults. Desktop Reset Sphere edits the field. WebXR layer-reset
commands restore transforms. The MCP command set has no project creation or
sphere reset command.

The starter sphere retains the original radius, spacing and exact
near-surface samples used for mesh extraction and normals. Sparse starter
and reset fields use the implicit distance beyond a four-sample exterior
band, so their outer faces can grow at the original spacing. Reset keeps
the backend and current lattice, and uses the existing voxel history
transaction. Existing files open with their stored backend. Sparse layer
duplicates and Personal Shape masters copy exact signed pages, including
explicit positive samples and the original lattice. Resolution resampling
also preserves the backend and retains the cubic-lattice requirement.

Dense and analytic projects still write v24. Any project with sparse clay
writes v25, including a new empty project without resident pages. v1–24
readers remain available. Native open, Library, recovery and duplicate
retain independent page records for future OPFS paging. The resident,
transient, undo and geometry budgets continue to apply to publication
and staging.

## Live scheduler

Repeated writes retain the first dirty timestamp per chunk. While editing,
the queue selects chunks nearest the primary or mirrored brush, preferring
published geometry at equal distance. After 50 ms the oldest entry takes
precedence. Released work selects the oldest sparse layer queue and drains it in FIFO
order. The desktop frame loop admits up to 8 ms of cooperative meshing with headroom for the
rest of the frame. The immersive loop admits up to 5.5 ms and accounts for
the session refresh rate. Depth scales each slice to at most 12 chunks.
Fresh queues limit the initial global slice to 2 ms to protect first
submission. One chunk can make progress when the frame budget is spent.
Chunk extraction and renderer submission are indivisible.

The frame loop can resume eligible released work without carrying a
previous-frame drawing flag. XR Clay can start its staged release on the
release callback and keeps its transaction open until the replay and
meshing finish. History, cancellation and deterministic ordered mesh
snapshots use the same field and ownership paths.

## Compact replay

The desktop harness replays 132 edits plus Undo and Redo against the actual
editor frame loop, renderer submission, live undo mesh cache and recovery
scheduler. Two fresh headless Chromium runs per backend alternate order
within each build. Both builds use the same instrumented harness and
1 mm spacing. All runs finish at 109,432 triangles.

First submission starts immediately before the first edit sample.
Release starts immediately before committing the stroke. Undo and Redo
start at command invocation. Both stop at renderer submission, and the
release metric additionally requires an empty queue. Callback intervals
include browser scheduling and rendering. The CPU interval starts before
the replay edit hook and ends after renderer submission. Injected samples
run before the app starts its frame headroom timer. Queue depth
includes the sample immediately before release. Queue age is the maximum
sampled age of still-pending sparse work. It can miss a chunk serviced
between samples.

Each timing cell lists p50 / p95 / p99 in milliseconds, with two runs
pooled per row. Depth and age are observed maxima.

| Build / backend | First submission | Release to empty queue | Frame callback interval | Frame CPU | Max depth | Max age ms |
| --- | --- | --- | --- | --- | ---: | ---: |
| Baseline dense | 16.5 / 30.4 / 34.0 | 15.5 / 28.7 / 32.6 | 66.6 / 66.8 / 83.4 | 16.5 / 30.4 / 34.0 | 36 | — |
| Closure dense | 23.6 / 43.9 / 51.6 | 22.7 / 42.1 / 50.3 | 66.7 / 83.4 / 116.7 | 23.6 / 43.9 / 51.6 | 36 | — |
| Baseline sparse | 10.7 / 14.2 / 22.1 | 227.0 / 381.9 / 415.2 | 50.0 / 66.7 / 66.7 | 4.9 / 11.8 / 14.1 | 20 | 415.9 |
| Closure sparse | 9.4 / 12.1 / 20.5 | 76.4 / 120.4 / 162.4 | 50.0 / 66.7 / 66.8 | 7.5 / 11.2 / 12.8 | 20 | 126.8 |

Sparse release p95 fell 68%. The two sparse trials landed at 124.4 and
119.6 ms after the change, from 388.1 and 352.3 ms. The same actions
took 347 and 348 frame intervals after the change, down from 768 and 761.
The typical frame spent more CPU time draining. First submission and
frame CPU p95 improved, and callback p95 held steady. Dense timing
varied between captures. Dense remesh admission remains synchronous, so
its pre-release depth can be nonzero and queue age is unreported.

The table uses `baseline-measured.json` and the final `repeat-measured.json`.
The first tuning run in `final-measured.json` recorded 125.1 and 125.2 ms
sparse release p95. An intervening run in `closure-measured.json` recorded
1,576.9 and 187.4 ms. The slower trial had 45 callback gaps over 250 ms,
with a 15.2 ms frame CPU p95 and a 583.3 ms callback interval p95. The
final repeat had no gaps over 250 ms. Renderer submission timing is
sensitive to callback pacing on this host.

The [Phase 9.7 report](PHASE_9_7_SPARSE_READINESS.md) recorded desktop sparse
release p95 of 328.3 ms and dense p95 of 28.0 ms using its earlier
start-of-edit clock. Its physical 90 Hz Quest 3 runs recorded sparse p95 of
225/230 ms and dense p95 of 134.9/196.4 ms. Those device measurements
predate the queue changes. The closure replay uses desktop renderer
submission, so physical release, display timing and compositor frame
delivery after this scheduler change remain open.

## Verification

- The focused suite passed 266 tests covering sparse editing, native
  v24/v25 and legacy open, Library and recovery, transactional refusal,
  cancellation, signed growth, WebXR creation, Move, Cut All and MCP.
- The compact tool replay matched exact Float32 fields and ordered position
  and normal buffers at all 12 checkpoints in both backend pairs, including Undo and Redo.
  It covered Clay, Smooth, Inflate, Flatten, Scrape, Pinch and Crease.
- Production Chromium verified a fresh sparse starter, the New Project
  default, explicit dense projects and layers, dense v24 import, GLB export,
  signed sparse v25 import and download, Library save and recovery after
  reload. CSG coverage included sparse Bake, Undo/Redo, analytic Stamp and
  Personal Stamp from a saved sparse master.
- The browser Move fixture exercised the worker with regular and mirrored
  XR pose input and native round-trip. The production mixed Cut All fixture
  reopened four pieces, two per backend. The local browser-approved stdio
  MCP flow verified sparse duplicate, sparse Boolean Bake and Undo.

`npm run check` passed formatting, lint, strict TypeScript, the production
build and all 1,863 tests. Raw logs are under `work/phase-9-close/`.

## Limits and Phase 10

Mirrored Move still requires the reflected influence and travel regions
to clear the plane. Cut All stages eligible visible unlocked sources
atomically, including mixed dense and sparse layers. Large exact stamps
can reach the existing scan, resident or transient safety limits. The
original working-memory savings targets for fully occupied exact masters
remain unmet. Isolated paired device memory coverage remains incomplete.
Both items are explicitly deferred to Phase 10.

Phase 10 also owns indexed live geometry, OPFS paging, hybrid storage and
compression, expanded background meshing and hardware acceleration.
The [Phase 10 roadmap](ROADMAP.md#phase-10--sculpt-storage-and-rendering-performance)
tracks the remaining work.

## Reproduction

```sh
mkdir -p work/phase-9-close
node scripts/profile-sparse-readiness.mjs desktop "" work/phase-9-close/repeat-measured.json
node scripts/benchmark-sparse-integration.mjs compact work/phase-9-close/compact-tools.json --compact-tools
npm run check
node scripts/sparse-persistence-browser-smoke.mjs
node scripts/sparse-csg-browser-smoke.mjs
node scripts/sparse-move-browser-smoke.mjs
AGENT_SMOKE_HOST=127.0.0.1 AGENT_SMOKE_REPORT=work/phase-9-close/mcp npm run test:agent:browser -- --sparse-bake
```

Copy the instrumented replay script to a checkout of the pinned baseline
to collect `baseline-measured.json` with the same timing definitions.
