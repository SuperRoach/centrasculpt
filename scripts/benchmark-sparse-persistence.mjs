import "./compile-core.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { expandMeshTriples, IncrementalMesher } from "../work/test-build/mesh.mjs";
import { openSculptProject, saveSculptProject } from "../work/test-build/project.mjs";
import { SparseSDFVolume } from "../work/test-build/sparse-sdf.mjs";
import { strokeTrace } from "./research/compact-sculpt/trace.mjs";
import { topology } from "./research/narrow-band-evidence.mjs";

const [tracePath, outputPath] = process.argv.slice(2);
assert(tracePath && outputPath, "Pass the existing Phase 8.3 trace JSON and an output path.");
if (process.env.RESUMABLE_LIVE_MESH === "1" || process.env.FOCUS_RELEASED_BRUSH === "1")
  globalThis.location = {
    search: `?resumableLiveMesh=${process.env.RESUMABLE_LIVE_MESH ?? 0}&focusReleasedBrush=${process.env.FOCUS_RELEASED_BRUSH ?? 0}`,
  };
const trace = JSON.parse(readFileSync(tracePath, "utf8"));
assert(trace.complete);
const settings = {
  mode: "add",
  radius: 0.22,
  strength: 0.8,
  hardness: 0.6,
  camera: { position: [2.4, 1.7, 3.3], target: [0, 0, 0] },
};
const compact = { kind: "compact", span: 128, resolution: 129, strokes: strokeTrace() };
const workloads = [
  compact,
  ...trace.cases.flatMap((c) =>
    c.checkpoints.map((checkpoint) => ({
      kind: c.kind,
      span: checkpoint.span,
      resolution: 65,
      strokes: (c.kind === "islands"
        ? c.islandStrokes.find((row) => row.span === checkpoint.span).strokes
        : c.strokes.slice(0, checkpoint.strokeCount)
      ).map((s) => ({ ...s, radius: 6 })),
    })),
  ),
];

const point = ([x, y, z]) => ({ x: x / 1000, y: y / 1000, z: z / 1000 });
const percentiles = (samples) => {
  const sorted = [...samples].sort((a, b) => a - b);
  return [0.5, 0.95, 0.99].map((p) => sorted[Math.ceil(p * sorted.length) - 1]);
};
function meshSignature(mesher) {
  const hash = createHash("sha256");
  const chunks = mesher
    .snapshotUpdates()
    .filter(({ geometry }) => geometry.getAttribute("position").count);
  chunks.sort((a, b) => mesher.chunkKey(a.id).localeCompare(mesher.chunkKey(b.id)));
  for (const { id, geometry } of chunks) {
    hash.update(mesher.chunkKey(id));
    // The live editor and the fresh rebuild may use different indexing.
    for (const name of ["position", "normal"])
      hash.update(expandMeshTriples(geometry, geometry.getAttribute(name).array));
  }
  return hash.digest("hex");
}

