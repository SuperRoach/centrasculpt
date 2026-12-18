import {
  AmbientLight,
  Box3,
  BufferAttribute,
  BufferGeometry,
  Color,
  DirectionalLight,
  Float32BufferAttribute,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshStandardMaterial,
  OrthographicCamera,
  Scene,
  Sphere,
  Vector3,
  Vector4,
  type WebGLRenderer,
  WebGLRenderTarget,
} from "three";
import type { AgentJob } from "./agent-access";
import { layerSources, partSources } from "./assembly";
import { prepareBooleanExport } from "./boolean-export";
import type { BooleanPreviewProgress } from "./compositor";
import { type ExportProgress, ExportWork } from "./export-mesh";
import type { IndependentLayers } from "./independent-layers";
import { LayerStack, SculptProject } from "./layers";
import { evaluateMeshScope, inspectMeshTriangles, type PrintInspection } from "./mesh-inspection";
import { transformMatrix } from "./transform";

export const PREVIEW_MAX_BYTES = 524288;
export const previewDirections = {
  front: [0, 0, 1],
  back: [0, 0, -1],
  left: [-1, 0, 0],
  right: [1, 0, 0],
  "left-side": [-1, 0, 0],
  "right-side": [1, 0, 0],
  top: [0, 1, 0],
  isometric: [2, 1.5, 3],
  underside: [2, -1.5, 3],
} as const;
export function previewCamera(
  bounds: Box3,
  width: number,
  height: number,
  view: keyof typeof previewDirections,
) {
  if (
    bounds.isEmpty() ||
    ![...bounds.min.toArray(), ...bounds.max.toArray()].every(Number.isFinite)
  )
    throw new Error("Empty or invalid measured mesh bounds.");
  const centre = bounds.getCenter(new Vector3());
  const radius = Math.max(0.00001, bounds.getBoundingSphere(new Sphere()).radius) * 1.12;
  const aspect = width / height;
  const halfY = radius * Math.max(1, 1 / aspect);
  const camera = new OrthographicCamera(
    -halfY * aspect,
    halfY * aspect,
    halfY,
    -halfY,
    radius / 100,
    radius * 8,
  );
  camera.position
    .copy(centre)
    .add(new Vector3(...previewDirections[view]).normalize().multiplyScalar(radius * 4));
  if (view === "top") camera.up.set(0, 0, -1);
  camera.lookAt(centre);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  return camera;
}

