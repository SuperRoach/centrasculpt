import { FilesetResolver, ImageSegmenter } from "@mediapipe/tasks-vision";
import { loadCameraModel } from "./camera-model";
import { PersonMask } from "./camera-person-mask";

export type CameraPeopleRequest =
  | { type: "init"; base: string }
  | { type: "frame"; image: ImageData; time: number };

export type CameraPeopleReply =
  | { type: "ready" }
  | {
      type: "mask";
      width: number;
      height: number;
      confidence: Uint8Array<ArrayBuffer>;
      time: number;
    }
  | { type: "error"; message: string };

function load(base: string) {
  return loadCameraModel(
    FilesetResolver,
    base,
    "selfie_segmenter.tflite",
    (files, modelAssetPath) =>
      ImageSegmenter.createFromOptions(files, {
        baseOptions: { modelAssetPath, delegate: "CPU" },
        canvas: new OffscreenCanvas(1, 1),
        runningMode: "VIDEO",
        outputConfidenceMasks: true,
        outputCategoryMask: false,
      }),
  );
}

let segmenter: ImageSegmenter | undefined;
const filter = new PersonMask();
let square: OffscreenCanvasRenderingContext2D | null = null;

self.onmessage = async ({ data }: MessageEvent<CameraPeopleRequest>) => {
  try {
    if (data.type === "init") {
      segmenter = await load(data.base);
      self.postMessage({ type: "ready" } satisfies CameraPeopleReply);
      return;
    }
    if (!segmenter) throw new Error("Camera segmentation is unavailable.");
    const { image, time } = data;
    // Preserve human proportions on narrow screens. Feed the square model
    // the centred, padded frame and crop its prediction back to the viewport.
    const { width, height } = image;
    const side = Math.max(width, height);
    const left = Math.floor((side - width) / 2),
      top = Math.floor((side - height) / 2);
    if (!square || square.canvas.width !== side) {
      square = new OffscreenCanvas(side, side).getContext("2d", { alpha: false });
    }
    if (!square) throw new Error("Camera frame processing unavailable.");
    square.fillStyle = "#777";
    square.fillRect(0, 0, side, side);
    square.putImageData(image, left, top);
    segmenter.segmentForVideo(square.canvas, time, ({ confidenceMasks }) => {
      // The square SelfieSegmenter has one foreground channel. MediaPipe
      // owns its memory until this callback returns.
      const mask = confidenceMasks?.[0];
      if (!mask) throw new Error("Camera segmentation returned no mask.");
      if (mask.width !== side || mask.height !== side)
        throw new Error("Unexpected camera mask dimensions.");
      const values = mask.getAsFloat32Array();
      const visible = new Float32Array(width * height);
      for (let y = 0; y < height; y++) {
        const start = (top + y) * side + left;
        visible.set(values.subarray(start, start + width), y * width);
      }
      const confidence = filter.extract(visible, width, height);
      const reply: CameraPeopleReply = { type: "mask", width, height, confidence, time };
      self.postMessage(reply, { transfer: [confidence.buffer] });
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    self.postMessage({ type: "error", message } satisfies CameraPeopleReply);
  }
};
