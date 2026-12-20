// Compare the same saved 1:1 USB housing without changing the project.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import "./compile-core.mjs";

const { IndependentLayers } = await import("../work/test-build/independent-layers.mjs");
const { ModellingAPI } = await import("../work/test-build/modelling-api.mjs");
const { openSculptProject } = await import("../work/test-build/project.mjs");
const input = "work/phase-15/semantics/USB-housing.form";
if (!existsSync(input)) await import("./example-semantics.mjs");
const project = openSculptProject(Uint8Array.from(await readFile(input)).buffer);
const layers = new IndependentLayers(project);
try {
  const api = new ModellingAPI(layers, () => false);
  const part = (role) =>
    project.layerStack.layers.find((l) => l.assemblyPart?.enclosure?.role === role).id;
  const expectedRevision = api.revision;
  const result = await api.analyse(
    {
      type: "manufacturing",
      id: part("base"),
      otherId: part("lid"),
      screwDiameterMM: 1.8,
      buildAxis: "+Y",
      profiles: ["fdm", "resin"],
    },
    { expectedRevision },
  );
  assert.ok(result.ok, JSON.stringify(result.error));
  assert.equal(api.revision, expectedRevision);
  const report = result.value;
  assert.equal(report.holes.length, 4);
  assert.ok(report.fit.intentionalContact);
  assert.ok(report.differences.some((d) => d.kind === "bridge"));
  assert.ok(report.differences.some((d) => d.kind === "fit"));
  assert.equal(report.differences.filter((d) => d.kind === "screw_fit").length, 4);
  const output = "work/phase-15/manufacturing";
  await mkdir(output, { recursive: true });
  await writeFile(
    `${output}/comparison.json`,
    JSON.stringify({ projectId: project.id, ...report }, null, 2),
  );
  await writeFile(
    `${output}/example-profiles.json`,
    JSON.stringify(
      report.results.map((r) => r.profile),
      null,
      2,
    ),
  );
  for (const difference of report.differences) console.log(difference.message);
} finally {
  layers.dispose();
}
