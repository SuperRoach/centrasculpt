import assert from "node:assert/strict";
import test from "node:test";
import { Box3, Color, GreaterDepth, Group, Matrix4, Mesh, Raycaster, Vector3 } from "three";
import { housingRecipe } from "../scripts/fixtures/intelligent-enclosure.mjs";
import { createHeadlessEditor } from "../scripts/headless-enclosure.mjs";
import {
  boardGhost,
  InspectionOverlay,
  inspectionColours,
} from "../work/test-build/inspection-overlay.mjs";

function drawings(root) {
  const result = [];
  root.traverse((object) => {
    if (object.isMesh || object.isLineSegments) result.push(object);
  });
  return result;
}

function near(vector, expected) {
  assert.ok(
    vector.distanceTo(new Vector3(...expected)) < 1e-6,
    `${vector.toArray()} vs ${expected}`,
  );
}

function watchDisposal(root) {
  const resources = drawings(root).flatMap((item) => [
    item.geometry,
    item.material,
    ...(item.isInstancedMesh ? [item] : []),
  ]);
  let released = 0;
  for (const resource of resources) resource.addEventListener("dispose", () => released++);
  return () => assert.equal(released, resources.length);
}

test("instanced surface samples use project millimetres, warn through geometry and release GPU resources", () => {
  const rig = new Group();
  rig.position.set(2, 3, 4);
  rig.scale.setScalar(2);
  rig.rotation.y = Math.PI / 2;
  const committed = new Mesh();
  rig.add(committed);
  const overlay = new InspectionOverlay(rig, 200);
  const samples = Array.from({ length: 1280 }, (_, i) => ({
    pointMM: [100, 0, i],
    normal: [1, 0, 0],
    status: ["ok", "below", "unknown", "collision"][i % 4],
  }));
  overlay.samples({ samples, spacingMM: 2 });
  rig.updateMatrixWorld();
  const items = drawings(overlay.group);
  assert.equal(items.length, 2);
  const map = items.find((m) => m.material.depthTest && m.material.depthFunc !== GreaterDepth);
  const hidden = items.find((m) => m.material.depthFunc === GreaterDepth);
  assert.equal(map.count, 1280);
  assert.equal(hidden.count, 640);
  assert.ok(hidden.material.opacity < map.material.opacity);
  assert.ok(items.every((m) => m.isInstancedMesh && !m.material.depthWrite));
  const matrix = new Matrix4();
  map.getMatrixAt(0, matrix);
  near(new Vector3(0, 0, 1).transformDirection(matrix), [1, 0, 0]);
  near(new Vector3().setFromMatrixPosition(matrix).applyMatrix4(map.matrixWorld), [2, 3, 3]);
  for (let i = 0; i < 4; i++) {
    const color = new Color();
    map.getColorAt(i, color);
    assert.equal(color.getHex(), inspectionColours[samples[i].status]);
  }
  const check = watchDisposal(overlay.group);
  overlay.samples({ samples: [], spacingMM: 2 });
  assert.deepEqual(drawings(overlay.group), []);
  overlay.dispose();
  check();
  assert.deepEqual(rig.children, [committed]);
  committed.geometry.dispose();
  committed.material.dispose();
});

test("sections place occupied cells and a frame on the requested plane, including an empty slice", () => {
  const overlay = new InspectionOverlay(new Group(), 100);
  const boundsMM = { min: [-10, -20, -30], max: [40, 30, 50] };
  for (const [i, axis] of ["x", "y", "z"].entries()) {
    const normal = [0, 0, 0];
    normal[i] = 1;
    const plane = { axis, coordinateMM: 7 };
    const report = {
      boundsMM,
      plane,
      spacingMM: 1.5,
      samples: [{ status: "other", pointMM: [7, 7, 7], normal }],
    };
    overlay.samples(report);
    overlay.group.updateMatrixWorld();
    const objects = drawings(overlay.group);
    const cells = objects.find((item) => item.isInstancedMesh);
    assert.equal(cells.material.depthTest, false);
    const matrix = new Matrix4();
    cells.getMatrixAt(0, matrix);
    near(new Vector3(0, 0, 1).transformDirection(matrix), normal);
    near(new Vector3().setFromMatrixPosition(matrix), [7, 7, 7]);
    const rim = objects.find((item) => item.isLineSegments);
    const bounds = new Box3().setFromObject(rim);
    for (const side of ["min", "max"]) {
      const expected = [...boundsMM[side]];
      expected[i] = 7;
      near(
        bounds[side],
        expected.map((n) => n / 100),
      );
    }
    overlay.samples({ ...report, samples: [] });
    assert.equal(drawings(overlay.group).length, 1);
  }
  overlay.dispose();
});

