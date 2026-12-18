// Isolated files, real High STL pipeline, one fresh process per timed export.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { loadavg } from "node:os";
import "./compile-core.mjs";

const args = process.argv.slice(2),
  repeats = Number(args[0] ?? 3),
  toleranceMM = Number(args[1] ?? 0.025);
assert(Number.isInteger(repeats) && repeats > 0 && repeats <= 20);
assert([0.01, 0.025, 0.05, 0.1].includes(toleranceMM));
const fixtures = args.slice(2);
if (!fixtures.length) fixtures.push("clay", "curved-192", "relief-144");
assert(
  fixtures.every((n) =>
    ["grips", "relief-144", "clay", "curved-192", "box", "sphere", "boolean-array"].includes(n),
  ),
);
const root = "work/export-performance/curves";
await mkdir(root, { recursive: true });
const dir = await mkdtemp(root + "/paired-");
console.log(dir);
const rows = [];
function run(args) {
  const r = spawnSync(process.execPath, args, {
    encoding: "utf8",
    timeout: 600000,
    maxBuffer: 16 * 1024 ** 2,
  });
  assert.equal(r.status, 0, r.stderr || r.stdout || String(r.error));
  return JSON.parse(r.stdout);
}
for (let repeat = 0; repeat < repeats; repeat++)
  for (const name of fixtures) {
    const order = repeat % 2 ? ["detail", "normal"] : ["normal", "detail"];
    for (const mode of order) {
      const output = dir + "/" + name + "-" + mode + "-" + repeat;
      await mkdir(output);
      const config = {
        name,
        repeat,
        mode,
        output,
        load: loadavg(),
        resolution: 192,
        quality: "high",
        format: "stl",
        budgetMiB: 768,
        ...(name === "grips" && { native: "work/phase-11-10/grips.form", isolateBase: true }),
        ...(mode === "detail" && { curvedReduction: { method: "detail", toleranceMM } }),
      };
      const row = run([
          "--expose-gc",
          "scripts/benchmark-export-diagnose.mjs",
          "--child",
          JSON.stringify(config),
        ]),
        q = row.qualities[0];
      assert(row.preserved && !row.refused && q && !q.refused && !q.blocked, JSON.stringify(row));
      const first = rows.find((r) => r.name === name && r.mode === mode);
      if (first) assert.equal(q.sha256, first.qualities[0].sha256);
      rows.push(row);
      await writeFile(dir + "/rows.json", JSON.stringify(rows, null, 2));
      console.log(
        name,
        repeat,
        mode,
        Math.round(row.pipelineWallMs),
        q.report.triangles,
        q.report.curvedReduction?.status ?? "",
      );
    }
    const normal = rows.find((r) => r.repeat === repeat && r.name === name && r.mode === "normal");
    const detail = rows.find((r) => r.repeat === repeat && r.name === name && r.mode === "detail");
    for (const k of [
      "resolution",
      "mmPerUnit",
      "preparedTriangles",
      "budgetMiB",
      "availableBytes",
      "nativeSha256",
      "encodedDimensions",
    ])
      assert.deepEqual(normal[k], detail[k]);
    for (const k of ["samples", "step", "triangles"])
      assert.equal(normal.preparation.evaluation[k], detail.preparation.evaluation[k]);
    const a = normal.qualities[0],
      b = detail.qualities[0],
      report = b.report.curvedReduction;
    assert.equal(report.inputTriangles, a.report.triangles);
    assert.equal(report.outputTriangles, b.report.triangles);
    if (report.status === "kept-original") assert.equal(a.sha256, b.sha256);
    else assert(b.report.triangles < a.report.triangles);
  }
for (const name of fixtures) {
  const file = (mode) => dir + "/" + name + "-" + mode + "-0/" + name + "-192-high.stl";
  const check = run([
    "scripts/compare-export-topology.mjs",
    file("normal"),
    file("detail"),
    "--curved-mm",
    String(toleranceMM),
    name,
  ]);
  await writeFile(dir + "/" + name + ".json", JSON.stringify(check, null, 2));
  console.log(name, "independent checks passed, extra view", check.holdout);
}
