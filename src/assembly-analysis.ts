import { Box3, Matrix4, Quaternion, Vector3 } from "three";
import { z } from "zod";
import { openingIsStale } from "./component-openings";
import {
  type ComponentReference,
  componentDimensions,
  componentHoles,
  envelopePrimitive,
  functionalFeatures,
  presetFor,
} from "./component-references";
import { componentPositionMm, componentRotation, mountingIsStale } from "./component-view";
import { enclosurePlan } from "./enclosure-recipe";
import { ExportWork } from "./export-mesh";
import type { IndependentLayers } from "./independent-layers";
import type { SdfLayer } from "./layers";
import { type PrimitiveSource, primitiveDistance } from "./parametric-primitive";
import { type SpatialField, spatialField } from "./spatial-field";
import { transformMatrix, type Vec3 } from "./transform";

const id = z.string().min(1).max(128);
const length = z.number().positive().max(1000);
export const assemblySchema = z.strictObject({
  type: z.literal("assembly"),
  baseId: id,
  lidId: id,
  componentId: id,
  featureId: id.optional(),
  clearanceMM: z.number().min(0).max(1000).optional(),
  screwDiameterMM: length.optional(),
  screwdriverDiameterMM: length.optional(),
  plugDepthMM: length.optional(),
  plugWidthMM: length.optional(),
  plugHeightMM: length.optional(),
  cableDiameterMM: length.optional(),
});
export type AssemblyRequest = z.infer<typeof assemblySchema>;

type Kind =
  | "pcb_insertion"
  | "pcb_removal"
  | "screw_insertion"
  | "screwdriver_access"
  | "plug_insertion"
  | "cable_clearance"
  | "lid_opening"
  | "lid_closing"
  | "component_keepout";
type Check = {
  kind: Kind;
  status: "blocked" | "insufficient_clearance" | "clear" | "unknown";
  holeIndex?: number;
  featureId?: string;
  obstacleId: string | null;
  envelope: string | null;
  witnessMM: Vec3 | null;
  direction: Vec3 | null;
  travelMM: number;
  minimumSampledClearanceMM: number | null;
  minimumFieldMM: number | null;
  effectiveResolutionMM: number | null;
  samples: number;
  notes: string[];
};

const eps = 1e-6;
const up = new Vector3(0, 1, 0);
const unit = new Vector3(1, 1, 1);
const point = (v: Vector3): Vec3 => v.toArray();

// The same board origin, housings and custom keep-out primitives as the
// component renderer, but no meshes, scene nodes or editor selection changes.
function bodies(record: ComponentReference, base: SdfLayer) {
  const pose = new Matrix4().compose(
    componentPositionMm(record, base),
    componentRotation(record),
    new Vector3().setScalar(record.scale),
  );
  const body = (
    name: string,
    shape: PrimitiveSource,
    center: Vec3,
    rotation = new Quaternion(),
  ) => {
    const matrix = pose
      .clone()
      .multiply(new Matrix4().compose(new Vector3(...center), rotation, unit));
    // Display envelopes are already in mm and need not obey the editable
    // primitive engine's model-unit size and aspect constraints.
    if (shape.kind !== "box" && shape.kind !== "cylinder")
      throw new Error("Unsupported component volume.");
    const size: Vec3 =
      shape.kind === "box"
        ? [shape.width, shape.height, shape.depth]
        : [shape.diameter, shape.height, shape.diameter];
    const half = new Vector3(...size).multiplyScalar(0.5);
    const box = new Box3(half.clone().negate(), half).applyMatrix4(matrix);
    return {
      id: record.id,
      name,
      shape,
      size,
      matrix,
      box,
      scale: record.scale,
      inverse: matrix.clone().invert(),
    };
  };
  const [width, height, depth] = componentDimensions(record);
  const preset = presetFor(record.preset);
  return [
    body("PCB", { kind: "box", width, height, depth, cornerRadius: preset.cornerRadius }, [
      0,
      height / 2,
      0,
    ]),
    ...preset.housings.map(({ at, size }, i) =>
      body(`Housing ${i + 1}`, { kind: "box", width: size[0], height: size[1], depth: size[2] }, [
        at[0],
        height + at[1],
        at[2],
      ]),
    ),
    ...(record.envelopes ?? []).map((e) =>
      body(e.name, envelopePrimitive(e), e.centerMm, componentRotation(e)),
    ),
  ];
}

type Body = ReturnType<typeof bodies>[number];

