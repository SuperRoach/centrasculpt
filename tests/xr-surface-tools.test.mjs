import assert from "node:assert/strict";
import test from "node:test";
import {
  BoxGeometry,
  Group,
  Mesh,
  PerspectiveCamera,
  Quaternion,
  Raycaster,
  Vector2,
  Vector3,
} from "three";
import {
  aimSurface,
  PlacementPulses,
  pastTableEdge,
  SurfacePlacement,
  snapSurface,
  XRMeasure,
} from "../work/test-build/xr-surface-tools.mjs";
import { anchorModel } from "../work/test-build/xr-tracked-ar.mjs";

const x = new Vector3(1, 0, 0);
const y = new Vector3(0, 1, 0);
const z = new Vector3(0, 0, 1);
const origin = new Vector3();

test("ring damps jitter but follows a deliberate move or new surface immediately", () => {
  const reticle = { position: origin.clone(), quaternion: new Quaternion() };
  const pose = {
    point: new Vector3(0.006, 0, 0),
    rotation: new Quaternion().setFromAxisAngle(y, 0.04),
  };
  aimSurface(reticle, pose, 16);
  assert.ok(reticle.position.x > 0 && reticle.position.x < 0.003);
  assert.ok(reticle.quaternion.angleTo(pose.rotation) > 0.02);
  assert.equal(pose.point.x, 0.006);
  pose.point.x = 0.1;
  aimSurface(reticle, pose, 16);
  near(reticle.position, pose.point);
  pose.point.y = 0.004;
  aimSurface(reticle, pose, Infinity);
  near(reticle.position, pose.point);
  pose.rotation.setFromAxisAngle(x, Math.PI / 2);
  aimSurface(reticle, pose, 16);
  assert.ok(reticle.quaternion.equals(pose.rotation));
});

test("a placement signals readiness once and respects vibration restrictions", () => {
  const results = [];
  const phone = {
    navigator: { vibrate: (ms) => results.push(ms) },
    matchMedia: () => ({ matches: false }),
  };
  const pulses = new PlacementPulses();
  pulses.signal("ready", phone);
  pulses.signal("ready", phone);
  pulses.signal("placed", phone);
  assert.deepEqual(results, [9, 18]);
  phone.matchMedia = () => ({ matches: true });
  new PlacementPulses().signal("placed", phone);
  assert.deepEqual(results, [9, 18]);
  const denied = {
    navigator: {
      vibrate: () => {
        throw Error("Permission denied");
      },
    },
  };
  assert.doesNotThrow(() => new PlacementPulses().signal("ready", denied));
  assert.doesNotThrow(() => new PlacementPulses().signal("ready", { navigator: {} }));
});

test("edge hints require a measured tabletop and a broad drop below the shifted base", () => {
  const plane = new SurfacePlacement(origin, new Quaternion(), [0.25, 0]);
  const sample = (height) => ({
    width: 64,
    height: 64,
    project: (p, out) => !!out.set(p.x + 0.4, 0.5, 1),
    worldPoint: (u, v, out) => {
      const d = height(u, v);
      if (d === undefined) return false;
      out.set(u, d, v);
      return true;
    },
  });
  const edge = (height) => pastTableEdge(sample(height), origin, plane);
  assert.equal(
    edge((u) => (u > 0.55 ? -0.3 : 0)),
    true,
  );
  assert.equal(
    edge((u) => (u > 0.55 ? -0.03 : 0)),
    false,
  );
  assert.equal(
    edge((u) => (u > 0.55 ? 0.3 : 0)),
    false,
  );
  assert.equal(
    edge((u) => (u > 0.55 ? undefined : 0)),
    false,
  );
  assert.equal(
    edge((u, v) => (u === 0.65 && v === 0.5 ? -0.3 : 0)),
    false,
  );
  assert.equal(
    edge(() => -0.3),
    false,
  );
  near(plane.contact, new Vector3(0.25, 0, 0));
  plane.refine(origin, new Quaternion().setFromAxisAngle(x, Math.PI / 2));
  assert.equal(
    edge((u) => (u > 0.55 ? -0.3 : 0)),
    false,
  );
});

