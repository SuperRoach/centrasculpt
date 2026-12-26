/** Slow down analysis first, leaving drawing and input on the display clock. */
export class CameraBudget {
  saver = false;
  private last = 0;
  private cost = 16;
  private slow = false;
  get reduced() {
    return this.saver || this.slow;
  }
  get sample() {
    return this.reduced ? 100 : 55;
  }
  get gestures() {
    return this.reduced ? 160 : 75;
  }
  get depth() {
    return this.reduced ? 750 : 310;
  }
  tick(now: number) {
    const elapsed = now - this.last;
    this.last = now;
    if (elapsed <= 0 || elapsed > 300) return;
    this.cost += 0.07 * (elapsed - this.cost);
    if (this.cost > 39) this.slow = true;
    else if (this.cost < 26) this.slow = false;
  }
}
