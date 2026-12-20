import assert from "node:assert/strict";
import test from "node:test";
import { BoxGeometry, Mesh } from "three";
import { STLExporter } from "three/addons/exporters/STLExporter.js";
import { unzipSync } from "three/addons/libs/fflate.module.js";
import { write3MF } from "../work/test-build/three-mf.mjs";

const budget = 8 * 1024 ** 2;
const dimensions = [60, 20, 40];
const basePlacement = [1, 0, 0, 0, 0, 1, 0, -1, 0, 35, 25, 10];
const lidPlacement = [1, 0, 0, 0, 0, -1, 0, 1, 0, 105, 25, 1];
function part(name = "Base", height = 20, transform = basePlacement, grid = 1) {
  const mesh = new Mesh(new BoxGeometry(dimensions[0], height, dimensions[2], grid, grid, grid));
  const data = new STLExporter().parse(mesh, { binary: true }).buffer;
  return { name, data, transform };
}

function decode(archive) {
  const files = unzipSync(archive);
  assert.deepEqual(Object.keys(files).sort(), [
    "3D/3dmodel.model",
    "[Content_Types].xml",
    "_rels/.rels",
  ]);
  const text = (path) => new TextDecoder("utf-8", { fatal: true }).decode(files[path]);
  assert(
    text("[Content_Types].xml").includes(
      'ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"',
    ),
  );
  assert(
    text("_rels/.rels").includes(
      'Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"',
    ),
  );
  const model = text(text("_rels/.rels").match(/Target="\/([^"]+)"/)[1]);
  assert(model.includes('xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"'));
  assert(model.includes('unit="millimeter"'));
  assert(model.endsWith("</build></model>"));
  const objects = [
    ...model.matchAll(/<object id="(\d+)" type="model" name="([^"]*)">([\s\S]*?)<\/object>/g),
  ];
  const items = [...model.matchAll(/<item objectid="(\d+)" transform="([^"]+)"\/>/g)];
  assert.equal(objects.length, items.length);
  return items.map(([, id, matrix]) => {
    const [, , name, mesh] = objects.find(([, key]) => key === id);
    const vertices = [...mesh.matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"\/>/g)].map(
      (m) => m.slice(1).map(Number),
    );
    const faces = [...mesh.matchAll(/<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"\/>/g)].map((m) =>
      m.slice(1).map(Number),
    );
    const transform = matrix.split(" ").map(Number);
    const placed = vertices.map(([x, y, z]) =>
      [0, 1, 2].map(
        (k) => x * transform[k] + y * transform[3 + k] + z * transform[6 + k] + transform[9 + k],
      ),
    );
    return { id, name, vertices, faces, placed, transform };
  });
}

function checkGeometry(object, part) {
  const source = new DataView(part.data);
  assert.equal(object.faces.length, source.getUint32(80, true));
  for (const [face, indices] of object.faces.entries()) {
    for (const [corner, index] of indices.entries()) {
      const point = object.vertices[index];
      assert(point);
      for (let axis = 0; axis < 3; axis++) {
        const value = source.getFloat32(96 + 50 * face + 12 * corner + 4 * axis, true);
        assert.equal(point[axis], value === 0 ? 0 : value);
      }
    }
  }
}

test("3MF preserves independent named parts and puts an upright base and an inverted lid on the bed", () => {
  const parts = [part(), part("Lid", 2, lidPlacement)];
  const originals = parts.map((p) => p.data.slice(0));
  const models = decode(write3MF(parts, budget));
  assert.deepEqual(
    models.map((o) => o.id),
    ["1", "2"],
  );
  for (const [i, model] of models.entries()) {
    assert.equal(model.name, parts[i].name);
    assert.deepEqual(model.transform, parts[i].transform);
    assert.deepEqual(parts[i].data, originals[i]);
    assert.equal(model.vertices.length, 8);
    checkGeometry(model, parts[i]);
    const xs = model.placed.map((p) => p[0]),
      zs = model.placed.map((p) => p[2]);
    assert.equal(Math.min(...xs), 5 + i * 70);
    assert.equal(Math.max(...xs), 65 + i * 70);
    assert.equal(Math.min(...zs), 0);
    assert.equal(Math.max(...zs), i ? 2 : 20);
    for (const [vertex, [, , height]] of model.placed.entries()) {
      if (height === 0) assert.equal(model.vertices[vertex][1], i ? 1 : -10);
    }
  }
});

test("3MF escapes layer names, treats signed zeros as equal, preserves exact source winding and streams a large mesh", () => {
  const large = part('Gríp "A" <lid> & B\'s\u0000', 3.25, lidPlacement, 20);
  const view = new DataView(large.data);
  let zero = 0;
  for (let face = 0; face < view.getUint32(80, true); face++) {
    for (let k = 0; k < 9; k++) {
      const at = 96 + 50 * face + 4 * k;
      if (view.getFloat32(at, true) === 0) view.setFloat32(at, zero++ % 2 ? 0 : -0, true);
    }
  }
  assert(zero > 0);
  const box = part("Base");
  const [model, small] = decode(write3MF([large, box], budget));
  assert.equal(model.name, "Gríp &quot;A&quot; &lt;lid&gt; &amp; B&apos;s�");
  assert.equal(model.vertices.length, 6 * 20 ** 2 + 2);
  checkGeometry(model, large);
  checkGeometry(small, box);
});

test("3MF rejects malformed STL records, invalid transforms and any workspace overflow", () => {
  const base = part();
  const write = (overrides) => write3MF([{ ...base, ...overrides }], budget);
  assert.throws(() => write3MF([], budget), /printable parts/);
  assert.throws(() => write({ data: base.data.slice(1) }), /binary STL/);
  assert.throws(() => write({ data: new ArrayBuffer(0) }), /binary STL/);
  const invalid = base.data.slice(0);
  new DataView(invalid).setFloat32(96, Number.NaN, true);
  assert.throws(() => write({ data: invalid }), /coordinates/);
  const degenerate = base.data.slice(0);
  new Uint8Array(degenerate).copyWithin(96, 108, 120);
  assert.throws(() => write({ data: degenerate }), /Degenerate/);
  for (const transform of [
    [],
    basePlacement.with(9, Infinity),
    basePlacement.slice(0, 9).concat(new Array(3)),
    basePlacement.with(0, 2),
    basePlacement.with(0, -1),
    basePlacement.with(1, 0.1),
  ]) {
    assert.throws(() => write({ transform }), /placement/);
  }
  const minimum = 2 * 1024 ** 2 + base.data.byteLength + 12 * 3 * 8 + write({}).byteLength * 2;
  for (const limit of [NaN, 0, 1024, minimum - 1]) {
    assert.throws(() => write3MF([base], limit), /memory budget/);
  }
  assert.equal(decode(write3MF([base], minimum)).length, 1);
});
