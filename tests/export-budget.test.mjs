import assert from "node:assert/strict";
import test from "node:test";
import { prepareBooleanExport } from "../work/test-build/boolean-export.mjs";
import { ExportBudget } from "../work/test-build/export-budget.mjs";
import {
  EXPORT_MEMORY_MAX,
  exportAdmission,
  exportMemoryBudget,
} from "../work/test-build/export-mesh.mjs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { saveSculptProject } from "../work/test-build/project.mjs";
import { SDFVolume } from "../work/test-build/sdf.mjs";
import { encodeSTL } from "../work/test-build/stl-export.mjs";

const MiB = 1024 ** 2;
const auto = () => new ExportBudget("fast", "auto");
const source = (triangles) => ({
  step: 0.1,
  chunks: [
    {
      positions: new Float32Array(9),
      normals: new Float32Array(9),
      indices: new Uint16Array(triangles * 3),
    },
  ],
});

test("Fast Auto uses exact byte boundaries, keeps the peak for one export and resets for the next", () => {
  const b = auto(),
    used = 31 * MiB;
  for (const [tier, next] of [
    [256, 384],
    [384, 768],
    [768, 1024],
    [1024, 1024],
  ]) {
    const bytes = exportMemoryBudget(tier);
    assert.equal(b.available(used, bytes - used), bytes - used);
    assert.equal(b.limit, bytes);
    b.available(used, bytes - used + 1);
    assert.equal(b.limit, next * MiB);
  }
  assert.equal(b.available(used, 1), EXPORT_MEMORY_MAX - used);
  assert.equal(auto().limit, 256 * MiB);
  for (const n of [NaN, Infinity, -1, 0, EXPORT_MEMORY_MAX + 1])
    assert.throws(() => new ExportBudget("fast", n), /budget/);
  for (const n of [NaN, -1, Infinity]) assert.throws(() => auto().available(n, 1), /estimate/);
});

test("Fast budgets include retained editor data, selected indexed corners, per-layer overhead and STL validation", () => {
  const selected = source(1_620_000);
  const editor = () => 32 * MiB;
  for (const [sources, format, tier] of [
    [[selected], "glb", 256],
    [[selected], "stl", 384],
    [[selected, source(1_100_000)], "glb", 768],
    [[selected, source(1_100_000)], "stl", 768],
  ]) {
    const b = auto();
    const maxBytes = b.encoderBytes(sources, format, editor);
    assert.equal(b.limit, tier * MiB);
    assert.equal(maxBytes, b.limit - editor());
    assert(exportAdmission(sources, "fast", maxBytes, format).estimatedBytes <= maxBytes);
  }
  const pair = [source(1), source(1)];
  const used = 256 * MiB - 6 * (44 + 2) - 2 * (4096 + 1024 + 2 * 9 * 4);
  const b = auto();
  b.encoderBytes(pair, "glb", () => used);
  assert.equal(b.limit, 256 * MiB);
  b.encoderBytes(pair, "glb", () => used + 1);
  assert.equal(b.limit, 384 * MiB);
  const withDownload = new ExportBudget("fast", "auto", 1);
  withDownload.encoderBytes(pair, "glb", () => used);
  assert.equal(withDownload.limit, 384 * MiB);
});

