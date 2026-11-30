// Dedicated loopback editor benchmark. Instrumentation is injected by Vite only.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { chromium } from "@playwright/test";
import { createServer } from "vite";
import { strokeTrace } from "./research/compact-sculpt/trace.mjs";

const [mode, tracePath, output] = process.argv.slice(2);
if (!["desktop", "serve"].includes(mode))
  throw new Error("Usage: profile-sparse-readiness.mjs desktop|serve [trace JSON] [output JSON]");
const port = Number(process.env.PHASE97_PORT ?? 5387);
const origin = `http://127.0.0.1:${port}`;
const url = `${origin}/?phase97Replay=1`;
const compact = { kind: "compact", resolution: 129, extent: 0.064, strokes: strokeTrace() };
const metre = tracePath ? JSON.parse(await readFile(tracePath, "utf8")) : null;
const growth = process.env.PHASE97_GROWTH === "1";
const indexedProfile = process.env.CENTRA_INDEX_PROFILE;
const workloads = growth
  ? [
      compact,
      ...(metre?.cases ?? []).flatMap((row) =>
        row.checkpoints.map(({ span, strokeCount }) => ({
          kind: row.kind,
          span,
          resolution: 65,
          extent: 0.032,
          strokes: (row.kind === "islands"
            ? row.islandStrokes.find((entry) => entry.span === span).strokes
            : row.strokes.slice(0, strokeCount)
          ).map((stroke) => ({ ...stroke, radius: 6 })),
        })),
      ),
    ]
  : [
      compact,
      ...(metre?.cases ?? []).map(({ kind, strokes }) => ({
        kind,
        resolution: 192,
        extent: 0.54,
        strokes: strokes.map((stroke) => ({ ...stroke, radius: 6 })),
      })),
    ];

const cases = indexedProfile
  ? workloads.filter(({ kind, span }) => kind === "compact" || (kind === "branch" && span === 1000))
  : workloads;
if (indexedProfile) assert(growth && cases.length === 2, "Supply the original 1 mm growth trace.");
const workerProfile = indexedProfile === "worker";
const hardwareProfile = indexedProfile === "hardware";
const stageProfile = indexedProfile === "scheduler" || workerProfile || hardwareProfile;
const trials = ["paired", "scheduler", "worker", "hardware"].includes(indexedProfile)
  ? 2
  : growth
    ? 1
    : 2;
function variants(trial) {
  if (hardwareProfile)
    return [!!trial, !trial].map((contiguous) => [true, false, false, false, contiguous]);
  if (workerProfile) return [!!trial, !trial].map((background) => [true, true, false, background]);
  if (indexedProfile === "scheduler")
    return trial
      ? [
          [true, true, true],
          [true, true, false],
        ]
      : [
          [true, true, false],
          [true, true, true],
        ];
  if (indexedProfile === "reverse")
    return [
      [true, true],
      [true, false],
    ];
  if (indexedProfile === "paired")
    return trial
      ? [
          [true, true],
          [true, false],
        ]
      : [
          [true, false],
          [true, true],
        ];
  return (growth ? [true] : trial ? [true, false] : [false, true]).map((sparse) => [sparse, false]);
}

