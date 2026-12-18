import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { RecoveryBrowserWorker } from "../scripts/fixtures/node-recovery-worker.mjs";
import { AdaptiveDetail, detailBox } from "../work/test-build/adaptive-detail.mjs";
import { openDetail, saveDetail } from "../work/test-build/adaptive-file.mjs";
import { newClayVolume } from "../work/test-build/clay-volume.mjs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { createBaseProject, SdfLayer } from "../work/test-build/layers.mjs";
import { importNative } from "../work/test-build/library-codec.mjs";
import { openSculptProject, saveSculptProject } from "../work/test-build/project.mjs";
import { NativeRecordCache } from "../work/test-build/project-encoder.mjs";
import {
  captureProject,
  encodeManualProject,
  RecoveryMemoryError,
} from "../work/test-build/project-snapshot.mjs";
import {
  hydrateProject,
  projectFieldBuffers,
  projectTransfer,
} from "../work/test-build/project-transfer.mjs";
import { encodeRecovery } from "../work/test-build/recovery-client.mjs";
import { sculptMask } from "../work/test-build/sculpt-mask.mjs";
import { sculptPaint } from "../work/test-build/sculpt-paint.mjs";

const settings = {
  mode: "add",
  radius: 0.22,
  strength: 0.8,
  hardness: 0.6,
  camera: { position: [2, 2, 3], target: [0, 0, 0] },
};
const pause = async () => {},
  point = { x: 0, y: 0, z: 0.85 };
const version = (data) => new DataView(data).getUint32(8, true);
function editor(t, project = createBaseProject(newClayVolume(64), structuredClone(settings))) {
  const e = new IndependentLayers(project);
  t.after(() => e.dispose());
  return e;
}
function resume(e) {
  const d = e.active.layer.adaptive;
  return AdaptiveDetail.create(e, d?.box ?? detailBox(e.active.volume, point, 8), d?.factor ?? 4, {
    pause,
  }).then((p) => p.attach());
}
function stroke(p, dx = 0) {
  p.begin();
  assert(p.dab({ ...point, x: dx }, p.fine.step * 3, "subtract", p.fine.step * 0.42));
  assert(p.commit());
}
function hash(p) {
  const h = createHash("sha256");
  for (const { geometry: g } of p.parts)
    if (g) {
      for (const a of Object.values(g.attributes)) h.update(a.array);
      if (g.index) h.update(g.index.array);
    }
  return h.digest("hex");
}

test("native sparse overrides survive signed growth, mask, paint, library remapping, worker transfers and session Undo", async (t) => {
  const v = newClayVolume(64).copyForGrowth({
    latticeMin: [-8, -16, -8],
    dimensions: [80, 96, 80],
  });
  v.finishGrowth();
  const id = v.index(39, 47, 56);
  sculptMask(v).write(id, 0.25);
  sculptPaint(v).channels[0].write(id, 0.2);
  sculptPaint(v).channels[3].write(id, 0.65);
  const e = editor(t, createBaseProject(v, structuredClone(settings)));
  const original = saveSculptProject(e.project),
    baseKey = e.recoveryKey();
  const p = await resume(e);
  assert(e.localDetailReady);
  assert.equal(version(original), 25);
  assert.deepEqual(saveSculptProject(e.project), original);
  stroke(p, -0.025);
  assert.notEqual(e.recoveryKey(), baseKey);
  const first = saveSculptProject(e.project);
  const cache = new NativeRecordCache();
  saveSculptProject(e.project, undefined, undefined, cache);
  stroke(p, 0.05);
  const data = saveSculptProject(e.project, undefined, undefined, cache);
  assert.equal(cache.hits, 1);
  assert.equal(version(data), 27);
  assert.deepEqual(data, saveSculptProject(e.project));
  assert(data.byteLength - original.byteLength < 8192);
  const expected = hash(p);
  assert(p.undo());
  assert.deepEqual(saveSculptProject(e.project), first);
  assert(p.undo(true));
  assert.equal(hash(p), expected);
  p.dispose();
  assert.throws(() => e.beginStroke(), /local detail/i);
  assert.throws(() => e.setOperation(e.active.layer.id, "difference"), /local detail/i);
  e.undo();
  assert.deepEqual(saveSculptProject(e.project), original);
  e.undo(true);
  assert.deepEqual(saveSculptProject(e.project), data);
  e.removeLocalDetail();
  assert.deepEqual(saveSculptProject(e.project), original);
  e.undo();
  assert.deepEqual(saveSculptProject(e.project), data);
  const reopened = openSculptProject(data);
  assert.deepEqual(saveSculptProject(reopened), data);
  const snapshot = projectTransfer(reopened, true);
  const transferred = structuredClone(snapshot, { transfer: projectFieldBuffers(snapshot) });
  assert.equal(snapshot.layers[0].adaptive.words.byteLength, 0);
  const restored = hydrateProject(transferred);
  assert.deepEqual(saveSculptProject(restored), data);
  const duplicate = openSculptProject(importNative(data, "Copy").data);
  assert.notEqual(duplicate.activeLayerId, reopened.activeLayerId);
  for (const project of [restored, duplicate]) {
    const r = await resume(editor(t, project));
    assert.equal(hash(r), expected);
    stroke(r, 0.018);
    assert.notEqual(hash(r), expected);
    r.dispose();
  }
});

