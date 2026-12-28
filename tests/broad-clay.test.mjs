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
