import assert from "node:assert/strict";
import test from "node:test";
import { Group, Matrix4, PerspectiveCamera, Vector3 } from "three";
import { FrameDepth } from "../work/test-build/xr-depth-sample.mjs";
import { XROcclusion } from "../work/test-build/xr-occlusion.mjs";

function fixture() {
  const camera = new PerspectiveCamera(64, 0.62, 0.04, 24);
  camera.setViewOffset(680, 960, 33, 5, 590, 900);
  camera.position.set(-2, 1, 4);
  camera.rotation.set(-0.2, 0.7, -0.6);
  camera.updateMatrixWorld();
  const view = {
    projectionMatrix: camera.projectionMatrix.toArray(),
    transform: { matrix: camera.matrixWorld.toArray() },
  };
  return { camera, view };
}

test("world points use axial metres and round-trip a tilted, off-centre projection", () => {
  const { camera, view } = fixture();
  const sample = new FrameDepth();
  assert.ok(sample.start(view, 320, 180, () => 2));
  for (const [u, v] of [
    [0.03, 0.08],
    [0.5, 0.5],
    [0.78, 0.94],
  ]) {
    const hit = new Vector3();
    assert.ok(sample.worldPoint(u, v, hit));
    const local = hit.clone().applyMatrix4(camera.matrixWorldInverse);
    assert.ok(Math.abs(local.z + 2) < 1e-6);
    const projected = hit.clone().project(camera);
    assert.ok(Math.abs(projected.x - (2 * u - 1)) < 1e-6);
    assert.ok(Math.abs(projected.y - (1 - 2 * v)) < 1e-6);
    const uv = new Vector3();
    assert.ok(sample.project(hit, uv));
    assert.ok(uv.distanceTo(new Vector3(u, v, 2)) < 1e-6);
  }
  assert.equal(sample.project(camera.localToWorld(new Vector3(0, 0, 1)), new Vector3()), false);
  assert.equal(sample.meters(-0.1, 0), 0);
  sample.clear();
  assert.equal(sample.meters(0.4, 0.4), 0);
  assert.equal(sample.worldPoint(0.4, 0.4, new Vector3()), false);
  assert.equal(
    sample.start({ ...view, projectionMatrix: new Array(16).fill(0) }, 320, 180, () => 2),
    false,
  );
});

test("one depth read supports a rotated scan independently of occlusion and drops lost frames", () => {
  const { camera, view } = fixture();
  const depth = new XROcclusion();
  const session = {
    visibilityState: "visible",
    depthUsage: "cpu-optimized",
    depthDataFormat: "luminance-alpha",
  };
  let reads = 0;
  const data = {
    width: 2,
    height: 2,
    data: new Uint16Array([200, 0, 3200, 1700]).buffer,
    rawValueToMeters: 0.001,
    normDepthBufferFromNormView: {
      matrix: new Matrix4().set(0, -1, 0, 1, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1).elements,
    },
  };
  const frame = {
    session,
    getDepthInformation() {
      reads++;
      return data;
    },
  };
  const pose = { views: [view] };
  depth.start(session, new Group());
  depth.enabled = false;
  depth.frame(frame, pose);
  assert.equal(reads, 0);
  depth.sampling = true;
  depth.frame(frame, pose);
  assert.equal(reads, 1);
  assert.equal(depth.active, false);
  assert.equal(depth.sample.meters(0.25, 0.75), 0.2);
  assert.equal(depth.sample.meters(0.25, 0.25), 0);
  assert.equal(depth.sample.meters(0.75, 0.75), 3.2);
  const behind = new Vector3();
  assert.ok(depth.sample.worldPoint(0.25, 0.75, behind));
  behind.sub(camera.position).multiplyScalar(2).add(camera.position);
  assert.equal(depth.covers(behind, camera), false);
  depth.enabled = true;
  depth.frame(frame, pose);
  assert.equal(reads, 2);
  assert.ok(depth.active);
  assert.ok(depth.covers(behind, camera));
  const previous = depth.sample;
  depth.frame({ ...frame, getDepthInformation: () => null }, pose);
  assert.equal(previous.meters(0.25, 0.75), 0);
  assert.equal(depth.sample, undefined);
  assert.equal(depth.active, false);
  session.depthDataFormat = "float32";
  data.data = new Float32Array([500, Infinity, NaN, -1]).buffer;
  depth.frame(frame, pose);
  assert.equal(depth.sample.meters(0.25, 0.75), 0.5);
  for (const [u, v] of [
    [0.25, 0.25],
    [0.75, 0.25],
    [0.75, 0.75],
  ])
    assert.equal(depth.sample.meters(u, v), 0);
  depth.frame(frame, { ...pose, emulatedPosition: true });
  assert.equal(depth.sample, undefined);
  session.visibilityState = "hidden";
  depth.frame(frame, pose);
  assert.equal(depth.sample, undefined);
  depth.stop();
  assert.equal(depth.sampling, false);
});

test("occlusion rounds depth corners without inventing ranges or changing scans", () => {
  const { camera, view } = fixture();
  const depth = new XROcclusion();
  const session = {
    visibilityState: "visible",
    depthUsage: "cpu-optimized",
    depthDataFormat: "float32",
  };
  const sensor = new Float32Array([0.25, 3, 3, 3]);
  const info = {
    width: 2,
    height: 2,
    data: sensor.buffer,
    rawValueToMeters: 1,
    normDepthBufferFromNormView: { matrix: new Matrix4().elements },
  };
  const frame = { session, getDepthInformation: () => info };
  const parent = new Group();
  depth.start(session, parent);
  depth.sampling = true;
  const read = () => depth.frame(frame, { views: [view] });
  read();
  const at = (u, z) => {
    const ray = new Vector3(2 * u - 1, 1 - 2 * u, 0).applyMatrix4(camera.projectionMatrixInverse);
    return camera.localToWorld(ray.multiplyScalar(-z / ray.z));
  };
  const corner = at(0.48, 2.9);
  assert.equal(depth.sample.meters(0.48, 0.48), 0.25);
  assert.ok(depth.covers(at(0.3, 0.3), camera));
  assert.ok(depth.clearAt(corner, camera), "three wall samples round the hand corner");
  assert.ok(depth.covers(at(0.48, 3.1), camera));
  depth.reduced = true;
  read();
  assert.ok(parent.children[0].children[0].material.uniforms.reduced.value);
  assert.ok(depth.covers(corner, camera), "reduced quality uses the nearest sample");
  depth.reduced = false;
  sensor.set([3, 0.25, 0.25, 0.25]);
  read();
  assert.ok(depth.covers(at(0.48, 0.3), camera), "no averaged depth between hand and wall");
  sensor[1] = Infinity;
  read();
  assert.ok(depth.clearAt(corner, camera), "bad neighbours revert to nearest");
  sensor[0] = NaN;
  read();
  assert.equal(depth.clearAt(corner, camera), false);
  assert.equal(depth.covers(corner, camera), false);
  depth.stop();
});
