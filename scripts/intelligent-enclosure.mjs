// Reproduce a solved, editable housing and measurements of its reopened sources.
// Run from the repository root with node scripts/intelligent-enclosure.mjs.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { housingRecipe } from "./fixtures/intelligent-enclosure.mjs";
import { createHeadlessEditor } from "./headless-enclosure.mjs";

const { saveSculptProject, openSculptProject } = await import("../work/test-build/project.mjs");
const { IndependentLayers } = await import("../work/test-build/independent-layers.mjs");
const { ModellingAPI } = await import("../work/test-build/modelling-api.mjs");
async function value(request) {
  const result = await request;
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

const componentId = "pi4-board";
const { layers, api } = createHeadlessEditor();
const output = "work/phase-15/constrained-USB-housing";
const recipe = housingRecipe(componentId);
try {
  const seed = layers.project.activeLayerId;
  layers.replaceComponentReferences([
    {
      id: componentId,
      preset: "pi4",
      positionMm: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: 1,
      visible: true,
      opacity: 1,
    },
  ]);
  const { partIds } = await value(api.design(recipe, { expectedRevision: api.revision }));
  const { base: baseId, lid: lidId } = partIds;
  const lock = {
    type: "constrain-component",
    componentId,
    baseId,
    lidId,
    constraints: { centreXZ: true, gapMm: 5, minWallMm: 2.5 },
  };
  const preview = await value(api.design(lock, { expectedRevision: api.revision, dryRun: true }));
  const built = await value(api.design(lock, { expectedRevision: api.revision }));
  assert.deepEqual(preview.constraintReport, built.constraintReport);
  layers.deleteObject(seed);
  layers.select(baseId);
  layers.project.name = "Constrained USB housing";
  const archive = saveSculptProject(
    layers.project,
    layers.display.snapshot(layers.project.id, layers.project.layerStack.layers),
  );
  const reopened = new IndependentLayers(openSculptProject(archive));
  try {
    const inspect = new ModellingAPI(reopened, () => false);
    const read = (request) =>
      value(inspect.analyse(request, { expectedRevision: inspect.revision }));
    const state = inspect.enclosure.inspect(baseId, lidId);
    assert.deepEqual(state.features, built.features);
    assert.equal(state.constraints.componentId, componentId);
    const lid = await read({
      type: "spatial.precision",
      id: baseId,
      otherId: lidId,
      scope: { kind: "lid" },
      clearanceMM: 0.3,
      crossCheckSTL: true,
    });
    const feature = (index, crossCheckSTL) =>
      read({
        type: "spatial.precision",
        id: baseId,
        scope: { kind: "feature", sourceId: state.features[index].sourceIds[0] },
        toleranceMM: 0.001,
        crossCheckSTL,
      });
    const bore = await feature(0, true);
    const port = await feature(1, false);
    const access = {
      type: "assembly",
      baseId,
      lidId,
      componentId,
      featureId: "usb3",
      clearanceMM: 0.2,
      screwDiameterMM: 1.8,
      screwdriverDiameterMM: 4,
      plugWidthMM: 10,
      plugHeightMM: 8,
      plugDepthMM: 20,
      cableDiameterMM: 4,
    };
    const assembly = await read(access);
    await mkdir("work/phase-15", { recursive: true });
    await writeFile(`${output}.form`, new Uint8Array(archive));
    await writeFile(
      `${output}.json`,
      JSON.stringify(
        {
          recipe,
          lock,
          partIds,
          solved: built.constraintReport,
          lid,
          bore,
          port,
          access,
          assembly,
        },
        null,
        2,
      ),
    );
    console.log({
      output,
      layers: reopened.project.layerStack.layers.length,
      lidGapMM: lid.minimumClearanceMM,
      rimContact: lid.intentionalContact,
      firstBoreSTLMM: bore.measurements.map((r) => r.meshMM),
      portMM: port.measurements.map((r) => r.valueMM),
      issues: assembly.checks
        .filter((c) => c.status !== "clear")
        .map((c) => [c.kind, c.status, c.minimumSampledClearanceMM]),
    });
  } finally {
    reopened.dispose();
  }
} finally {
  layers.dispose();
}
