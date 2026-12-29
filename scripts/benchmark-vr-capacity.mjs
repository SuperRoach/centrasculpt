// Exercise the original, --2m, --2.5m, --3m and --3.5m surfaces against the installed editor limits.
import "./compile-core.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { Vector3 } from "three";
import { BrowserWorker } from "./fixtures/node-browser-worker.mjs";
import { fillSpheres } from "./fixtures/sculpt-capacity.mjs";

const mixed = process.argv.includes("--40-layers");
const threeAndHalf = process.argv.includes("--3.5m");
const threeMillion = threeAndHalf || process.argv.includes("--3m");
const highLoad = threeMillion || process.argv.includes("--2.5m") || mixed;
// Hollow tiles add an inner surface without joining adjacent spheres.
const [radius, expected, innerRadius] = threeAndHalf
  ? [31.40625, 3_496_608, 12.8]
  : threeMillion
    ? [31.40625, 2_995_704]
    : highLoad
      ? [28.609375, 2_493_504]
      : process.argv.includes("--2m")
        ? [25.62628173828125, 1_997_784]
        : [22.1976318359375, 1_492_992];
mkdirSync("work/vr-face", { recursive: true });
const build = mkdtempSync("work/vr-face/capacity-");
cpSync("work/test-build", build, { recursive: true });
const load = (name) => import(pathToFileURL(`${build}/${name}.mjs`).href);
const { IndependentLayers } = await load("independent-layers");
const { newClayVolume } = await load("clay-volume");
const { createBaseProject } = await load("layers");
const { RadialMoveField } = await load("move-field");
const { openSculptProject, saveSculptProject, MAX_PROJECT_TRIANGLES } = await load("project");
const { captureProject, encodeManualProject, RecoveryMemoryError } = await load("project-snapshot");
const { hydrateProject } = await load("project-transfer");
const { SparseSDFVolume } = await load("sparse-sdf");
const { validateSparseVoxels } = await load("project-validation");
const settings = {
  mode: "add",
  radius: 0.22,
  strength: 0.8,
  hardness: 0.6,
  camera: { position: [2, 2, 3], target: [0, 0, 0] },
};
assert.equal(MAX_PROJECT_TRIANGLES, 3_500_000);
console.log(build, MAX_PROJECT_TRIANGLES);
function spheres() {
  const volume = new SparseSDFVolume(192);
  fillSpheres(volume, radius, innerRadius);
  assert.equal(validateSparseVoxels(volume), expected);
  return saveSculptProject(createBaseProject(volume, settings));
}
// --40-layers compares a nearly full project to a single heavy source. The
// original sphere is retained. The local edit only needs its refined copy.
async function mixedLayers() {
  const editor = new IndependentLayers(createBaseProject(newClayVolume(192), settings));
  try {
    const source = editor.active.layer;
    for (let i = 0; i < 38; i++) {
      if (threeMillion) editor.create(i < 10 ? 128 : 64, i >= (threeAndHalf ? 34 : 18));
      else editor.create(64, i >= 33);
    }
    const fine = await editor.refineLayer(source.id);
    assert.equal(fine.volume.resolution, 383);
    assert.equal(source.visible, false);
    assert.equal(editor.project.layerStack.layers.length, 40);
    assert.equal(
      editor.sparseDiagnostics().publishedTriangles,
      threeAndHalf ? 3_491_616 : threeMillion ? 2_987_040 : 2_492_400,
    );
    assert.throws(() => editor.create(64, true), /40 independent layers/);
    return saveSculptProject(editor.project);
  } finally {
    editor.dispose();
  }
}
const archive = process.env.VR_FACE_ARCHIVE
  ? Uint8Array.from(readFileSync(process.env.VR_FACE_ARCHIVE)).buffer
  : mixed
    ? await mixedLayers()
    : spheres();
