import assert from "node:assert/strict";
import nodeTest from "node:test";
import { BoxGeometry, Group, Matrix4, Vector3 } from "three";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { EditorToolState } from "../work/test-build/editor-tool-state.mjs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { RadialMoveField } from "../work/test-build/move-field.mjs";
import { openSculptProject, saveSculptProject } from "../work/test-build/project.mjs";
import { SDFVolume } from "../work/test-build/sdf.mjs";
import { ShapePreviewModel } from "../work/test-build/shape-preview.mjs";
import { TriangleDistanceIndex } from "../work/test-build/triangle-distance-index.mjs";
import { XRMoveTool } from "../work/test-build/xr-move-tool.mjs";

for (const deformationMode of ["non-elastic", "elastic"]) {
  const test = (name, ...args) => nodeTest(`${deformationMode}: ${name}`, ...args);
  const settings = {
      mode: "add",
      radius: 0.22,
      strength: 0.35,
      hardness: 0.5,
      camera: { position: [2, 2, 3], target: [0, 0, 0] },
    },
    make = (n = 33) => new IndependentLayers(createBaseProject(new SDFVolume(n), settings)),
    bytes = (l) => new Uint8Array(saveSculptProject(l.project)),
    field = (delta = [0.1, 0, 0.1], center = [0, 0, 0.85], radius = 0.2) => {
      const f = new RadialMoveField();
      f.configure(deformationMode);
      f.capture(new Vector3(...center), radius, 2, 1);
      f.setDisplacement(new Vector3(...delta));
      return f;
    };
  async function commit(l, f, progress = () => {}, abort = new AbortController()) {
    const owner = {};
    l.beginPreview(owner);
    try {
      return await l.commitMove(owner, f, abort.signal, progress);
    } finally {
      l.endPreview(owner);
    }
  }
  const wait = () => new Promise((r) => setTimeout(r, 0));
  test("triangle BVH agrees with analytic box signed distances including edges, corners, cavity parity and distant points", async () => {
    const g = new BoxGeometry(2, 2, 2).toNonIndexed(),
      p = g.attributes.position.array,
      index = await TriangleDistanceIndex.build(p, new Uint8Array(p.length / 9), async () => {});
    for (const point of [
      [0, 0, 0],
      [0.2, 0.4, 0.8],
      [1, 0, 0],
      [2, 0, 0],
      [2, 2, 2],
      [-2, -0.2, 0.4],
    ]) {
      const v = new Vector3(...point),
        q = v.clone().set(Math.abs(v.x) - 1, Math.abs(v.y) - 1, Math.abs(v.z) - 1),
        expected =
          Math.hypot(Math.max(0, q.x), Math.max(0, q.y), Math.max(0, q.z)) +
          Math.min(0, Math.max(q.x, q.y, q.z));
      assert(Math.abs(index.signedDistance(v, 1e-7) - expected) < 1e-6);
    }
    const inner = new BoxGeometry(1, 1, 1).toNonIndexed();
    for (let i = 0; i < inner.attributes.position.array.length; i += 9)
      for (let a = 0; a < 3; a++) {
        const data = inner.attributes.position.array,
          v = data[i + 3 + a];
        data[i + 3 + a] = data[i + 6 + a];
        data[i + 6 + a] = v;
      }
    const all = new Float32Array(p.length + inner.attributes.position.array.length);
    all.set(p);
    all.set(inner.attributes.position.array, p.length);
    const nested = await TriangleDistanceIndex.build(
      all,
      new Uint8Array(all.length / 9),
      async () => {},
    );
    assert(nested.signedDistance(new Vector3(), 1e-7) > 0);
    assert(nested.signedDistance(new Vector3(0.75, 0, 0), 1e-7) < 0);
    g.dispose();
    inner.dispose();
  });
  test("triangle parity retries a shared-vertex ray instead of guessing a sign", async () => {
    const g = new BoxGeometry(2, 2, 2).toNonIndexed(),
      p = g.attributes.position.array,
      index = await TriangleDistanceIndex.build(p, new Uint8Array(p.length / 9), async () => {}),
      direction = new Vector3(0.932173, 0.341129, 0.119713).normalize(),
      outside = new Vector3(1, 1, 1).addScaledVector(direction, -4);
    assert(index.signedDistance(outside, 1e-7) > 0);
    g.dispose();
  });
  test("Move command commits one exact action and retains spacing, native round-trip, untouched chunks, undo and redo", async () => {
    const l = make(64);
    try {
      const before = bytes(l),
        source = l.active.volume,
        step = source.step,
        oldGeometry = l.active.surface.group.children.map((m) => m.geometry);
      assert(await commit(l, field()));
      assert.equal(l.undoCount, 1);
      assert.equal(l.active.history.nextUndo.kind, "move");
      assert.equal(l.active.volume.step, step);
      assert.equal(l.active.expansions, 0);
      assert(l.lastMoveStats.dirtyChunks < l.active.totalChunks);
      assert(l.active.surface.group.children.some((m) => oldGeometry.includes(m.geometry)));
      const after = bytes(l);
      assert.notDeepEqual(after, before);
      const loaded = openSculptProject(after.buffer);
      assert.deepEqual(loaded.layerStack.layers[0].volume.values, l.active.volume.values);
      l.undo();
      assert.deepEqual(bytes(l), before);
      l.undo(true);
      assert.deepEqual(bytes(l), after);
      const target = field().position(new Vector3(0, 0, 0.85), new Vector3());
      assert(
        Math.abs(l.active.volume.sampleLocal(target)) < 2 * step,
        "reconstructed target stays within two voxel spacings of the preview surface",
      );
    } finally {
      l.dispose();
    }
  });
  test("no controller displacement is a no-op and preserves redo without allocating a replacement", async () => {
    const l = make();
    try {
      l.beginStroke();
      l.applyStrokeLocal({ x: 0, y: 0, z: 0.8 }, 0.2, "subtract", 0.3, 1 / 90, 0.5);
      l.finishStroke();
      l.undo();
      const before = bytes(l),
        v = l.active.volume;
      assert.equal(await commit(l, field([0, 0, 0])), false);
      assert.equal(l.active.volume, v);
      assert.equal(l.redoCount, 1);
      assert.deepEqual(bytes(l), before);
    } finally {
      l.dispose();
    }
  });
  for (const stage of ["copying", "indexing", "reconstruction", "meshing"])
    test(`abort during ${stage} keeps exact source, geometry, history, redo and volume capacity`, async () => {
      const l = make();
      try {
        l.beginStroke();
        l.applyStrokeLocal({ x: 0, y: 0, z: 0.8 }, 0.2, "subtract", 0.3, 1 / 90, 0.5);
        l.finishStroke();
        l.undo();
        const before = bytes(l),
          v = l.active.volume,
          mesher = l.active.mesher,
          geometries = l.active.surface.group.children.map((m) => m.geometry);
        let disposed = 0;
        for (const g of geometries) g.addEventListener("dispose", () => disposed++);
        const abort = new AbortController();
        await assert.rejects(
          commit(
            l,
            field([0.2, 0, 0.15]),
            (p) => {
              if (p.stage === stage) abort.abort();
            },
            abort,
          ),
          /cancelled/,
        );
        assert.equal(disposed, 0);
        assert.equal(l.active.volume, v);
        assert.equal(l.active.mesher, mesher);
        assert.deepEqual(
          l.active.surface.group.children.map((m) => m.geometry),
          geometries,
        );
        assert.deepEqual(bytes(l), before);
        assert.equal(l.redoCount, 1);
        assert(!l.deforming);
        assert(!l.previewing);
      } finally {
        l.dispose();
      }
    });
  test("prepare/history/meshing failure is atomic and never disposes borrowed source geometry", async () => {
    for (const failure of ["history", "meshing", "publish"]) {
      const l = make();
      try {
        const before = bytes(l),
          old = l.active.mesher;
        let disposed = 0;
        for (const m of l.active.surface.group.children)
          m.geometry.addEventListener("dispose", () => disposed++);
        if (failure === "history")
          l.active.history.prepareMoveReplacement = () => {
            throw new Error("injected history allocation");
          };
        if (failure === "publish") {
          const original = l.active.history.prepareMoveReplacement.bind(l.active.history);
          l.active.history.prepareMoveReplacement = (...args) => ({
            ...original(...args),
            publish() {
              throw new Error("injected history publish");
            },
          });
        }
        if (failure === "meshing") {
          const original = old.forkEdit.bind(old);
          old.forkEdit = (...args) => {
            const fork = original(...args);
            fork.rebuildChunks = () => {
              throw new Error("injected meshing allocation");
            };
            return fork;
          };
        }
        await assert.rejects(commit(l, field()), /injected/);
        assert.deepEqual(bytes(l), before);
        assert.equal(l.undoCount, 0);
        assert.equal(disposed, 0);
        assert(!l.deforming);
      } finally {
        l.dispose();
      }
    }
  });
  test("memory and oversized growth rejection leave source and redo intact", async () => {
    // Keep the first pull inside the volume so the Move memory guard runs
    // before any dense growth check, regardless of live mesh storage.
    const l = make(65);
    try {
      const before = bytes(l);
      l.growthLimits = { maxTransientBytes: l.trackedBytes + 1 };
      await assert.rejects(commit(l, field()), /memory/);
      assert.deepEqual(bytes(l), before);
      l.growthLimits = {};
      await assert.rejects(commit(l, field([100, 100, 100])), /limit|budget|supported|allocation/i);
      assert.deepEqual(bytes(l), before);
      assert.equal(l.undoCount, 0);
      assert(!l.deforming);
    } finally {
      l.dispose();
    }
  });
  test("growth preserves exact old samples on undo and remaps pre-existing history, redo and expanded native data", async () => {
    const l = make();
    try {
      l.beginStroke();
      l.applyStrokeLocal({ x: 0, y: 0, z: 0.8 }, 0.2, "subtract", 0.3, 1 / 90, 0.5);
      l.finishStroke();
      const v = l.active.volume,
        old = v.values.slice(),
        min = v.latticeMin,
        dim = v.dimensions,
        step = v.step;
      assert(await commit(l, field([0.5, 0, 1], [0, 0, 0.85], 0.35)));
      assert(l.active.expansions > 0);
      assert(
        l.active.surface.group.children.some((m) =>
          m.geometry.attributes.position.array.some((v, i) => i % 3 === 2 && v > 1.6),
        ),
        "actual material extends beyond the old positive face",
      );
      assert.equal(l.undoCount, 2);
      const after = bytes(l),
        grown = l.active.volume;
      assert.equal(grown.step, step);
      l.undo();
      const offset = min.map((n, a) => n - grown.latticeMin[a]);
      for (let z = 0; z < dim[2]; z++)
        for (let y = 0; y < dim[1]; y++)
          for (let x = 0; x < dim[0]; x++)
            assert.equal(
              grown.values[grown.index(x + offset[0], y + offset[1], z + offset[2])],
              old[v.index(x, y, z)],
            );
      l.undo();
      assert.equal(l.undoCount, 0);
      l.undo(true);
      l.undo(true);
      assert.deepEqual(bytes(l), after);
      assert.deepEqual(
        openSculptProject(after.buffer).layerStack.layers[0].volume.values,
        grown.values,
      );
    } finally {
      l.dispose();
    }
  });
  test("independent translated/rotated/scaled layer and disconnected nearby component retain exact unrelated samples", async () => {
    const l = make(49);
    try {
      l.active.volume.values.fill(6.4);
      l.active.volume.brush({ x: 0, y: 0, z: 0 }, 0.4, "add", 1, undefined, 0.5, true, 1);
      l.active.volume.brush({ x: 0.7, y: 0, z: 0 }, 0.16, "add", 1, undefined, 0.5, true, 1);
      l.active.mesher.invalidate();
      l.active.rebuild();
      const other = l.create(64, false, "dense"),
        otherBefore = other.volume.values.slice();
      l.select(l.project.layerStack.layers[0].id);
      l.setActiveTransform({
        position: [0.2, 0.3, -0.2],
        rotation: [0.3, 0.4, 0.5],
        scale: [1.7, 1.7, 1.7],
      });
      const transform = structuredClone(l.active.layer.transform),
        volume = l.active.volume;
      const sample = volume.index(Math.round((0.7 + 1.6) / volume.step), 24, 24),
        before = volume.values[sample];
      assert(await commit(l, field([0, 0, 0.2], [0, 0, 0.4], 0.25)));
      assert.deepEqual(l.active.layer.transform, transform);
      assert.deepEqual(other.volume.values, otherBefore);
      assert.equal(l.active.volume.values[sample], before);
    } finally {
      l.dispose();
    }
  });
  function xrFixture() {
    const l = make(),
      root = new Group(),
      shape = new ShapePreviewModel(l.project.activeLayerId),
      tools = new EditorToolState({
        layers: () => l,
        shape,
        settings: () => settings,
        setSettings() {},
        mode: () => "sculpt",
        selectTool() {},
        selectTransform() {},
        busy: () => false,
        changed() {},
      });
    tools.select("move");
    tools.move.placement = "surface";
    tools.move.mode = deformationMode;
    tools.move.interaction = "translate";
    const notifications = { commits: 0 };
    const move = new XRMoveTool(
        () => l,
        tools,
        root,
        () => {},
        () => notifications.commits++,
        undefined,
        Number.POSITIVE_INFINITY,
      ),
      tool = {
        role: "tool",
        connected: true,
        tracked: true,
        gripTracked: true,
        connectionId: 1,
        buttons: {
          trigger: { pressed: false, rawValue: 0, justPressed: false },
          grip: { pressed: false, rawValue: 0 },
        },
      },
      pose = new Matrix4().makeTranslation(0, 0, 1.5);
    return {
      l,
      root,
      tools,
      move,
      tool,
      pose,
      notifications,
      dispose() {
        move.dispose();
        l.dispose();
      },
    };
  }
  function pull(f) {
    f.move.update(f.tool, f.pose, 0, true, f.pose);
    f.tool.buttons.trigger = { pressed: true, rawValue: 1, justPressed: true };
    f.move.update(f.tool, f.pose, 16, true, f.pose);
    assert(f.move.active);
    f.tool.buttons.trigger.justPressed = false;
    f.move.update(f.tool, f.pose, 32, true, new Matrix4().makeTranslation(0.1, 0, 1.6));
    f.tool.buttons.trigger = { pressed: false, rawValue: 0, justPressed: false };
    f.move.update(f.tool, f.pose, 48, true, new Matrix4().makeTranslation(0.1, 0, 1.6));
  }
  test("actual XR release keeps final preview and locks while committing then persists exactly one action and rearms", async () => {
    const f = xrFixture();
    try {
      assert.equal(f.tools.move.mode, deformationMode);
      const before = bytes(f.l);
      pull(f);
      assert(f.move.active);
      assert(f.l.deforming);
      assert(f.move.preview.active);
      assert.throws(() => f.l.undo());
      assert.equal(f.tools.setBrushRadius(0.4), false);
      for (let i = 0; f.l.deforming && i < 1000; i++) await wait();
      assert(!f.move.active);
      assert(!f.l.previewing);
      assert.equal(f.l.undoCount, 1);
      assert.match(f.move.feedback, /Move committed/);
      assert.equal(f.notifications.commits, 1);
      assert.notDeepEqual(bytes(f.l), before);
      f.l.undo();
      assert.equal(f.l.redoCount, 1);
    } finally {
      f.dispose();
    }
  });
  for (const interruption of ["tracking", "menu", "grip", "session", "tool"])
    test(`pending XR reconstruction cancels on ${interruption} without committing`, async () => {
      const f = xrFixture();
      try {
        const before = bytes(f.l);
        pull(f);
        assert(f.l.deforming);
        if (interruption === "tracking") f.tool.tracked = false;
        if (interruption === "grip") f.tool.buttons.grip.pressed = true;
        if (interruption === "session") f.move.cancel();
        else if (interruption === "tool") f.tools.select("clay");
        else f.move.update(f.tool, f.pose, 64, interruption !== "menu", f.pose);
        for (let i = 0; f.l.deforming && i < 1000; i++) await wait();
        assert(!f.move.active);
        assert(!f.l.previewing);
        assert.equal(f.l.undoCount, 0);
        assert.deepEqual(bytes(f.l), before);
        assert.equal(f.move.preview.cachedMaterials, 0);
        assert.equal(f.notifications.commits, 0);
      } finally {
        f.dispose();
      }
    });
  test("three consecutive Move edits have exact independent undo/redo actions and remain Clay/Smooth editable", async () => {
    const l = make();
    const snapshot = () => ({
      values: l.active.volume.values.slice(),
      dimensions: [...l.active.volume.dimensions],
      min: [...l.active.volume.latticeMin],
      step: l.active.volume.step,
    });
    const exact = (state) => {
      const v = l.active.volume;
      assert.equal(v.step, state.step);
      let mismatch = 0;
      for (let z = 0; z < v.dimensions[2]; z++)
        for (let y = 0; y < v.dimensions[1]; y++)
          for (let x = 0; x < v.dimensions[0]; x++) {
            const a = [x, y, z].map((n, k) => n + v.latticeMin[k] - state.min[k]),
              inside = a.every((n, k) => n >= 0 && n < state.dimensions[k]),
              expected = inside
                ? state.values[a[0] + state.dimensions[0] * (a[1] + state.dimensions[1] * a[2])]
                : Math.fround(v.extent * 4);
            if (v.values[v.index(x, y, z)] !== expected) mismatch++;
          }
      assert.equal(mismatch, 0, "exact lattice values including retained empty capacity");
    };
    try {
      const states = [snapshot()];
      for (let i = 0; i < 3; i++) {
        assert(await commit(l, field([0.02, 0, 0.03], [0.02 * i, 0, 0.85 + 0.03 * i], 0.16)));
        states.push(snapshot());
        assert.equal(l.undoCount, i + 1);
      }
      for (let i = 2; i >= 0; i--) {
        l.undo();
        exact(states[i]);
      }
      for (let i = 1; i < states.length; i++) {
        l.undo(true);
        exact(states[i]);
      }
      for (const mode of ["add", "subtract", "smooth"]) {
        l.beginStroke();
        l.applyStrokeLocal({ x: 0, y: 0, z: 0.8 }, 0.2, mode, 0.4, 1 / 90, 0.5, true);
        l.finishStroke();
        assert(!l.drawing);
      }
    } finally {
      l.dispose();
    }
  });
  test("post-Move Boolean cache, native reload and separate/Boolean binary GLBs use committed authoritative geometry", async () => {
    const l = make(),
      oldReader = globalThis.FileReader;
    let groups = [];
    globalThis.FileReader = class {
      readAsArrayBuffer(blob) {
        blob.arrayBuffer().then((b) => {
          this.result = b;
          this.onloadend?.();
        });
      }
    };
    try {
      l.composite.setQuality(64);
      await l.composite.flush();
      const before = l.composite.stats;
      assert(await commit(l, field([0.12, 0, 0.12])));
      assert(l.composite.pending);
      await l.composite.flush();
      assert(!l.composite.pending);
      assert(l.composite.stats.full);
      assert.notEqual(l.composite.stats, before);
      groups = [l.exportGroup(), l.composite.exportGroup()];
      for (const group of groups) {
        const glb = await new GLTFExporter().parseAsync(group, { binary: true }),
          view = new DataView(glb);
        assert.equal(view.getUint32(0, true), 0x46546c67);
        assert(glb.byteLength > 1000);
      }
      const loaded = new IndependentLayers(openSculptProject(bytes(l).buffer));
      try {
        assert.equal(loaded.active.triangles, l.active.triangles);
      } finally {
        loaded.dispose();
      }
    } finally {
      globalThis.FileReader = oldReader;
      for (const group of groups) group.traverse((o) => o.geometry?.dispose());
      l.dispose();
    }
  });
  test("workspace mutation between XR frames aborts the pending branch and releases locks without needing another frame", async () => {
    const f = xrFixture();
    try {
      const before = bytes(f.l);
      pull(f);
      assert(f.l.deforming);
      f.l.group.position.x = 1;
      for (let i = 0; f.l.deforming && i < 1000; i++) await wait();
      assert(!f.move.active);
      assert(!f.l.previewing);
      assert.equal(f.l.undoCount, 0);
      assert.deepEqual(bytes(f.l), before);
    } finally {
      f.dispose();
    }
  });
  test("direct active-layer transform/selection changes during preparation reject stale publication", async () => {
    for (const mutation of ["transform", "selection"]) {
      const l = make();
      try {
        const first = l.active.layer.id;
        if (mutation === "selection") {
          l.create(64, true);
          l.select(first);
        }
        const before = bytes(l),
          owner = {},
          abort = new AbortController();
        l.beginPreview(owner);
        try {
          await assert.rejects(
            l.commitMove(owner, field(), abort.signal, (p) => {
              if (p.stage === "copying") {
                if (mutation === "transform") l.active.layer.transform.position[0] = 1;
                else l.project.layerStack.select(l.project.layerStack.layers[1].id);
              }
            }),
            /cancelled/,
          );
        } finally {
          l.endPreview(owner);
          if (mutation === "transform") l.runtime(first).layer.transform.position[0] = 0;
          l.project.layerStack.select(first);
        }
        assert.deepEqual(bytes(l), before);
        assert.equal(l.undoCount, 0);
      } finally {
        l.dispose();
      }
    }
  });
  test("resumable traversal prunes unoccupied padded BVH subtrees on a closed detailed mesh", async () => {
    const g = new BoxGeometry(2, 2, 2, 20, 20, 20).toNonIndexed(),
      p = g.attributes.position.array,
      index = await TriangleDistanceIndex.build(p, new Uint8Array(p.length / 9), async () => {});
    index.beginQuery(new Vector3(0.13, 0.17, 0.23), 1e-7);
    let steps = 1;
    while (!index.stepQuery(64)) {
      assert(++steps <= 8, "a local query must not traverse the padded empty hierarchy");
    }
    assert(Math.abs(index.distance + 0.77) < 1e-6);
    g.dispose();
  });
  test("negative-face persistent growth retains lattice coordinates and supports another reconstructed edit", async () => {
    const l = make();
    try {
      const source = l.active.volume,
        before = source.values.slice(),
        dim = source.dimensions;
      assert(await commit(l, field([-1, 0.05, 0], [-0.85, 0, 0], 0.3)));
      const grown = l.active.volume;
      assert(grown.latticeMin[0] < 0);
      assert(grown.bounds.min[0] < source.bounds.min[0]);
      assert(
        l.active.surface.group.children.some((m) =>
          m.geometry.attributes.position.array.some((v, i) => i % 3 === 0 && v < -1.6),
        ),
        "actual material extends beyond the old negative face",
      );
      assert.equal(
        openSculptProject(bytes(l).buffer).layerStack.layers[0].volume.step,
        source.step,
      );
      l.undo();
      const offset = source.latticeMin.map((v, a) => v - grown.latticeMin[a]);
      for (let z = 0; z < dim[2]; z++)
        for (let y = 0; y < dim[1]; y++)
          for (let x = 0; x < dim[0]; x++)
            assert.equal(
              grown.values[grown.index(x + offset[0], y + offset[1], z + offset[2])],
              before[source.index(x, y, z)],
            );
      l.undo(true);
      assert(await commit(l, field([-0.08, 0.03, 0], [-1.5, 0, 0], 0.3)));
      assert.equal(l.undoCount, 2);
      assert(l.active.volume.sampleLocal({ x: -1.3, y: 0, z: 0 }) < 0);
    } finally {
      l.dispose();
    }
  });
  test("persistent XR converts translated/rotated/scaled workspace and layer poses into a layer-local commit", async () => {
    const f = xrFixture(),
      workspace = new Group();
    workspace.position.set(0.4, 0.7, -0.2);
    workspace.rotation.set(0.2, -0.4, 0.1);
    workspace.scale.setScalar(0.4);
    workspace.add(f.l.group);
    try {
      f.l.setActiveTransform({
        position: [0.1, 0.2, -0.1],
        rotation: [0.1, 0.3, 0.2],
        scale: [1.7, 1.7, 1.7],
      });
      f.tools.move.radius = 0.4;
      const transform = structuredClone(f.l.active.layer.transform),
        s = f.l.active.surface.group;
      s.updateWorldMatrix(true, false);
      const frame = s.matrixWorld.clone(),
        aim = frame.clone().multiply(new Matrix4().makeTranslation(0, 0, 1.5)),
        hand = frame.clone().multiply(new Matrix4().makeTranslation(0.12, 0.01, 1.62));
      f.move.update(f.tool, aim, 0, true, aim);
      f.tool.buttons.trigger = { pressed: true, rawValue: 1, justPressed: true };
      f.move.update(f.tool, aim, 16, true, aim);
      assert(f.move.active);
      f.tool.buttons.trigger.justPressed = false;
      f.move.update(f.tool, aim, 32, true, hand);
      assert(f.move.preview.field.delta.distanceTo(new Vector3(0.12, 0.01, 0.12)) < 1e-9);
      f.tool.buttons.trigger = { pressed: false, rawValue: 0, justPressed: false };
      f.move.update(f.tool, aim, 48, true, hand);
      for (let i = 0; f.l.deforming && i < 1000; i++) await wait();
      assert.equal(f.l.undoCount, 2);
      assert.deepEqual(f.l.active.layer.transform, transform);
      assert.deepEqual(
        openSculptProject(bytes(f.l).buffer).layerStack.layers[0].transform,
        transform,
      );
    } finally {
      f.dispose();
    }
  });
  test("oriented crossing classification retains overlapping closed components rather than XOR-cutting their overlap", async () => {
    const a = new BoxGeometry(2, 2, 2).toNonIndexed(),
      b = new BoxGeometry(2, 2, 2).toNonIndexed();
    b.translate(0.5, 0.3, 0.2);
    const points = new Float32Array(
      a.attributes.position.array.length + b.attributes.position.array.length,
    );
    points.set(a.attributes.position.array);
    points.set(b.attributes.position.array, a.attributes.position.array.length);
    const index = await TriangleDistanceIndex.build(
      points,
      new Uint8Array(points.length / 9),
      async () => {},
    );
    for (const p of [
      new Vector3(0.2, 0.2, 0.2),
      new Vector3(-0.8, 0, 0),
      new Vector3(1.3, 0.3, 0.2),
    ])
      assert(index.signedDistance(p, 1e-7) < 0);
    assert(index.signedDistance(new Vector3(2, 2, 2), 1e-7) > 0);
    a.dispose();
    b.dispose();
  });
  test("release captures the final controller pose rather than committing the previous held-frame delta", async () => {
    const f = xrFixture();
    try {
      f.move.update(f.tool, f.pose, 0, true, f.pose);
      f.tool.buttons.trigger = { pressed: true, rawValue: 1, justPressed: true };
      f.move.update(f.tool, f.pose, 16, true, f.pose);
      f.tool.buttons.trigger.justPressed = false;
      f.move.update(f.tool, f.pose, 32, true, new Matrix4().makeTranslation(0.02, 0, 1.52));
      f.tool.buttons.trigger = { pressed: false, rawValue: 0, justPressed: false };
      f.move.update(f.tool, f.pose, 48, true, new Matrix4().makeTranslation(0.2, 0, 1.7));
      for (let i = 0; f.l.deforming && i < 1000; i++) await wait();
      assert.equal(f.l.undoCount, 1);
      assert(f.l.active.volume.sampleLocal({ x: 0.1, y: 0, z: 0.92 }) < 0);
    } finally {
      f.dispose();
    }
  });
}
