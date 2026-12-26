import assert from "node:assert/strict";
import test from "node:test";
import {
  BoxGeometry,
  CustomBlending,
  Mesh,
  OneFactor,
  OneMinusDstAlphaFactor,
  PerspectiveCamera,
  Quaternion,
  Scene,
  SphereGeometry,
  Vector3,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { settleRotation, XRContacts } from "../work/test-build/xr-contacts.mjs";
import { FrameDepth } from "../work/test-build/xr-depth-sample.mjs";
import { XRSceneRig } from "../work/test-build/xr-scene.mjs";
import { anchorModel } from "../work/test-build/xr-tracked-ar.mjs";

// Place a 40 x 20 x 30 cm model and view its support straight on at one metre.
function setup(t, wall = false) {
  const camera = new PerspectiveCamera(70, 1, 0.01, 20);
  const rig = new XRSceneRig(new Scene(), camera);
  const clay = new Mesh(new BoxGeometry(40, 20, 30));
  rig.sculptureRoot.add(clay);
  rig.enter([], "passthrough");
  rig.workspaceRoot.scale.setScalar(0.01);
  const surface = new Vector3(0.17, 0.19, -0.81);
  const rotation = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), wall ? Math.PI / 2 : 0);
  assert.ok(anchorModel(rig, surface, rotation));
  const contacts = new XRContacts(rig);
  const shadow = () => rig.trackingOrigin.getObjectByName("AR contact shadow");
  const normal = new Vector3(0, 1, 0).applyQuaternion(rotation);
  camera.position.copy(surface).add(normal);
  camera.quaternion
    .copy(rotation)
    .multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2));
  camera.updateMatrixWorld();
  const view = {
    projectionMatrix: camera.projectionMatrix.elements,
    transform: { matrix: camera.matrixWorld.elements },
  };
  const depth = new FrameDepth();
  const update = (read, size = 128) => {
    assert.ok(depth.start(view, size, size, read));
    return contacts.update(depth, surface, rotation);
  };
  t.after(() => {
    contacts.dispose();
    rig.exit();
    rig.dispose();
    clay.geometry.dispose();
    clay.material.dispose();
  });
  return { rig, contacts, shadow, clay, normal, surface, rotation, update, depth };
}

