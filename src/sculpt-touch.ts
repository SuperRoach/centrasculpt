import { MathUtils, type PerspectiveCamera, Spherical, Vector2, Vector3 } from "three";
import type { OrbitControls } from "three/addons/controls/OrbitControls.js";

interface TouchCanvas {
  camera: PerspectiveCamera;
  controls(): OrbitControls;
  ready(): boolean;
  hit(e: PointerEvent): boolean;
  begin(e: PointerEvent): void;
  move(e: PointerEvent): void;
  end(commit: boolean): void;
  orbit(): void;
  undo(): void;
}

/** Own an entire touch sequence. A second contact rolls back even a live dab.
 * Mouse, pen, gizmos and deliberate placement gestures keep their own handlers. */
export function bindSculptTouch(canvas: HTMLCanvasElement, port: TouchCanvas) {
  const touches = new Map<number, { start: Vector2; last: Vector2 }>();
  let drawing = false,
    multi = false,
    tap = false,
    startTime = 0;
  function clear() {
    touches.clear();
    if (drawing) port.end(false);
    drawing = multi = tap = false;
  }
  function handle(e: PointerEvent) {
    if (e.pointerType !== "touch") return;
    const id = e.pointerId;
    const contact = touches.get(id);
    const point = new Vector2(e.clientX, e.clientY);
    if (e.type === "pointerdown") {
      if (!touches.size && (!e.isPrimary || e.button !== 0 || !port.ready())) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      canvas.setPointerCapture(id);
      touches.set(id, { start: point.clone(), last: point });
      if (touches.size === 1) {
        startTime = e.timeStamp;
        multi = false;
        tap = true;
        drawing = port.hit(e);
        if (drawing) port.begin(e);
      } else {
        if (drawing) port.end(false);
        drawing = false;
        if (multi || touches.size !== 2) tap = false;
        multi = true;
      }
      return;
    }
    if (!contact) return;
    e.stopImmediatePropagation();
    if (e.type === "pointercancel" || e.type === "lostpointercapture") {
      clear();
      return;
    }
    if (point.distanceToSquared(contact.start) > 64 || e.timeStamp - startTime > 300) tap = false;
    if (e.type === "pointerup") {
      touches.delete(id);
      if (drawing) {
        port.move(e);
        port.end(true);
        drawing = false;
      } else if (!touches.size && multi && tap && port.ready()) port.undo();
      return;
    }
    if (drawing) port.move(e);
    else if (port.ready() && !tap && touches.size <= 2) {
      const controls = port.controls(),
        camera = port.camera;
      const offset = camera.position.clone().sub(controls.target);
      const dx = point.x - contact.last.x,
        dy = point.y - contact.last.y;
      const height = Math.max(1, canvas.clientHeight);
      if (!multi) {
        const spherical = new Spherical().setFromVector3(offset);
        spherical.theta -= (2 * Math.PI * dx) / height;
        spherical.phi -= (2 * Math.PI * dy) / height;
        offset.setFromSpherical(spherical.makeSafe());
        port.orbit();
      } else if (touches.size === 2) {
        const [a, b] = touches.values();
        const other = (contact === a ? b : a).last;
        const ratio =
          Math.max(12, contact.last.distanceTo(other)) / Math.max(12, point.distanceTo(other));
        const step = (offset.length() * Math.tan(MathUtils.degToRad(camera.fov / 2))) / height;
        controls.target.add(
          new Vector3(-dx, dy, 0).applyQuaternion(camera.quaternion).multiplyScalar(step),
        );
        offset.setLength(
          MathUtils.clamp(offset.length() * ratio, controls.minDistance, controls.maxDistance),
        );
      } else return;
      camera.position.copy(controls.target).add(offset);
      controls.update();
    }
    contact.last = point;
  }
  const events = [
    "pointerdown",
    "pointermove",
    "pointerup",
    "pointercancel",
    "lostpointercapture",
  ] as const;
  for (const type of events) canvas.addEventListener(type, handle, true);
  window.addEventListener("blur", clear);
  return () => {
    window.removeEventListener("blur", clear);
    for (const type of events) canvas.removeEventListener(type, handle, true);
    clear();
  };
}
