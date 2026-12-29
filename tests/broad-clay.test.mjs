import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { PackedSdfPage } from "../work/test-build/packed-sdf-page.mjs";
import { openSculptProject, saveSculptProject } from "../work/test-build/project.mjs";
import { sculptMask } from "../work/test-build/sculpt-mask.mjs";
import { SparseSDFVolume, sparsePageId } from "../work/test-build/sparse-sdf.mjs";

const point = (x, y = 0, z = 0) => ({ x, y, z });
const center = point(0);
const digest = (data) => createHash("sha256").update(data).digest("hex");

// Construct the volumes *inside* each run so that growth and reopen see the same flag.
function compare(run) {
  const previous = globalThis.location;
  try {
    globalThis.location = { search: "?fastClay=0" };
    const reference = run(false);
    globalThis.location = { search: "" };
    assert.deepEqual(run(true), reference);
  } finally {
    if (previous === undefined) delete globalThis.location;
    else globalThis.location = previous;
  }
}

function field(volume) {
  return [...volume.orderedResidentPages()].map(([id, values]) => [
    id,
    volume.pageGeneration(id),
    digest(values),
  ]);
}

test("broad Clay rounds exact zero crossings and adjacent distances like the general brush", () => {
  compare(() => {
    const result = [];
    const tip = point(0.31, 0.24, 0.05);
    const r = Math.hypot(tip.x, tip.y, tip.z);
    for (const radius of [r, r - Number.EPSILON, r + Number.EPSILON]) {
      const v = new SparseSDFVolume(33, 1);
      const id = v.index(16, 16, 16);
      const changes = [];
      const record = (index, before, after) => {
        assert.equal(v.readVoxel(index), before);
        assert.equal(v.fieldRevision, changes.length / 3);
        changes.push(index, before, after);
      };
      assert(v.brush(tip, radius, "add", 0.01, record, 0.6, true, 0.8));
      if (radius === r) assert.equal(v.readVoxel(id), 0);
      result.push(v.readVoxel(id), field(v));
      assert(v.brush(tip, radius, "subtract", 0.01, record, 0.6, true, 0.8, center));
      result.push(field(v), digest(Float64Array.from(changes)));
    }
    return result;
  });
});

test("empty erase skips implicit and clipped positive spans without reserving storage", () => {
  compare(() => {
    const layout = { latticeMin: [-5, -5, -5], dimensions: [45, 45, 45] };
    const values = new Float32Array(512).fill(0.25);
    // The zero lies in the same page as the low edge of the sweep, one sample outside.
    values[3 + 8 * (6 + 8 * 6)] = 0;
    const pages = new Map([[sparsePageId(0, 0, 0), PackedSdfPage.encode(values)]]);
    const v = new SparseSDFVolume(33, 1, undefined, layout, { defaultValue: 4, pages });
    const erase = (x) =>
      v.brush(point(x, -0.625, -0.625), 0.25, "subtract", 0.01, undefined, 0.6, true);
    assert.equal(erase(-0.375), null);
    assert.equal(v.scratchBytes, 0);
    assert.equal(v.allocatedPages, 1);
    assert.equal(v.fieldRevision, 0);
    assert(erase(-0.75));
    return field(v);
  });
});

test("an empty sparse erase refuses an unavailable page before any writes", () => {
  compare(() => {
    const v = new SparseSDFVolume(65, 1);
    v.enablePaging(new Map([[sparsePageId(5, 5, 5), { negative: false }]]));
    assert.throws(
      () => v.brush(center, 0.5, "subtract", 0.01, undefined, 0.6, true),
      /unavailable/,
    );
    assert.equal(v.scratchBytes, 0);
    assert.equal(v.fieldRevision, 0);
    assert.equal(v.residentBytes, 0);
    assert.equal(v.pageState(sparsePageId(5, 5, 5)), "evicted");
  });
});

test("a stroke listener sees the latest completed write even within a single page", () => {
  const v = new SparseSDFVolume(33, 1);
  let last,
    n = 0;
  const read = (index) => {
    if (last !== undefined) assert.equal(v.pageGeneration(last), n);
    const z = Math.floor(index / (33 * 33));
    const y = Math.floor(index / 33) % 33;
    last = sparsePageId((index % 33) >> 3, y >> 3, z >> 3);
    n++;
  };
  assert(v.brush(center, 0.4, "add", 0.01, read, 0.6, true));
  assert(n > 512);
  assert.equal(v.pageGeneration(last), n);
});

