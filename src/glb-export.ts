import {
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  Mesh,
  MeshStandardMaterial,
  Vector3,
} from "three";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import type { ExportMeshStats, ExportQuality, ExportSource } from "./export-mesh";
import {
  ExportWork,
  exportAdmission,
  exportCornerCount,
  exportVertexBase,
  initialMeshStats,
  optimiseExportMesh,
} from "./export-mesh";
import { transformMatrix } from "./transform";

const clayColour = "#afbd94";
const surface = { roughness: 0.68, metalness: 0.03 };
// Vertex RGB already includes the underlying swatch, so use a white multiplier.
function materialColour(source: ExportSource, painted: boolean) {
  return painted ? undefined : (source.baseColour ?? clayColour);
}
export type GlbExportResult = {
  data: ArrayBuffer;
  stats: ExportMeshStats[];
  milliseconds: number;
  estimatedBytes: number;
  geometryBytes: number;
  backend: "worker" | "cooperative";
  timings?: Record<string, number>;
};
/** Entire preparation and GLB packing run in a browser Worker in the application. */
export async function encodeExport(
  sources: ExportSource[],
  quality: ExportQuality,
  maxBytes: number,
  work = new ExportWork(),
): Promise<GlbExportResult> {
  const start = performance.now(),
    admission = exportAdmission(sources, quality, maxBytes);
  if (quality === "fast")
    return packFastGlb(sources, maxBytes, work, start, admission.estimatedBytes);
  const group = new Group(),
    materials = new Map<string | undefined, MeshStandardMaterial>(),
    stats: ExportMeshStats[] = [];
  let geometryBytes = 0,
    optimiserMs = 0;
  group.name = "Pliant";
  try {
    for (let i = 0; i < sources.length; i++) {
      const optimiseStart = performance.now();
      const result = await optimiseExportMesh(sources[i], quality, work);
      optimiserMs += performance.now() - optimiseStart;
      if (!result.stats.triangles) continue;
      const geometry = new BufferGeometry();
      geometry.setAttribute("position", new BufferAttribute(result.positions, 3));
      geometry.setAttribute("normal", new BufferAttribute(result.normals, 3));
      if (result.colours) geometry.setAttribute("color", new BufferAttribute(result.colours, 3));
      if (result.indices) geometry.setIndex(new BufferAttribute(result.indices, 1));
      geometryBytes +=
        result.positions.byteLength +
        result.normals.byteLength +
        (result.colours?.byteLength ?? 0) +
        (result.indices?.byteLength ?? 0);
      const colour = materialColour(sources[i], !!result.colours);
      let material = materials.get(colour);
      if (!material) {
        material = new MeshStandardMaterial({
          color: colour ?? 0xffffff,
          vertexColors: colour === undefined,
          ...surface,
        });
        materials.set(colour, material);
      }
      const mesh = new Mesh(geometry, material),
        t = result.transform;
      mesh.name = result.name;
      if (result.layerId) mesh.userData.layerId = result.layerId;
      mesh.position.fromArray(t.position);
      mesh.rotation.set(...t.rotation, "XYZ");
      mesh.scale.fromArray(t.scale);
      group.add(mesh);
      stats.push(result.stats);
      await work.pause("Preparing GLB", i + 1, sources.length);
    }
    if (!group.children.length) throw new Error("No valid triangles to export.");
    work.check();
    work.progress({ stage: "Packing GLB", completed: 0, total: 1 });
    const packingStart = performance.now();
    const data = await new GLTFExporter().parseAsync(group, { binary: true, onlyVisible: true });
    work.check();
    if (!(data instanceof ArrayBuffer)) throw new Error("GLB encoder returned invalid data.");
    if (data.byteLength > maxBytes)
      throw new Error("GLB exceeds the export memory limit. Export fewer layers.");
    return {
      data,
      timings: { optimiserMs, packingMs: performance.now() - packingStart },
      stats,
      milliseconds: performance.now() - start,
      estimatedBytes: admission.estimatedBytes,
      geometryBytes,
      backend: "cooperative",
    };
  } finally {
    for (const mesh of group.children) if (mesh instanceof Mesh) mesh.geometry.dispose();
    for (const material of materials.values()) material.dispose();
  }
}

/** Fast has one non-indexed triangle primitive per layer. Write its Float32
 * vectors into the final GLB without building temporary Three meshes or Blobs. */
