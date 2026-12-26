import { Matrix4, Quaternion, Vector2, Vector3 } from "three";
import type { HandPinch } from "./camera-hands-pinch";
import type { CameraHandsReply, CameraHandsRequest } from "./camera-hands-worker";
import type { XRSceneRig } from "./xr-scene";

const maxAge = 350;
type Finger = { point: Vector2; since: number };
type Grip = { fingers: Finger[]; centre: Vector2; spread?: Vector2 };

/** One private worker per live camera session. Only the draw loop can move the workspace. */
export class CameraHands {
  private worker?: Worker;
  private loading = false;
  private since = 0;
  private pending?: number;
  private discard = false;
  private latest?: Extract<CameraHandsReply, { type: "hands" }>;
  private sampled = -Infinity;
  private fingers: Finger[] = [];
  private grip?: Grip;
  failed = false;

  constructor(private readonly rig: XRSceneRig) {}

  get enabled() {
    return !!this.worker;
  }
  get ready() {
    return !!this.worker && !this.loading && this.pending === undefined;
  }
  get status() {
    if (this.failed) return "Retry";
    if (!this.enabled) return "Off";
    if (this.loading) return "Loading…";
    if (!this.grip) return "Ready";
    return this.grip.spread ? "Two hands" : "Grabbing";
  }

  start() {
    this.stop();
    this.loading = true;
    this.since = performance.now();
    try {
      const worker = new Worker(new URL("./camera-hands-worker.ts", import.meta.url), {
        type: "module",
      });
      this.worker = worker;
      worker.onmessage = ({ data }: MessageEvent<CameraHandsReply>) => {
        if (worker !== this.worker) return;
        if (data.type === "error") return this.stop(true);
        if (data.type === "ready") this.loading = false;
        else if (data.time === this.pending) {
          this.pending = undefined;
          if (!this.discard) this.latest = data;
        }
      };
      worker.onerror = (event) => {
        event.preventDefault();
        if (worker === this.worker) this.stop(true);
      };
      worker.onmessageerror = () => {
        if (worker === this.worker) this.stop(true);
      };
      const base = new URL(`${import.meta.env?.BASE_URL ?? "/"}camera-ai`, document.baseURI).href;
      worker.postMessage({ type: "init", base } satisfies CameraHandsRequest);
    } catch {
      this.stop(true);
    }
  }

  submit(image: ImageData, time: number) {
    if (!this.ready) return;
    this.pending = time;
    this.discard = false;
    try {
      this.worker?.postMessage({ type: "frame", image, time } satisfies CameraHandsRequest, [
        image.data.buffer,
      ]);
    } catch {
      this.stop(true);
    }
  }

  frame(now: number, allowGestures: boolean) {
    if (!this.worker) return;
    if (
      (this.loading && now - this.since > 30000) ||
      (this.pending !== undefined && now - this.pending > 5000)
    )
      return this.stop(true);
    if (!allowGestures) return this.invalidate();
    const result = this.latest;
    this.latest = undefined;
    if (now - this.sampled > maxAge) this.release();
    if (!result || now - result.time > maxAge) return;
    this.sampled = result.time;
    this.update(result.hands, result.time);
  }

  private release() {
    this.fingers.length = 0;
    this.grip = undefined;
  }
  invalidate() {
    this.latest = undefined;
    this.discard = true;
    this.release();
  }
  stop(failed = false) {
    this.worker?.terminate();
    this.worker = undefined;
    this.pending = undefined;
    this.loading = false;
    this.failed = failed;
    this.invalidate();
  }
  dispose() {
    this.stop();
  }