test("broad free clay preserves ordered callbacks, positive exterior, saturation and no-ops", (t) => {
  compare((fast) => {
    const v = new SparseSDFVolume(33, 1);
    const bulk = t.mock.method(v, "applyFreeClay");
    const seen = new Set();
    const results = [];
    function dab(mode, radius, start = center, end = center, hardness = 0.6, strength = 0.8) {
      const probes = [],
        changes = [];
      let reserved;
      const record = (index, before, after) => {
        assert.notEqual(reserved, undefined);
        assert.equal(v.readVoxel(index), before);
        changes.push(index, before, after);
        seen.add(index);
      };
      record.hasPendingSample = (index) => {
        assert.equal(reserved, undefined);
        probes.push(index);
        return seen.has(index);
      };
      record.reservePendingSamples = (additional) => {
        assert.equal(reserved, undefined);
        assert.equal(additional, probes.filter((i) => !seen.has(i)).length);
        reserved = additional;
      };
      const bounds = v.brush(end, radius, mode, 0.01, record, hardness, true, strength, start);
      assert.equal(probes.length, changes.length / 3);
      assert.equal(!!bounds, probes.length > 0);
      results.push({
        bounds,
        reserved,
        probes: digest(Uint32Array.from(probes)),
        changes: digest(Float64Array.from(changes)),
        pages: field(v),
      });
      return bounds;
    }
    assert.equal(dab("subtract", 0.5), null);
    assert.equal(v.allocatedPages, 0);
    assert(dab("add", 0.09));
    assert.equal(bulk.mock.calls.at(-1)?.result !== undefined, fast);
    assert(dab("add", 0.5));
    assert.equal(bulk.mock.calls.at(-1)?.result !== undefined, fast);
    assert.equal(v.readSample(24, 16, 16), 0);
    assert.equal(v.readSample(26, 16, 16), 2 * v.step);
    assert.equal(v.readSample(27, 16, 16), v.defaultValue);
    assert.equal(dab("add", 0.5), null);
    const a = point(-0.34, 0.21, -0.13),
      b = point(0.51, -0.29, 0.27);
    assert(dab("add", 0.42, a, b, 0, 0.0001));
    assert(dab("subtract", 0.48, b, a, 1.2, 2));
    assert(dab("add", 100, center, center, 1, 1));
    assert.equal(v.readSample(16, 16, 16), -v.defaultValue);
    assert.equal(v.readSample(0, 16, 16), v.defaultValue);
    assert(dab("subtract", 100, center, center, 1, 1));
    v.reclaimImplicitPages(Infinity);
    assert.equal(v.allocatedPages, 0);
    return results;
  });
});

test("broad sweeps detach shared and packed pages across signed, partial page boundaries", () => {
  compare(() => {
    const packed = PackedSdfPage.encode(new Float32Array(512).fill(0.25));
    assert(packed instanceof PackedSdfPage);
    const pages = new Map([
      [sparsePageId(-1, 0, 0), packed],
      [sparsePageId(0, 0, 0), new Float32Array(512).fill(0.125)],
    ]);
    const old = new SparseSDFVolume(
      33,
      1,
      undefined,
      { latticeMin: [-11, -5, -7], dimensions: [47, 42, 41] },
      { defaultValue: 4, pages },
    );
    const original = field(old);
    const v = old.copyForGrowth({ latticeMin: [-27, -5, -7], dimensions: [63, 42, 41] });
    v.finishGrowth();
    const readPacked = v.prepareSampleReader(),
      readShared = v.prepareSampleReader(),
      readMissing = v.prepareSampleReader();
    assert.equal(readPacked(26, 8, 10), 0.25);
    assert.equal(readShared(27, 8, 10), 0.125);
    assert.equal(readMissing(18, 8, 10), 4);
    assert(
      v.brush(
        point(-0.75, -0.8, -0.8),
        0.52,
        "add",
        0.01,
        undefined,
        0.35,
        true,
        0.95,
        point(-1.63, -0.8, -0.8),
      ),
    );
    assert(readPacked(26, 8, 10) < 0);
    assert(readShared(27, 8, 10) < 0);
    assert(readMissing(18, 8, 10) < 0);
    assert.equal(v.packedPageMemoryBytes, v.pageMemoryBytes);
    assert.deepEqual(field(old), original);
    return field(v);
  });
});

