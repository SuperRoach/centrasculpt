// Weld only byte-identical Float32 positions. No tolerance can hide a crack.
export function auditDetail(parts) {
  const vertices = new Map(),
    edges = new Map();
  let triangles = 0,
    collapsed = 0,
    normalConflicts = 0,
    paintConflicts = 0;
  for (const { geometry: g, kind } of parts) {
    if (!g) continue;
    const p = g.attributes.position.array,
      n = g.attributes.normal.array,
      c = g.attributes.color?.array;
    const ids = new Uint32Array(p.length / 3);
    for (let i = 0; i < p.length; i += 3) {
      const pos = `${p[i]},${p[i + 1]},${p[i + 2]}`;
      const prev = vertices.get(pos);
      if (prev) {
        ids[i / 3] = prev.id;
        for (let j = 0; j < 3; j++) {
          if (n[i + j] !== prev.n[prev.offset + j]) normalConflicts++;
          if (c?.[i + j] !== prev.c?.[prev.offset + j]) paintConflicts++;
        }
      } else {
        ids[i / 3] = vertices.size;
        vertices.set(pos, { id: vertices.size, n, c, offset: i });
      }
    }
    const index = g.index?.array;
    const id = (i) => ids[index ? index[i] : i];
    const edge = (a, b) => {
      const key = Math.min(a, b) * 10000000 + Math.max(a, b);
      const e = edges.get(key);
      if (!e) edges.set(key, { kind, count: 1, sign: a > b ? 1 : -1, join: false });
      else {
        e.count++;
        e.sign += a > b ? 1 : -1;
        if (kind !== e.kind && (kind === "transition" || e.kind === "transition"))
          e.join = kind === "fine" || e.kind === "fine" ? "inner" : "outer";
      }
    };
    for (let i = 0; i < (index?.length ?? ids.length); i += 3) {
      const a = id(i),
        b = id(i + 1),
        c = id(i + 2);
      triangles++;
      if (a === b || b === c || c === a) {
        collapsed++;
        continue;
      }
      edge(a, b);
      edge(b, c);
      edge(c, a);
    }
  }
  let open = 0,
    nonmanifold = 0,
    winding = 0,
    inner = 0,
    outer = 0;
  for (const e of edges.values()) {
    if (e.count === 1) open++;
    else if (e.count !== 2) nonmanifold++;
    else if (e.sign) winding++;
    if (e.join === "inner") inner++;
    if (e.join === "outer") outer++;
  }
  return {
    triangles,
    inner,
    outer,
    errors: { open, nonmanifold, winding, collapsed, normalConflicts, paintConflicts },
  };
}
