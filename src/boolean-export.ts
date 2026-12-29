import { Color, MeshBasicMaterial } from "three";
import { overlaySources } from "./assembly";
import { BooleanComposite } from "./compositor";
import { ExportBudget } from "./export-budget";
import type { ExportProgress } from "./export-mesh";
import {
  compactPlanarSources,
  EXPORT_MEMORY_LIMIT,
  EXPORT_PRESETS,
  ExportWork,
} from "./export-mesh";
import type { RefinementOptions, RefinementStats } from "./export-refinement";
import type { IndependentLayers } from "./independent-layers";
import { LayerStack, SculptProject } from "./layers";
import { sculptPaint } from "./sculpt-paint";

/** Selecting a mark for printing means its parent with all visible overlays. */
export function selectedOverlayProject(project: SculptProject) {
  const stack = project.layerStack;
  const id = stack.active.detail?.hostId ?? stack.active.id;
  if (!stack.layers.some((l) => l.detail?.hostId === id && l.visible)) return;
  return new SculptProject(new LayerStack(overlaySources(stack, id), id), project.settings);
}

export type ExportResolution = 192 | 256;
export function exportResolution(value: number): ExportResolution {
  if (value !== 192 && value !== 256) throw new Error("Choose export resolution 192³ or 256³.");
  return value;
}
/** Visible printable Booleans must evaluate cutters, not concatenate their shells.
 * GLB visible/current-layer exports retain their existing separate-layer semantics. */
