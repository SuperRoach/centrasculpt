import assert from "node:assert/strict";
import test from "node:test";
import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  Vector3,
} from "three";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { installFileReader, readGlb } from "../scripts/fixtures/export-node.mjs";
import { qualityVolume } from "../scripts/fixtures/mesh-quality.mjs";
import { ExportBrowserWorker } from "../scripts/fixtures/node-export-worker.mjs";
import { ClayPathControls } from "../work/test-build/clay-path.mjs";
import { ClayStrokeSession } from "../work/test-build/clay-stroke-session.mjs";
import { exportGlbAsync } from "../work/test-build/export-client.mjs";
import {
  compactPlanarSources,
  EXPORT_MEMORY_LIMIT,
  ExportWork,
  exportAdmission,
  exportMemoryBudget,
  optimiseExportMesh,
} from "../work/test-build/export-mesh.mjs";
import { encodeExport } from "../work/test-build/glb-export.mjs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { IncrementalMesher } from "../work/test-build/mesh.mjs";
import { RadialMoveField } from "../work/test-build/move-field.mjs";
import { openSculptProject, saveSculptProject } from "../work/test-build/project.mjs";
import { MAX_PROJECT_TRIANGLES } from "../work/test-build/project-format.mjs";
import { SDFVolume } from "../work/test-build/sdf.mjs";
import { identityTransform, transformMatrix } from "../work/test-build/transform.mjs";

installFileReader();
const settings = {
  mode: "add",
  radius: 0.14,
  strength: 0.35,
  hardness: 0.6,
  camera: { position: [2, 2, 3], target: [0, 0, 0] },
};
const source = (p, n) => ({
  name: "fixture",
  transform: identityTransform(),
  step: 0.05,
  chunks: [{ positions: new Float32Array(p), normals: new Float32Array(n) }],
});
function fromVolume(v) {
  const m = new IncrementalMesher(v);
  m.rebuildChunks();
  return {
    m,
    s: {
      name: "SDF",
      transform: identityTransform(),
      step: v.step,
      chunks: m.snapshotUpdates().map((u) => ({
        positions: u.geometry.getAttribute("position").array,
        normals: u.geometry.getAttribute("normal").array,
      })),
    },
  };
}
const meshes = (scene) => {
  const list = [];
  scene.traverse((o) => {
    if (o.isMesh) list.push(o);
  });
  return list;
};
function componentCount(g) {
  const ids = g.index,
    parent = Int32Array.from({ length: g.getAttribute("position").count }, (_, i) => i),
    root = (i) => {
      while (parent[i] !== i) {
        parent[i] = parent[parent[i]];
        i = parent[i];
      }
      return i;
    };
  for (let i = 0; i < ids.count; i += 3) {
    const a = ids.getX(i),
      b = ids.getX(i + 1),
      c = ids.getX(i + 2);
    parent[root(b)] = root(a);
    parent[root(c)] = root(a);
  }
  return new Set(Array.from(parent, (_, i) => root(i))).size;
}
const triangle = [0, 0, 0, 1, 0, 0, 0, 1, 0],
  up = [0, 0, 1, 0, 0, 1, 0, 0, 1];
