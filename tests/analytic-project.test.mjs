import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { RecoveryBrowserWorker } from "../scripts/fixtures/node-recovery-worker.mjs";
import { fillThreeAndHalfMillion } from "../scripts/fixtures/sculpt-capacity.mjs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { LayerStack, SculptProject, SdfLayer } from "../work/test-build/layers.mjs";
import { importNative, renameNative } from "../work/test-build/library-codec.mjs";
import { evaluatePrimitive } from "../work/test-build/parametric-primitive.mjs";
import {
  ANALYTIC_PROJECT_VERSION,
  assertProjectTriangleBudget,
  MAX_PROJECT_LAYERS,
  MAX_PROJECT_TRIANGLES,
  openSculptProject,
  saveSculptProject,
} from "../work/test-build/project.mjs";
import { validateSparseVoxels, validateVoxels } from "../work/test-build/project-validation.mjs";
import { encodeRecovery } from "../work/test-build/recovery-client.mjs";
import { sculptMask } from "../work/test-build/sculpt-mask.mjs";
import { sculptPaint } from "../work/test-build/sculpt-paint.mjs";
import { SDFVolume } from "../work/test-build/sdf.mjs";
import { MAX_SDF_PAGES, SparseSDFVolume } from "../work/test-build/sparse-sdf.mjs";

const settings = {
  mode: "add",
  radius: 0.12,
  strength: 0.5,
  hardness: 0.5,
  camera: { position: [2, 2, 3], target: [0, 0, 0] },
};
function sourceVolume(source, resolution) {
  const generator = evaluatePrimitive(source, resolution, 63 ** 3);
  let result = generator.next();
  while (!result.done) result = generator.next();
  return result.value;
}
function mixed(sculpt = new SdfLayer(new SDFVolume(17), { name: "Sculpt" })) {
  const primitive = { kind: "box", width: 0.5, height: 0.4, depth: 0.5, cornerRadius: 0.02 };
  const analytic = new SdfLayer(sourceVolume(primitive, 33), {
    name: "Analytic",
    order: 1,
    primitive,
    visible: false,
    locked: true,
  });
  analytic.transform.position = [0.4, 0, 0];
  sculpt.booleanModifiers = [
    { id: "trim", operation: "difference", sourceId: analytic.id, enabled: true },
  ];
  const project = new SculptProject(new LayerStack([sculpt, analytic]), settings);
  project.layerStack.hierarchy.reparent(analytic.id, sculpt.id);
  return project;
}
function header(buffer) {
  const view = new DataView(buffer);
  const size = view.getUint32(12, true);
  return {
    version: view.getUint32(8, true),
    meta: JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 16, size))),
    payload: new Uint8Array(buffer, 16 + size),
  };
}
function mutate(data, edit) {
  const { meta, payload } = header(data);
  edit(meta);
  const json = new TextEncoder().encode(JSON.stringify(meta));
  const out = new Uint8Array(16 + json.length + payload.length);
  out.set(new Uint8Array(data, 0, 16));
  new DataView(out.buffer).setUint32(12, json.length, true);
  out.set(json, 16);
  out.set(payload, 16 + json.length);
  return out.buffer;
}
function compare(expected, actual) {
  for (const [i, layer] of expected.layerStack.layers.entries()) {
    const loaded = actual.layerStack.layers[i];
    assert.deepEqual(loaded.metadata(), layer.metadata());
    assert.deepEqual(loaded.transform, layer.transform);
    assert.deepEqual(loaded.volume.dimensions, layer.volume.dimensions);
    assert.deepEqual(loaded.volume.latticeMin, layer.volume.latticeMin);
    assert.deepEqual(loaded.volume.voxelSize, layer.volume.voxelSize);
    assert.deepEqual(loaded.volume.values, layer.volume.values);
    assert.deepEqual(sculptMask(loaded.volume).snapshot(), sculptMask(layer.volume).snapshot());
    assert.deepEqual(sculptPaint(loaded.volume).snapshot(), sculptPaint(layer.volume).snapshot());
  }
}

