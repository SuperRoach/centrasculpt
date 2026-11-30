# Phase 10.1 · Experimental sparse page residency

30 November 2026, Australia/Melbourne. The baseline is the Phase 9 closure
working tree over `05728eb`. The opt-in desktop entry is `/paging.html`.
It starts a single editable, signed 193 × 65 × 65 lattice at 1 mm
spacing with five separated Clay regions and two deliberately stored
far-field values. The ordinary editor continues to use the Phase 9
storage policy.

## Reproduce

1. Run `npm run build` and `npm run preview`. Open
   `/paging.html?project=paging-demo&cache=4` on the preview origin. Use a
   fresh `project` ID to start from the original fixture. OPFS is scoped
   to the origin and to both the project and layer IDs.
2. Apply 6 mm dabs at (−70, 5), (70, −5), (0, 5), and (−70, 7) mm.
   Use Undo and Redo. Apply a dab at (35, 5) and request a download while
   the operation is active. The save queues behind the edit.
3. Download the v25 `.form`, export GLB and save to Project Library.
   Use **Checkpoint to browser** to persist the experimental page state.
   Reload the same URL to recover the latest valid checkpoint. The
   **Open regular editor** link leads to the existing Library and native
   import workflow. Reopening starts fresh session history.
4. Append `&memory` for the resident-only path and repeat the same inputs.
   Unsupported OPFS also selects the in-memory path. Portable download,
   export, local editing and Library save are available in this path.

```sh
npm run test:quick
npm test -- sparse-page-cache sparse-sdf sparse-move-cut project-library project-workflow recovery
npm run check
node scripts/sparse-paging-browser-smoke.mjs
node scripts/sparse-persistence-browser-smoke.mjs
node scripts/sparse-csg-browser-smoke.mjs
node scripts/sparse-move-browser-smoke.mjs
```

Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to select an installed browser. The
paging smoke uses a disposable origin and a four-page cache. It changes
browser quota and deliberately damages its own disposable page records.

## Residency and publication

- Implicit, resident-clean, resident-dirty, loading and evicted states are
  explicit. Known nonresident reads and writes throw without a completed
  prefetch. The mesher can discover occupied signed blocks from directory
  metadata even when those blocks are evicted.
- Clay prefetches the constructive dab footprint and the union of the
  potentially invalidated 16-cell chunks and their two-sample extraction
  halos. Initial/recovery mesh extraction prefetches a chunk at a time.
  Undo and Redo lease the retained delta bounds and affected mesh halos.
  Operation leases survive mesh submission or rollback. Retained history
  pins conservatively by bounds. Snapshot and checkpoint capture pin their
  source pages until the copy or storage request settles.
- Least-recently-used eviction applies to clean, unpinned pages with a
  committed record. The configured target applies when those pages are
  available to evict. Edit halos, retained history and dirty pages can
  exceed the target. The existing known-page, history, native and
  geometry admission limits continue to apply. The existing sparse
  reclamation service leaves paged volumes alone.
- The worker uses the native 2,060-byte record representation for a single
  signed address and exact Float32 values. Each staged record is flushed
  via an OPFS synchronous access handle, reopened and validated against
  its address, bounds, padding, occupancy and SHA-256. Reused records are
  validated against the committed manifest. The worker switches one of
  two SHA-256-protected manifest slots through an OPFS writable swap after
  all referenced records pass validation. The other slot remains available.
  A Web Lock serializes writers and a parent token rejects a stale tab.
  A checkpoint acknowledgment cleans only the same page write generation.
- Portable save and Library save gather a bounded, detached snapshot that
  reads evicted records without filling the live cache. GLB export uses
  the settled committed mesh. The regular editor still reads v25, dense
  v24 and older versions. Its IndexedDB recovery continues to use a
  portable snapshot. The experiment uses its own OPFS recovery UI and
  does not put partial archives in the ordinary recovery store.

## Chromium results

Chromium 158.0.8127.18, macOS arm64, Node v26.8.1. Each row
compares one operation against the same browser application with paging
disabled. First visible measures dab invocation, including prefetch, to
WebGL submission of the first affected visible chunk. Release measures
completion of the synchronous dab to submission with an empty mesh queue.
These are single-run observations from the deliberately undersized cache.

