import assert from "node:assert/strict";
import test from "node:test";
import { AmbientLight, Color, PerspectiveCamera, Quaternion, Scene, Texture, Vector3 } from "three";
import { WebGLBackground } from "../node_modules/three/src/renderers/webgl/WebGLBackground.js";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { InputOwnership } from "../work/test-build/interaction.mjs";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { saveSculptProject } from "../work/test-build/project.mjs";
import { SDFVolume } from "../work/test-build/sdf.mjs";
import { FUTURE_XR_BINDINGS, XRControllerRoles } from "../work/test-build/xr-controller-roles.mjs";
import { XRSceneRig } from "../work/test-build/xr-scene.mjs";
import { detectXR, XRFrameStats, XRSessionController } from "../work/test-build/xr-session.mjs";

const settings = {
  mode: "add",
  radius: 0.22,
  strength: 0.35,
  hardness: 0.5,
  camera: { position: [2.4, 1.7, 3.3], target: [0, 0, 0] },
};
const tick = () => new Promise((resolve) => queueMicrotask(resolve));
class FakeSession extends EventTarget {
  ended = false;
  async end() {
    this.ended = true;
    this.dispatchEvent(new Event("end"));
  }
}
function harness(options = {}) {
  let prepares = 0,
    restores = 0,
    requests = 0,
    binds = 0;
  const session = new FakeSession(),
    xr = {
      isSessionSupported: async () => true,
      requestSession: () => {
        requests++;
        return options.request?.(session) ?? Promise.resolve(session);
      },
    },
    controller = new XRSessionController(
      {
        setSession: async (s) => {
          binds++;
          if (options.bind) await options.bind(s);
        },
      },
      {
        prepare: () => {
          prepares++;
          options.prepare?.();
        },
        restore: () => {
          restores++;
          options.restore?.();
        },
        changed: () => {},
      },
    );
  return {
    controller,
    session,
    xr,
    get counts() {
      return { prepares, restores, requests, binds };
    },
  };
}
test("capability detection distinguishes insecure origins, missing WebXR, unsupported runtimes and denied permissions", async () => {
  let called = false;
  assert.equal(
    (
      await detectXR(false, {
        isSessionSupported: async () => {
          called = true;
          return true;
        },
      })
    ).supported,
    false,
  );
  assert.equal(called, false);
  assert.match((await detectXR(false)).reason, /HTTPS|localhost/);
  assert.match((await detectXR(true)).reason, /connected XR headset/);
  assert.equal(
    (
      await detectXR(true, {
        isSessionSupported: async (mode) => {
          assert.equal(mode, "immersive-vr");
          return true;
        },
      })
    ).supported,
    true,
  );
  assert.equal((await detectXR(true, { isSessionSupported: async () => false })).supported, false);
  assert.match(
    (
      await detectXR(true, {
        isSessionSupported: async () => {
          throw new Error("Policy denied");
        },
      })
    ).reason,
    /Policy denied/,
  );
});
test("session enter/exit binds once, blocks editing and restores exactly once including OS exit", async () => {
  const h = harness();
  await h.controller.check(true, h.xr);
  assert.equal(h.controller.state, "ready");
  assert.equal(h.controller.blocking, false);
  await h.controller.enter();
  assert.equal(h.controller.state, "presenting");
  assert(h.controller.blocking);
  await h.controller.enter();
  assert.equal(h.counts.requests, 1);
  await h.controller.exit();
  await tick();
  assert.deepEqual(h.counts, { prepares: 1, restores: 1, requests: 1, binds: 1 });
  assert.equal(h.controller.state, "ready");
  await h.controller.enter();
  await h.session.end();
  await tick();
  assert.equal(h.controller.state, "ready");
  assert.equal(h.counts.restores, 2);
});
test("an interrupted XR teardown unlocks editing once and permits re-entry", async () => {
  const h = harness({
    restore: () => {
      throw new Error("Lost XR resource");
    },
  });
  await h.controller.check(true, h.xr);
  await h.controller.enter();
  await h.session.end();
  await tick();
  assert.equal(h.controller.state, "ready");
  assert.equal(h.controller.blocking, false);
  assert.match(h.controller.reason, /Save your project/);
  assert.equal(h.controller.session, null);
  assert.equal(h.counts.restores, 1);
  await h.controller.enter();
  assert.equal(h.controller.state, "presenting");
});
test("session rejection and renderer setup failure restore desktop without a false presenting state", async () => {
  const denied = harness({ request: () => Promise.reject(new Error("User declined")) });
  await denied.controller.check(true, denied.xr);
  await denied.controller.enter();
  assert.equal(denied.controller.state, "ready");
  assert.equal(denied.controller.blocking, false);
  assert.equal(denied.counts.prepares, 0);
  assert.match(denied.controller.reason, /User declined/);
  const failed = harness({ bind: () => Promise.reject(new Error("Framebuffer setup failed")) });
  await failed.controller.check(true, failed.xr);
  await failed.controller.enter();
  await tick();
  assert.equal(failed.session.ended, true);
  assert.equal(failed.counts.restores, 1);
  assert.equal(failed.controller.blocking, false);
  assert.match(failed.controller.reason, /Framebuffer/);
});
test("pending requests cannot double-enter and a session ending during binding never becomes presenting", async () => {
  let resolveBind;
  const h = harness({
    bind: () =>
      new Promise((resolve) => {
        resolveBind = resolve;
      }),
  });
  await h.controller.check(true, h.xr);
  const enter = h.controller.enter();
  await tick();
  await tick();
  assert.equal(h.controller.state, "requesting");
  await h.controller.enter();
  assert.equal(h.counts.requests, 1);
  await h.session.end();
  await tick();
  resolveBind();
  await enter;
  assert.equal(h.controller.state, "ready");
  assert.equal(h.counts.restores, 1);
});
test("failed exit keeps XR active until an actual session end, while preparation failures clean up", async () => {
  const h = harness();
  await h.controller.check(true, h.xr);
  await h.controller.enter();
  h.session.end = async () => {
    throw new Error("Exit denied");
  };
  await h.controller.exit();
  assert.equal(h.controller.state, "presenting");
  assert(h.controller.blocking);
  assert.equal(h.counts.restores, 0);
  h.session.dispatchEvent(new Event("end"));
  await tick();
  assert.equal(h.counts.restores, 1);
  const broken = harness({
    prepare: () => {
      throw new Error("Scene setup failed");
    },
  });
  await broken.controller.check(true, broken.xr);
  await broken.controller.enter();
  assert.equal(broken.controller.state, "ready");
  assert.equal(broken.counts.restores, 1);
});
function sceneHarness() {
  const scene = new Scene(),
    camera = new PerspectiveCamera(38, 1.4, 0.01, 100);
  camera.position.set(2.4, 1.7, 3.3);
  camera.lookAt(0, 0, 0);
  const c = new IndependentLayers(createBaseProject(new SDFVolume(25), settings)),
    rig = new XRSceneRig(scene, camera);
  rig.sculptureRoot.add(c.group, c.composite.group);
  c.composite.group.visible = false;
  return { scene, camera, c, rig };
}
test("tracking origin and workspace hierarchy reuse original chunk meshes and isolate headset/workspace movement", () => {
  const { scene, camera, c, rig } = sceneHarness();
  try {
    const originalCamera = {
        p: camera.position.clone(),
        q: camera.quaternion.clone(),
        projection: camera.projectionMatrix.clone(),
      },
      native = saveSculptProject(c.project),
      layer = c.active.layer,
      metadata = layer.metadata(),
      geometries = c.active.surface.group.children.map((m) => m.geometry),
      step = layer.volume.step;
    assert.equal(camera.parent, rig.trackingOrigin);
    assert.equal(rig.controllerTracking.parent, rig.trackingOrigin);
    assert.equal(rig.sculptureRoot.parent, rig.turntable.group);
    assert.equal(rig.turntable.group.parent, rig.workspaceRoot);
    assert.equal(c.group.parent, rig.sculptureRoot);
    assert.equal(rig.workspaceRoot.parent, scene);
    const bounds = rig.visibleBounds(),
      size = bounds.getSize(new Vector3());
    rig.enter();
    assert.equal(rig.presentationScale, 0.65 / Math.max(size.x, size.y, size.z));
    rig.placeFirstView({ x: 0, y: 1.6, z: 0 }, { x: 0, y: 0, z: 0, w: 1 });
    const centre = bounds.getCenter(new Vector3()).applyMatrix4(rig.workspaceRoot.matrixWorld);
    assert(centre.distanceTo(new Vector3(0, 1.48, -0.9)) < 1e-9);
    const placed = rig.workspaceRoot.matrix.clone();
    camera.position.set(0.3, 1.7, 0.2);
    rig.placeFirstView(
      camera.position,
      new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 0.5),
    );
    assert.deepEqual(rig.workspaceRoot.matrix.elements, placed.elements);
    rig.workspaceRoot.position.x += 0.25;
    rig.workspaceRoot.scale.multiplyScalar(1.1);
    rig.workspaceRoot.updateMatrixWorld(true);
    assert.deepEqual(layer.metadata(), metadata);
    assert.equal(layer.volume.step, step);
    assert.deepEqual(
      c.active.surface.group.children.map((m) => m.geometry),
      geometries,
    );
    assert.equal(c.active.mesher.rebuildChunks(), null);
    assert.deepEqual(new Uint8Array(saveSculptProject(c.project)), new Uint8Array(native));
    assert.equal(c.undoCount, 0);
    rig.exit();
    assert.deepEqual(camera.position, originalCamera.p);
    assert.deepEqual(camera.quaternion.toArray(), originalCamera.q.toArray());
    assert.deepEqual(camera.projectionMatrix.elements, originalCamera.projection.elements);
    assert.deepEqual(rig.workspaceRoot.position.toArray(), [0, 0, 0]);
    assert.deepEqual(rig.workspaceRoot.scale.toArray(), [1, 1, 1]);
    rig.exit();
  } finally {
    c.dispose();
  }
});
test("framing excludes hidden layers, restores helper visibility, and handles an empty project view", () => {
  const { c, rig } = sceneHarness();
  try {
    const a = c.active.layer,
      b = c.create(64);
    b.transform.position = [20, 0, 0];
    c.setFlag(b.id, "visible", false);
    const bounds = rig.visibleBounds();
    assert(bounds.max.x < 2);
    const helper = c.active.surface.group;
    const before = helper.visible;
    rig.enter([helper]);
    assert.equal(helper.visible, false);
    rig.exit();
    assert.equal(helper.visible, before);
    c.setFlag(a.id, "visible", false);
    assert(rig.visibleBounds().isEmpty());
    rig.enter();
    assert(Number.isFinite(rig.presentationScale));
    rig.exit();
  } finally {
    c.dispose();
  }
});
test("separate and Boolean exports exclude XR presentation transforms", async () => {
  const { c, rig } = sceneHarness();
  const groups = [];
  try {
    c.setActiveTransform({ position: [0.2, 0, 0], rotation: [0, 0.2, 0], scale: [1.1, 1.1, 1.1] });
    await c.composite.flush();
    const a = c.exportGroup(),
      b = c.composite.exportGroup();
    groups.push(a, b);
    rig.enter();
    rig.placeFirstView({ x: 0, y: 1.6, z: 0 }, { x: 0, y: 0, z: 0, w: 1 });
    rig.workspaceRoot.rotation.y += 0.5;
    rig.workspaceRoot.updateMatrixWorld(true);
    const x = c.exportGroup(),
      y = c.composite.exportGroup();
    groups.push(x, y);
    for (const [before, after] of [
      [a, x],
      [b, y],
    ]) {
      assert.equal(before.children.length, after.children.length);
      for (let m = 0; m < before.children.length; m++) {
        const p = before.children[m].geometry.getAttribute("position").array,
          q = after.children[m].geometry.getAttribute("position").array;
        assert.equal(p.length, q.length);
        assert(p.every((v, i) => Math.abs(v - q[i]) < 1e-5));
        assert.deepEqual(
          before.children[m].position.toArray(),
          after.children[m].position.toArray(),
        );
      }
    }
    rig.exit();
  } finally {
    for (const group of groups)
      group.traverse((o) => {
        if (o.isMesh) o.geometry.dispose();
      });
    c.dispose();
  }
});
test("XR suspension prevents desktop sculpt, preview and layer ownership and resumes normally", () => {
  const input = new InputOwnership();
  input.suspended = true;
  assert.equal(input.cameraEnabled, false);
  assert.equal(input.canSculpt(true), false);
  assert.equal(input.beginSculpt(true), false);
  assert.equal(input.beginPreview(true), false);
  input.mode = "translate";
  assert.equal(input.beginTransform(true), false);
  input.suspended = false;
  input.mode = "sculpt";
  assert(input.beginSculpt(true));
  input.end("sculpt");
  assert(input.cameraEnabled);
});
test("controller foundation maps tool/support handedness only and exposes no edit execution", () => {
  const roles = new XRControllerRoles();
  assert.equal(roles.roleFor("right"), "tool");
  assert.equal(roles.roleFor("left"), "support");
  roles.setDominant("left");
  assert.equal(roles.support, "right");
  assert.equal(roles.roleFor("left"), "tool");
  assert.equal(roles.roleFor("none"), "unassigned");
  assert.throws(() => roles.setDominant("both"));
  assert.equal(FUTURE_XR_BINDINGS.grip, "workspace-or-layer-grab");
  assert.match(roles.describe([]), /No tracked input sources/);
});
test("XR frame diagnostics measure intervals, ignore invalid samples and reset across sessions", () => {
  const stats = new XRFrameStats();
  for (let i = 0; i < 200; i++) stats.frame((i * 1000) / 90, 2);
  assert(Math.abs(stats.fps - 90) < 1e-6);
  assert(Math.abs(stats.p95Ms - 1000 / 90) < 1e-6);
  assert.equal(stats.cpuMs, 2);
  stats.frame(NaN);
  assert.equal(stats.frames, 200);
  stats.reset();
  assert.equal(stats.fps, 0);
  assert.equal(stats.frames, 0);
});