function probes(body: Body, board: boolean) {
  const points: Vector3[] = [];
  const [x, y, z] = body.size;
  const n = board ? 28 : Math.min(10, Math.max(6, Math.ceil(Math.max(x, z) / 3)));
  const m = board ? 2 : Math.min(10, Math.max(6, Math.ceil(y / 3)));
  for (let i = 0; i <= n; i++)
    for (let j = 0; j <= m; j++)
      for (let k = 0; k <= n; k++) {
        const p = new Vector3(x * (i / n - 0.5), y * (j / m - 0.5), z * (k / n - 0.5));
        if (primitiveDistance(body.shape, p.x, p.y, p.z) <= eps)
          points.push(p.applyMatrix4(body.matrix));
      }
  return { name: body.name, points, spacing: Math.max(x / n, y / m, z / n) * body.scale };
}

function profile(width: number, height: number, round: boolean, axis: Vector3, vertical: Vector3) {
  const right = new Vector3().crossVectors(vertical, axis).normalize();
  const points: Vector3[] = [];
  for (let x = -6; x <= 6; x++)
    for (let y = -6; y <= 6; y++) {
      if (round && x * x + y * y > 36) continue;
      points.push(
        right
          .clone()
          .multiplyScalar((width * x) / 12)
          .addScaledVector(vertical, (height * y) / 12),
      );
    }
  return points;
}

function hostMatrix(host: SdfLayer, mm: number) {
  if (host.transform.scale.some((s) => Math.abs(s - 1) > eps))
    throw new Error("Use full-size enclosure parts for assembly inspection.");
  return transformMatrix(host.transform).setPosition(
    new Vector3(...host.transform.position).multiplyScalar(mm),
  );
}

