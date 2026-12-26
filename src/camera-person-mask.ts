// A fine background pattern can produce isolated islands of very confident
// foreground. Keep soft edges around substantial silhouettes. The separate
// motion mask still handles smaller objects passing in front of a tracked patch.
export class PersonMask {
  private queue = new Int32Array();
  private seen = new Uint8Array();
  extract(values: Float32Array, width: number, height: number) {
    const n = width * height;
    if (this.queue.length !== n) {
      this.queue = new Int32Array(n);
      this.seen = new Uint8Array(n);
    }
    const { queue, seen } = this;
    seen.fill(0);
    const confidence = new Uint8Array(n);
    let count = 0;
    const visit = (i: number) => {
      if (!seen[i] && values[i] > 0.32) {
        seen[i] = 1;
        queue[count++] = i;
      }
    };
    for (let start = 0; start < n; start++) {
      if (seen[start] || values[start] < 0.5) continue;
      count = 0;
      let solid = 0;
      visit(start);
      for (let head = 0; head < count; head++) {
        const i = queue[head];
        if (values[i] >= 0.5) solid++;
        const x = i % width;
        if (x > 0) visit(i - 1);
        if (x + 1 < width) visit(i + 1);
        if (i >= width) visit(i - width);
        if (i + width < n) visit(i + width);
      }
      if (solid < n * 0.015) continue;
      for (let j = 0; j < count; j++) {
        const i = queue[j];
        confidence[i] = Math.round(Math.min(1, values[i]) * 255);
      }
    }
    return confidence;
  }
}
