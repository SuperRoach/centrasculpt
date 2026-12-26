import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import test from "node:test";
import { applyTestConcurrency, ciTestGroup } from "../scripts/test-config.mjs";

test("CI isolates the built site checks and the four slowest suites", () => {
  const files = readdirSync("tests")
    .filter((name) => name.endsWith(".test.mjs"))
    .sort();
  const groups = Object.groupBy(files, ciTestGroup);
  assert.deepEqual(groups.pages, ["docs-hosting.test.mjs", "pliant-sharing.test.mjs"]);
  assert.deepEqual(groups.modelling, [
    "assembly.test.mjs",
    "correction-alternatives.test.mjs",
    "intelligent-modelling-stl.test.mjs",
    "intelligent-modelling.test.mjs",
  ]);
});

test("new suites join stable CI ranges even next to explicitly assigned files", () => {
  assert.equal(ciTestGroup("tests/assembly-analysis.test.mjs"), "a-e");
  assert.equal(ciTestGroup("tests/f.test.mjs"), "f-p");
  assert.equal(ciTestGroup("tests/pliant-sharing-extra.test.mjs"), "f-p");
  assert.equal(ciTestGroup("tests/q.test.mjs"), "q-z");
});

test("test runner defaults to bounded concurrency four", () => {
  const configured = process.env.TEST_CONCURRENCY;
  delete process.env.TEST_CONCURRENCY;
  try {
    assert.deepEqual(applyTestConcurrency([], undefined), ["--test-concurrency=4"]);
  } finally {
    if (configured !== undefined) process.env.TEST_CONCURRENCY = configured;
  }
});

test("test runner accepts a positive concurrency override", () => {
  assert.deepEqual(applyTestConcurrency(["--test-timeout=60000"], "2"), [
    "--test-timeout=60000",
    "--test-concurrency=2",
  ]);
});

test("explicit Node concurrency flags take precedence", () => {
  const flags = ["--test-concurrency=3"];
  assert.equal(applyTestConcurrency(flags, "2"), flags);
});

test("invalid environment concurrency fails clearly", () => {
  assert.throws(() => applyTestConcurrency([], "0"), /positive integer/);
  assert.throws(() => applyTestConcurrency([], "fast"), /positive integer/);
});
