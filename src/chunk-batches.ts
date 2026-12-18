import { Box3, BufferAttribute, BufferGeometry, type Material, type Mesh, Sphere } from "three";
import { sparsePageCoordinates, sparsePageId } from "./sparse-sdf";

const MAX_BYTES = 24 * 1024 ** 2;
const MAX_TILE_BYTES = 1024 ** 2;
const STABLE_FRAMES = 12;

type Tile = {
  members: Set<Mesh>;
  ready: number;
  batch?: { geometry: BufferGeometry; bytes: number; first: Mesh; original: BufferGeometry };
  drawing?: boolean;
};

// Chunk IDs encode signed global block coordinates. Eight adjacent blocks
// stay together across lattice growth. An edit invalidates just its own tile.
function tileKey(id: number) {
  const [x, y, z] = sparsePageCoordinates(id);
  return sparsePageId(x >> 1, y >> 1, z >> 1);
}

function compatible(mesh: Mesh, material: Material) {
  const g = mesh.geometry;
  // Only the mesher's immutable, layer-local attributes are safe to copy.
  // Paint and mask attributes can change independently of publication.
  if (
    !mesh.visible ||
    mesh.material !== material ||
    !mesh.frustumCulled ||
    !mesh.matrixAutoUpdate ||
    mesh.position.lengthSq() ||
    mesh.quaternion.w !== 1 ||
    mesh.quaternion.x ||
    mesh.quaternion.y ||
    mesh.quaternion.z ||
    mesh.scale.x !== 1 ||
    mesh.scale.y !== 1 ||
    mesh.scale.z !== 1 ||
    mesh.layers.mask !== 1 ||
    mesh.renderOrder ||
    g.groups.length ||
    g.drawRange.start ||
    g.drawRange.count !== Infinity
  )
    return false;
  for (const name in g.attributes) if (name !== "normal" && name !== "position") return false;
  const { position, normal } = g.attributes;
  return (
    position instanceof BufferAttribute &&
    normal instanceof BufferAttribute &&
    position.itemSize === 3 &&
    normal.itemSize === 3 &&
    position.count === normal.count &&
    !position.normalized &&
    !normal.normalized &&
    position.array instanceof Float32Array &&
    normal.array instanceof Float32Array &&
    (!g.index || g.index.array instanceof Uint16Array)
  );
}

function merge(tile: Tile, material: Material, available: number) {
  let vertices = 0,
    corners = 0;
  const first = tile.members.values().next().value;
  if (!first || tile.members.size < 2) return;
  const indexed = !!first.geometry.index;
  for (const mesh of tile.members) {
    if (!compatible(mesh, material) || indexed !== !!mesh.geometry.index) return;
    vertices += mesh.geometry.attributes.position.count;
    corners += mesh.geometry.index?.count ?? 0;
  }
  const bytes = vertices * 24 + corners * 2;
  if (bytes > MAX_TILE_BYTES || bytes > available || (indexed && vertices > 65535)) return;
  const positions = new Float32Array(vertices * 3),
    normals = new Float32Array(vertices * 3),
    indices = indexed ? new Uint16Array(corners) : undefined,
    box = new Box3();
  let base = 0,
    offset = 0;
  for (const { geometry: g } of tile.members) {
    positions.set(g.attributes.position.array, base * 3);
    normals.set(g.attributes.normal.array, base * 3);
    if (indices && g.index) for (const i of g.index.array) indices[offset++] = base + i;
    if (!g.boundingBox) g.computeBoundingBox();
    if (g.boundingBox) box.union(g.boundingBox);
    base += g.attributes.position.count;
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new BufferAttribute(normals, 3));
  if (indices) geometry.setIndex(new BufferAttribute(indices, 1));
  geometry.boundingBox = box;
  geometry.boundingSphere = box.getBoundingSphere(new Sphere());
  return { geometry, bytes, first, original: first.geometry };
}

/** Render-only cache for one sparse layer. The ordinary chunks own all edit,
 * spatial query, preview, export and history state between synchronous draws. */
export class ChunkBatches {
  private tiles = new Map<number, Tile>();
  private frame = 0;
  bytes = 0;
  constructor(private readonly material: Material) {}
  private drop(tile: Tile) {
    if (!tile.batch) return;
    this.bytes -= tile.batch.bytes;
    tile.batch.geometry.dispose();
    tile.batch = undefined;
  }
  update(id: number, mesh: Mesh, remove = false) {
    const key = tileKey(id);
    let tile = this.tiles.get(key);
    if (!tile) {
      if (remove) return;
      tile = { members: new Set(), ready: 0 };
      this.tiles.set(key, tile);
    }
    this.drop(tile);
    if (remove) tile.members.delete(mesh);
    else tile.members.add(mesh);
    if (!tile.members.size) this.tiles.delete(key);
    tile.ready = this.frame + STABLE_FRAMES;
  }
  clear() {
    for (const tile of this.tiles.values()) this.drop(tile);
    this.tiles.clear();
  }
  // Admission must run with the original chunk geometries still attached.
  private prepare(headroom: () => number) {
    const deadline = performance.now() + 0.6;
    let attempts = 0,
      available: number | undefined;
    for (const tile of this.tiles.values()) {
      if (tile.batch || tile.ready > this.frame) continue;
      if (attempts >= 3 || performance.now() >= deadline) break;
      tile.ready = Infinity;
      if (tile.members.size < 2) continue;
      attempts++;
      available ??= Math.min(MAX_BYTES - this.bytes, headroom());
      try {
        tile.batch = merge(tile, this.material, available);
      } catch (error) {
        // Failure to allocate a redundant buffer must leave the surface usable.
        if (!(error instanceof RangeError)) throw error;
        break;
      }
      if (tile.batch) {
        this.bytes += tile.batch.bytes;
        available -= tile.batch.bytes;
      }
    }
  }
  render(draw: () => void, headroom: () => number, build: boolean) {
    this.frame++;
    if (this.material.transparent) return draw();
    if (build && this.bytes < MAX_BYTES) this.prepare(headroom);
    try {
      for (const tile of this.tiles.values()) {
        const batch = tile.batch;
        if (!batch) continue;
        let valid = true;
        for (const mesh of tile.members) {
          if (
            !compatible(mesh, this.material) ||
            mesh.castShadow !== batch.first.castShadow ||
            mesh.receiveShadow !== batch.first.receiveShadow
          ) {
            valid = false;
            break;
          }
        }
        if (!valid) {
          this.drop(tile);
          tile.ready = this.frame + STABLE_FRAMES;
          continue;
        }
        // Keep the scene graph intact and restore it even on a failed submission.
        tile.drawing = true;
        batch.first.geometry = batch.geometry;
        for (const mesh of tile.members) mesh.visible = mesh === batch.first;
      }
      draw();
    } finally {
      for (const tile of this.tiles.values())
        if (tile.drawing && tile.batch) {
          tile.batch.first.geometry = tile.batch.original;
          for (const mesh of tile.members) mesh.visible = true;
          tile.drawing = false;
        }
    }
  }
}
