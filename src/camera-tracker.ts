import {
  type CameraTracking,
  type CameraFrame as Frame,
  type Correspondence as Match,
  type Pixel as Point,
  patchBasis,
  projectHomography,
  solveHomography,
  trackingPose,
} from "./camera-perspective";

type ImagePlane = { pixels: Uint8Array; w: number; h: number };
type Pose = Point & { a: number; b: number };
const radius = 4,
  size = radius * 2 + 1,
  samples = size * size;

function pyramid({ data, width: w, height: h }: Frame) {
  const pixels = new Uint8Array(w * h);
  if (data.length === pixels.length) pixels.set(data);
  else
    for (let i = 0, j = 0; i < pixels.length; i++, j += 4)
      pixels[i] = (77 * data[j] + 150 * data[j + 1] + 29 * data[j + 2]) >> 8;
  const half = { w: w >> 1, h: h >> 1, pixels: new Uint8Array((w >> 1) * (h >> 1)) };
  for (let y = 0, j = 0; y < half.h; y++) {
    let i = 2 * y * w;
    for (let x = 0; x < half.w; x++, i += 2)
      half.pixels[j++] = (pixels[i] + pixels[i + 1] + pixels[i + w] + pixels[i + w + 1] + 2) >> 2;
  }
  return { full: { pixels, w, h }, half };
}

// Shi–Tomasi corners in the central patch. Taking the best per cell keeps
// one small, highly textured object from claiming every correspondence.
function corners({ pixels: p, w, h }: ImagePlane) {
  const step = Math.max(7, Math.floor(Math.min(w, h) * 0.12));
  const points: Point[] = [];
  for (let gy = -3; gy < 3; gy++)
    for (let gx = -3; gx < 3; gx++) {
      const left = Math.floor(w / 2) + gx * step,
        top = Math.floor(h / 2) + gy * step;
      let best = 25 * 14 * 14,
        point: Point | undefined;
      for (let y = top; y < top + step; y += 2)
        for (let x = left; x < left + step; x += 2) {
          if (x < 10 || y < 10 || x >= w - 10 || y >= h - 10) continue;
          let xx = 0,
            yy = 0,
            xy = 0;
          for (let row = -2; row <= 2; row++) {
            let i = (y + row) * w + x - 2;
            for (let col = 0; col < 5; col++, i++) {
              const dx = p[i + 1] - p[i - 1],
                dy = p[i + w] - p[i - w];
              xx += dx * dx;
              yy += dy * dy;
              xy += dx * dy;
            }
          }
          const score = (xx + yy - Math.sqrt((xx - yy) ** 2 + 4 * xy * xy)) / 2;
          if (score > best) {
            best = score;
            point = { x: x + 0.5 - w / 2, y: y + 0.5 - h / 2 };
          }
        }
      if (point && points.every((q) => (q.x - point.x) ** 2 + (q.y - point.y) ** 2 >= 36))
        points.push(point);
    }
  return points;
}

// Resample the original reference into the predicted orientation and size.
// A zero-mean unit template makes correlation insensitive to exposure changes.
function template(
  image: ImagePlane,
  point: Point,
  basis: ReturnType<typeof patchBasis>,
  factor: number,
  patch: Float32Array,
) {
  const { w, h, pixels } = image;
  const cx = point.x / factor + w / 2 - 0.5,
    cy = point.y / factor + h / 2 - 0.5;
  const { xx, xy, yx, yy } = basis;
  const d = xx * yy - xy * yx;
  if (!(d > 0.08)) return false;
  const a = yy / d,
    b = -xy / d,
    c = -yx / d,
    e = xx / d;
  const margin = radius * Math.max(Math.abs(a) + Math.abs(b), Math.abs(c) + Math.abs(e));
  if (cx < margin || cy < margin || cx + margin >= w - 1 || cy + margin >= h - 1) return false;
  let sum = 0,
    squares = 0;
  for (let y = -radius, i = 0; y <= radius; y++)
    for (let x = -radius; x <= radius; x++, i++) {
      const u = cx + a * x + b * y,
        v = cy + c * x + e * y;
      const ix = Math.floor(u),
        iy = Math.floor(v),
        j = iy * w + ix;
      const rx = u - ix,
        ry = v - iy;
      const value =
        (pixels[j] * (1 - rx) + pixels[j + 1] * rx) * (1 - ry) +
        (pixels[j + w] * (1 - rx) + pixels[j + w + 1] * rx) * ry;
      patch[i] = value;
      sum += value;
      squares += value * value;
    }
  const variance = squares - (sum * sum) / samples;
  if (variance < samples * 16) return false;
  const mean = sum / samples,
    inv = 1 / Math.sqrt(variance);
  for (let i = 0; i < samples; i++) patch[i] = (patch[i] - mean) * inv;
  return true;
}

function score({ pixels, w }: ImagePlane, patch: Float32Array, x: number, y: number) {
  let sum = 0,
    squares = 0,
    dot = 0;
  for (let row = 0, i = 0; row < size; row++) {
    let j = (y - radius + row) * w + x - radius;
    for (let col = 0; col < size; col++, j++, i++) {
      const v = pixels[j];
      sum += v;
      squares += v * v;
      dot += v * patch[i];
    }
  }
  const variance = squares - (sum * sum) / samples;
  return variance > samples * 9 ? dot / Math.sqrt(variance) : -1;
}