test("autosave captures completed local strokes through the real worker with no aliasing or unfinished edits", async (t) => {
  const original = globalThis.Worker;
  globalThis.Worker = RecoveryBrowserWorker;
  t.after(() => {
    globalThis.Worker = original;
  });
  const e = editor(t),
    p = await resume(e);
  stroke(p);
  const snapshotData = saveSculptProject(e.project);
  const key = e.recoveryKey();
  const capture = await captureProject(
    e,
    settings,
    undefined,
    undefined,
    new AbortController().signal,
    () => true,
  );
  e.backgroundBytes = 0;
  stroke(p, 0.07);
  assert.notEqual(e.recoveryKey(), key);
  assert.deepEqual(saveSculptProject(hydrateProject(capture.snapshot)), snapshotData);
  const before = hash(p);
  p.begin();
  p.dab(point, 0.05, "add", 0.005);
  assert(!e.recoveryReady);
  await assert.rejects(
    captureProject(e, settings, undefined, undefined, new AbortController().signal, () => true),
    /completed edits/,
  );
  p.cancel();
  assert.equal(hash(p), before);
  const worker = await encodeRecovery(
    e,
    settings,
    undefined,
    undefined,
    new AbortController().signal,
    () => true,
  );
  assert.deepEqual(worker.data, saveSculptProject(e.project));
  assert.equal(e.backgroundBytes, 0);
  assert.equal(RecoveryBrowserWorker.active, 0);
  const r = await resume(editor(t, openSculptProject(worker.data)));
  assert.equal(hash(r), before);
  r.dispose();
  const c = new AbortController();
  const pending = encodeRecovery(e, settings, undefined, undefined, c.signal, () => true);
  e.interruptBackground = () => c.abort();
  p.begin();
  p.cancel();
  await assert.rejects(pending, /cancelled|interrupted/i);
  assert.equal(e.backgroundBytes, 0);
  p.dispose();
});

test("native detail stays within transfer, manual fallback and active edit budgets", async (t) => {
  const e = editor(t),
    p = await resume(e);
  stroke(p);
  const data = saveSculptProject(e.project),
    previous = e.active.layer.adaptive;
  const tracked = e.trackedBytes;
  assert(tracked >= p.reservedBytes);
  await assert.rejects(
    captureProject(
      e,
      settings,
      undefined,
      undefined,
      new AbortController().signal,
      () => true,
      tracked + 100,
    ),
    RecoveryMemoryError,
  );
  assert.equal(e.backgroundBytes, 0);
  assert.throws(
    () => saveSculptProject(e.project, undefined, data.byteLength - 1),
    /memory budget/,
  );
  e.growthLimits = { maxTransientBytes: tracked + 1024 };
  assert.throws(() => encodeManualProject(e, settings, undefined, undefined), /memory budget/);
  e.growthLimits = { maxTransientBytes: 64 * 1024 ** 2 };
  assert.deepEqual(encodeManualProject(e, settings, undefined, undefined), data);
  p.begin();
  p.dab(point, 0.042, "subtract", 0.005);
  const limit = p.limit;
  p.limit = p.reservedBytes;
  assert.throws(() => p.commit(), /memory budget/);
  p.limit = limit;
  assert.equal(e.active.layer.adaptive, previous);
  assert.deepEqual(saveSculptProject(e.project), data);
  assert(!p.history.active);
  p.dispose();
  assert(e.trackedBytes < tracked);
});