test("partly masked, inverted and mirrored broad dabs preserve exact overlap", () => {
  compare(() => {
    const v = new SparseSDFVolume(33, 1),
      mask = sculptMask(v);
    const middle = v.index(16, 16, 16);
    mask.write(middle, 1);
    mask.write(middle + 1, 0.375);
    const mirror = { enabled: true, axis: "x", offset: -0.0625 };
    const dab = () =>
      v.brush(point(0.25), 0.5, "add", 0.01, undefined, 0.6, true, 0.8, center, mirror);
    assert(dab());
    assert.equal(v.readVoxel(middle), v.defaultValue);
    assert(v.readVoxel(middle + 1) > 0 && v.readVoxel(middle + 1) < v.defaultValue);
    const partial = field(v);
    mask.invert();
    assert(dab());
    assert(v.readVoxel(middle) < 0);
    mask.uniform(1);
    assert.equal(v.brush(center, 0.5, "subtract", 0.01, undefined, 0, true), null);
    mask.uniform(0);
    assert(dab());
    assert(v.brush(center, 0.5, "subtract", 0.01, undefined, 0, true));
    return [partial, field(v)];
  });
});

function mesh(editor) {
  const hash = createHash("sha256");
  editor.active.rebuildLive(Infinity, Infinity);
  assert.equal(editor.pendingChunks, 0);
  for (const { id, geometry } of editor.active.mesher.snapshotUpdates()) {
    if (!geometry.attributes.position.count) continue;
    hash
      .update(String(id))
      .update(geometry.attributes.position.array)
      .update(geometry.attributes.normal.array)
      .update(geometry.index.array);
  }
  return hash.digest("hex");
}

test("overlapping broad strokes across growth replay exactly through cancellation, Undo and reopen", () => {
  const initial = saveSculptProject(
    createBaseProject(new SparseSDFVolume(49), {
      mode: "add",
      radius: 0.45,
      strength: 0.8,
      hardness: 0.6,
      camera: { position: [2, 2, 3], target: [0, 0, 0] },
    }),
  );
  compare(() => {
    const editor = new IndependentLayers(openSculptProject(initial));
    const runtime = editor.active;
    editor.setUndoMeshCacheEnabled(true);
    const dab = (p, mode = "add") => editor.applyStrokeLocal(p, 0.45, mode, 0.8, 1 / 90, 0.6, true);
    const save = () => saveSculptProject(editor.project);
    const states = [];
    function checkpoint() {
      const geometry = mesh(editor),
        data = save();
      const reopened = new IndependentLayers(openSculptProject(data));
      try {
        assert.equal(mesh(reopened), geometry);
        assert.deepEqual(saveSculptProject(reopened.project), data);
      } finally {
        reopened.dispose();
      }
      states.push([
        geometry,
        digest(new Uint8Array(data)),
        runtime.history.nextUndo,
        runtime.history.memoryBytes,
        editor.undoCount,
        editor.redoCount,
      ]);
      return geometry;
    }
    try {
      editor.beginStroke();
      for (let i = 0; i < 12; i++) {
        assert(dab(point(-0.7 - 0.11 * i, 0.05 * (i % 3), i * 0.049)));
        runtime.rebuildLive(1, Infinity);
      }
      assert(runtime.expansions > 0 && runtime.volume.latticeMin[0] < 0);
      assert(editor.finishStroke(true));
      assert.equal(editor.undoCount, 1);
      const added = checkpoint();
      const cut = point(-1.7, 0.25, 0.48);
      editor.beginStroke();
      assert(dab(cut, "subtract"));
      assert(editor.finishStroke(true));
      const carved = checkpoint();
      assert.notEqual(carved, added);
      assert(editor.undoMeshCacheBytes > 0);
      assert(editor.undo());
      assert.equal(checkpoint(), added);

      // An already published partial stroke must survive refusal until cancellation.
      editor.beginStroke();
      assert(dab(cut, "subtract"));
      runtime.rebuildLive(2, Infinity);
      const partial = save(),
        queued = editor.pendingChunks;
      editor.growthLimits.maxTransientBytes =
        editor.trackedBytes - editor.undoMeshCacheBytes + runtime.history.pendingMemoryEstimate + 1;
      assert.throws(() => dab(point(-0.7, 0, 0), "subtract"), /memory/);
      assert.deepEqual(save(), partial);
      assert.equal(editor.pendingChunks, queued);
      editor.cancelStroke();
      editor.growthLimits = {};
      assert.equal(runtime.history.pendingMemoryEstimate, 0);
      assert.equal(checkpoint(), added);
      assert(editor.undo(true));
      assert.equal(checkpoint(), carved);
      assert(editor.undo());
      assert(editor.undo());
      checkpoint();
      assert.equal(runtime.triangles, 0);
      assert(editor.undo(true));
      assert.equal(checkpoint(), added);
      return states;
    } finally {
      editor.dispose();
    }
  });
});

