import { BufferAttribute, BufferGeometry, type Color } from "three";
import {
  type AdaptiveRecord,
  captureDetailEdits,
  detailLayout,
  interpolate,
  recordBytes,
} from "./adaptive-record";
import { AdaptiveSurface, type Part } from "./adaptive-surface";
import { extractTransition, outside, padded, scaled } from "./adaptive-transition";
import { DENSE_GROWTH_LIMITS } from "./dense-growth";
import { SculptHistory } from "./history";
import type { IndependentLayers, LayerRuntime } from "./independent-layers";
import { meshCornerCount } from "./mesh";
import { extractRegion } from "./mesh-extraction";
import { paintColours } from "./paint-surface";
import { MAX_PROJECT_TRIANGLES, MAX_PROJECT_VOXELS } from "./project-format";
import { sculptMask } from "./sculpt-mask";
import { sculptPaint } from "./sculpt-paint";
import type { Bounds, Point3 } from "./sdf";
import { SDF_PAGE_MEMORY, SparseSDFVolume } from "./sparse-sdf";
import type { Vec3 } from "./transform";

type Brush = "add" | "subtract" | "smooth";
const memoryError =
  "Local detail exceeds the working memory budget. Try a smaller box or lower detail.";
const triangleError =
  "Local detail exceeds the project triangle limit. Try a smaller box or lower detail.";
const block = 16;
// The file and the fingerprint are hashed sequentially. The latter uses
// at most two copies of 39³ samples × six Float32 channels plus the header.
export const detailTransferBytes = (length: number) => length + Math.max(length, 3 * 1024 ** 2);
const limitFor = (editor: IndependentLayers) =>
  Math.min(
    DENSE_GROWTH_LIMITS.maxTransientBytes,
    editor.growthLimits.maxTransientBytes ?? Infinity,
  );
const nextSlice = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

// Borrow only complete vertex colours. The normal frame budget can leave
// some chunks partially painted, including one outstanding second pass.
export async function prepareDetailPaint(
  editor: IndependentLayers,
  signal?: AbortSignal,
  pause = nextSlice,
) {
  signal?.throwIfAborted();
  const { surface, paintSurface, volume, material, mesher } = editor.active;
  if (sculptPaint(volume).empty && !material.vertexColors) return;
  let missing = 0;
  for (const { geometry } of mesher.snapshotUpdates())
    if (!geometry.hasAttribute("color")) missing += geometry.getAttribute("position").count * 12;
  if (editor.trackedBytes + editor.composite.trackedBytes + missing > limitFor(editor))
    throw Error(memoryError);
  for (;;) {
    paintSurface.update(surface.group, volume, material, performance.now() + 8, surface.revision);
    if (!paintSurface.refreshPending) return;
    await pause();
    signal?.throwIfAborted();
  }
}

// Distinct double-precision intersections can round to one GPU position.
// Omit only primitives with a repeated rendered endpoint. Keep every other
// triangle in its original order and do not change any field samples.
function stripCollapsed(p: Float32Array, indices: number[]) {
  const same = (a: number, b: number) =>
    p[a] === p[b] && p[a + 1] === p[b + 1] && p[a + 2] === p[b + 2];
  let write = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const a = 3 * indices[i],
      b = 3 * indices[i + 1],
      c = 3 * indices[i + 2];
    if (same(a, b) || same(b, c) || same(c, a)) continue;
    if (write !== i) {
      indices[write] = indices[i];
      indices[write + 1] = indices[i + 1];
      indices[write + 2] = indices[i + 2];
    }
    write += 3;
  }
  indices.length = write;
}

const contains = (b: Bounds, x: number, y: number, z: number) =>
  x >= b.min[0] &&
  x <= b.max[0] &&
  y >= b.min[1] &&
  y <= b.max[1] &&
  z >= b.min[2] &&
  z <= b.max[2];

