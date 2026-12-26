import assert from "node:assert/strict";
import test from "node:test";
import {
  BoxGeometry,
  DirectionalLight,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  SphereGeometry,
  Vector3,
} from "three";
import { CameraLighting } from "../work/test-build/camera-lighting.mjs";
import { LightRig } from "../work/test-build/light-rig.mjs";
import { defaultLighting } from "../work/test-build/lighting.mjs";
import { XRSceneRig } from "../work/test-build/xr-scene.mjs";

function fixture(t, geometry = new BoxGeometry(1, 1, 1)) {
  const scene = new Scene();
  scene.environmentIntensity = 0.7;
  const rig = new XRSceneRig(scene, new PerspectiveCamera(50, 390 / 844, 0.01, 100));
  const clay = new Mesh(geometry, new MeshStandardMaterial());
  rig.sculptureRoot.add(clay);
  const left = new DirectionalLight("#fff4df", 3.4);
  const right = new DirectionalLight("#d6eaff", 1.4);
  const sky = new HemisphereLight("#ffffff", "#687267", 2.7);
  left.position.set(-3, 5, 4);
  right.position.set(4, 1, -2);
  scene.add(left, right, sky);
  const settings = defaultLighting();
  const studio = new LightRig(() => settings, rig.workspaceRoot, left, right, sky);
  rig.enter([], "passthrough");
  const effects = new CameraLighting(rig);
  const shadow = () => scene.getObjectByName("Camera contact shadow");
  const snapshot = () => ({
    settings: structuredClone(settings),
    environment: scene.environmentIntensity,
    skyGround: sky.groundColor.toArray(),
    lights: [sky, ...studio.lights].map((light) => ({
      intensity: light.intensity,
      color: light.color.toArray(),
      position: light.position.toArray(),
      parent: light.parent.uuid,
      casts: light.castShadow,
    })),
  });
  t.after(() => {
    effects.dispose();
    rig.exit();
    studio.dispose();
    rig.dispose();
    clay.material.dispose();
    geometry.dispose();
  });
  return { effects, shadow, rig, clay, scene, settings, studio, left, right, sky, snapshot };
}

function frame(left, right = left) {
  return { width: 2, height: 1, data: new Uint8ClampedArray([...left, 255, ...right, 255]) };
}

test("camera lighting is opt-in, stable on a frozen image and restores a custom studio", (t) => {
  const { effects, shadow, settings, studio, sky, scene, snapshot } = fixture(t);
  settings.enabled = true;
  studio.sync();
  const original = snapshot();
  const warm = frame([245, 181, 115]);
  assert.equal(effects.shadows, false);
  assert.equal(effects.lighting, false);
  effects.sample(warm, 0);
  effects.render(() => assert.deepEqual(snapshot(), original));
  effects.lighting = true;
  effects.render(() => assert.deepEqual(snapshot(), original));
  effects.sample(warm, 20);
  warm.data.fill(0);
  let first;
  for (let i = 0; i < 3; i++) {
    effects.render(() => {
      assert.equal(shadow(), undefined);
      assert.ok(sky.color.r > sky.color.b);
      assert.ok(sky.groundColor.r > original.skyGround[0]);
      assert.ok(scene.environmentIntensity > original.environment);
      assert.deepEqual(settings, original.settings);
      first ??= snapshot();
      assert.deepEqual(snapshot(), first);
    });
    assert.deepEqual(snapshot(), original);
  }
  effects.lighting = false;
  effects.render(() => assert.deepEqual(snapshot(), original));
});

test("exposure eases between frames, rejects empty samples and resets on recenter", (t) => {
  const { effects, sky, scene, snapshot } = fixture(t);
  const original = snapshot();
  effects.lighting = true;
  const exposure = () => {
    let value;
    effects.render(() => {
      value = scene.environmentIntensity / original.environment;
    });
    return value;
  };
  effects.sample(frame([0, 0, 0]), 0);
  const dark = exposure();
  assert.ok(dark > 0 && dark < 1);
  effects.sample(frame([255, 255, 255]), 50);
  const eased = exposure();
  assert.ok(eased > dark && eased < 1);
  effects.sample(frame([0, 0, 0]), 49);
  effects.sample({ width: 8, height: 4, data: new Uint8ClampedArray(0) }, 100);
  assert.equal(exposure(), eased);
  effects.sample(frame([255, 255, 255]), 3000);
  assert.ok(exposure() > 1);
  effects.reset();
  assert.equal(effects.lighting, true);
  assert.equal(exposure(), 1);
  effects.sample(frame([0, 0, 255]), 0);
  effects.render(() => assert.ok(sky.color.b > sky.color.r && sky.color.r > 0.5));
  assert.deepEqual(snapshot(), original);
});