test("broad clay refuses missing pages, allocation and history before the first write", () => {
  compare(() => {
    const v = new SparseSDFVolume(33, 1, 1);
    const record = () => assert.fail("unexpected write");
    const apply = (volume) => volume.brush(center, 0.5, "add", 0.01, record, 1, true);
    assert.throws(() => apply(v), /page budget/);
    record.reservePendingSamples = () => {
      throw Error("no history space");
    };
    assert.throws(() => apply(v), /no history space/);
    assert.equal(v.fieldRevision, 0);
    assert.equal(v.allocatedPages, 0);
    const paged = new SparseSDFVolume(33, 1);
    paged.enablePaging(new Map([[sparsePageId(3, 3, 3), { negative: true }]]));
    assert.throws(() => apply(paged), /unavailable/);
    assert.equal(paged.fieldRevision, 0);
    assert.equal(paged.residentBytes, 0);
  });
});

test("broad contacts and sweeps batch history without changing the queue, field, or Undo", () => {
  const volume = new SparseSDFVolume(65, 1);
  const initial = saveSculptProject(
    createBaseProject(volume, {
      mode: "add",
      radius: 0.5,
      strength: 0.8,
      hardness: 0.6,
      camera: { position: [2, 2, 3], target: [0, 0, 0] },
    }),
  );
  function run(rows) {
    const editor = new IndependentLayers(openSculptProject(initial));
    const { history, mesher, volume } = editor.active;
    const original = history.clayRows.bind(history);
    const states = [];
    let spans = 0;
    history.clayRows = (invalidate) => {
      if (!rows) return;
      const recorder = original(invalidate);
      const record = recorder.recordClayRow;
      recorder.recordClayRow = (...args) => {
        spans++;
        record(...args);
      };
      return recorder;
    };
    const dab = (x, mode, radius = 0.5) =>
      editor.applyStrokeLocal(point(x, 0.025, -0.04), radius, mode, 0.8, 1 / 90, 0.6, true);
    const capture = () => {
      states.push([
        field(volume),
        volume.fieldRevision,
        history.pendingMemoryEstimate,
        history.pagePinRevision,
        [...mesher.pendingRegions(Infinity)].map(({ id }) => id),
      ]);
    };
    try {
      editor.setUndoMeshCacheEnabled(true);
      editor.beginStroke();
      history.pendingBudgetBytes = 1;
      assert.throws(() => dab(0, "add"), /memory safety limit/);
      assert.equal(volume.fieldRevision, 0);
      assert.equal(editor.pendingChunks, 0);
      assert.equal(spans, 0);
      editor.cancelStroke();
      for (const mode of ["add", "subtract"]) {
        spans = 0;
        editor.beginStroke();
        assert(dab(0, mode));
        assert.equal(spans > 0, rows);
        capture();
        const entrySpans = spans;
        dab(0.08, mode);
        assert.equal(spans > entrySpans, rows);
        capture();
        assert(editor.finishStroke(true));
        states.push([
          mesh(editor),
          history.nextUndo,
          digest(new Uint8Array(saveSculptProject(editor.project))),
        ]);
      }
      assert(editor.undo());
      states.push(mesh(editor));
      assert(editor.undo(true));
      states.push(mesh(editor));
      spans = 0;
      editor.beginStroke();
      dab(0.28, "add", 0.09);
      assert.equal(spans, 0);
      editor.cancelStroke();
      return states;
    } finally {
      editor.dispose();
    }
  }
  assert.deepEqual(run(true), run(false));
});