for (const [quality, limit, perCorner] of [
  ["standard", 2_000_000, 152],
  ["high", 1_200_000, 264],
]) {
  test(`${quality} Auto uses the smallest tier for each encoder and preserves the input ceiling`, () => {
    for (const format of ["stl", "glb"]) {
      const pair = [source(limit - 1), source(1)];
      const snapshot = limit * 3 * 2 + 2 * (1024 + 2 * 9 * 4);
      const estimated = limit * 3 * perCorner + 2 * 4096 + snapshot;
      const b = new ExportBudget(quality, "auto");
      assert(b.automatic);
      const maxBytes = b.encoderBytes(pair, format, () => EXPORT_MEMORY_MAX - estimated);
      assert.equal(b.limit, EXPORT_MEMORY_MAX);
      assert.equal(maxBytes, estimated);
      assert.equal(exportAdmission(pair, quality, maxBytes, format).estimatedBytes, estimated);
      assert.throws(
        () => b.encoderBytes(pair, format, () => EXPORT_MEMORY_MAX - estimated + 1),
        new RegExp(`${quality} export needs more than 1024 MiB`),
      );
      assert.throws(
        () => b.encoderBytes([...pair, source(1)], format, () => 0),
        /Too many triangles/,
      );
      for (const [count, expected] of [
        [100_000, 256],
        [quality === "high" ? 350_000 : 600_000, 384],
        [quality === "high" ? 600_000 : 1_000_000, 768],
        [limit, 1024],
      ]) {
        const session = new ExportBudget(quality, "auto");
        const mesh = [source(count)];
        const available = session.encoderBytes(mesh, format, () => 24 * MiB);
        assert.equal(session.limit, expected * MiB);
        assert.equal(available, (expected - 24) * MiB);
        assert(exportAdmission(mesh, quality, available, format).estimatedBytes <= available);
      }
    }
  });
}
test("Manual budgets never escalate for any preset", () => {
  for (const [quality, triangles] of [
    ["fast", 3_500_000],
    ["standard", 2_000_000],
    ["high", 1_200_000],
  ]) {
    const sources = [source(triangles)];
    for (const tier of [256, 384, 768, 1024]) {
      const b = new ExportBudget(quality, exportMemoryBudget(tier));
      assert.equal(b.automatic, false);
      const remaining = 8 * MiB;
      const max = b.encoderBytes(sources, "stl", () => tier * MiB - remaining);
      assert.equal(max, remaining);
      assert.equal(b.limit, tier * MiB);
      assert.throws(() => exportAdmission(sources, quality, max, "stl"), /Not enough memory/);
    }
  }
});
test("Every preset counts snapshot bytes for unreferenced vertices before copying an indexed chunk", () => {
  const indexed = source(1);
  indexed.chunks[0].positions = new Float32Array(3_000);
  indexed.chunks[0].normals = new Float32Array(3_000);
  for (const quality of ["fast", "standard", "high"])
    for (const format of ["glb", "stl"]) {
      const { estimatedBytes } = exportAdmission([indexed], quality, EXPORT_MEMORY_MAX, format);
      assert(estimatedBytes > 24_000);
      const b = new ExportBudget(quality, "auto");
      b.encoderBytes([indexed], format, () => 256 * MiB - estimatedBytes + 1);
      assert.equal(b.limit, 384 * MiB);
      assert.throws(
        () => exportAdmission([indexed], quality, estimatedBytes - 1, format),
        /Not enough memory/,
      );
    }
});
test("Standard reserves GLB packing space for expanded painted geometry", () => {
  const values = new Float32Array(10_000 * 9);
  const chunks = Array.from({ length: 100 }, () => ({
    positions: values,
    normals: values,
    colours: values,
  }));
  const mesh = [{ step: 0.1, chunks }];
  const fixed = exportMemoryBudget(768);
  const stl = exportAdmission(mesh, "standard", fixed, "stl");
  const glb = exportAdmission(mesh, "standard", EXPORT_MEMORY_MAX, "glb");
  assert.equal(glb.estimatedBytes - stl.estimatedBytes, 3_000_000 * (40 * 6 - 152));
  assert.throws(() => exportAdmission(mesh, "standard", fixed, "glb"), /Not enough memory/);
});
test("Fast counts every painted snapshot copy and refuses oversized buffers within the triangle cap", () => {
  const values = new Float32Array(10_000 * 9);
  // Snapshotting copies each view even when input buffers alias.
  const chunks = Array.from({ length: 300 }, () => ({
    positions: values,
    normals: values,
    colours: values,
  }));
  const mesh = [{ step: 0.1, chunks }];
  const snapshot = 4096 + chunks.length * (1024 + 3 * values.byteLength);
  for (const [format, perCorner] of [
    ["glb", 44],
    ["stl", 48],
  ]) {
    const estimated = snapshot + 9_000_000 * perCorner;
    const remaining = auto().encoderBytes(mesh, format, () => EXPORT_MEMORY_MAX - estimated);
    assert.equal(remaining, estimated);
    assert.equal(exportAdmission(mesh, "fast", remaining, format).estimatedBytes, estimated);
    assert.throws(
      () => auto().encoderBytes(mesh, format, () => EXPORT_MEMORY_MAX - estimated + 1),
      /more than 1024 MiB/,
    );
    // The full 3.5M painted snapshot and workspace need the 1 GiB tier.
    const full = [{ step: 0.1, chunks: [...chunks, ...chunks.slice(0, 50)] }];
    const b = auto();
    assert.equal(
      b.encoderBytes(full, format, () => 128 * MiB),
      (1024 - 128) * MiB,
    );
    assert.equal(b.limit, 1024 * MiB);
    assert.throws(() => auto().encoderBytes(full, format, () => 256 * MiB), /more than 1024 MiB/);
  }
});
test("Optional curved reduction is bounded independently of the preset", () => {
  for (const quality of ["fast", "standard", "high"]) {
    const b = new ExportBudget(quality, "auto");
    b.encoderBytes([source(200_000)], "stl", () => 0, undefined, { toleranceMM: 0.05 });
    assert.equal(b.limit, { fast: 256, standard: 384, high: 384 }[quality] * MiB);
  }
  const ineligible = auto();
  ineligible.encoderBytes([source(300_001)], "stl", () => 0, undefined, { toleranceMM: 0.05 });
  assert.equal(ineligible.limit, 256 * MiB);
});