test("Fast GLB matches Three for indexed paint, transforms, layer IDs and normalized normals", async () => {
  const painted = source(triangle, [0, 0, 0, 0, 0, 2, 0, 1, 1]);
  painted.name = "Détail 色";
  painted.baseColour = "#ff8000";
  painted.layerId = "paint-1";
  painted.transform = {
    position: [1, 0.25, -0.5],
    rotation: [0.2, -0.3, 0.1],
    scale: [0.3, 0.5, 0.7],
  };
  painted.chunks[0].indices = new Uint16Array([1, 2, 0]);
  painted.chunks[0].colours = new Float32Array([1, 0, 0, 0, 0.5, 0, 0, 0, 0.7]);
  painted.chunks.push(source(triangle, up).chunks[0]);
  const sources = [painted, source(triangle, up)];
  const before = structuredClone(sources);
  const group = new Group();
  for (const s of sources) {
    const r = await optimiseExportMesh(s, "fast");
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(r.positions, 3));
    g.setAttribute("normal", new BufferAttribute(r.normals, 3));
    if (r.colours) g.setAttribute("color", new BufferAttribute(r.colours, 3));
    const m = new Mesh(
      g,
      new MeshStandardMaterial({
        color: r.colours ? 0xffffff : "#afbd94",
        vertexColors: !!r.colours,
        metalness: 0.03,
        roughness: 0.68,
      }),
    );
    m.name = s.name;
    if (s.layerId) m.userData.layerId = s.layerId;
    m.position.fromArray(s.transform.position);
    m.rotation.set(...s.transform.rotation);
    m.scale.fromArray(s.transform.scale);
    group.add(m);
  }
  const inspect = async (data) =>
    meshes((await readGlb(data)).scene).map((m) => ({
      name: m.name,
      layerId: m.userData.layerId,
      matrix: m.matrix.elements,
      attributes: Object.fromEntries(
        Object.entries(m.geometry.attributes).map(([key, attr]) => [key, attr.array]),
      ),
      color: m.material.color.toArray(),
      roughness: m.material.roughness,
      metalness: m.material.metalness,
    }));
  const baseline = await new GLTFExporter().parseAsync(group, { binary: true });
  const result = await encodeExport(sources, "fast", EXPORT_MEMORY_LIMIT);
  const reloaded = await inspect(result.data);
  assert.deepEqual(reloaded, await inspect(baseline));
  const fallback = reloaded[0].attributes.color.slice(-3);
  assert.equal(fallback[0], 1);
  assert(Math.abs(fallback[1] - 0.21586) < 1e-5);
  assert.equal(fallback[2], 0);
  await assert.rejects(
    encodeExport([{ ...painted, baseColour: "oops" }], "fast", EXPORT_MEMORY_LIMIT),
    /layer colour/,
  );
  assert.deepEqual(sources, before);
  const abort = new AbortController();
  const work = new ExportWork(
    abort.signal,
    () => true,
    ({ stage }) => {
      if (stage === "Packing GLB") abort.abort();
    },
  );
  await assert.rejects(encodeExport(sources, "fast", EXPORT_MEMORY_LIMIT, work), /cancelled/);
  for (const key of ["positions", "normals"]) {
    const invalid = structuredClone(sources);
    invalid[0].chunks[0][key][0] = NaN;
    await assert.rejects(
      encodeExport(invalid, "fast", EXPORT_MEMORY_LIMIT),
      /Non-finite export attributes/,
    );
  }
});
test("larger export budgets are opt-in, bounded and retain triangle safety limits", () => {
  assert.equal(exportMemoryBudget(256), EXPORT_MEMORY_LIMIT);
  assert.equal(exportMemoryBudget(384), 384 * 1024 ** 2);
  assert.equal(exportMemoryBudget(768), 768 * 1024 ** 2);
  assert.equal(exportMemoryBudget(1024), 1024 ** 3);
  for (const mib of [0, -1, NaN, Infinity, 512, 1025, 257])
    assert.throws(() => exportMemoryBudget(mib), /budget/);
  const s = source(new Float32Array(340_000 * 9), new Float32Array(340_000 * 9));
  assert.throws(() => exportAdmission([s], "high"), /Increase export memory/);
  assert(
    exportAdmission([s], "high", exportMemoryBudget(384)).estimatedBytes > EXPORT_MEMORY_LIMIT,
  );
  const reportedCase = source(new Float32Array(9), new Float32Array(9));
  reportedCase.chunks[0].indices = new Uint32Array(700_000 * 3);
  assert.throws(
    () => exportAdmission([reportedCase], "high", 512 * 1024 ** 2),
    /Increase export memory/,
  );
  assert.equal(
    exportAdmission([reportedCase], "high", exportMemoryBudget(768)).corners / 3,
    700_000,
  );
  reportedCase.chunks[0].indices = new Uint32Array(1_200_000 * 3);
  assert.throws(
    () => exportAdmission([reportedCase], "high", exportMemoryBudget(768)),
    /Increase export memory/,
  );
  assert.equal(
    exportAdmission([reportedCase], "high", exportMemoryBudget(1024)).corners / 3,
    1_200_000,
  );
  reportedCase.chunks[0].indices = new Uint32Array(1_200_001 * 3);
  assert.throws(
    () => exportAdmission([reportedCase], "high", exportMemoryBudget(1024)),
    /Too many triangles/,
  );
});
test("Fast GLB and STL admit the viewport limit across layers and reject over-budget work before copying", async () => {
  assert.equal(MAX_PROJECT_TRIANGLES, 3_500_000);
  const indexed = (n) => {
    const s = source(triangle, up);
    s.chunks[0].indices = new Uint16Array(n * 3);
    return s;
  };
  const sources = [indexed(3_000_000), indexed(500_000)];
  const high = exportMemoryBudget(768);
  const glb = exportAdmission(sources, "fast", high, "glb");
  const stl = exportAdmission(sources, "fast", high, "stl");
  assert.equal(glb.corners, MAX_PROJECT_TRIANGLES * 3);
  const snapshot = glb.corners * 2 + 2 * (4096 + 1024 + 2 * 9 * 4);
  assert.equal(glb.estimatedBytes, snapshot + glb.corners * 44);
  assert.equal(stl.estimatedBytes, snapshot + glb.corners * 48);
  for (const quality of ["standard", "high"]) {
    assert.throws(() => exportAdmission(sources, quality, high), /Too many triangles/);
  }
  // Only the GLB fits here. STL validation must be accounted for before the worker snapshot.
  await assert.rejects(
    exportGlbAsync(sources, "fast", { maxBytes: glb.estimatedBytes, stlMM: 100 }),
    /Not enough memory/,
  );
  for (const stlMM of [undefined, 100]) {
    for (const mib of [256, 384]) {
      await assert.rejects(
        exportGlbAsync(sources, "fast", { maxBytes: exportMemoryBudget(mib), stlMM }),
        /Not enough memory.*Advanced settings/,
      );
    }
    await assert.rejects(
      exportGlbAsync([...sources, source(triangle, up)], "fast", { maxBytes: high, stlMM }),
      /Too many triangles.*3500001.*3500000.*Export fewer layers/,
    );
  }
});
const area = (r) => {
  let sum = 0;
  const t = r.indices ?? Uint32Array.from({ length: r.positions.length / 3 }, (_, i) => i),
    p = r.positions;
  for (let i = 0; i < t.length; i += 3) {
    const a = new Vector3().fromArray(p, t[i] * 3),
      b = new Vector3().fromArray(p, t[i + 1] * 3),
      c = new Vector3().fromArray(p, t[i + 2] * 3);
    sum += b.sub(a).cross(c.sub(a)).length() / 2;
  }
  return sum;
};
test("Welding treats signed zero as equal and preserves exact paint seams on collisions", async () => {
  const mesh = source(triangle, up);
  const first = mesh.chunks[0];
  first.colours = new Float32Array(9);
  const reversed = structuredClone(first);
  reversed.positions[0] = -0;
  reversed.indices = new Uint16Array([2, 1, 0]);
  mesh.chunks.push(reversed);
  // These colours fall in the same hash bucket but are distinct Float32 values.
  for (let i = 1; i <= 12; i++) {
    mesh.chunks.push({ ...first, colours: new Float32Array(9).fill(i * 1e-10) });
  }
  for (const quality of ["standard", "high"]) {
    const result = await optimiseExportMesh(mesh, quality);
    assert.equal(result.stats.removedDuplicate, 1);
    assert.equal(result.stats.triangles, 13);
    assert.equal(result.stats.vertices, 39);
    assert.deepEqual(
      result.colours,
      new Float32Array(mesh.chunks.filter((c) => c !== reversed).flatMap((c) => [...c.colours])),
    );
  }
});
test("Standard welds exact chunk positions, removes duplicate/degenerate faces and repairs reversed winding", async () => {
  const s = source(
    [...triangle, ...triangle, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, -1, 0, 1, 0, 0],
    [...up, ...up, ...up, ...up],
  );
  // Reverse last triangle: SDF normals point +Z.
  s.chunks[0].positions.set([0, 0, 0, 1, 0, 0, 0, -1, 0], 27);
  const before = s.chunks[0].positions.slice(),
    r = await optimiseExportMesh(s, "standard");
  assert.equal(r.stats.removedDuplicate, 1);
  assert.equal(r.stats.removedDegenerate, 1);
  assert.equal(r.stats.flipped, 1);
  assert.equal(r.stats.vertices, 4);
  assert.equal(r.stats.triangles, 2);
  assert.equal(r.stats.inconsistentEdges, 0);
  assert.deepEqual(s.chunks[0].positions, before);
  for (let i = 2; i < r.normals.length; i += 3) assert.equal(r.normals[i], 1);
});
test("welding crosses chunks but never quantises close disconnected thin surfaces", async () => {
  const s = source(triangle, up);
  s.chunks.push({
    positions: new Float32Array(triangle.map((v, i) => (i % 3 === 2 ? v + 1e-7 : v))),
    normals: new Float32Array(up),
  });
  const r = await optimiseExportMesh(s, "standard");
  assert.equal(r.stats.vertices, 6);
  assert.equal(r.stats.triangles, 2);
  assert.equal(r.stats.boundaryEdges, 6);
});
test("Boolean chunk compaction preserves seam winding when a patch gradient points inward", async () => {
  const s = source([0, 0, 0, 1, 0, 0, 0, 1, 0], [0, 0, 1, 0, 0, 1, 0, 0, 1]);
  s.chunks.push({
    positions: new Float32Array([1, 0, 0, 1, 1, 0, 0, 1, 0]),
    normals: new Float32Array([0, 0, -1, 0, 0, -1, 0, 0, -1]),
  });
  const before = s.chunks.map((c) => c.positions.slice());
  const compact = await compactPlanarSources([s], 256 * 1024 ** 2);
  for (let i = 0; i < before.length; i++) {
    assert.deepEqual(compact.sources[0].chunks[i].positions, before[i]);
    assert.deepEqual(s.chunks[i].positions, before[i]);
  }
  const { validatePrintMesh } = await import("../work/test-build/stl-export.mjs");
  const report = await validatePrintMesh(
    new Float32Array(compact.sources[0].chunks.flatMap((c) => [...c.positions])),
  );
  assert.equal(report.inconsistentEdges, 0);
  assert.equal(report.boundaryEdges, 4);
});
for (const kind of ["sphere", "box", "triangular-prism", "pyramid"])
  test(`${kind}: all presets preserve dimensions, winding and closed topology; High planar error bounded`, async () => {
    const { volume, field } = qualityVolume(64, kind),
      { m, s } = fromVolume(volume),
      bytes = volume.values.slice();
    try {
      let baseArea, baseBounds;
      for (const q of ["fast", "standard", "high"]) {
        const r = await optimiseExportMesh(s, q),
          box = new Box3().setFromArray(r.positions);
        for (let a = 0; a < 3; a++) {
          assert(Number.isFinite(box.min.getComponent(a)));
          assert(box.max.getComponent(a) - box.min.getComponent(a) > 1);
        }
        const ar = area(r);
        if (q === "fast") {
          baseArea = ar;
          baseBounds = box.clone();
        } else {
          assert.deepEqual(box.min.toArray(), baseBounds.min.toArray());
          assert.deepEqual(box.max.toArray(), baseBounds.max.toArray());
          assert(Math.abs(ar - baseArea) / baseArea < 1e-6);
          assert.equal(r.stats.boundaryEdges, 0);
          assert.equal(r.stats.nonManifoldEdges, 0);
          assert.equal(r.stats.inconsistentEdges, 0);
          assert(r.stats.maxPlanarDeviation <= volume.step * 1e-6);
        }
        for (let i = 0; i < r.positions.length; i += 3)
          assert(
            Math.abs(field({ x: r.positions[i], y: r.positions[i + 1], z: r.positions[i + 2] })) <
              volume.step * 0.5,
          );
        if (kind === "box" && q === "high") assert(r.stats.planarRemoved > 100);
      }
      assert.deepEqual(volume.values, bytes);
    } finally {
      m.dispose();
    }
  });
