import assert from "node:assert/strict";
import test from "node:test";
import { BufferAttribute, BufferGeometry, Group, Mesh, Vector3 } from "three";
import { MoveWork, reconstructMove } from "../work/test-build/deformation-reconstruction.mjs";
import { RadialMoveField } from "../work/test-build/move-field.mjs";
import { reconstructMoveAsync } from "../work/test-build/move-worker-client.mjs";
import { SDFVolume } from "../work/test-build/sdf.mjs";

const original = globalThis.Worker;

import { BrowserWorker } from "../scripts/fixtures/node-browser-worker.mjs";

function fixture() {
  const group = new Group(),
    g = new BufferGeometry();
  g.setAttribute(
    "position",
    new BufferAttribute(new Float32Array([0, 0, 0, 0.2, 0, 0, 0, 0.2, 0]), 3),
  );
  group.add(new Mesh(g));
  const volume = new SDFVolume(12),
    field = new RadialMoveField();
  field.capture(new Vector3(0, 0, 0), 0.3, 2, 1);
  field.setDisplacement(new Vector3(0.05, 0, 0));
  return { group, volume, field };
}
for (const fast of [false, true])
  test(`real worker snapshot (fastMove=${fast}) matches cooperative reconstruction for every Move mode`, async () => {
    const location = globalThis.location;
    globalThis.location = { search: `?fastMove=${Number(fast)}` };
    globalThis.Worker = BrowserWorker;
    try {
      for (const mode of ["non-elastic", "elastic", "rotate", "twist"]) {
        const { group, volume, field } = fixture();
        if (mode === "elastic") field.configure(mode);
        if (mode === "rotate" || mode === "twist") {
          field.interaction = mode;
          field.setRotation(new Vector3(0, 1, 0), 0.2);
        }
        const before = volume.values.slice(),
          positions = group.children[0].geometry.attributes.position.array.slice();
        const expected = await reconstructMove(
          group,
          volume,
          field,
          new MoveWork(new AbortController().signal, () => true),
          64e6,
          () => {},
        );
        const work = new MoveWork(new AbortController().signal, () => true);
        const actual = await reconstructMoveAsync(group, volume, field, work, 64e6, () => {});
        assert.equal(work.backend, "worker");
        assert.deepEqual(actual, expected);
        assert.deepEqual(volume.values, before);
        assert.deepEqual(group.children[0].geometry.attributes.position.array, positions);
      }
    } finally {
      if (location === undefined) delete globalThis.location;
      else globalThis.location = location;
      globalThis.Worker = original;
    }
  });
for (const fast of [false, true])
  test(`abort and source invalidation terminate workers and allow retry (fastMove=${fast})`, async () => {
    const location = globalThis.location;
    globalThis.location = { search: `?fastMove=${Number(fast)}` };
    globalThis.Worker = BrowserWorker;
    const terminated = BrowserWorker.terminated;
    try {
      for (const kind of ["abort", "guard"]) {
        const { group, volume, field } = fixture(),
          abort = new AbortController();
        let valid = true;
        const promise = reconstructMoveAsync(
          group,
          volume,
          field,
          new MoveWork(abort.signal, () => valid),
          64e6,
          () => {
            if (kind === "abort") abort.abort();
            else valid = false;
          },
        );
        await assert.rejects(promise, /cancelled/);
      }
      const { group, volume, field } = fixture();
      await reconstructMoveAsync(
        group,
        volume,
        field,
        new MoveWork(new AbortController().signal, () => true),
        64e6,
        () => {},
      );
      assert.equal(BrowserWorker.terminated - terminated, 3);
    } finally {
      if (location === undefined) delete globalThis.location;
      else globalThis.location = location;
      globalThis.Worker = original;
    }
  });
test("worker failure keeps snapshot source and allows retry; memory guard precedes allocation", async () => {
  const { group, volume, field } = fixture(),
    before = volume.values.slice();
  globalThis.Worker = class {
    postMessage() {
      queueMicrotask(() => this.onerror({ message: "injected" }));
    }
    terminate() {}
  };
  try {
    await assert.rejects(
      reconstructMoveAsync(
        group,
        volume,
        field,
        new MoveWork(new AbortController().signal, () => true),
        64e6,
        () => {},
      ),
      /injected/,
    );
    assert.deepEqual(volume.values, before);
    await assert.rejects(
      reconstructMoveAsync(
        group,
        volume,
        field,
        new MoveWork(new AbortController().signal, () => true),
        1,
        () => {},
      ),
      /memory/,
    );
  } finally {
    globalThis.Worker = original;
  }
});
test("wrong-generation and duplicate results cannot publish a different patch", async () => {
  const { group, volume, field } = fixture();
  const expected = {
    patch: {
      indices: new Uint32Array(),
      before: new Float32Array(),
      after: new Float32Array(),
      bounds: null,
    },
    indexBytes: 0,
    sampled: 0,
  };
  globalThis.Worker = class {
    postMessage(d) {
      queueMicrotask(() => {
        this.onmessage({ data: { id: d.id - 1, error: "stale" } });
        this.onmessage({ data: { id: d.id, result: expected } });
        this.onmessage({ data: { id: d.id, error: "duplicate" } });
      });
    }
    terminate() {}
  };
  try {
    assert.deepEqual(
      await reconstructMoveAsync(
        group,
        volume,
        field,
        new MoveWork(new AbortController().signal, () => true),
        64e6,
        () => {},
      ),
      expected,
    );
  } finally {
    globalThis.Worker = original;
  }
});
