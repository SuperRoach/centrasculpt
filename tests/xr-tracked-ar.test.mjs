import assert from "node:assert/strict";
import test from "node:test";
import {
  BoxGeometry,
  Group,
  Matrix4,
  Mesh,
  PerspectiveCamera,
  Quaternion,
  Scene,
  Vector3,
} from "three";
import { SculptGuide } from "../work/test-build/sculpt-guide.mjs";
import { XROcclusion } from "../work/test-build/xr-occlusion.mjs";
import { XRSceneRig } from "../work/test-build/xr-scene.mjs";
import { touchRadius } from "../work/test-build/xr-screen-controls.mjs";
import {
  anchorModel,
  drawSeparated,
  explodedParts,
  presentationSize,
  scanTransform,
} from "../work/test-build/xr-tracked-ar.mjs";

test("scan conversion maps rotated and scaled preview points to project space at 1:1 without changing the view", () => {
  const rig = new XRSceneRig(new Scene(), new PerspectiveCamera());
  const model = new Mesh(new BoxGeometry(20, 9, 12));
  model.position.set(-17, 8, 5);
  rig.sculptureRoot.add(model);
  rig.enter([], "passthrough");
  const root = rig.workspaceRoot;
  root.scale.setScalar(0.027);
  const surface = new Vector3(0.6, -0.4, -1.7);
  const rotation = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 2);
  assert.ok(anchorModel(rig, surface, rotation));
  const before = root.matrixWorld.clone();
  const transform = scanTransform(rig, 0.001, surface);
  assert.deepEqual(root.matrixWorld, before);
  assert.ok(
    surface
      .clone()
      .applyMatrix4(transform)
      .distanceTo(new Vector3(-17, 3.5, 5)) < 1e-8,
  );
  const point = surface.clone().add(new Vector3(0.25, 0, 0.18));
  const local = point.clone().applyMatrix4(transform);
  assert.ok(local.distanceTo(new Vector3(233, 183.5, 5)) < 1e-8);
  root.scale.setScalar(0.001);
  assert.ok(anchorModel(rig, surface, rotation));
  assert.ok(rig.sculptureRoot.localToWorld(local).distanceTo(point) < 1e-8);
  rig.exit();
  rig.dispose();
});

test("phone brushes cover enough samples on a large room without changing brush size on fine layers", () => {
  assert.equal(touchRadius(0.22, 0.01), 0.22);
  assert.equal(touchRadius(0.02, 0.005), 0.02);
  const spacing = 0.6;
  const sizes = [0.12, 0.22, 0.3, 0.5].map((radius) => touchRadius(radius, spacing));
  assert.equal(sizes[0], 2 * spacing);
  assert.equal(sizes[3], 6 * spacing);
  assert.ok(sizes.every((v, i) => !i || v > sizes[i - 1]));
});

test("the eye lesson requires two separated committed dabs on the same layer", () => {
  const guide = new SculptGuide(false);
  guide.reset();
  const dab = (x, layer = "base") => guide.stroke("add", layer, { x, y: 0, z: 0 }, 0.22);
  dab(0);
  dab(0.05);
  assert.match(guide.text, /One eye/);
  assert.equal(guide.count, 0);
  guide.mark("undo");
  assert.doesNotMatch(guide.text, /One eye/);
  dab(0.5);
  dab(-0.5, "other");
  assert.equal(guide.action, "add");
  dab(0.5, "other");
  assert.equal(guide.action, "subtract");
});

test("AR fit and 1:1 keep a translated model on the tabletop and restore the desktop", () => {
  const camera = new PerspectiveCamera();
  const rig = new XRSceneRig(new Scene(), camera);
  const model = new Mesh(new BoxGeometry(74, 29, 74));
  model.position.set(9, 18, -5);
  rig.sculptureRoot.add(model);
  rig.enter([], "passthrough");
  assert.equal(presentationSize(rig, camera, 1), 0.001);
  rig.workspaceRoot.scale.setScalar(presentationSize(rig, camera, 1));
  const target = new Vector3(0.2, -0.3, -0.6),
    orientation = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 1.2);
  assert.ok(anchorModel(rig, target, orientation));
  assert.ok(rig.workspaceRoot.localToWorld(new Vector3(9, 3.5, -5)).distanceTo(target) < 1e-8);
  const scale = presentationSize(rig, camera);
  assert.ok(scale > 0.001 && scale <= rig.presentationScale);
  rig.exit();
  assert.deepEqual(rig.workspaceRoot.scale.toArray(), [1, 1, 1]);
  assert.deepEqual(model.position.toArray(), [9, 18, -5]);
  rig.dispose();
});

