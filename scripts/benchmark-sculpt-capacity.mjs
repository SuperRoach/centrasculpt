// Alternate two independently compiled editors. No limit override or external input.
import "./compile-core.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { cpus, loadavg } from "node:os";
import { setTimeout as wait } from "node:timers/promises";
import { chromium } from "@playwright/test";
import { createServer } from "vite";
import { fillSpheres } from "./fixtures/sculpt-capacity.mjs";

const root = "work/phase-11-9",
  web = process.argv.includes("--browser");
mkdirSync(root, { recursive: true });
const rows = [],
  report = root + (web ? "/web-" : "/node-") + Date.now() + ".json";
console.log(report);
const pairs = Number(process.env.SCULPT_PAIRS ?? 2);
assert(Number.isInteger(pairs) && pairs > 0 && pairs <= 4);
// A saved pre-scheduling build lets us isolate release timing from memory changes.
const scheduling = process.argv.includes("--compare-scheduling");
const paths = {
  base: process.env.SCULPT_BASE || root + (scheduling ? "/pre-scheduling" : "/base"),
  current: "work/test-build",
};
// Measure the host outside of each replay. The software renderer alone
// can occupy most cores, so load averages during the run are ambiguous.
function cpuTime() {
  let idle = 0,
    total = 0;
  for (const { times } of cpus()) {
    idle += times.idle;
    for (const t of Object.values(times)) total += t;
  }
  return { idle, total };
}
async function idlePercent() {
  const a = cpuTime();
  await wait(1000);
  const b = cpuTime();
  return (100 * (b.idle - a.idle)) / (b.total - a.total);
}
async function core(build) {
  const modules = await Promise.all(
    ["independent-layers", "layers", "project", "sparse-sdf", "mesh"].map(
      (name) => import("../" + build + "/" + name + ".mjs"),
    ),
  );
  return Object.assign({}, ...modules);
}
const settings = {
  mode: "add",
  radius: 0.22,
  strength: 0.8,
  hardness: 0.6,
  camera: { position: [2, 2, 3], target: [0, 0, 0] },
};
function signature(editor, lib) {
  const hash = createHash("sha256").update(new Uint8Array(lib.saveSculptProject(editor.project)));
  for (const { geometry: g } of editor.active.mesher.snapshotUpdates()) {
    for (const name of ["position", "normal", "color", "sculptMaskWeight"]) {
      const attr = g.getAttribute(name);
      if (attr) hash.update(attr.array);
    }
    if (g.index) hash.update(g.index.array);
  }
  return hash.digest("hex");
}

