import {
  AmbientLight,
  Color,
  DirectionalLight,
  MeshStandardMaterial,
  OrthographicCamera,
  Scene,
  WebGLRenderer,
} from "three";
import { exportGlbAsync } from "./export-client";
import { LayerRuntime } from "./independent-layers";
import { LayerStack, SculptProject, SdfLayer, validateId } from "./layers";
import "./paging-experiment.css";
import { MAX_PROJECT_TRIANGLES, saveSculptProject } from "./project";
import { MAX_NATIVE_DECODE_BYTES } from "./project-format";
import { ProjectLibrary } from "./project-library";
import type { Bounds, Point3 } from "./sdf";
import { SparsePageCache } from "./sparse-page-cache";
import { OPFSPageStorage } from "./sparse-page-opfs";
import { SparseSDFVolume } from "./sparse-sdf";
import { ClayStroke } from "./stroke";

const query = new URLSearchParams(location.search);
function select<T extends HTMLElement>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`Missing experimental paging control ${selector}.`);
  return element;
}
const status = select("#paging-status");
const metrics = select("#paging-metrics");
const view = select("#paging-view");
const buttons = document.querySelectorAll<HTMLButtonElement>("[data-action]");
const button = (id: string) => select<HTMLButtonElement>(`[data-action="${id}"]`);
const extent = 0.032;
const settings = {
  mode: "add" as const,
  radius: 0.22,
  strength: 0.8,
  hardness: 0.6,
  camera: {
    position: [0, 0, 1.2] as [number, number, number],
    target: [0, 0, 0] as [number, number, number],
  },
};
const compactLayout = {
  latticeMin: [-64, 0, 0] as Bounds["min"],
  dimensions: [193, 65, 65] as Bounds["max"],
};
const meshFootprintHalo = 20; // Affected 16-cell chunks plus invalidation and gradient stencils.

