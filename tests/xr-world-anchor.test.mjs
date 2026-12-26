import assert from "node:assert/strict";
import test from "node:test";
import { Quaternion, Vector3 } from "three";
import { XRWorldAnchor } from "../work/test-build/xr-world-anchor.mjs";

const handle = "6eac5659-a96a-4428-bcad-a99afd54e31f";
const key = "sculpt.xr-anchor.v1";
const pin = { project: "sculpt-7", foot: [12, -1, 20], scale: 0.001, actual: true };
const point = new Vector3(0.1, 0.2, -0.9);
const rotation = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 2);
class Transform {
  constructor(position, orientation) {
    this.position = position;
    this.orientation = orientation;
  }
}
function native() {
  return {
    anchorSpace: {},
    deleted: false,
    delete() {
      this.deleted = true;
    },
    requestPersistentHandle: async () => handle,
  };
}
function fixture(t) {
  const records = new Map();
  const storage = {
    getItem: (key) => records.get(key) ?? null,
    setItem: (key, v) => records.set(key, v),
    removeItem: (key) => records.delete(key),
  };
  for (const [key, value] of [
    ["localStorage", storage],
    ["XRRigidTransform", Transform],
  ]) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  const source = native(),
    restored = native(),
    released = [];
  const session = {
    enabledFeatures: ["anchors"],
    visibilityState: "visible",
    restorePersistentAnchor: async (id) => {
      assert.equal(id, handle);
      return restored;
    },
    deletePersistentAnchor: async (id) => {
      released.push(id);
      source.delete();
      restored.delete();
    },
  };
  const reference = {};
  const created = [];
  const frame = {
    session,
    trackedAnchors: new Set([source, restored]),
    createAnchor: async (pose, space) => {
      created.push({ pose, space });
      return source;
    },
    getPose: (space, ref) => {
      assert.equal(ref, reference);
      assert.ok([source.anchorSpace, restored.anchorSpace].includes(space));
      return { transform: new Transform(point, rotation) };
    },
  };
  const labels = [];
  const control = new XRWorldAnchor(() => labels.push(control.status));
  control.start(session);
  const update = (tracked = true) => control.update(frame, reference, tracked);
  const place = async () => {
    control.place(point, rotation);
    update();
    await Promise.resolve();
    return update();
  };
  return {
    records,
    storage,
    session,
    frame,
    reference,
    control,
    labels,
    source,
    restored,
    released,
    created,
    update,
    place,
  };
}

test("anchor creation uses the snapped pose in a live XR frame and never writes on placement", async (t) => {
  const { control, labels, created, frame, reference, update, source, records } = fixture(t);
  assert.ok(control.persistent);
  assert.equal(control.canSave, false);
  const position = point.clone();
  control.place(position, rotation);
  position.set(4, 4, 4);
  assert.equal(update(false), undefined);
  assert.equal(control.update(frame, null, true), undefined);
  assert.equal(control.update({ ...frame, session: {} }, reference, true), undefined);
  assert.equal(created.length, 0);
  assert.equal(update(), undefined);
  assert.equal(created.length, 1);
  assert.equal(created[0].space, reference);
  assert.deepEqual(Object.values(created[0].pose.position), point.toArray());
  assert.deepEqual(Object.values(created[0].pose.orientation), rotation.toArray());
  await Promise.resolve();
  const first = update();
  assert.ok(first.point.equals(point));
  assert.ok(first.rotation.equals(rotation));
  assert.equal(control.canSave, true);
  const count = labels.length;
  assert.equal(update(), undefined);
  assert.equal(labels.length, count);
  frame.getPose = () => ({ transform: new Transform(new Vector3(0, 0, -1), rotation) });
  assert.deepEqual(update().point.toArray(), [0, 0, -1]);
  assert.ok(first.point.equals(point));
  control.detach();
  assert.ok(source.deleted);
  assert.equal(update(), undefined);
  assert.equal(records.size, 0);
});

