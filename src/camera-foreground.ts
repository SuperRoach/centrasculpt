import { type CameraFrame as Frame, inverseHomography } from "./camera-perspective";

type Pose = { x: number; y: number; scale: number; angle: number; homography?: readonly number[] };

// Integrate 2x2 cells before differencing. Keeping colour catches objects with
// similar brightness to the surface, e.g. a hand passing over a grey desk.
function reduce(frame: Frame, rgb: Uint8Array, grayscale = false) {
  const { data, width, height } = frame;
  const channels = data.length === width * height ? 1 : 4;
  const row = width * channels;
  for (let y = 0, k = 0; y < height - 1; y += 2) {
    for (let x = 0, i = y * row; x < width - 1; x += 2, i += 2 * channels) {
      for (let c = 0; c < 3; c++) {
        const p = channels === 1 ? i : i + c;
        rgb[k++] =
          (data[p] + data[p + channels] + data[p + row] + data[p + row + channels] + 2) >> 2;
      }
      // A saved reference has luminance only. Compare like with like so a
      // coloured surface doesn't become an occluder when the spot is loaded.
      if (grayscale && channels === 4) {
        const y = (77 * rgb[k - 3] + 150 * rgb[k - 2] + 29 * rgb[k - 1]) >> 8;
        rgb[k - 3] = rgb[k - 2] = rgb[k - 1] = y;
      }
    }
  }
}

/** Find local changes against the original tracked surface. This is appearance
 * differencing, so keep uncertain background visible and never carry old masks
 * over to the next frame. The caller consumes the returned buffer immediately. */
export class CameraForeground {
  private width = 0;
  private height = 0;
  private grayscale = false;
  private reference = new Uint8Array();
  private current = new Uint8Array();
  private mask = new Uint8Array();
  private residual = new Int16Array();
  private threshold = new Uint8Array();
  private changes = new Uint8Array();
  private histogram = new Uint32Array(3 * 512);
  reset() {
    this.width = this.height = 0;
    this.mask.fill(0);
  }
  update(frame: Frame, pose: Pose): Uint8Array {
    const { width, height } = frame;
    const w = width >> 1,
      h = height >> 1,
      n = w * h;
    if (width !== this.width || height !== this.height) {
      this.width = width;
      this.height = height;
      this.grayscale = frame.data.length === width * height;
      this.mask = new Uint8Array(width * height);
      this.reference = new Uint8Array(3 * n);
      this.current = new Uint8Array(3 * n);
      this.residual = new Int16Array(3 * n);
      this.threshold = new Uint8Array(n);
      this.changes = new Uint8Array(n);
      reduce(frame, this.reference);
      return this.mask;
    }
    const { mask, reference, current, residual, threshold, changes, histogram } = this;
    mask.fill(0);
    if (!(pose.scale > 0) || !Number.isFinite(pose.x + pose.y + pose.angle + pose.scale))
      return mask;
    reduce(frame, current, this.grayscale);
    histogram.fill(0);
    threshold.fill(0);
    changes.fill(0);
    // Inverse warp from visible cell centres to the anchor image. Use a more
    // forgiving threshold on strong edges where tiny registration errors count.
    const a = Math.cos(pose.angle) / pose.scale,
      b = Math.sin(pose.angle) / pose.scale;
    const inverse = pose.homography
      ? inverseHomography(pose.homography)
      : [
          a,
          b,
          width / 2 - a * pose.x - b * pose.y,
          -b,
          a,
          height / 2 + b * pose.x - a * pose.y,
          0,
          0,
          1,
        ];
    if (!inverse) return mask;
    const [xx, xy, x0, yx, yy, y0, g, k, c0] = inverse;
    let overlap = 0;
    for (let y = 0, i = 0; y < h; y++) {
      const row = 2 * y + 1;
      let sx = xx + xy * row + x0,
        sy = yx + yy * row + y0,
        weight = g + k * row + c0;
      for (let x = 0; x < w; x++, i++, sx += 2 * xx, sy += 2 * yx, weight += 2 * g) {
        if (weight <= 1e-6) continue;
        const u = sx / (2 * weight) - 0.5,
          v = sy / (2 * weight) - 0.5;
        if (u < 1 || v < 1 || u >= w - 2 || v >= h - 2) continue;
        const ix = Math.floor(u),
          iy = Math.floor(v),
          rx = u - ix,
          ry = v - iy;
        let contrast = 0;
        for (let c = 0; c < 3; c++) {
          const p = 3 * (iy * w + ix) + c;
          const tl = reference[p],
            tr = reference[p + 3],
            bl = reference[p + 3 * w],
            br = reference[p + 3 * w + 3];
          const bg = (tl + (tr - tl) * rx) * (1 - ry) + (bl + (br - bl) * rx) * ry;
          const diff = current[3 * i + c] - Math.round(bg);
          residual[3 * i + c] = diff;
          histogram[c * 512 + 255 + diff]++;
          contrast = Math.max(contrast, Math.max(tl, tr, bl, br) - Math.min(tl, tr, bl, br));
        }
        threshold[i] = 24 + Math.min(40, contrast * 0.22);
        overlap++;
      }
    }
    if (overlap < n * 0.25 || !overlap) return mask;
    // Median channel offsets tolerate auto exposure and white balance without
    // learning a moving object into the reference. Reject broad scene changes.
    const shift = [0, 0, 0];
    for (let c = 0; c < 3; c++) {
      let total = 0;
      for (let delta = -255; delta <= 255; delta++) {
        total += histogram[c * 512 + 255 + delta];
        if (total * 2 >= overlap) {
          if (Math.abs(delta) > 44) return mask;
          shift[c] = delta;
          break;
        }
      }
    }
    let changed = 0;
    for (let i = 0; i < n; i++) {
      if (!threshold[i]) continue;
      const delta = Math.max(
        Math.abs(residual[3 * i] - shift[0]),
        Math.abs(residual[3 * i + 1] - shift[1]),
        Math.abs(residual[3 * i + 2] - shift[2]),
      );
      if (delta > threshold[i]) {
        changes[i] = 1;
        changed++;
      }
    }
    if (changed < 12 || changed > overlap * 0.38) return mask;
    // Require area support in a 10-pixel window. Thin double edges from
    // parallax, individual speckles and newly revealed borders remain clear.
    for (let y = 2; y < h - 2; y++) {
      for (let x = 2; x < w - 2; x++) {
        const i = y * w + x;
        if (!threshold[i]) continue;
        let support = 0;
        for (let j = i - 2 * w; j <= i + 2 * w; j += w)
          support += changes[j - 2] + changes[j - 1] + changes[j] + changes[j + 1] + changes[j + 2];
        if (support <= 10) continue;
        const p = 2 * (y * width + x);
        mask[p] =
          mask[p + 1] =
          mask[p + width] =
          mask[p + width + 1] =
            Math.min(255, (support - 10) * 29);
      }
    }
    return mask;
  }
}
