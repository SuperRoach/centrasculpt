import assert from "node:assert/strict";
import test from "node:test";
import { Group, Matrix4, PerspectiveCamera, Quaternion, Scene, Vector3 } from "three";
import { FactoryControllerModelProvider } from "../work/test-build/controller-model-provider.mjs";
import {
  ControllerModels,
  controllerModelKey,
  validateControllerDisplay,
} from "../work/test-build/controller-models.mjs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { saveSculptProject } from "../work/test-build/project.mjs";
import { SDFVolume } from "../work/test-build/sdf.mjs";
import { WorkspaceGrab } from "../work/test-build/workspace-grab.mjs";
import { WorkspaceNavigation } from "../work/test-build/workspace-navigation.mjs";
import {
  CONTROL_HINTS,
  hintsVisible,
  hintText,
  validateHintMode,
} from "../work/test-build/xr-actions.mjs";
import { XRControllerRoles } from "../work/test-build/xr-controller-roles.mjs";
import { XRControllers } from "../work/test-build/xr-controllers.mjs";
import { XRSceneRig } from "../work/test-build/xr-scene.mjs";

const pose = (p = [0, 0, 0], angle = 0) =>
  new Matrix4().compose(
    new Vector3(...p),
    new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), angle),
    new Vector3(1, 1, 1),
  );
