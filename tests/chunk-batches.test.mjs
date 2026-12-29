import assert from "node:assert/strict";
import test from "node:test";
import { BufferAttribute, BufferGeometry, MeshStandardMaterial, Sphere, Vector3 } from "three";
import { newClayVolume } from "../work/test-build/clay-volume.mjs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { expandMeshTriples } from "../work/test-build/mesh.mjs";
import { sparsePageId } from "../work/test-build/sparse-sdf.mjs";
import { buildExportMesh, ChunkSurface } from "../work/test-build/surface.mjs";

function update(x, value, indexed) {
  const g = new BufferGeometry();
  const p = value === null ? [] : [value, 0, 0, value, 1, 0, value, 0, 1];
  g.setAttribute("position", new BufferAttribute(Float32Array.from(p), 3));
  g.setAttribute(
    "normal",
    new BufferAttribute(
      Float32Array.from(p, (v) => v + 0.25),
      3,
    ),
  );
  if (indexed && p.length) g.setIndex([0, 2, 1]);
  return { id: sparsePageId(x, 0, 0), geometry: g, bounds: { min: [0, 0, 0], max: [16, 16, 16] } };
}
for (const indexed of [false, true])
  test(`stable signed tiles preserve all corners, fallback and independent updates (indexed=${indexed})`, () => {
    const material = new MeshStandardMaterial(),
      surface = new ChunkSurface(material, true);
    const updates = Array.from({ length: 8 }, (_, i) => update(i - 4, i, indexed));
    surface.update(updates);
    const originals = surface.group.children.slice();
    const render = (draw = () => {}, bytes = Infinity) => surface.renderBatched(draw, () => bytes);
    const visible = () => surface.group.children.filter((m) => m.visible);
    const signature = () =>
      visible().flatMap((m) => {
        const g = m.geometry;
        return ["position", "normal"].map((k) =>
          Array.from(expandMeshTriples(g, g.attributes[k].array)),
        );
      });
    const exact = signature();
    const check = () => {
      const now = signature();
      for (let k = 0; k < 2; k++)
        assert.deepEqual(
          now.filter((_, i) => i % 2 === k).flat(),
          exact.filter((_, i) => i % 2 === k).flat(),
        );
    };
    for (let frame = 0; frame < 16; frame++) render(check, 0);
    assert.equal(surface.batchBytes, 0);
    surface.releaseBatches();
    for (let frame = 0; frame < 25; frame++) render(check);
    assert.equal(surface.batchBytes, 8 * (72 + (indexed ? 6 : 0)));
    assert.throws(
      () =>
        render(() => {
          assert.equal(visible().length, 4);
          throw Error("render interrupted");
        }),
      /interrupted/,
    );
    assert.deepEqual(visible(), originals);
    assert.deepEqual(signature(), exact);
    const exported = buildExportMesh(surface.group, material);
    assert.equal(exported.geometry.attributes.position.count, 24);
    exported.geometry.dispose();
    // Published replacements must invalidate before the next draw and refit
    // the leaf through the root without touching unrelated chunk geometry.
    const out = [];
    const rebuild = surface.spatial.rebuild.bind(surface.spatial);
    surface.spatial.rebuild = () => assert.fail("Replacement rebuilt the whole tree");
    surface.update([update(-4, -30, indexed)]);
    surface.spatial.rebuild = rebuild;
    surface.spatial.sphere(new Sphere(new Vector3(-30, 0, 0), 0.1), out);
    assert.deepEqual(out, [originals[0]]);
    surface.spatial.sphere(new Sphere(new Vector3(), 0.1), out);
    assert.deepEqual(out, []);
    render(() => {
      assert.equal(visible().length, 5);
      assert.equal(visible()[0].geometry.attributes.position.getX(0), -30);
    });
    originals[2].geometry.setAttribute("color", new BufferAttribute(new Float32Array(9), 3));
    originals[4].visible = false;
    originals[6].material = new MeshStandardMaterial();
    render(() => assert.equal(visible().length, 7));
    assert.equal(surface.batchBytes, 0);
    surface.update([update(-4, null, indexed)]);
    assert.equal(surface.spatial.chunks, 7);
    assert(!surface.group.children.includes(originals[0]));
    surface.clear();
    material.dispose();
  });
