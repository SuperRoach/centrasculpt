// Reuse the real XR gesture and module worker. The Node worker shim does
// not model headset scheduling, GPU load or browser timer clamping.
import "./compile-core.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

const { fixture, pose, start, release } = await import("./fixtures/move-precision-fixture.mjs");
const { BrowserWorker } = await import("./fixtures/node-browser-worker.mjs");
const { newClayVolume } = await import("../work/test-build/clay-volume.mjs");
const { IndependentLayers } = await import("../work/test-build/independent-layers.mjs");
const { createBaseProject } = await import("../work/test-build/layers.mjs");
const { openSculptProject, saveSculptProject } = await import("../work/test-build/project.mjs");
const { expandMeshTriples } = await import("../work/test-build/mesh.mjs");
globalThis.Worker = BrowserWorker;
function digest(layers) {
  const h = createHash("sha256").update(new Uint8Array(saveSculptProject(layers.project)));
  for (const { geometry } of layers.active.mesher.snapshotUpdates())
    for (const key of ["position", "normal"])
      h.update(expandMeshTriples(geometry, geometry.attributes[key].array));
  return h.digest("hex");
}
async function pull(f, x, radius, distance) {
  f.tools.setBrushRadius(radius);
  const aim = pose(x, 0, 1.5);
  start(f, aim);
  const prepare = f.move.lastMs;
  assert.equal(f.move.capture.radius, radius);
  const held = [];
  for (let i = 1; i <= 18; i++) {
    const hand = pose(x, 0, 1.5 + (distance * i) / 18);
    f.move.update(f.s, aim, 16 + (1000 * i) / 90, true, hand);
    held.push(f.move.lastMs);
  }
  const began = performance.now();
  release(f.s);
  f.move.update(f.s, aim, 228, true, pose(x, 0, 1.5 + distance));
  while (f.move.processing) {
    if (performance.now() - began > 60000) throw Error("Move did not settle");
    await delay(1);
  }
  const releaseMs = performance.now() - began;
  assert.match(f.move.feedback, /Move committed/);
  const stats = f.l.lastMoveStats;
  assert.equal(stats.backend, "worker");
  const final = digest(f.l);
  const history = (redo) => {
    assert(f.l.undo(redo));
    while (f.l.pendingChunks) f.l.drainSparseMeshes();
    return digest(f.l);
  };
  const undo = history(false);
  assert.notEqual(undo, final);
  assert.equal(history(true), final);
  return { prepare, previewMax: Math.max(...held), releaseMs, ...stats, final, undo };
}

const source = fixture();
const head = new IndependentLayers(createBaseProject(newClayVolume(64), source.l.project.settings));
source.dispose();
const coarse = saveSculptProject(head.project);
head.dispose();
const rows = [];
const compareCompact = process.env.COMPACT_MOVE === "1";
const indexedCompact = process.env.INDEXED_COMPACT === "1";
assert(!(compareCompact && indexedCompact), "Choose COMPACT_MOVE or INDEXED_COMPACT, not both");
const indexed = compareCompact || indexedCompact;
const file = `work/vr-face/move-${Date.now()}.json`;
mkdirSync("work/vr-face", { recursive: true });
console.log("Report", file);
async function compare(archive, x, radius, distance) {
  let reference, settled;
  for (let pair = 1; pair <= 3; pair++) {
    for (const candidate of pair % 2 ? [false, true] : [true, false]) {
      const fast = compareCompact || candidate;
      const compact = indexedCompact || (compareCompact && candidate);
      globalThis.location = {
        search: `?indexedLiveMesh=${Number(indexed)}&compactMove=${Number(compact)}&fastMove=${Number(fast)}`,
      };
      const f = fixture();
      f.l.dispose();
      f.replace(new IndependentLayers(openSculptProject(archive)));
      try {
        const resolution = f.l.active.volume.resolution;
        assert.equal(
          f.l.active.surface.group.children.some((m) => !!m.geometry.index),
          indexed,
        );
        const row = {
          resolution,
          radius,
          pair,
          indexed,
          fast,
          ...(await pull(f, x, radius, distance)),
        };
        const key = row.final + row.undo;
        assert.equal(row.compact, compact);
        reference ??= key;
        assert.equal(key, reference);
        settled ??= saveSculptProject(f.l.project);
        rows.push(row);
        writeFileSync(file, JSON.stringify(rows, null, 2));
        console.log(
          resolution,
          radius,
          pair,
          compareCompact ? (compact ? "compact" : "fast") : fast ? "fast" : "baseline",
          row.releaseMs.toFixed(1),
          row.waitMs.toFixed(1),
          row.changedVoxels,
        );
      } finally {
        f.dispose();
      }
    }
  }
  return settled;
}
const blocked = await compare(coarse, 0, 0.3, 0.085);
const refined = new IndependentLayers(openSculptProject(blocked));
await refined.refineActive();
const detail = saveSculptProject(refined.project);
refined.dispose();
await compare(detail, 0.24, 0.15, 0.04);
await compare(detail, 0.16, 0.065, 0.018);