async function packFastGlb(
  sources: ExportSource[],
  maxBytes: number,
  work: ExportWork,
  start: number,
  estimatedBytes: number,
): Promise<GlbExportResult> {
  const layers = [],
    meshes = [],
    nodes = [],
    accessors: {
      bufferView: number;
      componentType: number;
      count: number;
      type: string;
      min?: number[];
      max?: number[];
    }[] = [],
    bufferViews: { buffer: number; byteOffset: number; byteLength: number; target: number }[] = [];
  const materials: (string | undefined)[] = [];
  const normal = new Vector3();
  let geometryBytes = 0;
  for (const source of sources) {
    const min = [Infinity, Infinity, Infinity],
      max = [-Infinity, -Infinity, -Infinity];
    let count = 0,
      normalize = false;
    for (const chunk of source.chunks) {
      for (let i = 0, n = exportCornerCount(chunk); i < n; i++, count++) {
        if (count % 4096 === 0) await work.pause("Preparing GLB", layers.length, sources.length);
        const at = (chunk.indices?.[i] ?? i) * 3;
        const length = normal.fromArray(chunk.normals, at).length();
        if (!Number.isFinite(length)) throw new Error("Non-finite export attributes.");
        // Match GLTFExporter: one out-of-tolerance normal normalizes the layer.
        if (Math.abs(length - 1) > 0.0005) normalize = true;
        for (let a = 0; a < 3; a++) {
          const value = chunk.positions[at + a];
          if (!Number.isFinite(value)) throw new Error("Non-finite export attributes.");
          min[a] = Math.min(min[a], value);
          max[a] = Math.max(max[a], value);
        }
      }
    }
    if (!count) continue;
    const painted = source.chunks.some((c) => c.colours);
    const vector = (bounds?: { min: number[]; max: number[] }) => {
      const byteLength = count * 12;
      const bufferView = bufferViews.length;
      bufferViews.push({ buffer: 0, byteOffset: geometryBytes, byteLength, target: 34962 });
      geometryBytes += byteLength;
      return (
        accessors.push({ bufferView, componentType: 5126, count, type: "VEC3", ...bounds }) - 1
      );
    };
    layers.push({ source, normalize, count, painted, offset: geometryBytes });
    const attributes = {
      POSITION: vector({ min, max }),
      NORMAL: vector(),
      COLOR_0: painted ? vector() : undefined,
    };
    const matrix = transformMatrix(source.transform).toArray();
    if (!matrix.every(Number.isFinite)) throw new Error("Invalid GLB transform.");
    nodes.push({
      name: source.name,
      matrix,
      mesh: meshes.length,
      extras: source.layerId ? { layerId: source.layerId } : undefined,
    });
    const colour = materialColour(source, painted);
    if (!materials.includes(colour)) materials.push(colour);
    meshes.push({ primitives: [{ attributes, material: materials.indexOf(colour) }] });
  }
  const packingStart = performance.now();
  work.progress({ stage: "Packing GLB", completed: 0, total: layers.length });
  work.check();
  const json = new TextEncoder().encode(
    JSON.stringify({
      asset: { version: "2.0", generator: "Pliant" },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ name: "Pliant", children: nodes.map((_, i) => i + 1) }, ...nodes],
      meshes,
      accessors,
      bufferViews,
      buffers: [{ byteLength: geometryBytes }],
      materials: materials.map((colour) => ({
        pbrMetallicRoughness: {
          baseColorFactor: colour === undefined ? undefined : [...new Color(colour).toArray(), 1],
          metallicFactor: surface.metalness,
          roughnessFactor: surface.roughness,
        },
      })),
    }),
  );
  const jsonSize = Math.ceil(json.byteLength / 4) * 4,
    binary = 28 + jsonSize;
  if (binary + geometryBytes > maxBytes)
    throw new Error("GLB exceeds the export memory limit. Export fewer layers.");
  const data = new ArrayBuffer(binary + geometryBytes),
    view = new DataView(data);
  // GLB 2.0 header followed by aligned JSON and BIN chunks.
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, data.byteLength, true);
  view.setUint32(12, jsonSize, true);
  view.setUint32(16, 0x4e4f534a, true);
  new Uint8Array(data, 20, jsonSize).fill(0x20).set(json);
  view.setUint32(20 + jsonSize, geometryBytes, true);
  view.setUint32(24 + jsonSize, 0x004e4942, true);
  for (const { source, normalize, count, painted, offset } of layers) {
    const base = exportVertexBase(source);
    let dest = binary + offset;
    for (const chunk of source.chunks) {
      for (let i = 0, n = exportCornerCount(chunk); i < n; i++, dest += 12) {
        if (i % 4096 === 0) await work.pause("Packing GLB", dest - binary, geometryBytes);
        const at = (chunk.indices?.[i] ?? i) * 3;
        normal.fromArray(chunk.normals, at);
        if (normalize) {
          if (normal.lengthSq() === 0) normal.set(1, 0, 0);
          else normal.normalize();
        }
        for (let a = 0; a < 3; a++) {
          const pos = dest + a * 4;
          view.setFloat32(pos, chunk.positions[at + a], true);
          view.setFloat32(pos + count * 12, normal.getComponent(a), true);
          if (painted) view.setFloat32(pos + count * 24, chunk.colours?.[at + a] ?? base[a], true);
        }
      }
    }
  }
  work.check();
  return {
    data,
    geometryBytes,
    estimatedBytes,
    stats: layers.map(({ count }) => initialMeshStats(count, "fast")),
    milliseconds: performance.now() - start,
    timings: { optimiserMs: packingStart - start, packingMs: performance.now() - packingStart },
    backend: "cooperative",
  };
}
