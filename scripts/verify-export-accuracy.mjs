// Use disposable copies only. One fixture and configuration per process for RSS.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { loadavg } from "node:os";
import { Ray, Vector3 } from "three";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { partSources } from "../work/test-build/assembly.mjs";
import { exportPartSTL, withExportMemory } from "../work/test-build/assembly-tools.mjs";
import { prepareBooleanExport } from "../work/test-build/boolean-export.mjs";
import { DEFAULT_ENCLOSURE } from "../work/test-build/enclosure-recipe.mjs";
import { encodeExport } from "../work/test-build/glb-export.mjs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { LayerStack, SculptProject } from "../work/test-build/layers.mjs";
import { physicalGLBSources } from "../work/test-build/physical-units.mjs";
import { openSculptProject, saveSculptProject } from "../work/test-build/project.mjs";
import { validatePrintMesh } from "../work/test-build/stl-export.mjs";
import { installFileReader, readGlb } from "./fixtures/export-node.mjs";
import { inspectSlot, slotFixture, verifySlotFaces } from "./fixtures/export-slot.mjs";
import { createHeadlessEditor } from "./headless-enclosure.mjs";

installFileReader();
const [fixture = "electronics-enclosure", mode = "baseline", offset = "0", shift = "0"] =
  process.argv.slice(2);
const offsetMM = Number(offset),
  depthShiftMM = Number(shift);
assert(
  depthShiftMM === 0 || (fixture === "slot" && mode === "faces" && Math.abs(depthShiftMM) <= 0.28),
);
assert(
  Number.isFinite(offsetMM) &&
    (offsetMM === 0 ||
      (fixture === "slot" && ["local", "faces"].includes(mode) && Math.abs(offsetMM) <= 0.28)),
);
assert(["electronics-enclosure", "grips", "rails", "slot"].includes(fixture));
assert(["baseline", "refined", "local", "faces", "256"].includes(mode));
const folder = "work/phase-11-10";
await mkdir(folder, { recursive: true });
const out = await mkdtemp(folder + "/" + fixture + "-" + mode + "-");
const cap = mode === "256" ? 256 : 192,
  refineEdges = mode === "refined",
  refineSlotFaces = mode === "faces",
  refineSlots = mode === "local" || refineSlotFaces;
const bytes = 768 * 1024 ** 2;
const sha = (data) => createHash("sha256").update(new Uint8Array(data)).digest("hex");
const file = folder + "/" + fixture + ".form";
const input = fixture === "rails" || fixture === "slot" ? null : await readFile(file);
async function testRails() {
  const { layers, api } = createHeadlessEditor();
  const result = await api.enclosure.create(
    {
      ...DEFAULT_ENCLOSURE,
      innerWidthMm: 44,
      innerDepthMm: 20,
      innerHeightMm: 10,
      wallThicknessMm: 0.8,
      floorThicknessMm: 0.8,
      cornerRadiusMm: 0,
      lid: { ...DEFAULT_ENCLOSURE.lid, type: "slide-on", thicknessMm: 1.6, clearanceMm: 0.15 },
    },
    { expectedRevision: api.revision },
  );
  assert(result.ok, JSON.stringify(result));
  return layers;
}
const layers = input
  ? new IndependentLayers(openSculptProject(Uint8Array.from(input).buffer))
  : fixture === "slot"
    ? await slotFixture(offsetMM, depthShiftMM)
    : await testRails();
const project = layers.project;
const before = sha(saveSculptProject(project)),
  history = layers.undoCount;
const mm = layers.display.precision.millimetresPerUnit;
const results = {
  load: loadavg(),
  fixture,
  mode,
  offsetMM,
  depthShiftMM,
  source: input && sha(input),
  native: before,
  parts: [],
};
if (fixture === "slot")
  await writeFile(out + "/slot.form", new Uint8Array(saveSculptProject(project)));
console.log(out);