for (const wall of [false, true]) {
  const name = wall ? "wall" : "table";
  test(`turning rounded clay preserves actual contact and a flat shadow on the ${name}`, (t) => {
    const { rig, contacts, shadow, clay, normal, surface, rotation, update } = setup(t, wall);
    clay.geometry.dispose();
    clay.geometry = new SphereGeometry(10, 32, 24);
    clay.scale.set(1.5, 1, 0.7);
    const hidden = new Mesh(new BoxGeometry(80, 80, 80));
    hidden.material.colorWrite = false;
    rig.sculptureRoot.add(hidden);
    t.after(() => {
      hidden.geometry.dispose();
      hidden.material.dispose();
    });
    const root = rig.workspaceRoot;
    contacts.shadows = true;
    for (const angle of [0.7, -0.2, 1.85, 0]) {
      root.quaternion
        .copy(rotation)
        .multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), angle));
      root.updateWorldMatrix(true, true);
      const before = root.quaternion.clone();
      settleRotation(rig, surface, rotation);
      const point = new Vector3();
      const positions = clay.geometry.attributes.position;
      let min = Infinity;
      for (let i = 0; i < positions.count; i++) {
        point.fromBufferAttribute(positions, i).applyMatrix4(clay.matrixWorld);
        min = Math.min(min, point.sub(surface).dot(normal));
      }
      assert.ok(Math.abs(min) < 1e-7, "clay neither floats above nor crosses the plane");
      assert.ok(root.position.clone().sub(surface).projectOnPlane(normal).length() < 1e-7);
      assert.ok(root.quaternion.equals(before));
      assert.equal(root.scale.x, 0.01);
      update(() => 1);
      assert.ok(shadow().visible);
      assert.ok(shadow().quaternion.angleTo(rotation) < 1e-7);
      assert.ok(shadow().position.distanceTo(surface) < 1e-7);
    }
  });
  test(`contact shadow follows the ${name}, cuts off at the edge and does not alter clay`, (t) => {
    const { rig, contacts, shadow, clay, normal, surface, update, depth } = setup(t, wall);
    const before = rig.workspaceRoot.matrixWorld.clone();
    const transform = clay.matrixWorld.clone();
    update(() => 1);
    assert.equal(shadow(), undefined);
    contacts.shadows = true;
    update(() => 1);
    const mesh = shadow();
    assert.ok(mesh.visible);
    assert.equal(mesh.material.depthWrite, false);
    assert.equal(mesh.material.depthTest, false, "the raw depth buffer must not slice the shadow");
    assert.equal(mesh.material.blending, CustomBlending);
    assert.equal(mesh.material.blendSrc, OneMinusDstAlphaFactor, "never darken opaque clay");
    assert.equal(mesh.material.blendDst, OneFactor);
    assert.ok(mesh.position.distanceTo(surface) < 1e-6);
    assert.ok(new Vector3(0, 1, 0).applyQuaternion(mesh.quaternion).distanceTo(normal) < 1e-6);
    const support = mesh.geometry.getAttribute("support");
    const positions = mesh.geometry.getAttribute("position");
    const left = [],
      right = [];
    for (let i = 0; i < positions.count; i++) {
      if (!support.getX(i)) continue;
      if (positions.getX(i) < -0.07) left.push(i);
      if (positions.getX(i) > 0.07) right.push(i);
    }
    assert.ok(left.length > 0 && right.length > 0);
    update((u) => (u < 0.5 ? 1 : 1.4));
    assert.ok(left.every((i) => support.getX(i) > 0.9));
    assert.ok(right.every((i) => support.getX(i) < 0.1));
    assert.ok(
      support.array.some((weight) => weight > 0.25 && weight < 0.75),
      "feather the edge",
    );
    update(() => 0.8);
    assert.equal(mesh.visible, false, "real object above the surface");
    update(() => 1);
    assert.ok(mesh.visible);
    contacts.update(depth);
    assert.equal(mesh.visible, false, "no more support");
    assert.ok(rig.workspaceRoot.matrixWorld.equals(before));
    assert.ok(clay.matrixWorld.equals(transform));
  });

  test(`collision checks reject the ${name} and require a cluster within the model`, (t) => {
    const { contacts, update, depth } = setup(t, wall);
    assert.equal(
      update(() => 0.9),
      false,
    );
    contacts.collisions = true;
    assert.equal(
      update(() => 0.6),
      false,
      "nearer foreground",
    );
    assert.equal(
      update(() => 1.1),
      false,
      "behind clay",
    );
    assert.equal(
      update(() => 0.98),
      false,
      "2 cm of support noise",
    );
    assert.equal(
      update(() => 0.9, 2),
      false,
      "too few independent pixels",
    );
    let reads = 0;
    assert.equal(
      update(() => (++reads === 4 ? 0.9 : 1)),
      false,
      "isolated depth spike",
    );
    assert.ok(reads <= 36 * 36 + 1);
    assert.equal(
      update((u, v) => (Math.hypot(u - 0.5, v - 0.5) < 0.05 ? 0.9 : 1)),
      true,
    );
    assert.equal(contacts.update(null), false);
    depth.clear();
    assert.equal(contacts.update(depth), false, "no cached collision");
  });
}

test("striped depth and missing rows leave an even contact patch, never a stale frame", (t) => {
  const { shadow, contacts, update } = setup(t, true);
  contacts.shadows = true;
  update(() => 1);
  const mesh = shadow();
  const support = mesh.geometry.getAttribute("support");
  const positions = mesh.geometry.getAttribute("position");
  const rowPitch = mesh.scale.z / mesh.geometry.parameters.heightSegments;
  const viewHeight = 2 * Math.tan((35 * Math.PI) / 180);
  let reads = 0;
  update((_, v) => {
    reads++;
    return Math.round(((v - 0.5) * viewHeight) / rowPitch) % 2 ? 0 : 1;
  });
  assert.ok(reads <= 625, "bounded depth reads even on a high resolution phone");
  assert.ok(mesh.visible);
  for (let i = 0; i < support.count; i++) {
    if (Math.hypot(positions.getX(i), positions.getZ(i)) > 0.35) continue;
    assert.equal(support.getX(i), 0.5, "interior rows share the same confidence");
  }
  update(() => 0);
  assert.ok(!mesh.visible);
});