function* blocks(b: Bounds, step: number): Generator<Bounds> {
  for (let z = b.min[2]; z < b.max[2]; z += step)
    for (let y = b.min[1]; y < b.max[1]; y += step)
      for (let x = b.min[0]; x < b.max[0]; x += step) {
        const min: Vec3 = [x, y, z];
        yield { min, max: min.map((n, a) => Math.min(n + step, b.max[a])) as Vec3 };
      }
}

function size(g?: BufferGeometry) {
  if (!g) return 0;
  let bytes = g.index?.array.byteLength ?? 0;
  for (const name in g.attributes) bytes += g.attributes[name].array.byteLength;
  return bytes;
}

const triangles = (g?: BufferGeometry) => (g ? meshCornerCount(g) / 3 : 0);

/** Keep global lattice coordinates, allocating only the box and its central-
 * difference halo. Protect the read-only halo before brush publication. */
class DetailVolume extends SparseSDFVolume {
  box!: Bounds;
  protected override reserveWrites(bounds: Bounds, values?: Float32Array) {
    if (!values) throw Error("A detail brush must stage its samples.");
    const { min, max } = bounds;
    let at = 0;
    for (let z = min[2]; z <= max[2]; z++)
      for (let y = min[1]; y <= max[1]; y++)
        for (let x = min[0]; x <= max[0]; x++, at++)
          if (!contains(this.box, x, y, z)) values[at] = this.readSample(x, y, z);
    super.reserveWrites(bounds, values);
  }
}

export function detailBox(source: SparseSDFVolume, point: Point3, width: number): Bounds {
  const min = [point.x, point.y, point.z].map((v, a) =>
    Math.max(
      1,
      Math.min(
        source.dimensions[a] - 2 - width,
        Math.round((v - source.coordinate(0, a)) / source.step - width / 2),
      ),
    ),
  ) as Vec3;
  return { min, max: min.map((v) => v + width) as Vec3 };
}

/** A modelling lease keeps the borrowed exterior chunks immutable.
 * Attach to publish fine samples to the project at stroke boundaries. */
