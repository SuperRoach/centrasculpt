export type CameraFrame = { data: Uint8ClampedArray; width: number; height: number };
export type Pixel = { x: number; y: number };
export type Correspondence = Pixel & { u: number; v: number };
export type CameraTracking = Pixel & {
  scale: number;
  angle: number;
  confidence: number;
  /** Row-major transform from reference pixels to current pixels. */
  homography: number[];
};

export function projectHomography(h: readonly number[], x: number, y: number): Pixel {
  const w = h[6] * x + h[7] * y + h[8];
  return { x: (h[0] * x + h[1] * y + h[2]) / w, y: (h[3] * x + h[4] * y + h[5]) / w };
}

export function inverseHomography(h: readonly number[]): number[] | null {
  if (h.length !== 9 || !h.every(Number.isFinite)) return null;
  const [a, b, c, d, e, f, g, i, j] = h;
  const inverse = [
    e * j - f * i,
    c * i - b * j,
    b * f - c * e,
    f * g - d * j,
    a * j - c * g,
    c * d - a * f,
    d * i - e * g,
    b * g - a * i,
    a * e - b * d,
  ];
  const determinant = a * inverse[0] + b * inverse[3] + c * inverse[6];
  return Math.abs(determinant) > 1e-10 ? inverse.map((v) => v / determinant) : null;
}

/** Local pixel Jacobian at a reference point, in row-major order. */
export function patchBasis(h: readonly number[], x: number, y: number) {
  const point = projectHomography(h, x, y);
  const w = h[6] * x + h[7] * y + h[8];
  return {
    xx: (h[0] - point.x * h[6]) / w,
    xy: (h[1] - point.x * h[7]) / w,
    yx: (h[3] - point.y * h[6]) / w,
    yy: (h[4] - point.y * h[7]) / w,
  };
}

export function trackingPose(
  homography: number[],
  width: number,
  height: number,
  confidence: number,
): CameraTracking {
  const x = width / 2,
    y = height / 2;
  const { xx, xy, yx, yy } = patchBasis(homography, x, y);
  return {
    ...projectHomography(homography, x, y),
    scale: Math.sqrt(Math.max(0, xx * yy - xy * yx)),
    angle: Math.atan2(yx - xy, xx + yy),
    confidence: Math.min(1, Math.max(0, confidence)),
    homography,
  };
}

// Fit both projection equations for every correspondence in centred pixel
// coordinates. Pivoting also rejects degenerate (e.g. collinear) samples.
export function solveHomography(points: readonly Correspondence[]): number[] | null {
  if (points.length < 4) return null;
  let cx = 0,
    cy = 0,
    cu = 0,
    cv = 0;
  for (const p of points) {
    cx += p.x;
    cy += p.y;
    cu += p.u;
    cv += p.v;
  }
  cx /= points.length;
  cy /= points.length;
  cu /= points.length;
  cv /= points.length;
  const system = new Float64Array(8 * 9);
  const add = (row: number[]) => {
    for (let j = 0; j < 8; j++) {
      if (!row[j]) continue;
      for (let i = 0; i < 9; i++) system[9 * j + i] += row[i] * row[j];
    }
  };
  for (const p of points) {
    const x = p.x - cx,
      y = p.y - cy,
      u = p.u - cu,
      v = p.v - cv;
    add([x, y, 1, 0, 0, 0, -x * u, -y * u, u]);
    add([0, 0, 0, x, y, 1, -x * v, -y * v, v]);
  }
  for (let k = 0; k < 8; k++) {
    let pivot = k;
    for (let i = k + 1; i < 8; i++)
      if (Math.abs(system[9 * i + k]) > Math.abs(system[9 * pivot + k])) pivot = i;
    const d = system[9 * pivot + k];
    if (!Number.isFinite(d) || Math.abs(d) < 1e-8) return null;
    for (let j = k; j < 9; j++) {
      const tmp = system[9 * k + j];
      system[9 * k + j] = system[9 * pivot + j];
      system[9 * pivot + j] = tmp;
      system[9 * k + j] /= d;
    }
    for (let i = 0; i < 8; i++)
      if (i !== k) {
        const multiplier = system[9 * i + k];
        for (let j = k; j < 9; j++) system[9 * i + j] -= multiplier * system[9 * k + j];
      }
  }
  const g = system[62],
    h = system[71];
  const a = system[8] + cu * g,
    b = system[17] + cu * h,
    c = system[35] + cv * g,
    d = system[44] + cv * h;
  return [
    a,
    b,
    system[26] + cu - a * cx - b * cy,
    c,
    d,
    system[53] + cv - c * cx - d * cy,
    g,
    h,
    1 - g * cx - h * cy,
  ];
}

/** Approximate focal length in cropped frame pixels. Browser video generally
 * lacks intrinsics, so use the same vertical field of view as the renderer. */
export function focalPixels(height: number, verticalFov = 50) {
  return height / (2 * Math.tan((verticalFov * Math.PI) / 360));
}

const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (v: number[]) => {
  const l = Math.hypot(...v);
  return v.map((n) => n / l);
};
const cross = (a: number[], b: number[]) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

/** Camera-to-world transform, column-major for Three.js. The reference plane
 * is front-facing at z = -depth. Reject homographies too skewed to represent
 * a rigid view under the assumed focal length. */
export function cameraTransform(
  h: readonly number[],
  width: number,
  height: number,
  verticalFov = 50,
  depth = 0.95,
): number[] | null {
  if (
    h.length !== 9 ||
    !h.every(Number.isFinite) ||
    width <= 0 ||
    height <= 0 ||
    depth <= 0 ||
    verticalFov <= 0 ||
    verticalFov >= 180
  )
    return null;
  const x = width / 2,
    y = height / 2,
    f = focalPixels(height, verticalFov);
  // Columns of inv(K) H K in conventional optical coordinates (Y down, Z forward).
  const column = (i: number) => [h[i] - x * h[i + 6], h[i + 3] - y * h[i + 6], f * h[i + 6]];
  const u = column(0),
    v = column(1),
    lu = Math.hypot(...u),
    lv = Math.hypot(...v);
  const scale = (lu + lv) / 2;
  const w = h[6] * x + h[7] * y + h[8];
  if (
    !(scale > 1e-6 && w > 0) ||
    Math.abs(lu - lv) > 0.28 * scale ||
    Math.abs(dot(u, v)) > 0.28 * lu * lv
  )
    return null;
  const q = [
    (h[0] * x + h[1] * y + h[2] - x * w) / f,
    (h[3] * x + h[4] * y + h[5] - y * w) / f,
    w,
  ].map((n) => n / scale);
  // Split a small failure of orthogonality equally between the two axes.
  const normal = unit(cross(u, v));
  if (normal[2] < 0.2 || dot(normal, q) <= 0) return null;
  const side = cross(v, normal);
  const right = unit(u.map((n, i) => n + side[i]));
  const down = cross(normal, right);
  return [
    right[0],
    -down[0],
    -normal[0],
    0,
    -right[1],
    down[1],
    normal[1],
    0,
    -right[2],
    down[2],
    normal[2],
    0,
    -depth * dot(right, q),
    depth * dot(down, q),
    depth * (dot(normal, q) - 1),
    1,
  ];
}
