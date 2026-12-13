import assert from "node:assert/strict";
import { Box3, DoubleSide, Mesh, MeshBasicMaterial, Raycaster, Vector3 } from "three";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { exportPartSTL } from "../work/test-build/assembly-tools.mjs";
import { DEFAULT_ENCLOSURE } from "../work/test-build/enclosure-recipe.mjs";
import { encodeExport } from "../work/test-build/glb-export.mjs";
import { physicalGLBSources } from "../work/test-build/physical-units.mjs";
import { encodeSTL, validatePrintMesh } from "../work/test-build/stl-export.mjs";
import { installFileReader, readGlb } from "./fixtures/export-node.mjs";
import { createHeadlessEditor } from "./headless-enclosure.mjs";

installFileReader();
const { layers, api } = createHeadlessEditor();
try {
  const { base, lid } = (
    await api.enclosure.create(DEFAULT_ENCLOSURE, { expectedRevision: api.revision })
  ).value.partIds;
  const { ids } = layers.sculptRegions(
    base,
    ["-X", "+X"].map((face, i) => ({
      name: "Grip " + face,
      face,
      operation: i ? "difference" : "union",
      sizeMm: 10,
      resolution: i ? 128 : 64,
    })),
    { expectedRevision: api.revision },
  );
  for (const id of ids) {
    layers.select(id);
    layers.beginStroke();
    layers.applyStrokeLocal({ x: 0, y: 0, z: 0 }, 0.42, "add", 1, 0.01, 1);
    layers.finishStroke();
    while (layers.active.mesher.pendingChunks) layers.active.rebuild();
  }
  const span = {};
  for (const id of [base, lid]) {
    let scene;
    const { data, report: r } = await exportPartSTL(
      layers,
      id,
      undefined,
      "high",
      512 * 1024 ** 2,
      undefined,
      192,
      {
        encode: async (s, q, b, target, work) => {
          const glb = await encodeExport(
            physicalGLBSources(s, layers.display.precision.millimetresPerUnit),
            q,
            b,
          );
          scene = (await readGlb(glb.data)).scene;
          scene.scale.setScalar(1000);
          return encodeSTL(s, q, b, target, work);
        },
      },
    );
    console.log({
      part: id === base ? "base" : "lid",
      id,
      step: r.effectiveResolutionMM,
      triangles: r.triangles,
      components: r.components,
      edges: [r.boundaryEdges, r.nonManifoldEdges, r.inconsistentEdges],
      warnings: r.warnings,
    });
    span[id] = [];
    for (const obj of [scene, new Mesh(new STLLoader().parse(data), new MeshBasicMaterial())]) {
      obj.updateMatrixWorld(true);
      obj.traverse((o) => {
        if (o.isMesh) o.material.side = DoubleSide;
      });
      const box = new Box3().setFromObject(obj),
        size = box.getSize(new Vector3()).toArray();
      assert.ok(size.every((x, i) => Math.abs(x - r.dimensions[i]) < 0.01));
      // Check the reloaded triangles independently of the encoder's report.
      const buffers = [];
      obj.traverse((o) => {
        if (!o.isMesh) return;
        const geometry = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
        geometry.applyMatrix4(o.matrixWorld);
        buffers.push(geometry.getAttribute("position").array);
        geometry.dispose();
      });
      const vertices = new Float32Array(buffers.reduce((sum, b) => sum + b.length, 0));
      let offset = 0;
      for (const b of buffers) {
        vertices.set(b, offset);
        offset += b.length;
      }
      const topology = await validatePrintMesh(vertices);
      console.log({
        components: topology.components,
        boundaries: topology.boundaryEdges,
        nonManifold: topology.nonManifoldEdges,
        winding: topology.inconsistentEdges,
        inverted: topology.invertedComponents,
      });
      assert.equal(topology.components, 1);
      assert.equal(
        topology.boundaryEdges +
          topology.nonManifoldEdges +
          topology.inconsistentEdges +
          topology.invertedComponents,
        0,
      );
      // STL is re-centred. Compare widths in the mating band, not absolute X.
      const y = id === base ? box.max.y - 2 : box.min.y + 2;
      const hits = new Raycaster(new Vector3(-50, y, 0.125), new Vector3(1, 0, 0))
        .intersectObject(obj, true)
        .map((h) => h.point.x);
      console.log({ size, hits });
      assert.equal(hits.length, 4);
      span[id].push(id === base ? hits[2] - hits[1] : hits[3] - hits[0]);
    }
  }
  console.log(
    "clearance mm GLB STL",
    span[base].map((v, i) => (v - span[lid][i]) / 2),
  );
  for (const [i, width] of span[base].entries())
    assert.ok(Math.abs((width - span[lid][i]) / 2 - DEFAULT_ENCLOSURE.lid.clearanceMm) < 0.01);
} finally {
  layers.dispose();
}
