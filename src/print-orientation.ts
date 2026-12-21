type Direction = [number, number, number];
export type PrintFace = { normal: Direction; area: number; review: boolean };
type Bin = { largest: number; normal: Direction; sum: Direction; area: number };

const dot = (a: Direction, b: Direction) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function unit([x, y, z]: readonly number[]): Direction {
  const length = Math.hypot(x, y, z);
  if (!(length > 0 && Number.isFinite(length))) throw new Error("Missing print direction.");
  return [x / length, y / length, z / length];
}

// Recompute normals from triangle winding. Binary STL facet normals may be
// absent or rounded, and a tiny direction error can raise a large panel.
function triangles(
  view: DataView,
  visit: (a: Direction, b: Direction, c: Direction, cross: Direction, twiceArea: number) => void,
) {
  const a: Direction = [0, 0, 0],
    b: Direction = [0, 0, 0],
    c: Direction = [0, 0, 0],
    cross: Direction = [0, 0, 0];
  for (let i = 96; i < view.byteLength; i += 50) {
    for (let k = 0; k < 3; k++) {
      a[k] = view.getFloat32(i + 4 * k, true);
      b[k] = view.getFloat32(i + 12 + 4 * k, true);
      c[k] = view.getFloat32(i + 24 + 4 * k, true);
    }
    const x = b[0] - a[0],
      y = b[1] - a[1],
      z = b[2] - a[2],
      u = c[0] - a[0],
      v = c[1] - a[1],
      w = c[2] - a[2];
    cross[0] = y * w - z * v;
    cross[1] = z * u - x * w;
    cross[2] = x * v - y * u;
    const area = Math.sqrt(dot(cross, cross));
    if (!Number.isFinite(area)) throw new Error("Invalid STL coordinates.");
    if (area > 0) visit(a, b, c, cross, area);
  }
}

// Quantization is only used to discover likely directions. The bed test
// below always uses actual normals and original millimetre coordinates.
function binKey(cross: Direction, area: number) {
  const factor = 32 / area;
  return (
    Math.round(cross[0] * factor) +
    65 * (Math.round(cross[1] * factor) + 65 * Math.round(cross[2] * factor))
  );
}
function candidates(
  view: DataView,
  preferred: Direction,
  right?: readonly [number, number, number],
) {
  const bins = new Map<number, Bin>();
  triangles(view, (_a, _b, _c, cross, area) => {
    const key = binKey(cross, area);
    let bin = bins.get(key);
    if (!bin) {
      bin = { largest: 0, normal: [0, 0, 0], sum: [0, 0, 0], area: 0 };
      bins.set(key, bin);
    }
    bin.area += area;
    if (area > bin.largest) {
      bin.largest = area;
      bin.normal = [cross[0] / area, cross[1] / area, cross[2] / area];
    }
  });
  if (!bins.size) throw new Error("STL has no measurable surface.");
  const directions: Direction[] = [];
  const add = (d: Direction) => {
    if (!directions.some((n) => dot(n, d) > 1 - 1e-12)) directions.push(d);
  };
  // Include the part's own axes. Bevels and shallow draft can bias a
  // sampled wall's mean normal, especially after rotating the model.
  const addAxis = ([x, y, z]: Direction) => {
    add([x, y, z]);
    add([-x || 0, -y || 0, -z || 0]);
  };
  addAxis(preferred);
  if (right) {
    const [x, y, z] = unit(right),
      [u, v, w] = preferred;
    addAxis([x, y, z]);
    addAxis(unit([y * w - z * v, z * u - x * w, x * v - y * u]));
  } else {
    addAxis([1, 0, 0]);
    addAxis([0, 1, 0]);
    addAxis([0, 0, 1]);
  }
  // A coarse bin may include a rounded edge. Average only normals within
  // 0.001 radians of its largest facet to correct Float32 jitter on
  // subdivided planes without tilting an entire wall toward its bevel.
  triangles(view, (_a, _b, _c, cross, area) => {
    const bin = bins.get(binKey(cross, area));
    if (bin && dot(cross, bin.normal) >= area * 0.9999995)
      for (let i = 0; i < 3; i++) bin.sum[i] += cross[i];
  });
  // Bound the number of support tests irrespective of triangle count.
  for (const bin of [...bins.values()].sort((a, b) => b.area - a.area).slice(0, 16)) {
    add(bin.normal);
    add(unit(bin.sum));
  }
  return directions;
}

/**
 * Analyse a part's final binary STL in Pliant coordinates. A returned normal
 * is the outward direction to rotate down onto the bed. Area is in mm².
 * Interior ledges and recessed faces cannot support the model, even when
 * their combined area is larger than the outside of the part.
 */
export function analysePrintFaces(
  data: ArrayBuffer,
  preferred?: readonly [number, number, number],
  right?: readonly [number, number, number],
): PrintFace[] {
  const view = new DataView(data);
  if (view.byteLength < 134 || view.byteLength !== 84 + 50 * view.getUint32(80, true))
    throw new Error("Expected a non-empty binary STL.");
  const down = unit(preferred ?? [0, -1, 0]);
  const planes = candidates(view, down, right).map((normal) => ({
    normal,
    offset: -Infinity,
    area: 0,
    projection: 0,
  }));
  let span = 0;
  for (let i = 96; i < view.byteLength; i += 50) {
    for (let j = i; j < i + 36; j += 12) {
      const x = view.getFloat32(j, true),
        y = view.getFloat32(j + 4, true),
        z = view.getFloat32(j + 8, true);
      span = Math.max(span, Math.abs(x), Math.abs(y), Math.abs(z));
      for (const plane of planes) {
        const n = plane.normal;
        plane.offset = Math.max(plane.offset, n[0] * x + n[1] * y + n[2] * z);
      }
    }
  }
  // Pliant centres the Float32 STL. Allow only roundoff at the part scale,
  // never a slicer layer height that would hide a real protrusion.
  const tolerance = span * 4e-6;
  triangles(view, (a, b, c, cross, area) => {
    for (const plane of planes) {
      const n = plane.normal,
        projected = dot(n, cross);
      if (projected <= 0) continue;
      plane.projection += projected / 2;
      const floor = plane.offset - tolerance;
      if (
        projected >= area * 0.99999 &&
        dot(n, a) >= floor &&
        dot(n, b) >= floor &&
        dot(n, c) >= floor
      )
        plane.area += projected / 2;
    }
  });

  const fallback = planes[0];
  const best = Math.max(...planes.map((p) => p.area));
  // Near-equal contact favours the recipe's exterior. A raised logo or tab
  // that prevents contact still disqualifies the otherwise preferred face.
  const score = (p: typeof fallback) =>
    Math.round(
      (p.area / (best || 1)) * 1e5 * (preferred && dot(p.normal, down) > 0.99999 ? 1.1 : 1),
    );
  planes.sort(
    (a, b) =>
      score(b) - score(a) ||
      dot(b.normal, down) - dot(a.normal, down) ||
      b.normal[0] - a.normal[0] ||
      b.normal[1] - a.normal[1] ||
      b.normal[2] - a.normal[2],
  );
  const faces: PrintFace[] = [];
  // Avoid arbitrary changes of pose on rounded sculpts whose best support
  // is a sliver. Show the original down direction and require review.
  if (planes.every((p) => p.area <= 0.02 * p.projection))
    faces.push({ normal: down, area: fallback.area, review: true });
  for (const { normal, area, projection } of planes) {
    if (!area || faces.some((f) => dot(f.normal, normal) > 0.9999)) continue;
    faces.push({ normal, area, review: area < 0.15 * projection });
    if (faces.length === 6) break;
  }
  return faces;
}