test("mixed native storage reconstructs exact caches and preserves paint, masks, hierarchy and Booleans", () => {
  const project = mixed();
  for (const { volume } of project.layerStack.layers) {
    sculptMask(volume).uniform(1);
    sculptMask(volume).write(300, 0.25);
    sculptPaint(volume).channels[0].write(200, 0.2);
    sculptPaint(volume).channels[3].write(200, 0.4);
  }
  const data = saveSculptProject(project);
  const { version, meta } = header(data);
  assert.equal(version, ANALYTIC_PROJECT_VERSION);
  assert.equal(meta.layers[0].voxelCount, 17 ** 3);
  assert.equal(meta.layers[1].voxelCount, 0);
  assert.equal(meta.layers[1].source.encoding, "primitive-sdf-v1");
  const progress = [];
  compare(
    project,
    openSculptProject(data, (...args) => progress.push(args)),
  );
  assert.deepEqual(progress, [
    [1, 2],
    [2, 2],
  ]);
});

test("v2 sculpt remains lossless when saved alongside an analytic source", () => {
  const original = Uint8Array.from(
    readFileSync(new URL("./fixtures/legacy-v2.form", import.meta.url)),
  ).buffer;
  const reopened = openSculptProject(original);
  const voxelOnly = saveSculptProject(reopened);
  assert.equal(header(voxelOnly).version, 24);
  compare(reopened, openSculptProject(voxelOnly));
  const project = mixed(reopened.activeLayer);
  const compacted = saveSculptProject(project);
  compare(project, openSculptProject(compacted));
});

test("signed-zero mismatches fall back to exact voxel persistence and edited clay is stored whole", () => {
  const project = mixed();
  const [sculpt, analytic] = project.layerStack.layers;
  sculpt.volume.values[601] += 0.01;
  analytic.primitive = { kind: "box", width: 1, height: 1, depth: 1 };
  analytic.primitiveOriginal = analytic.primitive;
  // Pick widths that put the surface on a lattice coordinate.
  const volume = sourceVolume(analytic.primitive, 61);
  analytic.volume = volume;
  const index = volume.values.findIndex((v) => Object.is(v, 0));
  assert(index >= 0);
  volume.values[index] = -0;
  const reopened = openSculptProject(saveSculptProject(project));
  assert.equal(header(saveSculptProject(project)).meta.layers[1].source, undefined);
  compare(project, reopened);
  volume.values[index] = -0.001;
  assert.throws(() => saveSculptProject(project), /does not match/);
});

test("validated compact files can be renamed, duplicated and imported without touching the cache definition", () => {
  const data = saveSculptProject(mixed());
  const imported = importNative(data, "Imported").data;
  const copy = openSculptProject(renameNative(imported, "Duplicate", true));
  const original = openSculptProject(data);
  assert.equal(copy.name, "Duplicate");
  assert.notEqual(copy.id, original.id);
  assert.deepEqual(header(imported).meta.layers[1].source, header(data).meta.layers[1].source);
  assert.deepEqual(header(imported).payload, header(data).payload);
  const [sculpt, analytic] = copy.layerStack.layers;
  assert.equal(sculpt.booleanModifiers[0].sourceId, analytic.id);
  assert.equal(copy.layerStack.hierarchy.parent(analytic.id), sculpt.id);
  assert.deepEqual(analytic.volume.values, original.layerStack.layers[1].volume.values);
});

test("corrupt analytic records fail before cache reconstruction and inconsistent fields fail closed", () => {
  const data = saveSculptProject(mixed());
  const cases = [
    [
      (l) => {
        l.source.encoding = "future";
      },
      /encoding/,
    ],
    [
      (l) => {
        delete l.primitive;
        delete l.primitiveOriginal;
      },
      /source definition/,
    ],
    [
      (l) => {
        l.grid.initialResolution = 191;
      },
      /lattice|source definition/,
    ],
    [
      (l) => {
        l.grid.voxelSize[0] += 1e-12;
      },
      /source definition/,
    ],
    [
      (l) => {
        l.source.dimensions[0] *= 2;
      },
      /source definition/,
    ],
    [
      (l) => {
        l.voxelCount = 33 ** 3;
      },
      /offset/,
    ],
  ];
  for (const [corrupt, error] of cases) {
    const callbacks = [];
    assert.throws(
      () =>
        openSculptProject(
          mutate(data, (m) => corrupt(m.layers[1])),
          (i) => callbacks.push(i),
        ),
      error,
    );
    assert.deepEqual(callbacks, []);
  }
  const badCache = mutate(data, (m) => {
    m.layers[1].source.fingerprint ^= 1;
  });
  assert.throws(() => openSculptProject(badCache), /fingerprint|differs|definition/);
  assert.throws(
    () =>
      openSculptProject(data, () => {
        throw new Error("fixture cancelled");
      }),
    /fixture cancelled/,
  );
  assert.equal(openSculptProject(data).layerStack.layers.length, 2);
});

