import assert from "node:assert/strict";
import { Ray, Vector3 } from "three";
import { partSources } from "../../work/test-build/assembly.mjs";
import { prepareComposite } from "../../work/test-build/compositor.mjs";
import { DEFAULT_ENCLOSURE } from "../../work/test-build/enclosure-recipe.mjs";
import { createHeadlessEditor } from "../headless-enclosure.mjs";

// A genuine sub-grid slot. Keep the actual STL, even when the report correctly
// warns that the intended through opening never reached the printed mesh.
export async function slotFixture(offsetMM = 0, depthShiftMM = 0) {
  const { layers, api } = createHeadlessEditor();
  const result = await api.enclosure.create(
    {
      ...DEFAULT_ENCLOSURE,
      innerWidthMm: 48,
      innerDepthMm: 12 + 2 * depthShiftMM,
      innerHeightMm: 8,
      wallThicknessMm: 2,
      floorThicknessMm: 2,
      cornerRadiusMm: 0,
      lid: { ...DEFAULT_ENCLOSURE.lid, clearanceMm: 0.3, thicknessMm: 2, lipDepthMm: 2 },
    },
    { expectedRevision: api.revision },
  );
  assert(result.ok, JSON.stringify(result));
  const { base, lid } = result.value.partIds;
  const feature = await api.enclosure.setFeature(
    base,
    lid,
    {
      kind: "cutout",
      name: "Fine slot",
      anchor: "enclosure.base.wall.front",
      shape: "rectangle",
      uMm: offsetMM,
      vMm: 3,
      widthMm: 0.1,
      heightMm: 2,
      insetMm: 0,
    },
    { expectedRevision: api.revision },
  );
  assert(feature.ok, JSON.stringify(feature));
  const field = prepareComposite(partSources(layers.project.layerStack, base));
  for (const z of [6, 7, 8])
    assert(field(offsetMM / 100, 0, (z + depthShiftMM) / 100) > 0, "Source channel must be open");
  layers.setNodeFlag(lid, "visible", false);
  layers.select(base);
  // Match desktop saves. The cutter was inserted ahead of the lid, so
  // deriving colours from layer order again at reopen would change its paint.
  layers.project.displayPreferences = layers.display.snapshot(
    layers.project.id,
    layers.project.layerStack.layers,
  );
  return layers;
}

/** Probe actual triangles in millimetres, independent of the recipe report.
 * Clip only by triangle bounds. Check both interior and material witnesses. */
