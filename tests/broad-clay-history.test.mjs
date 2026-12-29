import assert from "node:assert/strict";
import test from "node:test";
import { SculptHistory } from "../work/test-build/history.mjs";
import { MAX_SPARSE_AXIS, SparseSDFVolume } from "../work/test-build/sparse-sdf.mjs";
import { SparseStrokeHistory } from "../work/test-build/sparse-stroke-history.mjs";

// A three-sample initial grid leaves the widest possible range for signed
// growth. Only the pages containing the test points are materialized.
const width = MAX_SPARSE_AXIS;
const last = width - 1;
const low = 3 - width;

for (const origin of [low, 0]) {
  const layout = { dimensions: [width, width, width], latticeMin: [origin, origin, origin] };

  test(`sparse history preserves reservation order and face filtering at origin ${origin}`, () => {
    const volume = new SparseSDFVolume(3, 1, undefined, layout);
    const history = new SparseStrokeHistory(volume);
    const points = [];
    for (const z of [last, 0])
      for (const y of [0, last]) for (const x of [last, 0]) points.push([x, y, z]);
    const ids = points.map((p) => volume.index(...p));
    const budget = ids.length * (1024 * 4 + 384 + 12);
    for (const id of ids) assert.equal(history.probe(id), false);
    assert.throws(() => history.reserve(ids.length, budget - 1), /memory safety limit/);
    assert.equal(history.bytes, 0);
    for (const id of ids) assert.equal(history.probe(id), false);
    history.reserve(ids.length, budget);
    // Publish in reverse order. Compaction still visits pages in reservation order.
    for (let i = ids.length - 1; i >= 0; i--) history.record(ids[i], -i, i, budget);
    assert.equal(history.bytes, budget);
    const edit = history.compact();
    assert.deepEqual([...edit.indices], ids);
    assert.deepEqual(
      [...edit.before],
      ids.map((_, i) => -i),
    );
    assert.deepEqual(
      [...edit.after],
      ids.map((_, i) => i),
    );
    const highFace = [];
    history.forEach(
      (_id, _before, _after, x, y, z) => {
        highFace.push([x, y, z]);
      },
      [[], [], [(last + origin) >> 3]],
    );
    assert.deepEqual(
      highFace,
      points.filter((p) => p[2] === last),
    );
  });

  test(`in-flight history survives growth to origin ${origin} and a clipped row end`, () => {
    const initial = new SparseSDFVolume(3, 1);
    const history = new SculptHistory(initial);
    const old = initial.index(1, 1, 1);
    history.begin();
    history.record(old, initial.defaultValue, -1);
    initial.writeVoxel(old, -1);
    assert(history.hasPendingSample(old));

    const volume = initial.copyForGrowth(layout);
    history.prepareVolumeRebind(volume, true)();
    volume.finishGrowth();
    const centre = volume.index(1 - origin, 1 - origin, 1 - origin);
    const end = volume.index(last, last - 1, last);
    // The old linear address now refers to another point. Adjacent linear
    // addresses across a row end also require different history pages.
    const ids = [old, end, end + 1, centre];
    assert.deepEqual(
      ids.map((i) => history.hasPendingSample(i)),
      [false, false, false, true],
    );
    history.reservePendingSamples(3);
    const values = [0.5, -0, 0.25, -2];
    for (const [i, id] of ids.entries()) {
      history.record(id, volume.readVoxel(id), values[i]);
      volume.writeVoxel(id, values[i]);
    }
    assert(history.commit());
    assert.equal(history.nextUndo.changedVoxels, ids.length);
    assert.equal(history.memoryBytes, ids.length * 12);
    const read = () => ids.map((i) => volume.readVoxel(i));
    assert(history.undo());
    assert.deepEqual(
      read(),
      ids.map(() => initial.defaultValue),
    );
    assert(history.redo());
    assert.deepEqual(read(), values);
  });
}

test("compaction bridges consecutive signed pages, retaining gaps and both signs of zero", () => {
  const v = new SparseSDFVolume(33, 1, undefined, {
    dimensions: [37, 38, 39],
    latticeMin: [-3, -5, -6],
  });
  const h = new SparseStrokeHistory(v);
  const start = v.index(0, 4, 5);
  const before = [],
    after = [];
  for (let x = 0; x < 37; x++) {
    const a = x === 3 ? 0 : x + 1;
    const b = x === 3 ? -0 : -a;
    h.record(start + x, a, b, Infinity);
    if ([0, 9, 36].includes(x)) h.record(start + x, b, a, Infinity);
    else {
      before.push(a);
      after.push(b);
    }
  }
  const packed = h.compact();
  assert.deepEqual([...packed.indices], [start + 1, start + 10]);
  assert.deepEqual([...packed.ends], [8, 34]);
  assert.deepEqual([...packed.before], before);
  assert.deepEqual([...packed.after], after);
  assert.deepEqual(packed.bounds, { min: [1, 4, 5], max: [35, 4, 5] });
  assert.deepEqual(h.compact(), packed);
});