const editor = `
const profileIndexedMesh = ${!!indexedProfile};
const profileStages = ${stageProfile};
let stageFrame;
if (profileStages) window.phase97Stage = (stage, start) => {
  if (stageFrame) stageFrame[stage] = (stageFrame[stage] ?? 0) + performance.now() - start;
};
const gl = renderer.getContext();
let meshIO;
if (profileIndexedMesh) {
  const buffers = new Map(), bound = new Map();
  let retained = 0, indexRetained = 0;
  const watched = (target) => target === gl.ARRAY_BUFFER || target === gl.ELEMENT_ARRAY_BUFFER;
  const timed = (operation) => function(...args) {
    const start = meshIO && performance.now();
    const result = operation.apply(gl, args);
    if (meshIO) meshIO.uploadMs += performance.now() - start;
    return result;
  };
  const bind = gl.bindBuffer.bind(gl);
  gl.bindBuffer = (target, buffer) => {
    bind(target, buffer);
    if (watched(target)) bound.set(target, buffer);
  };
  const remove = gl.deleteBuffer.bind(gl);
  gl.deleteBuffer = (buffer) => {
    remove(buffer);
    const record = buffers.get(buffer);
    if (!record) return;
    retained -= record.bytes;
    if (record.index) indexRetained -= record.bytes;
    buffers.delete(buffer);
  };
  const bytes = (source, offset, count) => typeof source === "number" ? source :
    count ? count * (source.BYTES_PER_ELEMENT ?? 1) :
    (source?.byteLength ?? 0) - (offset ?? 0) * (source?.BYTES_PER_ELEMENT ?? 1);
  const data = timed(gl.bufferData);
  gl.bufferData = (target, source, usage, ...range) => {
    data(target, source, usage, ...range);
    const buffer = bound.get(target);
    if (!watched(target) || !buffer) return;
    const size = bytes(source, ...range), index = target === gl.ELEMENT_ARRAY_BUFFER;
    const delta = size - (buffers.get(buffer)?.bytes ?? 0);
    buffers.set(buffer, { bytes: size, index });
    retained += delta;
    if (index) indexRetained += delta;
    if (meshIO) {
      meshIO.uploadBytes += typeof source === "number" ? 0 : size;
      if (index) meshIO.indexUploadBytes += typeof source === "number" ? 0 : size;
      meshIO.gpuPeakBytes = Math.max(meshIO.gpuPeakBytes, retained);
    }
  };
  const subData = timed(gl.bufferSubData);
  gl.bufferSubData = (target, offset, source, ...range) => {
    subData(target, offset, source, ...range);
    if (!meshIO || !watched(target)) return;
    const size = bytes(source, ...range);
    meshIO.uploadBytes += size;
    if (target === gl.ELEMENT_ARRAY_BUFFER) meshIO.indexUploadBytes += size;
  };
  window.phase97GpuBytes = () => ({ retained, indexRetained });
  window.phase97Extract = (start) => {
    if (!meshIO) return;
    meshIO.extractMs += performance.now() - start;
    meshIO.extractCalls++;
  };
}

function installReplayProject(project, indexed, predictCost, background, contiguous) {
    if (profileIndexedMesh) {
      const query = new URL(location.href);
      query.searchParams.set("indexedLiveMesh", indexed ? "1" : "0");
      if (profileStages) query.searchParams.set("predictMeshCost", predictCost ? "1" : "0");
      if (${workerProfile} || ${hardwareProfile}) query.searchParams.set("backgroundLiveMesh", background ? "1" : "0");
      if (${hardwareProfile}) query.searchParams.set("contiguousMeshCells", contiguous ? "1" : "0");
      history.replaceState(null, "", query);
    }
    const next = new IndependentLayers(project, display);
    next.setUndoMeshCacheEnabled(true);
    recovery?.cancelJob();
    xrExperience.rig.sculptureRoot.remove(layers.group, layers.composite.group);
    layers.dispose();
    layers = next;
    layers.interruptBackground = () => recovery?.cancelJob();
    xrExperience.rig.sculptureRoot.add(layers.group, layers.composite.group);
    recovery?.replaceProject();
    refresh();
}
window.phase97Replay = {
  install(sparse, resolution, extent, indexed, predictCost, background, contiguous) {
    const volume = sparse ? new SparseSDFVolume(resolution, extent) : new ReplayDenseVolume(resolution, extent, false);
    if (!sparse) volume.values.fill(extent * 4);
    installReplayProject(createBaseProject(volume, layers.project.settings), indexed, predictCost, background, contiguous);
  },
  run(strokes, immersive, growth = false) {
    return new Promise((resolve, reject) => {
      let previous, current, index = 0, idleSince, timeout, session, frameStart;
      let poseFrames = 0, trackedFrames = 0;
      const frames = [], frameCpu = [], actions = [], resources = [], stages = [];
      const operations = profileIndexedMesh ? ["undo", "redo", "paint", "mask", "preview", "cancel", "save"] : ["undo", "redo"];
      const endIndex = strokes.length + operations.length;
      const preview = profileIndexedMesh ? new ReplayMovePreview() : undefined;
      let extra, archive, trackedPeakBytes = 0, cpuMeshPeakBytes = 0, undoMeshPeakBytes = 0;
      replayLiveMeshWorker.metrics.peakReservedBytes = 0;
      replayLiveMeshWorker.metrics.peakCompletedBytes = 0;
      const workerStart = {...replayLiveMeshWorker.metrics};
      if (profileIndexedMesh) meshIO = {
        extractMs:0, extractCalls:0, uploadMs:0, uploadBytes:0,
        indexUploadBytes:0, gpuPeakBytes:window.phase97GpuBytes().retained,
      };
      function sampleMesh() {
        let cpuMeshBytes = 0, cpuIndexBytes = 0;
        for (const {geometry} of layers.active.surface.group.children) {
          for (const attribute of Object.values(geometry.attributes))
            cpuMeshBytes += attribute.array.byteLength;
          cpuIndexBytes += geometry.index?.array.byteLength ?? 0;
        }
        cpuMeshBytes += cpuIndexBytes;
        const tracked = layers.trackedBytes + (archive?.byteLength ?? 0);
        trackedPeakBytes = Math.max(trackedPeakBytes, tracked);
        cpuMeshPeakBytes = Math.max(cpuMeshPeakBytes, cpuMeshBytes);
        undoMeshPeakBytes = Math.max(undoMeshPeakBytes, Math.max(layers.undoMeshCacheBytes, layers.active.mesher.undoRestoreBytes));
        return {cpuMeshBytes,cpuIndexBytes,tracked,undoMeshBytes:layers.undoMeshCacheBytes,gpu:window.phase97GpuBytes()};
      }
      function stop(error) {
        clearTimeout(timeout);
        delete window.phase97Before;
        delete window.phase97After;
        preview?.dispose();
        meshIO = undefined;
        stageFrame = undefined;
        if (error) reject(error);
      }
      timeout = setTimeout(() => stop(new Error("Editor replay timed out")), 240000);
      window.phase97Before = (now, frame) => {
        if (immersive !== !!frame || (frame && frame.session.visibilityState !== "visible")) return;
        try {
          session = frame?.session;
          if (frame) {
            const space = renderer.xr.getReferenceSpace();
            const pose = space && frame.getViewerPose(space);
            if (pose) {
              poseFrames++;
              if (!pose.emulatedPosition) trackedFrames++;
            }
          }
          const callbackIntervalMs = previous === undefined ? undefined : now - previous;
          if (callbackIntervalMs !== undefined && idleSince === undefined) frames.push(callbackIntervalMs);
          previous = now;
          frameStart = performance.now();
          stageFrame = profileStages && idleSince === undefined ?
            {epochMs: Date.now(), callbackIntervalMs, queue: layers.pendingChunks} : undefined;
          if (current || index >= endIndex) return;
          const start = performance.now(), revision = layers.active.surface.revision;
          let operation, releasedAt = start, queueDepth = 0;
          if (index >= strokes.length) {
            operation = operations[index - strokes.length];
            if (operation === "undo" || operation === "redo") {
              if (!layers.undo(operation === "redo")) throw new Error("History action unavailable");
            } else {
              if (!extra) {
                const attribute = layers.active.mesher.snapshotUpdates()
                  .find(({geometry}) => geometry.getAttribute("position").count)
                  .geometry.getAttribute("position");
                extra = new THREE.Vector3().fromBufferAttribute(attribute, 0);
              }
              if (operation === "paint" || operation === "mask") {
                layers.beginStroke(operation === "paint" ? "paint" : true);
                layers.applyStrokeLocal(extra, 0.006, operation, 1, 1/30, 0.6, true);
                layers.finishStroke();
              } else if (operation === "preview") {
                preview.begin(layers.active.surface.group, extra, 0.006, 2, 1, 200,
                  layers.active.surface.spatial);
                preview.update(new THREE.Vector3(0.001, 0, 0));
              } else if (operation === "cancel") {
                preview.cancel();
                layers.beginStroke();
                layers.applyStrokeLocal(extra, 0.004, "subtract", 0.8, 1/60, 0.6, true);
                layers.cancelStroke();
              } else archive = replaySave(layers.project);
            }
          } else {
            const { mode, a, b, radius } = strokes[index];
            operation = mode;
            const construct = mode === "construct";
            layers.beginStroke();
            const ends = growth && a.every((value, i) => value === b[i]) ? [a] : [a,b];
            for (const [x, y, z] of ends)
              layers.applyStrokeLocal({x:x/1000,y:y/1000,z:z/1000}, radius/1000,
                construct ? "add" : mode, growth ? (mode === "smooth" ? 0.24 : 0.8) : 0.5,
                growth ? 1/60 : 1/120, growth ? 0.6 : 1, growth || construct);
            queueDepth = layers.pendingChunks;
            releasedAt = performance.now();
            layers.finishStroke();
          }
          current = { operation, start, releasedAt, revision, editMs:performance.now()-start,
            queueDepth: Math.max(queueDepth, layers.pendingChunks), queueAgeMs: 0 };
          index++;
        } catch (error) { stop(error); }
      };
      window.phase97After = (now, frame) => {
        if (now !== previous || immersive !== !!frame) return;
        try {
          const end = performance.now();
          if (idleSince === undefined) frameCpu.push(end-frameStart);
          if (stageFrame) {
            stages.push({...stageFrame, cpu: end-frameStart, queueAfter: layers.pendingChunks});
            stageFrame = undefined;
          }
          if (current) {
            if (current.visibleMs === undefined && current.revision !== layers.active.surface.revision)
              current.visibleMs = end - current.start;
            current.queueDepth = Math.max(current.queueDepth, layers.pendingChunks);
            const queuedAt = layers.active.mesher.oldestPendingAt;
            if (queuedAt !== undefined)
              current.queueAgeMs = Math.max(current.queueAgeMs, performance.now()-queuedAt);
            if (!layers.pendingChunks) {
              actions.push({ operation: current.operation, editMs: current.editMs,
                firstMeshSubmissionMs: current.visibleMs ?? null,
                releaseToDrainSubmissionMs: end-current.releasedAt, editToDrainSubmissionMs: end-current.start,
                pendingDepth:current.queueDepth, oldestPendingMs:current.queueAgeMs });
              current = undefined;
            }
          }
          if (!resources.length || now - resources.at(-1).now >= 100) {
            resources.push({ now, epochMs: Date.now(), trackedBytes:layers.trackedBytes,
              resourceStats: layers.resourceStats(), memory: {...renderer.info.memory},
              calls: renderer.info.render.calls, triangles: renderer.info.render.triangles,
              autosave: recovery && {active:recovery.active, bytes:recovery.lastBytes,
                copyMs:recovery.lastCopyMs, totalMs:recovery.lastMs, warning:recovery.warning} });
          }
          const mesh = profileIndexedMesh ? sampleMesh() : undefined;
          if (index === endIndex && !current) {
            idleSince ??= now;
            if (now - idleSince >= (profileIndexedMesh ? 5500 : growth ? 0 : 5500)) {
              const rate = session?.frameRate ?? null;
              const layer = ${hardwareProfile} ? renderer.xr.getBaseLayer() : null;
              const binding = layer && "textureWidth" in layer ? renderer.xr.getBinding() : null;
              const xrCapabilities = layer ? {
                layer: layer.constructor.name,
                framebuffer: [layer.framebufferWidth ?? layer.textureWidth, layer.framebufferHeight ?? layer.textureHeight],
                fixedFoveation: layer.fixedFoveation ?? null,
                nativeProjectionScale: binding?.nativeProjectionScaleFactor ?? null,
                supportedFrameRates: Array.from(session?.supportedFrameRates ?? []),
                canUpdateTargetFrameRate: typeof session?.updateTargetFrameRate === "function",
                multiviewExtensions: (gl.getSupportedExtensions() ?? []).filter((name) => /multiview/i.test(name)),
              } : null;
              const missedCallbackSlots = rate ? frames.reduce((n, ms) =>
                n + Math.max(0, Math.round(ms * rate / 1000) - 1), 0) : null;
              const meshProfile = meshIO && {...meshIO, ...mesh, trackedPeakBytes, cpuMeshPeakBytes,
                undoMeshPeakBytes, archiveBytes:archive?.byteLength,
                paintBytes:layers.resourceStats().paintBytes, maskBytes:layers.resourceStats().maskBytes};
              const worker = Object.fromEntries(Object.entries(replayLiveMeshWorker.metrics)
                .map(([key, value]) => [key, value - workerStart[key]]));
              stop();
              async function checksums() {
                if (!archive) return {};
                const sha = async (bytes) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
                  (b) => b.toString(16).padStart(2, "0")).join("");
                // Fresh browser contexts generate new metadata IDs. The native payload
                // has the actual Float32 field, mask and paint records.
                const metadataBytes = new DataView(archive).getUint32(12, true);
                const archiveHash = await sha(new Uint8Array(archive, 16 + metadataBytes));
                layers.updateMaskOverlays(Infinity);
                const hashes = [];
                const { mesher } = layers.active;
                for (const {id, geometry} of mesher.snapshotUpdates()) {
                  if (!geometry.getAttribute("position").count) continue;
                  const expanded = geometry.index ? geometry.toNonIndexed() : geometry;
                  const attributes = [];
                  for (const name of ["position","normal","color","sculptMaskWeight"]) {
                    const attribute = expanded.getAttribute(name);
                    attributes.push(attribute ? await sha(attribute.array) : null);
                  }
                  hashes.push([mesher.chunkKey(id), attributes]);
                }
                const meshHashes = await Promise.all(["position","normal","color","sculptMaskWeight"].map(
                  (_, i) => sha(new TextEncoder().encode(JSON.stringify(hashes.map(([key, attributes]) => [key, attributes[i]]))))));
                return {archiveHash, meshHashes};
              }
              checksums().then((hashes) => resolve({ meshProfile, worker, ...hashes,
                immersive, rate, frames, frameCpu, stages, poseFrames, trackedFrames, missedCallbackSlots, actions, resources,
                triangles:layers.active.triangles, spacingMm:layers.active.volume.step*1000,
                renderer: { backend:gl.getParameter(gl.VERSION), pixelRatio:renderer.getPixelRatio(),
                  framebufferScale: renderer.xr.getFramebufferScaleFactor?.(),
                  foveation:renderer.xr.getFoveation(), xrCapabilities } }), reject);
            }
          }
        } catch (error) { stop(error); }
      };
    });
  }
};
`;
const controllerQuest = `
if (location.search.includes("phase97Controller=1")) {
  document.querySelector("#xr-entry-slot").after(Object.assign(document.createElement("p"), {
    textContent:"Enter Studio and make short Clay dabs on the starter sphere. It resets after eight hits.",
  }));
  renderer.xr.addEventListener("sessionstart", () => {
    const session = renderer.xr.getSession();
    const seed = replaySave(layers.project);
    const rows = [{indexed:false, actions:[], misses:0}, {indexed:true, actions:[], misses:0}];
    let variant = 0, current, tracked = new Set(), last = Promise.resolve();
    function report(state) {
      // Serialize writes so a late intermediate request cannot replace the final report.
      const body = JSON.stringify({state, result:rows});
      last = last.catch(console.error).then(() => fetch("/__phase97_quest_result", {
        method:"POST", headers:{"Content-Type":"application/json"}, body,
      }));
    }
    installReplayProject(replayOpen(seed), false);
    rows[0].rate = rows[1].rate = session.frameRate ?? null;
    function press(event) {
      if (current || !tracked.has(event.inputSource)) return;
      current = {
        source:event.inputSource, started:event.timeStamp, revision:layers.active.surface.revision,
        epochMs:Date.now(), handedness:event.inputSource.handedness, profiles:event.inputSource.profiles,
      };
    }
    function release(event) {
      if (current?.source === event.inputSource) current.released = event.timeStamp;
    }
    session.addEventListener("selectstart", press);
    session.addEventListener("selectend", release);
    session.addEventListener("end", () => {
      delete window.phase97After;
      report(rows[1].actions.length === 8 ? "complete" : "ended");
    }, {once:true});
    window.phase97After = (_, frame) => {
      if (!frame || frame.session !== session || session.visibilityState !== "visible") return;
      const space = renderer.xr.getReferenceSpace();
      tracked = new Set([...session.inputSources].filter((source) => {
        if (!space || source.targetRayMode !== "tracked-pointer" || !source.gamepad) return false;
        const pose = frame.getPose(source.targetRaySpace, space);
        return pose && !pose.emulatedPosition;
      }));
      if (!current) return;
      const now = performance.now();
      if (current.submission === undefined && current.revision !== layers.active.surface.revision)
        current.submission = now - current.started;
      if (current.released === undefined || layers.pendingChunks) return;
      const row = rows[variant];
      if (current.submission === undefined) row.misses++;
      else row.actions.push({
        firstSubmissionMs:current.submission, releaseToDrainMs:now-current.released,
        epochMs:current.epochMs, handedness:current.handedness, profiles:current.profiles,
      });
      current = undefined;
      report("running");
      if (row.actions.length === 8) {
        if (variant === 0) {
          variant++;
          installReplayProject(replayOpen(seed), true);
        } else void session.end();
      }
    };
    report("entered");
  }, {once:true});
}
`;
const autoQuest = `
if (location.search.includes("phase97Auto=1") && !location.search.includes("phase97Controller=1")) {
  const startup = document.createElement("span");
  startup.textContent = "The sculpt profiling replay will start when you enter Studio.";
  document.querySelector("#xr-entry-slot").after(startup);
  let started = false;
  renderer.xr.addEventListener("sessionstart", () => {
    if (started) return;
    started = true;
    setTimeout(async () => {
      const workloads = ${JSON.stringify(growth ? cases : [compact])};
      const variants = ${JSON.stringify(Array.from({ length: trials }, (_, trial) => variants(trial)))};
      const growth = ${growth};
      const result = [];
      async function publish(state, error) {
        await fetch("/__phase97_quest_result", {
          method: "POST", headers: {"Content-Type":"application/json"},
          body: JSON.stringify({state, error, result}),
        });
      }
      try {
        await publish("entered");
        for (let trial = 0; trial < variants.length; trial++)
          for (const {kind, span, resolution, extent, strokes} of workloads)
            for (const [sparse, indexed, predictCost, background, contiguous] of variants[trial]) {
              window.phase97Replay.install(sparse, resolution, extent, indexed, predictCost, background, contiguous);
              const row = await window.phase97Replay.run(strokes, true, growth);
              if (${workerProfile} && (Boolean(row.worker.batches) !== background || row.worker.failures))
                throw new Error("Unexpected live mesh worker activity or fallback");
              const paired = result.find((r) => r.trial === trial && r.kind === kind && r.span === span && (r.sparse !== sparse || r.indexed !== indexed || r.predictCost !== predictCost || r.background !== background || r.contiguous !== contiguous));
              result.push({trial, kind, span, sparse, indexed, predictCost, background, contiguous, ...row});
              if (paired) {
                const differences = ["triangles", "spacingMm", "rate", "renderer", "archiveHash", "meshHashes"]
                  .filter((key) => JSON.stringify(paired[key]) !== JSON.stringify(row[key]));
                if (differences.length) throw new Error("Pair differed in " + differences.join(", "));
              }
              await publish("running");
            }
        await publish("complete");
      } catch (error) {
        await publish("failed", String(error));
      } finally {
        await renderer.xr.getSession()?.end();
      }
    }, 0);
  });
}
`;
function inject(source, anchor, replacement) {
  assert(source.includes(anchor), `Missing editor benchmark anchor ${anchor}`);
  return source.replace(anchor, replacement);
}
function instrumentStages(source, id) {
  function wrap(statement, stage) {
    source = source.replaceAll(
      statement,
      `{ const start = performance.now(); ${statement} globalThis.phase97Stage?.("${stage}", start); }`,
    );
  }
  if (id.endsWith("/src/mesh.ts")) {
    source = inject(
      source,
      "      chunk.mixedSigns = region",
      "      const packStart = performance.now();\n      chunk.mixedSigns = region",
    );
    source = inject(
      source,
      "      this.triangleCount +=",
      '      globalThis.phase97Stage?.("packing", packStart);\n      this.triangleCount +=',
    );
  }
  if (id.endsWith("/src/independent-layers.ts")) {
    wrap("this.surface.update(update.updates);", "publication");
    for (const [object, stage] of [
      ["paintSurface", "paint"],
      ["maskOverlay", "mask"],
    ]) {
      const call = new RegExp(`runtime\\.${object}\\.update\\([\\s\\S]*?\\n      \\);`).exec(
        source,
      )?.[0];
      assert(call, `Missing ${object} benchmark anchor`);
      wrap(call, stage);
    }
  }
  if (id.endsWith("/src/main.ts")) wrap("renderer.render(scene, camera);", "render");
  return source;
}