| Dab (mm) | OPFS prefetch ms | First visible ms, OPFS / resident | Release ms, OPFS / resident | OPFS hits / misses |
| --- | ---: | ---: | ---: | ---: |
| −70, 5 | 35.3 | 49.3 / 15.8 | 28.4 / 29.1 | 0 / 37 |
| 70, −5 | 39.3 | 48.3 / 15.9 | 23.9 / 30.5 | 0 / 37 |
| 0, 5 | 43.6 | 49.4 / 15.9 | 19.9 / 30.6 | 0 / 45 |
| −70, 7 | 27.7 | 30.8 / 16.0 | 20.6 / 30.4 | 18 / 19 |

Initial settlement left 8,192 resident bytes (4 pages) and 133 evicted
pages. Building the initial mesh made 99 hits and 629 misses, with
334.8 ms cumulative prefetch across the chunk leases. After five edits
and checkpoint 2, 147,456 bytes remained resident and 74 pages were
evicted. The resident-only run held 299,008 field bytes at the matching
edit checkpoint. History accounted for the cache target overrun once
all changed pages had been checkpointed. The OPFS run peaked at
280,576 resident bytes during initial fixture staging and at 299,008
transient payload bytes during detached save. The measured resident-only
run peaked at 299,008 resident bytes and 280,576 transient bytes before
its final save, which also detached all 299,008 field bytes. The OPFS
counters through checkpoint 2 were 189 hits, 861 misses, 935 evictions,
579.7 ms cumulative prefetch and a 43.6 ms maximum lease prefetch.
Tracked transient bytes returned to zero after each completed capture.
These counts cover Float32 payloads in the cache and page I/O or capture.
They exclude directory objects, worker/runtime heap, codec buffers and
GPU memory.

The smoke compared exact logical Float32 page bytes, including signed
zero, with the resident-only baseline at edit, Undo/Redo and cancellation
checkpoints and after reload. It compared ordered live chunk position and
normal SHA-256 digests at the export worker handoff, and compared complete
GLB files byte for byte. It verified a queued portable save and opened
the Library entry in the regular editor. It also cancelled a checkpoint
after observing a new OPFS record, lowered Chromium's origin quota to
reject a checkpoint, and corrupted a record referenced only by the
latest manifest. Reload reopened the expected exact field in each case.
An unavailable Worker exercised the automatic in-memory path.

Quick checks passed 21/21 and the focused suite passed 108/108.
`npm run check` passed formatting, lint, strict TypeScript, the production
build and all 1,866 tests. The production persistence smoke passed dense
creation/reopen, signed sparse Library import/save/download and ordinary
autosave recovery. The production CSG smoke passed sparse analytic and
Personal Stamp, Bake and Undo/Redo. The production Move smoke passed
regular and mirrored Move with the existing worker and mixed Cut All.

## Scope

The entry supports one fixed-lattice layer, constructive Clay dabs,
Undo/Redo, snapshots, portable save, Library save and Fast GLB. A dab that
requires lattice growth refuses before writing. Continuous gestures and
the ordinary editor’s XR, interpolation-based brushes, Mirror, mask/paint
editing, Move, Cut, Stamp, Boolean, multi-layer and resolution changes
remain outside the paged entry. Move, Cut, Stamp and other whole-field
tools remain available through the regular editor after opening the
portable project. Demand-driven project-open validation remains future work. Browser
quota errors preserve the previous checkpoint. Record cleanup after
successful commits is covered in the follow-up below.

The timing measurements cover desktop WebGL submission. CPU process peak,
worker/native heap, GPU usage, display latency and physical headset timing
remain unmeasured. Compression, indexed live geometry and background
meshing are separate handoffs.

## Batched prefetch and sustained replay

Reproduce with the production build and
`node scripts/sparse-paging-browser-smoke.mjs --sustained`. Chromium
158.0.8127.18 replayed 24 dabs across five regions at four, 16 and 48
cache pages and against resident-only storage. The paged paths
checkpointed every four dabs. They matched exact Float32 fields,
ordered position and normal digests, and GLB bytes, and recovered the
expected field after reload.