test("disposing during a pending permission request ends the late session and unlocks desktop input", async () => {
  let grant;
  const h = harness({
    request: () =>
      new Promise((resolve) => {
        grant = resolve;
      }),
  });
  await h.controller.check(true, h.xr);
  const enter = h.controller.enter();
  await h.controller.dispose();
  grant(h.session);
  await enter;
  assert.equal(h.session.ended, true);
  assert.equal(h.controller.blocking, false);
  assert.equal(h.counts.prepares, 0);
  assert.equal(h.counts.binds, 0);
});
test("frame interval collection retains the previous render CPU measurement", () => {
  const stats = new XRFrameStats();
  stats.frame(1, 2.5);
  stats.frame(12);
  assert.equal(stats.cpuMs, 2.5);
});

test("VR background is configurable neutral grey and preserves the exact desktop rendering state on exit", () => {
  const scene = new Scene(),
    camera = new PerspectiveCamera(),
    desktop = new Color("#e9e9e3"),
    environment = new Texture(),
    light = new AmbientLight("#fff", 0.6);
  scene.background = desktop;
  scene.environment = environment;
  scene.add(light);
  const rig = new XRSceneRig(scene, camera);
  rig.enter();
  assert.equal(scene.background.getHexString(), "808080");
  assert.equal(scene.environment, environment);
  assert.equal(light.intensity, 0.6);
  rig.enter();
  rig.exit();
  assert.equal(scene.background, desktop);
  assert.equal(scene.environment, environment);
  assert.equal(light.intensity, 0.6);
  rig.preferences.background = "#777777";
  rig.enter();
  assert.equal(scene.background.getHexString(), "777777");
  rig.exit();
  assert.equal(scene.background, desktop);
  scene.background = environment;
  rig.enter();
  rig.exit();
  assert.equal(scene.background, environment);
  scene.background = null;
  rig.enter();
  rig.exit();
  assert.equal(scene.background, null);
  environment.dispose();
});
test("failed renderer binding restores the background, camera and workspace before retry", async () => {
  const { scene, camera, c, rig } = sceneHarness();
  scene.background = new Color("#123456");
  const background = scene.background,
    before = camera.position.clone(),
    native = saveSculptProject(c.project);
  try {
    let fail = true;
    const session = new FakeSession(),
      xr = { isSessionSupported: async () => true, requestSession: async () => session };
    const controller = new XRSessionController(
      {
        setSession: async () => {
          if (fail) throw new Error("PC runtime rejected framebuffer");
        },
      },
      { prepare: () => rig.enter(), restore: () => rig.exit(), changed: () => {} },
    );
    await controller.check(true, xr);
    await controller.enter();
    await tick();
    assert.equal(scene.background, background);
    assert.deepEqual(camera.position, before);
    assert.equal(controller.blocking, false);
    assert.equal(rig.active, false);
    fail = false;
    await controller.enter();
    assert.equal(controller.state, "presenting");
    assert.equal(scene.background.getHexString(), "808080");
    await controller.exit();
    assert.equal(scene.background, background);
    assert.deepEqual(new Uint8Array(saveSculptProject(c.project)), new Uint8Array(native));
    assert.equal(c.undoCount, 0);
  } finally {
    c.dispose();
  }
});

