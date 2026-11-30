import assert from "node:assert/strict";
import test from "node:test";
import { Ray, Vector3 } from "three";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { liveMeshWorker } from "../work/test-build/live-mesh-client.mjs";
import { RadialMoveField } from "../work/test-build/move-field.mjs";
import { openSculptProject, saveSculptProject } from "../work/test-build/project.mjs";
import { SparseSDFVolume } from "../work/test-build/sparse-sdf.mjs";
import { raycastSurface } from "../work/test-build/surface-snapping.mjs";

test("live meshing coalesces pending edits and keeps publication, history and export exact", async () => {
  const prior = { Worker: globalThis.Worker, self: globalThis.self, location: globalThis.location };
  const pending = [];
  let instances = 0,
    worker;
  globalThis.self = {};
  await import("../work/test-build/live-mesh-worker.mjs");
  globalThis.Worker = class {
    constructor() {
      instances++;
      worker = this;
    }
    postMessage(request, transfer) {
      assert(request.chunks.length <= 4);
      assert.equal(request.chunks.length, transfer.length);
      const data = structuredClone(request, { transfer });
      assert(transfer.every((buffer) => buffer.byteLength === 0));
      for (const { halo, samples } of data.chunks) {
        assert(samples.length <= 21 ** 3);
        assert.equal(
          samples.length,
          halo.max.reduce((n, v, a) => n * (v - halo.min[a] + 1), 1),
        );
      }
      pending.push(() => {
        self.postMessage = (reply, options) =>
          this.onmessage({ data: structuredClone(reply, options) });
        self.onmessage({ data });
      });
    }
    terminate() {}
  };

  const volume = new SparseSDFVolume(65, 0.032);
  volume.brush({ x: 0, y: 0, z: 0 }, 0.015, "add", 0.8, undefined, 0.6, true);
  const archive = saveSculptProject(
    createBaseProject(volume, {
      mode: "add",
      radius: 0.22,
      strength: 0.8,
      hardness: 0.6,
      camera: { position: [2, 2, 3], target: [0, 0, 0] },
    }),
  );
  const make = (worker) => {
    globalThis.location = { search: `?indexedLiveMesh=1&backgroundLiveMesh=${Number(worker)}` };
    return new IndependentLayers(openSculptProject(archive));
  };
  const foreground = make(false),
    background = make(true),
    editors = [foreground, background];
  const snapshot = (editor) =>
    editor.active.mesher
      .snapshotUpdates()
      .filter(({ geometry }) => geometry.attributes.position.count)
      .map(({ id, geometry }) => {
        const expanded = geometry.index ? geometry.toNonIndexed() : geometry;
        return [
          editor.active.mesher.chunkKey(id),
          Object.fromEntries(
            Object.entries(expanded.attributes).map(([name, { array }]) => [name, array]),
          ),
        ];
      });
  function settle(editor) {
    for (let frames = 0; editor.pendingChunks; frames++) {
      assert(frames < 100, "Dirty queue should drain");
      assert(pending.length <= 1);
      pending.shift()?.();
      editor.drainSparseMeshes();
    }
    editor.updateMaskOverlays(Infinity);
  }
  function verify() {
    for (const editor of editors) settle(editor);
    assert.deepEqual(saveSculptProject(background.project), saveSculptProject(foreground.project));
    assert.deepEqual(snapshot(background), snapshot(foreground));
  }
  function stroke(editor, mode, z, end = "finishStroke") {
    editor.beginStroke(mode === "paint" ? "paint" : mode === "mask");
    const dirty = editor.applyStrokeLocal({ x: 0, y: 0, z }, 0.008, mode, 0.8, 1 / 30, 0.6, true);
    assert(dirty);
    if (end === "pending") editor.active.rebuildLive();
    else editor[end]();
  }
  const pick = (editor) => {
    const surface = editor.active.surface;
    surface.group.updateWorldMatrix(true, true);
    const ray = new Ray(new Vector3(0.001, 0.002, 0.1), new Vector3(0, 0, -1));
    const chunks = [];
    surface.spatial.ray(ray, chunks);
    const hit = raycastSurface(
      ray,
      chunks.map((mesh) => ({ id: mesh.name, mesh, kind: "sculpt" })),
    );
    assert(hit);
    return [hit.point.toArray(), hit.normal.toArray(), hit.faceIndex];
  };
  try {
    const before = pick(background);
    const initialRevision = background.active.surface.revision;
    for (const editor of editors) stroke(editor, "add", 0.015);
    assert(background.pendingChunks > 0);
    assert.equal(background.active.surface.revision, initialRevision);
    assert.deepEqual(pick(background), before);
    assert.equal(pending.length, 1);
    assert.equal(background.active.mesher.liveMeshBytes, liveMeshWorker.metrics.peakReservedBytes);
    assert(background.trackedBytes >= background.active.mesher.liveMeshBytes);

    // Native save takes the committed field even while the displayed mesh is old.
    assert.deepEqual(saveSculptProject(background.project), saveSculptProject(foreground.project));
    assert.throws(() => background.exportSources(), /Wait for committed surface meshing/);
    const owner = {};
    background.beginPreview(owner);
    await assert.rejects(
      background.commitMove(owner, new RadialMoveField(), new AbortController().signal),
      /needs a ready/,
    );
    background.endPreview(owner);

    // Apply an overlapping Cancel, then force lattice growth before the first
    // reply arrives. The old batch can no longer publish for this volume.
    for (const editor of editors) {
      stroke(editor, "subtract", 0.016, "cancelStroke");
      stroke(editor, "add", -0.08);
    }
    assert.equal(pending.length, 1);
    verify();
    assert(liveMeshWorker.metrics.staleChunks > 0);
    assert.deepEqual(pick(background), pick(foreground));
    assert.deepEqual(
      background.exportSources().map((s) => s.chunks),
      foreground.exportSources().map((s) => s.chunks),
    );

    for (const mode of ["paint", "mask"]) {
      for (const editor of editors) stroke(editor, "add", mode === "paint" ? 0.045 : -0.045);
      assert(background.pendingChunks > 0);
      for (const editor of editors) stroke(editor, mode, 0.015);
      verify();
    }

    for (const editor of editors) stroke(editor, "add", 0.019);
    assert(background.pendingChunks > 0);
    const beforeUndo = background.active.surface.revision;
    pending.shift()();
    assert.equal(background.active.surface.revision, beforeUndo);
    for (const editor of editors) assert(editor.undo(false));
    verify();
    for (const editor of editors) assert(editor.undo(true));
    verify();

    // Disposing a project while its worker holds a batch must preserve the
    // replacement project and allow it to use the same worker.
    stroke(background, "add", 0.08);
    assert.equal(pending.length, 1);
    background.dispose();
    pending.shift()();
    const replacement = make(true);
    try {
      const revision = replacement.active.surface.revision;
      assert.equal(replacement.pendingChunks, 0);
      assert.equal(replacement.active.surface.revision, revision);
      stroke(replacement, "add", 0.015, "pending");
      assert.equal(pending.length, 1);
      replacement.cancelStroke();
      settle(replacement);
      assert.equal(instances, 1);

      const control = make(false);
      try {
        stroke(control, "add", 0.018);
        stroke(replacement, "add", 0.018);
        assert.equal(pending.length, 1);
        let prevented = false;
        worker.onerror({
          preventDefault: () => {
            prevented = true;
          },
        });
        assert(prevented);
        settle(control);
        settle(replacement);
        assert.deepEqual(snapshot(replacement), snapshot(control));
        assert.equal(liveMeshWorker.metrics.failures, 1);
      } finally {
        control.dispose();
      }
    } finally {
      replacement.dispose();
    }
  } finally {
    for (const editor of editors) editor.dispose();
    while (pending.length) pending.shift()();
    Object.assign(globalThis, prior);
  }
});
