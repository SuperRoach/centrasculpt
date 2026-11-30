// Fresh process per backend and fixture. All lattice values are copied losslessly.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FIXTURES, POSES } from "./fixtures/personal-stamp-baseline.mjs";

const [directory, output, sizeArg, backend, fixture, archivePath] = process.argv.slice(2);
assert(directory && output, "Pass the Phase 8.3 masters directory and an output path.");
const sizes = [128, 192];
if (!backend && process.env.PHASE102_OPEN_ONLY) {
  await import("./compile-core.mjs");
  const temporary = mkdtempSync(join(tmpdir(), "exact-master-open-"));
  const file = join(temporary, "fixture.form");
  const results = [];
  try {
    for (const size of sizes)
      for (const { id } of FIXTURES) {
        const run = (mode) => {
          const row = spawnSync(
            process.execPath,
            [process.argv[1], directory, output, String(size), mode, id, file],
            { encoding: "utf8", timeout: 120000 },
          );
          assert.equal(row.status, 0, row.stderr || row.error?.message);
          return JSON.parse(row.stdout || "null");
        };
        run("archive");
        const modes = results.length % 2 ? ["streaming", "staged"] : ["staged", "streaming"];
        results.push({
          size,
          fixture: id,
          ...Object.fromEntries(modes.map((mode) => [mode, run(mode)])),
        });
        writeFileSync(output, JSON.stringify(results, null, 2));
      }
  } finally {
    rmSync(temporary, { recursive: true });
  }
} else if (backend === "streaming" || backend === "staged") {
  const { openSculptProject, saveSculptProject } = await import("../work/test-build/project.mjs");
  const { hydrateProject, projectFieldBuffers, projectTransfer } = await import(
    "../work/test-build/project-transfer.mjs"
  );
  const archive = Uint8Array.from(readFileSync(archivePath)).buffer;
  const peakBeforeKiB = process.resourceUsage().maxRSS;
  const start = performance.now();
  const decoded = openSculptProject(archive, undefined, backend === "streaming");
  const decodeMs = performance.now() - start;
  const snapshot = projectTransfer(decoded, true);
  const buffers = projectFieldBuffers(snapshot);
  const transferBytes = buffers.reduce((sum, buffer) => sum + buffer.byteLength, 0);
  const hydrated = hydrateProject(structuredClone(snapshot, { transfer: buffers }));
  if (backend === "staged") hydrated.activeLayer.volume.compactExactPages();
  const totalMs = performance.now() - start;
  const peakKiB = process.resourceUsage().maxRSS;
  assert.deepEqual(saveSculptProject(hydrated), archive);
  console.log(JSON.stringify({ decodeMs, totalMs, peakBeforeKiB, peakKiB, transferBytes }));
} else if (!backend) {
  await import("./compile-core.mjs");
  const results = [];
  const backends = process.env.PHASE102_CELL
    ? ["dense", "sparse", "hybrid"]
    : process.env.PHASE102_HYBRID
      ? process.env.PHASE102_APPLY
        ? ["dense", "sparse", "hybrid"]
        : ["dense", "sparse", "palette", "range", "hybrid"]
      : ["dense", "sparse"];
  const fixtures =
    process.env.PHASE102_APPLY && !process.env.PHASE102_CELL
      ? FIXTURES.filter(({ id }) => ["horn", "organic-curve", "hollow-part"].includes(id))
      : FIXTURES;
  for (let trial = 0; trial < Number(process.env.PHASE97_LOOKUP_PAIRS ?? 3); trial++)
    for (const size of sizes)
      for (const { id } of fixtures) {
        const pair = new Map();
        for (const backend of trial % 2 ? [...backends].reverse() : backends) {
          const row = spawnSync(
            process.execPath,
            [process.argv[1], directory, output, String(size), backend, id],
            { encoding: "utf8", timeout: 120000 },
          );
          assert.equal(row.status, 0, row.stderr || row.error?.message);
          pair.set(backend, JSON.parse(row.stdout));
        }
        const dense = pair.get("dense");
        for (const [name, candidate] of pair) {
          assert.deepEqual(candidate.checksums, dense.checksums, `${id} ${size} ${name}`);
          if (candidate.signatures) assert.deepEqual(candidate.signatures, dense.signatures);
          if (candidate.archive && name !== "dense")
            assert.equal(candidate.archive, pair.get("sparse").archive);
        }
        results.push({ trial, size, fixture: id, ...Object.fromEntries(pair) });
        writeFileSync(output, JSON.stringify(results, null, 2));
      }
} else {
  const { openSculptProject } = await import("../work/test-build/project.mjs");
  const { SDFVolume } = await import("../work/test-build/sdf.mjs");
  const { SparseSDFVolume } = await import("../work/test-build/sparse-sdf.mjs");
  const { randomGenerator } = await import("./research/narrow-band-evidence.mjs");
  const size = Number(sizeArg);
  const project = openSculptProject(
    Uint8Array.from(readFileSync(join(directory, `${fixture}.form`))).buffer,
  );
  const source = project.activeLayer.volume;
  const volume =
    backend !== "dense"
      ? new SparseSDFVolume(size, source.extent)
      : new SDFVolume(size, source.extent, false);
  const amount = size ** 3;
  if (source.resolution === size && backend === "dense") volume.values.set(source.values);
  else
    for (let z = 0; z < size; z++)
      for (let y = 0; y < size; y++)
        for (let x = 0; x < size; x++) {
          const index = volume.index(x, y, z);
          const value =
            source.resolution === size
              ? source.values[index]
              : source.sampleLocal({
                  x: volume.coordinate(x),
                  y: volume.coordinate(y),
                  z: volume.coordinate(z),
                });
          volume.writeVoxel(index, value);
        }

  if (backend === "archive") {
    const { saveSculptProject } = await import("../work/test-build/project.mjs");
    project.activeLayer.volume = volume;
    writeFileSync(archivePath, new Uint8Array(saveSculptProject(project)));
    process.exit(0);
  }

  const cachePages = Number(process.env.PHASE102_PAGE_CACHE ?? 0);
  if (cachePages > 0) {
    assert(Number.isInteger(cachePages) && cachePages <= 32);
    const { PackedSdfPage } = await import("../work/test-build/packed-sdf-page.mjs");
    const read = PackedSdfPage.prototype.read;
    const cache = new Map();
    let last,
      consecutive = 0;
    const decode = (page, target) => {
      for (let i = 0; i < target.length; i++) target[i] = read.call(page, i);
      return target;
    };
    PackedSdfPage.prototype.decode = function () {
      return decode(this, new Float32Array(512));
    };
    PackedSdfPage.prototype.read = function (index) {
      const decoded = cache.get(this);
      if (decoded) return decoded[index];
      if (last !== this) {
        last = this;
        consecutive = 0;
      }
      if (++consecutive < 32) return read.call(this, index);
      let target;
      if (cache.size === cachePages) {
        const oldest = cache.keys().next().value;
        target = cache.get(oldest);
        cache.delete(oldest);
      }
      target = decode(this, target ?? new Float32Array(512));
      cache.set(this, target);
      return target[index];
    };
  }
  const compactStart = performance.now();
  if (backend !== "dense" && backend !== "sparse") volume.compactExactPages(backend);
  const compactMs = performance.now() - compactStart;
  const random = randomGenerator(8302);
  const probes = Array.from({ length: 4096 }, () => [random(), random(), random()]);
  const localPoint = ([x, y, z]) => ({
    x: x * volume.step - volume.extent,
    y: y * volume.step - volume.extent,
    z: z * volume.step - volume.extent,
  });
  const traces = {
    random: probes.map((p) => localPoint(p.map((v) => v * (size - 1)))),
    local: probes.map((p) => localPoint(p.map((v) => (size - 1) / 2 + 5 * v))),
    scan: probes.map((_, i) =>
      localPoint([
        (i % (size - 1)) + 0.2,
        Math.floor(i / (size - 1)) + 0.3,
        Math.floor(size / 2) + 0.1,
      ]),
    ),
  };
  for (const bounds of [0.5, 1, 2])
    traces[`stamp-${bounds}`] = POSES.flatMap((pose) => {
      const cos = Math.cos(pose.rotationXYZ[1]),
        sin = Math.sin(pose.rotationXYZ[1]);
      return probes.map((p) => {
        const [x, y, z] = p.map(
          (v, i) => ((2 * v - 1) * bounds - pose.positionMM[i] / 50) / pose.uniformScale,
        );
        return { x: x * cos + z * sin, y, z: -x * sin + z * cos, scale: pose.uniformScale };
      });
    });
  const checkpoints = [],
    timings = {},
    checksums = {};
  for (let pass = 0; pass < 7; pass++) {
    const snapshot = process.memoryUsage();
    for (const [name, points] of Object.entries(traces)) {
      const start = performance.now();
      let sum = 0;
      if (name.startsWith("stamp"))
        for (const p of points) sum += Math.min(0.2, volume.sampleLocal(p) * p.scale);
      else for (const p of points) sum += volume.sampleLocal(p);
      timings[name] ??= [];
      timings[name].push(performance.now() - start);
      checksums[name] = sum;
    }
    checkpoints.push(snapshot);
  }
  const lookupMaxRSSKiB = process.resourceUsage().maxRSS;
  let operations, signatures, archive, saveOpenMaxRSSKiB;
  if (process.env.PHASE102_HYBRID && ["dense", "sparse", "hybrid"].includes(backend)) {
    const { saveSculptProject } = await import("../work/test-build/project.mjs");
    const { IncrementalMesher } = await import("../work/test-build/mesh.mjs");
    const { SdfLayer } = await import("../work/test-build/layers.mjs");
    const { prepareComposite } = await import("../work/test-build/compositor.mjs");
    const { createPersonalStamp, personalStampSource } = await import(
      "../work/test-build/personal-stamp.mjs"
    );
    const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
    const field = (v) => {
      const digest = createHash("sha256");
      const [nx, ny, nz] = v.dimensions;
      for (let z = 0; z < nz; z++) {
        const { values } = v.readRegion({ min: [0, 0, z], max: [nx - 1, ny - 1, z] });
        digest.update(Buffer.from(values.buffer));
      }
      return digest.digest("hex");
    };
    project.activeLayer.volume = volume;
    const timed = (fn) => {
      const start = performance.now();
      const value = fn();
      return [value, performance.now() - start];
    };
    const [data, saveMs] = timed(() => saveSculptProject(project));
    const [opened, openMs] = timed(() => openSculptProject(data, undefined, backend === "hybrid"));
    archive = hash(Buffer.from(data));
    saveOpenMaxRSSKiB = process.resourceUsage().maxRSS;
    const { hydrateProject, projectFieldBuffers, projectTransfer } = await import(
      "../work/test-build/project-transfer.mjs"
    );
    const [transferred, transferMs] = timed(() => {
      const snapshot = projectTransfer(opened, true);
      const buffers = projectFieldBuffers(snapshot);
      const bytes = buffers.reduce((sum, buffer) => sum + buffer.byteLength, 0);
      const project = hydrateProject(structuredClone(snapshot, { transfer: buffers }));
      return { project, bytes };
    });
    const fieldHash = field(volume);
    assert.equal(field(transferred.project.activeLayer.volume), fieldHash);
    if (backend !== "dense")
      assert.equal(hash(Buffer.from(saveSculptProject(transferred.project))), archive);
    const meshSignature = (v) => {
      const mesher = new IncrementalMesher(v);
      const chunks = [];
      while (mesher.pendingChunks)
        for (const { bounds, geometry } of mesher.rebuildChunks(1)?.updates ?? []) {
          const position = geometry.getAttribute("position");
          if (position.count)
            chunks.push([
              bounds.min.join(","),
              ...["position", "normal"].map((name) => {
                const a = geometry.getAttribute(name).array;
                return hash(Buffer.from(a.buffer, a.byteOffset, a.byteLength));
              }),
            ]);
          geometry.dispose();
        }
      mesher.dispose();
      return chunks.sort((a, b) => a[0].localeCompare(b[0]));
    };
    const chunks = meshSignature(volume);
    project.activeLayer.transform = {
      position: [0.1, -0.2, 0.13],
      rotation: [0.12, 0.4, 0.24],
      scale: [0.8, 0.8, 0.8],
    };
    const cutter = new SdfLayer(new SDFVolume(33), {
      operation: "difference",
      order: project.activeLayer.order + 1,
    });
    const sample = prepareComposite([project.activeLayer, cutter]);
    const samples = traces["stamp-1"];
    const [boolean, booleanMs] = timed(() =>
      hash(Buffer.from(Float64Array.from(samples, ({ x, y, z }) => sample(x, y, z)).buffer)),
    );
    const transformedCells = {};
    const transformedHashes = {};
    if (process.env.PHASE102_CELL) {
      for (const bounds of [0.5, 1, 2]) {
        const points = traces[`stamp-${bounds}`];
        transformedCells[bounds] = [];
        for (let pass = 0; pass < 4; pass++) {
          const [signature, elapsed] = timed(() =>
            hash(Buffer.from(Float64Array.from(points, ({ x, y, z }) => sample(x, y, z)).buffer)),
          );
          transformedCells[bounds].push(elapsed);
          transformedHashes[bounds] = signature;
        }
      }
    }
    let stamp = null,
      stampMs = null,
      stampSetupMs = null,
      stampBytes = null;
    let appliedStamp, bakedBoolean, stampApplyMs, bakeMs, stampMemory;
    if (chunks.length) {
      const [token, setup] = timed(() =>
        createPersonalStamp(project.activeLayer, 1, undefined, (memory) => {
          stampMemory = memory;
        }),
      );
      stampSetupMs = setup;
      const source = personalStampSource(token);
      stampBytes = source.bytes;
      [stamp, stampMs] = timed(() =>
        hash(Buffer.from(Float64Array.from(samples, (p) => source.sample(p)).buffer)),
      );
      if (
        process.env.PHASE102_APPLY &&
        ["horn", "organic-curve", "hollow-part"].includes(fixture)
      ) {
        const { IndependentLayers } = await import("../work/test-build/independent-layers.mjs");
        const { createBaseProject, LayerStack, SculptProject } = await import(
          "../work/test-build/layers.mjs"
        );
        const { sampleBake } = await import("../work/test-build/bake.mjs");
        const target = new SparseSDFVolume(64);
        const editor = new IndependentLayers(createBaseProject(target, project.settings));
        try {
          const [, elapsed] = timed(() => {
            assert(
              editor.stampShape({
                id: "exact-master-stamp",
                targetLayerId: editor.active.layer.id,
                kind: "box",
                operation: "add",
                transform: { position: [0, 0, 0], rotation: [0.1, 0.2, 0.3], scale: [1, 1, 1] },
                dimensions: [1.4, 1.4, 1.4],
                personal: token,
              }),
            );
            while (editor.pendingChunks) editor.drainSparseMeshes();
          });
          stampApplyMs = elapsed;
          appliedStamp = { field: field(target), mesh: meshSignature(target) };
          assert(appliedStamp.mesh.length);
        } finally {
          editor.dispose();
        }
        cutter.transform = {
          position: [0.5, 0, 0],
          rotation: [0, 0, 0],
          scale: [0.4, 0.4, 0.4],
        };
        const composition = new SculptProject(
          new LayerStack([project.activeLayer, cutter]),
          project.settings,
        );
        const bakeStart = performance.now();
        const baked = await sampleBake(composition, {
          resolution: 96,
          center: [0, 0, 0],
          scale: 1.5,
          storage: "sparse",
        });
        const mesh = meshSignature(baked.volume);
        bakeMs = performance.now() - bakeStart;
        bakedBoolean = { field: field(baked.volume), mesh };
      }
    }
    operations = {
      transferMs,
      transferBytes: transferred.bytes,
      saveMs,
      openMs,
      booleanMs,
      stampMs,
      stampSetupMs,
      stampBytes,
      transformedCells,
      stampApplyMs,
      stampMemory,
      decodedCacheBytes: cachePages * 2048,
      bakeMs,
    };
    signatures = {
      field: fieldHash,
      chunks,
      boolean,
      stamp,
      transformedHashes,
      appliedStamp,
      bakedBoolean,
    };
  }
  console.log(
    JSON.stringify({
      timings,
      checksums,
      checkpoints,
      maxRSSKiB: process.resourceUsage().maxRSS,
      valuesBytes: amount * 4,
      workingBytes: backend === "dense" ? amount * 8 : volume.packedPageMemoryBytes,
      lookupMaxRSSKiB,
      saveOpenMaxRSSKiB,
      compactMs,
      operations,
      signatures,
      archive,
      sourceValuesAndScratchBytes: source.values.byteLength * 2,
      residentPages: volume.allocatedPages,
    }),
  );
}