export function inspectSlot(
  p,
  centre = new Vector3(),
  open = true,
  offsetMM = 0,
  depthShiftMM = 0,
) {
  centre = centre.clone();
  centre.x += offsetMM;
  centre.z += depthShiftMM;
  const a = new Vector3(),
    b = new Vector3(),
    c = new Vector3(),
    h = new Vector3(),
    faces = [];
  for (let i = 0; i < p.length; i += 9) {
    a.fromArray(p, i).sub(centre);
    b.fromArray(p, i + 3).sub(centre);
    c.fromArray(p, i + 6).sub(centre);
    if (
      Math.max(a.z, b.z, c.z) < 5.8 ||
      Math.min(a.x, b.x, c.x) > 0.2 ||
      Math.max(a.x, b.x, c.x) < -0.2 ||
      Math.min(a.y, b.y, c.y) > 1.4 ||
      Math.max(a.y, b.y, c.y) < -1.4
    )
      continue;
    faces.push([a.clone(), b.clone(), c.clone()]);
  }
  function hits(axis, x, y, z, limit) {
    const o = new Vector3(x, y, z),
      ray = new Ray(o, new Vector3().setComponent(axis, 1)),
      hits = [];
    for (const [a, b, c] of faces)
      if (ray.intersectTriangle(a, b, c, false, h) && h.getComponent(axis) <= limit)
        hits.push(h.getComponent(axis));
    hits.sort((a, b) => a - b);
    return hits.filter((t, i) => !i || t - hits[i - 1] > 1e-5);
  }

  let rays = 0;
  for (const x of [-0.049, -0.04, -0.02, 0, 0.02, 0.04, 0.049])
    for (let i = -19; i <= 19; i++) {
      const crossings = hits(2, x, i / 20, 5.9, 8.1);
      assert.equal(
        crossings.length,
        open ? 0 : 2,
        "unexpected material on through ray at " + x + ", " + i / 20,
      );
      rays++;
    }
  for (const x of [-0.06, 0.06]) assert.equal(hits(2, x, 0, 5.9, 8.1).length, 2);
  for (const y of [-1.3, 1.3]) assert.equal(hits(2, 0, y, 5.9, 8.1).length, 2);
  const sections = [0.05, 0.5, 0.85, 0.95].map((depth) => {
    const z = 8 - depth * 2;
    const w = hits(0, -0.2, 0, z, 0.2),
      h = hits(1, 0, -1.4, z, 1.4);
    if (open && depth === 0.95 && (w.length !== 2 || h.length !== 2))
      return { depth, ambiguous: true, widthHits: w, heightHits: h };
    assert.equal(w.length, open ? 2 : 0);
    assert.equal(h.length, open ? 2 : 0);
    if (!open) return { depth, blocked: true };
    const width = w[1] - w[0],
      height = h[1] - h[0];
    if (depth === 0.5 || depth === 0.85) {
      assert(Math.abs(width - 0.1) < 0.0001);
      assert(Math.abs(height - 2) < 0.0001);
    }
    return { depth, width, height };
  });
  // Identify slender triangles near the slot as well as open or closed rays.
  let minAltitudeMM = Infinity,
    slender = 0;
  const ab = new Vector3(),
    ac = new Vector3();
  for (const [a, b, c] of faces) {
    const longest = Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a));
    const h = ab.subVectors(b, a).cross(ac.subVectors(c, a)).length() / longest;
    assert(h > 0);
    minAltitudeMM = Math.min(minAltitudeMM, h);
    if (longest / h > 1000) slender++;
  }
  // Record both mouths more densely than the desktop review lines.
  const profile = [];
  if (open)
    for (const d of [
      0.0001, 0.0005, 0.001, 0.003, 0.005, 0.01, 0.02, 0.03, 0.04, 0.05, 0.075, 0.1, 0.125, 0.15,
      0.2, 0.25, 0.3,
    ]) {
      for (const inner of [false, true]) {
        const z = inner ? 6 + d : 8 - d;
        const w = hits(0, -0.2, 0, z, 0.2),
          h = hits(1, 0, -1.4, z, 1.4);
        profile.push({
          inner,
          fromFaceMM: d,
          width: w.length === 2 ? w[1] - w[0] : null,
          height: h.length === 2 ? h[1] - h[0] : null,
          widthHits: w,
          heightHits: h,
        });
      }
    }
  return { rays, open, sections, profile, nearbyTriangles: faces.length, minAltitudeMM, slender };
}

// Require two crossings, including their locations. Retain the sub-0.001 mm
// profile in the report as evidence of rounding at the very edge.
export function verifySlotFaces(slot) {
  assert.equal(slot.profile.length, 34);
  for (const s of slot.sections) {
    assert(Math.abs(s.width - 0.1) < 0.0001 && Math.abs(s.height - 2) < 0.0001, JSON.stringify(s));
  }
  for (const s of slot.profile) {
    if (s.fromFaceMM < 0.001) continue;
    assert(Math.abs(s.width - 0.1) < 0.0001 && Math.abs(s.height - 2) < 0.0001, JSON.stringify(s));
    for (const [hits, half] of [
      [s.widthHits, 0.05],
      [s.heightHits, 1],
    ]) {
      assert.equal(hits.length, 2, JSON.stringify(s));
      assert(
        Math.abs(hits[0] + half) < 0.0001 && Math.abs(hits[1] - half) < 0.0001,
        JSON.stringify(s),
      );
    }
  }
}
