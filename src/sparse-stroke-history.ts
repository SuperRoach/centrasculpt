import type { Bounds } from "./sdf";
import { type SparseSDFVolume, sparsePageCoordinates, sparsePageId } from "./sparse-sdf";

// A page has 512 original values and 512 replacements. NaN marks untouched
// samples (SDF samples are finite). Charge extra for map entries and headers.
const pageBytes = 1024 * 4 + 384;
const limitMessage =
  "Edit history memory safety limit reached. The unfinished edit must be cancelled.";

/** A single sparse brush transaction. Absolute addresses survive signed
 * expansion. No page in this scratch store is shared with the live field. */
export class SparseStrokeHistory {
  private pages = new Map<number, Float32Array>();
  private required = new Set<number>();
  private width = 0;
  private plane = 0;
  private origin!: Bounds["min"];
  private offset = 0;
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
    this.plane = nx * ny;
    this.origin = volume.latticeMin;
    this.rowEnd = 0;
  }
  private locate(index: number) {
    // Both brush passes walk X first. Reuse the history page only up to the
    // next page edge or lattice row, whichever comes first on a clipped grid.
    if (index >= this.rowStart && index < this.rowEnd) {
      this.offset = this.rowOffset + (index - this.rowStart);
      return this.rowPage;
    }
    const z = Math.floor(index / this.plane),
      row = index - z * this.plane,
      y = Math.floor(row / this.width),
      x = row - y * this.width,
      i = x + this.origin[0],
      j = y + this.origin[1],
      k = z + this.origin[2],
      key = sparsePageId(i >> 3, j >> 3, k >> 3);
    this.rowStart = index;
    this.rowEnd = index + Math.min(8 - (i & 7), this.width - x);
    this.offset = (i & 7) + 8 * (j & 7) + 64 * (k & 7);
    this.rowOffset = this.offset;
    this.rowPage = this.pages.get(key);
    if (!this.rowPage) this.required.add(key);
    return this.rowPage;
  }
  // The brush visits each changed sample once in its read-only pass, then
  // reserves the entire dab before either SDF pages or values can change.
  probe(index: number) {
    const page = this.locate(index);
    return !!page && !Number.isNaN(page[this.offset]);
  }
  get bytes() {
    // Include room to compact the stroke at release, even for isolated edits.
    return this.pages.size * pageBytes + this.reserved * 12;
  }
  reserve(additional: number, budget: number) {
    // Forget a cached miss on both success and refusal. A retry must
    // request the missing page again after the required set is cleared.
    this.rowEnd = 0;
    const count = this.samples + additional;
    if ((this.pages.size + this.required.size) * pageBytes + count * 12 > budget) {
      this.required.clear();
      throw new Error(limitMessage);
    }
    this.reserved = count;
    for (const key of this.required) this.pages.set(key, new Float32Array(1024).fill(NaN));
    this.required.clear();
  }
  record(index: number, before: number, after: number, budget: number) {
    let page = this.locate(index);
    const at = this.offset;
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
  forEach(
    visit: (index: number, before: number, after: number, x: number, y: number, z: number) => void,
    faces?: (number | undefined)[][],
  ) {
    const [ox, oy, oz] = this.origin;
    for (const [key, page] of this.pages) {
      const coords = sparsePageCoordinates(key);
      if (faces && !coords.some((p, a) => faces[a].includes(p))) continue;
      const [px, py, pz] = coords;
      for (let i = 0; i < 512; i++) {
        const before = page[i],
          after = page[512 + i];
        if (Number.isNaN(before) || Object.is(before, after)) continue;
        const x = px * 8 - ox + (i & 7),
          y = py * 8 - oy + ((i >> 3) & 7),
          z = pz * 8 - oz + (i >> 6);
        visit(x + y * this.width + z * this.plane, before, after, x, y, z);
      }
    }
  }
  compact() {
    let count = 0,
      runs = 0,
      last = -2;
    const bounds: Bounds = { min: [Infinity, Infinity, Infinity], max: [0, 0, 0] };
    this.forEach((index, _before, _after, x, y, z) => {
      if (index !== last + 1 || x === 0) runs++;
      last = index;
      count++;
      bounds.min[0] = Math.min(bounds.min[0], x);
      bounds.min[1] = Math.min(bounds.min[1], y);
      bounds.min[2] = Math.min(bounds.min[2], z);
      bounds.max[0] = Math.max(bounds.max[0], x);
      bounds.max[1] = Math.max(bounds.max[1], y);
      bounds.max[2] = Math.max(bounds.max[2], z);
    });
    if (!count) return;
    // Never join rows. A later expansion can translate each run start once.
    const ends = 2 * runs < count ? new Uint32Array(runs) : undefined,
      indices = new Uint32Array(ends ? runs : count),
      before = new Float32Array(count),
      after = new Float32Array(count);
    let i = 0,
      run = -1;
    last = -2;
    this.forEach((index, a, b, x) => {
      if (ends) {
        if (index !== last + 1 || x === 0) indices[++run] = index;
        ends[run] = i + 1;
        last = index;
      } else indices[i] = index;
      before[i] = a;
      after[i++] = b;
    });
    return { indices, ends, before, after, bounds };
  }
}
