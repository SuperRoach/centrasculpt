import {
  Box3,
  Box3Helper,
  BoxGeometry,
  BufferAttribute,
  type BufferGeometry,
  Color,
  CylinderGeometry,
  EdgesGeometry,
  Euler,
  ExtrudeGeometry,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshStandardMaterial,
  Path,
  Quaternion,
  type Raycaster,
  Shape,
  Vector3,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import {
  type ComponentReference,
  componentDimensions,
  componentHoles,
  presetFor,
} from "./component-references";
import {
  type MountingDefinition,
  reservedLidDepthMm,
  roundedWallClearance,
} from "./enclosure-features";
import type { SdfLayer } from "./layers";
import { transformMatrix } from "./transform";

// Placement and feature planning can use the recipe frame before a layer exists.
export type ComponentHost = Pick<SdfLayer, "id" | "transform" | "assemblyPart">;
const radians = Math.PI / 180;

function meshFor(record: ComponentReference): Group {
  const group = new Group();
  const preset = presetFor(record.preset);
  const [width, height, depth] = componentDimensions(record);
  const parts: BufferGeometry[] = [];
  function addPart(geometry: BufferGeometry, colour: number) {
    const vertices = geometry.index ? geometry.toNonIndexed() : geometry;
    if (vertices !== geometry) geometry.dispose();
    const color = new Color(colour);
    const count = vertices.getAttribute("position").count;
    const values = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) color.toArray(values, i * 3);
    vertices.setAttribute("color", new BufferAttribute(values, 3));
    parts.push(vertices);
  }
  const board = new Shape();
  const w = width / 2;
  const d = depth / 2;
  const radius = preset.cornerRadius ?? 0;
  board.moveTo(-w + radius, -d);
  board.lineTo(w - radius, -d);
  if (radius) board.absarc(w - radius, -d + radius, radius, -Math.PI / 2, 0);
  board.lineTo(w, d - radius);
  if (radius) board.absarc(w - radius, d - radius, radius, 0, Math.PI / 2);
  board.lineTo(-w + radius, d);
  if (radius) board.absarc(-w + radius, d - radius, radius, Math.PI / 2, Math.PI);
  board.lineTo(-w, -d + radius);
  if (radius) board.absarc(-w + radius, -d + radius, radius, Math.PI, (3 * Math.PI) / 2);
  board.closePath();
  for (const { x, z, diameter } of componentHoles(record)) {
    const path = new Path();
    path.absarc(x, -z, diameter / 2, 0, Math.PI * 2, true);
    board.holes.push(path);
  }
  const geometry = new ExtrudeGeometry(board, {
    depth: height,
    bevelEnabled: false,
    curveSegments: 8,
  });
  geometry.rotateX(-Math.PI / 2);
  addPart(geometry, preset.colour);
  for (const { at, size, colour } of preset.housings) {
    addPart(new BoxGeometry(...size).translate(at[0], height + at[1], at[2]), colour);
  }
  if (record.preset === "tactile")
    addPart(new CylinderGeometry(1.65, 1.65, 1, 16).translate(0, height + 0.5, 0), 0x1b1d21);
  const merged = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  if (!merged) throw new Error("Failed to build component geometry.");
  group.add(new Mesh(merged, new MeshStandardMaterial({ vertexColors: true, roughness: 0.78 })));
  for (const envelope of record.envelopes ?? []) {
    const geometry =
      envelope.shape === "box"
        ? new BoxGeometry(envelope.widthMm, envelope.heightMm, envelope.depthMm)
        : new CylinderGeometry(
            envelope.topDiameterMm / 2,
            envelope.bottomDiameterMm / 2,
            envelope.heightMm,
            24,
          );
    const wireframe = record.envelopeStyle === "wireframe";
    const reference = wireframe
      ? new LineSegments(new EdgesGeometry(geometry), new LineBasicMaterial({ color: 0xb0b0b0 }))
      : new Mesh(geometry, new MeshStandardMaterial({ color: 0x969696, roughness: 0.82 }));
    if (wireframe) geometry.dispose();
    reference.position.fromArray(envelope.centerMm);
    reference.quaternion.copy(componentRotation(envelope));
    group.add(reference);
  }
  return group;
}

