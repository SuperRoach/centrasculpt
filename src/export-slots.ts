import type { SdfLayer } from "./layers";
import { booleanRoots } from "./live-boolean";
import type { EdgeRefiner, LocalCells, Point } from "./mesh-extraction";
import { primitiveWorldBounds } from "./parametric-primitive";
import type { SDFVolume } from "./sdf";
import { transformMatrix, type Vec3 } from "./transform";

export type SlotEdgeRefiner = (...args: [...Parameters<EdgeRefiner>, bisect?: boolean]) => number;
type FaceBands = {
  axis: number;
  bands: number[];
  fractions: number[][];
  extraSamples: number;
};
export type SlotReport = {
  refineFaces?: boolean;
  patches: {
    cutterId: string;
    axis: number;
    divisions: number;
    extraSamples: number;
    faces?: FaceBands;
  }[];
  cells: number;
  skipped: number;
};
type Patch = {
  axis: number;
  lo: Vec3;
  hi: Vec3;
  divisions: number;
  faces?: FaceBands & { first: number; last: number };
};
type Node = { point: Point; value: number; order: number; fine: boolean };
type Emit = Parameters<LocalCells["cell"]>[3];

/** Split parallel grid edges near a narrow, axis-aligned subtractive box.
 * The optional second sweep splits depth edges in two local bands.
 * A column is owned by its grid edge, regardless of which cell visits it.
 * Cut each affected cube on the original transverse diagonal into two
 * triangular prisms. Advancing one column at a time turns the bottom
 * triangle and the next sample into one tetrahedron. A shared face sees
 * the same two-column merge even if the third column has a different
 * resolution. A coarse-only face keeps its original triangulation. */
