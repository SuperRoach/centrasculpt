import assert from "node:assert/strict";
import test from "node:test";
import { Raycaster, Vector3 } from "three";
import { readGlb } from "../scripts/fixtures/export-node.mjs";
import { ExportBrowserWorker } from "../scripts/fixtures/node-export-worker.mjs";
import { AdaptiveDetail, detailBox } from "../work/test-build/adaptive-detail.mjs";
import { exportNeedsEvaluation, prepareBooleanExport } from "../work/test-build/boolean-export.mjs";
import { newClayVolume } from "../work/test-build/clay-volume.mjs";
import { exportGlbAsync } from "../work/test-build/export-client.mjs";
import { exportAdmission } from "../work/test-build/export-mesh.mjs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { createBaseProject, SdfLayer } from "../work/test-build/layers.mjs";
import {
  MAX_PROJECT_TRIANGLES,
  openSculptProject,
  saveSculptProject,
} from "../work/test-build/project.mjs";
import { rebuildProjectMeshes } from "../work/test-build/project-staging.mjs";
import { sculptPaint } from "../work/test-build/sculpt-paint.mjs";
import { parseSTL } from "../work/test-build/stl.mjs";

const settings = {
  mode: "add",
  radius: 0.22,
  strength: 0.8,
  hardness: 0.6,
  camera: { position: [2, 2, 3], target: [0, 0, 0] },
};
const centre = { x: 0, y: 0, z: 0.85 };
function editor(
  t,
  project = createBaseProject(newClayVolume(32), structuredClone(settings)),
  defer = false,
) {
  const e = new IndependentLayers(project, undefined, defer);
  e.growthLimits = { maxTransientBytes: 64 * 1024 ** 2 };
  t.after(() => e.dispose());
  return e;
}
async function brush(e) {
  const v = e.active.volume,
    d = e.active.layer.adaptive;
  return (
    await AdaptiveDetail.create(e, d?.box ?? detailBox(v, centre, 6), d?.factor ?? 4, {
      pause: async () => {},
    })
  ).attach();
}
function cut(p) {
  p.begin();
  assert(p.dab(centre, p.fine.step * 2.7, "subtract", p.fine.step * 0.58));
}
function pick(e) {
  const { surface } = e.active;
  surface.group.updateWorldMatrix(true, true);
  const ray = new Raycaster(new Vector3(0, 0, 2), new Vector3(0, 0, -1));
  const candidates = [];
  surface.spatial.ray(ray.ray, candidates);
  const a = ray.intersectObjects(candidates, false)[0].point.z;
  const b = ray.intersectObject(surface.group, true)[0].point.z;
  assert.equal(a, b);
  return a;
}
function checkMesh(e) {
  const r = e.active,
    view = r.adaptiveSurface;
  assert.equal(view.record, r.layer.adaptive);
  const group = new Set(r.surface.group.children.map((m) => m.geometry));
  const parts = view.parts.filter((p) => p.geometry);
  assert.equal(group.size, parts.length);
  const [source] = e.exportSources("selected");
  assert.equal(source.step, r.volume.step / view.factor);
  assert.equal(source.chunks.length, parts.length);
  assert.equal(exportAdmission([source], "fast").corners, 3 * r.displayTriangles);
  for (const [i, { geometry: g }] of parts.entries()) {
    assert(group.has(g));
    assert.equal(source.chunks[i].positions, g.attributes.position.array);
    assert.equal(source.chunks[i].normals, g.attributes.normal.array);
    assert.equal(source.chunks[i].indices, g.index?.array);
  }
  return source;
}

test("main surface replaces coarse picking and cancellation, undo, native reopen and pressure preserve the committed hit", async (t) => {
  const e = editor(t),
    base = pick(e),
    group = e.active.surface.group;
  const old = e.exportSources()[0];
  const p = await brush(e),
    initial = pick(e);
  assert(!old.current());
  cut(p);
  const changed = pick(e);
  assert(changed < initial && changed < base);
  assert.throws(() => e.exportSources(), /finish local detail/i);
  p.cancel();
  assert.equal(pick(e), initial);
  cut(p);
  assert(p.commit());
  assert(p.undo());
  assert.equal(pick(e), initial);
  assert(p.undo(true));
  assert.equal(pick(e), changed);
  const active = e.trackedBytes;
  p.dispose();
  assert.equal(group, e.active.surface.group);
  assert.equal(pick(e), changed);
  assert(e.trackedBytes < active);
  const source = checkMesh(e),
    data = saveSculptProject(e.project);
  e.undo();
  assert(!source.current());
  assert.equal(pick(e), base);
  e.growthLimits = { maxTransientBytes: 1024 };
  assert.throws(() => e.undo(true), /memory budget/);
  assert.equal(pick(e), base);
  assert(!e.active.layer.adaptive);
  e.growthLimits = { maxTransientBytes: 64 * 1024 ** 2 };
  e.undo(true);
  assert.equal(pick(e), changed);
  const r = editor(t, openSculptProject(data), true);
  let checks = 0;
  await assert.rejects(
    rebuildProjectMeshes(
      r,
      () => {},
      undefined,
      () => {
        if (++checks === 3) throw Error("staging cancelled");
      },
    ),
    /cancelled/,
  );
  assert(!r.active.adaptiveSurface);
  assert.throws(() => r.exportSources(), /unavailable/);
  await rebuildProjectMeshes(r, () => {});
  assert.equal(pick(r), changed);
  checkMesh(r);
  assert.deepEqual(saveSculptProject(r.project), data);
  r.releaseProjectDisplayMeshes();
  await rebuildProjectMeshes(r, () => {});
  assert.equal(pick(r), changed);
  r.removeLocalDetail();
  assert.equal(pick(r), base);
  r.undo();
  assert.equal(pick(r), changed);
});