test("a v9 STL reference survives legacy open and mixed analytic migration", () => {
  const legacy = Uint8Array.from(
    readFileSync(new URL("./fixtures/legacy-v9.form", import.meta.url)),
  ).buffer;
  assert.equal(header(legacy).version, 9);
  const reopened = openSculptProject(legacy);
  const migration = mixed(reopened.activeLayer);
  migration.displayPreferences = reopened.displayPreferences;
  const compacted = openSculptProject(saveSculptProject(migration));
  compare(migration, compacted);
  assert.deepEqual(compacted.displayPreferences, reopened.displayPreferences);
});

test("native save, reopen and recovery support every modelling layer at full analytic resolution", async () => {
  const primitive = { kind: "cylinder", height: 0.06, diameter: 0.06 };
  const template = sourceVolume(primitive, 63);
  const layers = Array.from({ length: MAX_PROJECT_LAYERS }, (_, order) => {
    const volume = new SDFVolume(63, template.extent, false);
    volume.values.set(template.values);
    return new SdfLayer(volume, { primitive, order, name: "Post " + order });
  });
  const project = new SculptProject(new LayerStack(layers), settings);
  const stored = layers.map((layer) => new SdfLayer(layer.volume));
  assert.throws(() => assertProjectTriangleBudget(stored), /triangle budget/);
  assert.doesNotThrow(() => assertProjectTriangleBudget(layers));
  const data = saveSculptProject(project);
  const { meta, payload } = header(data);
  assert.equal(payload.byteLength, 0);
  assert.equal(meta.layers.length, MAX_PROJECT_LAYERS);
  assert(
    meta.layers.every(
      (layer) =>
        layer.grid.initialResolution === 63 && layer.source?.encoding === "primitive-sdf-v1",
    ),
  );
  const restored = openSculptProject(data);
  compare(project, restored);
  const extra = new SdfLayer(sourceVolume(primitive, 63), { primitive, order: MAX_PROJECT_LAYERS });
  assert.throws(
    () =>
      saveSculptProject(
        new SculptProject(new LayerStack([...restored.layerStack.layers, extra]), settings),
      ),
    new RegExp(`${MAX_PROJECT_LAYERS} independent layers`),
  );
  assert.throws(
    () =>
      openSculptProject(
        mutate(data, (m) => {
          while (m.layers.length <= MAX_PROJECT_LAYERS) m.layers.push(m.layers[0]);
        }),
      ),
    /layer count/,
  );
  const priorWorker = globalThis.Worker;
  const editor = new IndependentLayers(project);
  globalThis.Worker = RecoveryBrowserWorker;
  try {
    const checkpoint = await encodeRecovery(
      editor,
      settings,
      undefined,
      undefined,
      new AbortController().signal,
      () => true,
    );
    assert.deepEqual(checkpoint.data, data);
    assert.equal(editor.backgroundBytes, 0);
    assert.equal(RecoveryBrowserWorker.active, 0);
    compare(project, openSculptProject(checkpoint.data));
  } finally {
    editor.dispose();
    globalThis.Worker = priorWorker;
  }
});