for (const mode of ["add", "subtract"]) {
  test(`first four broad ${mode} samples and reversal match fastClay=0`, (t) => {
    // Cross the signed X page boundary in both directions. On the fourth
    // sample the tip turns back at an angle, editing some previous samples.
    const path = [
      point(-1.125, 0, 0),
      point(-1, 0.03125, -0.03125),
      point(-0.875, 0.0625, 0),
      point(-1.0625, -0.0625, 0.03125),
    ];
    const source = new SparseSDFVolume(65, 1, undefined, {
      latticeMin: [-29, -5, -3],
      dimensions: [94, 70, 68],
    });
    if (mode === "subtract") assert(source.brush(point(-1), 0.75, "add", 1, undefined, 0.6, true));
    const initial = saveSculptProject(
      createBaseProject(source, {
        mode,
        radius: 0.5,
        strength: 0.8,
        hardness: 0.6,
        camera: { position: [2, 2, 3], target: [0, 0, 0] },
      }),
    );
    let now = 1;
    t.mock.method(performance, "now", () => now);
    compare((fast) => {
      now = 1;
      const editor = new IndependentLayers(openSculptProject(initial));
      const { history, mesher, volume } = editor.active;
      const states = [];
      const reservations = [];
      const reserve = history.reservePendingSamples.bind(history);
      history.reservePendingSamples = (count, budget) => {
        reservations.push(count);
        reserve(count, budget);
      };
      let rows = 0;
      const clayRows = history.clayRows.bind(history);
      history.clayRows = (invalidate) => {
        const recorder = clayRows(invalidate);
        const record = recorder.recordClayRow;
        recorder.recordClayRow = (...args) => {
          rows++;
          return record(...args);
        };
        return recorder;
      };
      const dab = (p, operation) => {
        const before = volume.fieldRevision;
        rows = 0;
        const bounds = editor.applyStrokeLocal(p, 0.5, operation, 0.8, 1 / 90, 0.6, true);
        assert(bounds);
        assert(volume.fieldRevision > before);
        assert.equal(rows > 0, fast);
        assert(editor.active.rebuildLive(1, Infinity));
        now += 1000 / 90;
        states.push([
          bounds,
          field(volume),
          volume.fieldRevision,
          history.pendingMemoryEstimate,
          history.pagePinRevision,
          [...mesher.pendingRegions(Infinity)].map(({ id }) => id),
        ]);
      };
      try {
        editor.setUndoMeshCacheEnabled(true);
        editor.beginStroke();
        for (const p of path) dab(p, mode);
        // Reverse the operation without lifting the tip or starting a new history entry.
        dab(path.at(-1), mode === "add" ? "subtract" : "add");
        assert.equal(reservations.length, 5);
        assert(editor.finishStroke(true));
        assert.equal(editor.undoCount, 1);
        const committed = mesh(editor);
        states.push([
          committed,
          history.nextUndo,
          digest(new Uint8Array(saveSculptProject(editor.project))),
        ]);
        assert(editor.undo());
        states.push(mesh(editor));
        assert(editor.undo(true));
        assert.equal(mesh(editor), committed);
        return { reservations, states };
      } finally {
        editor.dispose();
      }
    });
  });
}

test("gather preserves packed, raw and implicit spans across signed page boundaries", () => {
  const layout = { latticeMin: [-7, -5, -3], dimensions: [41, 39, 37] };
  const packed = PackedSdfPage.encode(new Float32Array(512).fill(-0.5));
  const raw = Float32Array.from({ length: 512 }, (_, i) => (i === 0 ? -0 : i / 512));
  const volume = new SparseSDFVolume(33, 1, undefined, layout, {
    defaultValue: 4,
    pages: new Map([
      [sparsePageId(-1, -1, -1), packed],
      [sparsePageId(0, 0, 0), raw],
      [sparsePageId(1, 0, 0), raw.slice().reverse()],
    ]),
  });
  for (let x = 0; x < 16; x++) {
    const min = [x, 1, 1],
      max = [x + 16, 14, 12],
      expected = [];
    for (let k = min[2]; k <= max[2]; k++)
      for (let j = min[1]; j <= max[1]; j++)
        for (let i = min[0]; i <= max[0]; i++) expected.push(volume.readSample(i, j, k));
    const scratch = new Float32Array(expected.length + 3).fill(100);
    volume.gather({ min, max }, scratch);
    assert.deepEqual(scratch, Float32Array.from([...expected, 100, 100, 100]));
  }
  const paged = new SparseSDFVolume(33, 1);
  paged.enablePaging(new Map([[sparsePageId(1, 0, 0), { negative: false }]]));
  assert.throws(
    () => paged.gather({ min: [0, 0, 0], max: [15, 7, 7] }, new Float32Array(1024)),
    /unavailable/,
  );
});

