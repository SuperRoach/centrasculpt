# Optional camera models

Pliant loads the files for each camera feature from the same site as the editor when you turn that feature on. The camera workers run locally. The browser can cache these files for offline use.

## People and hands

- [Google MediaPipe Selfie Segmenter](https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/1/selfie_segmenter.tflite), square float16, revision 1. The file is unchanged.
- [Google MediaPipe Hand Landmarker](https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task), float16, revision 1. The file is unchanged.
- [MediaPipe Tasks Vision](https://github.com/google-ai-edge/mediapipe) provides the browser runtime. The build includes its Apache 2.0 license and notices in LICENSE.txt and NOTICE.txt in this folder.

## Scene depth

[Depth Anything V2 Small](https://github.com/DepthAnything/Depth-Anything-V2) estimates relative depth from a single image. It does not measure distances in millimetres. The [ONNX Community conversion](https://huggingface.co/onnx-community/depth-anything-v2-small) provides the quantized model under Apache 2.0. See LICENSE.txt in the built app.

The file `onnx/model_quantized.onnx` is split into `depth-v2-a.bin` followed by `depth-v2-b.bin` to fit static hosting file limits. The worker joins them in memory without changing the weights. The complete file has SHA-256 digest `fcf51f1b230362b28690bb9d1809bf0431f29cad20534e3f589bd7285547f20d`.

[ONNX Runtime Web](https://github.com/microsoft/onnxruntime) runs the model with one WebAssembly thread. See [Microsoft's MIT license](onnxruntime-LICENSE.txt).