test("native save and reopen admit exactly 3.5 million triangles including hidden layers", () => {
  assert.equal(MAX_PROJECT_TRIANGLES, 3_500_000);
  const clay = new SparseSDFVolume(109);
  const hidden = new SDFVolume(5, 1.6, false);
  hidden.values.fill(1);
  fillThreeAndHalfMillion(clay, hidden);
  assert.equal(
    validateSparseVoxels(clay) + validateVoxels(hidden.values, hidden.dimensions, hidden.extent),
    MAX_PROJECT_TRIANGLES,
  );
  const layers = [new SdfLayer(clay), new SdfLayer(hidden, { order: 1, visible: false })];
  const project = new SculptProject(new LayerStack(layers), settings);
  assert.doesNotThrow(() => assertProjectTriangleBudget(layers));
  const data = saveSculptProject(project);
  const restored = openSculptProject(data);
  assert.deepEqual(new Uint8Array(saveSculptProject(restored)), new Uint8Array(data));

  const index = hidden.index(3, 3, 3);
  hidden.writeVoxel(index, -0.1);
  assert.throws(() => assertProjectTriangleBudget(layers), /triangle budget/);
  assert.throws(() => saveSculptProject(project), /triangle budget/);
  const { meta, payload } = header(data);
  const offset = payload.byteOffset + 4 * (meta.layers[1].voxelOffset + index);
  new DataView(data).setFloat32(offset, -0.1, true);
  assert.throws(() => openSculptProject(data), /triangle budget/);

  // Refill the missing sample in the sparse layer, then exceed the cap by one more.
  clay.writeVoxel(clay.index(107, 107, 107), -0.1);
  assert.equal(validateSparseVoxels(clay), MAX_PROJECT_TRIANGLES);
  clay.writeVoxel(clay.index(105, 107, 107), -0.1);
  assert.throws(() => assertProjectTriangleBudget([layers[0]]), /triangle import limit/);
});

test("v25 mixes signed sparse records with v24 analytic and dense layers", () => {
  const volume = new SparseSDFVolume(33, 1.6, MAX_SDF_PAGES, {
    latticeMin: [-16, 0, 0],
    dimensions: [49, 33, 33],
  });
  volume.writeVoxel(volume.index(3, 3, 3), -0.045);
  volume.writeVoxel(volume.index(10, 3, 3), -0);
  volume.writeVoxel(volume.index(48, 3, 3), 0.004);
  const project = mixed(new SdfLayer(volume, { name: "Sparse" }));
  const dense = new SdfLayer(new SDFVolume(17), { name: "Dense", order: 2 });
  project.layerStack.insert(dense, 2);
  project.layerStack.select(project.layerStack.layers[0].id);
  const data = saveSculptProject(project);
  const { version, meta } = header(data);
  assert.equal(version, 25);
  assert.equal(meta.layers[0].sparse.pageCount, 3);
  assert(meta.layers[1].source);
  assert.equal(meta.layers[2].voxelCount, 17 ** 3);
  const opened = openSculptProject(data);
  assert.deepEqual(
    new Map(opened.activeLayer.volume.residentPages()),
    new Map(volume.residentPages()),
  );
  assert.equal(opened.activeLayer.volume.getDenseView(), undefined);
  assert(Object.is(opened.activeLayer.volume.readVoxel(volume.index(10, 3, 3)), -0));
  assert.deepEqual(opened.layerStack.get(dense.id).volume.values, dense.volume.values);
  assert.equal(opened.layerStack.hierarchy.parent(meta.layers[1].id), meta.layers[0].id);

  const duplicate = importNative(data, "Signed copy");
  assert.equal(duplicate.record.version, 25);
  assert.notEqual(duplicate.record.id, project.id);
  assert.deepEqual(
    new Map(openSculptProject(duplicate.data).activeLayer.volume.residentPages()),
    new Map(volume.residentPages()),
  );

  assert.throws(() => openSculptProject(data.slice(0, -1)), /offset|length/);
  for (const [change, pattern] of [
    [(layer) => (layer.sparse.defaultValue = 1), /descriptor/],
    [(layer) => (layer.sparse.pageCount = MAX_SDF_PAGES + 1), /page budget/],
    [(layer) => (layer.sparse.pageCount = 2), /voxel offset/],
    [(layer) => (layer.grid.dimensions[1] = 2000), /grid dimensions/],
    [(layer) => (layer.grid.dimensions = [1154, 513, 513]), /Invalid layer grid dimensions/],
  ])
    assert.throws(() => openSculptProject(mutate(data, (m) => change(m.layers[0]))), pattern);

  for (const [change, pattern] of [
    [(view, i) => view.setInt32(i, -10000, true), /outside/],
    [(view, i) => view.setInt32(i + 2060, -2, true), /Duplicate or unordered/],
    [(view, i) => view.setFloat32(i + 12, Infinity, true), /non-finite/],
    [(view, i) => view.setFloat32(i + 12, -1, true), /boundary/],
    [(view, i) => view.setFloat32(i + 2 * 2060 + 16, 1, true), /non-default padding/],
  ]) {
    const invalid = data.slice(0),
      view = new DataView(invalid);
    change(view, 16 + view.getUint32(12, true));
    assert.throws(() => openSculptProject(invalid), pattern);
  }
});
