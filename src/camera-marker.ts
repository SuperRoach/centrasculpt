import {
  type CameraFrame,
  type CameraTracking,
  type Pixel,
  projectHomography,
  solveHomography,
  trackingPose,
} from "./camera-perspective";

export const MARKER_MM = 80;
// A one-cell black frame surrounding an asymmetric 6×6 white-on-black pattern.
const code = ["100011", "101001", "111000", "001110", "010010", "100101"];
export type MarkerTracking = CameraTracking & { corners: Pixel[] };

export function markerSvg(): string {
  const squares = code
    .map((row, j) =>
      Array.from(row, (bit, i) =>
        bit === "1" ? `<rect x="${20 + i * 10}" y="${20 + j * 10}" width="10" height="10"/>` : "",
      ).join(""),
    )
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="113mm" viewBox="0 0 100 113">
    <title>Pliant 80 mm camera marker</title>
    <rect width="100" height="113" fill="#fff"/>
    <rect x="10" y="10" width="80" height="80" fill="#000"/>
    <g fill="#fff">${squares}</g>
    <path d="M10 98v3m0-1.5h80M90 98v3" stroke="#254b43" stroke-width=".35"/>
    <text x="50" y="107" fill="#254b43" font-family="sans-serif" font-size="3.6" text-anchor="middle">80 mm · Print at 100% scale</text>
  </svg>`;
}

// Use between-class variance to isolate dark regions. The midpoint of the
// class means gives a stable edge threshold even on binary input.
function threshold(pixels: Uint8Array) {
  const histogram = new Uint32Array(256);
  let sum = 0;
  for (const v of pixels) {
    histogram[v]++;
    sum += v;
  }
  let weight = 0,
    dark = 0,
    best = 0,
    level = 0;
  for (let i = 0; i < 255; i++) {
    weight += histogram[i];
    dark += i * histogram[i];
    if (!weight || weight === pixels.length) continue;
    const left = dark / weight,
      right = (sum - dark) / (pixels.length - weight);
    const variance = weight * (pixels.length - weight) * (right - left) ** 2;
    if (variance > best) {
      best = variance;
      level = (left + right) / 2;
    }
  }
  return level;
}

function sample(p: Uint8Array, w: number, x: number, y: number) {
  const ix = Math.floor(x - 0.5),
    iy = Math.floor(y - 0.5);
  if (ix < 0 || iy < 0 || ix >= w - 1 || iy >= p.length / w - 1) return Number.NaN;
  const rx = x - 0.5 - ix,
    ry = y - 0.5 - iy,
    k = iy * w + ix;
  return (
    (p[k] * (1 - rx) + p[k + 1] * rx) * (1 - ry) + (p[k + w] * (1 - rx) + p[k + w + 1] * rx) * ry
  );
}

// Refine each edge independently. Fitting many dark-to-light crossings
// avoids a visible wobble from the integer coordinates of a single vertex.
function line(p: Uint8Array, w: number, start: Pixel, end: Pixel, level: number) {
  const length = Math.hypot(end.x - start.x, end.y - start.y);
  if (length < 21) return;
  const dx = (end.x - start.x) / length,
    dy = (end.y - start.y) / length;
  let n = 0,
    sum = 0,
    square = 0,
    offset = 0,
    product = 0;
  for (let along = length * 0.12; along < length * 0.88; along++) {
    const x = start.x + along * dx,
      y = start.y + along * dy;
    let before = sample(p, w, x - dy * 2, y + dx * 2);
    for (let t = -1; t <= 4; t++) {
      const value = sample(p, w, x + dy * t, y - dx * t);
      if (before < level && value >= level) {
        const d = t - 1 + (level - before) / (value - before);
        n++;
        sum += along;
        square += along * along;
        offset += d;
        product += along * d;
        break;
      }
      before = value;
    }
  }
  if (n < length * 0.5) return;
  const slope = (n * product - sum * offset) / (n * square - sum * sum);
  const a = dy - slope * dx,
    b = -dx - slope * dy;
  return { a, b, c: a * start.x + b * start.y + (offset - slope * sum) / n };
}

function quad(indices: Int32Array, count: number, pixels: Uint8Array, w: number, level: number) {
  // At steep angles the near edge can be longer than both diagonals.
  // Start with two extrema and split the most exposed edge twice, so we
  // don't have to assume that these points are opposite corners.
  function extreme(x: number, y: number, dx = 0, dy = 0) {
    let best = 0,
      k = indices[0];
    for (let i = 0; i < count; i++) {
      const j = indices[i],
        u = (j % w) + 0.5 - x,
        v = Math.floor(j / w) + 0.5 - y;
      const distance = dx || dy ? u * dx + v * dy : u * u + v * v;
      if (distance > best) {
        best = distance;
        k = j;
      }
    }
    return { point: { x: (k % w) + 0.5, y: Math.floor(k / w) + 0.5 }, distance: best };
  }
  const first = extreme(indices[0] % w, Math.floor(indices[0] / w)).point;
  const points = [first, extreme(first.x, first.y).point];
  while (points.length < 4) {
    let insert = 0,
      point = first,
      best = 4;
    for (let i = 0; i < points.length; i++) {
      const p = points[i],
        q = points[(i + 1) % points.length];
      const dx = q.x - p.x,
        dy = q.y - p.y,
        length = Math.hypot(dx, dy);
      if (!length) return;
      const candidate = extreme(p.x, p.y, dy / length, -dx / length);
      if (candidate.distance > best) {
        insert = i + 1;
        point = candidate.point;
        best = candidate.distance;
      }
    }
    if (!insert) return;
    points.splice(insert, 0, point);
  }
  const edges = points.map((pt, i) => line(pixels, w, pt, points[(i + 1) % 4], level));
  const corners = [];
  for (let i = 0; i < 4; i++) {
    const p = edges[(i + 3) % 4],
      q = edges[i];
    if (!p || !q) return;
    const d = p.a * q.b - p.b * q.a;
    if (d < 0.35) return;
    const x = (p.c * q.b - p.b * q.c) / d,
      y = (p.a * q.c - p.c * q.a) / d;
    if (Math.hypot(x - points[i].x, y - points[i].y) > 5) return;
    corners.push({ x, y });
  }
  return corners;
}

function decode(
  pixels: Uint8Array,
  w: number,
  h: number,
  corners: Pixel[],
  level: number,
): MarkerTracking | null {
  const half = MARKER_MM / 2;
  const matrix = (pts: Pixel[]) =>
    solveHomography(
      pts.map(({ x: u, y: v }, i) => ({
        x: w / 2 + (i === 1 || i === 2 ? half : -half),
        y: h / 2 + (i > 1 ? half : -half),
        u,
        v,
      })),
    );
  const mapping = matrix(corners);
  if (!mapping) return null;
  const read = (i: number, j: number) => {
    const p = projectHomography(mapping, w / 2 + (i - 3.5) * 10, h / 2 + (j - 3.5) * 10);
    return sample(pixels, w, p.x, p.y);
  };
  let borderErrors = 0,
    dark = 0;
  for (let i = 0; i < 8; i++) {
    for (const value of [read(i, 0), read(i, 7), read(0, i), read(7, i)]) {
      if (!Number.isFinite(value)) return null;
      if (value >= level) borderErrors++;
      dark += value;
    }
  }
  if (borderErrors > 1) return null;
  const cells = Array.from({ length: 36 }, (_, k) => read((k % 6) + 1, Math.floor(k / 6) + 1));
  for (let turn = 0; turn < 4; turn++) {
    let errors = 0,
      light = 0,
      whites = 0;
    for (let i = 0; i < 36; i++) {
      const white = code[Math.floor(i / 6)][i % 6] === "1";
      let x = i % 6,
        y = Math.floor(i / 6);
      for (let r = 0; r < turn; r++) [x, y] = [5 - y, x];
      const value = cells[6 * y + x];
      if (!Number.isFinite(value)) return null;
      if (value >= level !== white) errors++;
      if (white) {
        light += value;
        whites++;
      }
    }
    const contrast = light / whites - dark / 32;
    if (errors > 2 || contrast < 60) continue;
    const ordered = corners.map((_, i) => corners[(i + turn) % 4]);
    const homography = matrix(ordered);
    if (!homography) return null;
    const confidence = Math.min(1, contrast / 145) * (1 - errors * 0.12 - borderErrors * 0.07);
    return { ...trackingPose(homography, w, h, confidence), corners: ordered };
  }
  return null;
}

/** Detect the printed square afresh so a lost marker cannot drift to another
 * object. Corner order is relative to the printed page, starting at top left.
 * The virtual reference has exactly one pixel per millimetre. */
export class CameraMarker {
  private pixels = new Uint8Array();
  private visited = new Uint8Array();
  private queue = new Int32Array();
  reset() {
    this.pixels = new Uint8Array();
    this.visited = new Uint8Array();
    this.queue = new Int32Array();
  }
  update({ width: w, height: h, data }: CameraFrame): MarkerTracking | null {
    const n = w * h;
    if (w < 24 || h < 24 || (data.length !== n && data.length !== n * 4)) return null;
    if (this.pixels.length !== n) {
      this.pixels = new Uint8Array(n);
      this.visited = new Uint8Array(n);
      this.queue = new Int32Array(n);
    }
    const { pixels, visited, queue } = this;
    if (data.length === n) pixels.set(data);
    else
      for (let i = 0; i < n; i++)
        pixels[i] = (77 * data[4 * i] + 150 * data[4 * i + 1] + 29 * data[4 * i + 2]) >> 8;
    const level = threshold(pixels);
    if (!level) return null;
    visited.fill(0);
    const offsets = [-1, 1, -w, w];
    for (let i = 0; i < n; i++) {
      if (visited[i] || pixels[i] >= level) continue;
      queue[0] = i;
      visited[i] = 1;
      let count = 1,
        clipped = false;
      for (let k = 0; k < count; k++) {
        const j = queue[k];
        if (j < w || j >= n - w || j % w === 0 || j % w === w - 1) {
          clipped = true;
          continue;
        }
        for (const offset of offsets) {
          const next = j + offset;
          if (!visited[next] && pixels[next] < level) {
            visited[next] = 1;
            queue[count++] = next;
          }
        }
      }
      if (clipped || count < 200) continue;
      const corners = quad(queue, count, pixels, w, level);
      if (!corners) continue;
      const found = decode(pixels, w, h, corners, level);
      if (found) return found;
    }
    return null;
  }
}
