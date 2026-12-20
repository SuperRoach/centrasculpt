import assert from "node:assert/strict";
import test from "node:test";
import { Group, Ray, Vector3 } from "three";
import { housingRecipe } from "../scripts/fixtures/intelligent-enclosure.mjs";
import { createHeadlessEditor } from "../scripts/headless-enclosure.mjs";
import { saveSculptProject } from "../work/test-build/project.mjs";
import { identityTransform } from "../work/test-build/transform.mjs";
import { inspectionRay, VisualInspection } from "../work/test-build/visual-inspection.mjs";

function fixture(t) {
  const { layers, api } = createHeadlessEditor();
  const rig = new Group(),
    root = new Group();
  rig.position.set(5, 2, 3);
  rig.rotation.y = Math.PI / 5;
  rig.scale.setScalar(2);
  root.position.set(-0.25, -0.1, 0.5);
  root.rotation.x = -Math.PI / 6;
  root.scale.setScalar(0.75);
  rig.add(root);
  const events = { changes: 0, commits: 0 };
  let session;
  t.after(() => {
    session?.dispose();
    layers.dispose();
  });
  const open = () => {
    session = new VisualInspection(
      layers,
      root,
      () => events.changes++,
      () => events.commits++,
    );
    return session;
  };
  function world(pointMM) {
    root.updateWorldMatrix(true, false);
    const origin = new Vector3(...pointMM).divideScalar(
      layers.display.precision.millimetresPerUnit,
    );
    origin.z += 1;
    return new Ray(origin, new Vector3(0, 0, -1)).applyMatrix4(root.matrixWorld);
  }
  const snapshot = () =>
    saveSculptProject(
      layers.project,
      layers.display.snapshot(layers.project.id, layers.project.layerStack.layers),
    );
  const field = (id) => session.fields().find((f) => f.id === id);
  const enabled = (id) => session.controls().actions.some((a) => a.id === id && !a.disabled);
  const geometry = () => {
    const drawn = [];
    root.traverse((item) => {
      if (item.geometry) drawn.push(item);
    });
    return drawn;
  };
  return { layers, api, root, world, open, enabled, field, geometry, events, snapshot };
}

async function boxes(t) {
  const scene = fixture(t);
  scene.layers.display.precision.millimetresPerUnit = 200;
  const box = async (x) =>
    (
      await scene.layers.regeneratePrimitive(
        { kind: "box", width: 0.05, height: 0.03, depth: 0.01 },
        undefined,
        undefined,
        { ...identityTransform(), position: [x / 200, 0, 0] },
      )
    ).id;
  const id = await box(12),
    otherId = await box(23);
  const session = scene.open();
  session.set("id", id);
  return { ...scene, id, otherId, session };
}

test("camera and controller rays sample the same project-space probe and section under nested rig transforms", async (t) => {
  const { session, root, world, geometry, events, field, snapshot } = await boxes(t);
  const before = snapshot();
  assert.equal(session.mode, "probe");
  assert.deepEqual(geometry(), []);
  const ray = world([12, 0, 0]),
    original = ray.clone();
  const local = inspectionRay(ray, root, 200);
  assert.ok(local.origin.distanceTo(new Vector3(12, 0, 200)) < 1e-6);
  assert.ok(local.direction.distanceTo(new Vector3(0, 0, -1)) < 1e-6);
  await session.point(ray);
  assert.ok(ray.equals(original));
  assert.match(session.status, /Wall 2 mm/);
  assert.match(session.detail, /\(12, 0, 1\).*\(0, 0, 1\)/);
  assert.ok(geometry().length);
  session.set("mode", "section");
  session.set("axis", "z");
  session.set("position", "25");
  assert.equal(session.report, undefined);
  assert.deepEqual(geometry(), []);
  await session.activate("scan");
  assert.equal(session.report?.plane.axis, "z", session.status);
  assert.ok(Math.abs(session.report.plane.coordinateMM + 0.5) < 1e-6);
  const point = session.report.samples[0].pointMM;
  await session.point(world(point));
  assert.match(session.detail, /solid/);
  assert.ok(geometry().some((m) => m.geometry.type === "ConeGeometry"));
  await session.point(world([100, 100, 0]));
  assert.match(session.detail, /No nearby sample/);
  assert.ok(!geometry().some((m) => m.geometry.type === "ConeGeometry"));
  assert.ok(geometry().some((m) => m.isInstancedMesh));
  await session.activate("axis");
  assert.equal(field("axis").value, "x");
  assert.equal(session.report, undefined);
  assert.deepEqual(geometry(), []);
  root.scale.setScalar(0);
  assert.equal(inspectionRay(ray, root, 200), undefined);
  session.dispose();
  assert.equal(root.children.length, 0);
  assert.equal(events.commits, 0);
  assert.deepEqual(snapshot(), before);
});

