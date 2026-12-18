// Shared by the host CPU probe, desktop WebGL and tracked WebXR runs.
// One controller sample per callback. Only the sample clock is fixed at 90 Hz.
import { Group, Matrix4 } from "three";
import { CLAY_TIP_REACH_METRES } from "../../work/test-build/clay-path.mjs";
import { newClayVolume } from "../../work/test-build/clay-volume.mjs";
import { EditorToolState } from "../../work/test-build/editor-tool-state.mjs";
import { IndependentLayers } from "../../work/test-build/independent-layers.mjs";
import { LayerStack, SculptProject, SdfLayer } from "../../work/test-build/layers.mjs";
import { expandMeshTriples } from "../../work/test-build/mesh.mjs";
import { saveSculptProject } from "../../work/test-build/project.mjs";
import { ShapePreviewModel } from "../../work/test-build/shape-preview.mjs";
import { XRClayStroke } from "../../work/test-build/xr-clay-stroke.mjs";

const interval = 1000 / 90;
function faceTrace(step) {
  const trace = [];
  const mark = (name, mode, mirror, n, radius, point) => {
    const samples = Array.from({ length: n }, (_, i) => {
      const [x, y, offset] = point(i / Math.max(1, n - 1));
      return { x, y, z: Math.sqrt(0.85 ** 2 - x * x - y * y) + offset };
    });
    trace.push({ name, mode, mirror, samples, radius: Math.max(2 * step, radius) });
  };
  mark("nose", "add", false, 14, 0.116, (t) => [0, 0.2 - 0.3 * t, 0.1 * t]);
  mark("cheeks", "add", true, 11, 0.12, (t) => [0.24 + 0.18 * t, -0.04 - 0.13 * t, -0.06]);
  mark("sockets", "subtract", true, 5, 0.13, (t) => [0.18 + 0.15 * t, 0.16, 0.075]);
  for (let i = 0; i < 3; i++) {
    mark("nostrils", "subtract", true, 2, 0.052, (t) => [
      0.052 + 0.01 * i,
      -0.145 + 0.016 * t,
      0.14 - i * 0.01,
    ]);
    mark("eyelids", "add", true, 7, 0.052, (t) => [
      0.12 + 0.28 * t,
      0.166 + 0.055 * Math.sin(t * Math.PI) + 0.014 * i,
      -0.011,
    ]);
    mark("lips", "add", false, 9, 0.055, (t) => [
      0.4 * t - 0.2,
      -0.31 + 0.02 * Math.cos(t * Math.PI * 2) - 0.017 * i,
      0,
    ]);
    mark("lip line", "subtract", false, 7, 0.038, (t) => [
      0.34 * t - 0.17,
      -0.32 + 0.02 * Math.cos(t * Math.PI * 2),
      0.062 - 0.008 * i,
    ]);
    mark("brows", "add", true, 8, 0.065, (t) => [
      0.11 + 0.32 * t,
      0.31 + 0.04 * Math.sin(t * Math.PI) + 0.014 * i,
      0,
    ]);
    mark("soften cheeks", "smooth", true, 7, 0.084, (t) => [
      0.26 + 0.12 * t,
      -0.1 - i * 0.015,
      0.035,
    ]);
    mark("soften forehead", "smooth", false, 8, 0.095, (t) => [
      0.28 * t - 0.14,
      0.44 + 0.01 * i,
      0,
    ]);
  }
  return trace;
}
function summary(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  const pct = (p) =>
    sorted.length ? Number(sorted[Math.ceil(sorted.length * p) - 1].toFixed(3)) : null;
  return { count: values.length, p50: pct(0.5), p95: pct(0.95), p99: pct(0.99), max: pct(1) };
}
async function digest(parts) {
  const bytes = await new Blob(parts).arrayBuffer();
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (v) => v.toString(16).padStart(2, "0")).join("");
}
async function signature(layers) {
  const mesh = [];
  for (const { id, geometry } of layers.active.mesher.snapshotUpdates()) {
    mesh.push(new Uint32Array([id, geometry.index?.count ?? geometry.attributes.position.count]));
    for (const name of ["position", "normal"])
      mesh.push(expandMeshTriples(geometry, geometry.attributes[name].array));
  }
  return [await digest([saveSculptProject(layers.project)]), await digest(mesh)];
}