test("brief anchor loss eases to the fresh pose without changing the slide offset", () => {
  const plane = new SurfacePlacement(origin, new Quaternion(), [0.08, 0.02]);
  const pose = {
    point: new Vector3(0.04, 0, 0),
    rotation: new Quaternion().setFromAxisAngle(y, 0.1),
  };
  assert.equal(plane.resume(pose, 0), pose);
  plane.interrupt(10);
  near(plane.resume(pose, 220).point, origin);
  const halfway = plane.resume(undefined, 290);
  near(halfway.point, new Vector3(0.02, 0, 0));
  assert.ok(Math.abs(halfway.rotation.angleTo(pose.rotation) - 0.05) < 1e-6);
  assert.equal(plane.resume(undefined, 360), pose);
  assert.equal(plane.resume(undefined, 370), undefined);
  assert.deepEqual(plane.offset, [0.08, 0.02]);
  plane.interrupt(400);
  assert.equal(plane.resume(pose, 2500), pose);
  plane.interrupt(2510);
  pose.point.x = 0.4;
  assert.equal(plane.resume(pose, 2580), pose);
});

function hit(normal, position, twist = 0) {
  return {
    position,
    orientation: new Quaternion()
      .setFromUnitVectors(y, normal)
      .multiply(new Quaternion().setFromAxisAngle(y, twist)),
  };
}

function near(actual, expected) {
  assert.ok(actual.distanceTo(expected) < 1e-7, `${actual.toArray()} vs ${expected.toArray()}`);
}

test("a centred pinch keeps the contact point despite separate finger events and a moving phone", () => {
  const camera = new PerspectiveCamera(60, 0.5, 0.01, 20);
  const plane = new SurfacePlacement(new Vector3(0, -0.3, -1), new Quaternion(), [0.05, 0.1]);
  const before = plane.contact.clone();
  const a = new Vector2(140, 380);
  const b = new Vector2(260, 380);
  const gesture = plane.beginGesture(a, b);
  a.x -= 30;
  gesture(a, b, camera, 400, 800);
  camera.position.x = 0.12;
  camera.updateMatrixWorld();
  b.x += 30;
  assert.equal(gesture(a, b, camera, 400, 800), 1.5);
  near(plane.contact, before);
  assert.deepEqual(plane.offset, [0.05, 0.1]);
});

test("a two-finger slide follows the projected base on tilted surfaces and survives anchor refinement", () => {
  const camera = new PerspectiveCamera(58, 0.5, 0.01, 30);
  camera.position.set(0.1, 0.65, 0.3);
  camera.lookAt(0, 0, -0.8);
  camera.updateMatrixWorld();
  camera.setViewOffset(420, 840, 15, 2, 400, 800);
  const point = new Vector3(0, 0, -0.8);
  for (const normal of [new Vector3(0.12, 1, 0.05).normalize(), z]) {
    const rotation = new Quaternion().setFromUnitVectors(y, normal);
    const plane = new SurfacePlacement(point, rotation, [0.1, -0.02]);
    const start = plane.contact.clone().project(camera);
    const a = new Vector2(145, 150);
    const b = new Vector2(275, 150);
    const gesture = plane.beginGesture(a, b);
    const delta = new Vector2(32, -47);
    assert.equal(gesture(a.add(delta), b.add(delta), camera, 400, 800), 1);
    const end = plane.contact.clone().project(camera);
    near(new Vector2((end.x - start.x) * 200, (start.y - end.y) * 400), delta);
    assert.ok(Math.abs(plane.contact.clone().sub(point).dot(normal)) < 1e-7);
    near(plane.point, point);
    const saved = plane.offset;
    const refined = new Quaternion().setFromAxisAngle(y, 1.1).multiply(rotation);
    const next = new Vector3(0.35, 0.2, -1.1);
    plane.refine(next, refined);
    near(plane.contact, new Vector3(saved[0], 0, saved[1]).applyQuaternion(refined).add(next));
    near(new SurfacePlacement(next, refined, saved).contact, plane.contact);
  }
});

