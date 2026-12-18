import { BufferAttribute, BufferGeometry } from "three";
import type { AdaptiveRecord } from "./adaptive-record";
import type { LayerRuntime } from "./independent-layers";
import type { ChunkUpdate } from "./mesh";
import type { Bounds } from "./sdf";

export type Part = {
  kind: "source" | "coarse" | "transition" | "fine";
  cells: Bounds;
  geometry?: BufferGeometry;
};

const empty = new BufferGeometry();
empty.setAttribute("position", new BufferAttribute(new Float32Array(0), 3));

// Replace the contents of the layer's existing pick/render group. The coarse
// mesher retains its original chunks for rollback. The mixed view borrows
// untouched chunks and owns only coarse fragments, transitions and fine blocks.
export class AdaptiveSurface {
  private constructor(
    private readonly runtime: LayerRuntime,
    readonly parts: Part[],
    readonly factor: number,
    public triangles: number,
    public record: AdaptiveRecord | undefined,
    public editing: boolean,
  ) {}
  static install(
    runtime: LayerRuntime,
    parts: Part[],
    factor: number,
    count: number,
    editing: boolean,
  ) {
    const view = new AdaptiveSurface(
      runtime,
      parts.slice(),
      factor,
      count,
      runtime.layer.adaptive,
      editing,
    );
    runtime.adaptiveSurface?.release(false);
    runtime.surface.clear();
    runtime.adaptiveSurface = view;
    view.update(count);
    return view;
  }
  update(count: number) {
    this.triangles = count;
    const updates: ChunkUpdate[] = [];
    const { surface } = this.runtime;
    for (let id = 0; id < this.parts.length; id++) {
      const part = this.parts[id];
      if (surface.chunkMesh(id)?.geometry !== part.geometry)
        updates.push({ id, geometry: part.geometry ?? empty, bounds: part.cells });
    }
    if (updates.length) {
      surface.update(updates);
      surface.group.updateWorldMatrix(true, true);
    }
  }
  // After a session only immutable project data and draw buffers survive.
  get ownedBytes() {
    if (this.editing) return 0; // already charged by the live edit
    let bytes = this.parts.length * 512;
    for (const { kind, geometry: g } of this.parts)
      if (kind !== "source" && g) {
        for (const name in g.attributes) bytes += g.attributes[name].array.byteLength;
        bytes += g.index?.array.byteLength ?? 0;
      }
    return bytes;
  }
  exportUpdates() {
    if (this.editing || !this.record || this.record !== this.runtime.layer.adaptive)
      throw Error("Finish the local detail brush before exporting.");
    return this.parts.flatMap(({ geometry }) => (geometry ? [{ geometry }] : []));
  }
  release(restore = true) {
    const r = this.runtime;
    if (r.adaptiveSurface !== this) return;
    r.adaptiveSurface = undefined;
    if (restore) {
      r.surface.clear();
      r.surface.update(r.mesher.snapshotUpdates());
      r.surface.group.updateWorldMatrix(true, true);
    }
    for (const part of this.parts) if (part.kind !== "source") part.geometry?.dispose();
    this.parts.length = 0;
  }
}
