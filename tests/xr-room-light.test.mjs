import assert from "node:assert/strict";
import test from "node:test";
import {
  DirectionalLight,
  HemisphereLight,
  PerspectiveCamera,
  Quaternion,
  Scene,
  SphericalHarmonics3,
  Vector3,
} from "three";
import { XRRoomLight } from "../work/test-build/xr-room-light.mjs";
import { XRSceneRig } from "../work/test-build/xr-scene.mjs";

function setup(t) {
  const scene = new Scene();
  const rig = new XRSceneRig(scene, new PerspectiveCamera());
  const key = new DirectionalLight(0xffffff, 3),
    sky = new HemisphereLight(0xeeeedd, 0x222222, 2);
  scene.add(key, sky);
  rig.enter([], "passthrough");
  const lighting = new XRRoomLight(rig);
  const probe = { probeSpace: {} };
  const session = {
    visibilityState: "visible",
    enabledFeatures: ["light-estimation"],
    requestLightProbe: async () => probe,
  };
  const orientation = new Quaternion();
  const estimate = {
    primaryLightDirection: new Vector3(0, 0, 1),
    primaryLightIntensity: new Vector3(2, 1, 0.5),
    sphericalHarmonicsCoefficients: Float32Array.from({ length: 27 }, (_, i) =>
      i < 3 ? 1 : Math.sin(i) * 0.08,
    ),
  };
  const reference = {};
  const frame = {
    session,
    getPose: (space, ref) =>
      space === probe.probeSpace && reference === ref ? { transform: { orientation } } : null,
    getLightEstimate: (p) => (p === probe ? estimate : null),
  };
  t.after(() => {
    lighting.stop();
    rig.exit();
    rig.dispose();
  });
  const room = () => scene.getObjectByName("AR room lighting");
  const update = (now, tracked = true) => lighting.update(frame, reference, tracked, now);
  return { scene, lighting, key, sky, frame, estimate, orientation, room, session, update };
}

test("room lighting starts only with a grant and a denied probe waits for a manual retry", async (t) => {
  const { lighting, session, update, room } = setup(t);
  let attempts = 0;
  const request = session.requestLightProbe;
  session.requestLightProbe = async () => {
    if (++attempts === 1) throw Error("denied");
    return request();
  };
  await lighting.start({ ...session, enabledFeatures: [] });
  await lighting.toggle();
  assert.equal(lighting.supported, false);
  assert.equal(attempts, 0);
  await lighting.start(session);
  update(100);
  update(105);
  assert.equal(attempts, 1);
  assert.equal(lighting.status, "Retry");
  assert.equal(lighting.enabled, false);
  lighting.render(() => assert.equal(room(), undefined));
  await lighting.toggle();
  assert.equal(lighting.status, "Waiting");
  update(110);
  assert.equal(lighting.status, "On");
  await lighting.toggle();
  update(120);
  assert.equal(lighting.status, "Off");
  assert.equal(attempts, 2);
  lighting.render(() => assert.equal(room(), undefined));
  lighting.stop();
  assert.equal(lighting.status, "Unavailable");
});

test("the sun and all nine diffuse terms rotate from probe space, then restore after draw throws", async (t) => {
  const { scene, lighting, session, estimate, orientation, room, key, sky, update } = setup(t);
  await lighting.start(session);
  orientation.setFromAxisAngle(new Vector3(1, 2, 3).normalize(), 1.3);
  const base = new SphericalHarmonics3().fromArray(estimate.sphericalHarmonicsCoefficients);
  update(0);
  assert.equal(lighting.status, "On");
  assert.throws(
    () =>
      lighting.render(() => {
        assert.ok(key.intensity < 3 && sky.intensity < 2 && scene.environmentIntensity < 1);
        const light = room().getObjectByProperty("isDirectionalLight", true);
        assert.ok(
          light.position.distanceTo(
            estimate.primaryLightDirection.clone().applyQuaternion(orientation),
          ) < 1e-6,
        );
        assert.deepEqual(light.color.toArray(), [1, 0.5, 0.25]);
        const ambient = room().getObjectByProperty("isLightProbe", true).sh;
        for (const n of [
          new Vector3(1, 0, 0),
          new Vector3(0, 0, 1),
          new Vector3(-1, 2, 3).normalize(),
        ]) {
          const expected = base.getIrradianceAt(n, new Vector3());
          const actual = ambient.getIrradianceAt(n.applyQuaternion(orientation), new Vector3());
          assert.ok(expected.distanceTo(actual) < 1e-5);
        }
        throw Error("draw interrupted");
      }),
    /draw interrupted/,
  );
  assert.equal(room(), undefined);
  assert.equal(scene.environmentIntensity, 1);
  assert.equal(key.intensity, 3);
  assert.equal(sky.intensity, 2);
});

