import { basename } from "node:path";

// Start the four longest suites together, one per worker on a dedicated runner.
const modellingSuites = new Set([
  "assembly",
  "correction-alternatives",
  "intelligent-modelling",
  "intelligent-modelling-stl",
]);

export function ciTestGroup(file) {
  const name = basename(file, ".test.mjs");
  if (name === "docs-hosting" || name === "pliant-sharing") return "pages";
  if (modellingSuites.has(name)) return "modelling";
  // Stable ranges keep new files covered without reshuffling unrelated suites.
  if (name < "f") return "a-e";
  if (name < "q") return "f-p";
  return "q-z";
}

export function applyTestConcurrency(flags, configured = process.env.TEST_CONCURRENCY) {
  const isSet = (flag) => flag === "--test-concurrency" || flag.startsWith("--test-concurrency=");
  if (flags.some(isSet)) return flags;

  const concurrency = configured === undefined ? 4 : Number(configured);
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new Error("TEST_CONCURRENCY must be a positive integer.");
  }
  return [...flags, `--test-concurrency=${concurrency}`];
}
