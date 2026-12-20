import { type Object3D, Vector3 } from "three";
import { ExportWork, STL_VALIDATION_BYTES_PER_CORNER } from "./export-mesh";
import { matrixTransform } from "./layer-hierarchy";
import { SdfLayer } from "./layers";
import type { ReferenceView } from "./reference-view";
import { SDF_PAGE_MEMORY, SparseSDFVolume } from "./sparse-sdf";
import { validatePrintMesh } from "./stl-export";
import { uniformScale } from "./transform";
import { compactIndexBudget, TriangleDistanceIndex } from "./triangle-distance-index";

export type ClayResolution = 64 | 128 | 192;

/** Use the same centred unit-span vertices as ReferenceView. Resolve both anchor
 * spaces against the modelling root, including any turntable rotation. */
export function meshSource(view: ReferenceView, id: string, root: Object3D) {
  view.sync();
  const panel = view.panels.get(id);
  if (panel?.record.mime !== "model/stl") throw new Error("Select an STL reference.");
  const { mesh, record } = panel;
  root.updateWorldMatrix(true, false);
  mesh.updateWorldMatrix(true, false);
  const pose = matrixTransform(root.matrixWorld.clone().invert().multiply(mesh.matrixWorld));
  const span = uniformScale(pose);
  const positions = mesh.geometry.getAttribute("position").array as Float32Array;
  return { record, pose, span, positions };
}

export async function sampleMeshClay(
  source: ReturnType<typeof meshSource>,
  resolution: ClayResolution,
  available: number,
  signal: AbortSignal,
  current: () => boolean,
  progress: (message: string) => void,
) {
  if (![64, 128, 192].includes(resolution)) throw new Error("Choose 64³, 128³ or 192³.");
  const { positions, pose, span, record } = source;
  const count = positions.length / 9;
  const fieldBytes = (resolution / 8) ** 3 * SDF_PAGE_MEMORY;
  if (
    Math.max(count * 3 * STL_VALIDATION_BYTES_PER_CORNER, compactIndexBudget(count) + fieldBytes) >
    available
  )
    throw new Error(
      "STL conversion exceeds the memory budget. Try fewer samples or a smaller mesh.",
    );
  const work = new ExportWork(
    signal,
    current,
    ({ stage, completed, total }) =>
      progress(stage + " · " + Math.floor((100 * completed) / total) + "%"),
    true,
  );
  work.check();
  progress("Checking STL…");
  const report = await validatePrintMesh(positions, work);
  if (report.blocking.length || report.boundaryEdges)
    throw new Error(
      "Conversion needs a closed, consistently wound STL. " +
        [
          ...report.blocking,
          ...(report.boundaryEdges ? [report.boundaryEdges + " open edges."] : []),
        ].join(" "),
    );
  const volume = new SparseSDFVolume(resolution);
  // Four exterior samples for normals and tools. Fractional padding avoids
  // aligning planar faces exactly with a row of zero-valued samples.
  const width = (resolution - 1 - 8.5) * volume.step;
  const scale = span / width;
  const layer = new SdfLayer(volume, {
    name: record.name.replace(/\.stl$/i, "") + " clay",
    transform: { ...pose, scale: [scale, scale, scale] },
  });
  const local = positions.map((v) => v * width);
  const index = await TriangleDistanceIndex.build(
    local,
    new Uint8Array(count),
    () => work.pause("Indexing triangles", 0, 1),
    true,
  );
  const p = new Vector3(),
    band = 4 * volume.step;
  let inside = false;
  for (let z = 1; z < resolution - 1; z++) {
    p.z = volume.coordinate(z);
    for (let y = 1; y < resolution - 1; y++) {
      p.y = volume.coordinate(y);
      await work.pause("Sampling clay", z * resolution + y, resolution ** 2);
      for (let x = 1; x < resolution - 1; x++) {
        p.x = volume.coordinate(x);
        index.beginQuery(p, volume.step * 1e-7);
        while (!index.stepQuery(512))
          await work.pause("Sampling clay", z * resolution + y, resolution ** 2);
        const d = index.distance;
        if (d > band) {
          // Distance is 1-Lipschitz. Skip only samples guaranteed outside
          // the interpolation band, leaving untouched pages implicit.
          x += Math.max(0, Math.ceil((d - band) / volume.step) - 1);
          continue;
        }
        if (d < 0) inside = true;
        volume.writeVoxel(volume.index(x, y, z), d);
      }
    }
  }
  work.check();
  if (!inside)
    throw new Error("No solid samples. Choose a finer resolution or check the STL walls.");
  progress("Building clay surface…");
  return layer;
}