test("GLBs reload through independent GLTFLoader with indexed meshes, native layer transforms and meter scale", async () => {
  const { volume } = qualityVolume(33, "sphere"),
    c = new IndependentLayers(createBaseProject(volume, settings));
  try {
    c.setActiveTransform({
      position: [2, -0.3, 1],
      rotation: [0.4, 0.2, -0.3],
      scale: [1.7, 1.7, 1.7],
    });
    const before = saveSculptProject(c.project),
      sources = c.exportSources();
    for (const q of ["fast", "standard", "high"]) {
      const r = await encodeExport(sources, q, 256 * 1024 ** 2),
        loaded = await readGlb(r.data),
        mesh = meshes(loaded.scene)[0];
      assert.equal(mesh.name, c.active.layer.name);
      loaded.scene.updateMatrixWorld(true);
      assert(
        mesh.matrix.elements.every(
          (v, i) => Math.abs(v - transformMatrix(c.active.layer.transform).elements[i]) < 1e-6,
        ),
      );
      const box = new Box3().setFromObject(loaded.scene, true);
      assert(box.min.x > 0);
      assert.equal(!!mesh.geometry.index, q !== "fast");
      assert(new DataView(r.data).getUint32(0, true) === 0x46546c67);
      mesh.geometry.dispose();
    }
    assert.deepEqual(saveSculptProject(c.project), before);
    assert.deepEqual(openSculptProject(before).activeLayer.volume.values, volume.values);
  } finally {
    c.dispose();
  }
});
test("mirrored free Clay / constrained Straight Line preserve disconnected components, extents and exact history", async () => {
  const v = new SDFVolume(65, 1.6, false);
  v.values.fill(6.4);
  const c = new IndependentLayers(createBaseProject(v, settings));
  try {
    c.symmetry.enabled = true;
    const controls = new ClayPathControls();
    controls.straightLine = true;
    controls.axis = "y";
    const s = new ClayStrokeSession(() => c);
    s.begin(settings, controls, 0, true);
    s.sample({ x: 2, y: 0, z: 0 }, 16);
    s.sample({ x: 2.1, y: 0.3, z: 0.2 }, 64);
    s.end();
    while (s.active) s.pump();
    assert(c.active.volume.latticeMin[0] < 0);
    const before = saveSculptProject(c.project),
      sources = c.exportSources();
    const result = await encodeExport(sources, "high", 256 * 1024 ** 2),
      loaded = await readGlb(result.data),
      box = new Box3().setFromObject(loaded.scene);
    assert(box.min.x < -2);
    assert(box.max.x > 2);
    assert.equal(result.stats[0].boundaryEdges, 0);
    assert.equal(componentCount(meshes(loaded.scene)[0].geometry), 2);
    assert.equal(c.undoCount, 1);
    assert.deepEqual(saveSculptProject(c.project), before);
    meshes(loaded.scene).forEach((o) => {
      o.geometry.dispose();
    });
  } finally {
    c.dispose();
  }
});
test("hidden selected layer is excluded; visible sources stay separate and workspace transforms are excluded", async () => {
  const c = new IndependentLayers(createBaseProject(new SDFVolume(17), settings)),
    workspace = new Group();
  workspace.scale.setScalar(0.3);
  workspace.position.set(4, 2, 3);
  workspace.add(c.group);
  try {
    c.create(64);
    const id = c.active.layer.id;
    c.setFlag(id, "visible", false);
    assert.equal(c.exportSources().length, 1);
    assert.equal(c.exportSources("selected").length, 0);
    c.setFlag(id, "visible", true);
    const r = await encodeExport(c.exportSources(), "standard", 256 * 1024 ** 2),
      g = await readGlb(r.data);
    assert.equal(meshes(g.scene).length, 2);
    assert(new Box3().setFromObject(g.scene).max.x < 1);
    meshes(g.scene).forEach((o) => {
      o.geometry.dispose();
    });
  } finally {
    c.dispose();
  }
});
test("Boolean output preserves its own explicit cap and native center independently of display navigation", async () => {
  const c = new IndependentLayers(createBaseProject(new SDFVolume(33), settings));
  try {
    c.create(64, false, "dense");
    c.setActiveTransform({ ...identityTransform(), position: [0.6, 0, 0] });
    c.setOperation(c.active.layer.id, "difference");
    c.composite.setQuality(64);
    await c.composite.flush();
    const sources = c.composite.exportSources(),
      before = c.project.layerStack.layers.map((l) => l.volume.values.slice());
    for (const q of ["fast", "standard", "high"]) {
      const r = await encodeExport(sources, q, 256 * 1024 ** 2),
        g = await readGlb(r.data);
      assert.equal(meshes(g.scene).length, 1);
      assert.equal(r.stats[0].nonManifoldEdges, 0);
      assert.equal(c.composite.stats.resolution, 64);
      meshes(g.scene).forEach((o) => {
        o.geometry.dispose();
      });
    }
    c.project.layerStack.layers.forEach((l, i) => {
      assert.deepEqual(l.volume.values, before[i]);
    });
  } finally {
    c.dispose();
  }
});
test("source guard rejects active/pending Move and source mutation; memory/triangle limits reject before snapshot", async () => {
  const c = new IndependentLayers(createBaseProject(new SDFVolume(17), settings));
  try {
    c.beginStroke();
    assert.throws(() => c.exportSources(), /Finish/);
    c.cancelStroke();
    const owner = {};
    c.beginPreview(owner);
    assert.throws(() => c.exportSources(), /Finish/);
    c.endPreview(owner);
    const sources = c.exportSources();
    assert.throws(() => exportAdmission(sources, "high", 1), /Not enough memory/);
    assert.throws(() => exportAdmission(sources, "fake"), /Invalid/);
    c.setActiveTransform({ ...identityTransform(), position: [0.1, 0, 0] });
    await assert.rejects(exportGlbAsync(sources, "standard"), /source changed/);
  } finally {
    c.dispose();
  }
});
test("cancel during cooperative cleaning keeps buffers unchanged and invalid normals fail clearly", async () => {
  const { volume } = qualityVolume(64, "sphere"),
    { m, s } = fromVolume(volume),
    abort = new AbortController(),
    before = s.chunks.map((c) => c.positions.slice());
  try {
    await assert.rejects(
      optimiseExportMesh(
        s,
        "high",
        new ExportWork(
          abort.signal,
          () => true,
          () => abort.abort(),
        ),
      ),
      /cancelled/,
    );
    s.chunks.forEach((c, i) => {
      assert.deepEqual(c.positions, before[i]);
    });
    const invalid = source(triangle, [0, 0, 0, 0, 0, 0, 0, 0, 0]);
    await assert.rejects(optimiseExportMesh(invalid, "standard"), /undefined surface normal/);
  } finally {
    m.dispose();
  }
});
test("real worker: independent GLB roundtrip, cancellation, unchanged transferred source buffers and retry", async () => {
  const old = globalThis.Worker;
  globalThis.Worker = ExportBrowserWorker;
  const { volume } = qualityVolume(64, "box"),
    { m, s } = fromVolume(volume);
  try {
    const before = s.chunks.map((c) => c.positions.slice()),
      abort = new AbortController();
    const pending = exportGlbAsync([s], "high", {
      signal: abort.signal,
      progress: (p) => {
        if (p.stage !== "Snapshotting committed surface") abort.abort();
      },
    });
    await assert.rejects(pending, /cancelled/);
    assert(ExportBrowserWorker.terminated > 0);
    s.chunks.forEach((c, i) => {
      assert.deepEqual(c.positions, before[i]);
    });
    const r = await exportGlbAsync([s], "high");
    assert.equal(r.backend, "worker");
    assert(r.stats[0].planarRemoved > 100);
    const loaded = await readGlb(r.data);
    assert.equal(meshes(loaded.scene).length, 1);
    meshes(loaded.scene).forEach((o) => {
      o.geometry.dispose();
    });
  } finally {
    globalThis.Worker = old;
    m.dispose();
  }
});

