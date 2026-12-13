import "./compile-core.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { basename } from "node:path";
import { newClayVolume } from "../work/test-build/clay-volume.mjs";
import { IndependentLayers } from "../work/test-build/independent-layers.mjs";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { openSculptProject, saveSculptProject } from "../work/test-build/project.mjs";
import { captureProject } from "../work/test-build/project-snapshot.mjs";

const settings = {
  mode: "add",
  radius: 0.22,
  strength: 0.35,
  hardness: 0,
  camera: { position: [2.4, 1.7, 3.3], target: [0, 0, 0] },
};
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const dir = "work/phase-11";
mkdirSync(dir, { recursive: true });
const summary = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return Object.fromEntries(
    [50, 95, 99].map((p) => [
      "p" + p,
      Number(sorted[Math.ceil((p * sorted.length) / 100) - 1].toFixed(2)),
    ]),
  );
};
const rows = [];
for (const fixture of [64, 128, ...process.argv.slice(2)]) {
  const project =
    typeof fixture === "number"
      ? createBaseProject(newClayVolume(fixture), settings)
      : openSculptProject(Uint8Array.from(readFileSync(fixture)).buffer);
  const editor = new IndependentLayers(project);
  try {
    const key = editor.recoveryKey(),
      signal = new AbortController().signal;
    let checks = 0;
    const current = () => {
      checks++;
      return editor.recoveryKey() === key;
    };
    const capture = [],
      encode = [],
      decode = [],
      mesh = [];
    let bytes, digest;
    for (let i = -1; i < 5; i++) {
      checks = 0;
      const snap = await captureProject(
        editor,
        project.settings,
        project.displayPreferences,
        project.toolPreferences,
        signal,
        current,
      );
      editor.backgroundBytes = 0;
      assert.equal(snap.snapshot.layers.length, project.layerStack.layers.length);
      const start = performance.now();
      const data = saveSculptProject(project);
      const encoded = performance.now();
      const reopened = openSculptProject(data);
      const opened = performance.now();
      const candidate = new IndependentLayers(reopened);
      const ready = performance.now();
      candidate.dispose();
      bytes = data.byteLength;
      digest = hash(new Uint8Array(data));
      assert.equal(hash(new Uint8Array(saveSculptProject(reopened))), digest);
      if (i >= 0) {
        capture.push(snap.copyMs);
        encode.push(encoded - start);
        decode.push(opened - encoded);
        mesh.push(ready - opened);
      }
    }
    rows.push({
      fixture: typeof fixture === "number" ? "Starter " + fixture : basename(fixture),
      capture: summary(capture),
      encode: summary(encode),
      decode: summary(decode),
      mesh: summary(mesh),
      checks,
      bytes,
      digest,
    });
  } finally {
    editor.dispose();
  }
}
const report = {
  revision: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  diff: hash(execFileSync("git", ["diff", "HEAD"])),
  cpu: cpus()[0].model,
  node: process.version,
  scope:
    "Node ms. One warmup, five repeats. Capture uses editor recoveryKey. Codec and editor setup exclude IndexedDB, renderer and user interaction.",
  rows,
};
writeFileSync(process.env.STUDIO_REPORT ?? dir + "/studio.json", JSON.stringify(report, null, 2));
console.table(
  rows.map((r) => ({
    fixture: r.fixture,
    checks: r.checks,
    bytes: r.bytes,
    ...Object.fromEntries(["capture", "encode", "decode", "mesh"].map((k) => [k, r[k].p50])),
  })),
);
