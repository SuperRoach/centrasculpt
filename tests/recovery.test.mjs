import assert from "node:assert/strict";
import test from "node:test";
import { IDBFactory, IDBObjectStore } from "fake-indexeddb";
import { Vector3 } from "three";
import { RecoveryBrowserWorker } from "../scripts/fixtures/node-recovery-worker.mjs";
import { AppLifecycle } from "../work/test-build/app-lifecycle.mjs";
import { EditorToolState } from "../work/test-build/editor-tool-state.mjs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { RadialMoveField } from "../work/test-build/move-field.mjs";
import { openSculptProject, saveSculptProject } from "../work/test-build/project.mjs";
import {
  captureProject,
  checksum,
  encodeManualProject,
  RecoveryMemoryError,
} from "../work/test-build/project-snapshot.mjs";
import { RecoveryController } from "../work/test-build/recovery.mjs";
import { encodeRecovery } from "../work/test-build/recovery-client.mjs";
import { IndexedRecoveryStore, RECOVERY_BYTES } from "../work/test-build/recovery-store.mjs";
import { SDFVolume } from "../work/test-build/sdf.mjs";
import { ShapePreviewModel } from "../work/test-build/shape-preview.mjs";
import { SparseSDFVolume } from "../work/test-build/sparse-sdf.mjs";

const settings = {
    mode: "add",
    radius: 0.22,
    strength: 0.35,
    hardness: 0.5,
    camera: { position: [2.4, 1.7, 3.3], target: [0, 0, 0] },
  },
  wait = () => new Promise((r) => setTimeout(r, 0));
const store = () => new IndexedRecoveryStore(new IDBFactory(), "test"),
  record = (id, bytes = 32, createdAt = 1) => ({
    id,
    format: 1,
    projectId: "p",
    projectName: "Test",
    createdAt,
    revision: id,
    bytes,
    checksum: 0,
  }),
  signal = () => new AbortController().signal;