test("Auto accounts for the smaller detail workspace and preserves fixed memory choices", () => {
  const mesh = [source(225_000)];
  const detail = { method: "detail", toleranceMM: 0.025 };
  const legacy = { toleranceMM: 0.05 };
  for (const [options, tier] of [
    [detail, 384],
    [legacy, 768],
  ]) {
    const budget = new ExportBudget("high", "auto");
    budget.encoderBytes(mesh, "stl", () => 0, undefined, options);
    assert.equal(budget.limit, tier * MiB);
  }
  const fixed = new ExportBudget("high", 256 * MiB);
  assert.equal(
    fixed.encoderBytes(mesh, "stl", () => 0, undefined, detail),
    256 * MiB,
  );
});

test("Fast Auto stops above 1024 MiB and 3.5M triangles, allowing only real reclaimed bytes", () => {
  const mesh = [source(3_500_000)];
  const overhead = EXPORT_MEMORY_MAX - 3_500_000 * 3 * (48 + 2) - (4096 + 1024 + 2 * 9 * 4);
  assert(overhead > 100 * MiB);
  const b = auto();
  assert.equal(
    b.encoderBytes(mesh, "stl", () => overhead),
    EXPORT_MEMORY_MAX - overhead,
  );
  assert.throws(
    () =>
      b.encoderBytes(
        mesh,
        "stl",
        () => overhead + 1,
        () => {},
      ),
    /more than 1024 MiB/,
  );
  let used = overhead + 10;
  assert.equal(
    b.encoderBytes(
      mesh,
      "stl",
      () => used,
      (n) => {
        assert.equal(n, 10);
        used -= n;
      },
    ),
    EXPORT_MEMORY_MAX - overhead,
  );
  assert.throws(
    () => auto().encoderBytes([...mesh, source(1)], "glb", () => 0),
    /Too many triangles/,
  );
});

test("Auto covers Boolean preparation and the retained compact result without retrying or mutating the project", async () => {
  const editor = new IndependentLayers(
    createBaseProject(new SDFVolume(17), {
      mode: "add",
      radius: 0.22,
      strength: 0.5,
      hardness: 0.5,
      camera: { position: [2, 2, 3], target: [0, 0, 0] },
    }),
  );
  const before = saveSculptProject(editor.project);
  let retained = 256 * MiB;
  Object.defineProperty(editor, "trackedBytes", { configurable: true, get: () => retained });
  const prepare = (budget, signal) =>
    prepareBooleanExport(editor, editor.project, signal, true, undefined, budget, 64);
  try {
    await assert.rejects(prepare(256 * MiB), /memory budget/);
    const b = auto(),
      prepared = await prepare(b);
    try {
      assert.equal(b.limit, 384 * MiB);
      assert(prepared.retainedBytes() > retained);
      const maxBytes = b.encoderBytes(prepared.sources, "stl", prepared.retainedBytes);
      assert.equal(maxBytes, b.limit - prepared.retainedBytes());
      const result = await encodeSTL(prepared.sources, "fast", maxBytes, 100);
      assert.equal(result.report.boundaryEdges, 0);
      assert(result.estimatedBytes <= maxBytes);
    } finally {
      prepared.dispose();
    }
    await assert.rejects(prepare(auto(), AbortSignal.abort()), /cancelled/i);
    retained = EXPORT_MEMORY_MAX;
    await assert.rejects(prepare(auto()), /memory budget/);
    assert.deepEqual(saveSculptProject(editor.project), before);
  } finally {
    delete editor.trackedBytes;
    editor.dispose();
  }
});
