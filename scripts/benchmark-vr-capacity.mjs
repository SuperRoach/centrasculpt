// The 2M experiment modifies only an isolated copy of the compiled Node modules.
// No generated project or changed limit is written to the application.
import "./compile-core.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { Vector3 } from "three";
import { BrowserWorker } from "./fixtures/node-browser-worker.mjs";

const candidate = process.argv.includes("--2m");
mkdirSync("work/vr-face", { recursive: true });
const build = mkdtempSync("work/vr-face/capacity-");
cpSync("work/test-build", build, { recursive: true });
if (candidate) {
  const file = build + "/project-format.mjs",
    source = readFileSync(file, "utf8");
  assert.match(source, /MAX_PROJECT_TRIANGLES = 1_500_000;/);
  writeFileSync(
    file,
    source.replace("MAX_PROJECT_TRIANGLES = 1_500_000;", "MAX_PROJECT_TRIANGLES = 2_000_000;"),
  );
}
const load = (name) => import(pathToFileURL(build + "/" + name + ".mjs").href);
const { IndependentLayers } = await load("independent-layers");
const { createBaseProject } = await load("layers");
const { RadialMoveField } = await load("move-field");
const { openSculptProject, saveSculptProject, MAX_PROJECT_TRIANGLES } = await load("project");
const { captureProject } = await load("project-snapshot");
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
assert.equal(MAX_PROJECT_TRIANGLES, candidate ? 2000000 : 1500000);
console.log(build, MAX_PROJECT_TRIANGLES);
function spheres() {
  const volume = new SparseSDFVolume(192);
  const radius = candidate ? 25.62628173828125 : 22.1976318359375;
  for (let z = 0; z < 64; z++)
    for (let y = 0; y < 64; y++)
      for (let x = 0; x < 64; x++) {
        const d = Math.hypot(x - 31.5, y - 31.5, z - 31.5) - radius;
        if (d >= 4) continue;
        for (let k = z; k < 192; k += 64)
          for (let j = y; j < 192; j += 64)
            for (let i = x; i < 192; i += 64)
              volume.writeVoxel(volume.index(i, j, k), d * volume.step);
      }
  assert.equal(validateSparseVoxels(volume), candidate ? 1997784 : 1492992);
  return saveSculptProject(createBaseProject(volume, settings));
}
const archive = process.env.VR_FACE_ARCHIVE
  ? Uint8Array.from(readFileSync(process.env.VR_FACE_ARCHIVE)).buffer
  : spheres();
function digest(volume) {
  const hash = createHash("sha256");
  for (const [id, page] of volume.orderedResidentPages())
    if (!page.every((v) => v === volume.defaultValue)) hash.update(String(id)).update(page);
  return hash.digest("hex");
}
const rows = [];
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
    assert(editor.applyStrokeLocal(point, 0.09, "add", 0.8, 1 / 60, 0.6, true));
    editor.finishStroke();
    drain();
    row.clayMs = performance.now() - dab;
    const edited = state();
    assert.notEqual(edited, before);
    // Indexed layouts have different vertex ordering. Use the same brush point
    // for every representation by choosing it once before the next trial.
    clay ??= edited;
    assert.equal(clay, edited);
    const { snapshot } = await captureProject(
      editor,
      editor.project.settings,
      undefined,
      undefined,
      signal,
      () => true,
    );
    row.recoveryBytes = editor.trackedBytes;
    assert.equal(
      digest(openSculptProject(saveSculptProject(hydrateProject(snapshot))).activeLayer.volume),
      edited,
    );
    editor.backgroundBytes = 0;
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
      if (!/memory/.test(e.message) || (compact && indexed)) throw e;
      row.refused = e.message;
      assert.equal(state(), before);
    } finally {
      clearInterval(timer);
      sample();
      row.rss = rss;
      row.peakRss = peak;
      editor.endPreview(owner);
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
    rows.push(row);
    console.log(JSON.stringify(row));
    writeFileSync(build + "/results.json", JSON.stringify(rows, null, 2));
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