async function start(): Promise<void> {
  const wide = query.has("wide");
  const layout = wide
    ? { latticeMin: [-352, 0, 0] as Bounds["min"], dimensions: [769, 65, 65] as Bounds["max"] }
    : compactLayout;
  const projectId = validateId(query.get("project") ?? "paging-experiment");
  const layerId = "clay";
  const volume = new SparseSDFVolume(65, extent, undefined, layout);
  const project = new SculptProject(
    new LayerStack([new SdfLayer(volume, { id: layerId })]),
    settings,
    `Sparse Paging (${projectId.slice(0, 48)})`,
    projectId,
  );
  const target = Number(query.get("cache") ?? 16);
  if (!Number.isInteger(target) || target < 1 || target > 1024)
    throw new Error("Cache size must be an integer from 1 to 1024 pages.");
  const warm = Number(query.get("warm") ?? 0);
  if (!Number.isInteger(warm) || warm < 0 || warm > 128)
    throw new Error("Warm reserve must be an integer from 0 to 128 pages.");
  let storage =
    query.has("memory") || typeof Worker === "undefined" || !isSecureContext
      ? undefined
      : new OPFSPageStorage();
  const opened = await storage?.open({
    projectId,
    layerId,
    ...layout,
    defaultValue: volume.defaultValue,
  });
  if (!opened?.available) {
    storage?.close();
    storage = undefined;
  }

  if (!opened?.checkpoint) {
    const centres = wide
      ? Array.from({ length: 21 }, (_, i) => (i - 10) * 35)
      : [-70, -35, 0, 35, 70];
    for (const mm of centres)
      new ClayStroke().apply(
        volume,
        { x: mm / 1000, y: 0, z: 0 },
        0.006,
        "add",
        0.8,
        1 / 60,
        undefined,
        0.6,
        undefined,
        true,
      );
    volume.writeVoxel(volume.index(12, 12, 12), -0);
    volume.writeVoxel(volume.index(180, 12, 12), 0.1234);
  }
  const cache = new SparsePageCache(
    volume,
    { projectId, layerId },
    target,
    storage,
    opened?.checkpoint,
    warm,
  );
  const neutral = new MeshStandardMaterial({ color: "#afbd94", roughness: 0.76 });
  const runtime = new LayerRuntime(project.activeLayer, neutral, volume, true);
  neutral.dispose();
  // Retained actions own exact deltas. Brush rollback and replay hold explicit
  // page leases, so a clean page can evict between history operations here.
  let peakTrackedBytes = 0;
  const track = (temporary = 0) => {
    peakTrackedBytes = Math.max(
      peakTrackedBytes,
      MAX_NATIVE_DECODE_BYTES - stagingBudget() + temporary,
    );
  };
  const stagingBudget = () =>
    MAX_NATIVE_DECODE_BYTES -
    volume.pageMemoryBytes -
    volume.scratchBytes -
    runtime.history.memoryBytes -
    runtime.history.pendingMemoryEstimate -
    runtime.mesher.ownedGeometryBytes -
    runtime.mesher.haloBytes;
  cache.onMemoryChange = track;
  volume.admitAllocation = (bytes) => {
    if (bytes > stagingBudget())
      throw new Error("Sparse page operation exceeds the memory budget.");
  };

  const scene = new Scene();
  scene.background = new Color("#242d2b");
  scene.add(runtime.surface.group, new AmbientLight(0xffffff, 1.45));
  const key = new DirectionalLight(0xffefd4, 2.3);
  key.position.set(0.05, 0.1, 0.2);
  scene.add(key);
  const width = wide ? 0.39 : 0.102;
  const camera = new OrthographicCamera(-width, width, width / 3, -width / 3, 0.01, 1);
  camera.position.set(0, 0, 0.2);
  const renderer = new WebGLRenderer({ antialias: true });
  view.append(renderer.domElement);
  const render = () => renderer.render(scene, camera);
  const resize = new ResizeObserver(() => {
    renderer.setSize(view.clientWidth, view.clientHeight, false);
    render();
  });
  resize.observe(view);
  const frame = () =>
    new Promise<void>((resolve) =>
      requestAnimationFrame(() => {
        render();
        resolve();
      }),
    );
  const drain = async (preleased: boolean, visible?: () => void) => {
    while (runtime.mesher.pendingChunks) {
      const batch = [...runtime.mesher.pendingRegions(preleased ? 1 : 4)];
      const release = preleased
        ? undefined
        : await cache.prefetchRegions(
            batch.map(({ bounds }) => bounds),
            2,
          );
      try {
        for (const { id } of batch) {
          const wasVisible = !!visible && !!runtime.surface.chunkMesh(id);
          runtime.rebuild(1, Infinity);
          track();
          if (visible && (wasVisible || runtime.surface.chunkMesh(id))) {
            await frame();
            visible();
            visible = undefined;
          }
        }
      } finally {
        release?.();
      }
    }
    await frame();
  };

  let replayMs = 0;
  let firstVisibleMs = 0,
    releaseMs = 0,
    generation = opened?.checkpoint?.sequence;
  const measure = () => {
    metrics.textContent = JSON.stringify(
      {
        backend: storage ? "OPFS" : "memory",
        warmTargetPages: storage ? warm : null,
        cacheTargetPages: storage ? target : null,
        generation: generation ?? null,
        triangles: runtime.triangles,
        ...cache.metrics,
        historyPinnedBytes: volume.historyPinnedResidentBytes,
        historyBytes: runtime.history.memoryBytes,
        meshBytes: runtime.mesher.ownedGeometryBytes,
        peakTrackedBytes,
        replayMs,
        firstVisibleMs,
        releaseMs,
      },
      null,
      2,
    );
  };
  const invalidateSample = runtime.mesher.stampInvalidator(),
    tolerance = -volume.step * Number.EPSILON * 32;
  const invalidate = (index: number, before: number, after: number) =>
    invalidateSample(index, before < tolerance !== after < tolerance);
  const record = Object.assign(
    (index: number, before: number, after: number) => {
      runtime.history.record(index, before, after);
      invalidate(index, before, after);
    },
    {
      hasPendingSample: (index: number) => runtime.history.hasPendingSample(index),
      reservePendingSamples: (count: number) => runtime.history.reservePendingSamples(count),
    },
  );
  const dab = async (point: Point3, radius: number, signal: AbortSignal) => {
    firstVisibleMs = 0;
    releaseMs = 0;
    const began = performance.now(),
      pad = radius + volume.step * 2;
    if (!Number.isFinite(radius) || radius < 0.002 || radius > 0.012)
      throw new Error("Use a Clay radius from 2 to 12 mm.");
    const axes = [point.x, point.y, point.z];
    const bounds: Bounds = {
      min: axes.map((v, a) =>
        Math.floor((v - pad + extent) / volume.step - layout.latticeMin[a]),
      ) as Bounds["min"],
      max: axes.map((v, a) =>
        Math.ceil((v + pad + extent) / volume.step - layout.latticeMin[a]),
      ) as Bounds["max"],
    };
    if (
      axes.some(
        (v, a) =>
          !Number.isFinite(v) || bounds.min[a] < 1 || bounds.max[a] >= layout.dimensions[a] - 1,
      )
    )
      throw new Error("This dab needs lattice growth. Choose a point farther from the boundary.");
    const unused = [...volume.pageIdsInBounds(bounds)].filter(
      (id) => volume.pageState(id) === "implicit",
    );
    const release = await cache.prefetch(bounds, meshFootprintHalo, signal);
    let cancelled = false;
    try {
      runtime.history.pendingBudgetBytes = Math.max(0, stagingBudget());
      runtime.history.begin();
      new ClayStroke().apply(
        volume,
        point,
        radius,
        "add",
        settings.strength,
        1 / 60,
        record,
        settings.hardness,
        undefined,
        true,
      );
      track();
      const released = performance.now();
      status.textContent = "Submitting Clay mesh…";
      await drain(true, () => {
        firstVisibleMs = performance.now() - began;
      });
      signal.throwIfAborted();
      if (runtime.triangles > MAX_PROJECT_TRIANGLES || stagingBudget() < 0)
        throw new Error("Clay would exceed the existing geometry or memory limit.");
      if (runtime.history.commit()) cache.remember(bounds, meshFootprintHalo);
      releaseMs = performance.now() - released;
      return "Clay dab complete.";
    } catch (error) {
      cancelled = true;
      runtime.history.cancel(invalidate);
      await drain(true);
      throw error;
    } finally {
      release();
      if (cancelled) volume.discardNewImplicitPages(unused);
    }
  };
  const replay = async (redo: boolean, signal: AbortSignal) => {
    const started = performance.now();
    const bounds = runtime.history.replayBounds(redo);
    if (!bounds) return redo ? "Nothing to redo." : "Nothing to undo.";
    const release = await cache.prefetch(bounds, meshFootprintHalo, signal);
    try {
      if (redo) runtime.history.redo(invalidate);
      else runtime.history.undo(invalidate);
      await drain(true);
      cache.remember(bounds, meshFootprintHalo);
    } finally {
      release();
    }
    replayMs = performance.now() - started;
    return redo ? "Redo complete." : "Undo complete.";
  };
  const native = async (signal: AbortSignal) => {
    const budget = stagingBudget();
    const snapshot = await cache.snapshot(budget / 2, signal);
    signal.throwIfAborted();
    const detached = new SparseSDFVolume(volume.resolution, extent, undefined, layout, snapshot);
    const data = saveSculptProject(
      new SculptProject(
        new LayerStack([new SdfLayer(detached, project.activeLayer.metadata())]),
        settings,
        project.name,
        project.id,
      ),
      undefined,
      budget - detached.pageMemoryBytes,
    );
    track(detached.pageMemoryBytes + data.byteLength);
    return data;
  };
  const library = new ProjectLibrary();
  let expectedLibraryRevision: number | null | undefined;
  const saveLibrary = async (signal: AbortSignal) => {
    const data = await native(signal);
    const now = Date.now();
    if (expectedLibraryRevision === undefined)
      expectedLibraryRevision =
        (await library.list()).find(({ id }) => id === projectId)?.revision ?? null;
    const result = await library.put(
      {
        id: projectId,
        name: project.name,
        modified: now,
        opened: now,
        revision: 0,
        bytes: data.byteLength,
        version: 25,
        sourceVersion: 25,
        resolutions: [volume.resolution],
        layers: 1,
      },
      data,
      expectedLibraryRevision,
      signal,
    );
    expectedLibraryRevision = result.revision;
    return "Saved in Project Library.";
  };
  const download = (data: ArrayBuffer, extension: string) => {
    const url = URL.createObjectURL(new Blob([data]));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${projectId}.${extension}`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  const exportGlb = async (signal: AbortSignal) => {
    const { data } = await exportGlbAsync(
      [
        {
          name: project.activeLayer.name,
          layerId,
          transform: project.activeLayer.transform,
          step: volume.step,
          chunks: runtime.mesher.snapshotUpdates().map(({ geometry }) => ({
            positions: geometry.getAttribute("position").array as Float32Array,
            normals: geometry.getAttribute("normal").array as Float32Array,
          })),
        },
      ],
      "fast",
      { signal, maxBytes: stagingBudget() },
    );
    download(data, "glb");
    return "GLB download requested.";
  };

  let current: AbortController | undefined;
  let busy = false;
  let queuedSave: (() => void) | undefined;
  const refresh = () => {
    for (const control of buttons) {
      const id = control.dataset.action;
      control.disabled =
        id === "cancel"
          ? !current
          : id === "checkpoint" && !storage
            ? true
            : busy
              ? (id !== "native" && id !== "library") || !!queuedSave
              : id === "undo"
                ? !runtime.history.canUndo
                : id === "redo"
                  ? !runtime.history.canRedo
                  : false;
    }
    measure();
  };
  const run = (label: string, task: (signal: AbortSignal) => Promise<string>, queue = false) => {
    if (busy) {
      if (queue && !queuedSave) {
        queuedSave = () => run(label, task);
        status.textContent = "Save queued behind the active operation…";
        refresh();
      }
      return;
    }
    busy = true;
    const operation = new AbortController();
    current = operation;
    status.textContent = label;
    refresh();
    void task(operation.signal)
      .then(
        (result) => {
          status.textContent = result;
        },
        (error) => {
          status.textContent = operation.signal.aborted ? "Operation cancelled." : String(error);
        },
      )
      .finally(() => {
        current = undefined;
        busy = false;
        const next = queuedSave;
        queuedSave = undefined;
        refresh();
        next?.();
      });
  };

  if (storage && !opened?.checkpoint) generation = await cache.checkpoint(stagingBudget());
  await drain(false);
  if (expectedLibraryRevision === undefined && typeof indexedDB !== "undefined")
    expectedLibraryRevision = await library.list().then(
      (records) => records.find(({ id }) => id === projectId)?.revision ?? null,
      () => undefined,
    );
  status.textContent = opened?.recovered
    ? "Recovered previous valid sparse checkpoint."
    : opened?.checkpoint
      ? "Restored sparse checkpoint."
      : storage
        ? "Ready · OPFS paging."
        : "Ready · in-memory storage.";
  refresh();
  const input = (id: string) => select<HTMLInputElement>(`#paging-${id}`).valueAsNumber / 1000;
  select("#paging-dab").addEventListener("submit", (event) => {
    event.preventDefault();
    run("Prefetching Clay footprint…", (signal) =>
      dab({ x: input("x"), y: input("y"), z: 0 }, input("radius"), signal),
    );
  });
  renderer.domElement.addEventListener("click", (event) => {
    const rect = renderer.domElement.getBoundingClientRect();
    const x = ((2 * (event.clientX - rect.left)) / rect.width - 1) * camera.right;
    const y = (1 - (2 * (event.clientY - rect.top)) / rect.height) * camera.top;
    run("Prefetching Clay footprint…", (signal) => dab({ x, y, z: 0 }, input("radius"), signal));
  });
  button("cancel").onclick = () => current?.abort();
  button("undo").onclick = () => run("Prefetching Undo…", (signal) => replay(false, signal));
  button("redo").onclick = () => run("Prefetching Redo…", (signal) => replay(true, signal));
  button("checkpoint").onclick = () =>
    run("Writing sparse checkpoint…", async (signal) => {
      generation = (await cache.checkpoint(stagingBudget(), signal)) ?? generation;
      return `Checkpoint ${generation} committed.`;
    });
  button("native").onclick = () =>
    run(
      "Reading pages for portable save…",
      async (signal) => {
        download(await native(signal), "form");
        return ".form download requested.";
      },
      true,
    );
  button("library").onclick = () => run("Reading pages for Project Library…", saveLibrary, true);
  button("glb").onclick = () => run("Preparing GLB…", exportGlb);
}

void start().catch((error) => {
  status.textContent = String(error);
});
