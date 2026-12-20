import {
  BoxGeometry,
  type BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  EdgesGeometry,
  Euler,
  GreaterDepth,
  Group,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Quaternion,
  Ray,
  Sphere,
  SphereGeometry,
  Vector3,
} from "three";
import { componentDimensions } from "./component-references";
import { componentPositionMm, componentRotation } from "./component-view";
import type { CorrectionResult } from "./design-corrections";
import { ghost as sourceGhost } from "./enclosure-preview";
import type { IndependentLayers } from "./independent-layers";
import type { InspectionReport } from "./inspection-samples";
import { convertSource, type ObjectMetadata } from "./modelling-api";
import { primitiveGeometry } from "./parametric-primitive";
import type { SpatialSurfaceReport } from "./spatial-analysis";
import { transformMatrix, type Vec3 } from "./transform";

export const inspectionColours = {
  ok: 0x2cceae,
  below: 0xffad38,
  collision: 0xff4052,
  unknown: 0x94a3b8,
  solid: 0x51c9e8,
  other: 0xae92ff,
};

export type BoardGhost = { dimensionsMM: Vec3; worldMM: Matrix4 };

/** Copy the PCB substrate pose while the isolated draft still exists. The
 * component origin is on its underside, not the centre of the substrate. */
export function boardGhost(editor: IndependentLayers, componentId: string): BoardGhost | undefined {
  const board = editor.display.components.find((c) => c.id === componentId);
  if (!board) return;
  const host = editor.project.layerStack.layers.find(
    (l) => l.id === board.hostId && l.assemblyPart?.enclosure,
  );
  if (board.hostId && !host) return;
  const dimensionsMM: Vec3 = [...componentDimensions(board)];
  const worldMM = new Matrix4()
    .compose(
      host ? componentPositionMm(board, host) : new Vector3(...board.positionMm),
      componentRotation(board),
      new Vector3().setScalar(board.scale),
    )
    .multiply(new Matrix4().makeTranslation(0, dimensionsMM[1] / 2, 0));
  if (host) {
    const parent = transformMatrix(host.transform);
    parent.setPosition(
      new Vector3(...host.transform.position).multiplyScalar(
        editor.display.precision.millimetresPerUnit,
      ),
    );
    worldMM.premultiply(parent);
  }
  return { dimensionsMM, worldMM };
}

const noPick = () => {};
const issueRadius = 1.6;
const zAxis = new Vector3(0, 0, 1);
const yAxis = new Vector3(0, 1, 0);

function reset(group: Group) {
  group.traverse((item) => {
    if (item instanceof InstancedMesh) item.dispose();
    if (item instanceof Mesh || item instanceof LineSegments) {
      item.geometry.dispose();
      item.material.dispose();
    }
  });
  group.clear();
}

function marker(
  group: Group,
  geometry: BufferGeometry,
  position: Vector3,
  color: number,
  order = 0,
) {
  const mesh = new Mesh(
    geometry,
    new MeshBasicMaterial({
      color,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      toneMapped: false,
    }),
  );
  mesh.position.copy(position);
  mesh.renderOrder = order;
  mesh.raycast = noPick;
  group.add(mesh);
  return mesh;
}

/** All drawing is in project millimetres. Only pick() accepts inspection
 * hits, so neither a sculpting ray nor a scene selection can hit this UI. */
export class InspectionOverlay {
  readonly group = new Group();
  private readonly map = new Group();
  private readonly witness = new Group();
  private readonly pins = new Group();
  private readonly ghosts = new Group();
  private targets: { index: number; sphere: Sphere }[] = [];

  constructor(
    parent: Group,
    private readonly mmPerUnit: number,
  ) {
    this.group.name = "Visual inspection";
    this.group.scale.setScalar(1 / mmPerUnit);
    this.group.add(this.map, this.ghosts, this.witness, this.pins);
    this.group.children.forEach((part, i) => {
      part.renderOrder = 20 + i;
    });
    parent.add(this.group);
  }