test("wall and clearance scans require explicit actions and discard stale or invalid measurements", async (t) => {
  const { session, enabled, layers, otherId, geometry, world, events } = await boxes(t);
  session.set("mode", "thickness");
  session.set("wall", "2.05");
  assert.equal(session.report, undefined);
  await session.activate("scan");
  assert.equal(session.report?.thresholdMM, 2.05, session.status);
  assert.doesNotMatch(session.status, /overlap|collision/);
  assert.ok(session.report.belowCount > 0);
  session.set("wall", "");
  await session.activate("scan");
  assert.equal(session.report, undefined);
  assert.deepEqual(geometry(), []);
  session.set("mode", "clearance");
  session.set("otherId", "");
  assert.equal(enabled("scan"), false);
  session.set("otherId", otherId);
  session.set("gap", "1.5");
  assert.equal(enabled("scan"), true);
  assert.equal(session.report, undefined);
  await session.activate("scan");
  assert.ok(Math.abs(session.report?.minimumMM - 1) < 1e-5, session.status);
  assert.ok(session.report.belowCount > 0);
  layers.display.precision.millimetresPerUnit = 100;
  session.sync();
  assert.match(session.status, /changed/i);
  assert.equal(session.report, undefined);
  assert.deepEqual(geometry(), []);
  session.set("mode", "probe");
  await session.point(world([6, 0, 0]));
  assert.match(session.status, /Wall 1 mm/);
  assert.equal(events.commits, 0);
});

test("cancellation and closing discard pending work without changing the sculpture or publishing late results", async (t) => {
  const { session, layers, api, geometry, root, enabled, snapshot, events } = await boxes(t);
  const before = snapshot(),
    revision = api.revision,
    count = layers.undoCount;
  session.set("mode", "thickness");
  const pending = session.activate("scan");
  assert.equal(session.busy, true);
  assert.equal(enabled("cancel"), true);
  assert.equal(enabled("mode"), false);
  await session.activate("cancel");
  await pending;
  assert.equal(session.busy, false);
  assert.equal(session.report, undefined);
  assert.match(session.status, /cancel/i);
  assert.deepEqual(geometry(), []);
  const closing = session.activate("scan");
  session.dispose();
  const changes = events.changes;
  await closing;
  await session.activate("scan");
  assert.equal(session.busy, false);
  assert.equal(session.report, undefined);
  assert.equal(root.children.length, 0);
  assert.equal(events.changes, changes);
  assert.equal(events.commits, 0);
  assert.equal(api.revision, revision);
  assert.equal(layers.undoCount, count);
  assert.deepEqual(snapshot(), before);
});

async function housing(t, wallThicknessMm) {
  const scene = fixture(t);
  const { layers, api, open, field } = scene;
  layers.replaceComponentReferences([
    {
      id: "pcb",
      preset: "pi4",
      positionMm: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: 1,
      visible: true,
      opacity: 1,
    },
  ]);
  const recipe = housingRecipe("pcb");
  recipe.parameters.wallThicknessMm = wallThicknessMm;
  const built = await api.design(recipe, { expectedRevision: api.revision });
  assert.ok(built.ok, JSON.stringify(built.error));
  const { base, lid } = built.value.partIds;
  const session = open();
  session.set("mode", "issues");
  session.set("id", base);
  session.set("screw", "1.8");
  assert.equal(field("otherId").value, lid);
  assert.equal(field("componentId").value, "pcb");
  const features = () => api.enclosure.inspect(base, lid).features;
  return { ...scene, session, features, base, lid };
}

