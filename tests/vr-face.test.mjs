import assert from "node:assert/strict";
import test from "node:test";
import { compareFaces } from "../scripts/fixtures/vr-face.mjs";

test("facial replay accounts for every press and changed sample and compares Undo/Redo across both experiments", async () => {
  const rows = [];
  const before = globalThis.location;
  await compareFaces(
    (_, run) => run(() => {}),
    (row) => rows.push(row),
    1,
    [64],
  );
  assert.equal(globalThis.location, before);
  assert.deepEqual(
    rows.map((r) => r.variant),
    ["baseline", "indexedLiveMesh", "baseline", "localClayMesh"],
  );
  for (const row of rows) {
    assert.equal(row.offered, 24);
    assert.equal(row.missed, 0);
    assert.equal(row.commits, row.offered);
    assert.equal(row.releaseToReady.count, row.offered);
    assert.equal(row.triggerToNear.count, row.offered);
    assert.equal(row.covered, 174);
    assert.equal(row.continuous.count, row.covered - row.offered);
    assert.notDeepEqual(row.final, row.undo);
    assert.deepEqual(row.final, rows[0].final);
    assert.deepEqual(row.undo, rows[0].undo);
  }
  assert(rows.at(-1).cache.reused > 0);
});
