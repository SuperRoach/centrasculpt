import runtime from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";
import { env, InferenceSession, Tensor } from "onnxruntime-web/wasm";
import { loadCameraAssets } from "./camera-model";
import type { CameraPeopleReply, CameraPeopleRequest } from "./camera-people-worker";

let session: InferenceSession | undefined;
const mean = [0.485, 0.456, 0.406];
const deviation = [0.229, 0.224, 0.225];

async function download(url: string) {
  const response = await fetch(url);
  if (!response.ok) throw new Error("Could not load the local depth model.");
  return new Uint8Array(await response.arrayBuffer());
}

function load(base: string) {
  const wasm = new URL(runtime, self.location.href).href;
  const parts = [`${base}/depth-v2-a.bin`, `${base}/depth-v2-b.bin`];
  return loadCameraAssets([wasm, ...parts], async () => {
    env.wasm.numThreads = 1;
    env.wasm.proxy = false;
    env.wasm.wasmPaths = { wasm };
    const [a, b] = await Promise.all(parts.map(download));
    const bytes = new Uint8Array(a.length + b.length);
    bytes.set(a);
    bytes.set(b, a.length);
    return InferenceSession.create(bytes, { executionProviders: ["wasm"] });
  });
}

// Pixel-centred bilinear sampling works for interleaved RGBA and scalar depth.
function sample(
  data: Uint8ClampedArray | Float32Array,
  width: number,
  height: number,
  x: number,
  y: number,
  stride = 1,
  channel = 0,
) {
  const u = Math.min(width - 1, Math.max(0, x));
  const v = Math.min(height - 1, Math.max(0, y));
  const left = Math.floor(u),
    top = Math.floor(v);
  const a = channel + (top * width + left) * stride;
  const b = left + 1 < width ? a + stride : a;
  const row = top + 1 < height ? width * stride : 0;
  const dx = u - left,
    dy = v - top;
  return (
    (data[a] * (1 - dx) + data[b] * dx) * (1 - dy) +
    (data[a + row] * (1 - dx) + data[b + row] * dx) * dy
  );
}

async function estimate(model: InferenceSession, image: ImageData) {
  const { width, height, data } = image;
  const confidence = new Uint8Array(width * height);
  // Depth Anything accepts a grid of 14px patches. Keep the visible aspect
  // ratio with at most twelve patches on the long side.
  const dimension = (size: number) =>
    14 * Math.max(1, Math.round((12 * size) / Math.max(width, height)));
  const w = dimension(width),
    h = dimension(height);
  const count = w * h;
  const input = new Float32Array(3 * count);
  let variance = 0;
  for (let c = 0; c < 3; c++) {
    let sum = 0,
      squares = 0;
    for (let y = 0; y < h; y++) {
      const v = ((y + 0.5) * height) / h - 0.5;
      for (let x = 0; x < w; x++) {
        const u = ((x + 0.5) * width) / w - 0.5;
        const value = sample(data, width, height, u, v, 4, c);
        sum += value;
        squares += value * value;
        input[c * count + y * w + x] = (value / 255 - mean[c]) / deviation[c];
      }
    }
    variance += squares / count - (sum / count) ** 2;
  }
  // A blank lens can still produce a spurious gradient in predicted depth.
  if (variance < 3 * 3 ** 2) return confidence;
  const pixels = new Tensor("float32", input, [1, 3, h, w]);
  let depth: Tensor | undefined;
  try {
    depth = (await model.run({ pixel_values: pixels })).predicted_depth;
    const values = depth.data;
    if (
      !(values instanceof Float32Array) ||
      values.length !== count ||
      depth.dims[1] !== h ||
      depth.dims[2] !== w
    )
      throw new Error("Unexpected camera depth dimensions.");
    // Inverse depth has no fixed scale. Ignore isolated peaks and avoid
    // stretching small noise on a flat wall across the full foreground range.
    const sorted = values.slice().sort();
    const trim = Math.floor(count * 0.02);
    const low = sorted[trim],
      high = sorted[count - trim - 1];
    const range = high - low;
    if (!Number.isFinite(range) || range < Math.max(1e-5, Math.abs(high) * 0.03)) return confidence;
    for (let y = 0; y < height; y++) {
      const v = ((y + 0.5) * h) / height - 0.5;
      for (let x = 0; x < width; x++) {
        const u = ((x + 0.5) * w) / width - 0.5;
        const relative = (sample(values, w, h, u, v) - low) / range;
        confidence[y * width + x] = Math.round(255 * Math.max(0, Math.min(1, relative)));
      }
    }
    return confidence;
  } finally {
    pixels.dispose();
    depth?.dispose();
  }
}

self.onmessage = async ({ data }: MessageEvent<CameraPeopleRequest>) => {
  try {
    if (data.type === "init") {
      session = await load(data.base);
      self.postMessage({ type: "ready" } satisfies CameraPeopleReply);
      return;
    }
    if (!session) throw new Error("Camera depth is unavailable.");
    const { image, time } = data;
    const confidence = await estimate(session, image);
    const reply: CameraPeopleReply = {
      type: "mask",
      width: image.width,
      height: image.height,
      confidence,
      time,
    };
    self.postMessage(reply, { transfer: [confidence.buffer] });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    self.postMessage({ type: "error", message } satisfies CameraPeopleReply);
  }
};