// Check exact attribute-space GLB edges offline. Fast GLB can exceed the STL
// validator's 600k ceiling. Never change application admission for this check.
function directedEdges(p) {
  const n = p.length / 3;
  assert(n > 0 && n % 3 === 0 && n <= 3_000_000);
  const ids = new Uint32Array(n);
  const order = Uint32Array.from({ length: n }, (_, i) => i);
  const compare = (a, b) =>
    p[a * 3] - p[b * 3] || p[a * 3 + 1] - p[b * 3 + 1] || p[a * 3 + 2] - p[b * 3 + 2];
  order.sort(compare);
  let vertices = 1;
  for (let i = 1; i < n; i++) {
    if (compare(order[i - 1], order[i])) vertices++;
    ids[order[i]] = vertices - 1;
  }
  // The low bit is edge direction. Integer keys stay below 2^53.
  const edges = new Float64Array(n);
  const a = new Vector3(),
    b = new Vector3(),
    c = new Vector3(),
    cross = new Vector3();
  let volume = 0,
    degenerate = 0;
  for (let i = 0; i < n; i += 3) {
    a.fromArray(p, i * 3);
    b.fromArray(p, i * 3 + 3);
    c.fromArray(p, i * 3 + 6);
    cross.crossVectors(b.sub(a), c.sub(a));
    if (!cross.lengthSq()) degenerate++;
    volume += a.dot(cross) / 6;
    for (let k = 0; k < 3; k++) {
      const left = ids[i + k],
        right = ids[i + ((k + 1) % 3)];
      edges[i + k] =
        2 * (Math.min(left, right) * vertices + Math.max(left, right)) + Number(left > right);
    }
  }
  edges.sort();
  let badEdges = 0;
  for (let i = 0; i < n; i += 2)
    if (edges[i] % 2 || edges[i + 1] !== edges[i] + 1 || edges[i + 2] === edges[i]) badEdges++;
  return { vertices, degenerate, badEdges, volume };
}

function lines(p, centre, sections) {
  const a = new Vector3(),
    b = new Vector3(),
    c = new Vector3(),
    hit = new Vector3();
  return sections.map(({ section, hits }) => {
    const { label, halfLength, axis } = section;
    const direction = new Vector3(...axis),
      origin = new Vector3(...section.centre).add(centre).addScaledVector(direction, -halfLength);
    const ray = new Ray(origin, direction),
      intersections = [];
    for (let i = 0; i < p.length; i += 9) {
      if (
        !ray.intersectTriangle(
          a.fromArray(p, i),
          b.fromArray(p, i + 3),
          c.fromArray(p, i + 6),
          false,
          hit,
        )
      )
        continue;
      const t = hit.distanceTo(origin) - halfLength;
      if (t <= halfLength) intersections.push(t);
    }
    intersections.sort((a, b) => a - b);
    const values = intersections.filter((t, i) => i === 0 || t - intersections[i - 1] > 1e-5);
    const delta =
      values.length === hits.length
        ? Math.max(0, ...values.map((v, i) => Math.abs(v - hits[i])))
        : null;
    return { label, values, delta };
  });
}
async function glb(part, report) {
  const start = performance.now();
  const result = await withExportMemory(layers, async () => {
    const isolated = new SculptProject(
      new LayerStack(partSources(project.layerStack, part.id)),
      project.settings,
    );
    const prepared = await prepareBooleanExport(
      layers,
      isolated,
      undefined,
      false,
      undefined,
      bytes,
      cap,
      true,
      undefined,
      undefined,
      { refineEdges, refineSlots, refineSlotFaces },
    );
    try {
      const sources = physicalGLBSources(prepared.sources, mm);
      const encoded = await encodeExport(sources, "fast", prepared.availableBytes());
      return { ...encoded, profile: prepared.profile };
    } finally {
      prepared.dispose();
    }
  });
  const ms = performance.now() - start,
    peakKiB = process.resourceUsage().maxRSS;
  await writeFile(
    out + "/" + part.assemblyPart.enclosure.role + ".glb",
    new Uint8Array(result.data),
  );
  const scene = (await readGlb(result.data)).scene;
  scene.scale.setScalar(1000);
  scene.updateMatrixWorld(true);
  assert.equal(scene.children.length, 1);
  const objects = [];
  scene.traverse((obj) => {
    if (obj.isMesh) objects.push(obj);
  });
  assert.equal(objects.length, 1);
  const obj = objects[0],
    g = obj.geometry;
  assert(!g.index);
  const colours = g.getAttribute("color");
  assert(colours && colours.array.every((v) => Number.isFinite(v) && v >= 0 && v <= 1));
  assert.equal(colours.count, g.getAttribute("position").count);
  const edges = directedEdges(g.getAttribute("position").array);
  g.applyMatrix4(obj.matrixWorld);
  g.computeBoundingBox();
  const size = g.boundingBox.getSize(new Vector3()).toArray(),
    centre = g.boundingBox.getCenter(new Vector3());
  assert(size.every((v, i) => Math.abs(v - report.dimensions[i]) < 0.001));
  const sections = lines(g.getAttribute("position").array, centre, report.accuracy.sections);
  let slotCorners;
  if (fixture === "slot" && refineSlots) {
    const cutter = report.refinement.slots.patches[0].cutterId;
    const expected = layers.runtime(cutter).paintSurface.base.toArray();
    const positions = g.getAttribute("position"),
      normals = g.getAttribute("normal");
    slotCorners = 0;
    for (let i = 0; i < positions.count; i++) {
      const x = positions.getX(i) - centre.x - offsetMM,
        y = positions.getY(i) - centre.y,
        z = positions.getZ(i) - centre.z - depthShiftMM;
      if (Math.abs(y) > 0.75 || z <= 6.35 || z >= 7.65 || Math.abs(Math.abs(x) - 0.05) > 0.001)
        continue;
      assert(-Math.sign(x) * normals.getX(i) > 0.95, "Normal must point into the opening");
      for (let c = 0; c < 3; c++)
        assert(
          Math.abs(colours.array[3 * i + c] - expected[c]) < 1e-5,
          "Slot lost the cutter colour",
        );
      slotCorners++;
    }
    assert(slotCorners > 0);
  }
  const row = {
    ms,
    ...(fixture === "slot" &&
      cap === 192 && {
        slot: inspectSlot(
          g.getAttribute("position").array,
          centre,
          refineSlots,
          offsetMM,
          depthShiftMM,
        ),
      }),
    peakKiB,
    sha: sha(result.data),
    profile: result.profile,
    timings: result.timings,
    bytes: result.data.byteLength,
    triangles: g.getAttribute("position").count / 3,
    colours: colours.count,
    slotCorners,
    edges,
    size,
    centre,
    sections,
  };
  console.log(
    "GLB",
    ms,
    row.triangles,
    edges,
    "delta",
    Math.max(...sections.map((s) => s.delta ?? Infinity)),
  );
  g.dispose();
  obj.material.dispose();
  return row;
}

