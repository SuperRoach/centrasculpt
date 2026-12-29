import assert from "node:assert/strict";
import test from "node:test";
import {
  BoxGeometry,
  BufferGeometry,
  Float32BufferAttribute,
  Mesh,
  MeshStandardMaterial,
  Ray,
  Sphere,
  Vector3,
} from "three";
import { ChunkSpatialIndex } from "../work/test-build/chunk-spatial-index.mjs";
import { MoveMeshPreview } from "../work/test-build/move-mesh-preview.mjs";
import { ChunkSurface } from "../work/test-build/surface.mjs";

test("chunk BVH region/ray results match brute bounds over signed expanded coordinates without vertex reads during queries", () => {
  const meshes = [],
    material = new MeshStandardMaterial(),
    index = new ChunkSpatialIndex();
  for (let x = -10; x < 10; x++)
    for (let y = -3; y < 3; y++)
      for (let z = -2; z < 2; z++) {
        const g = new BoxGeometry(0.8, 0.8, 0.8);
        g.translate(x, y, z);
        g.computeBoundingBox();
        meshes.push(new Mesh(g, material));
      }
  index.rebuild(meshes);
  const out = [];
  for (let i = 0; i < 30; i++) {
    const center = new Vector3(Math.sin(i) * 9, Math.cos(i) * 2, Math.sin(i * 0.4)),
      s = new Sphere(center, 0.5 + i * 0.05);
    index.sphere(s, out);
    assert.deepEqual(
      new Set(out),
      new Set(meshes.filter((m) => m.geometry.boundingBox.intersectsSphere(s))),
    );
    const ray = new Ray(new Vector3(center.x, center.y, 8), new Vector3(0.05, 0, -1).normalize());
    index.ray(ray, out);
    assert.deepEqual(
      new Set(out),
      new Set(meshes.filter((m) => ray.intersectsBox(m.geometry.boundingBox))),
    );
  }
  index.sphere(new Sphere(new Vector3(-8, 0, 0), 0.25), out);
  assert(index.lastVisited < index.nodes / 2, "local query prunes distant subtree");
  assert(out.length < meshes.length / 10);
  for (const m of meshes) m.geometry.dispose();
  material.dispose();
  index.clear();
  assert.equal(index.chunks, 0);
  index.ray(new Ray(), out);
  assert.equal(out.length, 0);
});
test("surface publication invalidates chunk index for replacement/removal and hidden chunks stay excluded", () => {
  const material = new MeshStandardMaterial(),
    surface = new ChunkSurface(material),
    a = new BoxGeometry(),
    b = new BoxGeometry();
  b.translate(-5, 0, 0);
  const out = [],
    bounds = { min: [0, 0, 0], max: [1, 1, 1] };
  surface.update([{ id: 1, geometry: a, bounds }]);
  surface.spatial.sphere(new Sphere(new Vector3(), 1), out);
  assert.equal(out.length, 1);
  surface.update([{ id: 1, geometry: b, bounds }]);
  surface.spatial.sphere(new Sphere(new Vector3(), 1), out);
  assert.equal(out.length, 0);
  surface.spatial.sphere(new Sphere(new Vector3(-5, 0, 0), 1), out);
  assert.equal(out.length, 1);
  out[0].visible = false;
  surface.spatial.sphere(new Sphere(new Vector3(-5, 0, 0), 1), out);
  assert.equal(out.length, 0);
  const empty = new BufferGeometry();
  empty.setAttribute("position", new Float32BufferAttribute([], 3));
  surface.update([{ id: 1, geometry: empty, bounds }]);
  assert.equal(surface.spatial.chunks, 0);
  [a, b, empty].forEach((g) => {
    g.dispose();
  });
  material.dispose();
});
test("indexed preview never reads distant chunk attributes and has no 300k vertex gate", () => {
  const material = new MeshStandardMaterial(),
    surface = new ChunkSurface(material),
    preview = new MoveMeshPreview(),
    positions = new Float32Array(300003 * 3),
    normals = new Float32Array(positions.length);
  for (let i = 0; i < 300003; i++) {
    positions[i * 3] = (i % 3) * 0.001;
    normals[i * 3 + 2] = 1;
  }
  const dense = new BufferGeometry();
  dense.setAttribute("position", new Float32BufferAttribute(positions, 3));
  dense.setAttribute("normal", new Float32BufferAttribute(normals, 3));
  dense.computeBoundingSphere();
  const far = new BoxGeometry();
  far.translate(30, 0, 0);
  far.computeBoundingSphere();
  const bounds = { min: [0, 0, 0], max: [1, 1, 1] };
  surface.update([
    { id: 0, geometry: dense, bounds },
    { id: 1, geometry: far, bounds },
  ]);
  const original = far.getAttribute.bind(far);
  far.getAttribute = () => {
    throw new Error("Distant chunk was inspected");
  };
  try {
    preview.begin(surface.group, new Vector3(), 0.25, 2, 1, Infinity, surface.spatial);
    assert.equal(preview.affectedVertices, 300003);
    assert.equal(preview.affectedChunks, 1);
    assert.equal(preview.candidateVertices, 300003);
    const denseGet = dense.getAttribute.bind(dense);
    dense.getAttribute = () => {
      throw new Error("Held preview inspected vertices");
    };
    try {
      for (let i = 0; i < 100; i++) {
        preview.update(new Vector3(0.03 * Math.sin(i), 0, 0));
        assert(preview.valid());
      }
    } finally {
      dense.getAttribute = denseGet;
    }
    assert.equal(dense.attributes.position.array[0], 0);
    preview.restore();
    assert(surface.group.children.every((m) => m.material === material));
  } finally {
    far.getAttribute = original;
    preview.dispose();
    dense.dispose();
    far.dispose();
    material.dispose();
  }
});