type ComponentGeometry = {
  object: Group;
  geometryKey: string;
  rotationKey?: string;
  bounds?: Box3;
};

function rotatedBounds(object: Group, rotation: Quaternion): Box3 {
  const point = new Vector3();
  const bounds = new Box3();
  const board = object.children[0] as Mesh;
  const vertices = board.geometry.getAttribute("position");
  for (let index = 0; index < vertices.count; index++)
    bounds.expandByPoint(point.fromBufferAttribute(vertices, index).applyQuaternion(rotation));
  return bounds;
}

export function componentClearance(bounds: Box3, host: ComponentHost): string {
  const intent = host.assemblyPart?.enclosure;
  if (!intent) return "";
  const p = intent.parameters;
  const x = Math.max(Math.abs(bounds.min.x), Math.abs(bounds.max.x));
  const z = Math.max(Math.abs(bounds.min.z), Math.abs(bounds.max.z));
  const wall = Math.min(p.innerWidthMm / 2 - x, p.innerDepthMm / 2 - z);
  const corner = Math.max(0, p.cornerRadiusMm - p.wallThicknessMm);
  const cornerOverlap =
    corner > 0 &&
    Math.hypot(
      Math.max(0, x - p.innerWidthMm / 2 + corner),
      Math.max(0, z - p.innerDepthMm / 2 + corner),
    ) > corner;
  const plane = componentSurfaceMm(host);
  const base = intent.role === "base";
  const gap = base ? bounds.min.y - plane : plane - bounds.max.y;
  const warnings = [];
  if (wall < 0) warnings.push("Component envelope crosses a wall.");
  else if (cornerOverlap) warnings.push("Component envelope may overlap a rounded corner.");
  if (gap < -0.001)
    warnings.push(base ? "Component intersects the floor." : "Component intersects the lid.");
  const reserved = reservedLidDepthMm(p);
  if (base && bounds.max.y > plane + p.innerHeightMm - reserved)
    warnings.push(
      "Component reaches the reserved lid region. Increase inside height or lower the component.",
    );
  return `${base ? "Floor" : "Lid"} clearance ${gap.toFixed(2)} mm · wall margin ${wall.toFixed(2)} mm. ${warnings.join(" ")}`.trim();
}

function release(object: Group) {
  for (const child of object.children) {
    if (!(child instanceof Mesh || child instanceof LineSegments)) continue;
    child.geometry.dispose();
    child.material.dispose();
  }
  object.removeFromParent();
}

export function componentRotation(record: Pick<ComponentReference, "rotation">): Quaternion {
  const [x, y, z] = record.rotation;
  return new Quaternion().setFromEuler(new Euler(x * radians, y * radians, z * radians));
}

export function componentSurfaceMm(host: ComponentHost): number {
  const intent = host.assemblyPart?.enclosure;
  if (!intent) throw new Error("Select an enclosure part.");
  const p = intent.parameters;
  return intent.role === "base"
    ? (p.floorThicknessMm - p.innerHeightMm) / 2
    : -p.lid.thicknessMm / 2;
}

export function componentEnvelope(record: ComponentReference, host?: ComponentHost) {
  const object = meshFor(record);
  try {
    const bounds = rotatedBounds(object, componentRotation(record));
    const position = new Vector3(...record.positionMm);
    if (host && record.gapMm !== undefined) position.y = snappedHeight(record, host, bounds);
    bounds.min.multiplyScalar(record.scale).add(position);
    bounds.max.multiplyScalar(record.scale).add(position);
    const intent = host?.assemblyPart?.enclosure;
    const p = intent?.parameters;
    const floor = host && intent && componentSurfaceMm(host);
    const baseClearanceMm =
      p && intent.role === "base" && floor !== undefined
        ? {
            wall: roundedWallClearance(
              Math.max(Math.abs(bounds.min.x), Math.abs(bounds.max.x)),
              Math.max(Math.abs(bounds.min.z), Math.abs(bounds.max.z)),
              0,
              p.innerWidthMm,
              p.innerDepthMm,
              Math.max(0, p.cornerRadiusMm - p.wallThicknessMm),
            ),
            floor: bounds.min.y - floor,
            lidRegion: floor + p.innerHeightMm - reservedLidDepthMm(p) - bounds.max.y,
          }
        : undefined;
    return {
      ...(baseClearanceMm ? { baseClearanceMm } : {}),
      positionMm: position.toArray(),
      minMm: bounds.min.toArray(),
      maxMm: bounds.max.toArray(),
      clearance: host && componentClearance(bounds, host),
    };
  } finally {
    release(object);
  }
}