const results = [];
for (const { kind, span, resolution, strokes } of workloads.filter(
  ({ kind, span }) =>
    process.env.STROKE_BENCH_CORE !== "1" ||
    kind === "compact" ||
    (span === 1000 && kind !== "islands"),
)) {
  const editor = new IndependentLayers(
    createBaseProject(new SparseSDFVolume(resolution, (resolution - 1) / 2000), settings),
  );
  editor.setUndoMeshCacheEnabled(process.env.STROKE_BENCH_DISABLE_UNDO_CACHE !== "1");
  let refusal,
    completed = 0,
    peakTrackedBytes = 0,
    maxQueue = 0;
  const times = [],
    firstPublication = [],
    application = [],
    release = [],
    drain = [],
    diagnostics = [],
    sliceTimes = [],
    queueAges = [],
    brushWithHistory = [],
    historyCommit = [],
    growth = [],
    extractionAndGeometry = [],
    publication = [],
    nearPublication = [],
    distantPublication = [];
  const runtime = editor.active;
  let observedStroke;
  const updateSurface = runtime.surface.update.bind(runtime.surface);
  runtime.surface.update = (updates) => {
    updateSurface(updates);
    if (!observedStroke) return;
    for (const { bounds, geometry } of updates) {
      if (!geometry.getAttribute("position").count) continue;
      const near = bounds.min.every((value, axis) => {
        const coordinate = observedStroke.end[axis] / 1000;
        const radius = observedStroke.radius / 1000;
        return (
          runtime.volume.coordinate(value, axis) <= coordinate + radius &&
          runtime.volume.coordinate(bounds.max[axis], axis) >= coordinate - radius
        );
      });
      const key = near ? "near" : "distant";
      observedStroke[key] ??= performance.now() - observedStroke.started;
    }
  };
  const commit = runtime.history.commit.bind(runtime.history);
  runtime.history.commit = (...args) => {
    const start = performance.now();
    try {
      return commit(...args);
    } finally {
      historyCommit.push(performance.now() - start);
    }
  };
  let peakRss = 0,
    peakPartialBytes = 0;
  try {
    for (const { a, b, radius, mode } of strokes) {
      const started = performance.now(),
        tool = mode === "construct" ? "add" : mode;
      const initialRevision = editor.active.surface.revision;
      observedStroke = { started, end: b, radius };
      editor.beginStroke();
      const apply = (p) => {
        const expansions = runtime.expansions;
        editor.applyStrokeLocal(
          point(p),
          radius / 1000,
          tool,
          tool === "smooth" ? 0.24 : 0.8,
          1 / 60,
          0.6,
          true,
        );
        brushWithHistory.push(runtime.lastBrushApplyMs);
        if (runtime.expansions !== expansions) growth.push(runtime.lastGrowthStages);
      };
      const recordMesh = () => {
        extractionAndGeometry.push(runtime.lastMeshMs);
        publication.push(runtime.lastPublicationMs);
      };
      try {
        apply(a);
        if (a.some((v, i) => v !== b[i])) apply(b);
        maxQueue = Math.max(maxQueue, editor.pendingChunks);
        const applied = performance.now();
        application.push(applied - started);
        editor.finishStroke();
        recordMesh();
        peakPartialBytes = Math.max(peakPartialBytes, runtime.mesher.liveMeshBytes);
        release.push(performance.now() - applied);
      } catch (error) {
        editor.cancelStroke();
        if (!/logical lattice limit/.test(error.message)) throw error;
        refusal = error.message;
      }
      const drainStart = performance.now();
      let first =
        editor.active.surface.revision !== initialRevision ? drainStart - started : undefined;
      while (editor.pendingChunks) {
        const before = performance.now();
        const revision = editor.active.surface.revision;
        editor.drainSparseMeshes();
        recordMesh();
        sliceTimes.push(performance.now() - before);
        if (first === undefined && editor.active.surface.revision !== revision)
          first = performance.now() - started;
        peakPartialBytes = Math.max(peakPartialBytes, runtime.mesher.liveMeshBytes);
        const queued = editor.active.mesher.oldestPendingAt;
        if (queued !== undefined) queueAges.push(performance.now() - queued);
      }
      if (refusal) break;
      times.push(performance.now() - started);
      drain.push(performance.now() - drainStart);
      if (first !== undefined) firstPublication.push(first);
      if (observedStroke.near !== undefined) nearPublication.push(observedStroke.near);
      if (observedStroke.distant !== undefined) distantPublication.push(observedStroke.distant);
      observedStroke = undefined;
      const diagnosticStart = performance.now();
      if (process.env.STROKE_BENCH_SKIP_DIAGNOSTICS !== "1")
        peakTrackedBytes = Math.max(peakTrackedBytes, editor.sparseDiagnostics().trackedBytes);
      diagnostics.push(performance.now() - diagnosticStart);
      peakRss = Math.max(peakRss, process.memoryUsage.rss());
      completed++;
    }
    const volume = editor.active.volume,
      mesh = meshSignature(editor.active.mesher);
    const saveStart = performance.now(),
      data = saveSculptProject(editor.project),
      openStart = performance.now();
    const reopened = openSculptProject(data).activeLayer.volume,
      openMs = performance.now() - openStart;
    assert(reopened instanceof SparseSDFVolume);
    const saveMs = openStart - saveStart;
    assert.deepEqual(reopened.latticeMin, volume.latticeMin);
    assert.deepEqual(reopened.dimensions, volume.dimensions);
    assert.deepEqual(new Map(reopened.residentPages()), new Map(volume.residentPages()));
    const remesh = new IncrementalMesher(reopened);
    try {
      while (remesh.pendingChunks) remesh.rebuildChunks(4, 2);
      assert.equal(meshSignature(remesh), mesh);
    } finally {
      remesh.dispose();
    }
    if (completed) {
      assert(editor.undo());
      while (editor.pendingChunks) editor.drainSparseMeshes();
      assert(editor.undo(true));
      while (editor.pendingChunks) editor.drainSparseMeshes();
      assert.equal(meshSignature(editor.active.mesher), mesh);
    }
    const topologyStats = topology(
      editor.active.mesher.snapshotUpdates().map(({ geometry }) => ({
        positions: expandMeshTriples(geometry, geometry.getAttribute("position").array),
      })),
      1000,
      0.001,
    );
    const result = {
      kind,
      span,
      completed,
      planned: strokes.length,
      refusal,
      dimensions: volume.dimensions,
      origin: volume.latticeMin,
      spacingMm: volume.step * 1000,
      expansions: editor.active.expansions,
      pages: volume.allocatedPages,
      triangles: editor.active.triangles,
      topology: topologyStats,
      allocatedChunks: editor.active.mesher.allocatedChunks,
      archiveBytes: data.byteLength,
      saveMs,
      openMs,
      editMs: percentiles(times),
      editsPerSecond: (completed * 1000) / times.reduce((sum, value) => sum + value, 0),
      peakPartialBytes,
      applicationMs: percentiles(application),
      brushWithHistoryMs: percentiles(brushWithHistory),
      historyCommitMs: percentiles(historyCommit),
      growthStagesMs: Object.fromEntries(
        ["validationMs", "pageCopyMs", "rebindMs"].map((stage) => [
          stage,
          percentiles(growth.map((sample) => sample[stage])),
        ]),
      ),
      growthSamples: growth.length,
      extractionAndGeometryMs: percentiles(extractionAndGeometry),
      publicationMs: percentiles(publication),
      releaseMs: percentiles(release),
      drainMs: percentiles(drain),
      firstPublicationMs: percentiles(firstPublication),
      nearPublicationMs: percentiles(nearPublication),
      nearPublicationSamples: nearPublication.length,
      distantPublicationMs: percentiles(distantPublication),
      distantPublicationSamples: distantPublication.length,
      sliceMs: percentiles(sliceTimes),
      queueAgeMs: percentiles(queueAges),
      diagnosticMs: percentiles(diagnostics),
      peakRss,
      peakTrackedBytes,
      maxQueue,
      mesh,
    };
    results.push(result);
    console.log(JSON.stringify(result));
    writeFileSync(outputPath, `${JSON.stringify({ node: process.version, results }, null, 2)}\n`);
  } finally {
    editor.dispose();
  }
}
