import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

function comparison(t, before, after) {
  const directory = mkdtempSync(join(tmpdir(), "studio-comparison-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const reports = [before, after].map((report, i) => {
    const path = join(directory, i + ".json");
    writeFileSync(path, JSON.stringify(report));
    return path;
  });
  return spawnSync(process.execPath, ["scripts/compare-studio.mjs", ...reports], {
    encoding: "utf8",
  });
}

test("native comparisons show tails and refuse missing project hashes or changed size", (t) => {
  const time = { p50: 1, p95: 3, p99: 4 };
  const fixture = {
    fixture: "housing.form",
    bytes: 123,
    digest: "f".repeat(64),
    capture: time,
    encode: time,
    decode: time,
    mesh: time,
  };
  const before = { rows: [fixture] };
  const result = comparison(t, before, { rows: [{ ...fixture, mesh: { ...time, p99: 8 } }] });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /mesh p99.*100.0%/);
  const missing = { rows: [{ ...fixture, digest: undefined }] };
  assert.match(comparison(t, missing, missing).stderr, /missing digest/);
  assert.match(comparison(t, before, { rows: [{ ...fixture, bytes: 124 }] }).stderr, /native size/);
});

test("Boolean comparisons reject dropped drafts and missing colour evidence", (t) => {
  const hash = "a".repeat(64);
  const pass = { timeToPublishMs: 5 };
  const row = {
    fixture: "case",
    edit: 0,
    run: 0,
    sourceCount: 22,
    field: hash,
    mesh: hash,
    colour: hash,
    passes: [pass, pass],
  };
  assert.match(
    comparison(t, { results: [row] }, { results: [{ ...row, passes: [pass] }] }).stderr,
    /pass count/,
  );
  const missing = { results: [{ ...row, colour: undefined }] };
  assert.match(comparison(t, missing, missing).stderr, /missing colour/);
});