test("gather clips all three signed axes and never crosses the borrowed output span", () => {
  const layout = { latticeMin: [-9, -11, -13], dimensions: [34, 36, 38] };
  const pages = new Map();
  for (let z = -2; z <= 2; z++)
    for (let y = -2; y <= 2; y++)
      for (let x = -2; x <= 2; x++) {
        const id = sparsePageId(x, y, z);
        if ((x + y + z) % 5 === 0) continue;
        const page = Float32Array.from({ length: 512 }, (_, i) => (i + 3 * x + 7 * y + 9 * z) % 31);
        pages.set(id, x & 1 ? page : PackedSdfPage.encode(page));
      }
  const volume = new SparseSDFVolume(17, 1, undefined, layout, { defaultValue: 4, pages });
  for (let i = 0; i < 16; i++) {
    const min = [i, (i * 3) % 16, (i * 7) % 16];
    const max = [i + 16, min[1] + (i % 2 ? 0 : 16), min[2] + (i % 3 ? 16 : 0)];
    const expected = [];
    for (let z = min[2]; z <= max[2]; z++)
      for (let y = min[1]; y <= max[1]; y++)
        for (let x = min[0]; x <= max[0]; x++) expected.push(volume.readSample(x, y, z));
    const target = new Float32Array(expected.length + 4).fill(-100);
    volume.gather({ min, max }, target.subarray(2));
    assert.deepEqual([...target], [-100, -100, ...expected, -100, -100]);
  }
});

test("swept Clay matches the scalar brush at and beside both projection endpoints", () => {
  compare(() => {
    const results = [];
    for (const shift of [0, -Number.EPSILON, Number.EPSILON]) {
      const v = new SparseSDFVolume(33, 1);
      const a = point(-0.25 + shift),
        b = point(0.25 + shift);
      // Samples on either side of each end plane exercise both clamped
      // projections and the interior quotient, including a reversed stroke.
      for (const [mode, start, end] of [
        ["add", a, b],
        ["subtract", b, a],
      ]) {
        assert(v.brush(end, 0.375, mode, 0.01, undefined, 0.6, true, 0.8, start));
        results.push(field(v));
      }
    }
    return results;
  });
});

test("signed clipped Clay rows capture detached pages before writing and preserve generations", () => {
  const layout = { latticeMin: [-5, -9, -7], dimensions: [45, 44, 48] };
  function replay(bulk) {
    const values = Float32Array.from({ length: 512 }, (_, i) => (i % 3 === 0 ? -1 : 0.125));
    const packed = PackedSdfPage.encode(values);
    const pages = new Map([[sparsePageId(-1, 0, -1), packed]]);
    const v = new SparseSDFVolume(33, 1, undefined, layout, { defaultValue: 4, pages });
    const changes = [],
      states = [];
    let count = 0;
    const record = (index, before, after) => {
      assert.equal(v.readVoxel(index), before);
      changes.push(index, before, after);
      count++;
    };
    if (bulk)
      record.clayRows = {
        probeClay: () => 0,
        recordClayRow(index, page, offset, scratch, at, length) {
          assert.equal(v.fieldRevision, count);
          assert((offset & 7) + length <= 8);
          for (let i = 0; i < length; i++)
            if (scratch[at + i] !== Infinity) record(index + i, page[offset + i], scratch[at + i]);
        },
      };
    for (const mode of ["add", "subtract"]) {
      assert(v.brush(point(-0.88, -0.85, -0.98), 0.56, mode, 0.01, record, 0.6, true, 0.8));
      assert.equal(v.fieldRevision, count);
      states.push([field(v), digest(Float64Array.from(changes))]);
    }
    assert.deepEqual(packed.decode(), values);
    return states;
  }
  assert.deepEqual(replay(true), replay(false));
});