async function serve() {
  const server = await createServer({
    server: { host: "127.0.0.1", port, strictPort: true, hmr: false, watch: null },
    plugins: [
      {
        name: "centra-phase97-editor-profile",
        enforce: "pre",
        configureServer(server) {
          if (mode !== "serve" || !output) return;
          server.middlewares.use("/__phase97_quest_result", async (req, res) => {
            if (req.method !== "POST" || req.headers.origin !== origin) {
              res.writeHead(403).end();
              return;
            }
            try {
              const parts = [];
              let bytes = 0;
              for await (const part of req) {
                bytes += part.length;
                if (bytes > 8 * 1024 ** 2)
                  throw new Error("Benchmark report exceeded its envelope");
                parts.push(part);
              }
              const data = JSON.parse(Buffer.concat(parts).toString("utf8"));
              await writeFile(output, JSON.stringify(data, null, 2));
              res.writeHead(204).end();
            } catch (error) {
              console.error(error);
              res.writeHead(400).end();
            }
          });
        },
        transform(source, id) {
          if (stageProfile) source = instrumentStages(source, id);
          if (indexedProfile && id.endsWith("/src/mesh-extraction.ts"))
            return inject(
              source,
              "export function extractRegion(",
              `
              export function extractRegion(...args: Parameters<typeof replayExtractRegion>) {
                const start = performance.now();
                const result = replayExtractRegion(...args);
                globalThis.phase97Extract?.(start);
                globalThis.phase97Stage?.("extraction", start);
                return result;
              }
              function replayExtractRegion(`,
            );
          if (!id.endsWith("/src/main.ts"))
            return stageProfile &&
              (id.endsWith("/src/independent-layers.ts") || id.endsWith("/src/mesh.ts"))
              ? source
              : undefined;
          return (
            inject(
              inject(
                inject(
                  source,
                  "  const cpuStart = performance.now();",
                  "  window.phase97Before?.(now, frame);\n  const cpuStart = performance.now();",
                ),
                "    xrExperience!.finishFrame(performance.now() - cpuStart);",
                "    window.phase97After?.(now, frame);\n    xrExperience!.finishFrame(performance.now() - cpuStart);",
              ),
              "  if (questCapture.active) {\n    const time",
              "  window.phase97After?.(now, frame);\n  if (questCapture.active) {\n    const time",
            ) +
            `\nimport { liveMeshWorker as replayLiveMeshWorker } from "./live-mesh-client";
            import { SDFVolume as ReplayDenseVolume } from "./sdf";
            import { MoveMeshPreview as ReplayMovePreview } from "./move-mesh-preview";
            import { openSculptProject as replayOpen, saveSculptProject as replaySave } from "./project";
            if (location.search.includes("phase97Replay=1")) {
              ${editor}
              ${mode === "serve" && output ? autoQuest + controllerQuest : ""}
            }\n`
          );
        },
      },
    ],
  });
  await server.listen();
  console.log(mode === "serve" && output ? `${url}&phase97Auto=1` : url);
  return server;
}
async function instrumentProcesses(browser) {
  const cdp = await browser.newBrowserCDPSession(),
    run = promisify(execFile),
    samples = [];
  let pending;
  const timer = setInterval(() => {
    pending ??= (async () => {
      const from = Date.now();
      const { processInfo } = await cdp.send("SystemInfo.getProcessInfo");
      const { stdout } = await run("ps", [
        "-o",
        "pid=,rss=",
        "-p",
        processInfo.map(({ id }) => id).join(","),
      ]);
      const rss = new Map(
        stdout
          .trim()
          .split("\n")
          .map((line) => line.trim().split(/\s+/).map(Number)),
      );
      samples.push({
        from,
        to: Date.now(),
        processes: processInfo.map(({ id, type, cpuTime }) => ({
          id,
          type,
          cpuTime,
          rssKiB: rss.get(id) ?? null,
        })),
      });
    })()
      .catch((error) => samples.push({ error: String(error) }))
      .finally(() => {
        pending = undefined;
      });
  }, 350);
  return async () => {
    clearInterval(timer);
    await pending;
    await cdp.detach();
    return samples;
  };
}
async function runDesktopCase(
  page,
  workload,
  sparse,
  indexed,
  predictCost,
  background,
  contiguous,
) {
  await page.evaluate(
    ({ sparse, indexed, predictCost, background, contiguous, resolution, extent }) =>
      window.phase97Replay.install(
        sparse,
        resolution,
        extent,
        indexed,
        predictCost,
        background,
        contiguous,
      ),
    {
      sparse,
      indexed,
      predictCost,
      background,
      contiguous,
      resolution: workload.resolution,
      extent: workload.extent,
    },
  );
  return page.evaluate(({ strokes, growth }) => window.phase97Replay.run(strokes, false, growth), {
    strokes: workload.strokes,
    growth,
  });
}
if (mode === "serve") {
  await serve();
} else {
  assert(output);
  const server = await serve();
  const result = [];
  try {
    for (let trial = 0; trial < trials; trial++)
      for (const workload of cases)
        for (const [sparse, indexed, predictCost, background, contiguous] of variants(trial)) {
          const browser = await chromium.launch({
            executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
          });
          try {
            const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } }),
              errors = [];
            page.on("pageerror", (error) => errors.push(error.message));
            await page.goto(url);
            await page.waitForFunction(() => !!window.phase97Replay);
            const stop = await instrumentProcesses(browser);
            try {
              const row = await runDesktopCase(
                page,
                workload,
                sparse,
                indexed,
                predictCost,
                background,
                contiguous,
              );
              assert.deepEqual(errors, []);
              if (workerProfile) {
                assert.equal(Boolean(row.worker.batches), background);
                assert.equal(row.worker.failures, 0, "Live mesh worker errors");
              }
              const paired = result.find(
                (r) =>
                  r.trial === trial &&
                  r.kind === workload.kind &&
                  r.span === workload.span &&
                  (r.sparse !== sparse ||
                    r.indexed !== indexed ||
                    r.predictCost !== predictCost ||
                    r.background !== background ||
                    r.contiguous !== contiguous),
              );
              if (paired) {
                assert.equal(paired.triangles, row.triangles);
                assert.equal(paired.spacingMm, row.spacingMm);
                assert.deepEqual(paired.renderer, row.renderer);
                assert.equal(paired.archiveHash, row.archiveHash);
                assert.deepEqual(
                  paired.meshHashes,
                  row.meshHashes,
                  "Expanded position, normal, colour and mask digests",
                );
              }
              result.push({
                trial,
                kind: workload.kind,
                span: workload.span,
                sparse,
                indexed,
                predictCost,
                background,
                contiguous,
                ...row,
                browser: browser.version(),
                processes: await stop(),
              });
              console.log(workload.kind, sparse, row.triangles, row.actions.length);
              await writeFile(output, JSON.stringify(result, null, 2));
            } catch (error) {
              await stop();
              throw error;
            }
          } finally {
            await browser.close();
          }
        }
  } finally {
    await server.close();
  }
}