test("XR batch storage is charged and released before Move admission", () => {
  const saved = globalThis.location;
  globalThis.location = { search: "?batchChunks=1&indexedLiveMesh=1" };
  const editor = new IndependentLayers(
    createBaseProject(newClayVolume(64), {
      mode: "add",
      radius: 0.2,
      strength: 0.5,
      hardness: 0.6,
      camera: { position: [2, 2, 3], target: [0, 0, 0] },
    }),
  );
  try {
    const bytes = editor.trackedBytes,
      surface = editor.active.surface,
      owner = {};
    for (let i = 0; i < 40; i++) editor.renderXR(() => {});
    assert(surface.batchBytes > 0);
    assert.equal(editor.trackedBytes, bytes + surface.batchBytes);
    editor.beginPreview(owner);
    for (let i = 0; i < 20; i++) editor.renderXR(() => {});
    assert.equal(surface.batchBytes, 0);
    assert.equal(editor.trackedBytes, bytes);
    editor.endPreview(owner);
  } finally {
    editor.dispose();
    globalThis.location = saved;
  }
});

test("automatic XR batches respect the idle gate, byte cap, edit headroom and opt-out", (t) => {
  const saved = globalThis.location;
  t.after(() => {
    if (saved === undefined) delete globalThis.location;
    else globalThis.location = saved;
  });
  for (const search of ["", "?batchChunks=0"]) {
    globalThis.location = { search };
    const editor = new IndependentLayers(
      createBaseProject(newClayVolume(33), {
        mode: "add",
        radius: 0.2,
        strength: 0.5,
        hardness: 0.6,
        camera: { position: [2, 2, 3], target: [0, 0, 0] },
      }),
    );
    const { surface, volume } = editor.active;
    surface.clear();
    const entries = Array.from({ length: 256 }, (_, i) => {
      const e = update(i, i, true);
      // More than 8 MiB of underlying geometry, split into signed tile pairs.
      const g = e.geometry;
      for (const key of ["position", "normal"]) {
        const triple = g.attributes[key].array;
        const data = new Float32Array(512 * triple.length);
        for (let j = 0; j < data.length; j += triple.length) data.set(triple, j);
        g.setAttribute(key, new BufferAttribute(data, 3));
      }
      g.setIndex(
        new BufferAttribute(
          Uint16Array.from({ length: 1536 }, (_, j) => j),
          1,
        ),
      );
      return e;
    });
    try {
      surface.update(entries);
      const warm = (allow) => {
        let visible = 0;
        for (let i = 0; i < 80; i++)
          editor.renderXR(() => {
            visible = surface.group.children.filter((m) => m.visible).length;
          }, allow);
        assert(
          surface.group.children.every((m, i) => m.visible && m.geometry === entries[i].geometry),
        );
        return visible;
      };
      const before = editor.trackedBytes;
      assert.equal(warm(false), entries.length);
      assert.equal(surface.batchBytes, 0);
      const visible = warm(true);
      if (search) {
        assert.equal(surface.batchBytes, 0);
        assert.equal(visible, entries.length);
        continue;
      }
      assert(visible < entries.length);
      assert(surface.batchBytes > 0 && surface.batchBytes <= 8 * 1024 ** 2);
      assert.equal(editor.trackedBytes, before + surface.batchBytes);
      // Only accepted reservations can reclaim the cache. The new history
      // page must not overlap the memory it is about to reuse.
      const limit = editor.growthLimits.maxTransientBytes;
      editor.beginStroke();
      const record = editor.sparseStrokeRecorder(editor.active);
      const released = t.mock.method(surface, "releaseBatches", function () {
        assert.equal(editor.active.history.pendingMemoryEstimate, 0);
        ChunkSurface.prototype.releaseBatches.call(this);
      });
      editor.growthLimits.maxTransientBytes = editor.trackedBytes + 512;
      assert.equal(record.hasPendingSample(0), false);
      assert.throws(() => record.reservePendingSamples(1e8), /memory safety limit/);
      assert.equal(released.mock.callCount(), 0);
      assert.equal(record.hasPendingSample(0), false);
      record.reservePendingSamples(1);
      assert.equal(released.mock.callCount(), 1);
      assert.equal(surface.batchBytes, 0);
      assert(editor.active.history.pendingMemoryEstimate > 512);
      released.mock.restore();
      editor.growthLimits.maxTransientBytes = limit;
      editor.cancelStroke();
      assert(warm(true) < entries.length);
      // A valid sparse allocation can reclaim cache space without losing the edit.
      editor.growthLimits.maxTransientBytes = before + 1024 ** 2;
      volume.admitAllocation(512 * 1024);
      assert.equal(surface.batchBytes, 0);
      assert.equal(editor.trackedBytes, before);
      assert.equal(warm(true), entries.length);
    } finally {
      editor.dispose();
      for (const { geometry } of entries) geometry.dispose();
    }
  }
});