for (const interaction of ["non-elastic", "elastic", "twist"])
  test(`${interaction}: only completed authoritative Move is exported, then reloads in all presets`, async () => {
    const c = new IndependentLayers(createBaseProject(new SDFVolume(33), settings)),
      owner = {},
      field = new RadialMoveField();
    try {
      field.configure(interaction === "elastic" ? "elastic" : "non-elastic");
      field.capture(new Vector3(0, 0, 0.85), 0.25, 2, 1);
      if (interaction === "twist") {
        field.interaction = "twist";
        field.setRotation(new Vector3(0, 1, 0), 0.4);
      } else field.setDisplacement(new Vector3(0.08, 0, 0.08));
      c.beginPreview(owner);
      const commit = c.commitMove(owner, field, new AbortController().signal, () => {});
      assert.throws(() => c.exportSources(), /Finish/);
      assert(await commit);
      c.endPreview(owner);
      const before = saveSculptProject(c.project);
      for (const q of ["fast", "standard", "high"]) {
        const r = await encodeExport(c.exportSources(), q, 256 * 1024 ** 2),
          loaded = await readGlb(r.data);
        assert.equal(meshes(loaded.scene).length, 1);
        assert.equal(r.stats[0].inputTriangles, c.active.triangles);
        assert.equal(r.stats[0].inconsistentEdges, 0);
        meshes(loaded.scene).forEach((o) => {
          o.geometry.dispose();
        });
      }
      assert.deepEqual(saveSculptProject(c.project), before);
      assert.equal(c.undoCount, 1);
    } finally {
      c.endPreview(owner);
      c.dispose();
    }
  });