The cache sends batches of at most 16 records and deduplicates
in-flight reads. The worker validates up to eight in parallel. Initial
and recovery meshing share the union of the exact two-sample halos of
up to four adjacent queue entries. In the repeat of the original
four-page smoke, startup made 282 page misses in 68 requests, compared
with the earlier 629 individual requests. Cumulative startup prefetch
was 51.1 ms compared with 334.8 ms in the earlier run. The original
four dabs took 32.5–33.1 ms to first visible submission, compared with
30.8–49.4 ms in the earlier run. These are two separate browser runs.

| Target | First visible p50 / p95 ms | Release p95 ms | Prefetch p95 ms | Peak / final field KiB | History-pinned at final write KiB | Peak edit/checkpoint transient KiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Resident-only | 15.8 / 17.4 | 53.3 | — | 812 / 812 | 808 | 0 |
| 4 pages | 32.2 / 33.9 | 50.3 | 24.0 | 808 / 808 | 808 | 320 |
| 16 pages | 32.2 / 34.2 | 44.6 | 22.1 | 808 / 808 | 808 | 320 |
| 48 pages | 30.6 / 34.4 | 51.5 | 24.4 | 808 / 808 | 808 | 320 |

The table tracks page payload bytes during edits and checkpoints.
Portable save snapshots are outside those peaks and can detach the
full field. The resident-only path has no page I/O or checkpoint
transient during the timed edits. Once Undo/Redo was cleared by
reload, the four-page run settled at 8 KiB and peaked at 194 KiB of
resident field data while rebuilding the mesh. The sustained edit
trace did not demonstrate a meaningful peak memory saving. History
pinning is the next memory constraint to address.

After successful publication the worker keeps the latest and previous
manifest records. It skips cleanup while another workspace for the
same project and layer holds a reader lease. Reads take a shared
namespace lock, so an active read cannot overlap deletion. Chromium
held a second tab open at generation 1 through generation 4 and
verified its exact archived field. With the extra reader still open,
547 records remained after generation 4. The next successful
checkpoint after closing it reduced that count to 427. All three
cache sizes finished with 506 records (1,042,360 bytes of record
payload), exactly the union of the two committed manifests. Cleanup
runs after successful publication, so a long-lived reader or a full
origin quota can delay reclamation.

## Evicting clean pages between Undo and Redo

The paging workspace keeps the existing packed Float32 before/after
deltas. During a Clay dab it leases the complete brush and mesh
footprint through commit or rollback. During Undo or Redo it prefetches
and leases the action bounds and mesh halos before changing either the
field or the history cursor. Retained entries release their claim on
clean field pages between operations. Dirty pages still require a
successful checkpoint before they can evict. The ordinary editor's
reclamation and history pinning policy continues to apply in its
resident workspace.

Reproduce the compact and wide Chromium traces after `npm run build`.

```sh
node scripts/sparse-paging-browser-smoke.mjs --sustained
node scripts/sparse-paging-browser-smoke.mjs --sustained --wide
```

The compact trace uses 24 dabs across five regions with cache targets
of four, 16 and 48 pages. The wide trace uses 48 dabs across 21 regions
on a 769 × 65 × 65 signed lattice at 1 mm spacing with a 16-page cache.
Both commit every four dabs. The smoke counts misses during Undo/Redo
to confirm that replay reads evicted pages, compares exact fields and
ordered position/normal digests after six Undo and six Redo actions,
compares GLB bytes, and reloads the committed result. The original
interruption, corruption, quota and stale-tab recovery cases remain
part of the smoke.

Chromium 158.0.8127.18 on macOS arm64. The peak columns are observed
application accounting. They include field pages, scratch, retained
and pending history, CPU mesh buffers, and read/checkpoint staging.
The save-inclusive peak also counts the detached portable field and
encoded archive. They exclude worker heaps, codec internals, JS runtime
overhead and GPU allocations. Undo and Redo p95 each cover six actions,
from invocation through settled WebGL submission.