// Runs in both Node and Chromium. A near publication needs changed, nonempty
// geometry within one brush radius, followed by render submission in Chromium.
async function replay({ lib, archive, draw, frame, readback, signature, radius, mib }) {
  const editor = new lib.IndependentLayers(lib.openSculptProject(archive)),
    rt = editor.active,
    v = rt.volume,
    step = v.step,
    now = () => performance.now();
  const row = {
    side: v.resolution,
    triangles: rt.triangles,
    mib,
    live: editor.trackedBytes,
    mesh: rt.mesher.ownedGeometryBytes,
    chunks: rt.surface.group.children.length,
  };
  // Keep individual service events. A dozen inputs are too few to
  // distinguish a single missed frame from a sustained shift by p95 alone.
  if (frame) row.service = [];
  const stats = {
    begin: [],
    apply: [],
    release: [],
    publication: [],
    near: [],
    queue: [],
    slice: [],
    interval: [],
    settled: [],
  };
  const sync = () => {
    while (editor.pendingChunks) editor.drainSparseMeshes();
    editor.updateMaskOverlays(Infinity);
  };
  editor.setUndoMeshCacheEnabled(true);
  editor.growthLimits.maxTransientBytes = mib * 1024 ** 2;
  let point,
    near = false;
  const surface = rt.surface,
    update = surface.update.bind(surface);
  surface.update = (batch) => {
    const start = now();
    update(batch);
    stats.publication.push(now() - start);
    if (
      point &&
      batch.some(
        ({ bounds: b, geometry: g }) =>
          g.attributes.position.count &&
          ["x", "y", "z"].every(
            (k, a) =>
              point[k] >= v.coordinate(b.min[a], a) - step * 4 &&
              point[k] <= v.coordinate(b.max[a], a) + step * 4,
          ),
      )
    )
      near = true;
  };
  try {
    const samples = frame ? 12 : 24;
    let cache = 0,
      pending = 0,
      peak = row.live,
      long = 0,
      callbacks = 0;
    const origin = 31.5 + 64 * Math.floor(v.resolution / 128);
    const pose = (i) => ({
      x: v.coordinate(origin + (i % 6) - 2.5, 0),
      y: v.coordinate(origin + Math.floor(i / 6) - 1, 1),
      z: v.coordinate(origin + radius, 2),
    });
    // Use analytic fractional coordinates, with a fixed sample footprint at each spacing.
    if (frame)
      for (let i = 0; i < 4; i++) {
        await frame();
        draw(rt);
      }
    let prev, lastEnd;
    for (let i = 0; i < samples; i++) {
      point = pose(i);
      near = false;
      let start,
        submitted = false;
      do {
        if (frame) {
          const timestamp = await frame();
          if (prev !== undefined) stats.interval.push(timestamp - prev);
          prev = timestamp;
        }
        const t = now();
        if (start === undefined) {
          start = t;
          editor.beginStroke();
          const a = now();
          if (!editor.applyStrokeLocal(point, step * 4, "subtract", 0.8, 1 / 90, 0.6, false))
            throw Error("Missed dab " + i);
          const b = now();
          pending = Math.max(pending, rt.history.pendingMemoryEstimate);
          editor.finishStroke(true);
          stats.begin.push(a - t);
          stats.apply.push(b - a);
          stats.release.push(now() - b);
          cache = Math.max(cache, editor.undoMeshCacheBytes);
        }
        const oldest = rt.mesher.oldestPendingAt,
          service = now(),
          age = oldest === undefined ? undefined : service - oldest;
        if (age !== undefined) stats.queue.push(age);
        const dirty = frame && rt.mesher.pendingChunks;
        editor.drainSparseMeshes(3);
        const publicationEnd = frame && now();
        if (draw) row.calls = draw(rt);
        const end = now();
        if (frame) {
          row.service.push({
            dab: i,
            age,
            dirty,
            remaining: rt.mesher.pendingChunks,
            gap: lastEnd === undefined ? undefined : t - lastEnd,
            input: service - t,
            mesh: publicationEnd - service,
            draw: end - publicationEnd,
          });
          lastEnd = end;
        }
        if (near && !submitted) {
          stats.near.push(end - start);
          submitted = true;
        }
        stats.slice.push(end - t);
        if (end - t > 1000 / 90) long++;
        if (++callbacks > 5000) throw Error("Queue did not drain");
      } while (editor.pendingChunks);
      if (!submitted) throw Error("No local publication");
      stats.settled.push(now() - start);
      peak = Math.max(peak, editor.trackedBytes);
    }
    Object.assign(row, {
      samples,
      callbacks,
      long,
      cache,
      pending,
      peak,
      scratch: v.scratchBytes,
      halo: rt.mesher.haloBytes,
      history: rt.history.memoryBytes,
    });
    const pct = (a, p) => a.slice().sort((x, y) => x - y)[Math.ceil(a.length * p) - 1];
    for (const [key, a] of Object.entries(stats))
      if (a.length) row[key] = [pct(a, 0.5), pct(a, 0.95), Math.max(...a)];
    if (frame) row.over33 = stats.interval.filter((d) => d > 33.4).length;
    row.warning = editor.sparseDiagnostics().capacityWarning;
    if (frame) {
      // Submission does not prove visibility. Separately sample the front
      // centre island, with a blocking readback after each service slice.
      // A stable control frame rules out unrelated pixel movement.
      row.pixels = [];
      const changed = (a, b) => {
        let count = 0;
        for (let i = 0; i < a.length; i += 4)
          if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) count++;
        return count;
      };
      for (const [x, y] of [
        [-4, -4],
        [4, -4],
        [-4, 4],
        [4, 4],
      ]) {
        point = {
          x: v.coordinate(95.5 + x),
          y: v.coordinate(95.5 + y, 1),
          z: v.coordinate(159.5 + radius, 2),
        };
        const before = readback(rt);
        await frame();
        // Time the existing unchanged control separately. This includes
        // the cost of drawing every island and synchronising the GPU.
        const controlStart = now(),
          control = readback(rt),
          controlMs = now() - controlStart;
        if (changed(before, control)) throw Error("Unstable control frame");
        await frame();
        const start = now();
        editor.beginStroke();
        if (!editor.applyStrokeLocal(point, step * 4, "subtract", 0.8, 1 / 90, 0.6, false))
          throw Error("Front dab missed");
        editor.finishStroke(true);
        for (let slice = 1; ; slice++) {
          editor.drainSparseMeshes(3);
          const beforeDrawMs = now() - start,
            after = readback(rt),
            ms = now() - start,
            count = changed(before, after);
          if (count) {
            row.pixels.push({ ms, count, slice, controlMs, beforeDrawMs });
            break;
          }
          if (!editor.pendingChunks || slice === 64) throw Error("No visible pixel change");
          await frame();
        }
        sync();
      }
      // The second paint stroke touches previously uniform chunks after GPU upload.
      row.hashes = [];
      for (const x of [31.5, 159.5]) {
        editor.beginStroke("paint");
        if (
          !editor.applyStrokeLocal(
            { x: v.coordinate(x), y: v.coordinate(95.5, 1), z: v.coordinate(159.5 + radius, 2) },
            step * 7,
            "paint",
            1,
            1 / 30,
            0.6,
          )
        )
          throw Error("Paint missed");
        editor.finishStroke();
        sync();
        draw(rt);
        const bytes = new TextEncoder().encode(document.querySelector("canvas").toDataURL());
        row.hashes.push(Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))));
      }
    }
    if (signature) {
      const final = signature(editor, lib);
      if (!editor.undo()) throw Error("No undo");
      sync();
      const undo = signature(editor, lib);
      if (undo === final || !editor.undo(true)) throw Error("No redo");
      sync();
      if (signature(editor, lib) !== final) throw Error("Redo mismatch");
      const file = lib.saveSculptProject(editor.project);
      const reopened = lib.openSculptProject(file);
      if (!Buffer.from(file).equals(Buffer.from(lib.saveSculptProject(reopened))))
        throw Error("Reopen mismatch");
      const t = now();
      for (const mode of ["paint", "mask"]) {
        editor.beginStroke(mode === "paint" ? "paint" : true);
        if (!editor.applyStrokeLocal(point, step * 5, mode, 0.8, 1 / 60, 0.6)) throw Error(mode);
        editor.finishStroke();
        sync();
      }
      row.overlayMs = now() - t;
      row.paintCPU = editor.resourceStats().paintAttributeBytes;
      const attributes = new Set();
      for (const m of surface.group.children)
        for (const a of ["color", "sculptMaskWeight"]) {
          const attr = m.geometry.getAttribute(a);
          if (attr) attributes.add(attr.array.buffer);
        }
      row.overlayBytes = [...attributes].reduce((n, a) => n + a.byteLength, 0);
      row.trackedWithChannels = editor.trackedBytes;
      row.hashes = [final, undo, signature(editor, lib)];
    }
    return row;
  } finally {
    editor.dispose();
  }
}

