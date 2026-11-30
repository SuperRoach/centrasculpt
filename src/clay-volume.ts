import { SDFVolume } from "./sdf";
import { SparseSDFVolume } from "./sparse-sdf";

export type ClayBackend = "dense" | "sparse";
export const DEFAULT_CLAY_BACKEND: ClayBackend = "sparse";

export const NEW_CLAY_CONTENTS = {
  sphere: "Starter sphere",
  empty: "Empty clay volume",
  "dense-sphere": "Starter sphere (dense)",
  "dense-empty": "Empty clay volume (dense)",
} as const;
export type NewClayContents = keyof typeof NEW_CLAY_CONTENTS;

export function clayCreationOptions(contents: string): {
  empty: boolean;
  backend: ClayBackend;
} {
  if (!Object.hasOwn(NEW_CLAY_CONTENTS, contents)) throw new Error("Invalid new clay contents.");
  return {
    empty: contents === "empty" || contents === "dense-empty",
    backend: contents.startsWith("dense-") ? "dense" : DEFAULT_CLAY_BACKEND,
  };
}

export function newClayVolume(
  resolution: number,
  empty = false,
  backend: ClayBackend = DEFAULT_CLAY_BACKEND,
  admitSparseAllocation?: (bytes: number) => void,
): SDFVolume | SparseSDFVolume {
  if (backend === "sparse") {
    const volume = new SparseSDFVolume(resolution);
    volume.admitAllocation = admitSparseAllocation;
    if (!empty) volume.reset();
    volume.admitAllocation = undefined;
    return volume;
  }
  if (backend !== "dense") throw new Error("Invalid clay storage backend.");
  const volume = new SDFVolume(resolution, 1.6, !empty);
  if (empty) volume.values.fill(volume.extent * 4);
  return volume;
}