test("grazing views compare measured height perpendicular to the desk", (t) => {
  const { rig, surface, shadow, contacts, update } = setup(t);
  const tilt = (12 * Math.PI) / 180;
  const height = Math.sin(tilt);
  const camera = rig.camera;
  camera.position.copy(surface).add(new Vector3(0, height, Math.cos(tilt)));
  camera.lookAt(surface);
  camera.updateMatrixWorld();
  const viewSlope = Math.tan((35 * Math.PI) / 180) * Math.cos(tilt);
  const desk = (v) => height / (height - (1 - 2 * v) * viewSlope);
  contacts.shadows = true;
  // 5 cm of view-depth disagreement here is only about 1 cm above the table.
  update((_, v) => desk(v) - 0.05);
  const mesh = shadow();
  assert.ok(mesh.visible);
  const support = mesh.geometry.getAttribute("support");
  assert.ok(support.getX(Math.floor(support.count / 2)) > 0.99);
  update((_, v) => desk(v) * 0.5);
  assert.equal(mesh.visible, false, "a closer foreground must still suppress the patch");
});

test("only occupied visible bounds contribute to contact warnings", (t) => {
  const { rig, clay, contacts, update } = setup(t);
  contacts.collisions = true;
  const other = clay.clone();
  rig.sculptureRoot.add(other);
  clay.position.x = -24;
  other.position.x = 24;
  assert.equal(
    update((u) => (Math.abs(u - 0.5) < 0.02 ? 0.9 : 1)),
    false,
    "gap between parts",
  );
  assert.equal(
    update((u) => (u > 0.55 ? 0.9 : 1)),
    true,
  );
  other.visible = false;
  assert.equal(
    update((u) => (u > 0.55 ? 0.9 : 1)),
    false,
  );
  clay.material.visible = false;
  assert.equal(
    update(() => 0.9),
    false,
  );
});

test("free placement can warn without casting a shadow, and disabling checks clears feedback", (t) => {
  const { contacts, update, depth, shadow } = setup(t, true);
  contacts.shadows = contacts.collisions = true;
  assert.equal(
    update(() => 1),
    false,
  );
  assert.equal(shadow().visible, true);
  update(() => 0.9);
  assert.equal(contacts.update(depth), true);
  assert.equal(shadow().visible, false);
  contacts.collisions = false;
  assert.equal(contacts.update(depth), false);
  update(() => 1);
  assert.equal(shadow().visible, true);
  contacts.shadows = false;
  update(() => 1);
  assert.equal(shadow().visible, false);
});

test("missing frames, lifted models and exit release the contact patch", (t) => {
  const { rig, contacts, shadow, clay, update } = setup(t);
  contacts.shadows = true;
  update(() => 1);
  const mesh = shadow();
  assert.ok(mesh.visible);
  contacts.update(undefined);
  assert.equal(mesh.visible, false);
  update(() => 1);
  assert.ok(mesh.visible);
  clay.position.y = 8;
  update(() => 1);
  assert.equal(mesh.visible, false);
  clay.position.y = 0;
  update(() => 1);
  assert.ok(mesh.visible);
  contacts.clear();
  assert.equal(mesh.visible, false);
  assert.equal(contacts.shadows, true);
  let disposed = 0;
  mesh.geometry.addEventListener("dispose", () => disposed++);
  mesh.material.addEventListener("dispose", () => disposed++);
  contacts.dispose();
  assert.equal(disposed, 2);
  assert.equal(rig.trackingOrigin.getObjectByName(mesh.name), undefined);
  assert.equal(contacts.shadows, false);
  contacts.shadows = true;
  update(() => 1);
  assert.notEqual(shadow(), mesh);
  assert.ok(shadow().visible);
});

