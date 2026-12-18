import type { ProjectDisplayPreferences } from "./display-preferences";
import type { IndependentLayers } from "./independent-layers";
import type { ProjectSettings } from "./project";
import { RECORD_CACHE_BYTES } from "./project-encoder";
import { MAX_NATIVE_DECODE_BYTES } from "./project-format";
import type { EncodedSnapshot } from "./project-snapshot";
import { captureProject, RecoveryMemoryError } from "./project-snapshot";
import { projectFieldBuffers } from "./project-transfer";
import type { ToolPreferences } from "./tool-preferences";

let generation = 0;
let idle:
  | { worker: Worker; owner: IndependentLayers; timeout: ReturnType<typeof setTimeout> }
  | undefined;

function takeWorker() {
  if (!idle) return;
  const { worker, owner, timeout } = idle;
  idle = undefined;
  clearTimeout(timeout);
  owner.encodedRecordBytes = 0;
  return worker;
}
export function evictEncodedRecords() {
  takeWorker()?.terminate();
}

export async function encodeRecovery(
  layers: IndependentLayers,
  settings: ProjectSettings,
  display: ProjectDisplayPreferences | undefined,
  tools: ToolPreferences | undefined,
  signal: AbortSignal,
  current: () => boolean,
): Promise<EncodedSnapshot> {
  if (typeof Worker === "undefined")
    throw new Error(
      "Autosave requires Web Workers in this browser. Manual save is still available.",
    );
  let worker: Worker | undefined,
    cleanup = () => {};
  const reuseRequested =
    typeof location !== "undefined" &&
    new URLSearchParams(location.search).get("reuseNativeRecords") === "1";
  if (idle && (idle.owner !== layers || !reuseRequested)) evictEncodedRecords();

  const release = () => {
    if (idle?.owner !== layers) layers.encodedRecordBytes = 0;
    worker?.terminate();
    layers.backgroundBytes = 0;
  };
  signal.addEventListener("abort", release, { once: true });
  try {
    const capture = () => captureProject(layers, settings, display, tools, signal, current);
    const { snapshot, copyMs, temporaryBytes } = await capture().catch((error) => {
      if (!(error instanceof RecoveryMemoryError) || !idle) throw error;
      evictEncodedRecords();
      return capture();
    });
    if (signal.aborted) throw new Error("Recovery cancelled.");
    worker = takeWorker();
    const reuse =
      reuseRequested &&
      layers.trackedBytes + layers.composite.trackedBytes + RECORD_CACHE_BYTES <=
        Math.min(MAX_NATIVE_DECODE_BYTES, layers.growthLimits.maxTransientBytes ?? Infinity);
    if (reuse) layers.encodedRecordBytes = RECORD_CACHE_BYTES;
    else {
      worker?.terminate();
      worker = undefined;
    }
    worker ??= new Worker(new URL("./recovery-worker.ts", import.meta.url), { type: "module" });
    const activeWorker = worker,
      id = ++generation;
    const result = await new Promise<{ data: ArrayBuffer; checksum: number; milliseconds: number }>(
      (resolve, reject) => {
        const abort = () => reject(new Error("Recovery cancelled."));
        cleanup = () => signal.removeEventListener("abort", abort);
        signal.addEventListener("abort", abort, { once: true });
        activeWorker.onerror = (e) =>
          reject(new Error(`Recovery worker failed: ${e.message}. Last checkpoint kept.`));
        activeWorker.onmessage = ({ data: d }) => {
          if (d.id !== id) return;
          if (d.error) reject(new Error(d.error));
          else if (!(d.result?.data instanceof ArrayBuffer))
            reject(new Error("Invalid recovery worker response."));
          else resolve(d.result);
        };
        activeWorker.postMessage({ id, snapshot, reuse }, [
          ...new Set([
            ...projectFieldBuffers(snapshot),
            ...(snapshot.displayPreferences?.references?.map(
              (r) => r.bytes.buffer as ArrayBuffer,
            ) ?? []),
          ]),
        ]);
      },
    );
    if (signal.aborted) throw new Error("Recovery cancelled.");
    if (reuse) {
      worker.onmessage = worker.onerror = null;
      idle = { worker, owner: layers, timeout: setTimeout(evictEncodedRecords, 15000) };
      worker = undefined;
    }
    return { ...result, copyMs, temporaryBytes };
  } finally {
    cleanup();
    signal.removeEventListener("abort", release);
    release();
  }
}