test("a temporary native failure retries the original placement only in a fresh tracked frame", async (t) => {
  const { control, session, frame, reference, created, records, update } = fixture(t);
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const first = point.clone();
  control.place(first, rotation);
  const unavailable = {
    session,
    createAnchor: async () => {
      throw new DOMException("Tracking recovering", "OperationError");
    },
  };
  control.update(unavailable, reference, true);
  first.set(5, 5, 5);
  await Promise.resolve();
  assert.equal(control.busy, true);
  assert.equal(control.canSave, false);
  now = 100;
  update();
  now = 160;
  update(false);
  session.visibilityState = "hidden";
  update();
  session.visibilityState = "visible";
  control.update(frame, null, true);
  assert.equal(created.length, 0);
  update();
  assert.equal(created.length, 1);
  assert.deepEqual(Object.values(created[0].pose.position), point.toArray());
  await Promise.resolve();
  assert.ok(update().point.equals(point));
  assert.equal(control.canSave, true);
  assert.equal(records.size, 0);
});

test("retries stop after two attempts and never cross a reference space, detach or failed restore", async (t) => {
  const { control, frame, reference, update, records, session } = fixture(t);
  let now = 0;
  let creates = 0;
  t.mock.method(performance, "now", () => now);
  frame.createAnchor = async () => {
    creates++;
    throw new DOMException("Tracking recovering", "OperationError");
  };
  control.place(point, rotation);
  for (now of [0, 150, 300, 550, 1500, 3000]) {
    update();
    await Promise.resolve();
  }
  assert.equal(creates, 3);
  assert.equal(control.busy, false);
  assert.match(control.status, /Couldn't anchor/);

  control.place(point, rotation);
  update();
  await Promise.resolve();
  now += 500;
  control.update(frame, {}, true);
  assert.equal(control.busy, false);
  assert.equal(creates, 4);

  control.place(point, rotation);
  control.update(frame, reference, true);
  control.detach();
  await Promise.resolve();
  now += 500;
  update();
  assert.equal(creates, 5);
  assert.equal(control.busy, false);

  records.set(key, handle);
  session.restorePersistentAnchor = async () => {
    throw new DOMException("Unavailable", "OperationError");
  };
  control.start(session);
  await control.restore();
  assert.equal(control.busy, false);
  assert.match(control.status, /Couldn't restore/);
  assert.equal(control.saved, true);
});

test("missing tracking, emulation and invalid results never send stale poses", async (t) => {
  const { control, frame, session, place, update } = fixture(t);
  await place();
  frame.trackedAnchors.clear();
  assert.equal(update(), undefined);
  assert.equal(control.canSave, false);
  frame.trackedAnchors = undefined;
  assert.ok(update());
  session.visibilityState = "hidden";
  assert.equal(update(), undefined);
  session.visibilityState = "visible";
  const original = frame.getPose;
  for (const bad of [
    () => null,
    () => {
      throw new Error();
    },
    (...args) => ({ ...original(...args), emulatedPosition: true }),
    () => ({ transform: new Transform(new Vector3(NaN, 0, 0), rotation) }),
    () => ({ transform: new Transform(point, new Quaternion(0, 0, 0, 0)) }),
  ]) {
    frame.getPose = bad;
    assert.equal(update(), undefined);
    assert.equal(control.canSave, false);
  }
  frame.getPose = original;
  assert.ok(update());
});

test("save, return in a fresh tracking space and forget act only on the opaque slot", async (t) => {
  const { records, control, session, source, frame, reference, released, restored, labels, place } =
    fixture(t);
  await place();
  await control.save();
  assert.deepEqual([...records.values()], [handle]);
  assert.equal(control.saved, true);
  assert.equal(control.canSave, false);
  control.stop();
  assert.ok(source.deleted);
  assert.equal(released.length, 0);
  const next = { ...session };
  control.start(next);
  assert.ok(control.saved);
  assert.equal(control.update(frame, reference, true), undefined);
  await control.restore();
  assert.equal(control.restoredPin, undefined);
  const pose = control.update(
    {
      ...frame,
      session: next,
      getPose(space) {
        assert.equal(space, restored.anchorSpace);
        return { transform: new Transform(new Vector3(2, 0, -0.7), rotation) };
      },
    },
    reference,
    true,
  );
  assert.deepEqual(pose.point.toArray(), [2, 0, -0.7]);
  assert.match(control.status, /Tracking saved/);
  await control.forget();
  assert.equal(records.size, 0);
  assert.deepEqual(released, [handle]);
  assert.equal(control.saved, false);
  assert.ok(labels.every((text) => !text.includes(handle)));
});

test("model pins are private snapshots of project-local data, available before the first pose", async (t) => {
  const { records, control, session, place, update, frame, restored } = fixture(t);
  await place();
  const input = { ...pin, foot: [...pin.foot], point, surfaceRotation: rotation };
  const saving = control.save(input);
  input.foot[0] = 99;
  await saving;
  assert.deepEqual(JSON.parse(records.get(key)), { handle, pin });
  assert.deepEqual(control.restoredPin, pin);
  control.restoredPin.foot[1] = 7;
  assert.deepEqual(control.restoredPin, pin);
  control.detach();
  assert.equal(control.hasAnchor, false);
  assert.equal(control.restoredPin, undefined);
  control.start(session);
  assert.equal(control.restoredPin, undefined);
  frame.trackedAnchors.clear();
  await control.restore();
  assert.equal(update(), undefined);
  assert.ok(control.hasAnchor);
  assert.deepEqual(control.restoredPin, pin);
  frame.trackedAnchors.add(restored);
  assert.ok(update());
  await control.forget();
  assert.equal(control.hasAnchor, false);
  assert.equal(control.restoredPin, undefined);
  assert.equal(records.size, 0);
});

test("rotation and slide stay local to the native anchor across sessions", async (t) => {
  const { records, control, session, place, update } = fixture(t);
  await place();
  const tilt = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 0.6).toArray();
  const offset = [0.24, -0.17];
  const input = { ...pin, rotation: [...tilt], offset: [...offset] };
  const saving = control.save(input);
  input.rotation.fill(0);
  input.offset.fill(0);
  await saving;
  const expected = { ...pin, rotation: tilt, offset };
  assert.deepEqual(JSON.parse(records.get(key)).pin, expected);
  control.start(session);
  await control.restore();
  const anchor = update();
  assert.ok(anchor.rotation.equals(rotation));
  assert.ok(anchor.point.equals(point));
  assert.deepEqual(control.restoredPin, expected);
  control.restoredPin.rotation.fill(0);
  control.restoredPin.offset.fill(0);
  assert.deepEqual(control.restoredPin, expected);
});

test("invalid pins cannot be saved or applied, but a valid handle can still be forgotten", async (t) => {
  const { control, place, session, records, released, source } = fixture(t);
  await place();
  let requested = false;
  source.requestPersistentHandle = async () => {
    requested = true;
    return handle;
  };
  await control.save({ ...pin, foot: [1, 2, NaN] });
  await control.save({ ...pin, rotation: [0, 0, 0, 0] });
  await control.save({ ...pin, rotation });
  await control.save({ ...pin, offset: [0, Infinity] });
  await control.save({ ...pin, offset: [21, 22] });
  assert.equal(requested, false);
  assert.equal(records.size, 0);
  assert.ok(control.canSave);
  records.set(key, "{broken");
  control.start(session);
  assert.equal(control.saved, false);
  for (const bad of [{ scale: -1 }, { offset: [1, null] }, { offset: [0, 31] }]) {
    records.set(key, JSON.stringify({ handle, pin: { ...pin, ...bad } }));
    control.start(session);
    await control.restore();
    assert.ok(control.hasAnchor);
    assert.equal(control.restoredPin, undefined);
  }
  await control.forget();
  assert.deepEqual(released, [handle]);
  assert.equal(records.size, 0);
});

test("unsupported or transient-only runtimes and blocked storage retain ordinary placement", async (t) => {
  const { control, frame, storage, session, created, place } = fixture(t);
  control.start({ ...session, enabledFeatures: ["hit-test"] });
  assert.equal(control.supported, false);
  assert.equal(control.persistent, false);
  assert.match(control.status, /unavailable/);
  control.place(point, rotation);
  assert.equal(control.busy, false);
  assert.equal(created.length, 0);
  storage.getItem = () => {
    throw new Error("private");
  };
  control.start(session);
  assert.equal(control.persistent, false);
  assert.ok(await place());
  assert.match(control.status, /session only/);
  frame.createAnchor = async () => {
    throw new DOMException("declined", "NotAllowedError");
  };
  assert.equal(await place(), undefined);
  assert.equal(control.busy, false);
  assert.match(control.status, /Couldn't anchor/);
});

test("stale creations and restores release late anchors without moving the next placement", async (t) => {
  const { control, frame, place, update, records, source, session, restored } = fixture(t);
  const request = Promise.withResolvers();
  frame.createAnchor = () => request.promise;
  await place();
  assert.ok(control.busy);
  control.detach();
  request.resolve(source);
  await Promise.resolve();
  assert.ok(source.deleted);
  assert.equal(update(), undefined);
  const result = Promise.withResolvers();
  session.restorePersistentAnchor = () => result.promise;
  records.set(key, JSON.stringify({ handle, pin }));
  control.start(session);
  const pending = control.restore();
  control.stop();
  result.resolve(restored);
  await pending;
  assert.ok(restored.deleted);
  assert.equal(control.hasAnchor, false);
  assert.equal(control.restoredPin, undefined);
  assert.equal(records.size, 1);
  assert.equal(update(), undefined);
});

test("an unpublished save is rolled back after either a storage failure or a manual move", async (t) => {
  const { control, source, session, storage, place, records, released } = fixture(t);
  const request = Promise.withResolvers();
  await place();
  source.requestPersistentHandle = () => request.promise;
  const saving = control.save(pin);
  control.detach();
  request.resolve(handle);
  await saving;
  assert.deepEqual(released, [handle]);
  assert.equal(control.restoredPin, undefined);
  assert.equal(records.size, 0);
  control.start(session);
  await place();
  storage.setItem = () => {
    throw new Error("no space");
  };
  await control.save(pin);
  assert.deepEqual(released, [handle, handle]);
  assert.equal(control.restoredPin, undefined);
  assert.equal(records.size, 0);
  assert.equal(control.busy, false);
  assert.equal(control.saved, false);
  assert.match(control.status, /site storage/);
});

test("a late deletion cancels returning to the deleted pin and preserves a different stored slot", async (t) => {
  const { control, session, records, restored, place } = fixture(t);
  await place();
  await control.save(pin);
  const deletion = Promise.withResolvers();
  const returning = Promise.withResolvers();
  session.deletePersistentAnchor = () => deletion.promise;
  session.restorePersistentAnchor = () => returning.promise;
  const pending = control.forget();
  control.detach();
  const restore = control.restore();
  const newer = JSON.stringify({ handle: "another-handle", pin });
  records.set(key, newer);
  deletion.resolve();
  await pending;
  returning.resolve(restored);
  await restore;
  assert.ok(restored.deleted);
  assert.equal(control.saved, false);
  assert.equal(control.busy, false);
  assert.equal(control.hasAnchor, false);
  assert.equal(control.restoredPin, undefined);
  assert.equal(records.get(key), newer);
});

test("an unremovable local record never keeps the deleted model pin attached", async (t) => {
  const { control, storage, place, records } = fixture(t);
  await place();
  await control.save(pin);
  storage.removeItem = () => {
    throw new Error("blocked");
  };
  await control.forget();
  assert.equal(control.saved, false);
  assert.equal(control.hasAnchor, false);
  assert.equal(control.restoredPin, undefined);
  assert.match(control.status, /Clear site storage/);
  assert.equal(records.size, 1);
});

test("failed save, restore and delete operations disclose no handles and keep the previous record", async (t) => {
  const { control, source, session, records, labels, place } = fixture(t);
  await place();
  const persist = source.requestPersistentHandle;
  const denied = async () => {
    throw new Error(handle);
  };
  source.requestPersistentHandle = denied;
  await control.save();
  assert.equal(control.saved, false);
  source.requestPersistentHandle = persist;
  await control.save();
  control.start(session);
  session.restorePersistentAnchor = denied;
  await control.restore();
  assert.equal(control.busy, false);
  session.deletePersistentAnchor = denied;
  await control.forget();
  assert.equal(control.saved, true);
  assert.deepEqual([...records.values()], [handle]);
  control.start({ ...session, restorePersistentAnchor: undefined });
  assert.equal(control.persistent, false);
  assert.equal(control.saved, true);
  assert.match(control.status, /unavailable/);
  assert.ok(labels.every((text) => !text.includes(handle)));
});
