// Interpret words as unsigned integers for encoding. The Float32 view restores
// the original bits, including either sign of zero.
const scalar = new Float32Array(1);
const word = new Uint32Array(scalar.buffer);
// One synchronous 8³ encode owns the bounded dictionary workspace at a time.
const paletteWords = new Uint32Array(512);
const slots = new Uint16Array(1024);
const indices = new Uint16Array(512);

export type PackedSdfPageData = {
  base: number;
  bits: number;
  codes: Uint32Array;
  negative: boolean;
  nonPositive: boolean;
  palette?: Float32Array;
};

export class PackedSdfPage {
  private readonly mask: number;
  private constructor(
    private readonly base: number,
    private readonly bits: number,
    private readonly codes: Uint32Array,
    readonly negative: boolean,
    readonly nonPositive: boolean,
    private readonly palette?: Float32Array,
  ) {
    this.mask = 2 ** bits - 1;
  }

  /** Borrowed buffers for an owning worker to transfer to the editor. */
  transferData(): PackedSdfPageData {
    const { base, bits, codes, negative, nonPositive, palette } = this;
    return { base, bits, codes, negative, nonPositive, palette };
  }

  static fromTransfer({ base, bits, codes, negative, nonPositive, palette }: PackedSdfPageData) {
    return new PackedSdfPage(base, bits, codes, negative, nonPositive, palette);
  }

  get byteLength(): number {
    return this.codes.byteLength + (this.palette?.byteLength ?? 0) + 4;
  }

  read(index: number): number {
    const bit = index * this.bits;
    const at = bit >>> 5;
    const shift = bit & 31;
    let code = this.codes[at] >>> shift;
    if (shift + this.bits > 32) code |= this.codes[at + 1] << (32 - shift);
    code &= this.mask;
    if (this.palette) return this.palette[code];
    word[0] = this.base + code;
    return scalar[0];
  }

  decode(): Float32Array {
    const page = new Float32Array(512);
    for (let i = 0; i < page.length; i++) page[i] = this.read(i);
    return page;
  }

  static encode(
    page: Float32Array,
    mode: "hybrid" | "range" | "palette" = "hybrid",
  ): PackedSdfPage | Float32Array {
    const source = new Uint32Array(page.buffer, page.byteOffset, page.length);
    let lo = 0xffffffff;
    let hi = 0;
    let count = 0;
    let negative = false;
    let nonPositive = false;
    if (mode !== "range") slots.fill(0);
    for (let i = 0; i < source.length; i++) {
      const value = source[i];
      lo = Math.min(lo, value);
      hi = Math.max(hi, value);
      negative ||= page[i] < 0;
      nonPositive ||= page[i] <= 0;
      if (mode === "range") continue;
      let slot = Math.imul(value ^ (value >>> 16), 0x9e3779b1) & 1023;
      while (slots[slot] && paletteWords[slots[slot] - 1] !== value) slot = (slot + 1) & 1023;
      if (!slots[slot]) {
        paletteWords[count++] = value;
        slots[slot] = count;
      }
      indices[i] = slots[slot] - 1;
    }
    const rangeBits = 32 - Math.clz32(hi - lo);
    const paletteBits = 32 - Math.clz32(count - 1);
    const rangeBytes = mode === "palette" ? Infinity : rangeBits * 64 + 4;
    const paletteBytes = mode === "range" ? Infinity : paletteBits * 64 + count * 4 + 4;
    if (Math.min(paletteBytes, rangeBytes) >= page.byteLength) return page;
    const usePalette = paletteBytes < rangeBytes;
    const bits = usePalette ? paletteBits : rangeBits;
    const codes = new Uint32Array(bits * 16);
    const palette = usePalette ? new Float32Array(paletteWords.slice(0, count).buffer) : undefined;
    if (bits)
      for (let i = 0; i < source.length; i++) {
        const code = usePalette ? indices[i] : source[i] - lo;
        const bit = i * bits;
        const at = bit >>> 5;
        const shift = bit & 31;
        codes[at] |= code << shift;
        if (shift + bits > 32) codes[at + 1] |= code >>> (32 - shift);
      }
    return new PackedSdfPage(lo, bits, codes, negative, nonPositive, palette);
  }
}

const cellOffsets = [0, 1, 8, 9, 64, 65, 72, 73];

/** Fill a reusable X-fastest interpolation cell. Cross-page cells use the scalar reader. */
export function preparePageCellReader(
  pageAt: (x: number, y: number, z: number) => Float32Array | PackedSdfPage | undefined,
  read: (x: number, y: number, z: number) => number,
  [ox, oy, oz]: readonly number[],
  implicit: number,
) {
  const cell = new Float32Array(8);
  return (x: number, y: number, z: number) => {
    const ax = x + ox,
      ay = y + oy,
      az = z + oz;
    const lx = ax & 7,
      ly = ay & 7,
      lz = az & 7;
    if (lx === 7 || ly === 7 || lz === 7) {
      for (let i = 0; i < 8; i++) cell[i] = read(x + (i & 1), y + ((i >> 1) & 1), z + (i >> 2));
    } else {
      const page = pageAt(ax >> 3, ay >> 3, az >> 3);
      const offset = lx + 8 * ly + 64 * lz;
      if (page instanceof Float32Array) {
        for (let i = 0; i < 8; i++) cell[i] = page[offset + cellOffsets[i]];
      } else if (page) {
        for (let i = 0; i < 8; i++) cell[i] = page.read(offset + cellOffsets[i]);
      } else {
        cell.fill(implicit);
      }
    }
    return cell;
  };
}

/** Tile a detached dense master without building a full raw page copy first. */
export function captureDenseMaster(values: Float32Array, [nx, ny, nz]: readonly number[]) {
  const bx = Math.ceil(nx / 8),
    by = Math.ceil(ny / 8),
    bz = Math.ceil(nz / 8);
  const pages: (PackedSdfPage | Float32Array)[] = [];
  let bytes = bx * by * bz * 96;
  const page = new Float32Array(512);
  for (let z = 0; z < nz; z += 8)
    for (let y = 0; y < ny; y += 8)
      for (let x = 0; x < nx; x += 8) {
        page.fill(0);
        for (let k = 0; k < Math.min(8, nz - z); k++)
          for (let j = 0; j < Math.min(8, ny - y); j++) {
            const at = x + nx * (y + j + ny * (z + k));
            page.set(values.subarray(at, at + Math.min(8, nx - x)), 8 * j + 64 * k);
          }
        const packed = PackedSdfPage.encode(page);
        bytes += packed.byteLength;
        if (bytes >= values.byteLength) return undefined;
        pages.push(packed === page ? page.slice() : packed);
      }
  const pageAt = (x: number, y: number, z: number) => pages[x + bx * (y + by * z)];
  const read = (x: number, y: number, z: number) => {
    const page = pageAt(x >> 3, y >> 3, z >> 3);
    const offset = (x & 7) + 8 * (y & 7) + 64 * (z & 7);
    return page instanceof Float32Array ? page[offset] : page.read(offset);
  };
  return { bytes, read, readCell: preparePageCellReader(pageAt, read, [0, 0, 0], 0) };
}