  private update(hands: HandPinch[], time: number) {
    // Use screen-height units with +Y up. Distances and angles remain
    // isotropic even on very narrow phones.
    const camera = this.rig.camera;
    const candidates = hands
      .filter((h) => h.gap <= 0.44)
      .map((hand) => ({
        point: new Vector2((hand.x - 0.5) * camera.aspect, 0.5 - hand.y),
        gap: hand.gap,
      }));
    // MediaPipe may reorder its two predictions between frames. Associate
    // nearby fingertips before smoothing, never bridge a large tracking jump.
    const matches = this.fingers.flatMap((finger) =>
      candidates.map((candidate) => ({
        finger,
        candidate,
        distance: finger.point.distanceTo(candidate.point),
      })),
    );
    const kept = new Set<Finger>();
    for (const { finger, candidate, distance } of matches.sort((a, b) => a.distance - b.distance)) {
      const index = candidates.indexOf(candidate);
      if (distance > 0.2 || index < 0 || kept.has(finger)) continue;
      if (candidate.gap > 0.26 && !this.grip?.fingers.includes(finger)) continue;
      if (distance > 0.005) finger.point.lerp(candidate.point, Math.min(0.9, 0.3 + 8 * distance));
      candidates.splice(index, 1);
      kept.add(finger);
    }
    this.fingers = this.fingers.filter((finger) => kept.has(finger));
    for (const { point, gap } of candidates)
      if (gap <= 0.26) this.fingers.push({ point, since: time });

    const fingers = this.fingers.filter((finger) => time - finger.since >= 65);
    const previous = this.grip;
    this.grip = undefined;
    if (!fingers.length) return;
    const centre = fingers[0].point.clone();
    const spread = fingers[1]?.point.clone().sub(centre);
    if (spread) {
      if (spread.length() < 0.08) return;
      centre.addScaledVector(spread, 0.5);
    }
    camera.updateWorldMatrix(true, false);
    const next = { fingers, centre, spread };
    if (!previous?.fingers.some((finger) => fingers.includes(finger)) && !this.nearClay(next))
      return;
    this.grip = next;
    // A newly joined or released hand establishes a new baseline.
    if (
      previous &&
      previous.fingers.length === fingers.length &&
      fingers.every((finger, i) => previous.fingers[i] === finger)
    )
      this.move(previous, next);
  }

  private nearClay(grip: Grip) {
    const { camera, sculptureRoot } = this.rig;
    const bounds = this.rig.visibleBounds();
    if (bounds.isEmpty()) return false;
    bounds.applyMatrix4(
      new Matrix4().multiplyMatrices(camera.matrixWorldInverse, sculptureRoot.matrixWorld),
    );
    if (bounds.min.z >= -camera.near || bounds.max.z <= -camera.far) return false;
    bounds.max.z = Math.min(-camera.near, bounds.max.z);
    bounds.applyMatrix4(camera.projectionMatrix);
    const margin = 0.06 * Math.min(1, camera.aspect);
    const near = ({ x, y }: Vector2) =>
      x >= (bounds.min.x * camera.aspect) / 2 - margin &&
      x <= (bounds.max.x * camera.aspect) / 2 + margin &&
      y >= bounds.min.y / 2 - margin &&
      y <= bounds.max.y / 2 + margin;
    return near(grip.centre) || grip.fingers.some((finger) => near(finger.point));
  }

  private move(before: Grip, after: Grip) {
    if (
      before.centre.equals(after.centre) &&
      (!before.spread || (after.spread && before.spread.equals(after.spread)))
    )
      return;
    const { camera, workspaceRoot: root, turntable, presentationScale } = this.rig;
    const depth = root.localToWorld(turntable.centre.clone()).project(camera).z;
    if (!(depth >= -1 && depth <= 1)) return;
    // Unproject on the clay's plane, preserving the user's grab point even
    // when the camera tracker has rolled, zoomed or shifted the projection.
    const onPlane = ({ x, y }: Vector2) =>
      new Vector3((2 * x) / camera.aspect, 2 * y, depth).unproject(camera);
    const from = onPlane(before.centre),
      to = onPlane(after.centre);
    const rotation = new Quaternion();
    let ratio = 1;
    if (before.spread && after.spread) {
      const angle = Math.atan2(before.spread.cross(after.spread), before.spread.dot(after.spread));
      const factor = after.spread.length() / before.spread.length();
      if (Math.abs(angle) > 1 || factor > 1.8 || factor < 1 / 1.8) return;
      const axis = new Vector3().setFromMatrixColumn(camera.matrixWorld, 2).normalize();
      rotation.setFromAxisAngle(axis, angle);
      const size = Math.max(
        presentationScale * 0.1,
        Math.min(presentationScale * 4, root.scale.x * factor),
      );
      ratio = size / root.scale.x;
      root.scale.setScalar(size);
      root.quaternion.premultiply(rotation).normalize();
    }
    root.position.sub(from).multiplyScalar(ratio).applyQuaternion(rotation).add(to);
    root.updateWorldMatrix(true, true);
  }
}
