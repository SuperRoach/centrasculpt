import { Vector3 } from "three";
import type { AccuracyReport } from "./export-accuracy";
import type { CurvedReductionOptions, CurvedReductionReport } from "./export-decimation";
import { validateCurvedReduction } from "./export-decimation";
import {
  EXPORT_PRESETS,
  type ExportQuality,
  type ExportSource,
  ExportWork,
  exportAdmission,
  exportCornerCount,
  initialMeshStats,
  optimiseExportMesh,
} from "./export-mesh";
import type { RefinementStats } from "./export-refinement";
import type { GlbExportResult } from "./glb-export";
import { reducePrintPlanes } from "./print-planar";
import { transformMatrix, validateTransform } from "./transform";
export type PrintReport = {
  units: "mm";
  dimensions: number[];
  triangles: number;
  boundaryEdges: number;
  nonManifoldEdges: number;
  inconsistentEdges: number;
  degenerateTriangles: number;
  components: number;
  invertedComponents: number;
  blocking: string[];
  warnings: string[];
  unsupported: string[];
  precisionRetriangulations?: number;
  exactPlanarRemoved?: number;
  /** Whole planar-region reconstruction phase only; excludes SDF sampling/local cleanup. */
  planarPatchDeviationMM?: number;
  effectiveResolutionMM?: number;
  accuracy?: AccuracyReport;
  refinement?: RefinementStats;
  curvedReduction?: CurvedReductionReport;
};
/** Resolve exact collinear bridge faces after Float32 unit conversion.
 * Split the unique neighboring long edge at its existing middle vertex; never move or weld nearby points. */
