// Production bundle with local-only timing probes. Keep fixtures and output under work/.
import "./compile-core.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { loadavg } from "node:os";
import { chromium } from "@playwright/test";
import { build, preview } from "vite";

const { newProjectData } = await import("../work/test-build/project-workflow.mjs");
const { openSculptProject, saveSculptProject } = await import("../work/test-build/project.mjs");

const dir = "work/phase-11-4",
  outDir = dir + (process.env.SAVE_PROFILE_INDEX ? "/indexed" : "/profile"),
  port = Number(process.env.SAVE_PROFILE_PORT ?? 53941);
const label = process.argv[2] ?? "sample";
assert.match(label, /^[\w-]+$/);
const probes = {
  "main.ts": [
    ["const project = hydrateProject(snapshot);", 'window.stamp("hydrate"); $&'],
    ['progress("Rebuilding viewport meshes…");', 'window.stamp("mesh"); $&'],
    ["candidate.viewMode =", 'window.stamp("preview"); $&'],
    ["references.clear();\n    referenceEditor?.finish();", 'window.stamp("publish"); $&'],
    ["layers = candidate;", "$& window.observeScene(layers);"],
    ["ui.projectBusy(false);\n    projectFile.value", 'window.stamp("editable"); $&'],
  ],
  "project-browser.ts": [["this.lastSave = {", 'window.stamp("commit"); $&']],
  "recovery.ts": [
    [
      "await this.store.write(record, encoded.data, abort.signal);",
      '$& window.stamp("checkpoint");',
    ],
  ],
  "recovery-client.ts": [
    [
      "return { ...result, copyMs, temporaryBytes };",
      "window.samples.push({copyMs,temporaryBytes}); $&",
    ],
  ],
  "project-encoder.ts": [
    ["validateBooleanGraph(project.layerStack.layers);", 'performance.mark("validation"); $&'],
    ["const buffer = new ArrayBuffer(", 'performance.mark("pack"); $&'],
    ["return buffer;", 'performance.mark("packed"); $&'],
  ],
  "project-decoder.ts": [
    ["const view = new DataView(buffer),", 'performance.mark("decode"); $&'],
    ["const plans = records.map", 'performance.mark("plans"); $&'],
    ["return project;", 'performance.mark("decoded"); $&'],
  ],
};
function instrument() {
  return {
    name: "profile-native",
    enforce: "pre",
    transform(code, id) {
      const name = id.split("/").pop();
      if (!id.includes("/src/")) return;
      if (
        process.env.SAVE_PROFILE_INDEX &&
        [
          "main.ts",
          "mesh.ts",
          "project-encoder.ts",
          "project-validation.ts",
          "project-browser.ts",
          "project-library.ts",
          "recovery-client.ts",
          "recovery-worker.ts",
          "recovery-store.ts",
          "independent-layers.ts",
          "assembly-tools.ts",
          "compositor.ts",
        ].includes(name)
      ) {
        code = execFileSync("git", ["show", ":src/" + name], { encoding: "utf8" });
      }
      // Optional controlled comparison: keep the last WebGL frame behind a
      // static Library dialog and suppress redundant desktop draws after
      // first surface on BOTH builds. UI, timers and workers still run.
      if (name === "main.ts" && process.env.SAVE_PROFILE_HOLD) {
        code = code
          .replace(
            "renderer.setAnimationLoop((now, frame) => {",
            "$& if(projectLoadAbort && libraryDialog.open)return;",
          )
          .replace(
            "enclosure.renderDesktop(() => renderer.render(scene, camera), grid);",
            "if(!window.drawn) $&",
          );
      }
      for (const [match, replacement] of probes[name] ?? []) {
        assert(code.includes(match), name + " " + match);
        code = code.replace(match, replacement);
      }
      if (name === "main.ts")
        code = code
          .replace("openingView.preview(candidate);", "window.observeScene(candidate); $&")
          .replace(
            "const checkStaging = () => {",
            "$& window.staged=Math.max(window.staged||0,candidate.trackedBytes+candidate.composite.trackedBytes+layers.trackedBytes+layers.composite.trackedBytes);",
          );
      if (name === "main.ts")
        code += `
window.probe=()=>({editor:layers,browser:projectBrowser,ready:recoveryReady(),recovery,camera});
window.observeScene=(editor)=>{
 if(window.times.surface)return;
 window.drawn=false;
 const times=window.times; const seen=()=>{ if(window.times===times&&!times.surface){window.drawn=true;window.stamp("surface");} };

 for(const root of [editor.group,editor.composite.group]){
 const draw=()=>root.traverse(o=>{if(o.isMesh&&!o.probed){o.probed=true;const f=o.onAfterRender;o.onAfterRender=function(...a){seen();return f.apply(this,a)}}});
 draw();const timer=setInterval(()=>{if(window.times.surface||layers!==editor)clearInterval(timer);else draw()},16);
 }
};`;
      if (["library-worker.ts", "recovery-worker.ts"].includes(name))
        code += `
const original=self.onmessage;
const reply=self.postMessage.bind(self);
self.postMessage=(data,...args)=>{if(!data.progress)data.profile={marks:Object.fromEntries(performance.getEntriesByType("mark").map(e=>[e.name,e.startTime])),end:performance.now()};reply(data,...args)};
self.onmessage=e=>{performance.clearMarks();performance.mark("start");original(e)};`;
      return code;
    },
  };
}
const config = {
  logLevel: "error",
  build: { outDir },
  plugins: [instrument()],
  worker: { plugins: () => [instrument()] },
};
if (!process.env.SAVE_PROFILE_PREBUILT) await build(config);
const server = await preview({
  ...config,
  preview: { host: "127.0.0.1", port, strictPort: true, open: false },
});
let browser;
const rows = [];
try {
  browser = await chromium.launch({
    args: ["--enable-precise-memory-info"],
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
  });
  for (const fixture of process.argv.slice(3)) {
    assert.match(fixture, /^[\w-]+$/);
    const path = dir + "/" + fixture + ".form";
    if (["64", "128"].includes(fixture))
      writeFileSync(
        path,
        new Uint8Array(
          newProjectData(Number(fixture), "sphere", {
            mode: "add",
            radius: 0.22,
            strength: 0.35,
            hardness: 0,
            camera: { position: [2.4, 1.7, 3.3], target: [0, 0, 0] },
          }),
        ),
      );
    const input = readFileSync(path);
    const page = await browser.newPage({ viewport: { width: 900, height: 640 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("pageerror", (e) => console.error(e.message));
    page.on("dialog", (d) => d.accept());
    page.setDefaultTimeout(240000);
    await page.addInitScript(() => {
      const now = () => performance.now();
      window.times = {};
      window.tasks = [];
      window.samples = [];
      window.stamp = (k) => (window.times[k] = now());
      new PerformanceObserver((l) =>
        window.tasks.push(...l.getEntries().map((e) => [e.startTime, e.duration])),
      ).observe({ type: "longtask" });
      const transaction = IDBDatabase.prototype.transaction;
      IDBDatabase.prototype.transaction = function (...args) {
        const t = now(),
          tx = transaction.apply(this, args);
        tx.addEventListener("complete", () =>
          window.samples.push({ db: this.name, mode: tx.mode, ms: now() - t }),
        );
        return tx;
      };
      const read = File.prototype.arrayBuffer;
      File.prototype.arrayBuffer = async function () {
        const t = now(),
          data = await read.call(this);
        window.samples.push({ read: now() - t });
        return data;
      };
      window.Worker = class extends Worker {
        constructor(...args) {
          super(...args);
          this.addEventListener("message", ({ data }) => {
            if (data.profile) {
              const { end, marks: m } = data.profile;
              window.samples.push({
                kind: this.kind,
                transferAndStart: now() - this.t - end + m.start,
                worker: end - m.start,
                validation: m.pack - m.validation,
                pack: m.packed - m.pack,
                decode: m.decoded - m.decode,
                hits: data.result?.hits,
              });
            }
          });
        }
        postMessage(data, ...rest) {
          this.kind = data.kind ?? "save";
          this.t = now();
          super.postMessage(data, ...rest);
        }
      };
      document.addEventListener(
        "click",
        (e) => {
          const b = e.target.closest("button");
          if (b?.id === "header-save") window.stamp("save");
          if (b?.dataset.projectMenu === "download-current") window.stamp("portable");
        },
        true,
      );
      document.addEventListener(
        "change",
        (e) => {
          if (e.target.id === "project-file") window.stamp("import");
        },
        true,
      );
      setInterval(() => {
        if (!window.probe) return;
        const { editor: e } = window.probe();
        window.heap = Math.max(window.heap || 0, performance.memory.usedJSHeapSize);
        window.live = Math.max(window.live || 0, e.trackedBytes + e.composite.trackedBytes);
      }, 50);
    });
    await page.goto("http://127.0.0.1:" + port + "/?" + (process.env.SAVE_PROFILE_QUERY ?? ""));
    await page.waitForFunction(() => window.probe?.().ready);
    for (const run of ["cold", "warm"]) {
      const load = loadavg();
      await page.evaluate(() => {
        performance.clearMarks();
        window.times = {};
        window.tasks = [];
        window.samples = [];
        window.heap = window.live = window.staged = 0;
      });
      const start = performance.now();
      console.log("import", fixture, run);
      await page.locator("#project-file").setInputFiles(path);
      const open = page.locator('[data-library-action="library:open"]');
      await open.click({ timeout: 45000 }).catch(async (error) => {
        console.log(
          await page.evaluate(() => [
            window.times,
            window.probe().browser.status,
            window.probe().browser.busy,
          ]),
        );
        throw error;
      });
      const diagnostics = setInterval(
        async () => console.log(fixture, await page.evaluate(() => window.times).catch(() => null)),
        15000,
      ).unref();
      await page.waitForFunction(
        () =>
          !document.querySelector('[aria-label="Project library"]').open ||
          document.querySelector(".library-status.error"),
      );
      assert.equal(
        await page.locator(".library-status.error").count(),
        0,
        await page.locator('[aria-label="Project library"]').textContent(),
      );
      clearInterval(diagnostics);
      console.log("opened", fixture);
      const automation = performance.now() - start;
      await page.waitForFunction(
        () =>
          window.times.surface &&
          window.times.editable &&
          window.probe().ready &&
          !window.probe().browser.busy,
      );
      console.log("surface");
      await page.locator("#header-save").click();
      await page.waitForFunction(
        () =>
          window.times.commit &&
          !window.probe().browser.busy &&
          window.probe().browser.lastSave.thumbnailMs !== undefined,
      );
      console.log("saved");
      await page.locator("#project-menu-toggle").click();
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.locator('[data-project-menu="download-current"]').click(),
      ]);
      const bytes = readFileSync(await download.path());
      await page.evaluate(() => window.stamp("download"));
      const reopened = openSculptProject(Uint8Array.from(bytes).buffer);
      assert.equal(
        reopened.layerStack.layers.length,
        openSculptProject(Uint8Array.from(input).buffer).layerStack.layers.length,
      );
      // Library import remaps identity. The binary sections and editable
      // layer data must still be lossless on these current-format fixtures.
      const payload = (b) => b.subarray(16 + b.readUInt32LE(12));
      assert(payload(bytes).equals(payload(input)), "Field, channel or reference bytes changed");
      const original = openSculptProject(Uint8Array.from(input).buffer);
      for (const [i, layer] of reopened.layerStack.layers.entries()) {
        const source = original.layerStack.layers[i];
        assert.deepEqual(layer.transform, source.transform);
        assert.deepEqual(layer.primitive, source.primitive);
        assert.equal(layer.visible, source.visible);
        assert.equal(
          layer.assemblyPart?.enclosure?.features?.length,
          source.assemblyPart?.enclosure?.features?.length,
        );
      }
      const assembly = !!reopened.displayPreferences?.assemblyPreview;
      if (!process.env.SAVE_PROFILE_INDEX)
        assert.equal(assembly, !!original.displayPreferences?.assemblyPreview);
      const canonical = saveSculptProject(reopened);
      assert.deepEqual(
        new Uint8Array(saveSculptProject(openSculptProject(canonical))),
        new Uint8Array(canonical),
      );
      await page.waitForFunction(() => window.probe().ready && !window.probe().browser.busy);
      const refusal = await page.evaluate(async () => {
        const { recovery: r } = window.probe();
        r.observe(Date.now(), "profile");
        window.stamp("recover");
        await r.tick(Date.now() + 10000 * (1 + r.records.length), true);
        if (!window.times.checkpoint) {
          if (!r.warning.includes("memory safety estimate"))
            throw Error("No checkpoint " + r.warning);
          window.stamp("refused");
          return r.warning;
        }
      });
      const data = await page.evaluate(() => ({
        manual: performance
          .getEntriesByType("mark")
          .filter((mark) => ["validation", "pack", "packed"].includes(mark.name))
          .map((mark) => [mark.name, mark.startTime]),
        times: window.times,
        tasks: window.tasks,
        samples: window.samples,
        heap: window.heap,
        live: window.live,
        staged: window.staged,
        ...window.probe().browser.lastSave,
      }));
      assert.deepEqual(errors, []);
      const row = {
        assembly,
        refusal,
        fixture,
        run,
        load,
        automation,
        index: !!process.env.SAVE_PROFILE_INDEX,
        hold: !!process.env.SAVE_PROFILE_HOLD,
        query: process.env.SAVE_PROFILE_QUERY,
        ...data,
      };
      rows.push(row);
      console.log(fixture, run, Math.round(automation), data.times);
      writeFileSync(dir + "/" + label + ".json", JSON.stringify(rows, null, 2));
    }
    await page.close();
  }
} finally {
  await browser?.close();
  await server.close();
}
