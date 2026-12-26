import assert from "node:assert/strict";
import { validateCall } from "../scripts/agent-schemas.mjs";
import { housingRecipe } from "../scripts/fixtures/intelligent-enclosure.mjs";
import { createHeadlessEditor } from "../scripts/headless-enclosure.mjs";
import { AgentProposals, agentExecutor } from "../work/test-build/agent-access.mjs";
import { saveSculptProject } from "../work/test-build/project.mjs";

export function setup(t, extra = {}) {
  const { layers, api } = createHeadlessEditor();
  t.after(() => layers.dispose());
  const board = {
    id: "board",
    preset: "pi4",
    positionMm: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: 1,
    visible: true,
    opacity: 1,
    ...extra,
  };
  layers.replaceComponentReferences([board]);
  const opts = (options) => ({ expectedRevision: api.revision, ...options });
  const snapshot = () =>
    saveSculptProject(
      layers.project,
      layers.display.snapshot(layers.project.id, layers.project.layerStack.layers),
    );
  const grants = { editing: true, review: true };
  const proposals = new AgentProposals();
  const execute = agentExecutor(
    layers,
    () => grants.editing,
    () => false,
    () => {},
    proposals,
    undefined,
    () => grants.review,
  );
  const call = (name, args) =>
    execute(
      { ...validateCall({ name, args }), id: "test", deadline: Date.now() + 30000 },
      new AbortController().signal,
    );
  return {
    layers,
    api,
    opts,
    board,
    recipe: housingRecipe(board.id),
    snapshot,
    grants,
    proposals,
    call,
  };
}
export function value(result) {
  assert.equal(result.ok, true, JSON.stringify(result.error));
  return result.value;
}
export function close(a, b, epsilon = 1e-6) {
  assert.ok(Math.abs(a - b) < epsilon, `${a} does not match ${b}`);
}

export async function constrainedFixture(t) {
  const fixture = setup(t);
  const { api, recipe, opts } = fixture;
  const built = value(await api.design(recipe, opts()));
  const { base, lid } = built.partIds;
  const lock = {
    type: "constrain-component",
    componentId: recipe.componentId,
    baseId: base,
    lidId: lid,
    constraints: { centreXZ: true, gapMm: 5, minWallMm: 2.5 },
  };
  return { ...fixture, built, base, lid, lock };
}

export async function correctionFixture(t) {
  const fixture = await constrainedFixture(t);
  const { api, opts, lock, base, lid } = fixture;
  value(await api.design(lock, opts()));
  const input = {
    baseId: base,
    lidId: lid,
    componentId: "board",
    featureId: "usb3",
    screwDiameterMM: 1.8,
    clearanceMM: 0.2,
    minPostWallMM: 1.5,
    minWallMM: 2.5,
  };
  return { ...fixture, input };
}
