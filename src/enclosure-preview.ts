import {
  type BufferGeometry,
  EdgesGeometry,
  Float32BufferAttribute,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshStandardMaterial,
} from "three";
import { partSources } from "./assembly";
import { BooleanComposite } from "./compositor";
import type { IndependentLayers } from "./independent-layers";
import { LayerStack, SculptProject } from "./layers";

export type EnclosureView = "Solid" | "X-ray" | "Technical";
const noPick = () => {};
export function ghost(geometry: BufferGeometry, color: number, radius = 0) {
  const mesh = new Mesh(
    geometry,
    new MeshStandardMaterial({
      color,
      transparent: true,
      depthWrite: false,
      roughness: 0.76,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    }),
  );
  // Suppress coplanar diagonals and the individual facets around round profiles.
  const edges = new EdgesGeometry(geometry, 25);
  // A curved box has no sharp vertical edges. Join its rims once per bend.
  if (radius > 0) {
    geometry.computeBoundingBox();
    const { x, y, z } = geometry.boundingBox!.max;
    const inset = radius * (1 - Math.SQRT1_2);
    const points = Array.from(edges.getAttribute("position").array);
    for (const a of [-1, 1])
      for (const b of [-1, 1]) {
        const u = a * (x - inset),
          v = b * (z - inset);
        points.push(u, -y, v, u, y, v);
      }
    edges.setAttribute("position", new Float32BufferAttribute(points, 3));
  }
  const lines = new LineSegments(
    edges,
    new LineBasicMaterial({
      color,
      transparent: true,
      depthWrite: false,
    }),
  );
  mesh.raycast = lines.raycast = noPick;
  mesh.renderOrder = 10;
  lines.renderOrder = 11;
  mesh.add(lines);
  return mesh;
}
export function styleGhost(group: Group, mode: EnclosureView) {
  for (const item of group.children) {
    const mesh = item as ReturnType<typeof ghost>;
    const lines = mesh.children[0] as LineSegments<EdgesGeometry, LineBasicMaterial>;
    mesh.material.visible = mode !== "Technical";
    mesh.material.opacity = mode === "Solid" ? 0.31 : 0.12;
    mesh.material.depthTest = lines.material.depthTest = mode !== "X-ray";
    lines.material.opacity = mode === "X-ray" ? 0.8 : 1;
  }
}
export function disposeGhost(group: Group) {
  group.removeFromParent();
  group.traverse((item) => {
    if (item instanceof Mesh || item instanceof LineSegments) {
      item.geometry.dispose();
      item.material.dispose();
    }
  });
  group.clear();
}

/** Only the two proposed parts, sampled independently from the isolated dry run.
 * These meshes are presentation-only and never installed in the source project. */
export class SolidPreview {
  readonly group = new Group();
  private readonly fields: BooleanComposite[] = [];
  private readonly materials: MeshStandardMaterial[] = [];
  private disposed = false;
  constructor(
    private readonly editor: IndependentLayers,
    private readonly current: () => boolean,
  ) {}
  private bytes() {
    return this.fields.reduce((n, c) => n + c.trackedBytes, 0);
  }
  async build(
    stack: LayerStack,
    ids: string[],
    stagingBytes: number,
    progress?: (completed: number, total: number) => void,
  ) {
    const editor = this.editor;
    const remaining = () =>
      256 * 1024 ** 2 -
      editor.trackedBytes -
      editor.composite.trackedBytes -
      stagingBytes -
      this.bytes();
    let spacing = 0;
    for (const [index, id] of ids.entries()) {
      if (this.disposed || !this.current()) throw new Error("Preview cancelled.");
      progress?.(index, ids.length);
      if (remaining() < 8 * 1024 ** 2) throw new Error("Low preview memory.");
      const sources = partSources(stack, id);
      const project = new SculptProject(new LayerStack(sources), editor.project.settings);
      const material = new MeshStandardMaterial({
        color: index === 0 ? 0x77c7b7 : 0xb7ded1,
        roughness: 0.72,
      });
      this.materials.push(material);
      const c = new BooleanComposite(
        project,
        material,
        96,
        material,
        () => !this.disposed && this.current(),
      );
      this.fields.push(c);
      c.availableBytes = () => remaining() + c.trackedBytes;
      await c.flush();
      if (this.disposed || !this.current() || !c.stats) throw new Error("Preview unavailable.");
      spacing = Math.max(spacing, c.stats.step * editor.display.precision.millimetresPerUnit);
      this.group.add(c.group);
      progress?.(index + 1, ids.length);
    }
    this.group.traverse((o) => {
      o.raycast = noPick;
    });
    this.group.userData.previewOnly = true;
    return spacing;
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.group.removeFromParent();
    for (const c of this.fields) c.dispose();
    for (const m of this.materials) m.dispose();
  }
}
