import assert from "node:assert/strict";
import test from "node:test";
import {
  BoxGeometry,
  Group,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  Scene,
} from "three";
import { canvasContext } from "../scripts/fixtures/canvas-context.mjs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { saveSculptProject } from "../work/test-build/project.mjs";
import { SDFVolume } from "../work/test-build/sdf.mjs";
import { WorkspaceGrab } from "../work/test-build/workspace-grab.mjs";
import { WorkspaceNavigation } from "../work/test-build/workspace-navigation.mjs";
import { XRControllerRoles } from "../work/test-build/xr-controller-roles.mjs";
import { XRControllers } from "../work/test-build/xr-controllers.mjs";
import { diagnosticAction, XRDiagnostics } from "../work/test-build/xr-diagnostics.mjs";
import { ControllerFeedback } from "../work/test-build/xr-feedback.mjs";
import { XRControllerInput } from "../work/test-build/xr-input.mjs";
import { countVisibleMeshes, XRPerformancePanel } from "../work/test-build/xr-performance.mjs";
import { XRSceneRig } from "../work/test-build/xr-scene.mjs";
import { XRFrameStats } from "../work/test-build/xr-session.mjs";

const settings = {
  mode: "add",
  radius: 0.22,
  strength: 0.35,
  hardness: 0.5,
  camera: { position: [2, 2, 3], target: [0, 0, 0] },
};
const near = (a, b, tol = 1e-9) => {
  assert.equal(a.length, b.length);
  for (let i = 0; i < a.length; i++)
    assert(Math.abs(a[i] - b[i]) < tol, `${i}: ${a[i]} != ${b[i]}`);
};
const pose = (x) => new Matrix4().makeTranslation(x, 1, -0.3);
const support = () => ({
  connectionId: 1,
  connected: true,
  handedness: "left",
  role: "support",
  tracked: true,
  gripTracked: true,
  buttons: { grip: { pressed: true, justPressed: true } },
});
function fakeDocument() {
  const original = globalThis.document,
    draws = [];
  globalThis.document = {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () =>
        canvasContext({
          clearRect() {},
          fillRect() {},
          fillText(text) {
            draws.push(text);
          },
        }),
    }),
  };
  return {
    draws,
    restore: () => {
      globalThis.document = original;
    },
  };
}
test("Reset Workspace View restores the exact entry anchor without following later head movement", () => {
  const scene = new Scene(),
    rig = new XRSceneRig(scene, new PerspectiveCamera());
  assert.equal(rig.resetWorkspaceView(), false);
  rig.enter();
  assert.equal(rig.resetWorkspaceView(), false);
  rig.placeFirstView({ x: 0.2, y: 1.7, z: 0.1 }, { x: 0, y: 0, z: 0, w: 1 });
  const home = rig.workspaceRoot.matrix.clone();
  rig.workspaceRoot.position.set(10, 2, 5);
  rig.workspaceRoot.rotation.y = 2;
  rig.placeFirstView({ x: 5, y: 2, z: 3 }, { x: 0, y: 0, z: 0, w: 1 });
  assert.equal(rig.resetWorkspaceView(), true);
  near(rig.workspaceRoot.matrix.elements, home.elements);
  rig.exit();
  assert.equal(rig.resetWorkspaceView(), false);
  rig.enter();
  rig.placeFirstView({ x: 0.2, y: 1.7, z: 0.1 }, { x: 0, y: 0, z: 0, w: 1 });
  near(rig.workspaceRoot.matrix.elements, home.elements);
  rig.exit();
});
test("grabbing and reset preserve source metadata/voxels/history/native saves and both GLB export coordinates", async () => {
  const c = new IndependentLayers(createBaseProject(new SDFVolume(25), settings)),
    rig = new XRSceneRig(new Scene(), new PerspectiveCamera());
  rig.sculptureRoot.add(c.group, c.composite.group);
  const groups = [];
  try {
    c.create(64);
    c.setActiveTransform({
      position: [0.4, 0, 0],
      rotation: [0.1, 0.2, 0],
      scale: [0.8, 0.8, 0.8],
    });
    await c.composite.flush();
    const native = saveSculptProject(c.project),
      history = c.undoCount,
      before = [c.exportGroup(), c.composite.exportGroup()],
      geo = c.active.surface.group.children.map((m) => m.geometry);
    groups.push(...before);
    rig.enter();
    rig.placeFirstView({ x: 0, y: 1.6, z: 0 }, { x: 0, y: 0, z: 0, w: 1 });
    const grab = new WorkspaceGrab(rig.workspaceRoot),
      s = support();
    grab.step(s, pose(0));
    s.buttons.grip.justPressed = false;
    grab.step(s, pose(0.7));
    grab.cancel();
    rig.resetWorkspaceView();
    const after = [c.exportGroup(), c.composite.exportGroup()];
    groups.push(...after);
    for (let k = 0; k < 2; k++)
      for (let i = 0; i < before[k].children.length; i++) {
        near(
          before[k].children[i].geometry.attributes.position.array,
          after[k].children[i].geometry.attributes.position.array,
          1e-5,
        );
        near(before[k].children[i].position.toArray(), after[k].children[i].position.toArray());
      }
    assert.deepEqual(new Uint8Array(saveSculptProject(c.project)), new Uint8Array(native));
    assert.equal(c.undoCount, history);
    assert.deepEqual(
      c.active.surface.group.children.map((m) => m.geometry),
      geo,
    );
    assert.equal(c.active.mesher.rebuildChunks(), null);
    rig.exit();
  } finally {
    groups.forEach((g) => {
      g.traverse((o) => {
        if (o.isMesh) o.geometry.dispose();
      });
    });
    c.dispose();
  }
});
test("feedback distinguishes grab/release and safe tracking loss/recovery without persisting stale poses", () => {
  const feedback = new ControllerFeedback(),
    s = support();
  feedback.update(s, false, 0);
  assert.equal(feedback.phase, "idle");
  feedback.update(s, true, 10);
  assert.equal(feedback.phase, "grab-start");
  assert(feedback.halo);
  feedback.update(s, true, 600);
  assert.equal(feedback.phase, "grabbing");
  feedback.update(s, false, 610);
  assert.equal(feedback.phase, "grab-end");
  assert(feedback.halo);
  feedback.update(s, false, 1100);
  assert.equal(feedback.halo, false);
  feedback.update(s, true, 1200);
  s.gripTracked = false;
  feedback.update(s, false, 1210);
  assert.equal(feedback.phase, "tracking-lost");
  assert.equal(feedback.halo, false);
  assert.match(feedback.message, /tracking lost.*grab ended/);
  s.gripTracked = true;
  feedback.update(s, false, 1220);
  assert.equal(feedback.phase, "tracking-recovered");
  feedback.reset();
  assert.equal(feedback.phase, "idle");
  assert.equal(feedback.message, "");
});
test("frame stats measure variable refresh rates, rolling peaks, adaptive spikes and bounded memory", () => {
  for (const hz of [72, 90, 120]) {
    const stats = new XRFrameStats();
    let time = 0;
    for (let i = 0; i < 150; i++) {
      time += 1000 / hz;
      stats.frame(time);
    }
    assert(Math.abs(stats.fps - hz) < 1e-8);
    assert.equal(stats.spikes, 0);
    time += 60;
    stats.frame(time);
    assert.equal(stats.spikes, 1);
    assert(Math.abs(stats.latestMs - 60) < 1e-8);
    assert(Math.abs(stats.maxMs - 60) < 1e-8);
    for (let i = 0; i < 130; i++) {
      time += 1000 / hz;
      stats.frame(time);
    }
    assert(stats.maxMs < 15);
    stats.reset();
    assert.equal(stats.spikes, 0);
    assert.equal(stats.maxMs, 0);
  }
});
test("performance UI is opt-in, reuses geometry/texture and paints at most twice per second", () => {
  const doc = fakeDocument();
  let panel;
  try {
    panel = new XRPerformancePanel();
    const data = {
      fps: 90,
      averageMs: 11.1,
      latestMs: 11,
      maxMs: 40,
      p95Ms: 12,
      spikes: 1,
      cpuMs: 2,
      inputMs: 0.1,
      calls: 120,
      triangles: 64000,
      sculpture: {
        activeResolution: "128³",
        resolutions: "64³ / 128³ / 192³",
        layerMeshes: 8,
        compositeMeshes: 0,
      },
    };
    panel.start();
    panel.place({ x: 0, y: 1.6, z: 0 }, { x: 0, y: 0, z: 0, w: 1 });
    panel.paint(0, data);
    assert.equal(panel.paintCount, 0);
    const geometry = panel.mesh.geometry,
      texture = panel.mesh.material.map;
    panel.setEnabled(true);
    panel.paint(1, data);
    panel.paint(100, data);
    assert.equal(panel.paintCount, 1);
    panel.paint(501, data);
    assert.equal(panel.paintCount, 2);
    assert(doc.draws.some((t) => t.includes("128³")));
    assert(doc.draws.some((t) => t.includes("calls 120")));
    panel.setEnabled(false);
    panel.paint(1200, data);
    assert.equal(panel.paintCount, 2);
    assert.equal(panel.mesh.visible, false);
    assert.equal(panel.mesh.geometry, geometry);
    assert.equal(panel.mesh.material.map, texture);
    panel.stop();
    assert.equal(panel.mesh.parent, null);
  } finally {
    panel?.dispose();
    doc.restore();
  }
});
test("visible mesh census excludes hidden sources and does not change geometry", () => {
  const root = new Group(),
    visible = new Mesh(new BoxGeometry(), new MeshBasicMaterial()),
    hidden = new Group();
  hidden.add(new Mesh(visible.geometry, visible.material));
  hidden.visible = false;
  root.add(visible, hidden);
  assert.equal(countVisibleMeshes(root), 1);
  root.visible = false;
  assert.equal(countVisibleMeshes(root), 0);
  visible.geometry.dispose();
  visible.material.dispose();
});
test("static diagnostics and help textures stop uploading when contents do not change", () => {
  const doc = fakeDocument();
  let panel;
  try {
    panel = new XRDiagnostics();
    panel.hints.mode = "always";
    panel.start();
    panel.place({ x: 0, y: 1.6, z: 0 }, { x: 0, y: 0, z: 0, w: 1 });
    panel.paint(0, []);
    const debugVersion = panel.mesh.material.map.version,
      hintVersion = panel.hints.mesh.material.map.version,
      paintCount = panel.paintCount;
    for (let t = 100; t <= 1000; t += 100) panel.paint(t, []);
    assert.equal(panel.mesh.material.map.version, debugVersion);
    assert.equal(panel.hints.mesh.material.map.version, hintVersion);
    assert.equal(panel.paintCount, paintCount);
    panel.interaction = "workspace-grab";
    panel.paint(1100, []);
    assert(panel.mesh.material.map.version > debugVersion);
    assert(panel.hints.mesh.material.map.version > hintVersion);
  } finally {
    panel?.dispose();
    doc.restore();
  }
});
test("debug footer exposes reset/performance and still preserves role and diagnostic header buttons", () => {
  assert.equal(diagnosticAction({ x: 0.125, y: 0.08 }), "display");
  assert.equal(diagnosticAction({ x: 0.375, y: 0.08 }), "hints");
  assert.equal(diagnosticAction({ x: 0.625, y: 0.08 }), "reset");
  assert.equal(diagnosticAction({ x: 0.875, y: 0.08 }), "performance");
  assert.equal(diagnosticAction({ x: 0.25, y: 0.83 }), "swap");
  assert.equal(diagnosticAction({ x: 0.75, y: 0.83 }), "toggle");
  assert.equal(diagnosticAction({ x: 0.625, y: 0.7 }, false), "reset");
});
test("joining and releasing a second grip preserves the workspace and snapshots both anchors", () => {
  const workspace = new Group();
  workspace.position.set(0, 1.3, -0.9);
  const navigation = new WorkspaceNavigation(workspace);
  const first = support();
  const second = { ...support(), connectionId: 2, handedness: "right", role: "tool" };
  navigation.step(first, pose(0));
  first.buttons.grip.justPressed = false;
  navigation.step(first, pose(0.5));
  const current = workspace.matrixWorld.clone();
  const a = pose(0.5),
    b = pose(0.9);
  // A duplicate connection cannot become a second owner.
  navigation.step(first, a, { ...second, connectionId: 1 }, b);
  assert.equal(navigation.state, "workspace-grab");
  navigation.step(first, a, second, b);
  assert.equal(navigation.state, "two-hand-grab");
  near(workspace.matrixWorld.elements, current.elements);
  a.elements[12] = b.elements[12] = 99;
  near(navigation.startPoses[0].elements, pose(0.5).elements);
  near(navigation.startPoses[1].elements, pose(0.9).elements);
  second.buttons.grip.pressed = false;
  navigation.step(first, pose(0.5), second, pose(0.9));
  assert.equal(navigation.state, "workspace-grab");
  navigation.step(first, pose(0.5));
  near(workspace.matrixWorld.elements, current.elements);
});
class Session extends EventTarget {
  visibilityState = "visible";
}
function harness(resetView = () => true) {
  const rays = [new Group(), new Group()],
    grips = [new Group(), new Group()],
    workspace = new Group(),
    root = new Group(),
    roles = new XRControllerRoles(),
    bridge = new XRControllers(
      { getController: (i) => rays[i], getControllerGrip: (i) => grips[i] },
      root,
      roles,
      undefined,
      () => {},
      { workspace, resetView },
    ),
    s = {
      handedness: "left",
      profiles: ["meta-quest-touch-plus"],
      targetRayMode: "tracked-pointer",
      gripSpace: {},
      gamepad: {
        mapping: "xr-standard",
        axes: [0, 0, 0, 0],
        buttons: Array.from({ length: 6 }, () => ({ value: 0, pressed: false, touched: false })),
      },
    };
  rays[1].dispatchEvent({ type: "connected", data: s });
  bridge.start(new Session());
  return { bridge, rays, grips, s, workspace };
}
test("reset cancels/rearms an active grab and realistic idle rays are contextual", () => {
  let resets = 0;
  const { bridge, s, grips } = harness(() => {
    resets++;
    return true;
  });
  try {
    bridge.update(0);
    assert.equal(bridge.slots[1].rayVisual.visible, false);
    Object.assign(s.gamepad.buttons[1], { value: 1, pressed: true });
    bridge.update(16);
    assert(bridge.grab.active);
    assert(bridge.slots[1].halo.visible);
    assert.equal(bridge.slots[1].rayVisual.visible, false);
    assert(bridge.resetWorkspaceView(32));
    assert.equal(resets, 1);
    assert.equal(bridge.grab.state, "idle");
    grips[1].position.x = 3;
    bridge.update(48);
    assert.equal(bridge.grab.state, "idle");
    Object.assign(s.gamepad.buttons[1], { value: 0, pressed: false });
    bridge.update(64);
    Object.assign(s.gamepad.buttons[1], { value: 1, pressed: true });
    bridge.update(80);
    assert(bridge.grab.active);
    bridge.stop();
    assert.equal(bridge.slots[1].halo.visible, false);
  } finally {
    bridge.dispose();
  }
});
test("a reconnect with a new identity clears feedback from the previous disconnected controller", () => {
  const feedback = new ControllerFeedback(),
    s = support();
  feedback.update(s, false, 0);
  s.connected = false;
  feedback.update(s, false, 10);
  assert.match(feedback.message, /disconnected/);
  s.connected = true;
  s.connectionId = 2;
  feedback.update(s, false, 20);
  assert.equal(feedback.phase, "idle");
  assert.equal(feedback.message, "");
});

test("diagnostic content caching invalidates when button availability changes at zero input", () => {
  const doc = fakeDocument();
  let panel;
  try {
    panel = new XRDiagnostics();
    const input = new XRControllerInput(),
      state = input.states[0];
    state.connected = true;
    state.handedness = "left";
    state.role = "support";
    state.tracked = state.gripTracked = true;
    state.buttons.primary.available = true;
    panel.paint(0, input.states);
    const count = panel.paintCount;
    state.buttons.primary.available = false;
    panel.paint(100, input.states);
    assert.equal(panel.paintCount, count + 1);
    assert(doc.draws.some((text) => text.includes("Primary n/a")));
  } finally {
    panel?.dispose();
    doc.restore();
  }
});
