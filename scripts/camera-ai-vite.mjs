import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";

// Ship only the module-worker runtime. Keep these large optional files out
// of the initial offline install and serve the exact same files in development.
const directory = dirname(createRequire(import.meta.url).resolve("@mediapipe/tasks-vision"));
const files = new Map([
  ["vision_wasm_module_internal.js", "wasm/vision_wasm_module_internal.js"],
  ["vision_wasm_module_internal.wasm", "wasm/vision_wasm_module_internal.wasm"],
  ["LICENSE.txt", "LICENSE"],
  ["NOTICE.txt", "NOTICE"],
]);
export const cameraFiles = [
  "camera-ai/hand_landmarker.task",
  "camera-ai/depth-v2-a.bin",
  "camera-ai/depth-v2-b.bin",
  "camera-ai/selfie_segmenter.tflite",
  ...[...files.keys()].filter((name) => !name.endsWith(".txt")).map((name) => "camera-ai/" + name),
];

export function cameraAIPlugin() {
  return {
    name: "pliant-camera-ai",
    async generateBundle() {
      for (const [name, file] of files) {
        this.emitFile({
          type: "asset",
          fileName: "camera-ai/" + name,
          source: await readFile(resolve(directory, file)),
        });
      }
    },
    configureServer(server) {
      server.middlewares.use("/camera-ai", async (req, res, next) => {
        const name = req.url?.split("?", 1)[0].slice(1);
        const path = files.get(name);
        if (!path) return next();
        try {
          res.setHeader(
            "Content-Type",
            name.endsWith(".wasm")
              ? "application/wasm"
              : name.endsWith(".js")
                ? "text/javascript"
                : "text/plain",
          );
          res.end(await readFile(resolve(directory, path)));
        } catch (error) {
          next(error);
        }
      });
    },
  };
}
