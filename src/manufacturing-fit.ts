import { ExportWork } from "./export-mesh";
import type { IndependentLayers } from "./independent-layers";
import { verifyPosts } from "./post-verification";
import { analysePrecision } from "./precision-analysis";
import { featureLinkState } from "./semantic-links";
import { inspectSpatial } from "./spatial-analysis";
import type { Vec3 } from "./transform";

export type ManufacturingFit = {
  holes: {
    componentId: string;
    sourceId: string;
    holeIndex: number;
    centreMM: Vec3;
    diameterMM: number | null;
    radialClearanceMM: number | null;
    wallMM: number | null;
    complete: boolean;
  }[];
  fit?: {
    kind: "lid" | "pair";
    minimumClearanceMM: number | null;
    uncertaintyMM: number | null;
    intentionalContact: boolean;
    sampledPenetration: boolean | null;
  };
  warnings: string[];
};

/** Measure once, independent of process limits and coupon allowances. */
export async function measureManufacturingFit(
  editor: IndependentLayers,
  { id, otherId, screwDiameterMM }: { id: string; otherId?: string; screwDiameterMM?: number },
  signal?: AbortSignal,
  assertCurrent?: () => void,
): Promise<ManufacturingFit> {
  const revision = editor.modellingRevision;
  const work = new ExportWork(signal, () => {
    assertCurrent?.();
    return editor.recoveryReady && !editor.modellingBusy && editor.modellingRevision === revision;
  });
  work.check();
  const check = () => work.check();
  const hierarchy = editor.project.layerStack.hierarchy;
  const enclosure = (key: string) => {
    const node = hierarchy.get(key);
    return "assemblyPart" in node ? node.assemblyPart?.enclosure : undefined;
  };
  const primary = enclosure(id);
  const warnings = new Set<string>();
  const holes: ManufacturingFit["holes"] = [];
  let fit: ManufacturingFit["fit"];
  if (otherId !== undefined) {
    const secondary = enclosure(otherId);
    if (primary && secondary && primary.role !== secondary.role) {
      // A flush lid seat has zero separation by design. Side sections measure
      // the running gap independently, but axial intrusion is still a defect.
      const [baseId, lidId] = primary.role === "base" ? [id, otherId] : [otherId, id];
      if (
        primary.parameters.lid.type !== "friction-fit" ||
        JSON.stringify(primary.parameters) !== JSON.stringify(secondary.parameters)
      ) {
        warnings.add("Lid fit is unknown. Choose a matching friction-fit base and lid.");
        fit = {
          kind: "lid",
          minimumClearanceMM: null,
          uncertaintyMM: null,
          intentionalContact: false,
          sampledPenetration: null,
        };
      } else {
        const result = await analysePrecision(
          editor,
          {
            type: "spatial.precision",
            id: baseId,
            otherId: lidId,
            scope: { kind: "lid" },
            clearanceMM: 0,
          },
          signal,
          check,
        );
        const { sampledPenetration, uncertaintyMM, intentionalContact } = result;
        const intrusion = result.measurements.flatMap(({ valueMM, uncertaintyMM }) =>
          valueMM !== null && uncertaintyMM !== null && valueMM + uncertaintyMM < 0
            ? [valueMM]
            : [],
        );
        const minimumClearanceMM = intrusion.length
          ? Math.min(...intrusion)
          : uncertaintyMM === null
            ? null
            : result.minimumClearanceMM;
        fit = {
          kind: "lid",
          minimumClearanceMM,
          uncertaintyMM,
          intentionalContact,
          sampledPenetration,
        };
        for (const warning of result.warnings) warnings.add(warning);
        if (sampledPenetration) warnings.add("The lid penetrates the base at a sampled section.");
        else if (!intentionalContact) warnings.add("Lid seating contact could not be confirmed.");
      }
    } else {
      const pair = await inspectSpatial(
        editor,
        { type: "spatial.pair", id, otherId, clearanceMM: 0 },
        signal,
        check,
      );
      fit = {
        kind: "pair",
        minimumClearanceMM: pair.minimumSeparationMM,
        uncertaintyMM: pair.effectiveResolutionMM,
        intentionalContact: false,
        sampledPenetration: pair.relation === "unknown" ? null : pair.sampledOverlap,
      };
      warnings.add(
        "Pair uncertainty is the search grid spacing. Smaller gaps and intersections may be missed.",
      );
      if (pair.relation === "unknown")
        warnings.add("No reliable interior samples. Separation is unknown.");
    }
  }

  if (primary?.role === "base") {
    for (const feature of primary.features ?? []) {
      const { definition } = feature;
      if (definition.kind !== "mounting") continue;
      const state = featureLinkState(editor, id, feature);
      const componentId = definition.association?.componentId;
      if (!componentId || state.status !== "current") {
        warnings.add(
          `${definition.name} · ${state.status}. Bore fit is unknown. ${state.reasons.join(" ")}`,
        );
        continue;
      }
      const report = await verifyPosts(
        editor,
        {
          baseId: id,
          componentId,
          screwDiameterMM,
          clearanceMM: 0,
          minPostWallMM: 0,
        },
        false,
        signal,
        check,
      );
      for (const warning of report.warnings) warnings.add(warning);
      for (const { sourceId, holeIndex, centreMM, source } of report.posts) {
        const complete = source.measuredSections === source.expectedSections;
        holes.push({
          componentId,
          sourceId,
          holeIndex,
          centreMM,
          complete,
          diameterMM: complete ? source.minimumBoreDiameterMM : null,
          radialClearanceMM: complete ? source.minimumRadialClearanceMM : null,
          wallMM: complete ? source.minimumPostWallMM : null,
        });
      }
    }
  }
  if (screwDiameterMM !== undefined && !holes.length)
    warnings.add("Screw clearance is unknown. Select a base with current PCB mounting posts.");
  work.check();
  return { holes, ...(fit && { fit }), warnings: [...warnings] };
}
