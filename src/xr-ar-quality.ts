/** Limit optional rendering work after sustained missed frames. Depth readings,
 * hit tests and anchor updates still use the current frame at either quality. */
export class ARFrameQuality {
  reduced = false;
  private last?: number;
  private elapsed = 0;
  private frames = 0;
  private slow = 0;
  private healthy = 0;

  reset() {
    this.reduced = false;
    this.pause();
  }

  pause() {
    this.last = undefined;
    this.elapsed = this.slow = this.frames = this.healthy = 0;
  }

  frame(time: number, rate?: number) {
    if (!Number.isFinite(time)) return this.pause();
    const interval = time - (this.last ?? time);
    // A hidden tab or interrupted session isn't evidence of rendering load.
    if (interval <= 0 || interval > 250) {
      this.pause();
      this.last = time;
      return;
    }
    this.last = time;
    // Avoid penalising a 30 Hz session or demanding 120 Hz on a fast display.
    const hz = rate && rate >= 24 ? Math.min(rate, 60) : 60;
    this.frames++;
    this.elapsed += interval;
    if (interval > 1400 / hz) this.slow++;
    if (this.elapsed < 1000 || this.frames < 10) return;
    const fraction = this.slow / this.frames;
    if (fraction >= 0.25) this.reduced = true;
    this.healthy = this.reduced && fraction < 0.08 ? this.healthy + 1 : 0;
    if (this.healthy >= 3) this.reduced = false;
    this.elapsed = this.slow = this.frames = 0;
  }
}
