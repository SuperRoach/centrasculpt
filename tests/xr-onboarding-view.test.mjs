import assert from "node:assert/strict";
import test from "node:test";
import { Group, Matrix4, Quaternion, Vector3 } from "three";
import { canvasContext } from "../scripts/fixtures/canvas-context.mjs";
import { XROnboardingView } from "../work/test-build/xr-onboarding-view.mjs";
import { XRPracticeLesson } from "../work/test-build/xr-practice-lesson.mjs";
import { XR_HAND_COLOURS } from "../work/test-build/xr-ui-style.mjs";

const frame = {
  step: "choose",
  tool: "right",
  time: 0,
  scale: 1.25,
  prompt: "",
  actions: [],
  toolGrip: null,
  supportGrip: null,
  sphere: null,
  reducedMotion: false,
  reward: false,
  fading: 1,
};

function fixture(t) {
  const previous = globalThis.document;
  const labels = [];
  const guides = [];
  globalThis.document = {
    createElement() {
      const ctx = canvasContext({
        fillText(text, x, y) {
          labels.push({ text, x, y, colour: ctx.fillStyle });
        },
        drawImage(canvas) {
          guides.push(canvas);
        },
      });
      return { getContext: () => ctx };
    },
  };
  const view = new XROnboardingView();
  globalThis.document = previous;
  t.after(() => view.dispose());
  view.place(new Vector3(), new Quaternion());
  const panel = view.group.getObjectByName("VR onboarding");
  const ray = (x, y) => {
    const origin = panel.localToWorld(
      new Vector3((x / 1280 - 0.5) * 0.66, (0.5 - y / 640) * 0.33, 0.4),
    );
    return new Matrix4().makeRotationFromQuaternion(panel.quaternion).setPosition(origin);
  };
  return { view, panel, labels, ray, guides };
}

test("both hand buttons mirror Tool and Support and track their entire visible diagram at either UI scale", (t) => {
  const { view, panel, labels, ray } = fixture(t);
  for (const scale of [1.25, 1.35]) {
    view.update({ ...frame, scale });
    assert.equal(view.hit(ray(160, 360)), "left");
    assert.equal(view.hit(ray(480, 360)), "left");
    assert.equal(view.hit(ray(800, 360)), "right");
    assert.equal(view.hit(ray(1120, 360)), "right");
    assert.ok(Math.abs(view.hitDistance - 0.4 * scale) < 1e-5);
    assert.equal(view.hit(ray(640, 360)), null);
    assert.equal(view.hitDistance, 0);
    assert.equal(view.hit(ray(320, 60)), null);
  }
  assert.deepEqual(
    labels.filter((l) => ["Tool", "Support"].includes(l.text)).map((l) => l.text),
    ["Tool", "Support", "Support", "Tool"],
  );
  const left = ray(320, 320);
  view.hover("left", left);
  const version = panel.material.map.version;
  view.update({ ...frame, actions: [], time: 42 });
  view.hover("left", left);
  assert.equal(panel.material.map.version, version);
  view.group.visible = false;
  assert.equal(view.hit(left), null);
});

test("hand colours match controller indicators and both Support icons use the same four-way guide", (t) => {
  const { view, labels, guides } = fixture(t);
  view.update(frame);
  assert.notEqual(XR_HAND_COLOURS.left, XR_HAND_COLOURS.right);
  assert.deepEqual(
    labels.filter((l) => l.text === "Tool").map((l) => l.colour),
    [XR_HAND_COLOURS.left, XR_HAND_COLOURS.right],
  );
  assert.equal(guides.length, 2);
  assert.equal(guides[0], guides[1]);
  assert.equal(guides[0].width, 512);
});

test("the tutorial invitation sits on the Support side, pulses once without drifting, and respects reduced motion", (t) => {
  const { view, panel, ray } = fixture(t);
  const invite = { ...frame, step: "invite" };
  view.update(invite);
  const pulse = panel.children.find((m) => m.geometry.type === "RingGeometry");
  assert.equal(pulse.visible, true);
  assert.ok(panel.position.x < 0);
  assert.equal(view.hit(new Matrix4()), null);
  const aim = ray(640, 277);
  assert.equal(view.hit(aim), "start");
  assert.equal(view.hit(ray(640, 410)), "start");
  assert.equal(view.hit(ray(430, 410)), null);
  view.update({ ...invite, time: 1200 });
  assert.equal(pulse.visible, false);
  assert.equal(view.hit(aim), "start");
  view.update({ ...invite, tool: "left", reducedMotion: true });
  assert.equal(pulse.visible, false);
  assert.ok(panel.position.x > 0);
  assert.equal(view.hit(aim), null);
  view.update({ ...invite, fading: 0 });
  assert.equal(view.hit(aim), null);
});

