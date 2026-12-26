import assert from "node:assert/strict";
import test from "node:test";
import { Group, Matrix4, PerspectiveCamera } from "three";
import { FrameDepth } from "../work/test-build/xr-depth-sample.mjs";
import { XRRoomScan } from "../work/test-build/xr-room-scan.mjs";

function frame(width, height, sample, metres = () => 1) {
  return {
    width,
    height,
    meters: metres,
    worldPoint(u, v, point) {
      const p = sample(u, v);
      if (!p) return false;
      point.fromArray(p);
      return true;
    },
  };
}

function vertices(scan) {
  const [header, points] = scan.ply().split("end_header\n");
  assert.ok(header.startsWith("ply\nformat ascii 1.0\n"));
  assert.match(header, /metres.*Y up/);
  assert.ok(header.includes(`element vertex ${scan.count}\n`));
  assert.equal(scan.points.geometry.drawRange.count, scan.count);
  const rows = points.trim() ? points.trim().split("\n") : [];
  assert.equal(rows.length, scan.count);
  return rows.map((row) => row.split(" ").map(Number));
}

test("depth maps into the room reference space and only sampled positions are exported", () => {
  const scan = new XRRoomScan();
  const depth = new FrameDepth();
  const camera = new PerspectiveCamera(90, 1, 0.01, 100);
  const view = {
    projectionMatrix: camera.projectionMatrix.elements,
    transform: { matrix: new Matrix4().makeTranslation(10, 1.25, -1).elements },
  };
  assert.ok(depth.start(view, 2, 2, (u, v) => (u < v ? 0 : 2)));
  scan.update(depth, 0);
  depth.clear();
  scan.update(depth, 200);
  assert.deepEqual(vertices(scan), [
    [9, 2.25, -3],
    [11, 2.25, -3],
    [11, 0.25, -3],
  ]);
  assert.ok(scan.points.material.transparent);
  assert.equal(scan.points.material.depthWrite, false);
  const hits = [];
  scan.points.raycast(null, hits);
  assert.deepEqual(hits, []);
  scan.dispose();
});

test("repeat visits refine one centroid per cell without merging across zero", () => {
  const scan = new XRRoomScan();
  scan.update(
    frame(2, 1, (u) => [u < 0.5 ? -0.01 : 0.01, 0, -1]),
    0,
  );
  scan.update(
    frame(1, 1, () => [0.03, 0, -1]),
    100,
  );
  assert.deepEqual(vertices(scan), [
    [-0.01, 0, -1],
    [0.02, 0, -1],
  ]);
  for (let i = 0; i < 300; i++)
    scan.update(
      frame(1, 1, () => [0.03, 0, -1]),
      i * 100 + 200,
    );
  assert.deepEqual(vertices(scan), [
    [-0.01, 0, -1],
    [0.03, 0, -1],
  ]);
  scan.dispose();
});

test("invalid depth, unstable ranges and implausible world points cannot enter the cloud", () => {
  const scan = new XRRoomScan();
  const invalid = [0, 0.14, 9, NaN, Infinity, -1];
  scan.update(
    frame(
      invalid.length,
      1,
      () => assert.fail("Rejected sample was projected"),
      (u) => invalid[Math.floor(u * invalid.length)],
    ),
    0,
  );
  const points = [null, [0, Infinity, 1], [-50, 0, 1], [NaN, 1, 1]];
  scan.update(
    frame(points.length, 1, (u) => points[Math.floor(u * points.length)]),
    100,
  );
  assert.deepEqual(vertices(scan), []);
  scan.dispose();
});

test("scanning bounds work and memory, then clears and can start fresh immediately", () => {
  const scan = new XRRoomScan();
  let read = 0;
  const sample = frame(3840, 2160, (u, v) => {
    assert.ok(u > 0 && u < 1 && v > 0 && v < 1);
    const i = read++;
    return [(i % 200) * 0.05, (Math.floor(i / 200) % 200) * 0.05, -1 - Math.floor(i / 40000)];
  });
  scan.update(sample, 0);
  scan.update(sample, 99);
  assert.equal(read, 1600);
  for (let i = 1; i < 55; i++) scan.update(sample, 100 * i);
  assert.ok(scan.full);
  assert.equal(scan.count, 64_000);
  assert.equal(read, scan.count);
  scan.clear();
  assert.deepEqual(vertices(scan), []);
  assert.equal(scan.full, false);
  assert.ok(scan.points.geometry.attributes.position.array.every((n) => n === 0));
  scan.update(
    frame(1, 1, () => [0.21, 1, -1]),
    0,
  );
  assert.deepEqual(vertices(scan), [[0.21, 1, -1]]);
  const parent = new Group();
  parent.add(scan.points);
  let releases = 0;
  for (const resource of [scan.points.geometry, scan.points.material]) {
    resource.addEventListener("dispose", () => releases++);
  }
  scan.dispose();
  scan.dispose();
  scan.update(sample, 6000);
  assert.equal(parent.children.length, 0);
  assert.equal(releases, 2);
  assert.deepEqual(vertices(scan), []);
});