| Fixture and cache | Peak / checkpointed field KiB | Tracked peak MiB | Save-inclusive peak MiB | First visible p95 ms | Release p95 ms | Undo / Redo p95 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Compact resident-only | 812 / 812 | 8.05 | 8.71 | 17.1 | 51.1 | 17.2 / 17.2 |
| Compact, 4 pages | 464 / 8 | 7.65 | 8.20 | 50.4 | 46.6 | 51.0 / 50.6 |
| Compact, 16 pages | 464 / 32 | 7.65 | 8.20 | 50.4 | 52.2 | 50.1 / 50.2 |
| Compact, 48 pages | 464 / 96 | 7.65 | 8.20 | 49.0 | 47.3 | 49.3 / 50.5 |
| Wide resident-only | 2,344 / 2,344 | 20.09 | 24.04 | 17.6 | 97.2 | 17.7 / 17.4 |
| Wide, 16 pages | 1,138 / 32 | 18.09 | 21.92 | 48.7 | 92.7 | 51.3 / 51.0 |

The compact run reduced peak resident field bytes by 43% against
resident-only storage and 43% against the previous 808 KiB paged
replay with retained page pins. The wide run reduced peak field bytes
by 51%, and its save-inclusive tracked peak fell by 2.12 MiB (9%).
Wide history still used 2.87 MiB and the settled CPU mesh used 13.98
MiB in both runs. First-visible and history replay latency increased.
Decreasing the cache below 48 pages in the compact run changed
checkpointed residency more than it changed the observed peak.

## Warm reserve experiment

The paging workspace accepts `&warm=64` to retain up to 64 additional
resident pages from the most recent successful Clay, Undo or Redo
footprint. It chooses the nearest resident pages at the end of the
operation, including mesh halos, and replaces the reserve when the
next operation completes. It never loads pages solely to fill the
reserve. Clean eviction preserves the base LRU target plus the reserve.
The default remains a reserve of zero.

```sh
npm run build
node scripts/sparse-paging-browser-smoke.mjs --sustained --warm --repeat
node scripts/sparse-paging-browser-smoke.mjs --sustained --warm --wide
```

Chromium 158.0.8127.18 compared 16-page LRU, 16-page LRU plus a 64-page
warm reserve, 80-page ordinary LRU, and resident-only storage.
The repeated-region trace moved across a 23 mm span in one region
over 24 dabs. First-visible summaries use the 17 dabs that published
visible geometry. The wide trace used the same 48 dabs across 21
regions as the preceding experiment. Both checkpointed every four
dabs and replayed six Undo and six Redo actions. The browser checks
compared exact fields, ordered mesh positions and normals, GLB bytes
and the recovered checkpoint. The memory peak includes portable save
and uses the application accounting defined above.

| Trace and policy | First visible p50 / p95 ms | Undo / Redo p95 ms | Edit page misses | Checkpointed field KiB | Save-inclusive peak MiB |
| --- | ---: | ---: | ---: | ---: | ---: |
| Repeat, resident | 16.0 / 29.9 | 16.2 / 16.7 | 0 | 370 | 4.14 |
| Repeat, LRU 16 | 32.5 / 48.2 | 33.6 / 33.5 | 1,197 | 32 | 3.98 |
| Repeat, LRU 16 + warm 64 | 16.7 / 48.5 | 32.6 / 32.6 | 145 | 160 | 3.98 |
| Repeat, LRU 80 | 16.3 / 49.2 | 32.3 / 32.8 | 148 | 160 | 3.98 |
| Wide, resident | 15.7 / 17.1 | 16.1 / 16.7 | 0 | 2,344 | 24.04 |
| Wide, LRU 16 | 32.6 / 50.0 | 50.8 / 50.3 | 3,162 | 32 | 21.92 |
| Wide, LRU 16 + warm 64 | 32.9 / 49.1 | 50.5 / 50.2 | 3,162 | 160 | 22.00 |
| Wide, LRU 80 | 32.6 / 49.3 | 51.1 / 50.2 | 3,162 | 160 | 21.92 |

On the repeated-region trace, retaining more pages reduced edit
misses by 88% and nearly halved median first-visible latency, with
little change to the p95 or Undo/Redo latency. Equal-capacity LRU
performed similarly. On the wide trace, the distant edit order
produced identical miss counts for all three paged policies. The warm
reserve consumed an additional 128 KiB after checkpointing and
increased save-inclusive peak by about 0.08 MiB, with no material
interaction-latency change. The measurements are from one replay per
configuration and support leaving the reserve opt-in.

The [Phase 10.2 report](PHASE_10_2_EXACT_MASTERS.md#paging-and-library-handoff)
replays these traces after changes to shared resident page code and documents
the checkpoint binding that protects newer Library saves on reopen.