function opacity(mesh, surface, x) {
  const { width, height, data } = mesh.material.uniforms.shadowShape.value.image;
  const local = new Vector3(x, 0, 0)
    .applyQuaternion(mesh.quaternion)
    .add(surface)
    .sub(mesh.position)
    .applyQuaternion(mesh.quaternion.clone().invert());
  const col = Math.floor((local.x / mesh.scale.x + 0.5) * width);
  const row = Math.floor((local.z / mesh.scale.z + 0.5) * height);
  return data[row * width + col];
}

test("one low-poly mesh has distinct feet and a filled base on each side", (t) => {
  const { contacts, shadow, clay, surface, update } = setup(t);
  const parts = [
    new BoxGeometry(10, 18, 12).translate(-15, -1, 0),
    new BoxGeometry(10, 18, 12).translate(15, -1, 0),
    new BoxGeometry(40, 2, 12).translate(0, 9, 0),
  ];
  clay.geometry.dispose();
  clay.geometry = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  contacts.shadows = true;
  update(() => 1);
  const mesh = shadow();
  const gap = opacity(mesh, surface, 0);
  for (const x of [-0.15, 0.15]) {
    assert.ok(
      opacity(mesh, surface, x) > gap + 60,
      "contact follows the feet, including face interiors",
    );
  }
  clay.geometry.setDrawRange(0, 36);
  update(() => 1);
  assert.ok(opacity(mesh, surface, -0.15) > opacity(mesh, surface, 0.15) + 60);
});

for (const wall of [false, true]) {
  test(`room light casts away from its source on a ${wall ? "wall" : "desk"}`, (t) => {
    const { contacts, depth, shadow, surface, rotation, update } = setup(t, wall);
    contacts.shadows = true;
    update(() => 1);
    const mesh = shadow();
    const neutral = opacity(mesh, surface, 0.29);
    for (const side of [1, -1]) {
      const direction = new Vector3(side, 1, 0).normalize().applyQuaternion(rotation);
      contacts.update(depth, surface, rotation, { direction, strength: 1 });
      const dark = opacity(mesh, surface, -side * 0.29);
      const light = opacity(mesh, surface, side * 0.29);
      assert.ok(dark > light + 25 && dark > neutral + 25);
      assert.ok(opacity(mesh, surface, 0) > dark, "contact remains darkest under the base");
    }
    for (const source of [
      undefined,
      { direction: new Vector3(1, 1, 0), strength: 0 },
      { direction: new Vector3(1, -1, 0).applyQuaternion(rotation), strength: 1 },
      { direction: new Vector3(NaN, 0, 0), strength: 1 },
    ]) {
      contacts.update(depth, surface, rotation, source);
      assert.equal(opacity(mesh, surface, 0.29), neutral, "no stale direction");
    }
    let disposed = false;
    mesh.material.uniforms.shadowShape.value.addEventListener("dispose", () => {
      disposed = true;
    });
    contacts.dispose();
    assert.ok(disposed);
  });
}

test("reduced shadow quality halves depth work and keeps contact, cast and edge clipping", (t) => {
  const { contacts, depth, shadow, surface, rotation, update } = setup(t);
  contacts.shadows = true;
  let reads = 0;
  update((u) => {
    reads++;
    return u < 0.5 ? 1 : 1.5;
  });
  const full = reads;
  reads = 0;
  const direction = new Vector3(1, 1, 0);
  contacts.update(depth, surface, rotation, { direction, strength: 1 }, true);
  const mesh = shadow();
  assert.ok(reads <= Math.ceil(full / 2));
  assert.ok(mesh.visible);
  assert.ok(opacity(mesh, surface, -0.29) > opacity(mesh, surface, 0.29) + 25);
  const support = mesh.geometry.getAttribute("support");
  assert.ok(support.getX(12 * 25 + 6) > 0.9);
  assert.ok(support.getX(12 * 25 + 19) < 0.1);
  contacts.update(null, surface, rotation, { direction, strength: 1 }, true);
  assert.equal(mesh.visible, false);
});