test("a ray-selected Pi 4 mounting issue needs a visible preview and one explicit approval, with exact Undo and Redo", async (t) => {
  const { session, api, layers, features, enabled, geometry, world, events, snapshot } =
    await housing(t, 2.2);
  const original = features(),
    before = snapshot(),
    revision = api.revision,
    count = layers.undoCount;
  assert.equal(enabled("apply"), false);
  await session.activate("scan");
  assert.equal(session.issue?.kind, "thin_wall", session.status);
  await session.activate("preview");
  assert.equal(session.staged, true, session.status);
  const post = api.objectMetadata(original[0].sourceIds[0]);
  await session.point(world(post.worldTransform.positionMM));
  assert.equal(session.staged, false);
  assert.equal(session.issue?.kind, "undersized_bore", session.status);
  assert.equal(session.issue.requiredMM, 2.2);
  assert.equal(enabled("preview"), true);
  await session.activate("preview");
  assert.equal(session.staged, true, session.status);
  assert.ok(geometry().some((m) => m.geometry.type === "CylinderGeometry"));
  assert.equal(enabled("apply"), true);
  assert.equal(enabled("scan"), false);
  await session.activate("dismiss");
  assert.equal(session.staged, false);
  assert.equal(enabled("apply"), false);
  assert.ok(!geometry().some((m) => m.geometry.type === "CylinderGeometry"));
  await session.activate("apply");
  assert.equal(api.revision, revision);
  assert.deepEqual(snapshot(), before);
  await session.activate("fix");
  await session.activate("preview");
  assert.equal(session.staged, true, session.status);
  assert.equal(events.commits, 0);
  assert.equal(layers.undoCount, count);
  // Poll at actual command boundaries instead of depending on timer scheduling.
  // The editor may contain intermediate sources that have yet to be verified.
  const runCommand = layers.withModellingLease.bind(layers);
  const protectedPreview = [];
  const polls = t.mock.method(layers, "withModellingLease", (owner, work) => {
    const result = runCommand(owner, work);
    if (layers.modellingBusy) {
      session.sync();
      protectedPreview.push(session.staged && session.busy);
    }
    return result;
  });
  await session.activate("apply");
  polls.mock.restore();
  assert.ok(protectedPreview.length > 1 && protectedPreview.every(Boolean));
  assert.equal(events.commits, 1, session.status);
  assert.equal(session.staged, false);
  assert.equal(enabled("undo"), true);
  assert.equal(layers.undoCount, count + 1);
  assert.deepEqual(geometry(), []);
  const applied = features();
  assert.equal(applied[0].definition.boreDiameterMm, 2.3);
  assert.deepEqual(applied[0].sourceIds, original[0].sourceIds);
  assert.deepEqual(applied[1], original[1]);
  await session.activate("undo");
  assert.equal(enabled("undo"), false);
  assert.equal(events.commits, 2);
  assert.equal(layers.undoCount, count);
  assert.deepEqual(features(), original);
  assert.ok(layers.undo(true));
  assert.deepEqual(features(), applied);
});

test("an intervening model revision prevents approval of a stale correction", async (t) => {
  const { session, layers, features, enabled, events, geometry, lid } = await housing(t, 3);
  const before = features();
  await session.activate("scan");
  await session.activate("preview");
  assert.equal(session.staged, true, session.status);
  layers.select(lid);
  const count = layers.undoCount;
  await session.activate("apply");
  assert.match(session.status, /changed/i);
  assert.equal(session.staged, false);
  assert.equal(enabled("apply"), false);
  assert.equal(enabled("undo"), false);
  assert.equal(events.commits, 0);
  assert.equal(layers.undoCount, count);
  assert.deepEqual(geometry(), []);
  assert.deepEqual(features(), before);
});