try {
  for (const part of project.layerStack.layers.filter((l) => l.assemblyPart?.enclosure)) {
    const role = part.assemblyPart.enclosure.role;
    if ((fixture === "grips" || fixture === "slot") && role === "lid") continue;
    global.gc?.();
    const start = performance.now();
    const result = await exportPartSTL(layers, part.id, undefined, "high", bytes, undefined, cap, {
      refineEdges,
      refineSlots,
      refineSlotFaces,
    });
    const { data, report, profile } = result;
    const row = {
      role,
      ms: performance.now() - start,
      peakKiB: process.resourceUsage().maxRSS,
      sha: sha(data),
      report,
      profile,
      timings: result.timings,
      stats: result.stats,
    };
    results.parts.push(row);
    await writeFile(out + "/" + role + ".stl", new Uint8Array(data));
    const mesh = new STLLoader().parse(data);
    const p = mesh.getAttribute("position").array;
    const check = await validatePrintMesh(p);
    assert.equal(check.components, 1);
    for (const key of [
      "boundaryEdges",
      "nonManifoldEdges",
      "inconsistentEdges",
      "invertedComponents",
      "degenerateTriangles",
    ])
      assert.equal(check[key], 0);
    assert.equal(check.triangles, report.triangles);
    assert.equal(result.name, part.name);
    assert.equal(report.accuracy.partId, part.id);
    const sections = report.accuracy.sections;
    assert(sections.length > 0);
    if (fixture === "electronics-enclosure" && cap === 192 && role === "base") {
      assert.equal(report.effectiveResolutionMM.toFixed(3), "0.567");
      assert.equal(report.accuracy.clearanceMM, 0.3);
      assert.equal(sections.filter((s) => s.section.label.includes("through centre")).length, 3);
      const bores = sections.flatMap((s) => s.dimensions.filter((d) => d.name === "bore"));
      assert.equal(bores.length, 8);
      if (refineEdges) assert(sections.every((s) => s.status === "sampled"));
      else assert(sections.some((s) => s.status === "distorted"));
    }
    if (fixture === "rails") {
      assert.equal(sections.filter((s) => s.section.mating).length, 3);
      assert(sections.every((s) => s.status === "sampled"));
    }
    if (fixture === "grips") assert(sections.some((s) => s.section.source === "field"));
    if (fixture === "slot" && cap === 192) {
      row.slot = inspectSlot(p, new Vector3(), refineSlots, offsetMM, depthShiftMM);
      row.edges = directedEdges(p);
      assert.equal(row.edges.badEdges + row.edges.degenerate, 0);
      assert(row.edges.volume > 0);
      assert.equal(row.edges.vertices - report.triangles / 2, refineSlots ? 0 : 2);
      assert.equal(profile.preparation.evaluation.samples, 192 ** 3);
      if (refineSlots) {
        const s = report.refinement.slots;
        assert.equal(s.patches.length, 1);
        assert.equal(s.patches[0].divisions, 8);
        if (!offsetMM && !depthShiftMM)
          assert.equal(s.patches[0].extraSamples, refineSlotFaces ? 3024 : 1008);
        assert(s.cells > 0);
        const opening = sections.filter((s) => s.section.label.startsWith("Fine slot"));
        assert.equal(opening.length, refineSlotFaces ? 13 : 9);
        assert.equal(opening[0].status, "sampled");
        if (refineSlotFaces) {
          const patch = s.patches[0];
          assert.equal(patch.faces.axis, 2);
          assert.equal(patch.faces.bands.length, 2);
          assert(patch.extraSamples + patch.faces.extraSamples <= 4096);
          assert(
            opening.every((s) => s.status === "sampled"),
            JSON.stringify(opening.filter((s) => s.status !== "sampled")),
          );
        } else {
          assert(
            opening.every(
              (s) => s.status === "sampled" || s.status === "distorted" || s.status === "uncertain",
            ),
          );
          assert(opening.some((s) => s.status === "distorted" && s.section.label.includes("95%")));
        }
      }
    }
    if (fixture === "slot" && cap === 192 && !refineSlots) {
      const lines = report.accuracy.sections.filter((s) => s.section.label.startsWith("Fine slot"));
      assert(lines.some((s) => s.status === "obstructed"));
      assert(lines.some((s) => s.status === "missing" && s.undersampled.includes("width")));
    }
    for (const s of lines(p, new Vector3(), report.accuracy.sections))
      assert(s.delta !== null && s.delta < 0.00001, s.label);
    mesh.dispose();
    console.log("STL", role, row.ms, row.sha, report.triangles, report.warnings);
    await writeFile(out + "/report.json", JSON.stringify(results, null, 2));
    // The 256 electronics base exceeds Fast GLB admission. No reduced retry.
    if (cap === 192) {
      global.gc?.();
      row.glb = await glb(part, report);
      if (fixture === "slot") {
        assert.equal(row.glb.edges.vertices - row.glb.triangles / 2, refineSlots ? 0 : 2);
        assert.equal(row.glb.profile.evaluation.samples, 192 ** 3);
        assert.equal(row.glb.profile.evaluation.step, profile.preparation.evaluation.step);
        if (refineSlotFaces) {
          assert.equal(report.effectiveResolutionMM.toFixed(6), "0.278075");
          verifySlotFaces(row.slot);
          verifySlotFaces(row.glb.slot);
        }
      }
    } else if (fixture === "electronics-enclosure" && role === "base") {
      await assert.rejects(glb(part, report), (error) => {
        row.glbRefusal = error.message;
        return /Too many triangles for fast export/.test(error.message);
      });
    }
    assert.equal(sha(saveSculptProject(project)), before);
    assert.equal(layers.undoCount, history);
    if (input) assert.deepEqual(await readFile(file), input);
    await writeFile(out + "/report.json", JSON.stringify(results, null, 2));
  }
  // Match the other two printable downloads in the desktop smoke.
  if (fixture === "electronics-enclosure" && refineEdges) {
    const buttons = project.layerStack.layers.filter(
      (l) => l.assemblyPart && !l.assemblyPart.enclosure,
    );
    assert.equal(buttons.length, 2);
    results.buttons = [];
    for (const part of buttons) {
      global.gc?.();
      const { data, name, report } = await exportPartSTL(
        layers,
        part.id,
        undefined,
        "high",
        bytes,
        undefined,
        cap,
        { refineEdges },
      );
      assert.equal(name, part.name);
      assert.equal(report.components, 1);
      assert(report.refinement.samples > 0);
      const filename = name.replace(/[^a-zA-Z0-9._-]/g, "_") + ".stl";
      await writeFile(out + "/" + filename, new Uint8Array(data));
      results.buttons.push({ filename, sha: sha(data), report });
    }
    assert.equal(sha(saveSculptProject(project)), before);
    assert.equal(layers.undoCount, history);
    assert.deepEqual(await readFile(file), input);
    await writeFile(out + "/report.json", JSON.stringify(results, null, 2));
  }
  for (const { glb: g } of results.parts)
    if (g) {
      assert.equal(g.edges.badEdges, 0);
      assert.equal(g.edges.degenerate, 0);
      assert(g.edges.volume > 0);
      assert(g.sections.every((s) => s.delta !== null && s.delta < 0.001));
    }
} finally {
  layers.dispose();
}