export async function stabilisePrintCoordinates(
  input: Float32Array,
  work = new ExportWork(),
  maxWorkspaceBytes = 32 * 1024 ** 2,
) {
  let positions = input,
    repaired = 0;
  const key = (p: Float32Array, offset: number) => `${p[offset]},${p[offset + 1]},${p[offset + 2]}`;
  const edgeKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  const degenerate = (p: Float32Array, i: number) => {
    const ux = p[i + 3] - p[i],
      uy = p[i + 4] - p[i + 1],
      uz = p[i + 5] - p[i + 2],
      vx = p[i + 6] - p[i],
      vy = p[i + 7] - p[i + 1],
      vz = p[i + 8] - p[i + 2];
    return uy * vz - uz * vy === 0 && uz * vx - ux * vz === 0 && ux * vy - uy * vx === 0;
  };
  for (let pass = 0; pass < 8; pass++) {
    const candidates = new Map<string, { face: number; middle: number[]; key: string }[]>(),
      targets = new Map<string, { face: number; edge: number; count: number }>();
    let candidateCount = 0;
    for (let offset = 0; offset < positions.length; offset += 9) {
      if (offset % 4608 === 0)
        await work.pause("Stabilising STL precision", offset, positions.length);
      if (!degenerate(positions, offset)) continue;
      const points = [0, 3, 6].map((k) => new Vector3().fromArray(positions, offset + k));
      const pairs = [
        [0, 1, 2],
        [1, 2, 0],
        [2, 0, 1],
      ].sort(
        (a, b) =>
          points[b[0]].distanceToSquared(points[b[1]]) -
          points[a[0]].distanceToSquared(points[a[1]]),
      );
      const [a, b, m] = pairs[0],
        ab = points[b].clone().sub(points[a]),
        t = points[m].clone().sub(points[a]).dot(ab) / ab.lengthSq();
      if (!(t > 0 && t < 1)) continue;
      const id = edgeKey(key(positions, offset + a * 3), key(positions, offset + b * 3)),
        list = candidates.get(id) ?? [];
      if (++candidateCount * 1024 > maxWorkspaceBytes)
        throw new Error("STL precision stabilisation exceeds its bounded workspace. Source kept.");
      list.push({ face: offset, middle: points[m].toArray(), key: key(positions, offset + m * 3) });
      candidates.set(id, list);
    }
    if (!candidates.size) break;
    for (let offset = 0; offset < positions.length; offset += 9) {
      if (offset % 4608 === 0)
        await work.pause("Matching precision seams", offset, positions.length);
      if (degenerate(positions, offset)) continue;
      for (let edge = 0; edge < 3; edge++) {
        const id = edgeKey(
          key(positions, offset + edge * 3),
          key(positions, offset + ((edge + 1) % 3) * 3),
        );
        if (!candidates.has(id)) continue;
        const target = targets.get(id);
        if (target) target.count++;
        else targets.set(id, { face: offset, edge, count: 1 });
      }
    }
    const removed = new Set<number>(),
      replacements = new Map<number, number[]>();
    for (const [id, list] of candidates) {
      const target = targets.get(id);
      if (!target || target.count !== 1 || replacements.has(target.face)) continue;
      const a = new Vector3().fromArray(positions, target.face + target.edge * 3),
        b = new Vector3().fromArray(positions, target.face + ((target.edge + 1) % 3) * 3),
        c = new Vector3().fromArray(positions, target.face + ((target.edge + 2) % 3) * 3),
        ab = b.clone().sub(a),
        unique = new Map(list.map((item) => [item.key, item]));
      const middle = [...unique.values()].sort(
          (x, y) =>
            new Vector3(...x.middle).sub(a).dot(ab) - new Vector3(...y.middle).sub(a).dot(ab),
        ),
        chain = [a.toArray(), ...middle.map((item) => item.middle), b.toArray()],
        triangles: number[] = [];
      for (let i = 0; i < chain.length - 1; i++)
        triangles.push(...chain[i], ...chain[i + 1], ...c.toArray());
      const patch = new Float32Array(triangles);
      if (
        Array.from({ length: patch.length / 9 }, (_, i) => degenerate(patch, i * 9)).some(Boolean)
      )
        continue;
      replacements.set(target.face, triangles);
      for (const item of list) removed.add(item.face);
    }
    if (!removed.size) break;
    const count =
        positions.length -
        removed.size * 9 +
        [...replacements.values()].reduce((sum, values) => sum + values.length - 9, 0),
      next = new Float32Array(count);
    let at = 0;
    for (let offset = 0; offset < positions.length; offset += 9) {
      if (offset % 4608 === 0)
        await work.pause("Publishing precision seams", offset, positions.length);
      if (removed.has(offset)) continue;
      const values = replacements.get(offset) ?? positions.subarray(offset, offset + 9);
      next.set(values, at);
      at += values.length;
    }
    repaired += removed.size;
    positions = next;
  }
  return { positions, repaired };
}
export { STL_VALIDATION_BYTES_PER_CORNER } from "./export-mesh";
export const STL_VALIDATION_MAX_TRIANGLES = EXPORT_PRESETS.fast.maxTriangles;
// Stable 11-bit radix passes group equal tuples. Order between groups is immaterial.
async function sortedPrintIndices(
  order: Uint32Array<ArrayBuffer>,
  keys: ((index: number) => number)[],
  bits: number,
  work: ExportWork,
  stage: string,
) {
  let source = order,
    target = new Uint32Array(order.length),
    processed = 0;
  const bins = new Uint32Array(2048),
    total = 2 * keys.length * Math.ceil(bits / 11) * order.length;
  for (const key of keys) {
    for (let shift = 0; shift < bits; shift += 11) {
      bins.fill(0);
      for (const count of [true, false]) {
        for (let i = 0; i < source.length; i++) {
          if (i % 8192 === 0) await work.pause(stage, processed + i, total);
          const index = source[i],
            bin = (key(index) >>> shift) & 2047;
          if (count) bins[bin]++;
          else target[bins[bin]++] = index;
        }
        processed += source.length;
        if (count) {
          let offset = 0;
          for (let i = 0; i < bins.length; i++) {
            const n = bins[i];
            bins[i] = offset;
            offset += n;
          }
        }
      }
      [source, target] = [target, source];
    }
  }
  return source;
}
/** Exact coordinate welding on the final Float32 STL coordinates. No hidden repair. */
export async function validatePrintMesh(
  p: Float32Array,
  work = new ExportWork(),
): Promise<PrintReport> {
  return (await indexPrintMesh(p, work)).report;
}
async function indexPrintMesh(p: Float32Array, work: ExportWork, retainEdges = false) {
  if (!p.length || p.length % 9) throw new Error("Invalid print triangle buffer.");
  if (p.length / 9 > STL_VALIDATION_MAX_TRIANGLES)
    throw new Error(
      `Print validation limit is ${STL_VALIDATION_MAX_TRIANGLES.toLocaleString("en-US")} triangles. Export selected parts.`,
    );
  const n = p.length / 9,
    corners = n * 3,
    parent = Int32Array.from({ length: n }, (_, i) => i),
    volume = new Float64Array(n),
    ids = new Uint32Array(corners),
    twin = retainEdges ? new Uint32Array(corners) : undefined,
    min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity];
  let degenerate = 0,
    slivers = 0;
  const root = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  for (let f = 0; f < n; f++) {
    if (f % 512 === 0) await work.pause("Validating final STL topology", f, n);
    for (let k = 0; k < 9; k++) {
      const value = p[f * 9 + k],
        axis = k % 3;
      if (!Number.isFinite(value)) throw new Error("Nonfinite print geometry.");
      min[axis] = Math.min(min[axis], value);
      max[axis] = Math.max(max[axis], value);
    }
    const a = new Vector3().fromArray(p, f * 9),
      b = new Vector3().fromArray(p, f * 9 + 3),
      c = new Vector3().fromArray(p, f * 9 + 6);
    const squaredArea = b.clone().sub(a).cross(c.clone().sub(a)).lengthSq();
    if (squaredArea === 0) degenerate++;
    if (
      Math.max(a.distanceToSquared(b), b.distanceToSquared(c), c.distanceToSquared(a)) >
      1000 * Math.sqrt(squaredArea)
    )
      slivers++;
    volume[f] = a.dot(b.clone().cross(c)) / 6;
  }
  let order = Uint32Array.from({ length: corners }, (_, i) => i);
  const compareVertices = (a: number, b: number) =>
    p[a * 3] - p[b * 3] || p[a * 3 + 1] - p[b * 3 + 1] || p[a * 3 + 2] - p[b * 3 + 2];
  const words = new Uint32Array(p.buffer, p.byteOffset, p.length);
  order = await sortedPrintIndices(
    order,
    [2, 1, 0].map((axis) => (i: number) => {
      const j = i * 3 + axis;
      return p[j] === 0 ? 0 : words[j];
    }),
    32,
    work,
    "Indexing exact STL vertices",
  );
  let vertex = 0;
  for (let i = 0; i < corners; i++) {
    if (i % 8192 === 0) await work.pause("Welding exact STL coordinates", i, corners);
    if (i && compareVertices(order[i - 1], order[i]) !== 0) vertex++;
    ids[order[i]] = vertex;
  }
  // Each corner index also identifies the outgoing edge of its original triangle.
  const next = (edge: number) => edge - (edge % 3) + ((edge + 1) % 3);
  const lower = (edge: number) => Math.min(ids[edge], ids[next(edge)]);
  const upper = (edge: number) => Math.max(ids[edge], ids[next(edge)]);
  // Derive the width from the largest welded ID, including meshes beyond 22 bits.
  const vertexBits = Math.max(1, 32 - Math.clz32(vertex));
  order = await sortedPrintIndices(
    order,
    [upper, lower],
    vertexBits,
    work,
    "Indexing STL continuity",
  );
  let boundaryEdges = 0,
    nonManifoldEdges = 0,
    inconsistentEdges = 0;
  for (let start = 0; start < corners; ) {
    let end = start,
      direction = 0;
    const first = order[start],
      a = lower(first),
      b = upper(first),
      face = Math.floor(first / 3);
    while (end < corners && lower(order[end]) === a && upper(order[end]) === b) {
      const edge = order[end++];
      direction += ids[edge] < ids[next(edge)] ? 1 : -1;
      parent[root(Math.floor(edge / 3))] = root(face);
      if (end % 8192 === 0) await work.pause("Checking STL continuity", end, corners);
    }
    const count = end - start;
    if (twin && count === 2) {
      twin[first] = order[start + 1];
      twin[order[start + 1]] = first;
    }
    if (count === 1) boundaryEdges++;
    else if (count !== 2) nonManifoldEdges++;
    else if (direction !== 0) inconsistentEdges++;
    start = end;
  }
  const sums = new Float64Array(n),
    seen = new Uint8Array(n);
  let components = 0,
    invertedComponents = 0;
  for (let f = 0; f < n; f++) {
    if (f % 2048 === 0) await work.pause("Checking connected solids", f, n);
    const r = root(f);
    if (!seen[r]) {
      seen[r] = 1;
      components++;
    }
    sums[r] += volume[f];
  }
  for (let i = 0; i < n; i++) if (seen[i] && sums[i] < 0) invertedComponents++;
  const dimensions = max.map((v, i) => v - min[i]),
    blocking: string[] = [],
    warnings: string[] = [];
  if (dimensions.some((d) => d <= 0)) blocking.push("Model has zero dimensions.");
  if (degenerate) blocking.push(`${degenerate} degenerate triangles.`);
  if (nonManifoldEdges) blocking.push(`${nonManifoldEdges} non-manifold edges.`);
  if (inconsistentEdges) blocking.push(`${inconsistentEdges} inconsistent winding edges.`);
  if (invertedComponents)
    warnings.push(
      `${invertedComponents} inward-oriented components (signed volume): inspect winding; intentional cavity shells are not classified.`,
    );
  if (boundaryEdges) warnings.push(`${boundaryEdges} open boundary edges: not watertight.`);
  if (components > 1)
    warnings.push(
      `${components} disconnected surfaces; nested shells and separate parts need slicer inspection.`,
    );
  const report: PrintReport = {
    units: "mm",
    dimensions,
    triangles: n,
    boundaryEdges,
    nonManifoldEdges,
    inconsistentEdges,
    degenerateTriangles: degenerate,
    components,
    invertedComponents,
    blocking,
    warnings,
    unsupported: [
      "Self-intersections, vertex-only non-manifold contacts and minimum wall thickness are not checked.",
      "No general mesh repair or guarantee of slicer success.",
    ],
  };
  return { report, ids, vertices: vertex + 1, twin, slivers };
}
export async function encodeSTL(
  sources: ExportSource[],
  quality: ExportQuality,
  maxBytes: number,
  targetMM: number,
  work = new ExportWork(),
  curvedReduction?: CurvedReductionOptions,
): Promise<GlbExportResult & { report: PrintReport }> {
  if (!Number.isFinite(targetMM) || targetMM < 0.1 || targetMM > 10000)
    throw new Error("Target longest dimension must be 0.1–10,000 mm.");
  if (curvedReduction) validateCurvedReduction(curvedReduction);
  const start = performance.now(),
    admission = exportAdmission(sources, quality, maxBytes, "stl");
  work.check();
  // Fast already knows the exact size. Transform every layer into its slice
  // of one private buffer, then scale to millimetres in place.
  const direct = quality === "fast" ? new Float32Array(admission.corners * 3) : undefined;
  const chunks: Float32Array[] = [],
    stats: GlbExportResult["stats"] = [],
    min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity];
  let optimiserMs = 0;
  let count = 0,
    patchDeviation = 0;
  for (const source of sources) {
    work.check();
    const optimiseStart = performance.now();
    // Fast STL writes transformed positions in draw order straight from each
    // chunk. Normals are still validated, then regenerated from final winding.
    const mesh = quality === "fast" ? undefined : await optimiseExportMesh(source, quality, work);
    if (mesh) optimiserMs += performance.now() - optimiseStart;
    const input = mesh ? [mesh] : source.chunks,
      matrix = transformMatrix(validateTransform(source.transform)),
      length = input.reduce((n, chunk) => n + exportCornerCount(chunk), 0),
      sourceStats = mesh?.stats ?? initialMeshStats(length, quality),
      p = direct?.subarray(count, count + length * 3) ?? new Float32Array(length * 3),
      v = new Vector3();
    let corner = 0;
    for (const chunk of input) {
      for (let i = 0, n = exportCornerCount(chunk); i < n; i++, corner++) {
        if (corner % 2048 === 0) await work.pause("Transforming model coordinates", corner, length);
        const vertex = (chunk.indices?.[i] ?? i) * 3;
        v.fromArray(chunk.positions, vertex).applyMatrix4(matrix);
        for (let a = 0; a < 3; a++) {
          if (
            !mesh &&
            (!Number.isFinite(chunk.positions[vertex + a]) ||
              !Number.isFinite(chunk.normals[vertex + a]))
          )
            throw new Error("Non-finite export attributes.");
          const x = v.getComponent(a);
          p[corner * 3 + a] = x;
          min[a] = Math.min(min[a], x);
          max[a] = Math.max(max[a], x);
        }
      }
    }
    patchDeviation = Math.max(
      patchDeviation,
      sourceStats.planarPatchDeviationBound * Math.max(...source.transform.scale),
    );
    chunks.push(p);
    count += p.length;
    stats.push(sourceStats);
  }
  const longest = Math.max(...max.map((v, i) => v - min[i]));
  if (!(longest > 0 && Number.isFinite(longest))) throw new Error("Empty or zero-size model.");
  const p = direct ?? new Float32Array(count),
    factor = targetMM / longest;
  let offset = 0;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i++) {
      if (i % 16384 === 0) await work.pause("Scaling to millimetres", offset + i, count);
      p[offset + i] = (chunk[i] - (min[i % 3] + max[i % 3]) / 2) * factor;
    }
    offset += chunk.length;
  }
  const validationStart = performance.now();
  const stable = await stabilisePrintCoordinates(
    p,
    work,
    // A second seam repair can briefly retain the original and two repair
    // buffers. Leave 12 bytes per corner for seam maps at minimum admission.
    Math.max(
      0,
      maxBytes -
        (direct ? admission.estimatedBytes - admission.corners * 12 : admission.corners * 96),
    ),
  );
  let finalPositions = stable.positions;
  // Only single, unpainted High sources. Never bridge parts or infer a
  // join across an open, ambiguous or multi-shell print.
  const eligible =
    quality === "high" && sources.length === 1 && !sources[0].chunks.some((c) => c.colours);
  const original = await indexPrintMesh(finalPositions, work, eligible);
  let finalIndex = original;
  let report = original.report;
  let printPlanarMs = 0;
  const clean = (r: PrintReport) =>
    !r.blocking.length && !r.boundaryEdges && r.components === 1 && !r.invertedComponents;
  if (original.twin && clean(report)) {
    const start = performance.now();
    const candidate = await reducePrintPlanes(
      finalPositions,
      original.ids,
      original.vertices,
      original.twin,
      work,
    );
    printPlanarMs = performance.now() - start;
    if (candidate !== finalPositions) {
      const checked = await indexPrintMesh(candidate, work);
      const removed = report.triangles - checked.report.triangles;
      if (
        clean(checked.report) &&
        checked.slivers <= original.slivers &&
        original.vertices - checked.vertices === removed / 2 &&
        report.dimensions.every((value, i) => value === checked.report.dimensions[i])
      ) {
        finalPositions = candidate;
        finalIndex = checked;
        report = checked.report;
        report.exactPlanarRemoved = removed;
        stats[0].triangles = checked.report.triangles;
        stats[0].vertices = checked.vertices;
        stats[0].planarRemoved += removed;
      }
    }
  }
  let decimationMs = 0,
    curvedWorkspace = 0;
  if (curvedReduction) {
    const start = performance.now();
    const { reduceCurvedSTL } = await import("./curved-decimation");
    const reduced = await reduceCurvedSTL(
      finalPositions,
      report,
      curvedReduction,
      // Reduction runs after validation and can reuse its temporary topology workspace.
      Math.max(0, maxBytes - admission.meshBytes),
      work,
      validatePrintMesh,
      eligible && curvedReduction.method === "detail"
        ? { index: finalIndex, inspect: indexPrintMesh }
        : undefined,
    );
    finalPositions = reduced.positions;
    report = { ...reduced.topology, curvedReduction: reduced.report };
    if (reduced.report.status === "applied") {
      if (curvedReduction.method === "detail") {
        stats[0].triangles = report.triangles;
        stats[0].vertices =
          finalIndex.vertices - (reduced.report.inputTriangles - report.triangles) / 2;
        if (finalIndex.report.exactPlanarRemoved !== undefined)
          report.exactPlanarRemoved = finalIndex.report.exactPlanarRemoved;
      }
      report.unsupported = [
        ...report.unsupported,
        "Curved reduction uses sampled checks, not a global surface-error, wall-thickness or mating-fit guarantee.",
      ];
    }
    curvedWorkspace = reduced.report.workspaceBytes ?? 0;
    decimationMs = performance.now() - start;
  }
  const data = new ArrayBuffer(84 + report.triangles * 50),
    bytes = new Uint8Array(data),
    view = new DataView(data);
  bytes.set(new TextEncoder().encode("Pliant | units=mm | inspect companion print report"));
  view.setUint32(80, report.triangles, true);
  if (stable.repaired) report.precisionRetriangulations = stable.repaired;
  if (patchDeviation > 0) report.planarPatchDeviationMM = patchDeviation * factor;
  const validationMs = performance.now() - validationStart - decimationMs - printPlanarMs,
    encodingStart = performance.now();
  const a = new Vector3(),
    b = new Vector3(),
    c = new Vector3();
  for (let f = 0; f < report.triangles; f++) {
    if (f % 1024 === 0) await work.pause("Encoding binary STL", f, report.triangles);
    a.fromArray(finalPositions, f * 9);
    b.fromArray(finalPositions, f * 9 + 3);
    c.fromArray(finalPositions, f * 9 + 6);
    b.sub(a).cross(c.sub(a)).normalize();
    for (let k = 0; k < 3; k++) view.setFloat32(84 + f * 50 + k * 4, b.getComponent(k), true);
    for (let k = 0; k < 9; k++)
      view.setFloat32(96 + f * 50 + k * 4, finalPositions[f * 9 + k], true);
  }
  work.check();
  return {
    data,
    timings: {
      optimiserMs,
      printPlanarMs,
      validationMs,
      ...(curvedReduction ? { decimationMs } : {}),
      encodingMs: performance.now() - encodingStart,
    },
    report,
    stats,
    milliseconds: performance.now() - start,
    estimatedBytes: Math.max(admission.estimatedBytes, admission.meshBytes + curvedWorkspace),
    geometryBytes: finalPositions.byteLength,
    backend: "cooperative",
  };
}