test("Passthrough probes AR independently, including AR-only and missing/denied runtimes", async () => {
  const modes = [],
    xr = {
      isSessionSupported: async (mode) => {
        modes.push(mode);
        return mode === "immersive-ar";
      },
    };
  assert((await detectXR(true, xr, "passthrough")).supported);
  assert.deepEqual(modes, ["immersive-ar"]);
  assert.equal((await detectXR(true, undefined, "passthrough")).supported, false);
  assert.equal((await detectXR(false, xr, "passthrough")).supported, false);
  assert.match(
    (await detectXR(true, { isSessionSupported: async () => false }, "passthrough")).reason,
    /immersive-ar/,
  );
  assert.equal(
    (
      await detectXR(
        true,
        {
          isSessionSupported: async () => {
            throw Error("denied");
          },
        },
        "passthrough",
      )
    ).supported,
    false,
  );
  const c = new XRSessionController(
    { setSession: async () => {} },
    { prepare: () => {}, restore: () => {}, changed: () => {} },
  );
  await c.check(true, xr);
  assert.equal(c.environment, "passthrough");
  assert.equal(c.state, "ready");
  await c.check(true, { isSessionSupported: async () => true });
  assert.equal(c.environment, "passthrough", "a valid explicit mode survives a recheck");
  await c.check(true, { isSessionSupported: async (mode) => mode === "immersive-vr" });
  assert.equal(c.environment, "studio");
  assert.equal(c.state, "ready");
});