test("a slide past the horizon holds the last good contact and can return to the start", () => {
  const camera = new PerspectiveCamera(70, 0.5, 0.01, 20);
  const plane = new SurfacePlacement(new Vector3(0, -0.25, -1), new Quaternion());
  const a = new Vector2(100, 500);
  const b = new Vector2(300, 500);
  const gesture = plane.beginGesture(a, b);
  gesture(a.setY(480), b.setY(480), camera, 400, 800);
  const valid = plane.contact.clone();
  assert.ok(valid.z < -1);
  gesture(a.setY(200), b.setY(200), camera, 400, 800);
  near(plane.contact, valid);
  gesture(a.setY(500), b.setY(500), camera, 400, 800);
  near(plane.contact, plane.point);
});

test("table and floor face the viewer, ignoring unstable twist and preserving the hit", () => {
  const viewer = new Vector3(1, 1, 0);
  const front = new Vector3(1, 0, 1).normalize();
  for (const height of [-0.8, -0.1]) {
    const plane = hit(y, new Vector3(0, height, -1), -2.5);
    const original = plane.orientation.clone();
    const result = snapSurface(plane, viewer);
    assert.equal(result.kind, "horizontal");
    near(result.point, plane.position);
    assert.notEqual(result.point, plane.position);
    near(y.clone().applyQuaternion(result.rotation), y);
    near(z.clone().applyQuaternion(result.rotation), front);
    assert.ok(plane.orientation.equals(original));
    assert.equal(snapSurface(plane, viewer, "wall"), null);
    assert.equal(snapSurface(plane, viewer, "horizontal").kind, "horizontal");
  }
  const overhead = snapSurface(hit(y, new Vector3(0, -1, 0)), origin);
  near(z.clone().applyQuaternion(overhead.rotation), z);
});

test("wall normal faces the phone and the model stays upright, including reversed normals", () => {
  const target = new Vector3(0, 1, -2);
  const viewer = new Vector3(0.5, 1.5, 0);
  for (const direction of [1, -1]) {
    const wall = hit(z.clone().multiplyScalar(direction), target, direction * 1.1);
    const pose = snapSurface(wall, viewer, "wall");
    assert.equal(pose.kind, "wall");
    assert.equal(snapSurface(wall, viewer).kind, "wall");
    assert.equal(snapSurface(wall, viewer, "horizontal"), null);
    near(x.clone().applyQuaternion(pose.rotation), x);
    near(y.clone().applyQuaternion(pose.rotation), z);
    near(z.clone().applyQuaternion(pose.rotation), y.clone().negate());

    const root = new Group();
    root.scale.setScalar(0.001);
    const box = new BoxGeometry(30, 60, 40).translate(10, 20, -5);
    box.computeBoundingBox();
    const rig = { workspaceRoot: root, visibleBounds: () => box.boundingBox };
    assert.ok(anchorModel(rig, pose.point, pose.rotation));
    near(root.localToWorld(new Vector3(10, -10, -5)), target);
    near(root.localToWorld(new Vector3(10, 50, -5)), target.clone().addScaledVector(z, 0.06));
  }
});

