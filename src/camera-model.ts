import type { FilesetResolver, WasmFileset } from "@mediapipe/tasks-vision";

// Worker only. MediaPipe 1.5 starts a metrics uploader when it creates a task.
// Only permit local model and WASM downloads while creating the task.
const fetchAsset = self.fetch.bind(self);
const assets = new Set<string>();
self.fetch = async (input, init) => {
  const request = new Request(input, { ...init, mode: "same-origin", redirect: "error" });
  if (request.method !== "GET" || !assets.has(request.url))
    throw new Error("Only local camera model assets are allowed.");
  return fetchAsset(request);
};
Object.defineProperty(self, "XMLHttpRequest", { value: undefined });

export async function loadCameraAssets<T>(urls: string[], create: () => Promise<T>) {
  if (urls.some((url) => new URL(url).origin !== self.location.origin))
    throw new Error("Camera model assets must be hosted with this app.");
  for (const url of urls) assets.add(url);
  try {
    return await create();
  } finally {
    assets.clear();
  }
}

// Pass the resolver from each vision worker to keep MediaPipe out of ONNX.
export async function loadCameraModel<T>(
  resolver: typeof FilesetResolver,
  base: string,
  filename: string,
  create: (files: WasmFileset, modelAssetPath: string) => Promise<T>,
) {
  const files = await resolver.forVisionTasks(base, true);
  const modelAssetPath = `${base}/${filename}`;
  return loadCameraAssets([files.wasmBinaryPath, modelAssetPath], () =>
    create(files, modelAssetPath),
  );
}