global.gc?.();
function digest(volume) {
  const hash = createHash("sha256");
  for (const [id, page] of volume.orderedResidentPages())
    if (!page.every((v) => v === volume.defaultValue)) hash.update(String(id)).update(page);
  return hash.digest("hex");
}
const rows = [];
function record(row) {
  rows.push(row);
  console.log(JSON.stringify(row));
  writeFileSync(`${build}/results.json`, JSON.stringify(rows, null, 2));
}
let clay, move, brushPoint;
async function trial(indexed, compact, worker) {
  globalThis.location = {
    search:
      "?localClayMesh=1&fastMove=1&compactMove=" +
      Number(compact) +
      "&indexedLiveMesh=" +
      Number(indexed),
  };
  globalThis.Worker = worker ? BrowserWorker : undefined;
  const editor = new IndependentLayers(openSculptProject(archive));
  const runtime = editor.active,
    stats = editor.resourceStats();
  const row = {
    indexed,
    compact,
    worker,
    layers: editor.project.layerStack.layers.length,
    activeTriangles: runtime.triangles,
    triangles: stats.triangles,
    meshBytes: stats.geometryBytes,
    tracked: editor.trackedBytes,
  };
  const state = () => digest(runtime.volume);
  const drain = () => {
    while (editor.pendingChunks) editor.drainSparseMeshes();
  };
  const changeHistory = (redo) => {
    assert(editor.undo(redo));
    drain();
    return state();
  };
  const signal = new AbortController().signal,
    before = state();
  const point = new Vector3(),
    p = new Vector3();
  let closest = Infinity;
  if (brushPoint) point.copy(brushPoint);
  else
    for (const mesh of runtime.surface.group.children) {
      const attr = mesh.geometry.getAttribute("position");
      for (let i = 0; i < attr.count; i += 15) {
        p.fromBufferAttribute(attr, i);
        if (p.lengthSq() < closest) {
          point.copy(p);
          closest = p.lengthSq();
        }
      }
    }
  try {
    brushPoint ??= point.clone();
    const dab = performance.now();
    editor.beginStroke();
    try {
      assert(editor.applyStrokeLocal(point, 0.09, "add", 0.8, 1 / 60, 0.6, true));
    } catch (error) {
      // The optional non-indexed mesh can already exceed 256 MiB on open.
      if (
        !threeAndHalf ||
        indexed ||
        row.tracked <= 256 * 1024 ** 2 ||
        !error.message.startsWith("Sparse edit exceeds the resident and transient memory budget.")
      )
        throw error;
      editor.cancelStroke();
      assert.equal(state(), before);
      row.clayRefused = error.message;
      record(row);
      return;
    }
    assert(editor.finishStroke());
    drain();
    row.clayMs = performance.now() - dab;
    row.afterClay = editor.sparseDiagnostics().publishedTriangles;
    const edited = state();
    assert.notEqual(edited, before);
    // Indexed layouts have different vertex ordering. Use the same brush point
    // for every representation by choosing it once before the next trial.
    clay ??= edited;
    assert.equal(clay, edited);
    let data;
    try {
      const { snapshot } = await captureProject(
        editor,
        editor.project.settings,
        undefined,
        undefined,
        signal,
        () => true,
      );
      row.recoveryBytes = editor.trackedBytes;
      data = saveSculptProject(hydrateProject(snapshot));
    } catch (error) {
      // Without indexing a large mesh and worker snapshot can exceed the
      // working guard. Test the editor's manual save in that case.
      if (!(error instanceof RecoveryMemoryError) || !highLoad || indexed) throw error;
      row.recoveryRefused = error.message;
      assert.equal(editor.backgroundBytes, 0);
      try {
        data = encodeManualProject(editor, editor.project.settings);
      } catch (saveError) {
        // At 3M, the unindexed fallback can leave too little space even
        // for one archive. Verify the refusal left the edit intact.
        if (
          !threeMillion ||
          saveError.message !== "Native archive exceeds the available memory budget."
        )
          throw saveError;
        row.manualSaveRefused = saveError.message;
        assert.equal(state(), edited);
      }
    } finally {
      editor.backgroundBytes = 0;
    }
    if (!row.manualSaveRefused) {
      row.archiveBytes = data.byteLength;
      const reopened = openSculptProject(data);
      assert.equal(reopened.layerStack.layers.length, row.layers);
      assert.equal(digest(reopened.activeLayer.volume), edited);
    }
    assert.equal(changeHistory(false), before);
    assert.equal(changeHistory(true), edited);
    assert.equal(changeHistory(false), before);
    const field = new RadialMoveField();
    field.capture(point, 0.12, 2, 1);
    field.setDisplacement(new Vector3(0, 0, 0.035));
    const owner = {};
    editor.beginPreview(owner);
    global.gc?.();
    const rss = process.memoryUsage.rss();
    let peak = rss;
    const sample = () => {
      peak = Math.max(peak, process.memoryUsage.rss());
    };
    const timer = setInterval(sample, 4);
    try {
      assert(await editor.commitMove(owner, field, signal, sample));
      row.move = editor.lastMoveStats;
      assert(row.move.estimatedPeakBytes <= 256 * 1024 ** 2);
    } catch (e) {
      if (!/memory/.test(e.message) || (compact && indexed && (!highLoad || mixed))) throw e;
      row.refused = e.message;
      assert.equal(state(), before);
    } finally {
      clearInterval(timer);
      sample();
      row.rss = rss;
      row.peakRss = peak;
      editor.endPreview(owner);
    }
    if (row.refused) {
      assert.equal(changeHistory(true), edited);
      assert.equal(changeHistory(false), before);
    }
    if (row.move) {
      const changed = state();
      assert.notEqual(changed, before);
      move ??= changed;
      assert.equal(move, changed);
      assert.equal(
        digest(openSculptProject(saveSculptProject(editor.project)).activeLayer.volume),
        changed,
      );
      assert.equal(changeHistory(false), before);
      assert.equal(changeHistory(true), changed);
    }
    record(row);
  } finally {
    editor.dispose();
  }
}
for (const config of [
  [true, false, true],
  [true, true, true],
  [true, true, false],
  [false, true, true],
]) {
  await trial(...config);
  global.gc?.();
}
