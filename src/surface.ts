import type { Material } from "three";
import { BufferAttribute, BufferGeometry, Group, Matrix3, Matrix4, Mesh, Vector3 } from "three";
import { ChunkBatches } from "./chunk-batches";
import { ChunkSpatialIndex } from "./chunk-spatial-index";
import { type ChunkUpdate, meshCornerCount } from "./mesh";

/** One draw mesh per nonempty chunk. Only updated chunks get new GPU attributes. */
export class ChunkSurface {
  readonly group = new Group();
  revision = 0;
  // Unpainted, unmasked layers need no attribute work for plain geometry.
  // Imported or reused attributes still require the usual full scan.
  attributeRevision = 0;
  readonly publishedAt = new WeakMap<BufferGeometry, number>();
  readonly spatial = new ChunkSpatialIndex();
  private batches?: ChunkBatches;
  private readonly meshes = new Map<number, Mesh>();
  constructor(
    private readonly material: Material,
    private readonly castReceiveShadows = false,
  ) {
    this.group.name = "SDF Sculpture";
  }
  chunkMesh(id: number): Mesh | undefined {
    return this.meshes.get(id);
  }
  get batchBytes() {
    return this.batches?.bytes ?? 0;
  }
  renderBatched(draw: () => void, headroom: () => number, build = true, automatic = false) {
    if (!this.batches) {
      if (!build) return draw();
      this.batches = new ChunkBatches(this.material, automatic);
      for (const [id, mesh] of this.meshes) this.batches.update(id, mesh);
    }
    this.batches.render(draw, headroom, build);
  }
  releaseBatches() {
    this.batches?.clear();
    this.batches = undefined;
  }
  clear(): void {
    this.releaseBatches();
    this.group.clear();
    this.meshes.clear();
    this.spatial.clear();
    this.revision++;
  }
  update(updates: ChunkUpdate[]): void {
    if (updates.length) this.revision++;
    // Refit the affected branches until a membership change requires
    // rebalancing. A single full rebuild then covers the rest of this batch.
    let rebuild = false;
    for (const { id, geometry } of updates) {
      this.publishedAt.set(geometry, this.revision);
      if (geometry.hasAttribute("color") || geometry.hasAttribute("sculptMaskWeight"))
        this.attributeRevision = this.revision;
      let mesh = this.meshes.get(id);
      if (!geometry.getAttribute("position").count) {
        if (mesh) {
          if (!rebuild && !this.spatial.remove(mesh)) rebuild = true;
          this.batches?.update(id, mesh, true);
          this.group.remove(mesh);
          this.meshes.delete(id);
        }
        continue;
      }
      if (mesh) {
        mesh.geometry = geometry;
        if (!rebuild && !this.spatial.refit(mesh)) rebuild = true;
      } else {
        mesh = new Mesh(geometry, this.material);
        mesh.castShadow = this.castReceiveShadows;
        mesh.receiveShadow = this.castReceiveShadows;
        mesh.name = `Chunk ${id}`;
        this.meshes.set(id, mesh);
        this.group.add(mesh);
        if (!rebuild && !this.spatial.insert(mesh)) rebuild = true;
      }
      this.batches?.update(id, mesh);
    }
    if (updates.length && rebuild) this.spatial.rebuild(this.meshes.values());
  }
}
/** Flatten every visible chunk into one world-space export mesh, including smooth normals. */
export function buildExportMesh(
  group: Group,
  material: Material,
  space: "world" | "local" = "world",
): Mesh {
  group.updateWorldMatrix(true, true);
  const toExport = space === "local" ? group.matrixWorld.clone().invert() : new Matrix4();
  const chunks: Mesh[] = [];
  group.traverseVisible((object) => {
    if (object instanceof Mesh) chunks.push(object);
  });
  const count = chunks.reduce((sum, mesh) => sum + meshCornerCount(mesh.geometry), 0);
  const positions = new Float32Array(count * 3),
    normals = new Float32Array(count * 3);
  const point = new Vector3(),
    normal = new Vector3(),
    matrix = new Matrix3();
  let offset = 0;
  for (const mesh of chunks) {
    const p = mesh.geometry.getAttribute("position"),
      n = mesh.geometry.getAttribute("normal"),
      localMatrix = new Matrix4().multiplyMatrices(toExport, mesh.matrixWorld);
    matrix.getNormalMatrix(localMatrix);
    const index = mesh.geometry.index;
    const corners = meshCornerCount(mesh.geometry);
    for (let i = 0; i < corners; i++) {
      const vertex = index?.getX(i) ?? i;
      point.fromBufferAttribute(p, vertex).applyMatrix4(localMatrix);
      normal.fromBufferAttribute(n, vertex).applyNormalMatrix(matrix);
      point.toArray(positions, offset);
      normal.toArray(normals, offset);
      offset += 3;
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new BufferAttribute(normals, 3));
  const mesh = new Mesh(geometry, material);
  mesh.name = "SDF Sculpture";
  return mesh;
}