test("point probes and chosen sample witnesses share an oriented normal and measured segment", () => {
  const overlay = new InspectionOverlay(new Group(), 100);
  const pointMM = [1, 2, 3],
    oppositeMM = [-2, 2, -1],
    normal = [0, 0, 1];
  const report = { samples: [{ pointMM, oppositeMM, normal, status: "below" }], spacingMM: 1 };
  overlay.samples(report);
  overlay.selectSample(report, 0);
  const objects = drawings(overlay.group);
  const segment = objects.find(
    (m) =>
      m.geometry.type === "CylinderGeometry" &&
      m.material.color.getHex() === inspectionColours.below,
  );
  near(segment.position, [-0.5, 2, 1]);
  assert.equal(segment.geometry.parameters.height, 5);
  near(new Vector3(0, 1, 0).applyQuaternion(segment.quaternion), [-0.6, 0, -0.8]);
  const arrow = objects.find((m) => m.geometry.type === "ConeGeometry");
  near(new Vector3(0, 1, 0).applyQuaternion(arrow.quaternion), normal);
  assert.equal(
    objects.filter((m) => !m.isInstancedMesh && m.geometry.type === "SphereGeometry").length,
    2,
  );
  overlay.selectSample(report, -1);
  assert.ok(drawings(overlay.group).every((m) => m.isInstancedMesh));
  overlay.probe({ pointMM, normal, oppositePointMM: null, effectiveResolutionMM: 2 });
  const probe = drawings(overlay.group);
  assert.equal(probe.length, 3);
  assert.ok(probe.every((m) => !m.isInstancedMesh && !m.material.depthWrite));
  const check = watchDisposal(overlay.group);
  overlay.dispose();
  check();
});

test("inspection-only ray picks preserve sparse issue indices and clear independently", () => {
  const rig = new Group();
  const overlay = new InspectionOverlay(rig, 100);
  overlay.issues([[0, 0, -30], undefined, [0, 0, -10], [0, 0, 10]], 2);
  rig.updateMatrixWorld();
  assert.equal(overlay.pick([0, 0, 0], [0, 0, -8]), 2);
  assert.equal(overlay.pick([0, 0, 0], [0, 0, 2]), 3);
  assert.equal(overlay.pick([0, 0, -20], [0, 0, -1]), 0);
  assert.equal(overlay.pick([0, 0, -40], [0, 0, -1]), null);
  assert.equal(overlay.pick([0, 0, 0], [0, 0, 0]), null);
  const halo = drawings(rig).find((item) => item.material.color.getHex() === 0xffffff);
  near(halo.position, [0, 0, -10]);
  assert.deepEqual(new Raycaster(new Vector3(), new Vector3(0, 0, -1)).intersectObject(rig), []);
  const check = watchDisposal(overlay.group);
  overlay.clear();
  check();
  assert.equal(overlay.pick([0, 0, 0], [0, 0, -1]), null);
  overlay.dispose();
});

test("a board-only correction uses the snapped, rotated substrate and host transform without retaining the draft", () => {
  const host = {
    id: "base",
    transform: { position: [1, 0, 0], rotation: [0, Math.PI / 2, 0], scale: [1, 1, 2] },
    assemblyPart: {
      enclosure: { role: "base", parameters: { floorThicknessMm: 2, innerHeightMm: 22 } },
    },
  };
  const board = {
    id: "pcb",
    preset: "pi4",
    hostId: "base",
    positionMm: [3, 99, 5],
    rotation: [0, 90, 0],
    scale: 1,
    gapMm: 4,
    dimensions: [60, 2, 40],
  };
  const editor = {
    display: { components: [board], precision: { millimetresPerUnit: 150 } },
    project: { layerStack: { layers: [host] } },
  };
  const before = boardGhost(editor, "pcb");
  near(new Vector3().setFromMatrixPosition(before.worldMM), [160, -5, -3]);
  near(new Vector3(1, 0, 0).applyMatrix4(before.worldMM), [158, -5, -3]);
  board.positionMm[0] += 2;
  const after = boardGhost(editor, "pcb");
  const overlay = new InspectionOverlay(new Group(), 150);
  const preview = { objects: [], changes: { modified: [], created: [], deleted: [] } };
  assert.equal(overlay.ghost(preview, [], before, before), 0);
  assert.equal(overlay.ghost(preview, [], before, after), 1);
  const shapes = drawings(overlay.group).filter((m) => m.isMesh);
  assert.equal(shapes.length, 2);
  assert.ok(shapes.some((m) => m.matrix.equals(before.worldMM) && !m.material.visible));
  assert.ok(shapes.some((m) => m.matrix.equals(after.worldMM) && m.material.visible));
  const check = watchDisposal(overlay.group);
  overlay.clearGhost();
  check();
  assert.deepEqual(drawings(overlay.group), []);
  overlay.dispose();
});