test("small membership edits refit branches while dense insertions and erasures rebalance", (t) => {
  const material = new MeshStandardMaterial(),
    surface = new ChunkSurface(material),
    owned = [];
  const update = (id, x) => {
    const geometry =
      x === null ? new BufferGeometry() : new BoxGeometry(0.5, 0.5, 0.5).translate(x, 0, 0);
    if (x === null) geometry.setAttribute("position", new Float32BufferAttribute([], 3));
    owned.push(geometry);
    return { id, geometry, bounds: { min: [0, 0, 0], max: [1, 1, 1] } };
  };
  t.after(() => {
    surface.clear();
    for (const g of owned) g.dispose();
    material.dispose();
  });
  surface.update(Array.from({ length: 64 }, (_, i) => update(i, i - 32)));
  const spy = t.mock.method(surface.spatial, "rebuild");
  const verify = () => {
    const meshes = surface.group.children;
    assert.equal(surface.spatial.chunks, meshes.length);
    const out = [];
    for (const x of [-40, -30, -12, 0, 11, 31, 43, 100]) {
      const sphere = new Sphere(new Vector3(x, 0, 0), 1.5);
      const ray = new Ray(new Vector3(x, 0, 8), new Vector3(0, 0, -1));
      for (const [query, shape, intersects] of [
        ["sphere", sphere, "intersectsSphere"],
        ["ray", ray, "intersectsRay"],
      ]) {
        surface.spatial[query](shape, out);
        const hits = meshes.filter(
          (m) =>
            m.visible &&
            (query === "ray"
              ? shape.intersectsBox(m.geometry.boundingBox)
              : m.geometry.boundingBox[intersects](shape)),
        );
        assert.equal(out.length, hits.length);
        assert.deepEqual(new Set(out), new Set(hits));
      }
    }
  };
  surface.update([update(0, null), update(64, -40), update(5, 43)]);
  surface.chunkMesh(2).visible = false;
  verify();
  assert.equal(spy.mock.callCount(), 0);
  for (let i = 65; i < 78; i++) surface.update([update(i, 100)]);
  assert(spy.mock.callCount() > 0);
  verify();
  for (let i = 1; i < 78; i++) surface.update([update(i, null)]);
  verify();
  assert.equal(surface.spatial.nodes, 0);
  surface.update([update(4, -30)]);
  verify();
});
