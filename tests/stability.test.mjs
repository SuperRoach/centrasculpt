import assert from "node:assert/strict";
import test from "node:test";
import { BoxGeometry, Group, Mesh, MeshStandardMaterial, Texture } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { FactoryControllerModelProvider } from "../work/test-build/controller-model-provider.mjs";
import { ControllerModels } from "../work/test-build/controller-models.mjs";
import { LayerDisplayPreferences } from "../work/test-build/display-preferences.mjs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { openSculptProject, saveSculptProject } from "../work/test-build/project.mjs";
import { SDFVolume } from "../work/test-build/sdf.mjs";
import { StabilityMetrics } from "../work/test-build/stability-metrics.mjs";

const settings = {
    mode: "add",
    radius: 0.22,
    strength: 0.35,
    hardness: 0.5,
    camera: { position: [2, 2, 3], target: [0, 0, 0] },
  },
  wait = () => new Promise((r) => setTimeout(r, 0));
const source = (profile = "test-profile") => ({
  handedness: "left",
  profiles: [profile],
  targetRayMode: "tracked-pointer",
  gripSpace: {},
  gamepad: {
    mapping: "xr-standard",
    buttons: Array.from({ length: 6 }, () => ({ value: 0, pressed: false, touched: false })),
    axes: [0, 0, 0, 0],
  },
});
test("repeated layer removal disposes owned geometries/materials once, retains source geometry and bounds diagnostic history", () => {
  const c = new IndependentLayers(createBaseProject(new SDFVolume(17), settings)),
    metrics = new StabilityMetrics();
  try {
    const initial = c.resourceStats(),
      base = c.active.mesher.snapshotUpdates().map((u) => u.geometry);
    let baseDisposed = 0;
    base.forEach((g) => {
      g.addEventListener("dispose", () => baseDisposed++);
    });
    for (let i = 0; i < 24; i++) {
      const l = c.create(64, true),
        r = c.runtime(l.id),
        geometry = r.mesher.snapshotUpdates().map((u) => u.geometry);
      let disposed = 0,
        materialDisposed = 0;
      geometry.forEach((g) => {
        g.addEventListener("dispose", () => disposed++);
      });
      r.material.addEventListener("dispose", () => materialDisposed++);
      metrics.sample(c, i * 2);
      c.remove(l.id);
      metrics.sample(c, i * 2 + 1);
      assert.equal(disposed, geometry.length);
      assert.equal(materialDisposed, 1);
      assert.equal(baseDisposed, 0);
      assert.deepEqual(c.resourceStats(), initial);
    }
    assert(metrics.recent.length <= 32);
  } finally {
    c.dispose();
  }
});
test("undo and redo count each original and cut piece once, even inside an assembly transaction", async () => {
  const layers = new IndependentLayers(createBaseProject(new SDFVolume(17), settings)),
    disposals = new Map();
  function watchLiveLayers() {
    for (const layer of layers.project.layerStack.layers) {
      const { material } = layers.runtime(layer.id);
      disposals.set(material, 0);
      material.addEventListener("dispose", () =>
        disposals.set(material, disposals.get(material) + 1),
      );
    }
  }
  try {
    const checkpoint = layers.assemblyCheckpoint();
    layers.duplicate(layers.active.layer.id);
    watchLiveLayers();
    await layers.cutByPlane(
      { point: [0, 0, 0], normal: [1, 0, 0] },
      new AbortController().signal,
      undefined,
      "all-editable",
    );
    watchLiveLayers();
    layers.finishAssemblyTransaction(checkpoint);
    const bytes = layers.trackedBytes;
    assert.equal(disposals.size, 6);
    const checkResources = () => {
      const stats = layers.resourceStats();
      assert.equal(stats.retainedRuntimes, 6);
      assert.equal(stats.voxelBytes, 6 * 17 ** 3 * 8);
      assert.equal(layers.trackedBytes, bytes);
      for (const count of disposals.values()) assert.equal(count, 0);
    };
    checkResources();
    layers.undo();
    assert.equal(layers.project.layerStack.layers.length, 1);
    checkResources();
    layers.undo(true);
    assert.equal(layers.project.layerStack.layers.length, 4);
    checkResources();
  } finally {
    layers.dispose();
  }
  for (const count of disposals.values()) assert.equal(count, 1);
});
test("a new edit after undoing a cut and its duplicate releases each discarded material once", async () => {
  const layers = new IndependentLayers(createBaseProject(new SDFVolume(17), settings));
  try {
    const original = layers.active;
    layers.display.setColour(layers.project.id, original.layer.id, "#123456");
    const copy = layers.duplicate(original.layer.id),
      duplicate = layers.runtime(copy.id),
      pieceId = await layers.cutByPlane(
        { point: [0, 0, 0], normal: [1, 0, 0] },
        new AbortController().signal,
      );
    const disposed = [original, duplicate, layers.runtime(copy.id), layers.runtime(pieceId)].map(
      ({ material }) => {
        let count = 0;
        material.addEventListener("dispose", () => count++);
        return () => count;
      },
    );
    layers.undo();
    layers.undo();
    assert.equal(layers.redoCount, 2);
    layers.renameNode(original.layer.id, "Kept");
    assert.equal(layers.redoCount, 0);
    assert.deepEqual(
      disposed.map((count) => count()),
      [0, 1, 1, 1],
    );
    assert.equal(layers.resourceStats().retainedRuntimes, 1);
    assert.equal(layers.display.colour(layers.project.id, original.layer.id, 0), "#123456");
    for (const id of [copy.id, pieceId])
      assert.notEqual(layers.display.colour(layers.project.id, id, 0), "#123456");
  } finally {
    layers.dispose();
  }
});
test("repeated native project replacement with isolated display ownership retains no old project palette or live GPU references", () => {
  let current = new IndependentLayers(createBaseProject(new SDFVolume(25), settings));
  try {
    for (let i = 0; i < 16; i++) {
      current.display.setColour(current.project.id, current.active.layer.id, "#123456");
      const data = saveSculptProject(
          current.project,
          current.display.snapshot(current.project.id, current.project.layerStack.layers),
        ),
        candidate = new IndependentLayers(openSculptProject(data), new LayerDisplayPreferences()),
        old = current,
        geometry = old.active.mesher.snapshotUpdates().map((u) => u.geometry);
      let disposed = 0;
      geometry.forEach((g) => {
        g.addEventListener("dispose", () => disposed++);
      });
      assert(
        candidate.active.mesher.snapshotUpdates().every((u) => !geometry.includes(u.geometry)),
      );
      old.dispose();
      assert.equal(disposed, geometry.length);
      current = candidate;
      assert.equal(current.resourceStats().retainedRuntimes, 1);
      assert.equal(
        current.display.snapshot(current.project.id, current.project.layerStack.layers).colours[
          current.active.layer.id
        ],
        "#123456",
      );
    }
  } finally {
    current.dispose();
  }
});
test("recovery version key changes on committed edits and undo, not mere remeshing/cancelled strokes", () => {
  const c = new IndependentLayers(createBaseProject(new SDFVolume(33), settings));
  try {
    const key = c.recoveryKey();
    c.active.mesher.invalidate();
    c.active.rebuild();
    assert.equal(c.recoveryKey(), key);
    c.beginStroke();
    c.applyStrokeLocal({ x: 0, y: 0, z: 0.8 }, 0.2, "subtract", 0.4, 0.02, 0.5, true);
    c.cancelStroke();
    assert.equal(c.recoveryKey(), key);
    c.beginStroke();
    c.applyStrokeLocal({ x: 0, y: 0, z: 0.8 }, 0.2, "subtract", 0.4, 0.02, 0.5, true);
    c.finishStroke();
    assert.notEqual(c.recoveryKey(), key);
    const edited = c.recoveryKey();
    c.undo();
    assert.notEqual(c.recoveryKey(), edited);
  } finally {
    c.dispose();
  }
});
test("a new edit synchronously interrupts autosave and removes its temporary reservation before edit admission", () => {
  const c = new IndependentLayers(createBaseProject(new SDFVolume(17), settings));
  try {
    let cancelled = 0;
    c.backgroundBytes = 64 * 1024 ** 2;
    c.interruptBackground = () => {
      cancelled++;
      c.backgroundBytes = 0;
    };
    c.beginStroke();
    assert(cancelled > 0);
    assert.equal(c.backgroundBytes, 0);
    c.cancelStroke();
  } finally {
    c.dispose();
  }
});
test("controller cache is bounded across profile changes and does not dispose the active asset", async () => {
  const disposed = new Map(),
    models = new ControllerModels({
      load: async (s) => ({
        object: new Group(),
        profile: s.profiles[0],
        assetUrl: s.profiles[0],
        bind() {},
        dispose() {
          disposed.set(s.profiles[0], (disposed.get(s.profiles[0]) ?? 0) + 1);
        },
      }),
    });
  try {
    for (let i = 0; i < 16; i++) {
      models.connect(0, source(`profile-${i}`), new Group());
      await wait();
      assert(models.cacheSize <= 4);
      assert.equal(disposed.get(`profile-${i}`) ?? 0, 0);
    }
    assert(disposed.size >= 12);
    assert.equal(models.entries[0].asset.profile, "profile-15");
  } finally {
    models.dispose();
  }
});
test("timed-out controller model assets dispose late geometry, shared material and texture once rather than retaining them", async () => {
  const fetch = globalThis.fetch,
    load = GLTFLoader.prototype.load;
  let complete;
  const profile = {
    profileId: "test-profile",
    layouts: {
      left: {
        selectComponentId: "trigger",
        assetPath: "left.glb",
        components: {
          trigger: {
            type: "trigger",
            gamepadIndices: { button: 0 },
            rootNodeName: "root",
            visualResponses: {},
          },
        },
      },
    },
  };
  globalThis.fetch = async (request) =>
    new Response(
      JSON.stringify(
        String(request).endsWith("profilesList.json")
          ? { "test-profile": { path: "test-profile/profile.json" } }
          : profile,
      ),
    );
  GLTFLoader.prototype.load = (_url, onLoad) => {
    complete = onLoad;
  };
  const provider = new FactoryControllerModelProvider("https://example.invalid/profiles", 25);
  const geometry = new BoxGeometry(),
    material = new MeshStandardMaterial(),
    texture = new Texture();
  material.map = texture;
  const scene = new Group();
  scene.add(new Mesh(geometry, material), new Mesh(geometry, material));
  let g = 0,
    m = 0,
    t = 0;
  geometry.addEventListener("dispose", () => g++);
  material.addEventListener("dispose", () => m++);
  texture.addEventListener("dispose", () => t++);
  try {
    await assert.rejects(provider.load(source()), /timed out/);
    assert.equal(typeof complete, "function");
    complete({ scene });
    assert.equal(g, 1);
    assert.equal(m, 1);
    assert.equal(t, 1);
    provider.dispose();
    assert.equal(g, 1);
  } finally {
    provider.dispose();
    globalThis.fetch = fetch;
    GLTFLoader.prototype.load = load;
  }
});