function peak(
  image: ImagePlane,
  patch: Float32Array,
  cx: number,
  cy: number,
  range: number,
  threshold: number,
  refine: boolean,
) {
  const left = Math.max(radius + 1, Math.round(cx) - range),
    right = Math.min(image.w - radius - 2, Math.round(cx) + range);
  const top = Math.max(radius + 1, Math.round(cy) - range),
    bottom = Math.min(image.h - radius - 2, Math.round(cy) + range);
  let best = threshold,
    bx = -1,
    by = -1;
  for (let y = top; y <= bottom; y++)
    for (let x = left; x <= right; x++) {
      // Break near ties on repetitive surfaces in favour of the nearer peak.
      const penalty = refine ? 0 : 0.00025 * ((x - cx) ** 2 + (y - cy) ** 2);
      const s = score(image, patch, x, y) - penalty;
      if (s > best) {
        best = s;
        bx = x;
        by = y;
      }
    }
  if (bx < 0) return;
  if (!refine) return { x: bx, y: by };
  const offset = (dx: number, dy: number) => {
    const l = score(image, patch, bx - dx, by - dy),
      r = score(image, patch, bx + dx, by + dy);
    return best > l && best > r ? (r - l) / (2 * (2 * best - l - r)) : 0;
  };
  return { x: bx + offset(1, 0) + 0.5, y: by + offset(0, 1) + 0.5 };
}

function error({ x, y, a, b }: Pose, m: Match) {
  return (x + a * m.x - b * m.y - m.u) ** 2 + (y + b * m.x + a * m.y - m.v) ** 2;
}

// Exhaustive two-point consensus is small and deterministic for <=36 matches.
// Refit the inliers by least squares rather than trusting a single pair.
function fit(matches: Match[], minimum: number, span: number): Pose | undefined {
  if (matches.length < minimum) return;
  let best: Pose | undefined,
    support = 0;
  for (let i = 0; i < matches.length; i++)
    for (let j = 0; j < i; j++) {
      const p = matches[i],
        q = matches[j],
        dx = p.x - q.x,
        dy = p.y - q.y;
      const d = dx * dx + dy * dy;
      if (d < span * span) continue;
      const du = p.u - q.u,
        dv = p.v - q.v;
      const a = (dx * du + dy * dv) / d,
        b = (dx * dv - dy * du) / d;
      if (a * a + b * b < 0.16 || a * a + b * b > 9) continue;
      const trial = { x: p.u - a * p.x + b * p.y, y: p.v - b * p.x - a * p.y, a, b };
      let votes = 0;
      for (const m of matches) votes += Math.max(0, 1 - error(trial, m) / 6.25);
      if (votes > support) {
        best = trial;
        support = votes;
      }
    }
  if (!best || support < minimum * 0.72) return;
  const inliers = matches.filter((m) => error(best, m) < 6.25);
  if (inliers.length < minimum) return;
  let x = 0,
    y = 0,
    u = 0,
    v = 0;
  for (const m of inliers) {
    x += m.x;
    y += m.y;
    u += m.u;
    v += m.v;
  }
  const n = inliers.length;
  x /= n;
  y /= n;
  u /= n;
  v /= n;
  let a = 0,
    b = 0,
    d = 0;
  for (const m of inliers) {
    const dx = m.x - x,
      dy = m.y - y;
    a += dx * (m.u - u) + dy * (m.v - v);
    b += dx * (m.v - v) - dy * (m.u - u);
    d += dx * dx + dy * dy;
  }
  if (d < n * span * span * 0.25) return;
  a /= d;
  b /= d;
  return { x: u - a * x + b * y, y: v - b * x - a * y, a, b };
}

function residual(h: number[], m: Match) {
  const p = projectHomography(h, m.x, m.y);
  return (p.x - m.u) ** 2 + (p.y - m.v) ** 2;
}

function support(h: number[], points: Match[]) {
  let votes = 0;
  for (const p of points) votes += Math.max(0, 1 - residual(h, p) / 4);
  return votes;
}

// Reject narrow strips and very small patches. An accurate fit to points
// along a single edge cannot predict how the rest of the plane will tilt.
function spread(points: Match[], span: number) {
  let x = 0,
    y = 0;
  for (const p of points) {
    x += p.x;
    y += p.y;
  }
  x /= points.length;
  y /= points.length;
  let xx = 0,
    xy = 0,
    yy = 0;
  for (const p of points) {
    const u = p.x - x,
      v = p.y - y;
    xx += u * u;
    xy += u * v;
    yy += v * v;
  }
  return xx * yy - xy * xy > (xx + yy) * points.length * (span * 0.4) ** 2;
}