test("partial indexed XR tiles draw only untouched ranges until a safe idle rebuild", () => {
  const material = new MeshStandardMaterial(),
    surface = new ChunkSurface(material);
  function part(i, value) {
    const out = update(0, value, true);
    out.id = sparsePageId(-2 + (i & 1), (i >> 1) & 1, (i >> 2) & 1);
    if (value !== null && i % 2) out.geometry.setIndex([0, 2, 1, 0, 1, 2]);
    return out;
  }
  surface.update(Array.from({ length: 8 }, (_, i) => part(i, i)));
  const visible = () => surface.group.children.filter((m) => m.visible);
  function corners() {
    return visible()
      .flatMap(({ geometry: g }) => {
        const { start, count } = g.drawRange;
        const triangles = [];
        for (let k = start; k < Math.min(g.index.count, start + count); k += 3) {
          triangles.push(
            Array.from(g.index.array.slice(k, k + 3), (i) => [
              g.attributes.position.getX(i),
              g.attributes.position.getY(i),
              g.attributes.position.getZ(i),
            ]).join(","),
          );
        }
        return triangles;
      })
      .sort();
  }
  function render(build = false) {
    const before = corners(),
      originals = visible().map((m) => m.geometry);
    let draws;
    surface.renderBatched(
      () => {
        assert.deepEqual(corners(), before);
        draws = visible().length;
      },
      () => Infinity,
      build,
      true,
    );
    assert.deepEqual(
      visible().map((m) => m.geometry),
      originals,
    );
    return draws;
  }
  try {
    for (let i = 0; i < 20; i++) render(true);
    assert.equal(render(), 1);
    const bytes = surface.batchBytes;
    // Remove the old first member, truncate the tail, then split the middle.
    visible()[0].geometry.setIndex(null);
    surface.update([part(0, null), part(7, 70)]);
    assert.equal(render(), 2);
    surface.update([part(2, 20), part(2, 200), part(0, 100)]);
    assert.equal(render(), 5);
    assert.equal(surface.batchBytes, bytes);
    for (let i = 0; i < 20; i++) render(true);
    assert.equal(render(), 1);
    visible()[0].geometry.setIndex([0, 1, 2]);
    assert.equal(render(), 8);
    assert.equal(surface.batchBytes, 0);
    surface.update([part(7, null), part(3, null), part(4, null)]);
    render();
    surface.releaseBatches();
    assert.equal(surface.batchBytes, 0);
    assert.equal(render(), 5);
  } finally {
    for (const { geometry } of visible()) geometry.dispose();
    surface.clear();
    material.dispose();
  }
});