async function runFace(resolution, variant, frame, warmup) {
  const previous = typeof window === "undefined" ? globalThis.location : location.href;
  const query = {
    baseline: "?indexedLiveMesh=0",
    localClayMesh: "?localClayMesh=1&indexedLiveMesh=0",
    indexedLiveMesh: "?indexedLiveMesh=1",
    shortRows: "?localClayMesh=2&indexedLiveMesh=0",
    batchedRows: "?localClayMesh=1&indexedLiveMesh=1&batchChunks=1",
    indexedRows: "?localClayMesh=1&indexedLiveMesh=1",
  }[variant];
  if (typeof window === "undefined") globalThis.location = { search: query };
  else history.replaceState(null, "", location.pathname + query);
  try {
    return await simulate(resolution, variant, frame, warmup);
  } finally {
    if (typeof window !== "undefined") history.replaceState(null, "", previous);
    else if (previous === undefined) delete globalThis.location;
    else globalThis.location = previous;
  }
}
async function simulate(resolution, variant, frame, warmup) {
  const settings = {
    mode: "add",
    radius: 0.22,
    strength: 0.5,
    hardness: 0.45,
    camera: { position: [2, 2, 3], target: [0, 0, 0] },
  };
  const volume = newClayVolume(resolution);
  const layers = new IndependentLayers(
    new SculptProject(
      new LayerStack([new SdfLayer(volume, { id: "head" })]),
      settings,
      "Face",
      "face",
    ),
  );
  layers.setUndoMeshCacheEnabled(true);
  const brush = { ...settings };
  const tools = new EditorToolState({
    layers: () => layers,
    shape: new ShapePreviewModel("head"),
    settings: () => brush,
    mode: () => "sculpt",
    busy: () => false,
  });
  const group = new Group();
  group.add(layers.group);
  const stroke = new XRClayStroke(() => layers, tools, group);
  const trigger = { pressed: false, justPressed: false, value: 0, rawValue: 0 };
  const tool = {
    role: "tool",
    connectionId: 1,
    connected: true,
    tracked: true,
    gripTracked: true,
    buttons: { trigger },
  };
  const pose = new Matrix4();
  const runtime = layers.active;
  const trace = faceTrace(volume.step);
  const held = [],
    release = [],
    ready = [],
    ages = [],
    intervals = [],
    continuous = [],
    first = [],
    drawCalls = [],
    frameCPU = [],
    settled = [];
  let t = 0,
    peakBytes = 0,
    peakQueue = 0,
    missed = 0,
    covered = 0,
    coalesced = 0,
    changed = 0,
    lastFrame;
  const observations = [],
    waiting = [];
  const update = runtime.surface.update.bind(runtime.surface);
  let published = [];
  runtime.surface.update = (updates) => {
    for (const { bounds, id, geometry } of updates) {
      if (geometry.attributes.position.count || runtime.surface.chunkMesh(id))
        published.push(bounds);
    }
    update(updates);
  };
  const apply = layers.applyStrokeLocal.bind(layers);
  let edited = false;
  layers.applyStrokeLocal = (...args) => {
    const result = apply(...args);
    edited ||= !!result;
    return result;
  };
  const near = ({ point, radius, mirror }) =>
    published.some(({ min, max }) =>
      [point.x, point.y, point.z].every((v, a) => {
        const lo = volume.coordinate(min[a], a) - radius,
          hi = volume.coordinate(max[a], a) + radius;
        return (v >= lo && v <= hi) || (mirror && a === 0 && -v >= lo && -v <= hi);
      }),
    );
  const tick = (sample, action, historyAction) =>
    frame(group, (render) => {
      const start = performance.now();
      if (lastFrame !== undefined) intervals.push(start - lastFrame);
      lastFrame = start;
      published = [];
      edited = false;
      if (historyAction) {
        if (!layers.undo(historyAction === "redo")) throw Error("History action unavailable");
      } else {
        trigger.justPressed = !!sample && !trigger.pressed;
        trigger.pressed = !!sample;
        trigger.value = trigger.rawValue = Number(trigger.pressed);
        if (sample) pose.makeTranslation(sample.x, sample.y, sample.z + CLAY_TIP_REACH_METRES);
        stroke.update(tool, pose, t, true, pose);
        t += interval;
        if (stroke.message) throw Error(stroke.message);
        if (trigger.justPressed) {
          if (stroke.session.phase !== "drawing") missed++;
          action.start = start;
        }
        if (edited) {
          changed++;
          waiting.push({
            action,
            point: sample,
            radius: brush.radius,
            mirror: layers.symmetry.enabled,
            start,
            initial: trigger.justPressed,
          });
        }
        if (action && !sample) action.released = start;
        if (action?.released !== undefined && !stroke.active) ready.push(performance.now() - start);
      }
      layers.drainSparseMeshes(Math.min(5.5, interval - 5 - (performance.now() - start)));
      layers.updateMaskOverlays();
      layers.renderXR(
        () => {
          const calls = render();
          if (calls !== undefined) drawCalls.push(calls);
        },
        performance.now() - start < 5,
      );
      const end = performance.now();
      frameCPU.push(end - start);
      if (sample) held.push(end - start);
      else if (action) release.push(end - start);
      let hits = 0;
      for (let i = waiting.length - 1; i >= 0; i--) {
        const observation = waiting[i];
        if (!near(observation)) continue;
        const { action: owner } = observation;
        if (owner.first === undefined) {
          owner.first = end - owner.start;
          first.push(owner.first);
        }
        if (!observation.initial) continuous.push(end - observation.start);
        waiting.splice(i, 1);
        hits++;
      }
      covered += hits;
      coalesced += Math.max(0, hits - 1);
      const oldest = runtime.mesher.oldestPendingAt;
      if (oldest !== undefined) ages.push(end - oldest);
      peakQueue = Math.max(peakQueue, layers.pendingChunks);
      peakBytes = Math.max(peakBytes, layers.trackedBytes);
      return end;
    });
  async function drain() {
    let end = performance.now();
    for (let i = 0; layers.pendingChunks || stroke.active; i++) {
      if (i >= 1000) throw Error("Mesh queue failed to settle");
      end = await tick();
    }
    return end;
  }
  try {
    for (let i = 0; i < warmup; i++) await tick();
    drawCalls.length = 0;
    lastFrame = undefined;
    frameCPU.length = 0;
    for (const mark of trace) {
      const action = { name: mark.name };
      observations.push(action);
      brush.radius = mark.radius;
      brush.mode = mark.mode;
      layers.symmetry.enabled = mark.mirror;
      for (const point of mark.samples) await tick(point, action);
      let end = await tick(undefined, action);
      // Keep bursts uninterrupted. Settle only between groups of features.
      if (observations.length % 8 === 0) {
        if (layers.pendingChunks || stroke.active) end = await drain();
        settled.push(end - action.released);
      }
    }
    await drain();
    const cache = runtime.mesher.localClay;
    const metrics = {
      triggerToNear: summary(first),
      continuous: summary(continuous),
      releaseToReady: summary(ready),
      releaseFrame: summary(release),
      burstDrain: summary(settled),
      held: summary(held),
      frameCPU: summary(frameCPU),
      drawCalls: summary(drawCalls),
      batchBytes: runtime.surface.batchBytes,
      callback: summary(intervals),
      queueAge: summary(ages),
      missed,
      offered: trace.length,
      covered,
      changed,
      coalesced,
      commits: layers.undoCount,
      peakQueue,
      peakBytes,
      cache: cache && {
        entries: cache.size,
        bytes: cache.bytes,
        reused: cache.reusedChunks,
        full: cache.fullChunks,
      },
    };
    if (missed || ready.length !== trace.length || metrics.commits !== trace.length)
      throw Error("Unaccepted press, missing commit or late release");
    if (first.length !== trace.length || covered !== changed)
      throw Error("Missing local mesh submission");
    if (
      ["localClayMesh", "indexedRows", "batchedRows", "shortRows"].includes(variant) &&
      !cache?.reusedChunks
    )
      throw Error("No cached rows exercised");
    if (variant === "shortRows" && cache.span !== 4) throw Error("Short runs not selected");
    if (
      ["indexedLiveMesh", "indexedRows", "batchedRows"].includes(variant) !==
      runtime.surface.group.children.some((m) => m.geometry.index)
    )
      throw Error("Unexpected mesh representation for " + variant);
    const final = await signature(layers);
    await tick(undefined, undefined, "undo");
    await drain();
    const undo = await signature(layers);
    await tick(undefined, undefined, "redo");
    await drain();
    const redo = await signature(layers);
    if (final.join() !== redo.join()) throw Error("Redo mismatch");
    return {
      resolution,
      variant,
      ...metrics,
      final,
      undo,
      observations: observations.map(({ name, first }) => ({ name, first })),
    };
  } finally {
    stroke.dispose();
    layers.dispose();
    group.removeFromParent();
  }
}

export async function compareFaces(
  frame,
  report,
  pairs = 3,
  resolutions = [64, 128, 192],
  detail = false,
  batches = false,
) {
  for (const resolution of resolutions) {
    let expected;
    for (const candidate of batches
      ? ["indexedRows", "batchedRows"]
      : detail
        ? ["indexedRows", "shortRows"]
        : ["indexedLiveMesh", "localClayMesh"])
      for (let pair = 1; pair <= pairs; pair++) {
        const baseline =
          candidate === "batchedRows"
            ? "indexedRows"
            : candidate === "indexedRows" || detail
              ? "localClayMesh"
              : "baseline";
        for (const variant of pair % 2 ? [baseline, candidate] : [candidate, baseline]) {
          const row = await runFace(
            resolution,
            variant,
            frame,
            candidate === "batchedRows" ? 60 : 1,
          );
          const key = [...row.final, ...row.undo].join();
          expected ??= key;
          if (expected !== key)
            throw Error("Native or expanded mesh mismatch at " + resolution + " " + variant);
          await report({ baseline, candidate, pair, ...row });
        }
      }
  }
}