test("practice cues follow their hands and sphere, disappear on tracking loss and leave the working space clear", (t) => {
  const { view, panel, ray } = fixture(t);
  const tool = view.group.getObjectByName("Tool cue");
  const support = view.group.getObjectByName("Support cue");
  const guide = view.group.getObjectByName("Practice clay guide");
  const left = new Matrix4().makeTranslation(-0.16, -0.16, -0.5);
  const right = new Matrix4().makeTranslation(0.16, -0.16, -0.5);
  const sphere = new Matrix4().makeScale(0.18, 0.18, 0.18).setPosition(0, -0.15, -0.56);
  const lesson = {
    ...frame,
    tool: "left",
    toolGrip: left,
    supportGrip: right,
    sphere,
    actions: ["exit"],
  };
  view.update({ ...lesson, step: "eye1" });
  assert.equal(tool.visible, true);
  assert.ok(tool.position.x < -0.16);
  assert.equal(support.visible, false);
  assert.equal(guide.visible, true);
  assert.deepEqual(guide.matrix, sphere);
  assert.ok(panel.position.y > 0.14);
  assert.equal(view.hit(ray(640, 320)), null);
  assert.equal(view.hit(ray(1100, 320)), "exit");
  view.update({ ...lesson, step: "subtract" });
  assert.equal(tool.visible, false);
  assert.equal(support.visible, true);
  assert.ok(support.position.x > 0.16);
  view.update({ ...lesson, step: "smile" });
  assert.ok(tool.visible && support.visible);
  const crossing = new Matrix4().makeTranslation(0.1, -0.1, -0.45);
  view.update({ ...lesson, step: "smile", toolGrip: crossing });
  const halfWidth = (tool.geometry.parameters.width * tool.scale.x) / 2;
  assert.ok(tool.position.x + halfWidth < tool.position.z * Math.tan((19 * Math.PI) / 180));
  view.update({ ...lesson, step: "smile", supportGrip: null, toolGrip: null, sphere: null });
  assert.ok(!tool.visible && !support.visible && !guide.visible);
  view.update({ ...lesson, step: "turn" });
  assert.ok(!guide.visible && support.visible);
  view.update({ ...lesson, step: "pickSmooth" });
  assert.ok(!tool.visible && support.visible && !guide.visible);
});

