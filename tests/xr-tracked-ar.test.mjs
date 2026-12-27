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
import { PlacementAttempt } from "../work/test-build/xr-placement.mjs";
import { phoneFitScale, XRSceneRig } from "../work/test-build/xr-scene.mjs";
import { touchRadius } from "../work/test-build/xr-screen-controls.mjs";
import {
  anchorModel,
  drawSeparated,
  explodedParts,
  PlacementPreview,
  presentationSize,
  scanTransform,
} from "../work/test-build/xr-tracked-ar.mjs";

test("phone fitting respects both projection axes, close walls and explicit physical sizes", () => {
  const camera = new PerspectiveCamera();
  const rig = { presentationScale: 0.4 };
  const wall = new Vector3(0, 0, -0.6);
  for (const [x, y, scale] of [
    [4, 2, 0.2],
    [2, 4, 0.2],
    [1, 1, 0.4],
  ]) {
    camera.projectionMatrix.elements[0] = x;
    camera.projectionMatrix.elements[5] = y;
    assert.equal(phoneFitScale(rig, camera), scale);
    assert.equal(presentationSize(rig, camera), scale);
    assert.equal(presentationSize(rig, camera, undefined, wall), scale / 2);
    assert.equal(presentationSize(rig, camera, 2, wall), 0.002);
  }
});

test("entry waits for a hit, keeps the first shadow preview and restores the view on pose loss", () => {
  const camera = new PerspectiveCamera();
  const rig = new XRSceneRig(new Scene(), camera);
  rig.sculptureRoot.add(new Mesh(new BoxGeometry()));
  rig.enter([], "passthrough");
  const root = rig.workspaceRoot;
  const before = root.matrix.clone();
  const ring = new Group();
  const attempt = new PlacementAttempt("entry", rig, ring);
  const hit = { point: new Vector3(0.3, -0.25, -0.7), rotation: new Quaternion() };
  assert.equal(attempt.previewForTap(camera, true, 0), undefined);
  attempt.updateTarget(10, hit, camera.position, "auto");
  assert.equal(attempt.frame(camera, true, false), undefined);
  assert.ok(root.matrix.equals(before), "without depth the initial view stays put");
  assert.equal(attempt.frame(camera, true, true), ring);
  const preview = root.matrix.clone();
  assert.ok(!preview.equals(before));
  attempt.updateTarget(100, null, camera.position, "auto");
  assert.equal(attempt.frame(camera, true, false), ring);
  assert.ok(root.matrix.equals(preview));
  assert.ok(attempt.previewForTap(camera, true, 100));
  assert.equal(attempt.previewForTap(camera, true, 191), undefined, "stale tap between frames");
  attempt.lostPose();
  assert.equal(ring.visible, false);
  assert.ok(root.matrix.equals(before));
  attempt.updateTarget(200, hit, camera.position, "auto");
  assert.ok(attempt.previewForTap(camera, true, 201), "fresh tap works without depth");
  assert.ok(root.matrix.equals(preview));
  attempt.restorePreview();
  rig.exit();
  rig.dispose();
});

test("only placement tolerates missed hits, and changing surface clears the grace period", () => {
  const camera = new PerspectiveCamera();
  const ring = new Group();
  const hit = { point: new Vector3(0, -0.3, -1), rotation: new Quaternion() };
  for (const mode of ["entry", "preview", "measure", "marks"]) {
    const attempt = new PlacementAttempt(mode, {}, ring);
    const aiming = mode === "entry" || mode === "preview";
    assert.equal(attempt.aiming, aiming);
    assert.equal(ring.visible, false);
    attempt.updateTarget(0, hit, camera.position, "auto");
    assert.equal(ring.visible, true);
    attempt.updateTarget(16, null, camera.position, "auto");
    assert.equal(ring.visible, aiming);
    attempt.updateTarget(180, null, camera.position, "auto");
    assert.equal(ring.visible, false);
    attempt.updateTarget(200, hit, camera.position, "auto");
    attempt.clearTarget();
    attempt.updateTarget(215, null, camera.position, "wall");
    assert.equal(ring.visible, false);
  }
});

