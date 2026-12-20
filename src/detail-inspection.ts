import { DoubleSide, MeshStandardMaterial } from "three";
import { overlaySources, partSources } from "./assembly";
import { BooleanComposite, type CompositeLayout, previewSourceWork } from "./compositor";
import type { IndependentLayers } from "./independent-layers";
import { LayerStack, SculptProject } from "./layers";
import { uniformScale } from "./transform";

const memoryLimit = 96 * 1024 ** 2;
export function planInspection(editor: IndependentLayers) {
  const selected = editor.active.layer;
  if (
    !selected.detail ||
    !selected.visible ||
    !editor.project.layerStack.get(selected.detail.hostId).visible
  )
    throw new Error("Show the selected region and its part first.");
  const stack = editor.project.layerStack;
  const host = stack.get(selected.detail.hostId);
  const sources = host.assemblyPart ? partSources(stack, host.id) : overlaySources(stack, host.id);
  const bounds = selected.volume.worldBounds(selected.transform);
  const width = Math.max(...bounds.max.map((v, i) => v - bounds.min[i]));
  const desiredStep = selected.volume.step * uniformScale(selected.transform);
  // World-aligned crop encloses rotated regions. Keep two extra samples
  // at each end for gradients and interpolation across the requested edge.
  const intervals = Math.min(127, Math.ceil(width / desiredStep - 1e-8));
  const resolution = intervals + 5,
    step = width / intervals;
  const layout: CompositeLayout = {
    resolution,
    extent: (step * (resolution - 1)) / 2,
    desiredStep,
    center: bounds.min.map((v, i) => (v + bounds.max[i]) / 2) as CompositeLayout["center"],
    capped: step > desiredStep * 1.000001,
  };
  const samples = resolution ** 3;
  const work = samples * previewSourceWork(sources);
  if (!Number.isFinite(step) || step <= 0 || !work || work > 64_000_000)
    throw new Error("Local inspection exceeds the 64 million source sample limit.");
  const available = () =>
    Math.min(memoryLimit, editor.composite.availableBytes() - editor.composite.trackedBytes);
  if (samples * 8 > available()) throw new Error("Insufficient memory for local inspection.");
  const revision = editor.modellingRevision;
  const current = () =>
    !editor.drawing && !editor.transforming && editor.modellingRevision === revision;
  const project = new SculptProject(new LayerStack(sources), editor.project.settings);
  return {
    layout,
    step,
    samples,
    work,
    limit: available(),
    current,
    create(signal: AbortSignal) {
      const material = new MeshStandardMaterial({ side: DoubleSide, roughness: 0.8 });
      const composite = new BooleanComposite(
        project,
        material,
        resolution,
        material,
        () => !signal.aborted && current(),
        { boundedPreview: true, inspectionLayout: layout },
      );
      composite.paintBase = editor.composite.paintBase;
      composite.availableBytes = available;
      return {
        composite,
        dispose() {
          composite.dispose();
          material.dispose();
        },
      };
    },
  };
}