for (const hand of ["left", "right"]) {
  test(`first-use arrows track the ${hand} Tool hand and switch to the other trigger, grip and stick`, (t) => {
    const { view, labels } = fixture(t);
    const pointer = view.group.getObjectByName("Practice action arrow");
    const sign = hand === "left" ? -1 : 1;
    const tool = new Matrix4().makeRotationX(0.8).setPosition(sign * 0.17, -0.13, -0.5);
    const support = new Matrix4().makeRotationY(0.65).setPosition(-sign * 0.2, -0.16, -0.48);
    const practice = {
      ...frame,
      tool: hand,
      toolGrip: tool,
      supportGrip: support,
      step: "eye1",
      actions: ["exit"],
    };
    function pointsTo(grip, x, y, z) {
      assert(pointer.visible);
      const target = new Vector3(x, y, z).applyMatrix4(grip);
      const heading = new Vector3(1, 0, 0).applyQuaternion(pointer.quaternion);
      assert(heading.dot(target.sub(pointer.position).normalize()) > 0.9999);
    }
    view.update({ ...practice, pendingRelease: true });
    assert(!pointer.visible);
    view.update({ ...practice, toolGrip: null });
    assert(!pointer.visible);
    view.update({ ...practice, time: 3000 });
    pointsTo(tool, -sign * 0.0095, -0.0281, -0.0261);
    assert(
      labels.some(
        (l) => l.text.toLowerCase() === `${hand} trigger` && l.colour === XR_HAND_COLOURS[hand],
      ),
    );
    assert(labels.some((l) => l.text === "Hold briefly"));
    const start = pointer.position.clone();
    const revision = pointer.material.map.version;
    view.update({ ...practice, time: 3400 });
    assert(start.distanceTo(pointer.position) > 0.01);
    assert.equal(pointer.material.map.version, revision);
    view.update({ ...practice, time: 3440, acting: true });
    assert(!pointer.visible);
    view.update({ ...practice, time: 3900, step: "eye2" });
    assert(!pointer.visible);
    view.update({ ...practice, time: 4100, step: "subtract" });
    pointsTo(support, sign * 0.0095, -0.0281, -0.0261);
    view.update({ ...practice, time: 4200, step: "smile" });
    pointsTo(tool, -sign * 0.0095, -0.0281, -0.0261);
    assert(labels.some((l) => l.text === "Keep holding"));
    view.update({ ...practice, time: 4300, step: "subtract" });
    assert(!pointer.visible, "a retry does not repeat the introduction");
    view.update({ ...practice, time: 4700, step: "turn" });
    pointsTo(support, sign * 0.0064, 0.0007, 0.0144);
    view.update({ ...practice, time: 5200, step: "pickSmooth" });
    pointsTo(support, -sign * 0.0091, -0.0021, -0.0318);
    view.update({ ...practice, time: 5300, step: "size" });
    pointsTo(tool, sign * 0.0091, -0.0021, -0.0318);
    view.update({
      ...practice,
      step: "size",
      time: 5400,
      viewer: { x: sign * 0.17, y: -0.1, z: -0.4 },
    });
    assert(!pointer.visible);
  });
}

test("reduced motion holds the arrow still, a hand swap or replay introduces the correct controller", (t) => {
  const { view } = fixture(t);
  const pointer = view.group.getObjectByName("Practice action arrow");
  const practice = {
    ...frame,
    step: "eye1",
    toolGrip: new Matrix4().makeTranslation(0.17, -0.1, -0.49),
    reducedMotion: true,
    actions: ["exit"],
  };
  view.update(practice);
  assert(pointer.visible && pointer.position.x > 0);
  const start = pointer.position.clone();
  view.update({ ...practice, time: 400 });
  assert(pointer.position.equals(start));
  const swapped = {
    ...practice,
    tool: "left",
    toolGrip: new Matrix4().makeTranslation(-0.17, -0.1, -0.49),
  };
  view.update(swapped);
  assert(pointer.visible && pointer.position.x < 0);
  view.update({ ...swapped, acting: true });
  assert(!pointer.visible);
  view.place(new Vector3(), new Quaternion());
  view.update(swapped);
  assert(pointer.visible && pointer.position.x < 0);
});

test("all practice prompts fit and each offered action is selectable at its label", (t) => {
  const { view, labels, ray } = fixture(t);
  const lesson = new XRPracticeLesson();
  for (const step of [
    "eye1",
    "eye2",
    "subtract",
    "smile",
    "turn",
    "choice",
    "extras",
    "size",
    "dot",
    "undo",
    "pickSmooth",
    "smooth",
    "finish",
    "saving",
    "error",
  ]) {
    lesson.step = step;
    labels.length = 0;
    view.update({ ...frame, step, prompt: lesson.prompt, actions: lesson.actions, reward: true });
    const lines = lesson.prompt.split("\n");
    assert.deepEqual(
      labels.slice(0, lines.length).map((l) => l.text),
      lines,
    );
    assert.deepEqual(
      labels.slice(lines.length).map((l) => view.hit(ray(l.x, l.y))),
      lesson.actions,
    );
  }
});

test("disposing the onboarding view releases all canvas textures and detaches the UI", (t) => {
  const { view } = fixture(t);
  const parent = new Group();
  parent.add(view.group);
  const pending = new Set();
  view.group.traverse((obj) => {
    if (!obj.isMesh) return;
    for (const item of [obj.geometry, obj.material, obj.material.map]) {
      if (!item) continue;
      pending.add(item);
      item.addEventListener("dispose", () => pending.delete(item));
    }
  });
  view.dispose();
  assert.equal(pending.size, 0);
  assert.equal(parent.children.length, 0);
});
