import assert from "node:assert/strict";
import test from "node:test";
import { SparsePageCache } from "../work/test-build/sparse-page-cache.mjs";
import { SparseSDFVolume, sparsePageId } from "../work/test-build/sparse-sdf.mjs";

const a = sparsePageId(-1, 1, 1);
const b = sparsePageId(1, 1, 1);
const bounds = { min: [0, 8, 8], max: [7, 15, 15] };
const ids = { projectId: "project", layerId: "layer" };

function fixture() {
  const pages = new Map();
  let sequence = 0;
  const backend = {
    read: async (_scope, records) => records.map(({ id }) => pages.get(id).slice()),
    commit: async (_scope, changes) => {
      for (const { id, values } of changes) pages.set(id, values);
      return {
        token: String(++sequence),
        sequence,
        records: [...pages].map(([id, values]) => ({ id, negative: values.some((v) => v < 0) })),
      };
    },
  };
  const volume = new SparseSDFVolume(33, 1, 2, {
    dimensions: [41, 33, 33],
    latticeMin: [-8, 0, 0],
  });
  volume.writeVoxel(volume.index(2, 9, 9), -0);
  volume.writeVoxel(volume.index(17, 9, 9), -0.25);
  return { backend, volume };
}

test("evicted and loading pages refuse synchronous reads and writes, then rehydrate exact bits", async () => {
  const { backend, volume } = fixture();
  const cache = new SparsePageCache(volume, ids, 1, backend);
  await cache.checkpoint(Infinity);
  assert.equal(volume.pageState(a), "evicted");
  const reader = volume.prepareSampleReader();
  for (let count = 0; count < 2; count++) {
    assert.throws(() => volume.readSample(2, 9, 9), /Prefetch/);
    assert.throws(() => reader(2, 9, 9), /Prefetch/);
  }
  assert.throws(() => volume.writeVoxel(volume.index(2, 9, 9), volume.defaultValue), /Prefetch/);
  assert.throws(() => volume.gather(bounds, new Float32Array(512)), /Prefetch/);
  assert.throws(() => [...volume.residentPages()], /complete sparse snapshot/);
  assert.equal(volume.readSample(28, 28, 28), volume.defaultValue);
  assert.throws(() => volume.writeVoxel(volume.index(28, 28, 28), -1), /page budget/);
  const loading = cache.prefetch(bounds, 0);
  assert.equal(volume.pageState(a), "loading");
  assert.throws(() => reader(2, 9, 9), /Prefetch/);
  const release = await loading;
  assert(Object.is(reader(2, 9, 9), -0));
  assert.equal(volume.pageState(b), "evicted");
  assert.equal(volume.allocatedPages, 2);
  release();
  const snap = await cache.snapshot(Infinity);
  assert.equal(snap.pages.size, 2);
  assert(snap.pages.get(a).some((v) => Object.is(v, -0)));
  assert([...volume.surfaceBlocks(16)].length > 0);
  assert.equal(cache.metrics.evictedPages, 1);
});

test("dated save acknowledgment cannot clean a concurrent write or evict a pinned page", async () => {
  const { backend, volume } = fixture();
  const original = backend.commit;
  let finish;
  backend.commit = async (...args) => {
    await new Promise((resolve) => {
      finish = resolve;
    });
    return original(...args);
  };
  const cache = new SparsePageCache(volume, ids, 1, backend);
  const job = cache.checkpoint(Infinity);
  const index = volume.index(2, 9, 9);
  volume.writeVoxel(index, -0.5);
  assert.equal(volume.isPagePinned(a), true);
  finish();
  await job;
  assert.equal(volume.pageState(a), "resident-dirty");
  assert.equal(volume.readVoxel(index), -0.5);
  backend.commit = original;
  const release = await cache.prefetch({ min: [0, 8, 8], max: [23, 15, 15] }, 0);
  await cache.checkpoint(Infinity);
  assert.equal(volume.pageState(a), "resident-clean");
  assert.equal(volume.pageState(b), "resident-clean");
  release();
  cache.trim();
  assert.equal(cache.metrics.evictedPages, 1);
});

test("a failed read restores evicted state and a cancelled load releases its lease", async () => {
  const { backend, volume } = fixture();
  const cache = new SparsePageCache(volume, ids, 1, backend);
  await cache.checkpoint(Infinity);
  const read = backend.read;
  backend.read = async () => {
    throw new Error("Corrupt page");
  };
  await assert.rejects(cache.prefetch(bounds, 0), /Corrupt page/);
  assert.equal(volume.pageState(a), "evicted");
  backend.read = read;
  const controller = new AbortController();
  const loading = cache.prefetch(bounds, 0, controller.signal);
  controller.abort();
  await assert.rejects(loading, { name: "AbortError" });
  assert.equal(volume.isPagePinned(a), false);
  assert.equal(cache.metrics.transientBytes, 0);
});

test("overlapping mesh regions batch exact reads and share an in-flight load", async () => {
  const { backend, volume } = fixture();
  const cache = new SparsePageCache(volume, ids, 0, backend);
  await cache.checkpoint(Infinity);
  assert.equal(cache.metrics.evictedPages, 2);
  const read = backend.read;
  const requests = [];
  backend.read = async (scope, records) => {
    requests.push(records.map(({ id }) => id));
    return read(scope, records);
  };
  const wide = { min: [0, 8, 8], max: [23, 15, 15] };
  const [releaseWide, releaseNarrow] = await Promise.all([
    cache.prefetchRegions([wide, bounds], 0),
    cache.prefetch(bounds, 0),
  ]);
  assert.deepEqual(requests, [[a, b]]);
  assert(Object.is(volume.readSample(2, 9, 9), -0));
  assert.equal(volume.readSample(17, 9, 9), -0.25);
  releaseWide();
  assert.equal(volume.pageState(a), "resident-clean");
  releaseNarrow();
  assert.equal(cache.metrics.evictedPages, 2);
});

test("warm reserve retains only resident pages from the latest footprint", async () => {
  const { backend, volume } = fixture();
  const cache = new SparsePageCache(volume, ids, 0, backend, undefined, 1);
  await cache.checkpoint(Infinity);
  cache.remember(bounds, 0);
  assert.equal(cache.metrics.warmBytes, 0);
  const releaseA = await cache.prefetch(bounds, 0);
  cache.remember(bounds, 0);
  releaseA();
  assert.equal(volume.pageState(a), "resident-clean");
  assert.equal(cache.metrics.warmBytes, 2048);

  const nextBounds = { min: [16, 8, 8], max: [23, 15, 15] };
  const releaseB = await cache.prefetch(nextBounds, 0);
  cache.remember(nextBounds, 0);
  releaseB();
  assert.equal(volume.pageState(a), "evicted");
  assert.equal(volume.pageState(b), "resident-clean");
  assert.equal(cache.metrics.residentBytes, 2048);
});