// Deterministic four-point RANSAC, followed by a refit on all agreeing
// matches. A similarity transform remains steadier for front-facing views.
function estimate(matches: Match[], w: number, h: number, total: number) {
  const minimum = Math.max(6, Math.ceil(total * 0.25));
  if (matches.length < minimum) return;
  const span = Math.min(w, h) * 0.16;
  const points = matches.map((p) => ({ ...p, x: p.x + w / 2, y: p.y + h / 2 }));
  const flat = fit(matches, minimum, span);
  let fallback: CameraTracking | undefined;
  let baseline = 0;
  if (flat) {
    const { x, y, a, b } = flat;
    const matrix = [
      a,
      -b,
      x - (a * w) / 2 + (b * h) / 2,
      b,
      a,
      y - (b * w) / 2 - (a * h) / 2,
      0,
      0,
      1,
    ];
    baseline = support(matrix, points);
    fallback = trackingPose(matrix, w, h, baseline / total);
  }
  const required = Math.max(9, minimum, Math.ceil(points.length * 0.42));
  if (points.length < required || baseline > points.length * 0.96) return fallback;
  let best = solveHomography(points);
  let votes = best ? support(best, points) : 0;
  let seed = 98731;
  for (let trial = 0; trial < 48 && votes < points.length * 0.96; trial++) {
    const sample: Match[] = [];
    while (sample.length < 4) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const p = points[Math.floor((seed / 4294967296) * points.length)];
      if (!sample.includes(p)) sample.push(p);
    }
    const matrix = solveHomography(sample);
    if (!matrix) continue;
    const score = support(matrix, points);
    if (score > votes) {
      best = matrix;
      votes = score;
    }
  }
  if (!best || votes < required * 0.75) return fallback;
  for (let pass = 0; pass < 2; pass++) {
    const matrix = best;
    const inliers = points.filter((p) => residual(matrix, p) < 4);
    if (inliers.length < required || !spread(inliers, span)) return fallback;
    best = solveHomography(inliers);
    if (!best) return fallback;
  }
  const score = support(best, points);
  if (score < baseline + Math.max(0.5, points.length * 0.035)) return fallback;
  const pose = trackingPose(best, w, h, score / total);
  const weight = (best[6] * w) / 2 + (best[7] * h) / 2 + best[8];
  if (
    !(pose.scale >= 0.4 && pose.scale <= 3 && weight > 0) ||
    Math.hypot(best[6], best[7]) * Math.min(w, h) > weight * 0.95
  )
    return fallback;
  return pose;
}

/** Planar anchor. Reuse a saved image as the first frame to restore a
 * reference. A failed match never adopts a replacement scene. */
export class CameraTracker {
  private reference?: ReturnType<typeof pyramid>;
  private points: Point[] = [];
  private pose?: CameraTracking;
  private lost = false;
  private patch = new Float32Array(samples);
  reset() {
    this.reference = undefined;
    this.pose = undefined;
    this.points = [];
    this.lost = false;
  }
  update(frame: Frame): CameraTracking | null {
    const { width: w, height: h, data } = frame;
    if (w < 48 || h < 48 || (data.length !== w * h && data.length !== w * h * 4)) return null;
    const current = pyramid(frame);
    const origin = trackingPose([1, 0, 0, 0, 1, 0, 0, 0, 1], w, h, 1);
    if (
      !this.reference ||
      !this.pose ||
      this.reference.full.w !== w ||
      this.reference.full.h !== h
    ) {
      this.reset();
      this.points = corners(current.full);
      if (this.points.length < 8) return null;
      this.reference = current;
      this.pose = origin;
      this.pose.confidence = Math.min(1, this.points.length / 20);
    } else {
      const found =
        this.track(current, this.pose, this.lost ? 18 : 10) ??
        (this.lost ? this.track(current, origin, 12) : undefined);
      this.lost = !found;
      if (!found) return null;
      this.pose = found;
    }
    return { ...this.pose, homography: this.pose.homography.slice() };
  }
  private track(current: ReturnType<typeof pyramid>, pose: CameraTracking, range: number) {
    const ref = this.reference;
    if (!ref) return;
    const { w, h } = current.full;
    const matches: Match[] = [];
    for (const p of this.points) {
      const sx = p.x + w / 2,
        sy = p.y + h / 2;
      const { x: u, y: v } = projectHomography(pose.homography, sx, sy);
      if (u < 0 || v < 0 || u >= w || v >= h) continue;
      const basis = patchBasis(pose.homography, sx, sy);
      if (!template(ref.full, p, basis, 1, this.patch)) continue;
      let match = peak(current.full, this.patch, u - 0.5, v - 0.5, 2, 0.87, true);
      if (!match && template(ref.half, p, basis, 2, this.patch)) {
        const coarse = peak(current.half, this.patch, u / 2 - 0.5, v / 2 - 0.5, range, 0.4, false);
        if (!coarse || !template(ref.full, p, basis, 1, this.patch)) continue;
        match = peak(
          current.full,
          this.patch,
          2 * coarse.x + 0.5,
          2 * coarse.y + 0.5,
          3,
          0.62,
          true,
        );
      }
      if (match) matches.push({ ...p, u: match.x, v: match.y });
    }
    return estimate(matches, w, h, this.points.length);
  }
}