export function componentPositionMm(record: ComponentReference, host: ComponentHost): Vector3 {
  const position = new Vector3(...record.positionMm);
  if (record.gapMm === undefined) return position;
  const object = meshFor(record);
  try {
    const bounds = rotatedBounds(object, componentRotation(record));
    position.y = snappedHeight(record, host, bounds);
    return position;
  } finally {
    release(object);
  }
}

function snappedHeight(record: ComponentReference, host: ComponentHost, bounds: Box3): number {
  const gap = record.gapMm ?? 0;
  return (
    componentSurfaceMm(host) +
    (host.assemblyPart?.enclosure?.role === "lid"
      ? -gap - bounds.max.y * record.scale
      : gap - bounds.min.y * record.scale)
  );
}

export function componentMounting(
  record: ComponentReference,
  host: ComponentHost,
  outerDiameterMm: number,
  boreDiameterMm: number,
): MountingDefinition {
  if (
    !["pi4", "pi5", "zero2", "pcb"].includes(record.preset) ||
    componentHoles(record).length === 0 ||
    host.id !== record.hostId ||
    host.assemblyPart?.enclosure?.role !== "base" ||
    record.gapMm === undefined ||
    record.gapMm <= 0 ||
    record.rotation[0] !== 0 ||
    record.rotation[2] !== 0 ||
    record.scale !== 1
  )
    throw new Error(
      "Use a full-size board with mounting holes snapped above a base, with rotation around Y only.",
    );
  const rotation = componentRotation(record);
  return {
    kind: "mounting",
    association: { version: 1, componentId: record.id, partId: host.id },
    name: `${record.preset === "pi4" ? "Pi 4" : presetFor(record.preset).name} mounting posts`,
    anchor: "enclosure.base.floor",
    centresMm: componentHoles(record).map(({ x, z }) => {
      const centre = new Vector3(x, 0, z).applyQuaternion(rotation);
      return [centre.x + record.positionMm[0], centre.z + record.positionMm[2]];
    }),
    outerDiameterMm,
    boreDiameterMm,
    heightMm: record.gapMm,
    floorOffsetMm: 0,
  };
}

/** Refit the linked centres and floor height only. Preserve the chosen diameters and label. */
export function refitMounting(
  previous: MountingDefinition,
  record: ComponentReference,
  host: ComponentHost,
) {
  if (previous.association?.partId !== host.id || previous.association.componentId !== record.id)
    throw new Error("These posts must belong to this board and enclosure base.");
  const next = componentMounting(record, host, previous.outerDiameterMm, previous.boreDiameterMm);
  if (next.centresMm.length !== previous.centresMm.length)
    throw new Error("Hole count changed. Remove the old pattern before creating new posts.");
  return { ...next, name: previous.name };
}

export function mountingIsStale(
  previous: MountingDefinition,
  record: ComponentReference | undefined,
  host: SdfLayer,
) {
  if (!record) return true;
  try {
    const next = refitMounting(previous, record, host);
    return (
      previous.floorOffsetMm !== 0 ||
      previous.heightMm !== next.heightMm ||
      next.centresMm.some((centre, i) =>
        centre.some((v, j) => Math.abs(previous.centresMm[i][j] - v) > 1e-8),
      )
    );
  } catch {
    return true;
  }
}

export class ComponentView {
  readonly group = new Group();
  private readonly outline = new Box3Helper(new Box3(), 0x74dbff);
  clearance = "";
  private readonly cache = new Map<string, ComponentGeometry>();

