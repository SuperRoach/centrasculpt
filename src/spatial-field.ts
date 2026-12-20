import { type Box3, Vector3 } from "three";
import { layerSources } from "./assembly";
import { partBounds } from "./assembly-tools";
import { prepareComposite } from "./compositor";
import type { IndependentLayers } from "./independent-layers";
import { arrayInstanceScales } from "./object-array";
import { uniformScale } from "./transform";

export type SpatialField = {
  /** Sculpture-world mm in and out. Negative inside, positive outside. */
  sample: (x: number, y: number, z: number) => number;
  /** Conservative sampling domain only. A Boolean cavity can occupy most of it. */
  bounds: Box3;
  /** Coarsest contributing voxel in mm. Analytic primitives have no voxel floor. */
  sourceStepMM: number;
};

/** Borrow the committed field for one revision. No meshing, baking or sparse page copies. */
export function spatialField(editor: IndependentLayers, id: string): SpatialField {
  const stack = editor.project.layerStack;
  const mm = editor.display.precision.millimetresPerUnit;
  if (!(mm > 0 && Number.isFinite(mm))) throw new Error("Invalid physical calibration.");
  const layers = layerSources(stack, id);
  if (!layers.some((l) => l.visible)) throw new Error("Show the object before inspecting it.");
  if (layers.some((l) => stack.get(l.id).adaptive))
    throw new Error("Adaptive local detail requires mesh inspection.");
  const field = prepareComposite(layers);
  const bounds = partBounds(editor, id, true);
  bounds.min.multiplyScalar(mm);
  bounds.max.multiplyScalar(mm);
  const sourceStepMM = Math.max(
    0,
    ...layers
      .filter((l) => !l.primitive)
      .map((l) => {
        const scale = l.array?.enabled ? Math.max(...arrayInstanceScales(l.array)) : 1;
        return l.volume.step * uniformScale(l.transform) * scale * mm;
      }),
  );
  return {
    sample: (x, y, z) => field(x / mm, y / mm, z / mm) * mm,
    bounds,
    sourceStepMM,
  };
}

export function spatialGradient({ sample }: SpatialField, { x, y, z }: Vector3, h: number) {
  return new Vector3(
    sample(x + h, y, z) - sample(x - h, y, z),
    sample(x, y + h, z) - sample(x, y - h, z),
    sample(x, y, z + h) - sample(x, y, z - h),
  ).divideScalar(2 * h);
}
