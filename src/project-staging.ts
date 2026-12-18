import {
  AmbientLight,
  DirectionalLight,
  type PerspectiveCamera,
  Scene,
  type WebGLRenderer,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { AdaptiveDetail } from "./adaptive-detail";
import { partMembers } from "./assembly";
import { yieldExportTask } from "./export-mesh";
import type { IndependentLayers } from "./independent-layers";
import type { SculptProject, SdfLayer } from "./layers";

/** Only display meshes can wait. All authoritative fields have already passed
 * admission. Effective visibility includes ancestors, composition includes detail. */
export function openMeshPlan(project: SculptProject) {
  const stack = project.layerStack;
  const composition = new Map(stack.compositionLayers.map((l) => [l.id, l]));
  const first = new Set<string>();
  const visit = (id: string) => {
    if (first.has(id)) return;
    first.add(id);
    const layer = composition.get(id);
    for (let parent = stack.hierarchy.parent(id); parent; parent = stack.hierarchy.parent(parent))
      if (composition.has(parent)) visit(parent);
    if (layer?.detail) visit(layer.detail.hostId);
    for (const edge of layer?.booleanModifiers ?? []) if (edge.enabled) visit(edge.sourceId);
    if (layer?.assemblyPart) for (const member of partMembers(stack, id)) visit(member);
  };
  visit(project.activeLayerId);
  for (const layer of stack.layers) if (layer.visible) visit(layer.id);
  return {
    required: Array.from(first, (id) => stack.get(id)),
    hidden: stack.layers.filter((l) => !first.has(l.id)),
  };
}

/** Batch cheap chunks across layers. Message tasks avoid the nested timer clamp. */
export async function rebuildProjectMeshes(
  editor: IndependentLayers,
  check: () => void,
  batch: readonly SdfLayer[] = editor.project.layerStack.layers,
  admit?: (peak: number) => void,
) {
  let deadline = performance.now() + 4;
  for (const layer of batch) {
    const runtime = editor.runtime(layer.id);
    while (runtime.mesher.pendingChunks) {
      check();
      if (!runtime.restorePrimitiveSurface())
        runtime.rebuild(8, Math.max(0.1, deadline - performance.now()));
      check();
      if (performance.now() >= deadline) {
        await yieldExportTask();
        check();
        deadline = performance.now() + 4;
      }
    }
    if (layer.adaptive) {
      check();
      for (const _ of AdaptiveDetail.restore(editor, runtime, admit)) {
        if (performance.now() >= deadline) {
          await yieldExportTask();
          check();
          deadline = performance.now() + 4;
        }
      }
      check();
    }
  }
}

/** The modal owns navigation. Never attach the candidate to the live scene,
 * pick graph or command target. Orbiting the draft leaves the old camera intact. */
export function stagingView(
  dialog: HTMLDialogElement,
  renderer: WebGLRenderer,
  camera: PerspectiveCamera,
  current: Scene,
  controls: OrbitControls,
) {
  const input = document.createElement("div");
  input.className = "opening-orbit";
  dialog.append(input);
  dialog.classList.add("opening-project");
  const view = camera.clone();
  const orbit = new OrbitControls(view, input);
  orbit.target.copy(controls.target);
  orbit.minDistance = controls.minDistance;
  orbit.maxDistance = controls.maxDistance;
  orbit.mouseButtons = { ...controls.mouseButtons };
  orbit.update();
  let scene = current,
    redraw = false;
  orbit.addEventListener("change", () => {
    redraw = true;
  });
  return {
    preview(editor: IndependentLayers) {
      scene = new Scene();
      scene.background = current.background;
      const sun = new DirectionalLight(0xffffff, 2);
      sun.position.set(4, 6, 3);
      scene.add(new AmbientLight(0xffffff, 1.6), sun, editor.group);
      const pose = editor.project.settings.camera;
      view.position.fromArray(pose.position);
      orbit.target.fromArray(pose.target);
      orbit.update();
      redraw = true;
    },
    render() {
      if (!redraw) return;
      redraw = false;
      view.aspect = camera.aspect;
      view.updateProjectionMatrix();
      renderer.render(scene, view);
    },
    dispose() {
      orbit.dispose();
      input.remove();
      dialog.classList.remove("opening-project");
    },
  };
}