  constructor(parent: Group) {
    this.group.name = "3D component references";
    parent.add(this.group, this.outline);
    this.outline.visible = false;
    const materials = this.outline.material;
    if (!Array.isArray(materials)) materials.depthTest = false;
    this.outline.renderOrder = 10;
  }

  object(id: string) {
    const object = this.cache.get(id)?.object;
    return object?.visible ? object : undefined;
  }

  pick(ray: Raycaster): string | undefined {
    let distance = Infinity;
    let selected: string | undefined;
    for (const [id, { object }] of this.cache) {
      if (!object.visible) continue;
      object.updateWorldMatrix(true, true);
      const hit = ray.intersectObject(object.children[0], false)[0];
      if (hit && hit.distance < distance) {
        distance = hit.distance;
        selected = id;
      }
    }
    return selected;
  }

  sync(records: ComponentReference[], hosts: readonly SdfLayer[], mm: number, selected?: string) {
    this.outline.visible = false;
    this.clearance = "";
    for (const [id, cached] of this.cache) {
      if (records.some((record) => record.id === id)) continue;
      release(cached.object);
      this.cache.delete(id);
    }
    for (const record of records) {
      const geometryKey = JSON.stringify([
        record.preset,
        record.dimensions,
        record.holes,
        record.envelopes,
        record.envelopeStyle,
      ]);
      let cached = this.cache.get(record.id);
      if (cached?.geometryKey !== geometryKey) {
        if (cached) release(cached.object);
        const object = meshFor(record);
        object.matrixAutoUpdate = false;
        cached = { object, geometryKey };
        this.cache.set(record.id, cached);
        this.group.add(object);
      }
      const { object } = cached;
      const host = hosts.find(
        (layer) => layer.id === record.hostId && layer.assemblyPart?.enclosure,
      );
      object.visible = record.visible && (!record.hostId || !!host);
      if (!object.visible) continue;
      const rotation = componentRotation(record);
      const position = new Vector3(...record.positionMm);
      if (host && (record.gapMm !== undefined || selected === record.id)) {
        const rotationKey = record.rotation.join(",");
        if (cached.rotationKey !== rotationKey || !cached.bounds) {
          cached.rotationKey = rotationKey;
          cached.bounds = rotatedBounds(object, rotation);
        }
        const { min, max } = cached.bounds;
        if (record.gapMm !== undefined) position.y = snappedHeight(record, host, cached.bounds);
        if (selected === record.id)
          this.clearance = componentClearance(
            new Box3(
              min.clone().multiplyScalar(record.scale).add(position),
              max.clone().multiplyScalar(record.scale).add(position),
            ),
            host,
          );
      }
      object.matrix.compose(
        position.divideScalar(mm),
        rotation,
        new Vector3().setScalar(record.scale / mm),
      );
      if (host) object.matrix.premultiply(transformMatrix(host.transform));
      object.matrixWorldNeedsUpdate = true;
      if (selected === record.id) {
        const [mesh] = object.children as Mesh[];
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        this.outline.box.copy(mesh.geometry.boundingBox!);
        const material = this.outline.material;
        if ("color" in material && material.color instanceof Color)
          material.color.set(record.gapMm === undefined ? 0x74dbff : 0x79e6a3);
        if (this.outline.parent !== object) object.add(this.outline);
        this.outline.visible = true;
      }
      for (const child of object.children) {
        if (!(child instanceof Mesh || child instanceof LineSegments) || child === this.outline)
          continue;
        const opacity =
          child === object.children[0] ? record.opacity : (record.envelopeOpacity ?? 0.65);
        child.material.opacity = opacity;
        const transparent = opacity < 1;
        if (child.material.transparent !== transparent) {
          child.material.transparent = transparent;
          child.material.needsUpdate = true;
        }
        child.material.depthWrite = !transparent;
      }
    }
  }

  dispose() {
    for (const { object } of this.cache.values()) release(object);
    this.cache.clear();
    this.outline.dispose();
    this.outline.removeFromParent();
    this.group.removeFromParent();
  }
}
