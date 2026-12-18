// Pass a pair of JSON files from the native, sparse or Boolean benchmark.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const files = process.argv.slice(2);
assert.equal(files.length, 2, "Supply baseline.json candidate.json");
const [base, next] = files.map((f) => JSON.parse(readFileSync(f, "utf8")));
for (const k of ["cpu", "node", "arch", "platform", "repeats", "warmups", "scope"]) {
  if (base[k] !== next[k]) console.warn("Different", k, base[k], next[k]);
}
const rows = [];
function compare(test, metric, a, b) {
  assert(Number.isFinite(a) && Number.isFinite(b), test + " " + metric);
  rows.push({
    test,
    metric,
    before: a.toFixed(2),
    after: b.toFixed(2),
    change: a ? ((b / a - 1) * 100).toFixed(1) + "%" : "—",
  });
}
const median = (values) => {
  const sorted = values.sort((a, b) => a - b);
  return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
};
function pair(key, visit) {
  const a = base.rows ?? base.results,
    b = next.rows ?? next.results;
  assert(a.length > 0);
  const byKey = new Map(b.map((r) => [key(r), r]));
  assert.equal(byKey.size, b.length);
  for (const r of a) {
    const id = key(r),
      candidate = byKey.get(id);
    assert(candidate, "Missing fixture " + id);
    visit(id, r, candidate);
    byKey.delete(id);
  }
  assert.equal(byKey.size, 0);
}
if (base.rows) {
  pair(
    (r) => r.fixture,
    (id, a, b) => {
      // Generated starter projects have fresh IDs on each run.
      assert.equal(a.bytes, b.bytes, id + " native size");
      if (!/^Starter (64|128)$/.test(id)) {
        assert.match(a.digest, /^[0-9a-f]{64}$/, id + " missing digest");
        assert.equal(a.digest, b.digest, id);
      }
      for (const m of ["capture", "encode", "decode", "mesh"])
        for (const percentile of ["p50", "p95", "p99"])
          compare(id, m + " " + percentile, a[m][percentile], b[m][percentile]);
    },
  );
} else if (base.results[0].editMs) {
  pair(
    (r) => [r.kind, r.span, r.spacingMm].join("/"),
    (id, a, b) => {
      for (const k of ["mesh", "topology", "completed", "planned", "dimensions", "origin"])
        assert.deepEqual(a[k], b[k], id + " " + k);
      for (const [i, p] of [50, 95, 99].entries())
        compare(id, "edit p" + p, a.editMs[i], b.editMs[i]);
    },
  );
} else {
  const groups = new Map();
  pair(
    (r) => [r.fixture, r.edit, r.run].join("/"),
    (id, a, b) => {
      for (const k of ["field", "mesh", "colour"]) {
        assert.match(a[k], /^[0-9a-f]{64}$/, id + " missing " + k);
        assert.equal(a[k], b[k], id + " " + k);
      }
      assert.equal(a.passes.length, b.passes.length, id + " pass count");
      assert.equal(a.sourceCount, b.sourceCount, id + " source count");
      if (a.run < 0) return;
      const key = a.fixture + "/" + a.edit;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push([a, b]);
    },
  );
  for (const [id, pairs] of groups) {
    for (const i of pairs.some((pair) => pair.some((r) => r.passes.length > 1)) ? [0, -1] : [-1]) {
      const time = (index) => median(pairs.map((pair) => pair[index].passes.at(i).timeToPublishMs));
      compare(id, i === 0 ? "first p50" : "settled p50", time(0), time(1));
    }
  }
}
console.table(rows);