test("closed non-manifold edge input rejects cleaned export instead of silently producing invalid topology", async () => {
  const s = source(
    [...triangle, 0, 0, 0, 1, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    [...up, ...up, ...up],
  );
  await assert.rejects(optimiseExportMesh(s, "standard"), /non-manifold/);
});
test("large actual worker export preserves count and source buffers; cancellation during packing prevents delivery", async () => {
  const old = globalThis.Worker;
  globalThis.Worker = ExportBrowserWorker;
  const { volume } = qualityVolume(128, "sphere"),
    { m, s } = fromVolume(volume);
  try {
    const abort = new AbortController();
    await assert.rejects(
      exportGlbAsync([s], "standard", {
        signal: abort.signal,
        progress: (p) => {
          if (p.stage === "Packing GLB") abort.abort();
        },
      }),
      /cancelled/,
    );
    const r = await exportGlbAsync([s], "standard");
    assert.equal(r.stats[0].triangles, m.triangles);
    assert(r.stats[0].vertices < r.stats[0].triangles);
    assert.equal(r.stats[0].boundaryEdges, 0);
    assert.equal(
      s.chunks.reduce((n, c) => n + c.positions.length / 9, 0),
      m.triangles,
    );
  } finally {
    globalThis.Worker = old;
    m.dispose();
  }
});