test("v27 rejects damaged, mismatched, misplaced and oversized detail before adoption", async (t) => {
  const e = editor(t),
    p = await resume(e);
  stroke(p);
  p.dispose();
  const data = saveSculptProject(e.project),
    view = new DataView(data),
    length = view.getUint32(12, true);
  const rewrite = (fn) => {
    const m = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 16, length)));
    fn(m.layers[0]);
    const bytes = new TextEncoder().encode(JSON.stringify(m));
    const out = new Uint8Array(data.byteLength - length + bytes.length);
    out.set(new Uint8Array(data, 0, 16));
    out.set(bytes, 16);
    out.set(new Uint8Array(data, 16 + length), 16 + bytes.length);
    new DataView(out.buffer).setUint32(12, bytes.length, true);
    return out.buffer;
  };
  for (const mutate of [
    (l) => delete l.adaptive,
    (l) => l.adaptive.count++,
    (l) => (l.adaptive.factor = 3),
    (l) => l.adaptive.byteOffset++,
    (l) => (l.adaptive.box.min[0] = -2),
    (l) => (l.adaptive.count = 2 ** 32),
    (l) => l.adaptive.checksum++,
    (l) => (l.operation = "difference"),
  ])
    assert.throws(() => openSculptProject(rewrite(mutate)));
  const damaged = data.slice(0);
  new Uint8Array(damaged)[damaged.byteLength - 1] ^= 1;
  assert.throws(() => openSculptProject(damaged), /damaged/);
  new DataView(damaged).setUint32(8, 25, true);
  assert.throws(() => openSculptProject(damaged), /Unsupported local/);
  const words = e.active.layer.adaptive.words,
    prior = words[2];
  words[2] = words[0];
  assert.throws(() => saveSculptProject(e.project), /invalid/i);
  words[2] = prior;
  new Float32Array(words.buffer)[1] = Infinity;
  assert.throws(() => saveSculptProject(e.project), /invalid/i);
});

test("triangle validation recounts hidden fine geometry independently of the cached cost", (t) => {
  const e = editor(t),
    { layer, volume } = e.active;
  const box = detailBox(volume, point, 8),
    factor = 16;
  const size = (volume.resolution - 1) * factor + 1;
  const [x0, y0, z0] = box.min.map((n) => n * factor);
  const n = 70,
    words = new Uint32Array(n ** 3 * 2),
    values = new Float32Array(words.buffer);
  let i = 0;
  for (let z = 0; z < n; z++)
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        words[i++] = x0 + x + size * (y0 + y + size * (z0 + z));
        values[i++] = (x + y + z) % 2 ? 0.02 : -0.02;
      }
  layer.adaptive = { box, factor, words, extraTriangles: 0 };
  layer.visible = false;
  assert.throws(() => saveSculptProject(e.project), /triangle/i);
});

test("legacy .cpatch import publishes an ordinary native edit and hidden layers still count", async (t) => {
  const e = editor(t);
  const p = await AdaptiveDetail.create(e, detailBox(e.active.volume, point, 8), 4, { pause });
  stroke(p);
  const expected = hash(p),
    file = new Blob([await saveDetail(p)]);
  p.dispose();
  const imported = (await openDetail(e, file)).attach(true);
  assert.equal(hash(imported), expected);
  imported.dispose();
  const layer = e.active.layer;
  layer.visible = false;
  e.project.layerStack.insert(new SdfLayer(newClayVolume(64)));
  const data = saveSculptProject(e.project);
  assert.equal(version(data), 27);
  const reopened = openSculptProject(data);
  assert.deepEqual(reopened.layerStack.get(layer.id).adaptive.words, layer.adaptive.words);
  assert.equal(reopened.activeLayer.adaptive, undefined);
});
