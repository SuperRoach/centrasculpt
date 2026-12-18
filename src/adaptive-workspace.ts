import {
  Box3,
  Box3Helper,
  DoubleSide,
  Group,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  type PerspectiveCamera,
  Ray,
  Raycaster,
  RingGeometry,
  type Scene,
  Vector2,
  Vector3,
} from "three";
import type { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { AdaptiveDetail, detailBox, prepareDetailPaint } from "./adaptive-detail";
import { openDetail } from "./adaptive-file";
import type { IndependentLayers } from "./independent-layers";
import { SparseSDFVolume } from "./sparse-sdf";
import { hasUniformScale, uniformScale } from "./transform";
import "./adaptive-workspace.css";

function layout() {
  const panel = document.createElement("div");
  panel.setAttribute("role", "region");
  panel.id = "local-detail";
  panel.setAttribute("aria-labelledby", "patch-title");
  panel.innerHTML = `
    <div class="patch-head">
      <h2 id="patch-title">Local detail</h2><output id="patch-stats"></output>
      <button id="patch-remove" hidden>Remove detail</button><button id="patch-close">Done</button>
    </div>
    <div id="patch-create">
      <label>Box width <select id="patch-width">
        <option>4</option><option>6</option><option>8</option><option>10</option>
        <option selected>16</option><option>20</option><option>24</option><option>32</option>
      </select> cells</label>
      <label>Detail <select id="patch-factor">
        <option value="2">2×</option><option selected value="4">4×</option>
        <option value="8">8×</option><option value="16">16×</option>
      </select></label>
      <button id="patch-open">Import old .cpatch…</button>
      <input hidden type="file" id="patch-file" accept=".cpatch">
    </div>
    <div id="patch-tools" hidden>
      <label>Brush <select id="patch-mode">
        <option value="add">Add</option><option value="subtract">Subtract</option>
        <option value="smooth">Smooth</option>
      </select></label>
      <label>Radius <input type="range" min="1.5" max="10" step="0.25" value="3" id="patch-radius"><output id="patch-size"></output></label>
      <button id="patch-undo">Undo</button><button id="patch-redo">Redo</button>
      <button id="patch-save">Download .form</button>
    </div>
    <div id="patch-progress" hidden><button id="patch-cancel">Cancel</button></div>
    <div class="patch-info"><strong id="patch-message" role="status"></strong><span id="patch-recovery"></span></div>
    `;
  return panel;
}

export async function useAdaptiveBrush(
  editor: IndependentLayers,
  canvas: HTMLCanvasElement,
  scene: Scene,
  camera: PerspectiveCamera,
  controls: OrbitControls,
  onChange: () => void,
) {
  const { volume, layer } = editor.active;
  if (!(volume instanceof SparseSDFVolume) || !hasUniformScale(layer.transform))
    throw Error("Select uniformly scaled sparse clay.");
  layer.assertEditable(true);
  await prepareDetailPaint(editor);
  if (!editor.active.displayTriangles) throw Error("Sculpt a surface before adding local detail.");
  const panel = layout();
  const el = <T extends HTMLElement = HTMLButtonElement>(id: string) => {
    const node = panel.querySelector<T>(`#patch-${id}`);
    if (!node) throw Error("Missing detail control.");
    return node;
  };
  const status = el<HTMLElement>("message");
  const width = el<HTMLSelectElement>("width"),
    factor = el<HTMLSelectElement>("factor");
  const mode = el<HTMLSelectElement>("mode"),
    radius = el<HTMLInputElement>("radius");
  const file = el<HTMLInputElement>("file");
  const unit = uniformScale(layer.transform) * editor.display.precision.millimetresPerUnit;
  const mm = (value: number) => `${Number((value * unit).toPrecision(4))} mm`;
  const clay = editor.active.surface.group;
  const overlay = new Group();
  overlay.matrixAutoUpdate = false;
  clay.updateWorldMatrix(true, true);
  overlay.matrix.copy(clay.matrixWorld);
  const minDistance = controls.minDistance;
  const scale = clay.getWorldScale(new Vector3()).x;
  const box = new Box3(),
    wire = new Box3Helper(box, 0x426a53);
  const cursor = new Mesh(
    new RingGeometry(0.94, 1, 64),
    new MeshBasicMaterial({ color: 0xfffaf1, side: DoubleSide, depthTest: false }),
  );
  cursor.renderOrder = 2;
  cursor.visible = wire.visible = false;
  overlay.add(wire, cursor);
  let done: (result: "done" | "download" | "remove") => void;
  const finished = new Promise<"done" | "download" | "remove">((resolve) => {
    done = resolve;
  });
  let patch: AdaptiveDetail | undefined, task: AbortController | undefined;
  let pointer: number | undefined, previous: Vector3 | undefined;
  function show() {
    onChange();
  }
  function info() {
    el("create").hidden = !!patch || !!task || !!layer.adaptive;
    el("remove").hidden = !layer.adaptive || !!task || pointer !== undefined;
    el("tools").hidden = !patch || !!task;
    el("progress").hidden = !task;
    el("close").disabled = !!task;
    el("undo").disabled = !patch?.history.canUndo || pointer !== undefined;
    el("redo").disabled = !patch?.history.canRedo || pointer !== undefined;
    el("save").disabled = pointer !== undefined;
    const step = patch?.fine.step ?? volume.step / Number(factor.value);
    el("size").textContent = mm(step * Number(radius.value));
    el("stats").textContent = patch
      ? patch.factor +
        "× · " +
        mm(step) +
        " per voxel · " +
        patch.triangles.toLocaleString() +
        " triangles · " +
        (patch.reservedBytes / 2 ** 20).toFixed(1) +
        " MiB reserved"
      : `${mm(volume.step * Number(width.value))} wide · ${mm(step)} per voxel`;
  }
  const prompt = "Click the clay to place a box. Right-drag to orbit.";
  function failure(error: unknown) {
    status.textContent = error instanceof Error ? error.message : String(error);
  }
  const controller = new AbortController();
  const sparse = volume;
  async function build(input?: Vector3 | File) {
    const hit = input instanceof Vector3 ? input : undefined;
    if (task || patch) return;
    const job = new AbortController();
    task = job;
    status.textContent = "Preparing detail…";
    info();
    try {
      patch =
        input instanceof File
          ? await openDetail(editor, input, job.signal)
          : await AdaptiveDetail.create(
              editor,
              layer.adaptive?.box ?? detailBox(sparse, input ?? new Vector3(), Number(width.value)),
              layer.adaptive?.factor ?? Number(factor.value),
              { signal: job.signal },
            );
      const p = patch.attach(input instanceof File);
      for (let a = 0; a < 3; a++) {
        box.min.setComponent(a, p.fine.coordinate(p.inner.min[a], a));
        box.max.setComponent(a, p.fine.coordinate(p.inner.max[a], a));
      }
      radius.max = String(Math.min(10, ...p.inner.min.map((n, a) => (p.inner.max[a] - n) / 2)));
      wire.visible = true;
      const centre = box.getCenter(new Vector3());
      const direction = hit
        ? camera.position.clone().sub(controls.target)
        : new Vector3(...p.source.normalAt([centre.x, centre.y, centre.z])).transformDirection(
            clay.matrixWorld,
          );
      if (!direction.lengthSq()) direction.z = 1;
      controls.target.copy(clay.localToWorld((hit ?? centre).clone()));
      camera.position
        .copy(controls.target)
        .addScaledVector(direction.normalize(), box.getSize(new Vector3()).length() * scale * 1.3);
      controls.minDistance = Math.max(camera.near * 2, p.fine.step * scale * 3);
      controls.update();
      status.textContent = !hit
        ? "Detail loaded. Drag inside the box."
        : "Drag inside the box to sculpt.";
      show();
    } catch (error) {
      patch?.dispose();
      patch = undefined;
      if (job.signal.aborted)
        status.textContent = layer.adaptive ? "Open Local detail again to retry." : prompt;
      else failure(error);
    } finally {
      task = undefined;
      info();
    }
  }
  const candidates: Mesh[] = [];
  const localRay = new Ray(),
    inverse = new Matrix4();
  const ray = new Raycaster(),
    ndc = new Vector2();
  function pick(e: PointerEvent) {
    const r = canvas.getBoundingClientRect();
    ndc.set((2 * (e.clientX - r.left)) / r.width - 1, 1 - (2 * (e.clientY - r.top)) / r.height);
    ray.setFromCamera(ndc, camera);
    clay.updateWorldMatrix(true, false);
    inverse.copy(clay.matrixWorld).invert();
    editor.active.surface.spatial.ray(localRay.copy(ray.ray).applyMatrix4(inverse), candidates);
    for (const m of candidates) m.updateWorldMatrix(false, false);
    const hit = ray.intersectObjects(candidates, false)[0];
    if (hit) hit.point.applyMatrix4(inverse);
    return hit;
  }
  function finish(commit: boolean) {
    if (!patch || pointer === undefined) return;
    const id = pointer;
    pointer = previous = undefined;
    if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
    try {
      if (commit) {
        status.textContent = patch.commit() ? "Stroke added to project." : "No change.";
      } else {
        patch.cancel();
        status.textContent = "Stroke cancelled.";
      }
    } catch (error) {
      failure(error);
    }
    info();
    show();
  }
  function brush(e: PointerEvent) {
    if (!patch || task || (pointer !== undefined && e.pointerId !== pointer)) return;
    const hit = pick(e);
    cursor.visible = !!hit && box.distanceToPoint(hit.point) <= patch.fine.step * 1e-4;
    if (!hit || !cursor.visible) {
      previous = undefined;
      if (pointer !== undefined) status.textContent = "Keep the brush inside the box.";
      return;
    }
    const step = patch.fine.step,
      r = step * Number(radius.value);
    cursor.position.copy(hit.point);
    clay.getWorldQuaternion(cursor.quaternion).invert().multiply(camera.quaternion);
    cursor.scale.setScalar(r);
    if (pointer === undefined || (previous && previous.distanceTo(hit.point) < step * 0.25)) {
      return;
    }
    try {
      const tool = mode.value as "add" | "subtract" | "smooth";
      if (patch.dab(hit.point, r, tool, tool === "smooth" ? 0.55 : step * 0.45, previous)) {
        previous = hit.point;
        show();
      }
    } catch (error) {
      finish(false);
      failure(error);
    }
  }
  const events = { capture: true, signal: controller.signal };
  canvas.addEventListener(
    "pointerdown",
    (e) => {
      if (e.button !== 0) return;
      e.stopImmediatePropagation();
      if (task || pointer !== undefined) return;
      if (!patch) {
        const hit = pick(e);
        if (hit) void build(hit.point);
        else status.textContent = prompt;
        return;
      }
      patch.begin();
      pointer = e.pointerId;
      canvas.setPointerCapture(pointer);
      info();
      brush(e);
    },
    events,
  );
  canvas.addEventListener(
    "pointermove",
    (e) => {
      if (pointer === e.pointerId) e.stopImmediatePropagation();
      if (pointer !== undefined || !e.buttons) brush(e);
      else cursor.visible = false;
    },
    events,
  );
  canvas.addEventListener(
    "pointerleave",
    () => {
      cursor.visible = false;
    },
    events,
  );
  canvas.addEventListener(
    "pointerup",
    (e) => {
      if (e.button !== 0) return;
      e.stopImmediatePropagation();
      if (pointer === e.pointerId) finish(true);
    },
    events,
  );
  const interrupt = (event?: Event) => {
    if (!(event instanceof PointerEvent) || event.pointerId === pointer) finish(false);
  };
  canvas.addEventListener("pointercancel", interrupt, events);
  canvas.addEventListener("lostpointercapture", interrupt, events);
  // A focus change from the brush palette to the canvas also emits blur.
  // Only a window-level blur should roll back a held stroke.
  window.addEventListener("blur", interrupt, { signal: controller.signal });
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.hidden) interrupt();
    },
    events,
  );
  const undo = (redo = false) => {
    if (!patch || task || pointer !== undefined) return;
    try {
      if (patch.undo(redo)) {
        status.textContent = layer.adaptive
          ? "Detail updated in project."
          : "Original clay restored.";
        info();
        show();
      }
    } catch (error) {
      failure(error);
    }
  };
  el("undo").onclick = () => undo();
  el("redo").onclick = () => undo(true);
  el("open").onclick = () => file.click();
  file.onchange = () => {
    const f = file.files?.[0];
    if (f) void build(f);
    file.value = "";
  };
  el("save").onclick = () => {
    if (!patch || task || pointer !== undefined) return;
    done("download");
  };
  el("remove").onclick = () => {
    if (
      !task &&
      pointer === undefined &&
      layer.adaptive &&
      window.confirm(
        "Remove local detail and return to the base clay? Project Undo can restore the detail.",
      )
    )
      done("remove");
  };
  width.onchange = factor.onchange = radius.oninput = info;
  el("cancel").onclick = () => task?.abort();
  const close = () => {
    if (task) {
      task.abort();
      return;
    }
    if (pointer !== undefined) {
      finish(false);
      return;
    }
    done("done");
  };
  el("close").onclick = close;
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape" || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.key === "Escape") close();
        else undo(e.shiftKey);
      }
    },
    events,
  );
  window.addEventListener(
    "beforeunload",
    (e) => {
      if (pointer !== undefined) {
        e.preventDefault();
        e.returnValue = true;
      }
    },
    { signal: controller.signal },
  );
  try {
    canvas.parentElement!.append(panel);
    scene.add(overlay);
    status.textContent = prompt;
    info();
    if (layer.adaptive) void build();
    return await finished;
  } finally {
    controller.abort();
    patch?.dispose();
    overlay.removeFromParent();
    wire.dispose();
    cursor.geometry.dispose();
    cursor.material.dispose();
    controls.minDistance = Math.min(minDistance, camera.position.distanceTo(controls.target));
    panel.remove();
  }
}