export class AdaptiveDetail {
  readonly fine: DetailVolume;
  readonly history: SculptHistory;
  readonly parts: Part[] = [];
  readonly inner: Bounds;
  readonly limit: number;
  readonly sourceBytes: number;
  readonly pageBudget: number;
  readonly outer: Bounds;
  readonly fieldAllowance: number;
  private readonly scratch = new Float32Array((block + 5) ** 3);
  // One bounded extraction at a time. Reserve space for temporary JS edge
  // tables, coordinate and index arrays in addition to the output buffers.
  private readonly extractionAllowance = 12 * 1024 ** 2;
  // Trilinear subdivision creates constant slopes between parent samples.
  // Shade the unchanged surface with the parent's smooth gradient. Add only
  // the fine gradient of displacement, using the same normal on both joins.
  private readonly tags = new Uint32Array(8192);
  private readonly deltas = new Float64Array(this.tags.length);
  private readonly changed: Bounds = {
    min: [Infinity, Infinity, Infinity],
    max: [-Infinity, -Infinity, -Infinity],
  };
  private include(x: number, y: number, z: number) {
    const { min, max } = this.changed;
    for (let a = 0; a < 3; a++) {
      const value = a === 0 ? x : a === 1 ? y : z;
      min[a] = Math.min(min[a], this.fine.coordinate(value - 2, a));
      max[a] = Math.max(max[a], this.fine.coordinate(value + 2, a));
    }
  }
  private readonly parentRead: ReturnType<SparseSDFVolume["prepareSampleReader"]>;
  private readonly normal = (position: readonly number[]): Vec3 => {
    const point = position.map(Math.fround);
    const { source, fine, factor } = this;
    const n = source.normalAt(point);
    if (!contains(this.changed, point[0], point[1], point[2])) return n;
    let edited = false;
    const result = fine.normalAt(point, (x, y, z) => {
      // Bounded direct-mapped cache. Only cache the delta, never the
      // vertex-dependent tangent plane whose slope is the parent normal.
      const key = fine.index(x, y, z) + 1,
        slot = key & (this.tags.length - 1);
      if (this.tags[slot] !== key) {
        this.tags[slot] = key;
        this.deltas[slot] =
          fine.readSample(x, y, z) -
          Math.fround(interpolate(this.parentRead, x / factor, y / factor, z / factor));
      }
      const delta = this.deltas[slot];
      if (delta !== 0) edited = true;
      return fine.step * (n[0] * x + n[1] * y + n[2] * z) + delta;
    });
    return edited ? result : n;
  };
  private readonly original = new Map<Part, BufferGeometry | undefined>();
  private rollbackBytes = 0;
  private bytes = 0;
  private metadata = 0;
  private count = 0;
  private disposed = false;
  private readonly otherTriangles: number;
  private readonly base: Color;
  peak = 0;
  transferPeak = 0;
  private transferAllowance = 0;
  // A successful edit must leave space to serialize and reopen its samples.
  private checkTransfer(staging = 0) {
    const estimate = this.reservedBytes + staging + this.transferAllowance;
    if (estimate > this.limit) throw Error(memoryError);
    this.transferPeak = Math.max(this.transferPeak, estimate);
  }
  private constructor(
    private readonly editor: IndependentLayers,
    private readonly owner: symbol,
    readonly source: SparseSDFVolume,
    readonly box: Bounds,
    readonly factor: number,
    private readonly runtime: LayerRuntime = editor.active,
    private readonly previewOnly = false,
    private readonly admitPreview?: (peak: number) => void,
  ) {
    const origin = source.latticeMin;
    const layout = detailLayout(source, box, factor, source.pageLimit);
    let samples = layout.samples;
    for (const layer of editor.project.layerStack.layers) {
      if (layer !== runtime.layer && layer.adaptive && layer.volume instanceof SparseSDFVolume)
        samples += detailLayout(layer.volume, layer.adaptive.box, layer.adaptive.factor).samples;
    }
    if (samples > MAX_PROJECT_VOXELS)
      throw Error("Aggregate local detail sample budget exceeded. Choose a smaller box.");
    this.limit = limitFor(editor);
    const stats = previewOnly ? undefined : editor.sparseDiagnostics();
    this.sourceBytes = (stats?.trackedBytes ?? editor.trackedBytes) + editor.composite.trackedBytes;
    this.otherTriangles = stats
      ? stats.publishedTriangles - runtime.triangles - (runtime.layer.adaptive?.extraTriangles ?? 0)
      : editor.project.layerStack.layers.reduce(
          (n, l) =>
            n +
            (l === runtime.layer
              ? 0
              : editor.runtime(l.id).triangles + (l.adaptive?.extraTriangles ?? 0)),
          0,
        );
    this.base = runtime.paintSurface.base.clone();
    this.outer = padded(box, 1);
    this.inner = layout.inner;
    this.pageBudget = layout.pages;
    this.fieldAllowance = this.pageBudget * SDF_PAGE_MEMORY;
    this.fine = new DetailVolume(
      (source.resolution - 1) * factor + 1,
      source.extent,
      this.pageBudget,
      {
        latticeMin: origin.map((n) => n * factor) as Vec3,
        dimensions: layout.dimensions,
      },
    );
    this.fine.box = this.inner;
    this.parentRead = source.prepareSampleReader();
    this.history = new SculptHistory(this.fine);
    this.fine.pageHistory = this.history;
    this.check(this.extractionAllowance);
  }
  private view?: AdaptiveSurface;
  private attached = false;
  private initial?: AdaptiveRecord;
  private dirty?: Bounds;
  private pendingRecordBytes = 0;
  private get extraRecordBytes() {
    const current = this.editor.active.layer.adaptive;
    return (
      this.pendingRecordBytes +
      (this.attached && current !== this.initial ? recordBytes(current) : 0)
    );
  }
  // Explicit attachment keeps benchmarks and isolated comparisons detached.
  attach(imported = false) {
    this.ready();
    const layer = this.editor.active.layer;
    if (this.attached || this.history.active || (imported && layer.adaptive))
      throw Error("Finish the current local edit first.");
    this.initial = layer.adaptive;
    this.editor.beginLocalDetail(
      this.owner,
      () => this.reservedBytes - this.sourceBytes - this.extraRecordBytes,
      () => !this.history.active && !this.disposed,
    );
    this.attached = true;
    if (imported) this.publish(this.stage(this.inner));
    this.view = AdaptiveSurface.install(this.runtime, this.parts, this.factor, this.count, true);
    return this;
  }
  private stage(dirty: Bounds) {
    const record = captureDetailEdits(
      this.source,
      this.fine,
      this.box,
      this.factor,
      dirty,
      this.editor.active.layer.adaptive,
      (bytes) => {
        // Both records and the staging mesh coexist until publication.
        this.check(bytes);
        this.checkTransfer(bytes);
        this.pendingRecordBytes = bytes;
      },
    );
    return record;
  }
  private publish(record: AdaptiveRecord | undefined) {
    if (record) record.extraTriangles = Math.max(0, this.count - this.editor.active.triangles);
    this.editor.publishLocalDetail(this.owner, record);
    if (this.view) this.view.record = record;
    this.pendingRecordBytes = 0;
  }
  private touch(dirty: Bounds) {
    if (!this.dirty) this.dirty = structuredClone(dirty);
    else
      for (let a = 0; a < 3; a++) {
        this.dirty.min[a] = Math.min(this.dirty.min[a], dirty.min[a]);
        this.dirty.max[a] = Math.max(this.dirty.max[a], dirty.max[a]);
      }
  }
  get triangles() {
    return this.count;
  }
  get geometryBytes() {
    return this.bytes;
  }
  get reservedBytes() {
    return (
      this.sourceBytes +
      this.extraRecordBytes +
      this.fieldAllowance +
      sculptMask(this.fine).memoryBytes +
      this.fine.scratchBytes +
      this.scratch.byteLength +
      this.tags.byteLength +
      this.deltas.byteLength +
      this.bytes +
      this.rollbackBytes +
      this.metadata +
      this.history.memoryBytes +
      this.history.pendingMemoryEstimate
    );
  }
  private check(extra = 0) {
    const peak = this.reservedBytes + extra;
    if (!Number.isFinite(peak) || peak > this.limit) throw Error(memoryError);
    if (this.admitPreview && peak > this.peak) this.admitPreview(peak);
    this.peak = Math.max(this.peak, peak);
  }
  // Display-only reconstruction is independent of selection and locks. The
  // staged reader drives the same generator in slices as a live brush build.
  static *restore(
    editor: IndependentLayers,
    runtime: LayerRuntime,
    admit?: (peak: number) => void,
  ) {
    const d = runtime.layer.adaptive;
    if (!d) {
      runtime.adaptiveSurface?.release();
      return;
    }
    if (runtime.adaptiveSurface?.record === d) return;
    if (!(runtime.volume instanceof SparseSDFVolume) || runtime.mesher.pendingChunks)
      throw Error("Wait for the source mesh before restoring local detail.");
    const p = new AdaptiveDetail(
      editor,
      Symbol(),
      runtime.volume,
      d.box,
      d.factor,
      runtime,
      true,
      admit,
    );
    try {
      yield* p.assemble();
      if (runtime.layer.adaptive !== d || runtime.volume !== p.source)
        throw Error("Local detail source changed.");
      AdaptiveSurface.install(runtime, p.parts, p.factor, p.count, false);
      p.parts.length = 0;
    } finally {
      for (const part of p.parts) if (part.kind !== "source") part.geometry?.dispose();
    }
  }
  static restoreNow(editor: IndependentLayers, runtime: LayerRuntime) {
    const work = this.restore(editor, runtime);
    while (!work.next().done) {
      /* synchronous editor creation and history */
    }
  }
  static async create(
    editor: IndependentLayers,
    box: Bounds,
    factor: number,
    options: { signal?: AbortSignal; values?: Float32Array; pause?: () => Promise<void> } = {},
  ) {
    const { layer, volume } = editor.active;
    if (
      !(volume instanceof SparseSDFVolume) ||
      layer.primitive ||
      layer.procedural ||
      layer.assemblyPart ||
      layer.detail ||
      editor.project.layerStack.layers.some((l) => l.detail?.hostId === layer.id) ||
      layer.array ||
      layer.operation !== "union" ||
      layer.booleanModifiers?.length ||
      editor.selectedGroupId ||
      !layer.visible
    )
      throw Error("Select an editable, visible sparse clay layer.");
    layer.assertEditable(true);
    if (
      layer.adaptive &&
      (options.values ||
        layer.adaptive.factor !== factor ||
        box.min.some(
          (v, a) => v !== layer.adaptive?.box.min[a] || box.max[a] !== layer.adaptive?.box.max[a],
        ))
    )
      throw Error("Open the existing local detail first.");
    const owner = editor.acquireModellingLease();
    let patch: AdaptiveDetail | undefined;
    try {
      await prepareDetailPaint(editor, options.signal, options.pause);
      patch = new AdaptiveDetail(editor, owner, volume, structuredClone(box), factor);
      await patch.build(options.signal, options.values, options.pause);
      return patch;
    } catch (error) {
      if (patch) patch.dispose();
      else editor.releaseModellingLease(owner);
      throw error;
    }
  }
  private async build(
    signal?: AbortSignal,
    values?: Float32Array,
    pause: () => Promise<void> = () => new Promise((resolve) => setTimeout(resolve, 0)),
  ) {
    let deadline = performance.now() + 8;
    for (const _ of this.assemble(values)) {
      signal?.throwIfAborted();
      if (performance.now() >= deadline) {
        await pause();
        signal?.throwIfAborted();
        deadline = performance.now() + 8;
      }
    }
    signal?.throwIfAborted();
  }
  private *assemble(values?: Float32Array) {
    const { source, fine, inner, factor } = this,
      input = sculptMask(source),
      mask = sculptMask(fine);
    const sampleMask = (x: number, y: number, z: number) => input.read(source.index(x, y, z));
    const halo = padded(inner, 2),
      read = source.prepareSampleReader();
    const count = inner.min.reduce((n, x, a) => n * (inner.max[a] - x + 1), 1);
    if (values && values.length !== count) throw Error("Local detail sample count mismatch.");
    const length = count * 4 + 96;
    // A native record can be reconstructed without a second dense file.
    // Preserve the larger admission envelope for legacy transfers.
    this.transferAllowance =
      this.runtime.layer.adaptive && !values
        ? this.extractionAllowance
        : Math.max(detailTransferBytes(length), this.extractionAllowance + length);
    this.checkTransfer();
    const payload = values ? length : 0;
    this.check(payload + this.extractionAllowance);
    const admit = (bytes: number) => this.check(bytes + payload + this.extractionAllowance);
    const words = this.runtime.layer.adaptive?.words;
    const overrides = words && new Float32Array(words.buffer, words.byteOffset, words.length);
    let edit = 0,
      cursor = 0;
    const hasMask = !this.previewOnly && !input.empty;
    for (let z = halo.min[2]; z <= halo.max[2]; z++) {
      yield;
      for (let y = halo.min[1]; y <= halo.max[1]; y++)
        for (let x = halo.min[0]; x <= halo.max[0]; x++) {
          const baseline = interpolate(read, x / factor, y / factor, z / factor);
          let value = values && contains(inner, x, y, z) ? values[cursor++] : baseline;
          if (overrides && words?.[edit] === fine.index(x, y, z)) {
            value = overrides[edit + 1];
            edit += 2;
          }
          if ((values || words) && Math.fround(value) !== Math.fround(baseline))
            this.include(x, y, z);
          if (!Number.isFinite(value) || Math.abs(value) > source.defaultValue)
            throw Error("Invalid detail sample.");
          const id = fine.index(x, y, z);
          if (value !== fine.defaultValue) fine.writeVoxel(id, value);
          if (hasMask)
            mask.write(id, interpolate(sampleMask, x / factor, y / factor, z / factor), admit);
        }
    }
    if (words && edit !== words.length) throw Error("Invalid local detail edit index.");
    // Only re-extract coarse chunks intersecting the replacement box.
    const add = (part: Part) => {
      this.metadata += 512;
      this.check(payload + this.extractionAllowance);
      if (part.kind !== "source") {
        part.geometry = this.extract(part, payload);
        this.bytes += size(part.geometry);
      }
      this.parts.push(part);
      this.count += triangles(part.geometry);
      if (this.count + this.otherTriangles > MAX_PROJECT_TRIANGLES) throw Error(triangleError);
    };
    for (const { bounds, geometry } of this.runtime.mesher.snapshotUpdates()) {
      if (!meshCornerCount(geometry)) continue;
      for (const cells of outside(bounds, this.outer)) {
        if (cells === bounds) add({ cells, geometry, kind: "source" });
        else add({ cells, kind: "coarse" });
      }
      yield;
    }
    for (const slab of outside(this.outer, this.box))
      for (const cells of blocks(slab, block / factor)) {
        add({ kind: "transition", cells });
        yield;
      }
    for (const cells of blocks(inner, block)) {
      add({ kind: "fine", cells });
      yield;
    }
    this.checkTransfer();
  }
  private extract(p: Part, staging: number) {
    this.check(this.extractionAllowance + staging);
    const region =
      p.kind === "transition"
        ? extractTransition(this.source, this.fine, this.inner, this.factor, p.cells, this.normal)
        : extractRegion(
            p.kind === "coarse" ? this.source : this.fine,
            p.cells,
            this.scratch,
            true,
            undefined,
            false,
            undefined,
            p.kind === "fine"
              ? { zeroTolerance: this.source.step * Number.EPSILON * 32, normalAt: this.normal }
              : undefined,
          );
    const { positions, normals, indices } = region;
    if (!indices?.length) return undefined;
    const paint = this.runtime.material.vertexColors || !sculptPaint(this.source).empty;
    const mask = !sculptMask(this.source).empty;
    const Index = positions.length / 3 > 65535 ? Uint32Array : Uint16Array;
    this.check(
      staging +
        this.extractionAllowance +
        positions.length * ((paint ? 12 : 8) + (mask ? 4 / 3 : 0)) +
        indices.length * Index.BYTES_PER_ELEMENT,
    );
    const coordinates = Float32Array.from(positions);
    stripCollapsed(coordinates, indices);
    if (!indices.length) return undefined;
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(coordinates, 3));
    g.setAttribute("normal", new BufferAttribute(Float32Array.from(normals), 3));
    g.setIndex(new BufferAttribute(new Index(indices), 1));
    // Paint stays on the authoritative continuous parent channels. Sampling
    // identical Float32 coordinates on either side keeps colour continuous.
    if (paint)
      g.setAttribute("color", new BufferAttribute(paintColours(g, this.source, this.base), 3));
    // Reserve the overlay before publication, so a later tint update cannot
    // grow the live mesh past the edit admission estimate.
    if (mask)
      g.setAttribute(
        "sculptMaskWeight",
        new BufferAttribute(new Float32Array(positions.length / 3), 1),
      );
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
  private update(dirty: Bounds) {
    this.include(...dirty.min);
    this.include(...dirty.max);
    this.tags.fill(0);
    const changed = padded(dirty, 2);
    const replacements = new Map<Part, BufferGeometry | undefined>();
    let staged = 0,
      total = this.count;
    try {
      for (const part of this.parts) {
        if (part.kind !== "fine" && part.kind !== "transition") continue;
        const b = part.kind === "fine" ? part.cells : scaled(part.cells, this.factor);
        if (b.min.some((n, a) => n > changed.max[a] || b.max[a] < changed.min[a])) continue;
        const g = this.extract(part, staged);
        replacements.set(part, g);
        total += triangles(g) - triangles(part.geometry);
        staged += size(g);
      }
      if (total + this.otherTriangles > MAX_PROJECT_TRIANGLES) throw Error(triangleError);
      this.checkTransfer(staged);
    } catch (error) {
      for (const g of replacements.values()) g?.dispose();
      throw error;
    }
    for (const [part, g] of replacements) {
      if (this.history.active && !this.original.has(part)) {
        this.original.set(part, part.geometry);
        this.rollbackBytes += size(part.geometry);
      } else part.geometry?.dispose();
      this.bytes += size(g) - size(part.geometry);
      part.geometry = g;
    }
    this.count = total;
    this.view?.update(total);
  }
  private ready() {
    if (this.disposed || this.editor.active.volume !== this.source)
      throw Error("Local detail source changed.");
  }
  begin() {
    this.ready();
    if (this.attached) this.editor.interruptBackground();
    this.dirty = undefined;
    this.history.begin();
  }
  dab(point: Point3, radius: number, mode: Brush, amount: number, start = point) {
    this.ready();
    if (!this.history.active) throw Error("Start a detail stroke first.");
    const { fine, history, inner } = this;
    try {
      if (
        !["add", "subtract", "smooth"].includes(mode) ||
        !Number.isFinite(radius) ||
        radius <= 0 ||
        radius > (Math.min(...inner.min.map((n, a) => inner.max[a] - n)) * fine.step) / 2 ||
        !Number.isFinite(amount) ||
        amount <= 0 ||
        [point, start].some((p) =>
          [p.x, p.y, p.z].some(
            (v, a) =>
              !Number.isFinite(v) ||
              v < fine.coordinate(inner.min[a], a) - fine.step * 1e-4 ||
              v > fine.coordinate(inner.max[a], a) + fine.step * 1e-4,
          ),
        )
      )
        throw Error("Keep the stroke inside the detail box and reduce the brush size.");
      fine.admitAllocation = (bytes) => this.check(bytes);
      const record = Object.assign(
        (id: number, before: number, after: number) => history.record(id, before, after),
        {
          hasPendingSample: (id: number) => history.hasPendingSample(id),
          reservePendingSamples: (extra: number) => {
            history.pendingBudgetBytes =
              this.limit - this.reservedBytes + history.pendingMemoryEstimate;
            history.reservePendingSamples(extra);
            this.check();
          },
        },
      );
      const dirty = fine.brush(point, radius, mode, amount, record, 0.6, false, 1, start);
      if (dirty) {
        this.update(dirty);
        if (this.attached) this.touch(dirty);
      }
      return !!dirty;
    } catch (error) {
      this.cancel();
      throw error;
    } finally {
      fine.admitAllocation = undefined;
    }
  }
  commit() {
    this.ready();
    let changed: boolean;
    try {
      const record = this.attached && this.dirty ? this.stage(this.dirty) : undefined;
      changed = this.history.commit();
      if (this.attached && changed) this.publish(record);
      this.pendingRecordBytes = 0;
    } catch (error) {
      this.cancel();
      throw error;
    }
    for (const g of this.original.values()) g?.dispose();
    this.original.clear();
    this.rollbackBytes = 0;
    return changed;
  }
  cancel() {
    this.pendingRecordBytes = 0;
    if (!this.history.active) return;
    this.history.cancel();
    for (const [part, g] of this.original) {
      this.bytes += size(g) - size(part.geometry);
      this.count += triangles(g) - triangles(part.geometry);
      part.geometry?.dispose();
      part.geometry = g;
    }
    this.view?.update(this.count);
    this.original.clear();
    this.rollbackBytes = 0;
  }
  undo(redo = false) {
    this.ready();
    if (this.attached) this.editor.interruptBackground();
    const dirty = redo ? this.history.redo() : this.history.undo();
    if (!dirty) return false;
    try {
      const record = this.attached ? this.stage(dirty) : undefined;
      this.update(dirty);
      if (this.attached) this.publish(record);
    } catch (error) {
      this.pendingRecordBytes = 0;
      if (redo) this.history.undo();
      else this.history.redo();
      throw error;
    }
    return true;
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.cancel();
    if (this.view) {
      if (this.runtime.layer.adaptive) this.view.editing = false;
      else this.view.release();
    } else for (const p of this.parts) if (p.kind !== "source") p.geometry?.dispose();
    this.parts.length = 0;
    if (this.attached) this.editor.endLocalDetail(this.owner);
    this.editor.releaseModellingLease(this.owner);
  }
}