test("compaction splits adjacent row addresses and drops changes restored before release", () => {
  const v = new SparseSDFVolume(7, 1, undefined, {
    dimensions: [8, 10, 10],
    latticeMin: [0, -3, -3],
  });
  const h = new SparseStrokeHistory(v);
  const start = v.index(5, 0, 1);
  for (let i = 5; i >= 0; i--) h.record(start + i, 1, -1, Infinity);
  const packed = h.compact();
  assert.deepEqual([...packed.indices], [start, start + 3]);
  assert.deepEqual([...packed.ends], [3, 6]);
  assert.deepEqual(packed.bounds, { min: [0, 0, 1], max: [7, 1, 1] });
  // At exactly two values per run, flat indices are as small as run encoding.
  for (const i of [0, 5]) h.record(start + i, -1, 1, Infinity);
  const flat = h.compact();
  assert.equal(flat.ends, undefined);
  assert.deepEqual([...flat.indices], [start + 1, start + 2, start + 3, start + 4]);
  assert.deepEqual(flat.bounds, { min: [0, 0, 1], max: [7, 1, 1] });
  for (let i = 1; i < 5; i++) h.record(start + i, -1, 1, Infinity);
  assert.equal(h.compact(), undefined);
});

test("Clay probe skips whole untouched rows and clips the final scratch span", () => {
  const v = new SparseSDFVolume(7, 1, undefined, {
    dimensions: [40, 16, 12],
    latticeMin: [-13, -4, -2],
  });
  const h = new SparseStrokeHistory(v);
  const bounds = { min: [1, 3, 1], max: [33, 5, 2] };
  // Stale values beyond the active scratch region must never enter history.
  const scratch = new Float32Array(33 * 6 + 8);
  scratch.fill(Infinity, 0, 33 * 6);
  for (const i of [32, 99, 197]) scratch[i] = -1;
  assert.equal(h.probeClay(bounds, scratch), 3);
  h.reserve(3, Infinity);
  for (const [x, y, z] of [
    [33, 3, 1],
    [1, 3, 2],
    [33, 5, 2],
  ])
    h.record(v.index(x, y, z), 1, -1, Infinity);
  assert.equal(h.probeClay(bounds, scratch), 0);
  scratch[31] = scratch[100] = 0;
  assert.equal(h.probeClay(bounds, scratch), 2);
});

test("a broad reservation isolates page contents across allocation blocks and retries", () => {
  const v = new SparseSDFVolume(7, 1, undefined, {
    dimensions: [135, 65, 10],
    latticeMin: [-5, -3, -1],
  });
  const h = new SparseStrokeHistory(v);
  // Touch offset zero on each of 128 pages, then a clipped signed page.
  const ids = [];
  for (let y = 3; y < 65; y += 8) for (let x = 5; x < 133; x += 8) ids.push(v.index(x, y, 1));
  ids.push(v.index(0, 3, 1));
  assert.equal(ids.length, 129);
  const budget = ids.length * (1024 * 4 + 384 + 12);
  for (const index of ids) assert(!h.probe(index));
  assert.throws(
    () => h.reserve(ids.length, budget - 1, () => assert.fail("evicted before admission")),
    /memory safety limit/,
  );
  assert.equal(h.bytes, 0);
  for (const index of ids) assert(!h.probe(index));
  const charges = [];
  h.reserve(ids.length, budget, (bytes) => charges.push([bytes, h.bytes]));
  assert.deepEqual(charges, [[budget, 0]]);
  for (const [i, id] of ids.entries()) h.record(id, -i, i, budget);
  assert.equal(h.bytes, budget);
  const packed = h.compact();
  assert.deepEqual([...packed.indices], ids);
  assert.deepEqual(
    [...packed.before],
    ids.map((_, i) => -i),
  );
  assert.deepEqual(
    [...packed.after],
    ids.map((_, i) => i),
  );
});

test("a bulk row at the same local index addresses new pages after signed growth", () => {
  const source = new SparseSDFVolume(17, 1),
    h = new SparseStrokeHistory(source);
  const index = source.index(3, 4, 3);
  const record = (before, after) => {
    assert(!h.probe(index));
    h.reserve(1, Infinity);
    const page = new Float32Array(512).fill(before);
    assert.equal(
      h.recordClayRow(index, page, 3 + 4 * 8 + 3 * 64, Float32Array.of(after), 0, 1, () => {}),
      1,
    );
  };
  record(1, -1);
  // Moving the low Z face preserves the linear row address, but changes
  // the corresponding signed page key. Reusing the old key would alias edits.
  const grown = source.copyForGrowth({ latticeMin: [0, 0, -8], dimensions: [17, 17, 25] });
  grown.finishGrowth();
  h.bind(grown);
  record(2, -2);
  const values = h.compact();
  assert.deepEqual([...values.indices], [grown.index(3, 4, 11), index]);
  assert.deepEqual([...values.before], [1, 2]);
  assert.deepEqual([...values.after], [-1, -2]);
});
