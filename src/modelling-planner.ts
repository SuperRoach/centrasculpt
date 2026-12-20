import type { ComponentReference } from "./component-references";
import type { CorrectionRecipe } from "./design-corrections";
import type { DesignRecipe } from "./design-recipes";
import type { PlacementRequest } from "./intelligent-placement";
import type { AnalysisRequest, ModellingAPI, ObjectMetadata } from "./modelling-api";

export type ModellingPlan =
  | DesignRecipe
  | CorrectionRecipe
  | { type: "placement"; request: PlacementRequest };

type Measurement = Extract<Awaited<ReturnType<ModellingAPI["analyse"]>>, { ok: true }>["value"];

/**
 * Optional adapter contract. A host supplies detached, revision-matched data.
 * A planner can request another measurement or suggest a plan. Only the host
 * can validate the response, stage a preview, grant approval or execute it.
 */
export interface ModellingPlanner {
  suggest(
    context: {
      goal: string;
      revision: string;
      objects: readonly ObjectMetadata[];
      components: readonly ComponentReference[];
      measurements: readonly Measurement[];
    },
    signal?: AbortSignal,
  ): Promise<{ inspect: AnalysisRequest } | { plan: ModellingPlan; explanation: string }>;
}
