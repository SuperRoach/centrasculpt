/** One entry per undirected edge. Store corner offsets, so the original
 * index buffer supplies both exact vertex IDs without a JS object per edge.
 * Triangles must stay unchanged while the table is being queried. */
export class ExportEdges {
  static readonly boundary = -1;
  static readonly nonManifold = -2;
  static readonly repeated = -3;
  private readonly slots: Uint32Array;
  /** On the first occurrence, the second corner offset or a negative status. */
  readonly other: Int32Array;
  constructor(private readonly triangles: ArrayLike<number>) {
    // At most two-thirds full even for completely disconnected triangles.
    // Power-of-two rounding costs <12 bytes per corner, plus 4 for other.
    this.slots = new Uint32Array(2 ** Math.ceil(Math.log2(Math.max(1, triangles.length * 1.5))));
    this.other = new Int32Array(triangles.length).fill(ExportEdges.boundary);
  }

  private slot(a: number, b: number) {
    const mask = this.slots.length - 1;
    const hash = Math.imul(Math.min(a, b), 73856093) ^ Math.imul(Math.max(a, b), 19349663);
    let slot = (hash ^ (hash >>> 16)) & mask;
    while (this.slots[slot]) {
      const i = this.slots[slot] - 1,
        u = this.triangles[i],
        v = this.triangles[i % 3 === 2 ? i - 2 : i + 1];
      if ((u === a && v === b) || (u === b && v === a)) break;
      slot = (slot + 1) & mask;
    }
    return slot;
  }

  first(a: number, b: number) {
    return this.slots[this.slot(a, b)] - 1;
  }

  /** Add the outgoing edge of a corner once, in draw order. */
  add(i: number) {
    const slot = this.slot(this.triangles[i], this.triangles[i % 3 === 2 ? i - 2 : i + 1]);
    const first = this.slots[slot] - 1;
    if (first < 0) {
      this.slots[slot] = i + 1;
      return i;
    }
    this.other[first] = this.other[first] === ExportEdges.boundary ? i : ExportEdges.nonManifold;
    this.other[i] = ExportEdges.repeated;
    return first;
  }
}