/** Test straight-line motion in the base frame; all returned witnesses are in world mm. */
export async function analyseAssembly(
  editor: IndependentLayers,
  request: AssemblyRequest,
  signal?: AbortSignal,
  assertCurrent?: () => void,
) {
  const input = assemblySchema.parse(request);
  const { baseId, lidId, componentId, clearanceMM = 0 } = input;
  if (!editor.recoveryReady || editor.modellingBusy)
    throw new Error("Finish editing before assembly inspection.");
  const revision = editor.modellingRevision;
  const work = new ExportWork(
    signal,
    () => {
      assertCurrent?.();
      return editor.recoveryReady && !editor.modellingBusy && editor.modellingRevision === revision;
    },
    undefined,
    true,
  );
  work.check();
  const stack = editor.project.layerStack,
    base = stack.get(baseId),
    lid = stack.get(lidId);
  const intent = base.assemblyPart?.enclosure,
    cover = lid.assemblyPart?.enclosure;
  if (
    intent?.role !== "base" ||
    cover?.role !== "lid" ||
    JSON.stringify(intent.parameters) !== JSON.stringify(cover.parameters)
  )
    throw new Error("Choose a matching enclosure base and lid.");
  const p = intent.parameters,
    plan = enclosurePlan(p);
  const mm = editor.display.precision.millimetresPerUnit;
  const frame = hostMatrix(base, mm);
  const lidPose = frame.clone().invert().multiply(hostMatrix(lid, mm));
  const planned = plan.sources.lid;
  const seated = new Matrix4().makeTranslation(0, planned.y, planned.z ?? 0);
  if (lidPose.elements.some((v, i) => Math.abs(v - seated.elements[i]) > eps))
    throw new Error("Seat the matching lid on the base before inspecting its opening path.");
  const record = editor.display.components.find((c) => c.id === componentId);
  if (
    !record?.visible ||
    record.hostId !== baseId ||
    record.scale !== 1 ||
    record.rotation[0] !== 0 ||
    record.rotation[2] !== 0
  )
    throw new Error(
      "Attach a visible, full-size component to the base with rotation around Y only.",
    );
  const baseField = spatialField(editor, baseId),
    lidField = spatialField(editor, lidId);
  const current = bodies(record, base);
  const housings = current.slice(1, 1 + presetFor(record.preset).housings.length);
  const others = editor.display.components
    .filter((c) => c.hostId === baseId && c.visible && c.id !== componentId)
    .flatMap((c) => bodies(c, base));
  const boardPosition = componentPositionMm(record, base),
    rotation = componentRotation(record);
  const features = (intent.features ?? [])
    .map((f) => f.definition)
    .filter((d) => d.association?.componentId === componentId);
  const posts = features.filter((d) => d.kind === "mounting");
  const mounting =
    posts.length === 1 && !mountingIsStale(posts[0], record, base) ? posts[0] : undefined;
  const openHeight = plan.mating.rimYmm + Math.max(2, clearanceMM);
  const sliding = p.lid.type === "slide-on";
  const lidAxis = sliding ? new Vector3(0, 0, 1) : up;
  const lidTravel = sliding ? plan.outerDimensionsMm[2] + 2 : p.lid.lipDepthMm + 2;
  const checks: Check[] = [];
  const scratch = new Vector3();
  const sample = (field: SpatialField, v: Vector3) => {
    scratch.copy(v).applyMatrix4(frame);
    return field.sample(scratch.x, scratch.y, scratch.z);
  };
  function check(kind: Kind, axis: Vector3 | null = null, travel = 0, notes: string[] = []): Check {
    return {
      kind,
      status: "unknown",
      travelMM: travel,
      direction: axis ? point(axis.clone().transformDirection(frame)) : null,
      samples: 0,
      witnessMM: null,
      envelope: null,
      obstacleId: null,
      minimumSampledClearanceMM: null,
      minimumFieldMM: null,
      effectiveResolutionMM: null,
      notes,
    };
  }
  function observe(
    result: Check,
    v: Vector3,
    d: number,
    obstacleId: string,
    envelope: string,
    spacing: number,
  ) {
    if (!Number.isFinite(d)) throw new Error("Invalid assembly distance.");
    result.samples++;
    result.effectiveResolutionMM = Math.max(
      result.effectiveResolutionMM ?? 0,
      spacing,
      baseField.sourceStepMM,
      lidField.sourceStepMM,
    );
    if (result.minimumFieldMM !== null && d >= result.minimumFieldMM) return;
    result.minimumFieldMM = d;
    result.minimumSampledClearanceMM = Math.max(0, d);
    result.witnessMM = point(scratch.copy(v).applyMatrix4(frame));
    result.obstacleId = obstacleId;
    result.envelope = envelope;
    result.status =
      d < -eps ? "blocked" : d + eps < clearanceMM ? "insufficient_clearance" : "clear";
  }
  function against(result: Check, v: Vector3, obstacles: Body[], spacing: number) {
    for (const obstacle of obstacles) {
      if (obstacle.box.distanceToPoint(v) > Math.max(0, result.minimumFieldMM ?? Infinity))
        continue;
      scratch.copy(v).applyMatrix4(obstacle.inverse);
      const d = primitiveDistance(obstacle.shape, scratch.x, scratch.y, scratch.z) * obstacle.scale;
      observe(result, v, d, obstacle.id, obstacle.name, spacing);
    }
  }

  const bodyProbes = current.map((b, i) => probes(b, i === 0));
  const lift = Math.max(0, openHeight - Math.min(...current.map((b) => b.box.min.y)));
  const board = check("pcb_removal", up, lift, [
    "Lid and fasteners removed. Checks the board, housings and declared keep-outs.",
  ]);
  const keepout = check("component_keepout");
  const opening = check("lid_opening", lidAxis, lidTravel, ["Rim seating contact is permitted."]);
  const v = new Vector3(),
    relative = new Vector3();
  const steps = 24;
  // Sample the reverse motion against the lid. This tests the actual moving
  // Boolean lip and rail cavities, including material between the end poses.
  for (let t = 0; t <= steps; t++)
    for (const group of bodyProbes) {
      await work.pause("Checking component access", t, steps);
      for (const fixed of group.points) {
        v.copy(fixed).addScaledVector(up, (lift * t) / steps);
        const d = sample(baseField, v);
        const support =
          group === bodyProbes[0] &&
          mounting &&
          d >= -eps &&
          v.y <= boardPosition.y + clearanceMM + eps &&
          mounting.centresMm.some(
            ([x, z]) => Math.hypot(v.x - x, v.z - z) <= mounting.outerDiameterMm / 2 + clearanceMM,
          );
        const spacing = Math.max(group.spacing, lift / steps);
        if (!support) observe(board, v, d, baseId, group.name, spacing);
        against(board, v, others, spacing);
        relative.copy(fixed).addScaledVector(lidAxis, (-lidTravel * t) / steps);
        const lidDistance = sample(lidField, relative);
        observe(
          opening,
          fixed,
          lidDistance,
          lidId,
          group.name,
          Math.max(group.spacing, lidTravel / steps),
        );
        if (t === 0) {
          if (!support) observe(keepout, fixed, d, baseId, group.name, group.spacing);
          observe(keepout, fixed, lidDistance, lidId, group.name, group.spacing);
          against(keepout, fixed, others, group.spacing);
        }
      }
    }
  checks.push(
    {
      ...board,
      kind: "pcb_insertion",
      direction: point(up.clone().negate().transformDirection(frame)),
    },
    board,
    keepout,
  );
  const [width, , depth] = plan.outerDimensionsMm;
  const y0 = plan.mating.lipBottomYmm,
    y1 = planned.y + p.lid.thicknessMm / 2;
  const dz = depth + (sliding ? p.wallThicknessMm : 0);
  for (let x = 0; x <= 32; x++) {
    await work.pause("Sweeping the lid", x, 32);
    for (let y = 0; y <= 6; y++)
      for (let z = 0; z <= 24; z++) {
        relative.set(width * (x / 32 - 0.5), y0 + ((y1 - y0) * y) / 6, (dz * z) / 24 - depth / 2);
        if (sample(lidField, relative) > eps) continue;
        for (let t = 0; t <= steps; t++) {
          v.copy(relative).addScaledVector(lidAxis, (lidTravel * t) / steps);
          const d = sample(baseField, v);
          const spacing = Math.max(width / 32, (y1 - y0) / 6, dz / 24, lidTravel / steps);
          if (sliding || v.y < plan.mating.rimYmm - eps || d < -eps)
            observe(opening, v, d, baseId, "Lid", spacing);
          against(opening, v, others, spacing);
        }
      }
  }
  checks.push(opening, {
    ...opening,
    kind: "lid_closing",
    direction: point(lidAxis.clone().negate().transformDirection(frame)),
  });

  async function path(
    result: Check,
    start: Vector3,
    axis: Vector3,
    vertical: Vector3,
    w: number,
    h: number,
    round: boolean,
    span: number,
    tool: boolean,
    mate?: Body,
  ) {
    const cross = profile(w, h, round, axis, vertical);
    // Fastener clearance through the board is tested against the actual
    // hole diameter. A plug may contact only its identified receptacle.
    const obstacles = [...others, ...(tool ? current.slice(1) : current.filter((b) => b !== mate))];
    const spacing = Math.max(w / 12, h / 12, span / 48);
    const probe = new Vector3();
    for (let i = 0; i <= 48; i++) {
      await work.pause("Checking access path", i, 48);
      let refine = false;
      for (const offset of cross) {
        v.copy(start)
          .addScaledVector(axis, (span * i) / 48)
          .add(offset);
        const distance = sample(baseField, v);
        // Near the mouth of a subtracted bore the field can be limited by
        // the cutter's end cap, even in open air. Retain all penetrations,
        // but measure a small positive radial gap out to actual material.
        if (
          result.kind === "screw_insertion" &&
          distance >= 0 &&
          distance + eps < (result.minimumFieldMM ?? clearanceMM)
        )
          refine = true;
        else observe(result, v, distance, baseId, result.kind, spacing);
        if (!tool) observe(result, v, sample(lidField, v), lidId, result.kind, spacing);
        against(result, v, obstacles, spacing);
      }
      if (refine) {
        for (let j = 0; j < 24; j++) {
          const angle = (j * Math.PI) / 12;
          const dx = Math.cos(angle),
            dz = Math.sin(angle);
          v.copy(start).addScaledVector(axis, (span * i) / 48);
          v.x += (dx * w) / 2;
          v.z += (dz * w) / 2;
          const limit = result.minimumFieldMM ?? clearanceMM;
          let gap = 0;
          for (let step = 0; step < 32 && gap + eps < limit; step++) {
            probe.set(v.x + dx * gap, v.y, v.z + dz * gap);
            const d = sample(baseField, probe);
            if (d <= eps) {
              if (gap === 0) gap = d;
              break;
            }
            gap += d;
          }
          // Stopping at the work limit retains the smaller, conservative gap.
          observe(result, v, gap, baseId, result.kind, Math.max(spacing, (Math.PI * w) / 24));
        }
      }
    }
  }

  if (!mounting) {
    const notes = ["Attach or refit one linked mounting pattern before checking fasteners."];
    checks.push(
      check("screw_insertion", null, 0, notes),
      check("screwdriver_access", null, 0, notes),
    );
  } else {
    const holes = componentHoles(record);
    const upper = boardPosition.y + componentDimensions(record)[1];
    for (const [index, [x, z]] of mounting.centresMm.entries()) {
      for (const kind of ["screw_insertion", "screwdriver_access"] as const) {
        const screw = kind === "screw_insertion";
        const diameter = screw ? input.screwDiameterMM : input.screwdriverDiameterMM;
        const start = new Vector3(x, screw ? boardPosition.y - mounting.heightMm / 2 : upper, z);
        const travel = Math.max(2, openHeight - start.y);
        const result = check(kind, up.clone().negate(), travel);
        result.holeIndex = index;
        checks.push(result);
        if (diameter === undefined) {
          result.notes.push(screw ? "Supply screwDiameterMM." : "Supply screwdriverDiameterMM.");
          continue;
        }
        if (screw) {
          const margin = (holes[index].diameter - diameter) / 2;
          observe(result, new Vector3(x, upper, z), margin, componentId, "PCB hole", 0);
          observe(result, start, (mounting.boreDiameterMm - diameter) / 2, baseId, "Post bore", 0);
          result.notes.push(
            "Shank to mid-bore only. Screw head, thread engagement and bottoming are unchecked.",
            "Tight positive base-field samples are refined radially along 24 directions at that height.",
          );
        }
        await path(result, start, up, new Vector3(0, 0, 1), diameter, diameter, true, travel, true);
      }
    }
  }

  const cutouts = features
    .filter((d) => d.kind === "cutout")
    .filter((d) => !input.featureId || d.association?.featureId === input.featureId);
  const link = cutouts.length === 1 ? cutouts[0].association : undefined;
  const plug = check("plug_insertion"),
    cable = check("cable_clearance");
  checks.push(plug, cable);
  if (!link || link.measurements.travel !== undefined || openingIsStale(link, record, base)) {
    for (const result of [plug, cable])
      result.notes.push(
        "Select one current, linked connector opening by featureId or refit it first.",
      );
  } else {
    const m = link.measurements;
    const face = new Vector3(...m.centre).applyQuaternion(rotation).add(boardPosition);
    const axis = new Vector3(...link.axes.outward).applyQuaternion(rotation).normalize();
    const vertical = new Vector3(...link.axes.up).applyQuaternion(rotation).normalize();
    const outside = (Math.abs(axis.x) > 0.5 ? width : depth) / 2 - face.dot(axis);
    plug.featureId = cable.featureId = link.featureId;
    // Housing arrays have no feature IDs. Exclude a unique housing containing
    // the measured mating point only for a known preset connector. Never
    // infer a mate from a neighbouring housing or a custom keep-out.
    const matches = functionalFeatures(record.preset).some((f) => f.id === link.featureId)
      ? housings.filter((b) => {
          const q = scratch.copy(face).applyMatrix4(b.inverse);
          return primitiveDistance(b.shape, q.x, q.y, q.z) <= eps;
        })
      : [];
    const mate = matches.length === 1 ? matches[0] : undefined;
    for (const result of [plug, cable])
      result.notes.push(
        mate
          ? `Permitted contact with ${mate.name} at the linked connector face.`
          : "No unique receptacle at the linked face. All modeled housings tested.",
      );
    if (input.plugDepthMM === undefined) {
      plug.notes.push("Supply plugDepthMM.");
      cable.notes.push("Supply plugDepthMM for the cable exit.");
    } else {
      const w = input.plugWidthMM ?? m.width,
        h = input.plugHeightMM ?? m.height;
      plug.travelMM = outside;
      plug.direction = point(axis.clone().negate().transformDirection(frame));
      if (!input.plugWidthMM || !input.plugHeightMM)
        plug.notes.push("Unspecified plug dimensions use the linked connector measurements.");
      await path(plug, face, axis, vertical, w, h, false, outside + input.plugDepthMM, false, mate);
      if (input.cableDiameterMM === undefined) cable.notes.push("Supply cableDiameterMM.");
      else {
        const start = face.clone().addScaledVector(axis, input.plugDepthMM);
        cable.travelMM = Math.max(0, outside - input.plugDepthMM) + 2 * input.cableDiameterMM;
        cable.direction = point(axis.clone().transformDirection(frame));
        cable.notes.push(
          "Straight exit from the back of the seated plug. Bend radius is unchecked.",
        );
        await path(
          cable,
          start,
          axis,
          vertical,
          input.cableDiameterMM,
          input.cableDiameterMM,
          true,
          cable.travelMM,
          false,
          mate,
        );
      }
    }
  }
  work.check();
  const belowResolution =
    clearanceMM > 0 &&
    checks.some((c) => c.effectiveResolutionMM !== null && c.effectiveResolutionMM > clearanceMM);
  return {
    type: "assembly" as const,
    units: "mm" as const,
    approximate: true as const,
    baseId,
    lidId,
    componentId,
    clearanceMM,
    belowResolution,
    checks,
    warnings: [
      "Straight, reversible paths in the base frame. Directions and witnesses are in sculpture-world coordinates.",
      ...(belowResolution
        ? ["The requested clearance is smaller than the sampling interval on one or more paths."]
        : []),
      "Sampled SDF screening can miss narrow obstacles. Confirm dimensions, access and physical fit with the actual parts.",
      "Includes the base, lid and visible base-mounted references. Separate scene objects and lid-mounted references are excluded.",
    ],
  };
}
