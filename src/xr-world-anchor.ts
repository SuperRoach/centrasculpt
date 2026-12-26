import { Quaternion, Vector3 } from "three";
import { type ModelPin, validPin } from "./xr-alignment";

// Site storage holds a native handle and optional project-local model data.
// Only the browser can locate the real surface in a later XR session.
const storageKey = "sculpt.xr-anchor.v1";
type Slot = { handle: string; pin?: ModelPin };
type Pose = { point: Vector3; rotation: Quaternion };
type Placement = Pose & { reference?: XRReferenceSpace; retries: number; retryAt: number };
type Operation = "creating" | "saving" | "restoring" | "forgetting";
const retryDelays = [150, 400];

function validHandle(value: string | null): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 256 && !/\s/.test(value);
}

function copyPin({ project, foot, scale, actual }: ModelPin): ModelPin {
  return { project, foot: [...foot], scale, actual };
}

function readSlot(): Slot | undefined {
  const value = localStorage.getItem(storageKey);
  if (!value || value.length > 4096) return;
  // Older saves contain a raw handle, without model information.
  if (!value.startsWith("{")) return validHandle(value) ? { handle: value } : undefined;
  try {
    const { handle, pin } = JSON.parse(value) as Slot;
    if (validHandle(handle))
      return { handle, pin: pin && validPin(pin) ? copyPin(pin) : undefined };
  } catch {
    // A partial record cannot identify a safe native anchor.
  }
}

function release(anchor?: XRAnchor) {
  try {
    anchor?.delete();
  } catch {
    // Already detached or the session ended.
  }
}

function validPose({ point, rotation }: Pose) {
  const n = rotation.lengthSq();
  return Number.isFinite(point.lengthSq()) && Number.isFinite(n) && n > 1e-8;
}

/** One active placement and one explicitly saved slot per origin. Native
 * creation runs on the next XR frame, never inside a later DOM tap event. */
export class XRWorldAnchor {
  private session?: XRSession;
  private anchor?: XRAnchor;
  private slot?: Slot;
  private storage = false;
  private pending?: Placement;
  private last?: Pose;
  private operation?: Operation;
  private generation = 0;
  private attachedToSlot = false;
  private located = false;
  private message = "";
  private readonly current = { point: new Vector3(), rotation: new Quaternion() };
  constructor(private changed: () => void) {}

  get supported() {
    const runtime = globalThis as { XRFrame?: { prototype?: XRFrame } };
    return (
      !!this.session &&
      (this.session.enabledFeatures?.includes("anchors") ??
        !!(runtime.XRFrame?.prototype?.createAnchor || this.session.restorePersistentAnchor))
    );
  }
  get persistent() {
    return (
      this.supported &&
      this.storage &&
      !!this.session?.restorePersistentAnchor &&
      !!this.session.deletePersistentAnchor &&
      (!this.anchor || !!this.anchor.requestPersistentHandle || this.saved)
    );
  }
  get saved() {
    return !!this.slot;
  }
  get hasAnchor() {
    return !!this.anchor;
  }
  get restoredPin(): ModelPin | undefined {
    return this.attachedToSlot && this.slot?.pin ? copyPin(this.slot.pin) : undefined;
  }
  get busy() {
    return !!this.operation || !!this.pending;
  }
  get canSave() {
    return (
      this.persistent &&
      !this.saved &&
      this.located &&
      !this.busy &&
      !!this.anchor?.requestPersistentHandle
    );
  }
  get status() {
    if (this.operation === "saving") return "Saving anchor…";
    if (this.operation === "restoring") return "Finding saved anchor…";
    if (this.operation === "forgetting") return "Forgetting anchor…";
    if (this.busy) return "Anchoring model…";
    if (this.message) return this.message;
    if (this.saved && !this.persistent)
      return "Saved anchor unavailable here. Try a compatible AR session.";
    if (!this.supported) return "Native anchors unavailable. Placement still works.";
    if (this.anchor && !this.located) return "Finding anchor. Aim back at the surface.";
    if (this.attachedToSlot) return "Tracking saved anchor.";
    if (this.saved) return "Return to your saved anchor or forget it to save a new one.";
    if (!this.persistent)
      return this.anchor
        ? "Anchored for this session only."
        : "Anchors last for this session only.";
    if (!this.anchor) return "Place the model on a surface to anchor it.";
    return "Anchored. Save to return here later.";
  }