test("exploded view moves parts and references only during rendering, even on interruption", () => {
  const rig = new XRSceneRig(new Scene(), new PerspectiveCamera());
  const group = new Group(),
    components = new Group();
  rig.sculptureRoot.add(group);
  rig.turntable.group.add(components);
  const part = (id, y) => {
    const object = new Group();
    object.userData.layerId = id;
    object.position.y = y;
    object.add(new Mesh(new BoxGeometry(1, 1, 1)));
    group.add(object);
    return object;
  };
  const base = part("base", 0),
    lid = part("lid", 0.6),
    post = part("post", 0.1);
  const board = new Mesh(new BoxGeometry(0.9, 0.1, 0.9));
  board.matrixAutoUpdate = false;
  board.matrix.makeTranslation(0, 0.3, 0);
  components.add(board);
  const stack = {
    layers: [{ id: "base", assemblyPart: {} }, { id: "lid", assemblyPart: {} }, { id: "post" }],
    hierarchy: { parent: () => "base" },
  };
  const layers = { group, viewMode: "separate", project: { layerStack: stack } };
  const offsets = explodedParts(rig, layers, components);
  assert.equal(offsets.length, 2);
  assert.throws(
    () =>
      drawSeparated(offsets, () => {
        assert.equal(base.matrix.elements[13], 0);
        assert.equal(post.matrix.elements[13], 0.1);
        assert.ok(board.matrix.elements[13] > 0.65);
        assert.ok(lid.matrix.elements[13] > board.matrix.elements[13] + 0.55);
        throw new Error("frame interrupted");
      }),
    /frame interrupted/,
  );
  assert.equal(board.matrix.elements[13], 0.3);
  assert.equal(board.matrixAutoUpdate, false);
  assert.equal(lid.matrix.elements[13], 0.6);
  assert.equal(lid.matrixAutoUpdate, true);
  rig.dispose();
});

test("missing, denied and partial stereo depths never leave a stale occluder", () => {
  const depth = new XROcclusion(),
    parent = new Group();
  depth.start(
    {
      get depthUsage() {
        throw new Error("permission denied");
      },
    },
    parent,
  );
  assert.equal(depth.supported, false);
  assert.equal(parent.children.length, 0);
  const session = {
    visibilityState: "visible",
    depthUsage: "cpu-optimized",
    depthDataFormat: "float32",
  };
  const sample = {
    data: new Float32Array([0.2, 2]).buffer,
    width: 2,
    height: 1,
    rawValueToMeters: 1,
    normDepthBufferFromNormView: { matrix: new Matrix4().elements },
  };
  const pose = { views: ["left", "right"] };
  const frame = { session, getDepthInformation: () => sample };
  depth.start(session, parent);
  depth.frame(frame, pose);
  const planes = parent.children[0].children;
  assert.deepEqual(
    planes.map((p) => p.visible),
    [true, true],
  );
  assert.deepEqual(
    planes.map((p) => p.layers.mask),
    [2, 4],
  );
  assert.equal(planes[0].material.colorWrite, false);
  const camera = new PerspectiveCamera(90, 1);
  camera.position.set(1, 2, 3);
  camera.updateMatrixWorld();
  const covered = (x, z) => depth.covers(new Vector3(x, 0, -z).add(camera.position), camera);
  assert.equal(covered(-0.1, 0.21), false, "allow a little tabletop noise");
  assert.equal(covered(-0.1, 0.22), true);
  assert.equal(covered(0.1, 0.22), false);
  depth.frame({ ...frame, getDepthInformation: (v) => (v === "right" ? null : sample) }, pose);
  assert.equal(covered(-0.1, 0.22), false, "stale depth cannot block touch");
  assert.deepEqual(
    planes.map((p) => p.visible),
    [false, false],
  );
  depth.frame(frame, pose);
  depth.frame(frame, null);
  assert.ok(!depth.active);
  depth.frame(
    {
      ...frame,
      getDepthInformation: () => {
        throw new Error("unavailable");
      },
    },
    pose,
  );
  assert.ok(!depth.active);
  depth.stop();
  assert.equal(parent.children.length, 0);
});