const support = () => ({
  connected: true,
  role: "support",
  connectionId: 3,
  gripTracked: true,
  buttons: { grip: { pressed: true, justPressed: true } },
});
const near = (a, b, epsilon = 1e-9) => {
  for (let i = 0; i < a.length; i++)
    assert(Math.abs(a[i] - b[i]) < epsilon, `${i}: ${a[i]} != ${b[i]}`);
};
const tick = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};
const source = (hand = "left", profiles = ["meta-quest-touch-plus"]) => ({
  handedness: hand,
  profiles,
  targetRayMode: "tracked-pointer",
  gripSpace: {},
  gamepad: {
    mapping: "xr-standard",
    buttons: Array.from({ length: 6 }, () => ({ value: 0, pressed: false, touched: false })),
    axes: [0, 0, 0, 0],
  },
});
test("workspace grab starts on Support grip edge, follows translation, and stays on release", () => {
  const workspace = new Group();
  workspace.position.set(1, 2, -3);
  workspace.scale.setScalar(0.3);
  const grab = new WorkspaceGrab(workspace),
    s = support();
  s.buttons.grip.justPressed = false;
  grab.step(s, pose());
  assert.equal(grab.state, "idle");
  s.role = "tool";
  s.buttons.grip.justPressed = true;
  grab.step(s, pose());
  assert.equal(grab.state, "idle");
  s.role = "support";
  grab.step(s, pose([0.2, 1, 0]));
  assert.equal(grab.state, "workspace-grab");
  s.buttons.grip.justPressed = false;
  grab.step(s, pose([0.7, 1.2, -0.1]));
  near(workspace.position.toArray(), [1.5, 2.2, -3.1]);
  near(workspace.scale.toArray(), [0.3, 0.3, 0.3]);
  s.buttons.grip.pressed = false;
  grab.step(s, pose([2, 3, 4]));
  assert.equal(grab.state, "idle");
  near(workspace.position.toArray(), [1.5, 2.2, -3.1]);
});
test("workspace rotation pivots around the captured controller pose and is anchored rather than accumulated", () => {
  const workspace = new Group();
  workspace.position.set(2, 0, 0);
  workspace.scale.setScalar(0.25);
  const grab = new WorkspaceGrab(workspace),
    s = support();
  grab.step(s, pose([1, 0, 0]));
  s.buttons.grip.justPressed = false;
  grab.step(s, pose([1, 0, 0], Math.PI / 2));
  near(workspace.position.toArray(), [1, 0, -1]);
  const expected = pose([1, 0, 0], Math.PI / 2)
    .multiply(pose([1, 0, 0]).invert())
    .multiply(
      new Matrix4().compose(new Vector3(2, 0, 0), new Quaternion(), new Vector3(0.25, 0.25, 0.25)),
    );
  near(workspace.matrix.elements, expected.elements);
  for (let i = 0; i < 500; i++) grab.step(s, pose([1, 0, 0], Math.PI / 2));
  near(workspace.matrix.elements, expected.elements);
  grab.step(s, pose([1, 0, 0]));
  near(workspace.position.toArray(), [2, 0, 0]);
});
test("grab converts a world-space pose delta back through the workspace parent", () => {
  const parent = new Group(),
    workspace = new Group();
  parent.position.set(2, 3, 1);
  parent.rotation.y = 0.6;
  parent.scale.setScalar(1.2);
  parent.add(workspace);
  workspace.position.set(0, 0, -2);
  parent.updateMatrixWorld(true);
  const initial = workspace.matrixWorld.clone(),
    grab = new WorkspaceGrab(workspace),
    s = support();
  grab.step(s, pose([1, 1, -1]));
  grab.step(s, pose([1.4, 1, -1], 0.3));
  const expected = pose([1.4, 1, -1], 0.3)
    .multiply(pose([1, 1, -1]).invert())
    .multiply(initial);
  near(workspace.matrixWorld.elements, expected.elements);
});
test("tracking loss, disconnect, owner/role changes, session exit and malformed poses stop safely", () => {
  for (const reason of ["tracking", "disconnect", "owner", "role", "session", "invalid"]) {
    const w = new Group(),
      grab = new WorkspaceGrab(w),
      s = support();
    grab.step(s, pose());
    s.buttons.grip.justPressed = false;
    grab.step(s, pose([0.2, 0, 0]));
    const last = w.matrix.clone();
    if (reason === "tracking") s.gripTracked = false;
    if (reason === "disconnect") s.connected = false;
    if (reason === "owner") s.connectionId++;
    if (reason === "role") s.role = "tool";
    const p = pose([9, 0, 0]);
    if (reason === "invalid") p.elements[0] = NaN;
    assert.equal(grab.step(s, p, reason !== "session"), true);
    assert.equal(grab.state, "idle");
    near(w.matrix.elements, last.elements);
  }
});
test("models select profile/physical hand independently, cache sources and attach only in realistic mode", async () => {
  const calls = [],
    models = new ControllerModels({
      load: async (s) => {
        calls.push(controllerModelKey(s));
        return {
          object: new Group(),
          profile: s.profiles[0],
          assetUrl: `${s.handedness}.glb`,
          bind: (source) => calls.push(`bind:${source.handedness}`),
        };
      },
    }),
    left = new Group(),
    right = new Group();
  models.connect(0, source("right"), right);
  models.connect(1, source("left"), left);
  await tick();
  assert.equal(models.entries[0].asset.object.parent, right);
  assert.equal(models.entries[1].asset.object.parent, left);
  assert.notEqual(models.entries[0].asset.object, models.entries[1].asset.object);
  models.setMode("simple");
  assert.equal(models.entries[0].asset.object.parent, null);
  models.setMode("minimal");
  models.setMode("realistic");
  assert.equal(models.entries[0].asset.object.parent, right);
  models.stop();
  models.connect(0, source("right"), right);
  await tick();
  assert.equal(calls.filter((c) => c === "right:meta-quest-touch-plus").length, 1);
  assert.equal(right.children.length, 1);
  models.dispose();
  assert.equal(right.children.length, 0);
});
test("model failures retain fallback input, retry on reconnect and never attach stale late loads", async () => {
  let finish,
    calls = 0;
  const models = new ControllerModels({
      load: () => {
        calls++;
        return new Promise((resolve, reject) => {
          finish =
            calls === 1
              ? () => reject(new Error("Missing asset"))
              : () =>
                  resolve({
                    object: new Group(),
                    profile: "generic-trigger",
                    assetUrl: "fallback.glb",
                    bind() {},
                  });
        });
      },
    }),
    grip = new Group();
  models.connect(0, source(), grip);
  await tick();
  finish();
  await tick();
  assert.equal(models.entries[0].status, "fallback");
  assert.match(models.entries[0].error, /Missing asset/);
  models.disconnect(0);
  models.connect(0, source(), grip);
  await tick();
  models.stop();
  finish();
  await tick();
  assert.equal(grip.children.length, 0);
  assert.equal(models.entries[0].status, "idle");
  models.connect(0, source(), grip);
  await tick();
  assert.equal(models.entries[0].asset.profile, "generic-trigger");
  models.dispose();
});
test("simple/minimal modes need no model request and mode validation is explicit", async () => {
  let loads = 0;
  const models = new ControllerModels({
    load: async () => {
      loads++;
      throw new Error("offline");
    },
  });
  models.setMode("simple");
  models.connect(0, source(), new Group());
  await tick();
  assert.equal(loads, 0);
  models.setMode("minimal");
  assert.equal(loads, 0);
  models.setMode("realistic");
  await tick();
  assert.equal(loads, 1);
  assert.equal(models.entries[0].status, "fallback");
  assert.throws(() => validateControllerDisplay("wireframe"));
  assert.throws(() => models.setMode("wrong"));
  models.dispose();
});
test("factory profile/asset failures resolve to fallback instead of an uncaught loader exception", async () => {
  const original = globalThis.fetch,
    profile = {
      profileId: "test-profile",
      layouts: {
        left: {
          selectComponentId: "trigger",
          assetPath: "left.glb",
          components: {
            trigger: {
              type: "trigger",
              gamepadIndices: { button: 0 },
              rootNodeName: "root",
              visualResponses: {},
            },
          },
        },
      },
    };
  globalThis.fetch = async (request) => {
    const url = typeof request === "string" ? request : request.url;
    if (url.endsWith("profilesList.json"))
      return new Response(
        JSON.stringify({ "test-profile": { path: "test-profile/profile.json" } }),
      );
    if (url.endsWith("profile.json")) return new Response(JSON.stringify(profile));
    throw new Error("Asset unavailable");
  };
  const provider = new FactoryControllerModelProvider("https://example.invalid/profiles", 500);
  try {
    await assert.rejects(
      () => provider.load(source("left", ["test-profile"])),
      /Asset unavailable/,
    );
  } finally {
    provider.dispose();
    globalThis.fetch = original;
  }
});
test("factory profile fetch has a bounded timeout and late profile results cannot attach", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = () => new Promise(() => {});
  const provider = new FactoryControllerModelProvider("https://example.invalid/profiles", 5);
  try {
    await assert.rejects(() => provider.load(source()), /timed out/);
  } finally {
    provider.dispose();
    globalThis.fetch = original;
  }
});
test("contextual descriptions distinguish working workspace grip from reserved controls and hint visibility modes", () => {
  assert.equal(CONTROL_HINTS.filter((h) => h.working).length, 7);
  assert(hintText("tool", "idle").some((line) => line.includes("double tap")));
  assert.match(hintText("tool", "idle")[0], /Support grip/);
  assert.match(hintText("support", "workspace-grab")[0], /Release/);
  assert.equal(hintsVisible("hidden", true), false);
  assert.equal(hintsVisible("on-demand", false), false);
  assert.equal(hintsVisible("on-demand", true), true);
  assert.equal(hintsVisible("always", false), true);
  assert.throws(() => validateHintMode("sometimes"));
});
class Session extends EventTarget {
  visibilityState = "visible";
}
function bridgeHarness() {
  const rays = [new Group(), new Group()],
    grips = [new Group(), new Group()],
    root = new Group(),
    workspace = new Group(),
    roles = new XRControllerRoles(),
    bridge = new XRControllers(
      { getController: (i) => rays[i], getControllerGrip: (i) => grips[i] },
      root,
      roles,
      undefined,
      () => {},
      { workspace },
    ),
    session = new Session(),
    s = source();
  rays[1].dispatchEvent({ type: "connected", data: s });
  bridge.start(session);
  return { rays, grips, root, workspace, bridge, session, s };
}
test("bridge grabs the Support physical controller in every display mode without affecting tracking origin", () => {
  for (const mode of ["realistic", "simple", "minimal"]) {
    const { workspace, bridge, s, grips, root } = bridgeHarness();
    try {
      bridge.setDisplay(mode);
      bridge.update(0);
      Object.assign(s.gamepad.buttons[1], { value: 1, pressed: true });
      bridge.update(16);
      assert.equal(bridge.grab.state, "workspace-grab");
      grips[1].position.set(0.2, 0.3, -0.4);
      bridge.update(32);
      near(workspace.position.toArray(), [0.2, 0.3, -0.4]);
      assert.deepEqual(root.position.toArray(), [0, 0, 0]);
      assert.equal(grips[1].parent, root);
      Object.assign(s.gamepad.buttons[1], { value: 0, pressed: false });
      bridge.update(48);
      near(workspace.position.toArray(), [0.2, 0.3, -0.4]);
      assert.equal(bridge.grab.state, "idle");
    } finally {
      bridge.dispose();
    }
  }
});
test("bridge cancels on grip-only tracking loss, role swap and system interruption, requiring re-press", () => {
  const { bridge, s, grips, session, workspace } = bridgeHarness();
  try {
    bridge.update(0);
    Object.assign(s.gamepad.buttons[1], { value: 1, pressed: true });
    bridge.update(1);
    grips[1].visible = false;
    bridge.update(2);
    assert.equal(bridge.grab.state, "idle");
    grips[1].visible = true;
    bridge.update(3);
    assert.equal(bridge.grab.state, "idle");
    Object.assign(s.gamepad.buttons[1], { value: 0, pressed: false });
    bridge.update(4);
    Object.assign(s.gamepad.buttons[1], { value: 1, pressed: true });
    bridge.update(5);
    assert(bridge.grab.active);
    bridge.setDominant("left");
    assert.equal(bridge.grab.state, "idle");
    session.visibilityState = "visible-blurred";
    session.dispatchEvent(new Event("visibilitychange"));
    bridge.update(6);
    assert.deepEqual(workspace.position.toArray(), [0, 0, 0]);
    bridge.stop();
    assert.equal(bridge.grab.state, "idle");
  } finally {
    bridge.dispose();
  }
});
test("navigation preserves independent SDFs, metadata, native bytes and both export coordinate sets, with predictable next entry", async () => {
  const settings = {
      mode: "add",
      radius: 0.22,
      strength: 0.35,
      hardness: 0.5,
      camera: { position: [2, 2, 3], target: [0, 0, 0] },
    },
    c = new IndependentLayers(createBaseProject(new SDFVolume(25), settings)),
    scene = new Scene(),
    rig = new XRSceneRig(scene, new PerspectiveCamera());
  rig.sculptureRoot.add(c.group, c.composite.group);
  const groups = [];
  try {
    c.create(64);
    c.setActiveTransform({
      position: [0.3, 0, 0],
      rotation: [0.1, 0.2, 0],
      scale: [0.8, 0.8, 0.8],
    });
    await c.composite.flush();
    const beforeNative = saveSculptProject(c.project),
      history = c.undoCount,
      geometry = c.active.surface.group.children.map((m) => m.geometry),
      before = [c.exportGroup(), c.composite.exportGroup()];
    groups.push(...before);
    rig.enter();
    rig.placeFirstView({ x: 0, y: 1.6, z: 0 }, { x: 0, y: 0, z: 0, w: 1 });
    const initial = rig.workspaceRoot.matrix.clone(),
      grab = new WorkspaceNavigation(rig.workspaceRoot),
      s = support(),
      t = { ...support(), role: "tool", connectionId: 4 };
    grab.step(s, pose([-0.2, 1.1, -0.3]), t, pose([0.2, 1.1, -0.3]));
    s.buttons.grip.justPressed = false;
    grab.step(s, pose([-0.7, 1.5, -0.5]), t, pose([0.7, 1.5, -0.5]));
    s.buttons.grip.pressed = false;
    grab.step(s, pose(), t, pose([0.7, 1.5, -0.5]));
    t.buttons.grip.pressed = false;
    grab.step(s, pose(), t, pose());
    const after = [c.exportGroup(), c.composite.exportGroup()];
    groups.push(...after);
    for (let k = 0; k < 2; k++) {
      assert.equal(before[k].children.length, after[k].children.length);
      for (let i = 0; i < before[k].children.length; i++) {
        near(
          before[k].children[i].geometry.attributes.position.array,
          after[k].children[i].geometry.attributes.position.array,
          1e-5,
        );
        near(before[k].children[i].position.toArray(), after[k].children[i].position.toArray());
      }
    }
    assert.deepEqual(new Uint8Array(saveSculptProject(c.project)), new Uint8Array(beforeNative));
    assert.equal(c.undoCount, history);
    assert.deepEqual(
      c.active.surface.group.children.map((m) => m.geometry),
      geometry,
    );
    assert.equal(c.active.mesher.rebuildChunks(), null);
    rig.exit();
    near(rig.workspaceRoot.position.toArray(), [0, 0, 0]);
    rig.enter();
    rig.placeFirstView({ x: 0, y: 1.6, z: 0 }, { x: 0, y: 0, z: 0, w: 1 });
    near(rig.workspaceRoot.matrix.elements, initial.elements);
    rig.exit();
  } finally {
    for (const group of groups)
      group.traverse((o) => {
        if (o.isMesh) o.geometry.dispose();
      });
    c.dispose();
  }
});
test("disposing the model provider rejects pending work and prevents further requests", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = () => new Promise(() => {});
  const provider = new FactoryControllerModelProvider("https://example.invalid/profiles", 500);
  try {
    const pending = provider.load(source());
    provider.dispose();
    await assert.rejects(pending, /disposed/);
    await assert.rejects(() => provider.load(source()), /disposed/);
  } finally {
    globalThis.fetch = original;
  }
});
test("Tool grip alone stays idle; both grips enter exclusive workspace navigation", () => {
  const { bridge, s, grips, workspace, rays } = bridgeHarness(),
    tool = source("right");
  try {
    rays[0].dispatchEvent({ type: "connected", data: tool });
    bridge.update(0);
    Object.assign(tool.gamepad.buttons[1], { value: 1, pressed: true });
    bridge.update(1);
    assert.equal(bridge.grab.state, "idle");
    Object.assign(s.gamepad.buttons[1], { value: 1, pressed: true });
    bridge.update(2);
    assert.equal(bridge.grab.state, "workspace-grab");
    grips[0].position.set(9, 9, 9);
    grips[1].position.set(0.2, 0, 0);
    bridge.update(3);
    assert.equal(bridge.grab.state, "two-hand-grab");
    near(workspace.position.toArray(), [0, 0, 0]);
    near(workspace.scale.toArray(), [1, 1, 1]);
  } finally {
    bridge.dispose();
  }
});
test("grab updates only the workspace matrix and leaves descendant traversal to the normal renderer pass", () => {
  const workspace = new Group(),
    child = new Group();
  workspace.add(child);
  let traversals = 0;
  child.updateWorldMatrix = () => {
    traversals++;
  };
  const grab = new WorkspaceGrab(workspace),
    s = support();
  grab.step(s, pose());
  grab.step(s, pose([0.2, 0, 0]));
  assert.equal(traversals, 0);
  near(workspace.matrixWorld.elements, pose([0.2, 0, 0]).elements);
});
test("dual bridge respects both dominant hands, release continuity and tracking-loss rearming", () => {
  for (const dominant of ["left", "right"]) {
    const rays = [new Group(), new Group()],
      grips = [new Group(), new Group()],
      w = new Group(),
      roles = new XRControllerRoles();
    roles.setDominant(dominant);
    const bridge = new XRControllers(
        { getController: (i) => rays[i], getControllerGrip: (i) => grips[i] },
        new Group(),
        roles,
        undefined,
        () => {},
        { workspace: w },
      ),
      sources = [source("right"), source("left")],
      session = new Session();
    try {
      sources.forEach((s, i) => {
        rays[i].dispatchEvent({ type: "connected", data: s });
      });
      grips[0].position.x = 1;
      grips[1].position.x = -1;
      bridge.start(session);
      bridge.update(0);
      sources.forEach((s) => {
        Object.assign(s.gamepad.buttons[1], { pressed: true, value: 1 });
      });
      bridge.update(1);
      assert.equal(bridge.grab.state, "two-hand-grab");
      grips[0].position.x = 2;
      grips[1].position.x = -2;
      bridge.update(2);
      near(w.scale.toArray(), [2, 2, 2]);
      const last = w.matrix.clone(),
        supportIndex = dominant === "right" ? 1 : 0;
      Object.assign(sources[supportIndex].gamepad.buttons[1], { pressed: false, value: 0 });
      bridge.update(3);
      near(w.matrix.elements, last.elements);
      assert.equal(bridge.grab.state, "workspace-grab");
      grips[1 - supportIndex].visible = false;
      bridge.update(4);
      assert.equal(bridge.grab.state, "idle");
      grips[1 - supportIndex].visible = true;
      bridge.update(5);
      assert.equal(bridge.grab.state, "idle");
      near(w.matrix.elements, last.elements);
    } finally {
      bridge.dispose();
    }
  }
});
