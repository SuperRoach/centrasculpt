import assert from "node:assert/strict";
import test from "node:test";
import { Box3, Group, PerspectiveCamera, Vector3 } from "three";
import { CameraHands } from "../work/test-build/camera-hands.mjs";
import { measurePinch } from "../work/test-build/camera-hands-pinch.mjs";
import { followPatch } from "../work/test-build/camera-presentation.mjs";

const pinch = (x = 0.5, y = 0.5, gap = 0.1) => ({ x, y, gap });

function setup(t, aspect = 1) {
  const previousWorker = globalThis.Worker,
    previousDocument = globalThis.document;
  let worker;
  globalThis.document = { baseURI: "https://camera.example/" };
  globalThis.Worker = class {
    messages = [];
    constructor() {
      worker = this;
    }
    postMessage(data, transfer) {
      this.messages.push(structuredClone(data, { transfer }));
    }
    terminate() {
      this.terminated = true;
    }
    reply(data) {
      this.onmessage({ data });
    }
  };
  const camera = new PerspectiveCamera(50, aspect, 0.01, 100);
  const workspaceRoot = new Group(),
    sculptureRoot = new Group();
  workspaceRoot.add(sculptureRoot);
  const centre = new Vector3(0.1, -0.1, 0);
  workspaceRoot.position.set(0, 0, -1).sub(centre);
  const rig = {
    camera,
    workspaceRoot,
    sculptureRoot,
    presentationScale: 1,
    turntable: { centre },
    visibleBounds() {
      sculptureRoot.updateWorldMatrix(true, false);
      return new Box3().setFromCenterAndSize(centre, new Vector3(0.25, 0.25, 0.25));
    },
  };
  const hands = new CameraHands(rig);
  t.after(() => {
    hands.dispose();
    globalThis.Worker = previousWorker;
    globalThis.document = previousDocument;
  });
  hands.start();
  assert.equal(hands.status, "Loading…");
  assert.deepEqual(worker.messages[0], { type: "init", base: "https://camera.example/camera-ai" });
  worker.reply({ type: "ready" });
  let time = performance.now();
  const send = (points, allow = true) => {
    time += 80;
    assert.ok(hands.ready);
    hands.submit({ data: new Uint8ClampedArray(4) }, time);
    worker.reply({ type: "hands", hands: points, time });
    hands.frame(time + 10, allow);
  };
  const projected = () => {
    camera.updateMatrixWorld();
    const p = workspaceRoot.localToWorld(centre.clone()).project(camera);
    return pinch((1 + p.x) / 2, (1 - p.y) / 2);
  };
  return { hands, worker, rig, root: workspaceRoot, send, projected, now: () => time };
}

test("thumb and index separation respects aspect ratio, hand size and fingertip depth", () => {
  const point = (x, y, z = 0) => ({ x, y, z });
  const hand = [];
  hand[0] = point(0.5, 0.8);
  hand[9] = point(0.5, 0.6);
  hand[5] = point(0.4, 0.6);
  hand[17] = point(0.6, 0.6);
  hand[4] = point(0.46, 0.3);
  hand[8] = point(0.54, 0.3);
  const view = measurePinch(hand, [], 160, 320);
  assert.ok(Math.abs(view.gap - 0.2) < 1e-6);
  assert.equal(view.x, 0.5);
  const rotated = hand.map(({ x, y }) => point(1 - y, x));
  assert.ok(Math.abs(measurePinch(rotated, [], 320, 160).gap - view.gap) < 1e-6);
  const world = hand.slice();
  world[4] = point(0.46, 0.3, 0.25);
  assert.ok(measurePinch(hand, world, 160, 320).gap > 0.44);
  assert.equal(measurePinch(hand, [], 20, 40), undefined);
  assert.equal(measurePinch([], [], 160, 320), undefined);
});