test("An older failed capability check cannot undo a successful AR retry", async () => {
  const { controller } = harness();
  let finish;
  const old = new Promise((resolve) => {
    finish = resolve;
  });
  const initial = controller.check(true, { isSessionSupported: () => old });
  await controller.check(true, {
    isSessionSupported: async (mode) => {
      if (mode === "immersive-vr") throw Error("VR unsupported");
      return true;
    },
  });
  finish(false);
  await initial;
  assert.equal(controller.environment, "passthrough");
  assert.equal(controller.state, "ready");
});
test("environment switching exits once and requires a separate gesture; repeated VR/AR sessions clean up once", async () => {
  const requests = [],
    sessions = [];
  let prepare = 0,
    restore = 0;
  const c = new XRSessionController(
    { setSession: async () => {} },
    { prepare: () => prepare++, restore: () => restore++, changed: () => {} },
  );
  await c.check(true, {
    isSessionSupported: async () => true,
    requestSession: (mode) => {
      requests.push(mode);
      const s = new FakeSession();
      s.environmentBlendMode = mode === "immersive-ar" ? "alpha-blend" : "opaque";
      sessions.push(s);
      return Promise.resolve(s);
    },
  });
  assert.equal(c.environment, "studio");
  await c.enter();
  for (const environment of ["passthrough", "studio", "passthrough", "studio"]) {
    const count = requests.length;
    await c.select(environment);
    await tick();
    assert.equal(c.session, null);
    assert.equal(c.activeEnvironment, null);
    assert.equal(requests.length, count);
    assert.equal(c.state, "ready");
    assert.match(c.reason, /click Enter/);
    const entering = c.enter();
    assert.equal(requests.length, count + 1, "request issued synchronously in Enter gesture");
    await entering;
    assert.equal(c.activeEnvironment, environment);
  }
  await sessions.at(-1).end();
  await tick();
  assert.equal(prepare, 5);
  assert.equal(restore, 5);
  assert.equal(c.session, null);
  assert.deepEqual(requests, [
    "immersive-vr",
    "immersive-ar",
    "immersive-vr",
    "immersive-ar",
    "immersive-vr",
  ]);
});
test("unsupported selection, denied AR request and opaque AR leave Studio recoverable", async () => {
  const h = harness();
  await h.controller.check(true, {
    ...h.xr,
    isSessionSupported: async (mode) => mode === "immersive-vr",
  });
  await h.controller.select("passthrough");
  assert.equal(h.controller.environment, "studio");
  const denied = harness({ request: () => Promise.reject(Error("gesture required")) });
  await denied.controller.check(true, denied.xr);
  await denied.controller.select("passthrough");
  await denied.controller.enter();
  assert.equal(denied.controller.state, "ready");
  assert.match(denied.controller.reason, /fresh Enter click/);
  assert.equal(denied.counts.prepares, 0);
  const opaque = harness();
  opaque.session.environmentBlendMode = "opaque";
  await opaque.controller.check(true, opaque.xr);
  await opaque.controller.select("passthrough");
  await opaque.controller.enter();
  assert.equal(opaque.controller.session, null);
  assert.equal(opaque.counts.prepares, 0);
  assert.match(opaque.controller.reason, /opaque/);
  await opaque.controller.select("studio");
  await opaque.controller.enter();
  assert.equal(opaque.controller.state, "presenting");
  await opaque.controller.exit();
});
test("AR transparency, VR grey, workspace refitting and existing history/project bytes survive both directions", () => {
  const { scene, c, rig } = sceneHarness();
  try {
    c.setActiveTransform({
      position: [0.2, 0.1, 0],
      rotation: [0, 0.4, 0],
      scale: [1.1, 1.1, 1.1],
    });
    const native = new Uint8Array(saveSculptProject(c.project)),
      undo = c.undoCount,
      redo = c.redoCount,
      desktop = new Color("#123456");
    scene.background = desktop;
    for (const mode of ["studio", "passthrough", "studio", "passthrough"]) {
      rig.enter([], mode);
      assert(
        mode === "passthrough"
          ? scene.background === null
          : scene.background.getHexString() === "808080",
      );
      rig.placeFirstView({ x: 2, y: 1.6, z: 3 }, { x: 0, y: 0, z: 0, w: 1 });
      const home = rig.workspaceRoot.matrix.clone();
      rig.workspaceRoot.position.x += 3;
      rig.workspaceRoot.scale.multiplyScalar(2);
      assert(rig.resetWorkspaceView());
      assert(
        rig.workspaceRoot.matrix.elements.every((v, i) => Math.abs(v - home.elements[i]) < 1e-12),
      );
      assert.deepEqual(new Uint8Array(saveSculptProject(c.project)), native);
      assert.equal(c.undoCount, undo);
      assert.equal(c.redoCount, redo);
      rig.exit();
      assert.equal(scene.background, desktop);
    }
  } finally {
    c.dispose();
  }
});

test("installed Three renderer clears AR transparently and Studio opaquely without another renderer", () => {
  const clears = [];
  let blend = "alpha-blend",
    count = 0;
  const renderer = {
    getRenderTarget: () => null,
    outputColorSpace: "srgb",
    xr: { getEnvironmentBlendMode: () => blend },
    autoClear: true,
    clear: () => count++,
  };
  const noop = () => {},
    state = {
      buffers: {
        color: { setClear: (...args) => clears.push(args), setMask: noop },
        depth: { setTest: noop, setMask: noop },
      },
    };
  const background = WebGLBackground(renderer, {}, state, {}, true, true),
    scene = new Scene();
  background.render(scene);
  assert.equal(clears.at(-1)[3], 0);
  assert.equal(count, 1);
  blend = "opaque";
  scene.background = new Color("#808080");
  background.render(scene);
  assert.equal(clears.at(-1)[3], 1);
  blend = undefined;
  scene.background = null;
  background.render(scene);
  assert.equal(clears.at(-1)[3], 0);
  background.dispose();
});