test("rounded enclosure walls keep full millimetre dimensions at non-default project scale", () => {
  const overlay = new InspectionOverlay(new Group(), 250);
  const wall = (width) => ({
    id: "wall",
    primitive: { kind: "box", width, height: 32, depth: 70, cornerRadius: 4 },
    worldTransform: {
      positionMM: [10, 20, 30],
      rotationRadians: [0, Math.PI / 2, 0],
      scale: [1, 2, 1],
    },
  });
  const preview = {
    objects: [wall(106)],
    changes: { modified: ["wall"], created: [], deleted: [] },
  };
  assert.equal(overlay.ghost(preview, [wall(104)]), 1);
  overlay.group.updateMatrixWorld();
  const walls = drawings(overlay.group).filter((item) => item.isMesh);
  assert.equal(walls.length, 2);
  for (const item of walls) {
    const bounds = new Box3().setFromObject(item);
    near(bounds.getCenter(new Vector3()), [10 / 250, 20 / 250, 30 / 250]);
    near(bounds.getSize(new Vector3()), [
      70 / 250,
      64 / 250,
      (item.material.visible ? 106 : 104) / 250,
    ]);
  }
  overlay.dispose();
});

test("USB enclosure dry run overlays just the four proposed bores, leaving saved sources and history intact", async (t) => {
  const { layers, api } = createHeadlessEditor();
  t.after(() => layers.dispose());
  layers.replaceComponentReferences([
    {
      id: "pcb",
      preset: "pi4",
      visible: true,
      scale: 1,
      opacity: 1,
      positionMm: [0, 0, 0],
      rotation: [0, 0, 0],
    },
  ]);
  const value = (result) => {
    assert.ok(result.ok, JSON.stringify(result.error));
    return result.value;
  };
  const built = value(await api.design(housingRecipe("pcb"), { expectedRevision: api.revision }));
  const { base: baseId, lid: lidId } = built.partIds;
  const options = { expectedRevision: api.revision };
  const input = {
    baseId,
    lidId,
    componentId: "pcb",
    featureId: "usb3",
    screwDiameterMM: 1.8,
    clearanceMM: 0.2,
    minPostWallMM: 1.5,
    minWallMM: 2.5,
  };
  const before = layers.project.layerStack.layers.map((l) => api.objectMetadata(l.id));
  const undoCount = layers.undoCount;
  const { candidates } = value(await api.suggestCorrections(input, options));
  const preview = value(await api.previewCorrection(candidates[0].recipe, options));
  const overlay = new InspectionOverlay(new Group(), layers.display.precision.millimetresPerUnit);
  overlay.issues([[1, 2, 3]], 0);
  assert.equal(overlay.ghost(preview, before), 4);
  const bores = drawings(overlay.group).filter((m) => m.geometry.type === "CylinderGeometry");
  assert.equal(bores.length, 8);
  for (const item of bores) {
    item.geometry.computeBoundingBox();
    const diameter = item.geometry.boundingBox.getSize(new Vector3()).x;
    assert.ok(Math.abs(diameter - (item.material.visible ? 2.2 : 2)) < 1e-6);
    assert.equal(item.material.depthWrite, false);
    const source = before.find(
      (o) =>
        o.primitive?.kind === "cylinder" &&
        o.primitive.diameter === 2 &&
        new Vector3(...o.worldTransform.positionMM).distanceTo(
          new Vector3().setFromMatrixPosition(item.matrix),
        ) < 1e-6,
    );
    assert.ok(source);
  }
  overlay.clearGhost();
  assert.equal(overlay.pick([1, 2, 20], [0, 0, -1]), 0);
  overlay.dispose();
  assert.deepEqual(
    layers.project.layerStack.layers.map((l) => api.objectMetadata(l.id)),
    before,
  );
  assert.equal(api.revision, options.expectedRevision);
  assert.equal(layers.undoCount, undoCount);
});