test("a deliberate pinch must start near clay, filters jitter and releases on opening", (t) => {
  const { send, hands, root, rig } = setup(t);
  const initial = root.position.clone();
  send([pinch(0.08)]);
  send([pinch(0.12)]);
  assert.equal(hands.status, "Ready");
  send([pinch()]);
  send([pinch(0.5, 0.5, 0.37)]);
  assert.equal(hands.status, "Ready");
  send([pinch()]);
  send([pinch()]);
  assert.equal(hands.status, "Grabbing");
  send([pinch(0.501, 0.503, 0.35)]);
  assert.ok(root.position.equals(initial));
  send([pinch(0.6, 0.4, 0.34)]);
  assert.ok(root.position.x > initial.x && root.position.y > initial.y);
  assert.equal(root.position.z, initial.z);
  const moved = root.position.clone();
  send([pinch(0.66, 0.42, 0.52)]);
  assert.equal(hands.status, "Ready");
  assert.ok(root.position.equals(moved));
  assert.ok(rig.sculptureRoot.position.equals(new Vector3()));
  assert.equal(root.scale.x, 1);
  assert.equal(root.quaternion.w, 1);
});

test("pan follows off-centre, zoomed and rolled camera projection in portrait", (t) => {
  const { send, rig, projected } = setup(t, 0.5);
  followPatch(rig.camera, { x: 100, y: 144, angle: 0.58, scale: 1.4 }, 160, 320);
  const before = projected();
  send([before]);
  send([before]);
  for (let i = 0; i < 5; i++) send([pinch(before.x + 0.13, before.y + 0.07)]);
  const after = projected();
  assert.ok(Math.abs(after.x - before.x - 0.13) < 0.01);
  assert.ok(Math.abs(after.y - before.y - 0.07) < 0.005);
});

test("two hands resize and rotate around the pinch midpoint even if result order reverses", (t) => {
  const { send, hands, root, projected } = setup(t);
  const start = [pinch(0.38), pinch(0.62)];
  send(start);
  send(start);
  assert.equal(hands.status, "Two hands");
  const initial = root.position.clone();
  send([...start].reverse());
  assert.ok(root.position.equals(initial));
  send([pinch(0.68, 0.42), pinch(0.32, 0.58)]);
  assert.ok(root.scale.x > 1.3 && root.scale.x < 1.8);
  assert.equal(root.scale.x, root.scale.z);
  assert.ok(root.quaternion.z > 0.1);
  const point = projected();
  assert.ok(Math.abs(point.x - 0.5) < 1e-6 && Math.abs(point.y - 0.5) < 1e-6);
  const after = root.matrix.clone();
  send([pinch(0.69, 0.42)]);
  assert.equal(hands.status, "Grabbing");
  assert.ok(root.matrix.equals(after));
  send([]);
  assert.equal(hands.status, "Ready");
});

test("hand loss, interruption and stale samples can't move the workspace", (t) => {
  const { send, hands, root, worker, now } = setup(t);
  const initial = root.position.clone();
  send([pinch()]);
  send([pinch()]);
  send([pinch(0.57)], false);
  assert.equal(hands.status, "Ready");
  send([pinch()]);
  send([pinch()]);
  const time = now() + 80;
  hands.submit({ data: new Uint8ClampedArray(4) }, time);
  hands.invalidate();
  worker.reply({ type: "hands", hands: [pinch(0.58)], time });
  hands.frame(time + 10, true);
  assert.equal(hands.status, "Ready");
  hands.submit({ data: new Uint8ClampedArray(4) }, time + 90);
  worker.reply({ type: "hands", hands: [pinch(0.6)], time: time + 90 });
  hands.frame(time + 600, true);
  assert.equal(hands.status, "Ready");
  assert.ok(root.position.equals(initial));
});

test("one frame in flight, late responses, stalls, retry and disposal", (t) => {
  const { hands, worker, now } = setup(t);
  const image = { data: new Uint8ClampedArray(4) };
  const time = now();
  hands.submit(image, time);
  assert.equal(image.data.byteLength, 0);
  assert.equal(hands.ready, false);
  hands.submit({ data: new Uint8ClampedArray(4) }, time + 10);
  assert.equal(worker.messages.length, 2);
  worker.reply({ type: "hands", hands: [pinch()], time: time - 10 });
  assert.equal(hands.ready, false);
  hands.frame(time + 5001, true);
  assert.ok(worker.terminated && hands.failed && !hands.enabled);
  assert.equal(hands.status, "Retry");
  hands.start();
  worker.reply({ type: "error", message: "old worker" });
  assert.equal(hands.status, "Loading…");
  hands.dispose();
  assert.ok(!hands.ready && !hands.failed && !hands.enabled);
  assert.equal(hands.status, "Off");
});
