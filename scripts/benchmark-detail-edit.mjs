import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { openSculptProject } from "../work/test-build/project.mjs";
import { TransformPreview } from "../work/test-build/transform-preview.mjs";

const layers = new IndependentLayers(
  openSculptProject(Uint8Array.from(readFileSync(process.argv[2])).buffer),
);
const c = layers.composite,
  view = new TransformPreview();
c.setQuality(128);
layers.select(layers.project.layerStack.layers.find((l) => l.detail).id);
async function publish() {
  const start = performance.now();
  do {
    if (!(await c.rebuild(true))) throw Error("No publication");
    const hash = createHash("sha256").update(c.volume.values);
    for (const { geometry: g } of c.mesher.snapshotUpdates())
      for (const name of ["position", "normal", "color"])
        if (g.getAttribute(name)) hash.update(g.getAttribute(name).array);
    console.log(
      JSON.stringify({ ...c.stats, wall: performance.now() - start, hash: hash.digest("hex") }),
    );
  } while (c.pending);
}
await publish();
for (const z of [0.44, -0.44]) {
  layers.beginStroke();
  const start = performance.now();
  for (let i = 0; i < 11; i++) {
    layers.applyStrokeLocal({ x: 0, y: i * 0.15 - 0.75, z }, 0.32, "add", 1, 1 / 90, 0.5);
    view.sync(layers, true);
  }
  layers.finishStroke();
  view.sync(layers, true);
  const brush = performance.now() - start;
  while (layers.active.mesher.pendingChunks) layers.active.rebuild();
  console.log({ brush, withMesh: performance.now() - start });
  await publish();
}
layers.dispose();