test("real STL and GLB workers preserve the fine recess, seam topology, indices, painted vertices and transforms", async (t) => {
  const worker = globalThis.Worker;
  globalThis.Worker = ExportBrowserWorker;
  t.after(() => {
    globalThis.Worker = worker;
  });
  const e = editor(t);
  const v = e.active.volume;
  const id = v.index(16, 16, 24);
  sculptPaint(v).channels[0].write(id, 0.22);
  sculptPaint(v).channels[3].write(id, 0.66);
  const p = await brush(e);
  cut(p);
  p.commit();
  p.dispose();
  const height = pick(e);
  const layer = e.active.layer;
  layer.transform = { ...layer.transform, position: [0.22, -0.11, 0.33] };
  e.syncPresentation();
  const saved = saveSculptProject(e.project);
  const r = editor(t, openSculptProject(saved));
  const source = checkMesh(r);
  assert(!exportNeedsEvaluation(r.project, "composite", true));
  const maxBytes = 64 * 1024 ** 2 - r.trackedBytes;
  await assert.rejects(exportGlbAsync([source], "fast", { maxBytes: 256 }), /memory/);
  const signal = AbortSignal.abort();
  await assert.rejects(exportGlbAsync([source], "fast", { maxBytes, signal }), /cancelled/);
  const glb = await exportGlbAsync([source], "fast", { maxBytes });
  const loaded = await readGlb(glb.data);
  let mesh;
  loaded.scene.traverse((m) => {
    if (m.isMesh) mesh = m;
  });
  assert(mesh.geometry.attributes.color);
  assert.deepEqual(mesh.position.toArray(), layer.transform.position);
  const pos = mesh.geometry.attributes.position.array;
  let offset = 0;
  for (const chunk of source.chunks)
    for (const i of chunk.indices) {
      const n = 3 * i;
      assert.equal(pos[offset++], chunk.positions[n]);
      assert.equal(pos[offset++], chunk.positions[n + 1]);
      assert.equal(pos[offset++], chunk.positions[n + 2]);
    }
  assert.equal(offset, pos.length);
  const stl = await exportGlbAsync(r.exportSources("selected", false), "fast", {
    stlMM: 100,
    maxBytes,
  });
  assert.equal(stl.report.triangles, r.active.displayTriangles);
  for (const key of [
    "boundaryEdges",
    "nonManifoldEdges",
    "inconsistentEdges",
    "degenerateTriangles",
  ])
    assert.equal(stl.report[key], 0, key);
  const xyz = parseSTL(new Uint8Array(stl.data));
  assert.equal(xyz.length, r.active.displayTriangles * 9);
  // Probe the STL itself at the pole. The two unchanged equatorial axes
  // set the physical scale, and the opposite pole is still coarse clay.
  const { BufferGeometry, BufferAttribute, Mesh, Box3 } = await import("three");
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(xyz, 3));
  const output = new Mesh(geometry);
  const bounds = new Box3().setFromObject(r.active.surface.group, true);
  const ray = new Raycaster(new Vector3(0, 0, 100), new Vector3(0, 0, -1));
  const z = ray.intersectObject(output)[0].point.z;
  const centreZ = bounds.getCenter(new Vector3()).z;
  const scale = 100 / Math.max(...bounds.getSize(new Vector3()).toArray());
  assert(Math.abs(z - (height + layer.transform.position[2] - centreZ) * scale) < 1e-4);
  assert.deepEqual(saveSculptProject(r.project), saved);
  assert(source.current());
  geometry.dispose();
  output.material.dispose();
});

test("nonactive and hidden adaptive layers rebuild independently, and Boolean evaluation cannot silently coarsen them", async (t) => {
  const e = editor(t),
    p = await brush(e);
  cut(p);
  p.commit();
  p.dispose();
  const first = e.active.layer;
  first.visible = false;
  e.project.layerStack.insert(new SdfLayer(newClayVolume(32, false, "dense")));
  const r = editor(t, openSculptProject(saveSculptProject(e.project)));
  assert.equal(r.exportSources().length, 1);
  assert(r.runtime(first.id).adaptiveSurface);
  r.setFlag(first.id, "visible", true);
  assert.equal(r.exportSources().length, 2);
  assert(exportNeedsEvaluation(r.project, "composite", true));
  await assert.rejects(prepareBooleanExport(r, r.project), /local detail/);
  r.select(first.id);
  checkMesh(r);
});

test("a hidden layer's local detail still consumes the budget when adding another sculpt", async (t) => {
  const e = editor(t);
  const r = e.active;
  const p = await brush(e);
  cut(p);
  assert(p.commit());
  p.dispose();
  assert(r.layer.adaptive.extraTriangles > 0);
  assert(!e.canRefineLayer(r.layer));
  const second = e.create(64, false, "sparse");
  e.setFlag(r.layer.id, "visible", false);
  // Reserve just enough room for a second 64³ sphere, except for the hidden patch.
  r.triangles = MAX_PROJECT_TRIANGLES - 2 * e.active.triangles;
  assert(e.sparseDiagnostics().remainingTriangles < e.active.triangles);
  assert.throws(() => e.create(64, false, "sparse"), /project triangle limit/);
  assert.equal(e.active.layer, second);
  assert.equal(e.project.layerStack.layers.length, 2);
});
