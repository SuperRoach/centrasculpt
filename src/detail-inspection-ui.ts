import {
  AmbientLight,
  DirectionalLight,
  PerspectiveCamera,
  Scene,
  Vector3,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { planInspection } from "./detail-inspection";
import type { IndependentLayers } from "./independent-layers";
import { transformMatrix } from "./transform";

export function inspectRegion(editor: IndependentLayers, active: () => boolean) {
  const plan = planInspection(editor);
  const dialog = document.createElement("dialog");
  dialog.className = "detail-inspection";
  dialog.innerHTML =
    '<h2>Local Boolean inspection</h2><p></p><div></div><p role="status"></p><button>Build inspection</button> <button>Back to sculpt</button>';
  const [cost, status] = dialog.querySelectorAll("p"),
    [build, back] = dialog.querySelectorAll("button");
  const mm = editor.display.precision.millimetresPerUnit;
  cost.textContent = `Selected part · ${plan.layout.resolution}³ with halo · ${(mm * plan.step).toPrecision(4)} mm spacing${plan.layout.capped ? " (capped)" : ""} · ${(plan.work / 1e6).toFixed(1)}M source samples · ${((plan.samples * 8) / 2 ** 20).toFixed(1)} MiB grid · ${Math.floor(plan.limit / 2 ** 20)} MiB budget including mesh`;
  status.textContent = "Open crop edges are intentional. Export samples the whole part separately.";
  const controller = new AbortController();
  let job: ReturnType<typeof plan.create> | undefined,
    renderer: WebGLRenderer | undefined,
    controls: OrbitControls | undefined;
  const current = () => dialog.open && active() && plan.current();
  const timer = setInterval(() => {
    if (!current()) {
      dialog.close();
      return;
    }
    const p = job?.composite.progress;
    if (p)
      status.textContent = `Local ${p.phase} · ${Math.floor((100 * p.completed) / Math.max(1, p.total))}%`;
  }, 150);
  back.onclick = () => dialog.close();
  dialog.onclose = () => {
    clearInterval(timer);
    controller.abort();
    controls?.dispose();
    job?.dispose();
    renderer?.dispose();
    renderer?.forceContextLoss();
    dialog.remove();
  };
  build.onclick = async () => {
    build.hidden = true;
    back.textContent = "Cancel inspection";
    back.focus();
    try {
      editor.composite.interruptPreview();
      job = plan.create(controller.signal);
      status.textContent = "Sampling local Boolean…";
      const c = job.composite;
      if (!(await c.rebuild()) || !current()) {
        dialog.close();
        return;
      }
      if (!c.stats?.triangles) throw new Error("No surface crosses this region.");
      const scene = new Scene(),
        r = plan.layout.extent;
      const camera = new PerspectiveCamera(42, 1, r / 100, r * 50);
      const layer = editor.active.layer,
        face = layer.detail!.face;
      const direction = (
        layer.detail!.normal
          ? new Vector3(...layer.detail!.normal)
          : new Vector3().setComponent("XYZ".indexOf(face[1]), face[0] === "+" ? 1 : -1)
      ).transformDirection(
        transformMatrix(editor.project.layerStack.get(layer.detail!.hostId).transform),
      );
      camera.position.copy(c.group.position).addScaledVector(direction, 3.6 * r);
      const light = new DirectionalLight(0xffffff, 2.3);
      light.position.set(2, 3, 4);
      camera.add(light);
      scene.add(c.group, camera, new AmbientLight(0xffffff, 1.45));
      renderer = new WebGLRenderer({ antialias: true });
      renderer.setClearColor(0x24312f);
      renderer.setSize(640, 640, false);
      dialog.querySelector("div")!.append(renderer.domElement);
      controls = new OrbitControls(camera, renderer.domElement);
      controls.target.copy(c.group.position);
      controls.update();
      const render = () => renderer?.render(scene, camera);
      controls.addEventListener("change", render);
      render();
      status.textContent = `Local result · ${c.stats.triangles.toLocaleString()} triangles · Drag to orbit, scroll to zoom. Crop only, not export quality.`;
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : String(error);
    } finally {
      back.textContent = "Back to sculpt";
    }
  };
  document.body.append(dialog);
  dialog.showModal();
}