test("illumination favours the brighter side and skips invisible lights", (t) => {
  const { effects, left, right, sky, snapshot } = fixture(t);
  const original = snapshot();
  effects.lighting = true;
  effects.sample(frame([5, 5, 5], [255, 255, 255]), 100);
  sky.visible = false;
  effects.render(() => {
    assert.ok(left.intensity < original.lights[1].intensity);
    assert.ok(right.intensity > original.lights[2].intensity);
    assert.equal(sky.intensity, original.lights[0].intensity);
  });
  effects.reset();
  effects.sample(frame([255, 255, 255], [5, 5, 5]), 200);
  effects.render(() => {
    assert.ok(left.intensity > original.lights[1].intensity);
    assert.ok(right.intensity < original.lights[2].intensity);
  });
  assert.deepEqual(snapshot(), original);
});

test("shadow follows the underside of tilted clay and scales with the visible footprint", (t) => {
  const { rig, clay, effects, snapshot, shadow } = fixture(t, new SphereGeometry(0.5, 40, 24));
  const original = snapshot();
  const outside = clay.clone();
  outside.position.x = 20;
  outside.visible = false;
  rig.sculptureRoot.add(outside);
  rig.workspaceRoot.rotation.set(0.38, 0.25, -0.53);
  effects.shadows = true;
  let initial;
  effects.render(() => {
    assert.deepEqual(snapshot(), original);
    const plane = shadow();
    assert.ok(plane?.material.transparent);
    assert.equal(plane.material.depthWrite, false);
    assert.equal(plane.material.depthTest, true);
    assert.ok(plane.parent === rig.trackingOrigin);
    assert.ok(Math.abs(plane.position.x) < 0.01);
    assert.ok(plane.scale.x < 2);
    initial = plane.scale.x;
    // The lowest actual vertex touches the shader plane even though the
    // bounding box corners would place the shadow far below the sphere.
    const points = clay.geometry.attributes.position;
    let nearest = Infinity;
    const point = new Vector3();
    for (let i = 0; i < points.count; i++) {
      point.fromBufferAttribute(points, i).applyMatrix4(clay.matrixWorld);
      nearest = Math.min(nearest, plane.worldToLocal(point).z);
    }
    assert.ok(Math.abs(nearest) < 1e-6);
  });
  assert.equal(shadow(), undefined);
  rig.workspaceRoot.scale.multiplyScalar(0.5);
  rig.workspaceRoot.position.x += 0.14;
  effects.render(() => {
    assert.ok(Math.abs(shadow().scale.x - initial / 2) < 1e-6);
    assert.ok(Math.abs(shadow().position.x - 0.14) < 0.01);
  });
  clay.material.visible = false;
  effects.render(() => assert.equal(shadow(), undefined));
  clay.material.visible = true;
  rig.workspaceRoot.visible = false;
  effects.render(() => assert.equal(shadow(), undefined));
  rig.workspaceRoot.visible = true;
  effects.shadows = false;
  effects.render(() => assert.equal(shadow(), undefined));
});

test("marker shadows stay on the printed sheet while clay moves and the camera tilts", (t) => {
  const { effects, rig, shadow } = fixture(t);
  effects.shadows = true;
  effects.marker = true;
  rig.workspaceRoot.scale.setScalar(0.1);
  rig.workspaceRoot.position.set(0.04, -0.02, -0.95);
  rig.workspaceRoot.rotation.y = 0.3;
  effects.render(() => {
    assert.ok(shadow().position.distanceTo(rig.workspaceRoot.position) < 1e-6);
    assert.equal(shadow().material.uniforms.strength.value, 1);
    assert.equal(shadow().rotation.x, 0);
  });
  rig.camera.position.set(0.4, 0.15, -0.2);
  rig.camera.lookAt(0, 0, -0.95);
  rig.workspaceRoot.position.set(-0.06, 0.08, -0.85);
  effects.render(() => {
    assert.ok(shadow().position.distanceTo(new Vector3(-0.06, 0.08, -0.95)) < 1e-6);
    assert.ok(shadow().material.uniforms.strength.value < 1);
    assert.ok(shadow().material.uniforms.marker.value);
  });
  effects.marker = false;
  effects.render(() => {
    assert.notEqual(shadow().rotation.x, 0);
    assert.equal(shadow().material.uniforms.strength.value, 1);
    assert.equal(shadow().material.uniforms.marker.value, false);
  });
});

test("failed draws restore all shared state and disposal releases the shadow exactly once", (t) => {
  const { effects, shadow, snapshot, rig } = fixture(t);
  const original = snapshot();
  const children = [...rig.trackingOrigin.children];
  effects.lighting = effects.shadows = true;
  effects.sample(frame([135, 12, 10]), 0);
  let released = 0;
  assert.throws(
    () =>
      effects.render(() => {
        assert.notDeepEqual(snapshot(), original);
        for (const resource of [shadow().material, shadow().geometry])
          resource.addEventListener("dispose", () => released++);
        throw new Error("Draw failed");
      }),
    /Draw failed/,
  );
  assert.deepEqual(snapshot(), original);
  assert.deepEqual(rig.trackingOrigin.children, children);
  effects.dispose();
  effects.dispose();
  assert.equal(released, 2);
  effects.sample(frame([250, 255, 255]), 80);
  effects.render(() => {
    assert.equal(shadow(), undefined);
    assert.deepEqual(snapshot(), original);
  });
});