export function exportNeedsEvaluation(
  project: SculptProject,
  scope: "visible" | "selected" | "composite",
  stl: boolean,
): boolean {
  // A single additive layer already is its union. Keep its exact transition
  // mesh instead of resampling the local brush onto the Boolean grid.
  if (scope === "composite") {
    const visible = project.layerStack.layers.filter((l) => l.visible);
    if (
      visible.length === 1 &&
      visible[0].adaptive &&
      visible[0].operation === "union" &&
      !project.layerStack.layers.some((l) => l.booleanModifiers?.length || l.array?.enabled)
    )
      return false;
  }
  return (
    scope === "composite" ||
    project.layerStack.layers.some(
      (layer) => layer.booleanModifiers?.length || layer.array?.enabled,
    ) ||
    (stl &&
      scope === "visible" &&
      project.layerStack.compositionLayers.some(
        (layer) => layer.visible && (layer.detail || layer.operation !== "union"),
      ))
  );
}
/** Independent export cache: analytic primitives need no sampling from their dense caches. */
export async function prepareBooleanExport(
  layers: IndependentLayers,
  project: SculptProject,
  signal?: AbortSignal,
  format: boolean | "geometry-only" = true,
  progress?: (p: ExportProgress) => void,
  memoryLimit: number | ExportBudget = EXPORT_MEMORY_LIMIT,
  resolution: ExportResolution | 64 = 192,
  // Pass false to retain the original chunk pipeline for diagnosis/rollback.
  optimisedChunks = true,
  ready = () => layers.recoveryReady,
  targetExportStep?: number,
  { refineEdges, refineSlots, refineSlotFaces }: RefinementOptions = {},
) {
  if (project.layerStack.layers.some((l) => l.visible && l.adaptive))
    throw Error(
      "Unified Boolean evaluation cannot preserve local detail. Export the selected layer or use separate additive layers.",
    );
  const budget =
    typeof memoryLimit === "number" ? new ExportBudget("fast", memoryLimit) : memoryLimit;
  if (resolution !== 64) exportResolution(resolution);
  // A uniform result can use a single material and keep High's planar optimisation.
  // Include hidden modifier operands, which may supply the colour on a cut face.
  let solidColour: string | undefined;
  if (format === false) {
    const all = project.layerStack.layers;
    const cutters = new Set(
      all.flatMap((l) =>
        (l.booleanModifiers ?? []).filter((m) => m.enabled).map((m) => m.sourceId),
      ),
    );
    const operands = all.filter((l) => l.visible || cutters.has(l.id));
    const swatch = operands.length && layers.exportLayerColour(operands[0]);
    if (
      swatch &&
      operands.every((l) => sculptPaint(l.volume).empty && layers.exportLayerColour(l) === swatch)
    )
      solidColour = swatch;
  }
  const revision = layers.sourceRevision,
    current = () => ready() && layers.sourceRevision === revision,
    work = new ExportWork(signal, current, progress, true),
    material = new MeshBasicMaterial(),
    refinement: RefinementStats | undefined =
      refineEdges || refineSlots
        ? {
            samples: 0,
            improved: 0,
            ...(refineSlots && {
              slots: {
                patches: [],
                cells: 0,
                skipped: 0,
                ...(refineSlotFaces && { refineFaces: true }),
              },
            }),
          }
        : undefined,
    composite = new BooleanComposite(project, material, resolution, material, current, {
      analyticPrimitives: true,
      stagedEvaluation: true,
      targetExportStep,
      refinement,
      refineEdges,
      samplingProgress: (completed, total, stage, stages) => {
        work.check();
        work.progress({
          stage: `Evaluating Boolean · stage ${stage}/${stages} · ${resolution}³ maximum`,
          completed,
          total,
        });
      },
      meshingProgress: (completed, total) => {
        work.check();
        work.progress({ stage: "Meshing evaluated SDF", completed, total });
      },
      colours: format === false && !solidColour,
    });
  const editorBytes = () => layers.trackedBytes + layers.composite.trackedBytes;
  composite.availableBytes = (required) => budget.available(editorBytes(), required);
  composite.paintBase = (layer) => new Color(layers.exportLayerColour(layer));
  const cancel = () => composite.dispose();
  signal?.addEventListener("abort", cancel, { once: true });
  const dispose = () => {
    signal?.removeEventListener("abort", cancel);
    composite.dispose();
    material.dispose();
  };
  try {
    work.check();
    const evaluationStart = performance.now();
    await composite.flush();
    const evaluationWallMs = performance.now() - evaluationStart;
    work.check();
    const evaluation = { ...composite.stats! },
      derivedBytes = composite.trackedBytes;
    const compactionStart = performance.now();
    const evaluatedResolution = composite.stats!.resolution;
    let sources = composite.exportSources(),
      ownedBytes = 0;
    if (solidColour) for (const source of sources) source.baseColour = solidColour;
    const extractionMs = performance.now() - compactionStart,
      precompactionStart = performance.now();
    let removedTriangles = 0,
      maxPlanarDeviation = 0;
    if (format === true) {
      const corners = sources.reduce(
        (n, s) => n + s.chunks.reduce((n, c) => n + c.positions.length / 3, 0),
        0,
      );
      const buffers = sources.reduce(
        (n, s) =>
          n + s.chunks.reduce((n, c) => n + c.positions.byteLength + c.normals.byteLength, 0),
        0,
      );
      // New rounded prisms already fitting the strictest final admission can skip
      // redundant chunk-local compaction. Final quality optimisation/topology still run.
      const retained = editorBytes();
      const direct =
        project.layerStack.layers.some(
          (l) => l.primitive?.kind === "box" && l.primitive.cornerRadius !== undefined,
        ) &&
        corners / 3 <= EXPORT_PRESETS.high.maxTriangles &&
        corners * EXPORT_PRESETS.high.bytesPerCorner + buffers + sources.length * 4096 <
          budget.available(retained);
      const compact = direct
        ? { sources, removedTriangles: 0, maxPlanarDeviation: 0 }
        : await compactPlanarSources(
            sources,
            (required) => budget.available(retained + derivedBytes, required),
            work,
            optimisedChunks,
          );
      sources = compact.sources.map((source) => ({ ...source, current }));
      removedTriangles = compact.removedTriangles;
      maxPlanarDeviation = compact.maxPlanarDeviation;
      ownedBytes = sources.reduce(
        (sum, source) =>
          sum +
          source.chunks.reduce(
            (bytes, chunk) => bytes + chunk.positions.byteLength + chunk.normals.byteLength,
            0,
          ),
        0,
      );
      composite.dispose();
    }
    const retainedBytes = () => editorBytes() + composite.trackedBytes + ownedBytes;
    work.check();
    return {
      sources,
      retainedBytes,
      profile: {
        evaluation,
        evaluationWallMs,
        ...(refinement && { refinement }),
        derivedBytes,
        extractionMs,
        precompactionMs: performance.now() - precompactionStart,
        compactionMs: performance.now() - compactionStart,
      },
      resolution: evaluatedResolution,
      dispose,
      removedTriangles,
      maxPlanarDeviation,
      availableBytes: () => Math.max(1, budget.available(retainedBytes())),
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