function controller(s = store(), encode) {
  let key = "initial",
    ready = true,
    count = 0;
  const c = new RecoveryController(s, {
    key: () => key,
    ready: () => ready,
    project: () => ({ id: "p", name: "Test" }),
    changed() {},
    encode:
      encode ??
      (async () => {
        count++;
        return {
          data: new ArrayBuffer(32),
          checksum: 0,
          milliseconds: 1,
          copyMs: 0.1,
          temporaryBytes: 128,
        };
      }),
  });
  return { c, s, key: (v) => (key = v), ready: (v) => (ready = v), count: () => count };
}
test("debounced meaningful edits, busy gates, 30s minimum cadence and enable/disable persist across reload", async () => {
  const f = controller();
  try {
    await f.c.init();
    await f.c.tick(100000);
    assert.equal(f.count(), 0);
    f.key("edited");
    await f.c.tick(100100);
    await f.c.tick(104000);
    assert.equal(f.count(), 0);
    f.ready(false);
    await f.c.tick(106000);
    assert.equal(f.count(), 0);
    f.ready(true);
    await f.c.tick(106000);
    assert.equal(f.count(), 1);
    assert.equal((await f.s.list()).length, 1);
    f.key("second");
    await f.c.tick(110000);
    await f.c.tick(120000);
    assert.equal(f.count(), 1);
    await f.c.tick(140000);
    assert.equal(f.count(), 2);
    await f.c.setEnabled(false);
    f.key("third");
    await f.c.tick(180000);
    assert.equal(f.count(), 2);
    assert.equal(await f.s.enabled(), false);
    await f.c.setEnabled(true);
    await f.c.tick(200000);
    assert.equal(f.count(), 3);
  } finally {
    f.c.dispose();
  }
});
test("startup never silently restores or overwrites recovery; discard unblocks current edits", async () => {
  const f = controller();
  try {
    await f.s.write(record("old"), new ArrayBuffer(32), signal());
    await f.c.init();
    assert(f.c.blocked);
    f.key("new current manual file");
    await f.c.tick(100000);
    await f.c.tick(110000);
    assert.equal(f.count(), 0);
    assert.equal((await f.s.list())[0].id, "old");
    await f.c.discard();
    assert(!f.c.blocked);
    await f.c.tick(120000);
    assert.equal(f.count(), 1);
  } finally {
    f.c.dispose();
  }
});
test("keep drafts resumes autosave for pending edits without pruning any previous draft, even after reload", async () => {
  const f = controller();
  try {
    for (const id of ["one", "two", "three"])
      await f.s.write(record(id), new Uint8Array(32).fill(42).buffer, signal());
    await f.c.init();
    f.key("edited while blocked");
    await f.c.tick(100000);
    assert(f.c.blocked);
    await f.c.keepDrafts();
    assert(!f.c.blocked);
    assert.equal(f.c.lastSuccess, 0);
    assert(f.c.records.every((r) => r.kept));
    await f.c.tick(106000);
    assert.equal(f.count(), 1);
    assert(f.c.hasCheckpoint("p", "edited while blocked"));
    for (let i = 1; i <= 4; i++) {
      f.key(`edit ${i}`);
      await f.c.tick(106000 + i * 30000, true);
    }
    const records = await f.s.list();
    assert.deepEqual(
      records.filter((r) => !r.kept).map((r) => r.revision),
      ["edit 4", "edit 3", "edit 2"],
    );
    for (const id of ["one", "two", "three"]) {
      const draft = await f.s.read(id);
      assert(draft.record.kept);
      assert.deepEqual(new Uint8Array(draft.data), new Uint8Array(32).fill(42));
    }
    const reloaded = controller(f.s);
    await reloaded.c.init();
    assert(reloaded.c.blocked);
    await reloaded.c.discard("one");
    assert(reloaded.c.blocked);
    assert.equal((await f.s.list()).length, 5);
    await reloaded.c.keepDrafts();
    const keptOnly = controller(f.s);
    await keptOnly.c.init();
    assert(!keptOnly.c.blocked);
    assert.equal(keptOnly.c.lastSuccess, 0);
    await keptOnly.c.discard();
    assert.deepEqual(await f.s.list(), []);
    reloaded.c.dispose();
    keptOnly.c.dispose();
  } finally {
    f.c.dispose();
  }
});
test("reopening a sample with the same edit counter cannot claim a prior draft as a save", async () => {
  const f = controller();
  try {
    await f.s.write(record("edit 1"), new ArrayBuffer(32), signal());
    await f.s.write(
      { ...record("other"), projectId: "other-project" },
      new ArrayBuffer(32),
      signal(),
    );
    await f.c.init();
    f.key("sample with starting selection");
    f.c.replaceProject();
    await f.c.keepDrafts();
    await f.c.tick(100000, true);
    assert.equal(f.count(), 0);
    f.key("edit 1");
    assert(!f.c.hasCheckpoint("p", "edit 1"));
    await f.c.tick(110000, true);
    assert(f.c.hasCheckpoint("p", "edit 1"));
    f.c.replaceProject();
    assert(!f.c.hasCheckpoint("p", "edit 1"));
    assert.equal(f.c.lastSuccess, 0);
    for (let i = 2; i < 7; i++) {
      f.key(`edit ${i}`);
      await f.c.tick(110000 + i * 30000, true);
    }
    assert((await f.s.read("edit 1")).record.kept);
    assert((await f.s.read("other")).record.kept);
  } finally {
    f.c.dispose();
  }
});
test("a restored revision is only saved while its specific source checkpoint exists", async () => {
  const f = controller();
  try {
    for (const id of ["first", "restored"])
      await f.s.write(record(id), new ArrayBuffer(32), signal());
    await f.c.init();
    f.key("rebuilt revision");
    f.c.restored((await f.s.read("restored")).record);
    assert(f.c.hasCheckpoint("p", "rebuilt revision"));
    assert(!f.c.hasCheckpoint("other", "rebuilt revision"));
    assert(!f.c.hasCheckpoint("p", "unsaved edit"));
    await f.c.discard("first");
    assert(f.c.hasCheckpoint("p", "rebuilt revision"));
    await f.c.discard("restored");
    assert(!f.c.hasCheckpoint("p", "rebuilt revision"));
    assert.equal(f.c.lastSuccess, 0);
    assert.deepEqual(await f.s.list(), []);
  } finally {
    f.c.dispose();
  }
});
test("a failed keep transaction pins nothing and keeps the startup choice open", async () => {
  const f = controller();
  try {
    for (const id of ["missing", "present"])
      await f.s.write(record(id), new ArrayBuffer(32), signal());
    await f.c.init();
    await f.s.clear("missing");
    await assert.rejects(f.c.keepDrafts(), /failed/);
    assert(f.c.blocked);
    assert(f.c.warning);
    assert(!(await f.s.read("present")).record.kept);
    f.key("changed");
    await f.c.tick(100000, true);
    assert.equal(f.count(), 0);
  } finally {
    f.c.dispose();
  }
});
test("IndexedDB commit/pruning are atomic, bounded to three snapshots and byte budget; interrupted transaction keeps previous payload", async () => {
  const s = store();
  try {
    for (let i = 0; i < 5; i++)
      await s.write(record(String(i), 32, i), new ArrayBuffer(32), signal());
    assert.deepEqual(
      (await s.list()).map((r) => r.id),
      ["4", "3", "2"],
    );
    const controller = new AbortController(),
      basePut = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      const result = basePut.apply(this, args);
      if (this.name === "payloads") controller.abort();
      return result;
    };
    try {
      await assert.rejects(
        s.write(record("interrupted", 32, 6), new ArrayBuffer(32), controller.signal),
        /cancelled/,
      );
    } finally {
      IDBObjectStore.prototype.put = basePut;
    }
    assert.deepEqual(
      (await s.list()).map((r) => r.id),
      ["4", "3", "2"],
    );
    assert.equal((await s.read("4")).data.byteLength, 32);
    // 48MiB records force byte pruning, without touching active project samples.
    const a = new ArrayBuffer(48 * 1024 ** 2);
    await s.write(record("large-a", a.byteLength, 7), a, signal());
    await s.write(record("large-b", a.byteLength, 8), a, signal());
    await s.write(record("large-c", a.byteLength, 9), a, signal());
    const list = await s.list();
    assert.equal(list.length, 2);
    assert(list.reduce((n, r) => n + r.bytes, 0) <= RECOVERY_BYTES);
  } finally {
    s.close();
  }
});
test("quota/storage failure retains old checkpoint, warns and backs off instead of flooding writes", async () => {
  const s = store();
  await s.write(record("good"), new ArrayBuffer(32), signal());
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (...args) {
    if (this.name === "payloads") throw new DOMException("full", "QuotaExceededError");
    return put.apply(this, args);
  };
  try {
    await assert.rejects(s.write(record("bad", 32, 2), new ArrayBuffer(32), signal()), /kept/);
    assert.equal((await s.list())[0].id, "good");
  } finally {
    IDBObjectStore.prototype.put = put;
    s.close();
  }
  let attempts = 0;
  const f = controller({
    ...store(),
    enabled: async () => true,
    list: async () => [],
    write: async () => {
      attempts++;
      throw new Error("QuotaExceededError · last checkpoint kept");
    },
    close() {},
    setEnabled: async () => {},
    clear: async () => {},
  });
  try {
    await f.c.init();
    f.key("edit");
    await f.c.tick(100000);
    await f.c.tick(106000);
    assert.match(f.c.warning, /Quota/);
    await f.c.tick(110000);
    assert.equal(attempts, 1);
    await f.c.tick(170000);
    assert.equal(attempts, 2);
  } finally {
    f.c.dispose();
  }
});
test("project replacement/disable cancels stale worker results and writes, even if a serializer ignores cancellation", async () => {
  let resolve;
  const f = controller(undefined, () => new Promise((r) => (resolve = r)));
  try {
    await f.c.init();
    f.key("edit");
    await f.c.tick(100000);
    const job = f.c.tick(106000);
    assert(f.c.active);
    f.key("loaded manual project");
    f.c.replaceProject();
    resolve({
      data: new ArrayBuffer(32),
      checksum: 0,
      copyMs: 0,
      milliseconds: 0,
      temporaryBytes: 32,
    });
    await job;
    assert.equal((await f.s.list()).length, 0);
    assert.equal(f.c.lastSuccess, 0);
  } finally {
    f.c.dispose();
  }
});
test("record format mismatch and missing payload are rejected, while saved files remain separate", async () => {
  const s = store();
  try {
    await s.write(record("good"), new ArrayBuffer(32), signal());
    await assert.rejects(
      s.write({ ...record("future"), format: 2 }, new ArrayBuffer(32), signal()),
      /Invalid/,
    );
    await assert.rejects(s.read("missing"), /missing/);
    const r = await s.read("good");
    assert.equal(r.record.format, 1);
    await s.clear();
    assert.equal((await s.list()).length, 0);
  } finally {
    s.close();
  }
});
test("real recovery worker encodes expanded, transformed, mirrored source and optional tool preferences exactly via existing native codec", async () => {
  const old = globalThis.Worker;
  globalThis.Worker = RecoveryBrowserWorker;
  const c = new IndependentLayers(createBaseProject(new SDFVolume(64), settings));
  try {
    c.symmetry.enabled = true;
    c.beginStroke();
    c.applyStrokeLocal({ x: 1.9, y: 0, z: 0 }, 0.14, "add", 0.5, 0.02, 0.5, true);
    c.finishStroke();
    c.setActiveTransform({
      position: [2, 0.3, -1],
      rotation: [0.3, 0.1, 0.5],
      scale: [1.7, 1.7, 1.7],
    });
    const tools = new EditorToolState({
      layers: () => c,
      shape: new ShapePreviewModel(c.project.activeLayerId),
      settings: () => settings,
      setSettings() {},
      mode: () => "sculpt",
      selectTool() {},
      selectTransform() {},
      busy: () => false,
      changed() {},
    });
    tools.move.precision = true;
    tools.move.snap = 45;
    tools.path.steady = 80;
    Object.assign(tools.stampAttachment, {
      position: [0.2, -0.4, 0.1],
      rotation: [0, 0, Math.sin(0.2), Math.cos(0.2)],
      mode: "continuous",
      spacing: 0.6,
    });
    const preferences = tools.snapshotPreferences();
    c.project.toolPreferences = preferences;
    const before = saveSculptProject(c.project),
      key = c.recoveryKey(),
      result = await encodeRecovery(
        c,
        settings,
        undefined,
        preferences,
        signal(),
        () => c.recoveryKey() === key,
      );
    assert.deepEqual(result.data, before);
    assert.equal(checksum(result.data), result.checksum);
    const loaded = openSculptProject(result.data);
    assert.deepEqual(loaded.toolPreferences, preferences);
    assert(loaded.activeLayer.volume.latticeMin[0] < 0);
    assert.equal(c.backgroundBytes, 0);
    assert.equal(RecoveryBrowserWorker.active, 0);
    const damaged = result.data.slice(0);
    new Uint8Array(damaged)[damaged.byteLength - 1] ^= 1;
    assert.notEqual(checksum(damaged), result.checksum);
    assert.deepEqual(saveSculptProject(c.project), before);
  } finally {
    c.dispose();
    globalThis.Worker = old;
  }
});
test("no snapshot of partial live strokes / pending Move; cancelled strokes retain coherent committed recovery and redo", async () => {
  const c = new IndependentLayers(createBaseProject(new SDFVolume(33), settings)),
    before = saveSculptProject(c.project);
  try {
    c.beginStroke();
    c.applyStrokeLocal({ x: 0, y: 0, z: 0.8 }, 0.2, "subtract", 0.5, 0.02, 0.5, true);
    await assert.rejects(
      captureProject(c, settings, undefined, undefined, signal(), () => true),
      /completed edits/,
    );
    c.cancelStroke();
    assert.deepEqual(saveSculptProject(c.project), before);
    const owner = {},
      field = new RadialMoveField();
    field.capture(new Vector3(0, 0, 0.85), 0.25, 2, 1);
    field.setDisplacement(new Vector3(0.1, 0, 0.1));
    c.beginPreview(owner);
    const abort = new AbortController(),
      job = c.commitMove(owner, field, abort.signal);
    await assert.rejects(
      captureProject(c, settings, undefined, undefined, signal(), () => true),
      /completed edits/,
    );
    abort.abort();
    await assert.rejects(job, /cancelled/);
    c.endPreview(owner);
    assert.deepEqual(saveSculptProject(c.project), before);
  } finally {
    c.dispose();
  }
});
test("large serialization worker can be cancelled and retried; source views never detach", async () => {
  const old = globalThis.Worker;
  globalThis.Worker = RecoveryBrowserWorker;
  const c = new IndependentLayers(createBaseProject(new SDFVolume(128), settings));
  try {
    const before = c.active.volume.values.slice(),
      abort = new AbortController(),
      job = encodeRecovery(c, settings, undefined, undefined, abort.signal, () => true);
    setTimeout(() => abort.abort(), 10);
    await assert.rejects(job, /interrupted|cancelled/);
    assert.deepEqual(c.active.volume.values, before);
    const result = await encodeRecovery(c, settings, undefined, undefined, signal(), () => true);
    assert(result.data.byteLength > 128 ** 3 * 4);
    assert.equal(RecoveryBrowserWorker.active, 0);
    assert.equal(c.backgroundBytes, 0);
  } finally {
    c.dispose();
    globalThis.Worker = old;
  }
});
test("optional precision metadata validates and legacy native files still load with no preferences", () => {
  const c = new IndependentLayers(createBaseProject(new SDFVolume(17), settings));
  try {
    const raw = saveSculptProject(c.project);
    assert.equal(openSculptProject(raw).toolPreferences, undefined);
    c.project.toolPreferences = {};
    assert.throws(() => saveSculptProject(c.project), /preferences/);
  } finally {
    c.dispose();
  }
});
test("page interruptions cancel synchronously without frames and listeners do not accumulate on dispose/recreate", () => {
  const page = new EventTarget(),
    window = new EventTarget();
  page.visibilityState = "visible";
  let calls = [],
    resumes = 0;
  for (let i = 0; i < 30; i++) {
    const l = new AppLifecycle(
      page,
      window,
      (r) => calls.push(r),
      () => resumes++,
    );
    page.visibilityState = "hidden";
    page.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("pagehide"));
    window.dispatchEvent(new Event("blur"));
    window.dispatchEvent(new Event("error"));
    assert.equal(calls.length, (i + 1) * 4);
    l.dispose();
    window.dispatchEvent(new Event("error"));
  }
  assert.equal(calls.length, 120);
  const l = new AppLifecycle(
    page,
    window,
    () => {
      throw new Error("injected cleanup error");
    },
    () => resumes++,
  );
  window.dispatchEvent(new Event("error"));
  assert.match(l.lastError, /injected/);
  page.visibilityState = "visible";
  page.dispatchEvent(new Event("visibilitychange"));
  assert.equal(resumes, 1);
  l.dispose();
});
test("restoring an older valid selection clears a corruption warning and does not replay Undo history", async () => {
  const f = controller();
  try {
    await f.s.write(record("older", 32, 1), new ArrayBuffer(32), signal());
    await f.s.write(record("newer", 32, 2), new ArrayBuffer(32), signal());
    await f.c.init();
    f.c.warning = "Checksum failed";
    const chosen = (await f.s.read("older")).record;
    f.c.restored(chosen);
    assert.equal(f.c.warning, "");
    assert.equal(f.c.lastSuccess, 1);
    assert(!f.c.blocked);
    assert.equal((await f.s.list()).length, 2);
  } finally {
    f.c.dispose();
  }
});
test("storage unavailable disables autosave clearly, and a failed preference write still disables this session", async () => {
  const denied = {
    enabled: async () => {
      throw new DOMException("denied", "SecurityError");
    },
    list: async () => [],
    close() {},
  };
  const a = controller(denied);
  await a.c.init();
  assert(!a.c.enabled);
  assert.match(a.c.status(), /warning/);
  a.c.dispose();
  const f = controller();
  try {
    await f.c.init();
    f.s.setEnabled = async () => {
      throw new Error("Storage unavailable");
    };
    await f.c.setEnabled(false);
    assert(!f.c.enabled);
    assert.match(f.c.status(), /off/);
  } finally {
    f.c.dispose();
  }
});
test("snapshot admission rejects excessive temporary allocations before a dense copy and cancelled startup stays quiet", async () => {
  const c = new IndependentLayers(createBaseProject(new SDFVolume(64), settings));
  try {
    await assert.rejects(
      captureProject(c, settings, undefined, undefined, signal(), () => true, 1),
      RecoveryMemoryError,
    );
    assert.equal(c.backgroundBytes, 0);
    const manual = encodeManualProject(c, settings, undefined, undefined);
    assert.deepEqual(manual, saveSculptProject(c.project));
    assert.equal(openSculptProject(manual).id, c.project.id);
  } finally {
    c.dispose();
  }
  let finish,
    changed = 0;
  const storage = {
      enabled: () => new Promise((r) => (finish = r)),
      list: async () => [],
      close() {},
    },
    r = new RecoveryController(storage, {
      key: () => "",
      ready: () => true,
      project: () => ({ id: "p", name: "Test" }),
      changed: () => changed++,
      encode: async () => {
        throw new Error("unused");
      },
    }),
    init = r.init();
  r.dispose();
  finish(true);
  await init;
  assert.equal(changed, 0);
});