test("extreme light values stay bounded and rapid colour and direction changes are smoothed", async (t) => {
  const { lighting, session, estimate, update, room } = setup(t);
  await lighting.start(session);
  estimate.primaryLightIntensity.set(1e8, 0, 0);
  estimate.sphericalHarmonicsCoefficients.fill(1e8);
  update(0);
  estimate.primaryLightIntensity.set(0, 0, 3);
  estimate.primaryLightDirection.set(0, 0, -1);
  update(30);
  lighting.render(() => {
    const key = room().getObjectByProperty("isDirectionalLight", true);
    assert.ok(key.intensity <= 3.5 && key.intensity > 0);
    assert.ok(key.color.r > key.color.b && key.color.b > 0);
    assert.ok(key.position.z > 0 && key.position.z < 1);
    assert.ok(room().getObjectByProperty("isLightProbe", true).sh.coefficients[0].x <= 2.41);
  });
});

test("bad data, lapsed readings and lost tracking restore the studio", async (t) => {
  const { lighting, session, estimate, update, frame, room } = setup(t);
  await lighting.start(session);
  update(0);
  estimate.primaryLightIntensity.x = NaN;
  update(120);
  assert.equal(lighting.status, "On");
  update(550);
  assert.equal(lighting.status, "Waiting");
  estimate.primaryLightIntensity.x = 1;
  estimate.sphericalHarmonicsCoefficients[10] = Infinity;
  update(600);
  assert.equal(lighting.status, "Waiting");
  estimate.sphericalHarmonicsCoefficients[10] = 0;
  update(620);
  assert.equal(lighting.status, "On");
  update(650, false);
  assert.equal(lighting.status, "Waiting");
  update(700);
  frame.getLightEstimate = () => {
    throw Error("session unavailable");
  };
  update(750);
  assert.equal(lighting.status, "Waiting");
  lighting.render(() => assert.equal(room(), undefined));
});

test("switching off cancels pending lighting for the session and the next session starts on", async (t) => {
  const { lighting, session, frame, update, room } = setup(t);
  const pending = Promise.withResolvers();
  frame.session = { ...session, requestLightProbe: () => pending.promise };
  const start = lighting.start(frame.session);
  assert.equal(lighting.status, "Waiting");
  assert.equal(lighting.enabled, true);
  lighting.render(() => assert.equal(room(), undefined));
  await lighting.toggle();
  pending.resolve(await session.requestLightProbe());
  await start;
  update(0);
  assert.equal(lighting.status, "Off");
  lighting.render(() => assert.equal(room(), undefined));
  lighting.stop();
  frame.session = session;
  await lighting.start(session);
  update(0);
  assert.equal(lighting.status, "On");
});

test("a late probe from a previous session cannot replace the current automatic probe", async (t) => {
  const { lighting, session, update } = setup(t);
  const pending = Promise.withResolvers();
  const start = lighting.start({ ...session, requestLightProbe: () => pending.promise });
  lighting.stop();
  await lighting.start(session);
  pending.resolve({ probeSpace: {} });
  await start;
  update(0);
  assert.equal(lighting.status, "On");
});