test("small tilts preserve surface contact while steep, downward and invalid hits are ignored", () => {
  const target = new Vector3(0, -0.2, -1);
  for (const normal of [new Vector3(0.1, 1, 0), new Vector3(0.8, 0.1, 1)]) {
    normal.normalize();
    const plane = hit(normal, target, 0.8);
    const pose = snapSurface(plane, origin);
    near(y.clone().applyQuaternion(pose.rotation), normal);
    assert.ok(Math.abs(pose.rotation.length() - 1) < 1e-8);
  }
  assert.equal(snapSurface(hit(y.clone().negate(), target), origin), null);
  assert.equal(snapSurface(hit(new Vector3(0, 1, 1).normalize(), target), origin), null);
  assert.equal(snapSurface(hit(y, origin), origin), null);
  const invalid = new Vector3(1, 0, NaN);
  assert.equal(snapSurface(hit(y, target), invalid), null);
  assert.equal(snapSurface(hit(y, invalid), origin), null);
  for (const orientation of [
    new Quaternion(0, 0, 0, 0),
    new Quaternion(0, NaN, 0, 1),
    new Quaternion(0, 0, 0, Infinity),
  ]) {
    assert.equal(snapSurface({ orientation, position: target }, origin), null);
  }
});

test("two taps fix a real-world diagonal independent of the sculpture, and lock the displayed endpoints", () => {
  const measure = new XRMeasure();
  const tracking = new Group();
  tracking.add(measure.group);
  const from = new Vector3(0, 0, -1);
  const to = new Vector3(0.3, -0.4, -1);
  assert.ok(!measure.started && !measure.complete && !measure.group.visible);
  measure.preview(to);
  assert.equal(measure.label, "");
  assert.ok(measure.tap(from));
  assert.ok(measure.started && !measure.complete && measure.group.visible);
  from.set(100, 5, 4);
  measure.preview(to);
  assert.equal(measure.label, "≈ 50 cm");
  measure.preview();
  assert.equal(measure.label, "");
  assert.ok(measure.started);
  assert.ok(measure.tap(to));
  assert.ok(measure.complete);
  to.set(0, 0, 100);
  measure.preview(to);
  assert.equal(measure.tap(to), false);
  assert.equal(measure.label, "≈ 50 cm");

  // Check the actual rendered cylinder endpoints rather than the text alone.
  const line = measure.group.children.find((o) => o.geometry.type === "CylinderGeometry");
  near(line.localToWorld(new Vector3(0, -0.5, 0)), new Vector3(0, 0, -1));
  near(line.localToWorld(new Vector3(0, 0.5, 0)), new Vector3(0.3, -0.4, -1));
  const ray = new Raycaster(origin, z.clone().negate());
  assert.deepEqual(ray.intersectObject(measure.group, true), []);
  measure.group.traverse((o) => {
    if (o instanceof Mesh) assert.ok(!o.material.depthWrite);
  });
  measure.reset();
  assert.equal(measure.label, "");
  assert.ok(!measure.started && !measure.complete && !measure.group.visible);
  assert.ok(measure.tap(origin));
  assert.ok(measure.tap(new Vector3(0, -1.244, 0)));
  assert.equal(measure.label, "≈ 1.24 m");
  near(line.localToWorld(new Vector3(0, 0.5, 0)), new Vector3(0, -1.244, 0));
  measure.dispose();
  assert.equal(tracking.children.length, 0);
});

test("invalid endpoints, duplicate taps and lost previews never commit stale distances", () => {
  const measure = new XRMeasure();
  const invalid = new Vector3(NaN, 0, 0);
  assert.ok(!measure.tap(invalid));
  assert.ok(!measure.started);
  assert.ok(measure.tap(origin));
  for (const endpoint of [invalid, origin, new Vector3(0.001, 0, 0), new Vector3(0, Infinity, 0)]) {
    measure.preview(x);
    assert.equal(measure.label, "≈ 1.00 m");
    assert.ok(!measure.tap(endpoint));
    assert.equal(measure.label, "");
    assert.ok(!measure.complete);
  }
  measure.reset();
  assert.ok(measure.tap(x));
  assert.ok(measure.tap(y));
  assert.equal(measure.label, "≈ 1.41 m");
  measure.dispose();
});
