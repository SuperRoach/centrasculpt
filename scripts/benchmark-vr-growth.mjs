// Stress a radius 0.5 freehand stroke that crosses the high X face with
// retained changes, a large open stroke and live mask/paint history.
import "./compile-core.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";

const { newClayVolume } = await import("../work/test-build/clay-volume.mjs");
const { createBaseProject } = await import("../work/test-build/layers.mjs");
const referenceBuild = process.env.SCULPT_BASE || "work/phase-11-9/base";
const paired = !!process.env.SCULPT_BASE || process.argv.includes("--capacity");
async function load(path) {
  return {
    ...(await import(path + "/independent-layers.mjs")),
    ...(await import(path + "/project.mjs")),
  };
}
const current = await load("../work/test-build");
const baseline = paired ? await load("../" + referenceBuild) : current;
const settings = {
  mode: "add",
  radius: 0.5,
  strength: 0.8,
  hardness: 0.6,
  camera: { position: [2, 2, 3], target: [0, 0, 0] },
};
const archive = current.saveSculptProject(createBaseProject(newClayVolume(128), settings));
const rows = [];
function trial(candidate, channels, pair) {
  const { IndependentLayers, openSculptProject, saveSculptProject } = candidate
    ? current
    : baseline;
  const fast = paired || candidate;
  globalThis.location = { search: "?localClayMesh=1&indexedLiveMesh=1&fastGrowth=" + Number(fast) };
  const layers = new IndependentLayers(openSculptProject(archive));
  try {
    const rt = layers.active;
    const dab = (x, y, z, mode = "add") =>
      layers.applyStrokeLocal({ x, y, z }, 0.5, mode, 0.8, 1 / 60, 0.6, true);
    const drain = () => {
      while (layers.pendingChunks) layers.drainSparseMeshes();
    };
    const digest = () =>
      createHash("sha256")
        .update(new Uint8Array(saveSculptProject(layers.project)))
        .digest("hex");
    if (channels)
      for (const mode of ["paint", "mask", "paint", "mask"]) {
        layers.beginStroke(mode === "paint" ? "paint" : true);
        assert(dab(0.12, 0, 0.8, mode));
        layers.finishStroke();
        drain();
      }
    for (let i = 0; i < 12; i++) {
      layers.beginStroke();
      dab(0.71 * Math.cos(i / 2), 0.71 * Math.sin(i / 2), 0.65);
      layers.finishStroke();
      drain();
    }
    layers.beginStroke();
    dab(0.87, 0, 0.7);
    dab(0.97, 0, 0.7);
    assert.equal(rt.expansions, 0);
    global.gc?.();
    const { memoryBytes, pendingMemoryEstimate } = rt.history;
    const t = performance.now();
    assert(dab(1.08, 0, 0.7));
    const wall = performance.now() - t;
    assert.equal(rt.expansions, 1);
    const row = {
      pair,
      fast,
      channels,
      ...(paired ? { build: candidate ? "current" : "base", scratch: rt.volume.scratchBytes } : {}),
      wall,
      memoryBytes,
      pendingMemoryEstimate,
      total: rt.lastExpansionMs,
      ...rt.lastGrowthStages,
    };
    const release = performance.now();
    layers.finishStroke();
    if (paired) row.release = performance.now() - release;
    drain();
    row.final = digest();
    assert(layers.undo());
    drain();
    row.undo = digest();
    assert(layers.undo(true));
    drain();
    assert.equal(digest(), row.final);
    return row;
  } finally {
    layers.dispose();
  }
}
const folder = paired ? "work/phase-11-9" : "work/vr-face";
mkdirSync(folder, { recursive: true });
const file = folder + "/growth-" + Date.now() + ".json";
console.log(file);
for (const channels of [false, true]) {
  let reference;
  for (let pair = 1; pair <= 3; pair++)
    for (const fast of pair % 2 ? [false, true] : [true, false]) {
      const row = trial(fast, channels, pair);
      reference ??= row;
      assert.equal(row.final, reference.final);
      assert.equal(row.undo, reference.undo);
      console.log(JSON.stringify(row));
      rows.push(row);
      writeFileSync(file, JSON.stringify(rows, null, 2));
      global.gc?.();
    }
}
