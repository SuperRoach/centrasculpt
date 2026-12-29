import assert from "node:assert/strict";
import test from "node:test";
import { SculptHistory } from "../work/test-build/history.mjs";
import { SparseSDFVolume } from "../work/test-build/sparse-sdf.mjs";

test("Clay rows match scalar history across clipped pages, refusal and overlapping writes", () => {
  // X spans -5..17. Y and Z each cross a page boundary between the two rows.
  const layout = { latticeMin: [-5, -11, -3], dimensions: [23, 17, 10] };
  const bounds = { min: [0, 2, 2], max: [22, 3, 3] };
  const make = () => new SparseSDFVolume(3, 1, undefined, layout);
  const source = make(),
    target = make(),
    scalar = new SculptHistory(source),
    bulk = new SculptHistory(target);
  scalar.begin();
  bulk.begin();
  const samples = [];
  for (let z = 2; z <= 3; z++)
    for (let y = 2; y <= 3; y++)
      for (let x = 0; x < 23; x++) {
        const offset = ((x - 5) & 7) + 8 * ((y - 11) & 7) + 64 * ((z - 3) & 7);
        samples.push({ index: source.index(x, y, z), offset, x });
      }
  const read = (volume) => samples.map(({ index }) => volume.readVoxel(index));
  const initial = read(source);

  function dab(value, expectedNew) {
    const scratch = Float32Array.from(samples, ({ x }) => value(x));
    const expected = [],
      actual = [];
    const rows = bulk.clayRows((...change) => actual.push(change));
    let additional = 0;
    for (const [at, { index }] of samples.entries()) {
      if (scratch[at] === Infinity) continue;
      if (!scalar.hasPendingSample(index)) additional++;
      expected.push([index, source.readVoxel(index), scratch[at]]);
    }
    assert.equal(additional, expectedNew);
    scalar.reservePendingSamples(additional);
    const budget = scalar.pendingMemoryEstimate,
      before = bulk.pendingMemoryEstimate;
    assert.equal(rows.probeClay(bounds, scratch), additional);
    assert.throws(() => bulk.reservePendingSamples(additional, budget - 1), /memory safety limit/);
    assert.equal(bulk.pendingMemoryEstimate, before);
    assert.equal(rows.probeClay(bounds, scratch), additional);
    bulk.reservePendingSamples(additional, budget);

    for (const [index, old, next] of expected) {
      scalar.record(index, old, next);
      source.writeVoxel(index, next);
    }
    for (let at = 0; at < samples.length; ) {
      if (scratch[at] === Infinity) {
        at++;
        continue;
      }
      const { index, offset, x } = samples[at];
      const count = Math.min(8 - (offset & 7), 23 - x);
      const page = new Float32Array(512);
      for (let i = 0; i < count; i++) page[offset + i] = target.readVoxel(index + i);
      rows.recordClayRow(index, page, offset, scratch, at, count);
      for (let i = 0; i < count; i++)
        if (scratch[at + i] !== Infinity) target.writeVoxel(index + i, scratch[at + i]);
      at += count;
    }
    assert.deepEqual(actual, expected);
    assert.equal(bulk.pagePinRevision, scalar.pagePinRevision);
    assert.equal(bulk.pendingMemoryEstimate, budget);
    assert.deepEqual(read(target), read(source));
  }

  dab((x) => (x === 6 || x > 20 ? Infinity : x === 0 ? -0 : -0.25), 80);
  // Fill the holes, touch a new page and restore x=9 to the original value.
  dab((x) => (x < 4 || x === 11 ? Infinity : x === 9 ? source.defaultValue : 0.5), 12);
  const edited = read(source);
  assert(scalar.commit() && bulk.commit());
  assert.equal(bulk.nextUndo.changedVoxels, 88);
  assert.equal(bulk.memoryBytes, scalar.memoryBytes);
  assert(bulk.memoryBytes < 88 * 12);
  for (const action of ["undo", "redo"]) {
    const replay = (history) => {
      const changes = [];
      const region = history[action]((...change) => changes.push(change));
      return { region, changes };
    };
    assert.deepEqual(replay(bulk), replay(scalar));
    assert.deepEqual(read(target), action === "undo" ? initial : edited);
  }
});