  start(session: XRSession) {
    this.stop();
    this.session = session;
    try {
      this.slot = readSlot();
      this.storage = true;
    } catch {
      // Transient tracking works with site storage disabled.
    }
    this.changed();
  }
  private clear() {
    this.generation++;
    this.pending = this.last = this.operation = undefined;
    this.attachedToSlot = this.located = false;
    this.message = "";
    release(this.anchor);
    this.anchor = undefined;
  }
  detach() {
    this.clear();
    this.changed();
  }
  stop() {
    this.clear();
    this.session = undefined;
    this.storage = false;
    this.slot = undefined;
  }

  place(point: Vector3, rotation: Quaternion) {
    this.clear();
    if (this.supported && validPose({ point, rotation }))
      this.pending = {
        point: point.clone(),
        rotation: rotation.clone().normalize(),
        retries: 0,
        retryAt: 0,
      };
    this.changed();
  }

  private async acquire(create: () => Promise<XRAnchor>, placement?: Placement) {
    const id = this.generation;
    this.operation = placement ? "creating" : "restoring";
    this.changed();
    try {
      const result = await create();
      if (id !== this.generation) {
        if (result !== this.anchor) release(result);
        return;
      }
      this.anchor = result;
      this.attachedToSlot = !placement;
    } catch (error) {
      if (id !== this.generation) return;
      // Native creation can fail while the phone is still mapping the table.
      // Only retry on a later live frame, never from a timer or a stale frame.
      if (
        placement &&
        error instanceof DOMException &&
        error.name === "OperationError" &&
        placement.retries < retryDelays.length
      ) {
        placement.retryAt = performance.now() + retryDelays[placement.retries++];
        this.pending = placement;
      } else {
        this.message = placement
          ? "Couldn't anchor here. The model stays where you placed it."
          : "Couldn't restore the anchor. Return to the same area and retry.";
      }
    }
    if (id === this.generation) {
      this.operation = undefined;
      this.changed();
    }
  }

  update(frame: XRFrame, reference: XRReferenceSpace | null, tracked: boolean): Pose | undefined {
    if (!this.session || frame.session !== this.session) return;
    const usable = tracked && this.session.visibilityState === "visible";
    if (this.pending && usable && reference) {
      const placement = this.pending;
      if (placement.reference && placement.reference !== reference) {
        this.pending = undefined;
        this.message = "Tracking space changed. Place the model again.";
        this.changed();
        return;
      }
      if (performance.now() < placement.retryAt) return;
      placement.reference = reference;
      const { point, rotation } = placement;
      this.pending = undefined;
      void this.acquire(() => {
        if (!frame.createAnchor) throw new Error();
        const pose = new XRRigidTransform(
          { x: point.x, y: point.y, z: point.z },
          { x: rotation.x, y: rotation.y, z: rotation.z, w: rotation.w },
        );
        return frame.createAnchor(pose, reference);
      }, placement);
    }
    if (!this.anchor) return;
    let valid = false;
    try {
      if (usable && reference && (!frame.trackedAnchors || frame.trackedAnchors.has(this.anchor))) {
        const pose = frame.getPose(this.anchor.anchorSpace, reference);
        if (pose && !pose.emulatedPosition) {
          this.current.point.copy(pose.transform.position);
          this.current.rotation.copy(pose.transform.orientation);
          valid = validPose(this.current);
        }
      }
    } catch {
      // Some runtimes throw when a tracked anchor disappears.
    }
    if (this.located !== valid) {
      this.located = valid;
      this.last = undefined;
      this.changed();
    }
    if (!valid) return;
    const { point, rotation } = this.current;
    rotation.normalize();
    // Avoid refitting all visible meshes on every tick of a stationary pose.
    if (
      this.last &&
      this.last.point.distanceToSquared(point) < 1e-8 &&
      Math.abs(this.last.rotation.dot(rotation)) > 0.99999999
    )
      return;
    this.last = { point: point.clone(), rotation: rotation.clone() };
    return this.last;
  }

