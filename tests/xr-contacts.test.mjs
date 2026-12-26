import assert from "node:assert/strict";
import test from "node:test";
import { BoxGeometry, Mesh, PerspectiveCamera, Quaternion, Scene, Vector3 } from "three";
import { XRContacts } from "../work/test-build/xr-contacts.mjs";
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
  return { rig, contacts, shadow, clay, normal, surface, update, depth };
}

for (const wall of [false, true]) {
  const name = wall ? "wall" : "table";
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
    assert.ok(mesh.position.distanceTo(surface) < 1e-6);
    assert.ok(new Vector3(0, 1, 0).applyQuaternion(mesh.quaternion).distanceTo(normal) < 1e-6);
    const colours = mesh.geometry.getAttribute("color");
    const positions = mesh.geometry.getAttribute("position");
    const left = [],
      right = [];
    for (let i = 0; i < positions.count; i++) {
      if (colours.getW(i) < 0.1) continue;
      if (positions.getX(i) < -0.01) left.push(i);
      if (positions.getX(i) > 0.01) right.push(i);
    }
    assert.ok(left.length > 0 && right.length > 0);
    update((u) => (u < 0.5 ? 1 : 1.4));
    assert.ok(left.every((i) => colours.getW(i) > 0.09));
    assert.ok(right.every((i) => colours.getW(i) === 0));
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