  samples(report: InspectionReport) {
    reset(this.map);
    reset(this.witness);
    const { plane, samples, spacingMM } = report;
    if (plane) {
      const { min, max } = report.boundsMM;
      const u = plane.axis === "x" ? 2 : 0,
        v = plane.axis === "y" ? 2 : 1;
      const outline = new PlaneGeometry(max[u] - min[u], max[v] - min[v]);
      const rim = new LineSegments(
        new EdgesGeometry(outline),
        new LineBasicMaterial({
          color: inspectionColours.solid,
          transparent: true,
          depthTest: false,
          depthWrite: false,
          toneMapped: false,
        }),
      );
      outline.dispose();
      rim.raycast = noPick;
      rim.position.fromArray(min).lerp(new Vector3(...max), 0.5);
      rim.position[plane.axis] = plane.coordinateMM;
      const normal = new Vector3();
      normal[plane.axis] = 1;
      rim.quaternion.setFromUnitVectors(zAxis, normal);
      this.map.add(rim);
    }

    // Constant draw count for the full sample budget, including in stereo.
    // Only warnings show through solid geometry, at reduced intensity.
    const draw = (points: typeof samples, occluded: boolean) => {
      if (!points.length) return;
      const material = new MeshBasicMaterial({
        transparent: true,
        depthWrite: false,
        depthTest: !plane,
        toneMapped: false,
        opacity: occluded ? 0.38 : plane ? 0.77 : 0.94,
      });
      if (plane) material.side = DoubleSide;
      if (occluded) material.depthFunc = GreaterDepth;
      const radius = spacingMM * 0.46;
      const markers = new InstancedMesh(
        plane
          ? new PlaneGeometry(spacingMM, spacingMM)
          : new SphereGeometry(radius, 8, 6).scale(1, 1, 0.2),
        material,
        points.length,
      );
      markers.raycast = noPick;
      const transform = new Matrix4(),
        orientation = new Quaternion(),
        normal = new Vector3(),
        color = new Color();
      points.forEach((sample, i) => {
        normal.fromArray(sample.normal).normalize();
        orientation.setFromUnitVectors(zAxis, normal);
        transform.makeRotationFromQuaternion(orientation).setPosition(...sample.pointMM);
        markers.setMatrixAt(i, transform);
        markers.setColorAt(i, color.setHex(inspectionColours[sample.status]));
      });
      this.map.add(markers);
    };
    draw(samples, false);
    if (!plane)
      draw(
        samples.filter((s) => s.status === "collision" || s.status === "below"),
        true,
      );
  }

  probe(report: SpatialSurfaceReport) {
    reset(this.map);
    this.measure(
      report.pointMM,
      report.normal,
      report.oppositePointMM,
      report.effectiveResolutionMM,
    );
  }

  selectSample(report: InspectionReport, index: number) {
    const sample = report.samples[index];
    if (!sample) return reset(this.witness);
    this.measure(sample.pointMM, sample.normal, sample.oppositeMM, report.spacingMM);
  }

  private measure(point: Vec3, normal: Vec3, opposite: Vec3 | null | undefined, spacing: number) {
    reset(this.witness);
    const origin = new Vector3(...point);
    const size = Math.min(1.1, Math.max(0.45, spacing * 0.45));
    const line = (end: Vector3, color: number) => {
      const direction = end.clone().sub(origin);
      if (!direction.lengthSq()) return;
      const rod = new CylinderGeometry(size * 0.23, size * 0.23, direction.length(), 8);
      marker(this.witness, rod, origin.clone().lerp(end, 0.5), color).quaternion.setFromUnitVectors(
        yAxis,
        direction.normalize(),
      );
    };
    if (opposite) {
      const end = new Vector3(...opposite);
      line(end, inspectionColours.below);
      marker(this.witness, new SphereGeometry(size), end, inspectionColours.below, 1);
    }
    const axis = new Vector3(...normal).normalize();
    if (axis.lengthSq()) {
      const tip = origin.clone().addScaledVector(axis, size * 6);
      line(tip, inspectionColours.solid);
      marker(
        this.witness,
        new ConeGeometry(size, size * 2, 12),
        tip,
        inspectionColours.solid,
        1,
      ).quaternion.setFromUnitVectors(yAxis, axis);
    }
    marker(this.witness, new SphereGeometry(size), origin, 0xffffff, 2);
  }