  async save(pin?: ModelPin) {
    const session = this.session;
    const anchor = this.anchor;
    if (!this.canSave || !session?.deletePersistentAnchor || !anchor?.requestPersistentHandle)
      return;
    if (pin !== undefined && !validPin(pin)) {
      this.message = "Couldn't save the model placement. Place the model again.";
      this.changed();
      return;
    }
    const model = pin && copyPin(pin);
    const id = this.generation;
    this.operation = "saving";
    this.changed();
    try {
      const handle = await anchor.requestPersistentHandle();
      if (!validHandle(handle)) throw new Error();
      const slot = { handle, pin: model };
      try {
        if (id !== this.generation || readSlot()) throw new Error();
        localStorage.setItem(storageKey, model ? JSON.stringify(slot) : handle);
      } catch {
        // Roll back an unpublished handle after cancellation or a failed write.
        try {
          await session.deletePersistentAnchor(handle);
        } catch {
          if (id !== this.generation) return;
          this.slot = slot;
          this.attachedToSlot = true;
          this.message = "Browser storage failed. Forget the anchor before leaving AR.";
          return;
        }
        if (id !== this.generation) return;
        this.anchor = undefined;
        this.located = false;
        this.message = "Couldn't store this anchor. Check site storage and place again.";
        return;
      }
      this.slot = slot;
      this.attachedToSlot = true;
      this.message = "";
    } catch {
      if (id === this.generation)
        this.message = "Saving unavailable. Your anchor is still active for this session.";
    } finally {
      if (id === this.generation) {
        this.operation = undefined;
        this.changed();
      }
    }
  }

  async restore() {
    const session = this.session;
    const handle = this.slot?.handle;
    if (!this.persistent || !session?.restorePersistentAnchor || !handle || this.busy) return;
    if (this.attachedToSlot && this.located) return;
    const restore = session.restorePersistentAnchor.bind(session);
    this.clear();
    await this.acquire(() => restore(handle));
  }

  private removeSlot(handle: string, id: number) {
    if (this.slot?.handle !== handle) return;
    this.slot = undefined;
    // A manual move can dismiss the busy state while native deletion
    // continues. Cancel only a return to this now-deleted slot.
    if (this.operation === "restoring") this.clear();
    if (this.attachedToSlot) {
      this.anchor = undefined;
      this.located = this.attachedToSlot = false;
      this.last = undefined;
    }
    if (id !== this.generation) this.changed();
  }

  async forget() {
    const session = this.session;
    const handle = this.slot?.handle;
    if (!this.persistent || !session?.deletePersistentAnchor || !handle || this.busy) return;
    const id = this.generation;
    this.operation = "forgetting";
    this.changed();
    try {
      try {
        await session.deletePersistentAnchor(handle);
      } catch (error) {
        // The browser may have cleared this anchor since the last session.
        if (
          !(
            error instanceof DOMException &&
            error.name === "InvalidStateError" &&
            session.persistentAnchors &&
            !session.persistentAnchors.includes(handle)
          )
        )
          throw error;
      }
      this.removeSlot(handle, id);
      if (readSlot()?.handle === handle) localStorage.removeItem(storageKey);
      if (id === this.generation) this.message = "Saved anchor removed.";
    } catch {
      if (id === this.generation)
        this.message = this.saved
          ? "Couldn't forget this anchor. Try again."
          : "Anchor removed. Clear site storage to remove its local entry.";
    } finally {
      if (id === this.generation) {
        this.operation = undefined;
        this.changed();
      }
    }
  }
}
