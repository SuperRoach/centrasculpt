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