  issues(points: readonly (Vec3 | undefined)[], selected: number) {
    reset(this.pins);
    this.targets = [];
    points.forEach((point, index) => {
      if (!point) return;
      const center = new Vector3(...point);
      const radius = issueRadius * (index === selected ? 1.5 : 1);
      this.targets.push({ index, sphere: new Sphere(center, radius) });
      if (index === selected)
        marker(this.pins, new SphereGeometry(radius, 16, 12), center, 0xffffff, 1);
      marker(
        this.pins,
        new SphereGeometry(issueRadius, 16, 12),
        center,
        inspectionColours.collision,
        index === selected ? 2 : 0,
      );
    });
  }

  pick(originMM: Vec3, direction: Vec3): number | null {
    const ray = new Ray(new Vector3(...originMM), new Vector3(...direction).normalize());
    if (!ray.direction.lengthSq()) return null;
    const hit = new Vector3();
    let distance = Infinity,
      selected: number | null = null;
    for (const { sphere, index } of this.targets) {
      if (!ray.intersectSphere(sphere, hit)) continue;
      const candidate = hit.distanceToSquared(ray.origin);
      if (candidate < distance) {
        distance = candidate;
        selected = index;
      }
    }
    return selected;
  }

  ghost(
    preview: CorrectionResult,
    before: readonly ObjectMetadata[],
    boardBefore?: BoardGhost,
    boardAfter?: BoardGhost,
  ) {
    this.clearGhost();
    const show = (geometry: BufferGeometry, pose: Matrix4, prior: boolean, radius = 0) => {
      const shape = sourceGhost(
        geometry,
        prior ? inspectionColours.below : inspectionColours.solid,
        radius,
      );
      shape.matrixAutoUpdate = false;
      shape.matrix.copy(pose);
      // Prior outline and proposed fill remain visible inside a closed lid.
      shape.material.visible = !prior;
      shape.material.opacity = 0.2;
      shape.material.depthTest = false;
      const lines = shape.children[0] as LineSegments<EdgesGeometry, LineBasicMaterial>;
      lines.material.depthTest = false;
      lines.material.toneMapped = false;
      lines.renderOrder = prior ? 11 : 12;
      this.ghosts.add(shape);
    };
    const source = (object: ObjectMetadata, prior: boolean) => {
      if (!object.primitive) return;
      const { positionMM, rotationRadians, scale } = object.worldTransform;
      const pose = new Matrix4().compose(
        new Vector3().fromArray(positionMM),
        new Quaternion().setFromEuler(new Euler(...rotationRadians)),
        new Vector3().fromArray(scale),
      );
      // The primitive engine validates source dimensions in model units.
      // Scale vertices back to mm before drawing them alongside witnesses.
      const mm = this.mmPerUnit;
      const local = convertSource(object.primitive, 1 / mm);
      show(
        primitiveGeometry(local, 32).scale(mm, mm, mm),
        pose,
        prior,
        object.primitive.kind === "box" ? object.primitive.cornerRadius : 0,
      );
    };
    const { created, modified, deleted } = preview.changes;
    let changes = 0;
    for (const id of [...created, ...modified, ...deleted]) {
      const old = before.find((o) => o.id === id);
      const next = preview.objects.find((o) => o.id === id);
      if (!old?.primitive && !next?.primitive) continue;
      if (
        old &&
        next &&
        JSON.stringify(old.primitive) === JSON.stringify(next.primitive) &&
        JSON.stringify(old.worldTransform) === JSON.stringify(next.worldTransform)
      )
        continue;
      if (old) source(old, true);
      if (next) source(next, false);
      changes++;
    }
    if (boardBefore && boardAfter && !boardBefore.worldMM.equals(boardAfter.worldMM)) {
      show(new BoxGeometry(...boardBefore.dimensionsMM), boardBefore.worldMM, true);
      show(new BoxGeometry(...boardAfter.dimensionsMM), boardAfter.worldMM, false);
      changes++;
    }
    return changes;
  }

  clearGhost() {
    reset(this.ghosts);
  }

  clear() {
    this.targets = [];
    for (const group of [this.map, this.witness, this.pins, this.ghosts]) reset(group);
  }

  dispose() {
    this.clear();
    this.group.removeFromParent();
  }
}