export function localSlotCells(
  layers: readonly SdfLayer[],
  volume: SDFVolume,
  centre: Vec3,
  sample: (x: number, y: number, z: number) => number,
  local: SlotEdgeRefiner,
  global: EdgeRefiner | undefined,
  report: SlotReport,
): LocalCells | undefined {
  const { step, resolution: n } = volume;
  const patches: Patch[] = [];
  const byId = new Map(layers.map((l) => [l.id, l]));
  const cutters = new Set<SdfLayer>();
  const seen = new Set<SdfLayer>();
  function visit(layer: SdfLayer) {
    if (seen.has(layer)) return;
    seen.add(layer);
    for (const m of layer.booleanModifiers ?? []) {
      if (!m.enabled) continue;
      const child = byId.get(m.sourceId)!;
      if (m.operation === "difference") cutters.add(child);
      visit(child);
    }
  }
  for (const root of booleanRoots(layers)) visit(root);
  const tolerance = step * Number.EPSILON * 32;
  // For a straight rectangular wall cutter, local Z is the depth direction.
  // Confirm both faces in the actual field outside each side of the cut.
  // Skip regions without a common pair of transitions. A pair alone
  // cannot guarantee an open channel. The final mesh is probed separately.
  function faceBands(patch: Patch, depth: number, position: Vec3, width: number): Patch["faces"] {
    const { axis, lo, hi, divisions } = patch;
    if (depth === axis || depth < 0) return;
    const point = position.map((v, i) => v - centre[i]) as Vec3;
    function crossings(side: number) {
      const result: number[] = [];
      point[axis] = position[axis] - centre[axis] + (side * (width + step)) / 2;
      let occupied = false;
      for (let k = lo[depth]; k <= hi[depth]; k++) {
        point[depth] = volume.coordinate(k);
        const inside = sample(...point) < -tolerance;
        if (k === lo[depth] && inside) return [];
        if (occupied !== inside) result.push(k - 1);
        occupied = inside;
      }
      return result;
    }
    const bands = crossings(-1),
      other = crossings(1);
    if (bands.length !== 2 || other.length !== 2 || bands.some((v, i) => v !== other[i])) return;
    // Keep the outermost rows coarse. They meet the existing width-only
    // transition and must retain identical triangles on the shared faces.
    const mid = ((position[axis] - centre[axis] - volume.coordinate(0)) * divisions) / step;
    const radius = (width * divisions) / (2 * step) + 2;
    const first = Math.max(lo[axis] * divisions + 1, Math.ceil(mid - radius));
    const last = Math.min(hi[axis] * divisions - 1, Math.floor(mid + radius));
    const across = 3 - axis - depth;
    if (last < first || hi[across] - lo[across] < 2) return;
    // Locate each face at both shoulders. Sample on either side, avoiding
    // tiny end intervals if the global grid already brackets this face.
    // Ten bisections locate each shoulder to 1/1024 step. Insert at most
    // two depth samples per edge, with a guard on each side of the bracket.
    const precision = 1024;
    const fractions: number[][] = [];
    for (const [i, band] of bands.entries()) {
      function locate(side: number) {
        point[axis] = position[axis] - centre[axis] + (side * (width + step)) / 2;
        let a = 0,
          b = precision;
        while (b - a > 1) {
          const mid = (a + b) / 2;
          point[depth] = volume.coordinate(band + mid / precision);
          const occupied = sample(...point) < -tolerance;
          if (occupied === (i === 1)) a = mid;
          else b = mid;
        }
        return a;
      }
      const left = locate(-1),
        right = locate(1);
      if (Math.abs(left - right) > 1) return;
      fractions.push(
        [Math.min(left, right) - 1, Math.max(left, right) + 2]
          .filter((k) => k > 1 && k < precision - 1)
          .map((k) => k / precision),
      );
    }
    const extraSamples =
      (last - first + 1) *
      (hi[across] - lo[across] - 1) *
      (fractions[0].length + fractions[1].length);
    return { axis: depth, fractions, bands, first, last, extraSamples };
  }
  let total = 0;
  for (const cutter of cutters) {
    const box = cutter.primitive;
    if (box?.kind !== "box") continue;
    const matrix = transformMatrix(cutter.transform).elements;
    const size = [box.width, box.height, box.depth]
      .map((s, i) => s * Math.hypot(matrix[4 * i], matrix[4 * i + 1], matrix[4 * i + 2]))
      .sort((a, b) => a - b);
    if (size[0] >= step) continue;
    if (
      size[1] < 3 * step ||
      box.cornerRadius ||
      cutter.array?.enabled ||
      cutter.booleanModifiers?.some((m) => m.enabled) ||
      [0, 1, 2].some(
        (i) =>
          matrix
            .slice(4 * i, 4 * i + 3)
            .filter((v) => Math.abs(v) > 1e-10 * cutter.transform.scale[i]).length !== 1,
      )
    ) {
      report.skipped++;
      continue;
    }
    const bounds = primitiveWorldBounds(box, cutter.transform);
    const axis = bounds.min.findIndex((v, i) => bounds.max[i] - v < step);
    if (axis === -1) {
      report.skipped++;
      continue;
    }
    // Half-open cells along the split axis, inclusive lattice columns along the others.
    // With face sampling, leave another quarter step beyond the probes
    // so original grid lines near either shoulder can be solved too.
    const lo: Vec3 = [0, 0, 0],
      hi: Vec3 = [0, 0, 0];
    let columns = 1;
    for (let i = 0; i < 3; i++) {
      const pad = i === axis ? (report.refineFaces ? 0.75 : 0.25) : 1;
      const origin = volume.coordinate(0) + centre[i];
      lo[i] = Math.max(0, Math.floor((bounds.min[i] - origin) / step - pad));
      hi[i] = Math.min(n - 1, Math.ceil((bounds.max[i] - origin) / step + pad));
      columns *= Math.max(0, hi[i] - lo[i] + Number(i !== axis));
    }
    if (!columns) continue;
    // At least 2.5 intervals across the slot. Dyadic fractions keep shared
    // sample coordinates identical without an auxiliary lattice or cache.
    const divisions = 2 ** Math.ceil(Math.log2((2.5 * step) / size[0]));
    const extraSamples = columns * (divisions - 1);
    total += extraSamples;
    if (divisions > 16 || total > 4096 || patches.length >= 4)
      throw new Error(
        "Local slot refinement exceeds its limit of four slots, 16 subdivisions or 4,096 extra sample positions. Widen the slot or turn off local refinement.",
      );
    if (patches.some((p) => lo.every((min, i) => min <= p.hi[i] + 1 && hi[i] >= p.lo[i] - 1)))
      throw new Error(
        "Local slot refinement regions overlap. Separate the cuts or turn off local refinement.",
      );
    const patch: Patch = { axis, lo, hi, divisions };
    const info: SlotReport["patches"][number] = {
      cutterId: cutter.id,
      axis,
      divisions,
      extraSamples,
    };
    if (report.refineFaces) {
      const depth = [0, 1, 2].findIndex(
        (i) => Math.abs(matrix[8 + i]) > 1e-10 * cutter.transform.scale[2],
      );
      const faces = faceBands(patch, depth, cutter.transform.position, size[0]);
      if (faces) {
        total += faces.extraSamples;
        if (total > 4096)
          throw new Error(
            "Slot face refinement exceeds 4,096 extra sample positions. Turn off face refinement or export fewer slots.",
          );
        patch.faces = faces;
        info.faces = {
          axis: faces.axis,
          fractions: faces.fractions,
          bands: faces.bands,
          extraSamples: faces.extraSamples,
        };
      }
    }
    patches.push(patch);
    report.patches.push(info);
  }
  if (!patches.length) return;
  // Coarse edges shared with unpatched cells must retain the original
  // ordering, values and interpolation. Local edges use the ordered field.
  function march(columns: Node[][], patch: Patch, emit: Emit) {
    const { divisions, faces } = patch;
    const current = columns.map((c) => c[0]);
    const index = [0, 0, 0];
    for (;;) {
      // All split columns in a prism use the same fractions. Rank is enough
      // for the merge, even with nonuniform depth cuts. Advance the upper transverse
      // corner first to retain the original low-to-high face diagonals.
      let chosen = -1,
        next = divisions + 1;
      for (let j = 0; j < 3; j++) {
        const segments = columns[j].length - 1;
        const t = (index[j] + 1) * (divisions / segments);
        if (index[j] < segments && t <= next) {
          chosen = j;
          next = t;
        }
      }
      if (chosen < 0) return;
      const apex = columns[chosen][++index[chosen]];
      const tet = [...current, apex];
      current[chosen] = apex;
      const inside = tet.filter((p) => p.value < 0);
      if (!inside.length || inside.length === 4) continue;
      const outside = tet.filter((p) => p.value >= 0);
      function edge(a: Node, b: Node): Point {
        if (a.order > b.order) [a, b] = [b, a];
        if (!a.value) return a.point;
        if (!b.value) return b.point;
        const linear = a.value / (a.value - b.value);
        const fine = a.fine || b.fine;
        const t = fine
          ? local(a.point, b.point, a.value, b.value, linear, !!faces)
          : (global?.(a.point, b.point, a.value, b.value, linear) ?? linear);
        const point = a.point.map((v, i) => v + t * (b.point[i] - v)) as Point;
        if (fine) point.normal = gradient(point, step / divisions / 4);
        return point;
      }
      const a = edge(inside[0], outside[0]);
      const ext = outside[0].point,
        int = inside[0].point;
      if (inside.length === 1)
        emit(a, edge(inside[0], outside[1]), edge(inside[0], outside[2]), ext, int);
      else if (outside.length === 1)
        emit(a, edge(inside[1], outside[0]), edge(inside[2], outside[0]), ext, int);
      else {
        const b = edge(inside[0], outside[1]),
          c = edge(inside[1], outside[0]),
          d = edge(inside[1], outside[1]);
        emit(a, b, c, ext, int);
        emit(b, d, c, ext, int);
      }
    }
  }
  function gradient([x, y, z]: Point, h: number): Vec3 {
    const dx = sample(x + h, y, z) - sample(x - h, y, z),
      dy = sample(x, y + h, z) - sample(x, y - h, z),
      dz = sample(x, y, z + h) - sample(x, y, z - h);
    const norm = Math.hypot(dx, dy, dz);
    return norm ? [dx / norm, dy / norm, dz / norm] : volume.normalAt([x, y, z]);
  }
  // Inside a full-width patch the prisms are a regular grid of thin boxes.
  // Remarch these boxes along depth. On unsplit faces the same low-to-high
  // diagonal is used, so either sweep direction agrees with its neighbours.
  function marchFaces(
    patch: Patch,
    faces: NonNullable<Patch["faces"]>,
    origin: Vec3,
    a: Node[],
    b: Node[],
    c: Node[],
    d: Node[],
    emit: Emit,
  ) {
    const { axis, lo, hi, divisions } = patch;
    const depth = faces.axis,
      across = 3 - depth - axis;
    const bottom = depth === (axis + 1) % 3 ? b : c,
      top = bottom === b ? c : b;
    const fractions = faces.fractions[faces.bands.indexOf(origin[depth])];
    function longitudinal(j: number, row: number) {
      const start = (row ? top : a)[j],
        end = (row ? d : bottom)[j];
      const x = origin[axis] * divisions + j,
        y = origin[across] + row;
      const nodes = [start];
      if (x >= faces.first && x <= faces.last && y > lo[across] && y < hi[across]) {
        for (const t of fractions) {
          const point: Point = [start.point[0], start.point[1], start.point[2]];
          point[depth] = volume.coordinate(origin[depth] + t);
          const value = Math.fround(sample(point[0], point[1], point[2]));
          if (Math.abs(value) <= tolerance) point.normal = gradient(point, step / divisions / 4);
          nodes.push({
            point,
            value: Math.abs(value) <= tolerance ? 0 : value,
            order: start.order + t * (end.order - start.order),
            fine: true,
          });
        }
      }
      nodes.push(end);
      return nodes;
    }
    let lower = longitudinal(0, 0),
      upper = longitudinal(0, 1);
    for (let j = 1; j <= divisions; j++) {
      const nextLow = longitudinal(j, 0),
        nextHigh = longitudinal(j, 1);
      march([lower, nextLow, nextHigh], patch, emit);
      march([lower, upper, nextHigh], patch, emit);
      lower = nextLow;
      upper = nextHigh;
    }
  }
  // Include one transition cell beyond the split columns. For face
  // sampling also visit the coarse cells at either end of the width
  // sweep, so both neighbours can solve edges on the last grid line.
  const intersects = (p: Patch, min: Vec3, max: Vec3) =>
    p.lo.every((v, i) => {
      const pad = i !== p.axis || p.faces ? 1 : 0;
      return min[i] < p.hi[i] + pad && max[i] > v - pad;
    });
  return {
    intersects: ({ min, max }) => patches.some((p) => intersects(p, min, max)),
    cell(x, y, z, emit) {
      const origin: Vec3 = [x, y, z];
      const patch = patches.find((p) => intersects(p, origin, [x + 1, y + 1, z + 1]));
      if (!patch) return false;
      report.cells++;
      const { axis, divisions, lo, hi, faces } = patch,
        u = (axis + 1) % 3,
        v = (axis + 2) % 3;
      const split = origin[axis] >= lo[axis] && origin[axis] < hi[axis];
      function column(du: number, dv: number) {
        const pos: Vec3 = [...origin];
        pos[u] += du;
        pos[v] += dv;
        const segments =
          split && pos[u] >= lo[u] && pos[u] <= hi[u] && pos[v] >= lo[v] && pos[v] <= hi[v]
            ? divisions
            : 1;
        const nodes: Node[] = [];
        for (let j = 0; j <= segments; j++) {
          pos[axis] = origin[axis] + j / segments;
          const order = volume.index(...pos),
            point = pos.map((q) => volume.coordinate(q)) as Point;
          const fine = j !== 0 && j !== segments;
          const value = fine
            ? Math.fround(sample(point[0], point[1], point[2]))
            : volume.values[order];
          if (fine && Math.abs(value) <= tolerance)
            point.normal = gradient(point, step / divisions / 4);
          // Near a slot on a grid line even original edges need the
          // bracket solver. An interior node belongs only to this patch.
          const interior = !!faces && pos.every((q, i) => q >= lo[i] && q <= hi[i]);
          nodes.push({
            point,
            order,
            fine: fine || interior,
            value: Math.abs(value) <= tolerance ? 0 : value,
          });
        }
        return nodes;
      }
      const a = column(0, 0),
        b = column(1, 0),
        c = column(0, 1),
        d = column(1, 1);
      if (
        split &&
        faces &&
        faces.bands.includes(origin[faces.axis]) &&
        origin[u] >= lo[u] &&
        origin[u] < hi[u] &&
        origin[v] >= lo[v] &&
        origin[v] < hi[v]
      ) {
        marchFaces(patch, faces, origin, a, b, c, d, emit);
      } else {
        march([a, b, d], patch, emit);
        march([a, c, d], patch, emit);
      }
      return true;
    },
  };
}
