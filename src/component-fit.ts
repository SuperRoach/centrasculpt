import { Matrix4, Vector3 } from "three";
import { layerSources } from "./assembly";
import { envelopePrimitive } from "./component-references";
import { componentPositionMm, componentRotation } from "./component-view";
import { prepareComposite } from "./compositor";
import { ExportWork } from "./export-mesh";
import type { IndependentLayers } from "./independent-layers";
import { primitiveDimensions, primitiveDistance } from "./parametric-primitive";
import { transformMatrix } from "./transform";

export async function inspectComponentFit(
  layers: IndependentLayers,
  request: { componentId: string; envelopeName: string; objectId: string; clearanceMM?: number },
  signal: AbortSignal,
) {
  const revision = layers.modellingRevision;
  const stack = layers.project.layerStack;
  const component = layers.display.components.find(({ id }) => id === request.componentId);
  const envelope = component?.envelopes?.find(({ name }) => name === request.envelopeName);
  if (!component || !envelope) throw new Error("Unknown component or envelope.");
  const host = component.hostId ? stack.get(component.hostId) : undefined;
  const inputs = layerSources(stack, request.objectId);
  if (!inputs.some(({ visible }) => visible))
    throw new Error("Show the target solid before checking fit.");
  const field = prepareComposite(inputs);
  const mm = layers.display.precision.millimetresPerUnit;
  const position = host
    ? componentPositionMm(component, host)
    : new Vector3(...component.positionMm);
  const pose = new Matrix4().compose(
    position.divideScalar(mm),
    componentRotation(component),
    new Vector3().setScalar(component.scale / mm),
  );
  if (host) pose.premultiply(transformMatrix(host.transform));
  pose.multiply(
    new Matrix4().compose(
      new Vector3(...envelope.centerMm),
      componentRotation(envelope),
      new Vector3(1, 1, 1),
    ),
  );
  const source = envelopePrimitive(envelope);
  const half = primitiveDimensions(source).map((length) => length / 2);
  const point = new Vector3();
  const sample = (x: number, y: number, z: number) => {
    point.set(x, y, z).applyMatrix4(pose);
    return field(point.x, point.y, point.z) * mm;
  };
  const cells = 32;
  const coordinate = (axis: number, index: number) => half[axis] * ((2 * index) / cells - 1);
  const work = new ExportWork(
    signal,
    () => layers.modellingRevision === revision && layers.recoveryReady,
  );
  let minimum = Infinity;
  const closest = new Vector3();
  for (let z = 0; z <= cells; z++) {
    const localZ = coordinate(2, z);
    for (let y = 0; y <= cells; y++) {
      await work.pause("Sampling component envelope", z * (cells + 1) + y, (cells + 1) ** 2);
      const localY = coordinate(1, y);
      for (let x = 0; x <= cells; x++) {
        const localX = coordinate(0, x);
        if (primitiveDistance(source, localX, localY, localZ) > 1e-9) continue;
        const distance = sample(localX, localY, localZ);
        if (distance < minimum) {
          minimum = distance;
          closest.set(localX, localY, localZ);
        }
      }
    }
  }
  work.check();
  if (!Number.isFinite(minimum)) throw new Error("No finite fit samples.");
  const sectionZ = closest.z;
  const rows = Array.from({ length: cells + 1 }, (_, row) =>
    Array.from({ length: cells + 1 }, (_, column) => {
      const x = coordinate(0, column) * 1.15,
        y = coordinate(1, cells - row) * 1.15;
      const solid = sample(x, y, sectionZ) <= 0;
      const inside = primitiveDistance(source, x, y, sectionZ) <= 0;
      return solid ? (inside ? "X" : "#") : inside ? "o" : ".";
    }).join(""),
  );
  const scale = new Vector3().setFromMatrixScale(pose);
  const step = Math.max(
    ...half.map((extent, axis) => (2 * extent * scale.getComponent(axis) * mm) / cells),
  );
  const sourceStep = Math.max(
    0,
    ...inputs
      .filter(({ primitive }) => !primitive)
      .map((layer) => layer.volume.step * Math.max(...layer.transform.scale) * mm),
  );
  const effectiveResolutionMM = Math.max(step, sourceStep);
  return {
    units: "mm",
    envelope: envelope.name,
    minimumSampledClearanceMM: Math.max(0, minimum),
    minimumSampledFieldValueMM: minimum,
    sampledOverlap: minimum < 0,
    warnings: [
      ...(minimum < 0
        ? [
            "Possible interference near closestSampleWorldMM. Check the section and move the component or adjust the opening.",
          ]
        : request.clearanceMM !== undefined && minimum < request.clearanceMM
          ? ["Sampled gap below target. Increase the clearance or revise placement."]
          : []),
      ...(request.clearanceMM !== undefined && request.clearanceMM < effectiveResolutionMM
        ? [
            "Requested clearance is below sample spacing. Verify the gap at finer spacing before printing.",
          ]
        : []),
    ],
    closestSampleWorldMM: closest.clone().applyMatrix4(pose).multiplyScalar(mm).toArray(),
    effectiveResolutionMM,
    requestedClearanceMM: request.clearanceMM ?? null,
    clearanceBelowSpacing:
      request.clearanceMM === undefined ? null : request.clearanceMM < effectiveResolutionMM,
    section: {
      rows,
      legend: { X: "overlap", "#": "solid", o: "envelope", ".": "empty" },
      topLeftWorldMM: new Vector3(-half[0] * 1.15, half[1] * 1.15, sectionZ)
        .applyMatrix4(pose)
        .multiplyScalar(mm)
        .toArray(),
      columnStepWorldMM: new Vector3()
        .setFromMatrixColumn(pose, 0)
        .multiplyScalar((2.3 * half[0] * mm) / cells)
        .toArray(),
      rowStepWorldMM: new Vector3()
        .setFromMatrixColumn(pose, 1)
        .multiplyScalar((-2.3 * half[1] * mm) / cells)
        .toArray(),
    },
    limitations:
      "Sampled comparison against the modeled solid. CSG field values approximate distance near intersections. Physical dimensions, travel and tolerances depend on the supplied envelope measurements.",
  };
}