let server, browser;
try {
  if (web) {
    server = await createServer({
      configFile: false,
      server: { host: "127.0.0.1", port: 5437, strictPort: true, hmr: false },
      optimizeDeps: { include: ["three"] },
    });
    await server.listen();
    browser = await chromium.launch(
      process.argv.includes("--full-chromium") ? { channel: "chromium" } : {},
    );
    console.log(browser.version());
  }
  const lib = await core(paths.current);
  for (const [side, radius, mib] of web
    ? [[192, 22.1976318359375, 256]]
    : [
        [64, 22.1976318359375, 256],
        [128, 22.1976318359375, 256],
        [192, 19, 64],
        [192, 22.1976318359375, 256],
      ]) {
    const volume = new lib.SparseSDFVolume(side);
    fillSpheres(volume, radius);
    const archive = lib.saveSculptProject(lib.createBaseProject(volume, settings));
    let ref;
    for (let pair = 1; pair <= pairs; pair++)
      for (const build of pair % 2 ? ["base", "current"] : ["current", "base"]) {
        global.gc?.();
        let row;
        if (browser) {
          const idleBefore = await idlePercent();
          const page = await browser.newPage({ viewport: { width: 864, height: 540 } });
          try {
            await page.route("**/probe.html", (route) =>
              route.fulfill({ contentType: "text/html", body: "<canvas></canvas>" }),
            );
            await page.goto("http://127.0.0.1:5437/probe.html");
            await page.addScriptTag({
              content:
                "window.settings=" +
                JSON.stringify(settings) +
                ";window.replay=" +
                replay.toString(),
            });
            row = await page.evaluate(
              async ({ side, radius, mib, dir }) => {
                const mods = await Promise.all(
                  ["independent-layers", "layers", "project", "sparse-sdf"].map(
                    (name) => import("/" + dir + "/" + name + ".mjs"),
                  ),
                );
                const lib = Object.assign({}, ...mods);
                const { fillSpheres } = await import("/scripts/fixtures/sculpt-capacity.mjs");
                const { WebGLRenderer, Scene, PerspectiveCamera, HemisphereLight } = await import(
                  "/scripts/fixtures/capacity-renderer.mjs"
                );
                const volume = new lib.SparseSDFVolume(side);
                fillSpheres(volume, radius);
                const file = lib.saveSculptProject(lib.createBaseProject(volume, window.settings));
                const scene = new Scene(),
                  camera = new PerspectiveCamera(46, 864 / 540, 0.01, 50),
                  renderer = new WebGLRenderer({ canvas: document.querySelector("canvas") });
                renderer.setSize(864, 540);
                camera.position.z = 5.5;
                const light = new HemisphereLight(0xffffff, 0xffffff);
                scene.add(light);
                const draw = (rt) => {
                  if (rt.surface.group.parent !== scene) scene.add(rt.surface.group);
                  renderer.render(scene, camera);
                  if (
                    !renderer.info.render.calls ||
                    renderer.info.render.triangles !== rt.triangles
                  )
                    throw Error(
                      "Incomplete render " +
                        renderer.info.render.calls +
                        " " +
                        renderer.info.render.triangles +
                        " / " +
                        rt.triangles,
                    );
                  return renderer.info.render.calls;
                };
                const result = await window.replay({
                  lib,
                  archive: file,
                  draw,
                  readback(rt) {
                    // A directional gradient reveals the changed normals.
                    light.groundColor.setHex(0x202530);
                    draw(rt);
                    const gl = renderer.getContext(),
                      pixels = new Uint8Array(96 * 96 * 4);
                    gl.readPixels(384, 222, 96, 96, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
                    return pixels;
                  },
                  frame: () => new Promise(requestAnimationFrame),
                  radius,
                  mib,
                });
                const gl = renderer.getContext(),
                  info = gl.getExtension("WEBGL_debug_renderer_info");
                result.renderer = gl.getParameter(
                  info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER,
                );
                return result;
              },
              { side, radius, mib, dir: paths[build] },
            );
          } finally {
            await page.context().close();
          }
          row.idlePercent = [idleBefore, await idlePercent()];
        } else
          row = await replay({ lib: await core(paths[build]), archive, radius, mib, signature });
        ref ??= row;
        assert.equal(row.triangles, ref.triangles);
        if (browser) assert.notDeepEqual(row.hashes[0], row.hashes[1]);
        if (build === "current" && row.triangles === 1492992) assert.match(row.warning, /triangle/);
        assert.deepEqual(row.hashes, ref.hashes);
        if (scheduling)
          for (const k of ["mesh", "cache", "peak", "pending", "history", "scratch", "halo"])
            assert.equal(row[k], ref[k], k);
        Object.assign(row, { pair, build, reference: paths.base, load: loadavg() });
        rows.push(row);
        console.log(JSON.stringify(row));
        writeFileSync(report, JSON.stringify(rows, null, 2));
      }
  }
} finally {
  await browser?.close();
  await server?.close();
}