/** Capture in a disposable scene, without changing the user camera or display mode. */
export async function captureScenePreview(
  renderer: WebGLRenderer,
  editor: () => IndependentLayers,
  blocked: () => boolean,
  job: AgentJob,
  signal: AbortSignal,
  enclosure?: {
    group: Group;
    mode: string;
    dimensions: number[];
    spacing?: number;
    ids: string[];
    proposalId?: string;
    draft?: boolean;
  },
  progress?: (p: ExportProgress) => void,
) {
  const layers = editor(),
    revision = layers.modellingRevision;
  const fail = (code: string, message: string, progress?: BooleanPreviewProgress | null) => ({
    ok: false as const,
    revision,
    error: { code, message, ...(progress ? { progress } : {}) },
  });
  const guard = () => {
    if (signal.aborted || Date.now() >= job.deadline)
      throw new Error("cancelled: capture deadline or connection ended");
    if (editor() !== layers || layers.modellingRevision !== revision)
      throw new Error("stale_revision: editor or scene changed");
    if (
      blocked() ||
      renderer.xr.isPresenting ||
      layers.modellingBusy ||
      layers.drawing ||
      layers.transforming ||
      !layers.recoveryReady
    )
      throw new Error("busy: finish editor operations and leave XR before capture");
    if (renderer.getContext().isContextLost())
      throw new Error("context_lost: WebGL is unavailable");
  };
  let target: WebGLRenderTarget | undefined;
  let prepared:
    | { sources: Awaited<ReturnType<typeof prepareBooleanExport>>["sources"]; dispose: () => void }
    | undefined;
  let sampling: Awaited<ReturnType<typeof evaluateMeshScope>>["evaluation"] = null;
  const owned: BufferGeometry[] = [];
  let inspectedIds: string[] | undefined;
  const print = job.name === "inspect_print_mesh";
  const highlighted = new MeshStandardMaterial({ vertexColors: true, roughness: 0.72 });
  const alertColour = new Color("#e13737"),
    neutralColour = new Color("#aebcb3");
  const sectionMaterial = new LineBasicMaterial({
    color: "#003bc9",
    depthTest: false,
    transparent: true,
  });
  let inspection: Awaited<ReturnType<typeof inspectMeshTriangles>> | undefined;
  const material = new MeshStandardMaterial({ color: "#aebcb3", roughness: 0.72, metalness: 0 });
  const scene = new Scene(),
    model = new Group();
  try {
    guard();
    progress?.({ stage: "Preparing preview", completed: 0, total: 1 });
    const { width = 384, height = 384, viewpoint = "isometric", expectedRevision } = job.args;
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      (width as number) < 64 ||
      (height as number) < 64 ||
      (width as number) > 512 ||
      (height as number) > 512 ||
      !(typeof viewpoint === "string" && Object.hasOwn(previewDirections, viewpoint)) ||
      Object.keys(job.args).some(
        (k) =>
          ![
            "width",
            "height",
            "viewpoint",
            "expectedRevision",
            "objectId",
            "partId",
            "allowDraft",
            "coarse",
          ].includes(k) &&
          !(
            print &&
            ["direction", "sectionOffsetMM", "sectionNormal", "overhangAngleDegrees"].includes(k)
          ),
      )
    )
      return fail(
        "invalid_input",
        "Use 64–512 integer pixels and a supported viewpoint; whole scene only.",
      );
    if (expectedRevision !== undefined && expectedRevision !== revision)
      return fail("stale_revision", "Query the current revision before capture.");
    if (!enclosure && (layers.pendingChunks || layers.display.assemblyPreview))
      return fail(
        "render_pending",
        "Source meshing or assembly preview is active; no capture returned.",
      );
    const { objectId, partId, allowDraft, coarse } = job.args;
    if (
      coarse !== undefined &&
      (typeof coarse !== "boolean" || print || (objectId === undefined && partId === undefined))
    )
      return fail("invalid_input", "coarse is a Boolean option for scoped scene previews.");
    if (
      allowDraft !== undefined &&
      (typeof allowDraft !== "boolean" || print || objectId !== undefined || partId !== undefined)
    )
      return fail("invalid_input", "allowDraft is a Boolean option for whole-scene previews.");
    if (
      (objectId !== undefined && partId !== undefined) ||
      (objectId !== undefined && typeof objectId !== "string") ||
      (partId !== undefined && typeof partId !== "string")
    )
      return fail("invalid_input", "Choose one objectId or partId.");
    const scopeId = (objectId ?? partId) as string | undefined;
    const isolated =
      scopeId === undefined
        ? undefined
        : [...layers.project.layerStack.layers, ...layers.project.layerStack.hierarchy.groups].find(
            (l) => l.id === scopeId,
          );
    if (scopeId !== undefined && (!isolated || !isolated.visible))
      return fail("invalid_input", "Object is missing or hidden.");
    const scoped = scopeId !== undefined;
    const evaluated = scoped || print;
    const composite = !enclosure && !evaluated && layers.viewMode === "boolean";
    const hasOperations = layers.project.layerStack.layers.some(
      (l) => l.booleanModifiers?.length || l.array?.enabled || l.operation !== "union",
    );
    if (!enclosure && !evaluated && !composite && hasOperations)
      return fail(
        "not_evaluated",
        "Switch the editor to Boolean preview and wait for evaluation. Separate source surfaces would misrepresent live operations.",
      );
    if (composite) layers.composite.syncMetadata();
    const draft = composite && allowDraft === true && layers.composite.draftReady;
    if (composite && !draft) {
      if (layers.composite.failed)
        return fail(
          "render_failed",
          "Boolean preview evaluation failed. Check the editor for details.",
        );
      if (layers.composite.busy)
        return fail(
          "render_pending",
          "Boolean preview evaluation is running. Retry after it finishes.",
          layers.composite.progress,
        );
      if (layers.composite.pending || layers.composite.interactionActive)
        return fail(
          "render_pending",
          "Boolean preview evaluation is queued. Retry after it finishes.",
        );
      if (!layers.composite.stats)
        return fail("render_unavailable", "No evaluated Boolean preview is available.");
    }
    const isolatedGroup = new Group();
    if (evaluated) {
      const inputs =
        partId !== undefined
          ? partSources(layers.project.layerStack, partId as string)
          : scopeId !== undefined
            ? layerSources(layers.project.layerStack, scopeId)
            : [...layers.project.layerStack.compositionLayers];
      inspectedIds = inputs.filter((l) => l.visible).map((l) => l.id);
      if (print) {
        const mesh = await evaluateMeshScope(
          layers,
          { objectId: objectId as string | undefined, partId: partId as string | undefined },
          signal,
          undefined,
          progress,
        );
        prepared = mesh;
        sampling = mesh.evaluation;
      } else {
        const scopedPreview = await prepareBooleanExport(
          layers,
          new SculptProject(new LayerStack(inputs), layers.project.settings),
          signal,
          "geometry-only",
          progress,
          undefined,
          coarse ? 64 : 192,
        );
        prepared = scopedPreview;
        sampling = scopedPreview.profile.evaluation;
      }
      guard();
      if (print) {
        inspection = await inspectMeshTriangles(
          prepared.sources,
          layers.display.precision.millimetresPerUnit,
          job.args as PrintInspection,
          new ExportWork(
            signal,
            () => {
              guard();
              return true;
            },
            progress,
          ),
        );
        guard();
      }
      for (const source of prepared.sources)
        for (const chunk of source.chunks) {
          let geometry = new BufferGeometry();
          geometry.setIndex(chunk.indices ? new BufferAttribute(chunk.indices, 1) : null);
          geometry.setAttribute("position", new Float32BufferAttribute(chunk.positions, 3));
          geometry.setAttribute("normal", new Float32BufferAttribute(chunk.normals, 3));
          const mask = inspection?.flags.get(chunk.positions);
          if (mask) {
            if (geometry.index) geometry = geometry.toNonIndexed();
            const colours = new Float32Array(mask.length * 9);
            for (let i = 0; i < mask.length; i++) {
              const colour = mask[i] ? alertColour : neutralColour;
              for (let j = 0; j < 9; j += 3) colour.toArray(colours, i * 9 + j);
            }
            geometry.setAttribute("color", new Float32BufferAttribute(colours, 3));
          }
          owned.push(geometry);
          const mesh = new Mesh(geometry, mask ? highlighted : material);
          mesh.matrixAutoUpdate = false;
          mesh.matrix.copy(transformMatrix(source.transform));
          isolatedGroup.add(mesh);
        }
    }
    const displaySampling = composite ? layers.composite.stats : null;
    const sources = enclosure
      ? [enclosure.group]
      : evaluated
        ? [isolatedGroup]
        : composite
          ? [layers.composite.group]
          : layers.project.layerStack.layers
              .filter((l) => l.visible && (objectId === undefined || l.id === objectId))
              .map((l) => layers.runtime(l.id).surface.group);
    let triangles = 0,
      meshes = 0;
    if (enclosure) {
      inspectedIds = enclosure.ids;
      model.add(enclosure.group);
    }
    for (const source of sources) {
      source.updateWorldMatrix(true, true);
      source.traverseVisible((object) => {
        if (!(object instanceof Mesh)) return;
        const count = object.geometry.getAttribute("position")?.count ?? 0;
        if (!count) return;
        triangles += (object.geometry.index?.count ?? count) / 3;
        if (++meshes > 4096 || triangles > 600000)
          throw new Error("resource_limit: display exceeds 4096 meshes or 600000 triangles");
        if (enclosure) return;
        const mesh = new Mesh(object.geometry, print ? object.material : material);
        mesh.matrixAutoUpdate = false;
        mesh.matrix.copy(object.matrixWorld);
        mesh.frustumCulled = false;
        model.add(mesh);
      });
    }
    model.updateMatrixWorld(true);
    const bounds = new Box3().setFromObject(model, true);
    if (!meshes || bounds.isEmpty())
      return fail("empty_scene", "No visible committed model surfaces.");
    const w = width as number,
      h = height as number;
    const camera = previewCamera(bounds, w, h, viewpoint as keyof typeof previewDirections);
    scene.background = new Color(enclosure && enclosure.mode !== "solid" ? "#24353b" : "#dfe4e1");
    if (inspection?.section.length) {
      const geometry = new BufferGeometry();
      owned.push(geometry);
      geometry.setAttribute("position", new Float32BufferAttribute(inspection.section, 3));
      const section = new LineSegments(geometry, sectionMaterial);
      section.renderOrder = 1;
      scene.add(section);
    }
    scene.add(model, new AmbientLight(0xffffff, 1.5));
    const key = new DirectionalLight(0xffffff, 2.5);
    key.position.copy(camera.position);
    key.target.position.copy(bounds.getCenter(new Vector3()));
    scene.add(key, key.target);
    progress?.({ stage: "Rendering preview", completed: 0, total: 1 });
    target = new WebGLRenderTarget(w, h, { depthBuffer: true, stencilBuffer: false });
    const previous = renderer.getRenderTarget(),
      colour = renderer.getClearColor(new Color()),
      alpha = renderer.getClearAlpha();
    const viewport = renderer.getViewport(new Vector4()),
      scissor = renderer.getScissor(new Vector4()),
      scissorTest = renderer.getScissorTest();
    const pixels = new Uint8Array(w * h * 4);
    guard();
    try {
      renderer.setRenderTarget(target);
      renderer.setScissorTest(false);
      renderer.setClearColor("#dfe4e1", 1);
      renderer.clear(true, true, true);
      renderer.render(scene, camera);
      renderer.readRenderTargetPixels(target, 0, 0, w, h, pixels);
    } finally {
      renderer.setRenderTarget(previous);
      renderer.setViewport(viewport);
      renderer.setScissor(scissor);
      renderer.setScissorTest(scissorTest);
      renderer.setClearColor(colour, alpha);
    }
    guard();
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    try {
      const context = canvas.getContext("2d");
      if (!context) throw new Error("unavailable: PNG encoder unavailable");
      const image = context.createImageData(w, h);
      for (let y = 0; y < h; y++)
        image.data.set(pixels.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
      context.putImageData(image, 0, 0);
      if (enclosure?.mode === "technical") {
        const [x, y, z] = enclosure.dimensions;
        context.fillStyle = "#132421";
        context.fillRect(0, h - 32, w, 32);
        context.fillStyle = "#fff";
        context.font = "bold 13px sans-serif";
        context.textAlign = "center";
        context.fillText(
          "Base mm   " +
            [x, z, y].map((v, i) => ["W", "D", "H"][i] + " " + Number(v.toFixed(3))).join("   "),
          w / 2,
          h - 11,
          w - 10,
        );
      }
      progress?.({ stage: "Encoding PNG", completed: 0, total: 1 });
      const blob = await new Promise<Blob | null>((resolve, reject) => {
        const abort = () => finish(new Error("cancelled: PNG encoding interrupted"));
        const timer = setTimeout(abort, Math.max(0, job.deadline - Date.now()));
        const finish = (error?: Error, value?: Blob | null) => {
          clearTimeout(timer);
          signal.removeEventListener("abort", abort);
          if (error) reject(error);
          else resolve(value ?? null);
        };
        signal.addEventListener("abort", abort, { once: true });
        try {
          canvas.toBlob((value) => finish(undefined, value), "image/png");
        } catch {
          finish(new Error("encoding_failed: PNG encoder threw"));
        }
        if (signal.aborted) abort();
      });
      guard();
      if (!blob || blob.type !== "image/png" || blob.size > PREVIEW_MAX_BYTES)
        return fail(
          "resource_limit",
          "PNG exceeds 512 KiB or encoding failed; request fewer pixels.",
        );
      return {
        ok: true as const,
        revision,
        blob,
        value: {
          mimeType: blob.type,
          bytes: blob.size,
          width: w,
          height: h,
          viewpoint,
          projectId: layers.project.id,
          revision,
          capturedAt: new Date().toISOString(),
          ...(enclosure
            ? {
                mode: enclosure.mode,
                proposalId: enclosure.proposalId,
                baseSizeMmXYZ: enclosure.dimensions,
                effectiveStepMm: enclosure.spacing,
                fitVerified: false,
              }
            : {}),
          geometry: enclosure
            ? enclosure.mode === "solid"
              ? "sampled-enclosure"
              : "construction-shapes"
            : print
              ? "evaluated-print-mesh"
              : scoped
                ? "independently-evaluated-scope"
                : composite
                  ? "evaluated-live-display"
                  : "committed-source-surfaces",
          renderState:
            enclosure?.draft || enclosure?.proposalId || draft || coarse ? "draft" : "current",
          scope: enclosure
            ? "enclosure-pair"
            : partId !== undefined
              ? "isolated-printable-part"
              : scoped
                ? "isolated-object"
                : "all-visible-model-surfaces",
          object: isolated ? { id: isolated.id, name: isolated.name } : null,
          visibleSourceIds:
            inspectedIds ??
            layers.project.layerStack.layers
              .filter((l) => l.visible && (objectId === undefined || l.id === objectId))
              .map((l) => l.id),
          millimetresPerModelUnit: layers.display.precision.millimetresPerUnit,
          camera: {
            projection: "orthographic",
            position: camera.position.toArray(),
            up: camera.up.toArray(),
            target: bounds.getCenter(new Vector3()).toArray(),
          },
          material: enclosure
            ? enclosure.mode
            : print
              ? "overhang-highlight"
              : "neutral-untextured",
          bounds: { min: bounds.min.toArray(), max: bounds.max.toArray(), units: "render-world" },
          triangles,
          meshes,
          sampling: evaluated
            ? {
                ...sampling,
                effectiveStepMM:
                  Math.max(0, ...(prepared?.sources ?? []).map((s) => s.step)) *
                  layers.display.precision.millimetresPerUnit,
              }
            : composite
              ? { ...displaySampling }
              : null,
          ...(inspection
            ? {
                printInspection: inspection.report,
                legend: { red: "overhang faces", blue: "cross-section" },
              }
            : {}),
          warnings: [
            "Display sampling can omit fine features. Screenshots cannot establish watertightness, exact dimensions or physical fit. Use get_geometry_diagnostics.",
            "References, textures, UI, guides and agent overlays excluded. Locked visible surfaces included. Isolated captures evaluate only the requested object hierarchy or printable part and its Boolean dependencies.",
          ],
        },
      };
    } finally {
      canvas.width = canvas.height = 0;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return fail(
      signal.aborted
        ? "cancelled"
        : /^[a-z_]+:/.test(message)
          ? message.split(":")[0]
          : /memory budget/i.test(message)
            ? "resource_limit"
            : "operation_failed",
      /memory budget/i.test(message) &&
        (job.args.objectId || job.args.partId) &&
        !job.args.coarse &&
        !print
        ? `${message} Retry with coarse:true for a lower-resolution preview.`
        : message,
    );
  } finally {
    prepared?.dispose();
    for (const geometry of owned) geometry.dispose();
    target?.dispose();
    material.dispose();
    highlighted.dispose();
    sectionMaterial.dispose();
    model.clear();
    scene.clear();
  }
}
