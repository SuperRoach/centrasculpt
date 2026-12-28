import assert from "node:assert/strict";
import test from "node:test";
import { Vector3 } from "three";
import { BrowserWorker } from "../scripts/fixtures/node-browser-worker.mjs";
import { newClayVolume } from "../work/test-build/clay-volume.mjs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { RadialMoveField } from "../work/test-build/move-field.mjs";
import { openSculptProject, saveSculptProject } from "../work/test-build/project.mjs";

test("sculpt defaults and independent URL overrides preserve Clay growth, Move and history", async (t) => {
  const previous = globalThis.location;
  const originalWorker = globalThis.Worker;
  const post = t.mock.method(BrowserWorker.prototype, "postMessage");
  globalThis.Worker = BrowserWorker;
  t.after(() => {
    if (previous === undefined) delete globalThis.location;
    else globalThis.location = previous;
    if (originalWorker === undefined) delete globalThis.Worker;
    else globalThis.Worker = originalWorker;
  });
  const archive = saveSculptProject(
    createBaseProject(newClayVolume(33), {
      mode: "add",
      radius: 0.22,
      strength: 0.8,
      hardness: 0.6,
      camera: { position: [2, 2, 3], target: [0, 0, 0] },
    }),
  );
  let expected;
  for (const [search, indexed, compact, growth, fast] of [
    [undefined, true, true, true, true],
    ["", true, true, true, true],
    ["?indexedLiveMesh=0", false, true, true, true],
    ["?compactMove=0", true, false, true, true],
    ["?fastGrowth=0", true, true, false, true],
    ["?fastMove=0", true, true, true, false],
    ["?indexedLiveMesh=0&compactMove=0&fastGrowth=0&fastMove=0", false, false, false, false],
    [
      "?indexedLiveMesh=1&compactMove=1&fastGrowth=1&fastMove=1&batchChunks=0",
      true,
      true,
      true,
      true,
    ],
    ["?resumableLiveMesh=1", false, true, true, true],
    ["?resumableLiveMesh=1&indexedLiveMesh=1", true, true, true, true],
  ]) {
    if (search === undefined) delete globalThis.location;
    else globalThis.location = { search };
    const editor = new IndependentLayers(openSculptProject(archive));
    const runtime = editor.active;
    const checkMesh = () =>
      assert.equal(
        runtime.surface.group.children.some((m) => !!m.geometry.index),
        indexed,
        search,
      );
    const drain = () => {
      while (editor.pendingChunks) editor.drainSparseMeshes();
    };
    try {
      checkMesh();
      for (let frame = 0; frame < 30; frame++) editor.renderXR(() => {});
      assert.equal(runtime.surface.batchBytes, 0);
      const rebind = t.mock.method(runtime.history, "prepareVolumeRebind");
      editor.beginStroke();
      assert(editor.applyStrokeLocal({ x: 1.67, y: 0, z: 0 }, 0.27, "add", 0.8, 1 / 60, 0.6, true));
      editor.finishStroke();
      drain();
      assert.equal(runtime.expansions, 1);
      assert.equal(rebind.mock.calls[0].arguments[1], growth, search);
      checkMesh();
      const owner = {},
        field = new RadialMoveField();
      field.capture(new Vector3(0, 0, 0.85), 0.3, 2, 1);
      field.setDisplacement(new Vector3(0, 0, 0.07));
      editor.beginPreview(owner);
      try {
        assert(await editor.commitMove(owner, field, new AbortController().signal));
      } finally {
        editor.endPreview(owner);
      }
      assert.equal(editor.lastMoveStats.backend, "worker", search);
      assert.equal(post.mock.calls.at(-1).arguments[0].fastMove, fast, search);
      assert.equal(editor.lastMoveStats.compact, compact, search);
      checkMesh();
      const states = [saveSculptProject(editor.project)];
      for (const redo of [false, false, true, true]) {
        assert(editor.undo(redo));
        drain();
        states.push(saveSculptProject(editor.project));
      }
      assert.deepEqual(states[4], states[0]);
      expected ??= states;
      assert.deepEqual(states, expected, search);
    } finally {
      editor.dispose();
    }
  }
});