test("depth fallback needs two consistent readings after reset and never supplies measurements or marks", () => {
  const viewer = new Vector3();
  const wall = {
    width: 64,
    height: 64,
    worldPoint(u, v, point) {
      point.set(u - 0.5, 0.5 - v, -1);
      return true;
    },
  };
  for (const mode of ["entry", "preview", "measure", "marks"]) {
    const ring = new Group();
    const attempt = new PlacementAttempt(mode, {}, ring);
    const sample = (now) => attempt.updateTarget(now, null, viewer, "auto", wall);
    assert.equal(sample(0), false);
    attempt.lostPose();
    assert.equal(sample(60), false);
    assert.equal(sample(80), false);
    const aiming = mode === "entry" || mode === "preview";
    assert.equal(sample(120), aiming);
    assert.equal(ring.visible, aiming);
  }
});

test("close placement previews fit in front of the lens and cancellation restores the original model", () => {
  const camera = new PerspectiveCamera(50, 0.5, 0.01, 100);
  const rig = new XRSceneRig(new Scene(), camera);
  const model = new Mesh(new BoxGeometry(2, 2, 2));
  model.position.set(5, 3, -2);
  rig.sculptureRoot.add(model);
  rig.enter([], "passthrough");
  const root = rig.workspaceRoot;
  root.position.set(0.3, -0.22, -1);
  root.quaternion.setFromAxisAngle(new Vector3(0, 1, 0), 0.6);
  root.scale.setScalar(0.42);
  root.updateWorldMatrix(true, true);
  const before = root.matrixWorld.clone();
  const preview = new PlacementPreview(rig);
  assert.equal(preview.empty, false);
  const wall = {
    position: new Vector3(0, 0, -0.36),
    quaternion: new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 2),
  };
  preview.show(camera, true, wall);
  assert.ok(root.localToWorld(new Vector3(5, 2, -2)).distanceTo(wall.position) < 1e-7);
  assert.ok(
    root.localToWorld(new Vector3(5, 4, -2)).z < -0.1,
    "nearest face stays in front of viewer",
  );
  const close = root.scale.x;
  preview.show(camera, true, { ...wall, position: new Vector3(0, 0, -1.8) });
  assert.ok(root.scale.x > close);
  assert.equal(root.scale.x, presentationSize(rig, camera));
  root.scale.setScalar(0.01);
  preview.show(camera, false, wall);
  assert.equal(root.scale.x, 0.01, "explicit size survives placement");
  preview.restore();
  assert.ok(before.elements.every((v, i) => Math.abs(v - root.matrixWorld.elements[i]) < 1e-7));
  assert.deepEqual(model.position.toArray(), [5, 3, -2]);
  rig.exit();
  rig.dispose();
});

test("a floating preview follows a translated, off-axis phone view until tapped", () => {
  const camera = new PerspectiveCamera(55, 0.5, 0.01, 100);
  const rig = new XRSceneRig(new Scene(), camera);
  rig.sculptureRoot.add(new Mesh(new BoxGeometry()));
  rig.enter([], "passthrough");
  camera.projectionMatrix.elements[8] = 0.12;
  camera.projectionMatrix.elements[9] = -0.09;
  const preview = new PlacementPreview(rig);
  for (const offset of [0, 1.5, 3]) {
    camera.position.set(offset, 0.14, 0.09);
    camera.rotation.y = offset;
    camera.updateMatrixWorld();
    preview.show(camera, true);
    const screen = rig.workspaceRoot.localToWorld(preview.centre.clone()).project(camera);
    assert.ok(Math.abs(screen.x) < 1e-7 && Math.abs(screen.y) < 1e-7);
    assert.ok(screen.z > -1 && screen.z < 1);
  }
  rig.exit();
  rig.dispose();
});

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
  depth.previewing = true;
  assert.equal(parent.children[0].visible, false);
  assert.equal(covered(-0.1, 0.22), true, "depth is available to check a proposed placement");
  depth.previewing = false;
  assert.equal(parent.children[0].visible, true);
  assert.equal(covered(0.1, 0.22), false);
  const farSide = new Vector3(0.1, 0, -0.22).add(camera.position);
  assert.equal(depth.clearAt(farSide, camera), true);
  depth.frame(
    { ...frame, getDepthInformation: () => ({ ...sample, data: new Float32Array(2).buffer }) },
    pose,
  );
  assert.equal(
    depth.clearAt(farSide, camera),
    false,
    "zero depth can't enable automatic occlusion",
  );
  assert.equal(covered(0.1, 0.22), false, "missing pixels can't hide touch targets");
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
