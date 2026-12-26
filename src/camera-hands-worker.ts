import { FilesetResolver, HandLandmarker } from "@mediapipe/tasks-vision";
import { type HandPinch, measurePinch } from "./camera-hands-pinch";
import { loadCameraModel } from "./camera-model";

export type CameraHandsRequest =
  | { type: "init"; base: string }
  | { type: "frame"; image: ImageData; time: number };
export type CameraHandsReply =
  | { type: "ready" }
  | { type: "hands"; hands: HandPinch[]; time: number }
  | { type: "error"; message: string };

let detector: HandLandmarker | undefined;

self.onmessage = async ({ data }: MessageEvent<CameraHandsRequest>) => {
  try {
    if (data.type === "init") {
      detector = await loadCameraModel(
        FilesetResolver,
        data.base,
        "hand_landmarker.task",
        (files, modelAssetPath) =>
          HandLandmarker.createFromOptions(files, {
            baseOptions: { modelAssetPath, delegate: "CPU" },
            canvas: new OffscreenCanvas(1, 1),
            runningMode: "VIDEO",
            numHands: 2,
            minHandDetectionConfidence: 0.55,
            minHandPresenceConfidence: 0.55,
          }),
      );
      self.postMessage({ type: "ready" } satisfies CameraHandsReply);
      return;
    }
    if (!detector) throw new Error("Hand tracking is unavailable.");
    const { image, time } = data;
    const { landmarks, worldLandmarks } = detector.detectForVideo(image, time);
    const hands: HandPinch[] = [];
    for (let i = 0; i < landmarks.length; i++) {
      const pinch = measurePinch(landmarks[i], worldLandmarks[i] ?? [], image.width, image.height);
      if (pinch) hands.push(pinch);
    }
    self.postMessage({ type: "hands", hands, time } satisfies CameraHandsReply);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    self.postMessage({ type: "error", message } satisfies CameraHandsReply);
  }
};