test("a growing sparse recovery checkpoint carries signed pages through the worker, cancel and quota failure", async () => {
  const originalWorker = globalThis.Worker;
  globalThis.Worker = RecoveryBrowserWorker;
  const editor = new IndependentLayers(createBaseProject(new SparseSDFVolume(65, 0.032), settings));
  const database = store();
  try {
    const apply = (x) => {
      editor.beginStroke();
      editor.applyStrokeLocal({ x, y: 0, z: 0 }, 0.006, "add", 0.8, 0.02, 0.5, true);
      editor.finishStroke();
      while (editor.pendingChunks) editor.drainSparseMeshes();
    };
    apply(-0.45);
    apply(0.45);
    const field = editor.active.volume;
    const result = await encodeRecovery(
      editor,
      settings,
      undefined,
      undefined,
      signal(),
      () => true,
    );
    assert(result.temporaryBytes < 1024 ** 2);
    assert.equal(checksum(result.data), result.checksum);
    const checkpoint = {
      ...record("sparse", result.data.byteLength),
      projectId: editor.project.id,
      checksum: result.checksum,
    };
    await database.write(checkpoint, result.data, signal());
    apply(0.2);
    const abort = new AbortController();
    const interrupted = encodeRecovery(
      editor,
      settings,
      undefined,
      undefined,
      abort.signal,
      () => true,
    );
    abort.abort();
    await assert.rejects(interrupted, /cancelled|interrupted/);
    assert.equal(editor.backgroundBytes, 0);

    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === "payloads") throw new DOMException("full", "QuotaExceededError");
      return put.apply(this, args);
    };
    try {
      await assert.rejects(
        database.write({ ...checkpoint, id: "failed" }, result.data, signal()),
        /kept/,
      );
    } finally {
      IDBObjectStore.prototype.put = put;
    }
    const stored = await database.read(checkpoint.id);
    const reopened = openSculptProject(stored.data);
    assert.equal(reopened.id, editor.project.id);
    assert(reopened.activeLayer.volume instanceof SparseSDFVolume);
    assert.deepEqual(reopened.activeLayer.volume.latticeMin, field.latticeMin);
    assert.equal(reopened.activeLayer.volume.readSample(0, 0, 0), field.defaultValue);
    assert(
      !new Map(reopened.activeLayer.volume.residentPages()).has(
        [...field.residentPages()].at(-1)[0],
      ),
    );
    assert.deepEqual(
      (await database.list()).map((x) => x.id),
      ["sparse"],
    );
  } finally {
    database.close();
    editor.dispose();
    globalThis.Worker = originalWorker;
  }
});
