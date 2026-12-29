import type { Bounds } from "./sdf";
import { MAX_SPARSE_AXIS, type SparseSDFVolume } from "./sparse-sdf";

// The open stroke sees only valid volume samples. Pack the entire signed
// lattice range into small integer keys, independent of subsequent growth.
const bias = Math.ceil(MAX_SPARSE_AXIS / 8);
const stride = 2 * bias;

// A page has 512 original values and 512 replacements. NaN marks untouched
// samples (SDF samples are finite). Charge extra for map entries and headers.
const pageStorageBytes = 1024 * Float32Array.BYTES_PER_ELEMENT;
const pageBytes = pageStorageBytes + 384;
const limitMessage =
  "Edit history memory safety limit reached. The unfinished edit must be cancelled.";

/** A single sparse brush transaction. Absolute addresses survive signed
 * expansion. No page in this scratch store is shared with the live field. */
export class SparseStrokeHistory {
  private pages = new Map<number, Float32Array>();
  private required = new Set<number>();
  private width = 0;
  private plane = 0;
  private height = 0;
  private origin!: Bounds["min"];
  private bulkRowStart = 0;
  private bulkRowEnd = 0;
  private bulkRowKey = 0;
  private rowStart = 0;
  private rowEnd = 0;
  private rowOffset = 0;
  private rowPage?: Float32Array;
  private samples = 0;
  private reserved = 0;
  constructor(volume: SparseSDFVolume) {
    this.bind(volume);
  }
  bind(volume: SparseSDFVolume) {
    const [nx, ny] = volume.dimensions;
    this.width = nx;
    this.height = ny;
    this.plane = nx * ny;
    this.origin = volume.latticeMin;
    this.bulkRowEnd = 0;
    this.rowEnd = 0;
  }
  private locate(index: number) {
    const z = Math.floor(index / this.plane),
      row = index - z * this.plane,
      y = Math.floor(row / this.width),
      x = row - y * this.width,
      i = x + this.origin[0],
      j = y + this.origin[1],
      k = z + this.origin[2],
      key = (i >> 3) + bias + stride * ((j >> 3) + bias + stride * ((k >> 3) + bias));
    // Within one clipped X row the difference between the history offset
    // and the volume index is constant. Neither pass needs to update it.
    this.rowStart = index;
    this.rowEnd = index + Math.min(8 - (i & 7), this.width - x);
    this.rowOffset = (i & 7) + 8 * (j & 7) + 64 * (k & 7) - index;
    this.rowPage = this.pages.get(key);
    if (!this.rowPage) this.required.add(key);
    return this.rowPage;
  }
  // The brush visits each changed sample once in its read-only pass, then
  // reserves the entire dab before either SDF pages or values can change.
  probe(index: number) {
    const page = index >= this.rowStart && index < this.rowEnd ? this.rowPage : this.locate(index);
    return !!page && !Number.isNaN(page[index + this.rowOffset]);
  }
  /** Count novel samples and collect missing pages in exactly the order
   * of the scalar reservation pass. Infinity marks unchanged samples. */
  probeClay({ min, max }: Bounds, scratch: Float32Array): number {
    const [ox, oy, oz] = this.origin,
      [x0, y0, z0] = min,
      [x1, y1, z1] = max;
    const width = x1 - x0 + 1,
      fresh = this.pages.size === 0;
    const probeRow = (y: number, z: number, at: number) => {
      let additional = 0;
      const row = bias + stride * (((y + oy) >> 3) + bias + stride * (((z + oz) >> 3) + bias));
      const offset = 8 * ((y + oy) & 7) + 64 * ((z + oz) & 7);
      // Within one lattice row the offset from scratch to signed X is
      // constant. Skip unchanged spans before looking up a history page.
      const xOffset = x0 + ox - at,
        stop = at + width;
      while (at < stop) {
        while (at < stop && scratch[at] === Infinity) at++;
        if (at === stop) break;
        const i = xOffset + at,
          key = row + (i >> 3),
          end = Math.min(stop, at + 8 - (i & 7));
        const page = fresh ? undefined : this.pages.get(key);
        if (!page) {
          this.required.add(key);
          additional++;
          at++;
          for (; at < end; at++) additional += Number(scratch[at] !== Infinity);
        } else {
          for (let p = offset + (i & 7); at < end; at++, p++)
            if (scratch[at] !== Infinity && Number.isNaN(page[p])) additional++;
        }
      }
      return additional;
    };
    let at = 0,
      additional = 0;
    for (let z = z0; z <= z1; z++)
      for (let y = y0; y <= y1; y++) {
        additional += probeRow(y, z, at);
        at += width;
      }
    return additional;
  }
  /** A reserved X span, confined to one page. The field stays unchanged
   * until the original values have been captured for the complete span. */
  recordClayRow(
    index: number,
    page: Float32Array,
    offset: number,
    scratch: Float32Array,
    at: number,
    count: number,
    invalidate: ((index: number, before: number, after: number) => void) & {
      clayMesh?: { span: (index: number, signChanged: boolean) => number; tolerance: number };
    },
  ): number {
    // Consecutive page spans share a Y/Z address. The scalar cache in
    // locate() covers only one page and remains independent of this row.
    if (index < this.bulkRowStart || index >= this.bulkRowEnd) {
      const row = Math.floor(index / this.width),
        y = row % this.height,
        z = Math.floor(row / this.height),
        j = y + this.origin[1],
        k = z + this.origin[2];
      this.bulkRowStart = row * this.width;
      this.bulkRowEnd = this.bulkRowStart + this.width;
      this.bulkRowKey = bias + stride * ((j >> 3) + bias + stride * ((k >> 3) + bias));
    }
    const history = this.pages.get(
      this.bulkRowKey + ((index - this.bulkRowStart + this.origin[0]) >> 3),
    );
    if (!history) throw new Error("Unreserved sparse history page.");
    const mesh = invalidate.clayMesh;
    let changed = 0;
    let until = 0,
      sign = false;
    for (let i = 0; i < count; i++) {
      const after = scratch[at + i];
      if (after === Infinity) continue;
      const p = offset + i,
        before = page[p];
      if (Number.isNaN(history[p])) {
        history[p] = before;
        this.samples++;
      }
      history[512 + p] = after;
      // Only the editor's mesh listener can skip identical coverage. Keep
      // recording every value, including any changes after holes in the row.
      if (mesh) {
        const flip = before < mesh.tolerance !== after < mesh.tolerance;
        if (i >= until || flip !== sign) {
          until = mesh.span(index + i, flip) - index;
          sign = flip;
        }
      } else invalidate(index + i, before, after);
      changed++;
    }
    return changed;
  }
  get bytes() {
    // Include room to compact the stroke at release, even for isolated edits.
    return this.pages.size * pageBytes + this.reserved * 12;
  }
  reserve(additional: number, budget: number, beforeAllocate?: (bytes: number) => void) {
    // Forget a cached miss on both success and refusal. A retry must
    // request the missing page again after the required set is cleared.
    this.rowEnd = 0;
    const count = this.samples + additional,
      bytes = (this.pages.size + this.required.size) * pageBytes + count * 12;
    if (bytes > budget) {
      this.required.clear();
      throw new Error(limitMessage);
    }
    // Reclaim optional buffers only after admission and before allocating pages.
    beforeAllocate?.(bytes);
    this.reserved = count;
    // Allocate exactly the admitted pages in blocks of at most 256 KiB.
    // The views have disjoint original/replacement halves. No storage
    // survives the stroke or needs to be copied on the next reservation.
    let block: ArrayBuffer | undefined,
      offset = 0,
      remaining = this.required.size;
    for (const key of this.required) {
      if (!block || offset === block.byteLength) {
        block = new ArrayBuffer(Math.min(remaining, 64) * pageStorageBytes);
        offset = 0;
      }
      this.pages.set(key, new Float32Array(block, offset, 1024).fill(NaN, 0, 512));
      offset += pageStorageBytes;
      remaining--;
    }
    this.required.clear();
  }
  record(index: number, before: number, after: number, budget: number) {
    let page = index >= this.rowStart && index < this.rowEnd ? this.rowPage : this.locate(index);
    const at = index + this.rowOffset;
    if (!page || Number.isNaN(page[at])) {
      // Direct history clients need not have used the brush reservation pass.
      if (!page || this.samples >= this.reserved) {
        this.reserve(1, budget);
        page ??= this.locate(index)!;
      }
      page[at] = before;
      this.samples++;
    }
    page[512 + at] = after;
  }
  // The two packing passes and scalar replay must visit the same signed
  // pages in reservation order, even after a lattice expansion.
  private forEachPage(
    visit: (page: Float32Array, x: number, y: number, z: number) => void,
    faces?: (number | undefined)[][],
  ) {
    const [ox, oy, oz] = this.origin;
    for (const [key, page] of this.pages) {
      const x = (key % stride) - bias,
        y = (Math.floor(key / stride) % stride) - bias,
        z = Math.floor(key / (stride * stride)) - bias;
      if (faces && !faces[0].includes(x) && !faces[1].includes(y) && !faces[2].includes(z))
        continue;
      visit(page, x * 8 - ox, y * 8 - oy, z * 8 - oz);
    }
  }
  forEach(
    visit: (index: number, before: number, after: number, x: number, y: number, z: number) => void,
    faces?: (number | undefined)[][],
  ) {
    this.forEachPage((page, px, py, pz) => {
      for (let i = 0; i < 512; i++) {
        const before = page[i],
          after = page[512 + i];
        if (Number.isNaN(before) || Object.is(before, after)) continue;
        const x = px + (i & 7),
          y = py + ((i >> 3) & 7),
          z = pz + (i >> 6);
        visit(x + y * this.width + z * this.plane, before, after, x, y, z);
      }
    }, faces);
  }
  compact() {
    // Count changes in clipped eight-sample rows. Untouched or restored
    // samples contribute neither to the bounds nor to the packed history.
    const { width, plane } = this;
    let count = 0,
      runs = 0,
      last = -2;
    let minX = Infinity,
      minY = Infinity,
      minZ = Infinity,
      maxX = 0,
      maxY = 0,
      maxZ = 0;
    this.forEachPage((page, x, y, z) => {
      for (let p = 0; p < 512; p += 8) {
        let lo = 8,
          hi = -1;
        const iy = y + ((p >> 3) & 7),
          iz = z + (p >> 6),
          base = x + width * iy + plane * iz;
        for (let k = 0; k < 8; k++) {
          const value = page[p + k];
          if (Number.isNaN(value) || Object.is(value, page[512 + p + k])) continue;
          // Adjacent pages may continue a run. Never join across x = 0,
          // since growth can change the distance between lattice rows.
          if (base + k !== last + 1 || x + k === 0) runs++;
          last = base + k;
          count++;
          lo = Math.min(lo, k);
          hi = k;
        }
        if (hi < 0) continue;
        minX = Math.min(minX, x + lo);
        maxX = Math.max(maxX, x + hi);
        minY = Math.min(minY, iy);
        maxY = Math.max(maxY, iy);
        minZ = Math.min(minZ, iz);
        maxZ = Math.max(maxZ, iz);
      }
    });
    if (!count) return;
    const bounds: Bounds = { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] },
      ends = 2 * runs < count ? new Uint32Array(runs) : undefined,
      indices = new Uint32Array(ends ? runs : count),
      before = new Float32Array(count),
      after = new Float32Array(count);
    // Fill the exact-size arrays directly, avoiding per-sample callbacks
    // and keeping the original stroke available if allocation fails.
    let i = 0,
      run = -1;
    last = -2;
    this.forEachPage((page, x, y, z) => {
      for (let p = 0; p < 512; p++) {
        const value = page[p];
        if (Number.isNaN(value) || Object.is(value, page[512 + p])) continue;
        const ix = x + (p & 7),
          index = ix + width * (y + ((p >> 3) & 7)) + plane * (z + (p >> 6));
        if (ends) {
          if (index !== last + 1 || ix === 0) indices[++run] = index;
          ends[run] = i + 1;
          last = index;
        } else indices[i] = index;
        before[i] = value;
        after[i++] = page[512 + p];
      }
    });
    return { indices, ends, before, after, bounds };
  }
}
