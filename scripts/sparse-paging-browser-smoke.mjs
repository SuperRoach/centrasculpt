// Run after npm run build. Uses disposable Chromium storage with a four-page cache.
import "./compile-core.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { openSculptProject } from "../work/test-build/project.mjs";

const port = Number(process.env.SPARSE_PAGING_SMOKE_PORT ?? 5217);
const origin = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, [
  "node_modules/vite/bin/vite.js",
  "preview",
  "--host",
  "127.0.0.1",
  "--port",
  String(port),
  "--strictPort",
]);
let browser;
const status = (page) => page.locator("#paging-status");
const wait = (page, value) => status(page).filter({ hasText: value }).waitFor();
const button = (page, id) => page.locator(`[data-action="${id}"]`);
const metrics = async (page) => JSON.parse(await page.locator("#paging-metrics").textContent());
const dab = async (page, x, y, radius = 6) => {
  await page.locator("#paging-x").fill(String(x));
  await page.locator("#paging-y").fill(String(y));
  await page.locator("#paging-radius").fill(String(radius));
  await button(page, "dab").click();
  await wait(page, "Clay dab complete.");
};
const download = async (page, type, click = () => button(page, type).click()) => {
  try {
    const [result] = await Promise.all([page.waitForEvent("download"), click()]);
    return readFile(await result.path());
  } catch (error) {
    throw new Error(
      `Download failed (${type}): ${await status(page).or(page.locator("#project-message")).textContent()}`,
      { cause: error },
    );
  }
};
function assertExactField(file, reference) {
  for (const bytes of [file, reference]) assert.equal(bytes.readUInt32LE(8), 25);
  const decode = (bytes) => openSculptProject(Uint8Array.from(bytes).buffer).activeLayer.volume;
  const actual = decode(file),
    expected = decode(reference);
  assert.deepEqual(actual.latticeMin, expected.latticeMin);
  assert.deepEqual(actual.dimensions, expected.dimensions);
  const values = (volume) =>
    new Map([...volume.residentPages()].map(([id, data]) => [id, Buffer.from(data.buffer)]));
  const readActual = values(actual),
    readExpected = values(expected);
  const implicit = Buffer.from(new Float32Array(512).fill(expected.defaultValue).buffer);
  for (const id of new Set([...readActual.keys(), ...readExpected.keys()]))
    assert(
      (readActual.get(id) ?? implicit).equals(readExpected.get(id) ?? implicit),
      `Field differs on page ${id}`,
    );
}
async function assertExactMesh(paged, resident) {
  assert.deepEqual(await download(paged, "glb"), await download(resident, "glb"));
  const digests = (page) => page.evaluate(() => window.sparseMeshDigests);
  const actual = await digests(paged);
  assert(actual.length > 0);
  assert.deepEqual(actual, await digests(resident));
}
async function directoryFiles(page, projectId = "paging-smoke") {
  return page.evaluate(async (id) => {
    const root = await navigator.storage.getDirectory();
    const base = await root.getDirectoryHandle("centra-sparse-pages-v1");
    const project = await base.getDirectoryHandle(id);
    const layer = await project.getDirectoryHandle("clay");
    const names = [];
    for await (const [name] of layer.entries()) names.push(name);
    return names.sort();
  }, projectId);
}

try {
  await new Promise((resolve, reject) => {
    server.stdout.on("data", (chunk) => {
      if (chunk.toString().includes(origin)) resolve();
    });
    server.stderr.pipe(process.stderr);
    server.on("error", reject);
    server.on("exit", (code) => reject(new Error(`Preview exited (${code})`)));
  });
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
  });
  const context = await browser.newContext();
  // Capture the production worker's ordered Float32 input before its buffers
  // transfer. Output GLB equality also verifies the downstream export path.
  await context.addInitScript(() => {
    if (typeof Worker === "undefined") return;
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, transfer) {
      if (message.sources) {
        window.sparseMeshDigests = Promise.all(
          message.sources.flatMap((source) =>
            source.chunks.flatMap(({ positions, normals }) =>
              [positions, normals].map(async (values) => {
                const hash = await crypto.subtle.digest("SHA-256", values);
                return Array.from(new Uint8Array(hash));
              }),
            ),
          ),
        );
      }
      return post.call(this, message, transfer);
    };
  });
  const errors = [];
  context.on("page", (page) => page.on("pageerror", (error) => errors.push(error.message)));
  const paged = await context.newPage();
  const resident = await context.newPage();
  const address = `${origin}/paging.html?project=paging-smoke&cache=4`;
  await paged.goto(address);
  await wait(paged, "Ready · OPFS paging.");
  await resident.goto(`${address}&memory`);
  await wait(resident, "Ready · in-memory storage.");
  const initial = await metrics(paged);
  assert(initial.evictedPages > 0);
  assert.equal(initial.residentBytes, 4 * 2048);
  const reference = await download(resident, "native");
  assertExactField(await download(paged, "native"), reference);
  const samples = [];
  for (const [x, y] of [
    [-70, 5],
    [70, -5],
    [0, 5],
    [-70, 7],
  ]) {
    await dab(paged, x, y);
    await dab(resident, x, y);
    samples.push({ paged: await metrics(paged), resident: await metrics(resident) });
  }
  const edited = await download(resident, "native");
  assertExactField(await download(paged, "native"), edited);
  for (const [action, label] of [
    ["undo", "Undo"],
    ["redo", "Redo"],
  ]) {
    for (const page of [paged, resident]) {
      await button(page, action).click();
      await wait(page, `${label} complete.`);
    }
    assertExactField(await download(paged, "native"), await download(resident, "native"));
  }
  await assertExactMesh(paged, resident);

  // Cancel after the writer has run, before committing its history entry.
  await paged.locator("#paging-y").fill("9");
  await paged.evaluate(() => {
    const status = document.querySelector("#paging-status");
    const observer = new MutationObserver(() => {
      if (status.textContent !== "Submitting Clay mesh…") return;
      observer.disconnect();
      document.querySelector('[data-action="cancel"]').click();
    });
    observer.observe(status, { childList: true });
  });
  await button(paged, "dab").click();
  await wait(paged, "Operation cancelled.");
  assertExactField(await download(paged, "native"), edited);
  await assertExactMesh(paged, resident);
  await paged.locator("#paging-x").fill("95");
  await button(paged, "dab").click();
  await wait(paged, "This dab needs lattice growth.");
  assertExactField(await download(paged, "native"), edited);

  // Queue portable save during prefetch; the archive must include the finished dab.
  await paged.locator("#paging-x").fill("35");
  await paged.locator("#paging-y").fill("5");
  const queued = await download(paged, "native", () =>
    paged.evaluate(() => {
      document.querySelector('[data-action="dab"]').click();
      document.querySelector('[data-action="native"]').click();
    }),
  );
  await dab(resident, 35, 5);
  const committed = await download(resident, "native");
  assertExactField(queued, committed);
  await button(paged, "library").click();
  await wait(paged, "Saved in Project Library.");
  await button(paged, "checkpoint").click();
  await wait(paged, "Checkpoint 2 committed.");
  const settled = await metrics(paged);
  assert(settled.misses > initial.misses && settled.evictedPages > 0);

  await paged.reload();
  await wait(paged, "Restored sparse checkpoint.");
  assertExactField(await download(paged, "native"), committed);
  await assertExactMesh(paged, resident);

  const files = await directoryFiles(paged);
  assert(files.some((name) => name.startsWith("-")));
  for (const x of [-70, -44, -16, 14, 48, 70]) await dab(paged, x, 12, 9);
  await button(paged, "checkpoint").click();
  const interrupted = await paged.evaluate(async (previous) => {
    const root = await navigator.storage.getDirectory();
    const base = await root.getDirectoryHandle("centra-sparse-pages-v1");
    const project = await base.getDirectoryHandle("paging-smoke");
    const layer = await project.getDirectoryHandle("clay");
    const status = document.querySelector("#paging-status");
    while (status.textContent === "Writing sparse checkpoint…") {
      for await (const [name] of layer.entries()) {
        if (name.endsWith(".page") && !previous.includes(name)) {
          document.querySelector('[data-action="cancel"]').click();
          return true;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    return false;
  }, files);
  assert(interrupted, "Expected cancellation after an OPFS page had been staged");
  await wait(paged, "Operation cancelled.");
  await paged.reload();
  await wait(paged, "Restored sparse checkpoint.");
  assertExactField(await download(paged, "native"), committed);

  const cdp = await context.newCDPSession(paged);
  await dab(paged, 70, 12, 9);
  await cdp.send("Storage.overrideQuotaForOrigin", { origin, quotaSize: 1 });
  await button(paged, "checkpoint").click();
  await wait(paged, /quota|no space/i);
  await cdp.send("Storage.overrideQuotaForOrigin", { origin });
  await paged.reload();
  await wait(paged, "Restored sparse checkpoint.");
  assertExactField(await download(paged, "native"), committed);

  await paged.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const base = await root.getDirectoryHandle("centra-sparse-pages-v1");
    const project = await base.getDirectoryHandle("paging-smoke");
    const layer = await project.getDirectoryHandle("clay");
    const file = await (await layer.getFileHandle("checkpoint-0.json")).getFile();
    const manifest = JSON.parse(await file.slice(64).text());
    const changed = manifest.records.find(({ file }) => file.endsWith(`_${manifest.token}.page`));
    const writable = await (await layer.getFileHandle(changed.file)).createWritable({
      keepExistingData: true,
    });
    await writable.write({
      type: "write",
      position: 50,
      data: new Uint8Array([0x21, 0x37, 0x59, 0x99]),
    });
    await writable.close();
  });
  await paged.reload();
  await wait(paged, "Recovered previous valid sparse checkpoint.");
  assertExactField(await download(paged, "native"), reference);

  const unsupported = await context.newPage();
  await unsupported.addInitScript(() => {
    Object.defineProperty(window, "Worker", { value: undefined });
  });
  await unsupported.goto(`${origin}/paging.html?project=unavailable-smoke&cache=4`);
  await wait(unsupported, "Ready · in-memory storage.");
  assert(await button(unsupported, "checkpoint").isDisabled());
  await dab(unsupported, -70, 5);
  assert.equal((await download(unsupported, "native")).readUInt32LE(8), 25);
  await unsupported.close();

  // The saved v25 archive reopens through the ordinary Project Library.
  const editor = await context.newPage();
  await editor.goto(origin);
  await editor.locator("#project-menu-toggle").click();
  await editor.locator('[data-project-menu="library"]').click();
  await editor
    .getByRole("button", { name: "Open project Sparse Paging (paging-smoke)", exact: true })
    .click();
  await editor
    .locator("#project-message")
    .filter({ hasText: /opened/i })
    .waitFor();
  const reopen = await download(editor, "native", async () => {
    await editor.locator("#project-menu-toggle").click();
    await editor
      .locator("#project-menu")
      .getByRole("button", { name: "Download .form", exact: true })
      .click();
  });
  assertExactField(reopen, committed);
  // A restored checkpoint keeps its own Library revision even after a newer editor save.
  const revisionPage = await context.newPage();
  await revisionPage.goto(`${origin}/paging.html?project=revision-smoke&cache=4`);
  await wait(revisionPage, "Ready · OPFS paging.");
  await button(revisionPage, "library").click();
  await wait(revisionPage, "Saved in Project Library.");
  await button(revisionPage, "checkpoint").click();
  await wait(revisionPage, "Checkpoint 2 committed.");
  await revisionPage.reload();
  await wait(revisionPage, "Restored sparse checkpoint.");
  await button(revisionPage, "library").click();
  await wait(revisionPage, "Saved in Project Library.");
  await button(revisionPage, "checkpoint").click();
  await wait(revisionPage, "Checkpoint 3 committed.");

  const readLibraryPayload = (page) =>
    page.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open("centra-sculpt-library");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        const data = await new Promise((resolve, reject) => {
          const request = db.transaction("payloads").objectStore("payloads").get("revision-smoke");
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", data)));
      } finally {
        db.close();
      }
    });
  const olderPayload = await readLibraryPayload(revisionPage);
  await editor.reload();
  await editor.locator("#project-menu-toggle").click();
  await editor.locator('[data-project-menu="library"]').click();
  await editor
    .getByRole("button", { name: "Open project Sparse Paging (revision-smoke)", exact: true })
    .click();
  await editor
    .locator("#project-message")
    .filter({ hasText: /opened/i })
    .waitFor();
  await editor.locator("#new-layer-contents").selectOption("empty");
  await editor.locator("#new-layer").click();
  await editor
    .locator("#project-message")
    .filter({ hasText: "Independent layer created." })
    .waitFor();
  await editor.locator("#project-menu-toggle").click();
  await editor
    .locator("#project-menu")
    .getByRole("button", { name: "Save in Browser", exact: true })
    .click();
  await editor.locator("#project-message").filter({ hasText: "Saved in this browser." }).waitFor();
  const newerPayload = await readLibraryPayload(revisionPage);
  assert.notDeepEqual(newerPayload, olderPayload);
  await revisionPage.reload();
  await wait(revisionPage, "Restored sparse checkpoint.");
  await button(revisionPage, "library").click();
  await wait(revisionPage, "This save changed in another tab.");
  assert.deepEqual(await readLibraryPayload(revisionPage), newerPayload);
  await revisionPage.close();
  let residentSaved;
  const sustained = [],
    residentEdits = [];
  if (process.argv.includes("--sustained")) {
    const wide = process.argv.includes("--wide");
    const suffix = wide ? "&wide" : "";
    const compareWarm = process.argv.includes("--warm");
    const repeat = process.argv.includes("--repeat");
    const centres = wide
      ? Array.from({ length: 21 }, (_, i) => (((i * 8) % 21) - 10) * 35)
      : [-70, 0, 70, -35, 35];
    const replay = repeat
      ? Array.from({ length: 24 }, (_, i) => [-82 + i, 5, 6 + (i % 3)])
      : Array.from({ length: wide ? 48 : 24 }, (_, i) => [
          centres[i % centres.length],
          (Math.floor(i / centres.length) % 2 ? -1 : 1) * (5 + Math.floor(i / centres.length) * 2),
          6 + (i % 3),
        ]);
    const baseline = await context.newPage();
    await baseline.goto(`${origin}/paging.html?project=sustained-resident&memory${suffix}`);
    await wait(baseline, "Ready · in-memory storage.");
    for (const [x, y, radius] of replay) {
      await dab(baseline, x, y, radius);
      residentEdits.push(await metrics(baseline));
    }
    const expected = await download(baseline, "native");
    const configurations = compareWarm
      ? [
          { target: 16, warm: 0 },
          { target: 16, warm: 64 },
          { target: 80, warm: 0 },
        ]
      : (wide ? [16] : [4, 16, 48]).map((target) => ({ target, warm: 0 }));
    for (const { target, warm } of configurations) {
      const project = `sustained-${target}-${warm}`;
      const url = `${origin}/paging.html?project=${project}&cache=${target}&warm=${warm}${suffix}`;
      const session = await context.newPage();
      await session.goto(url);
      await wait(session, "Ready · OPFS paging.");
      const cold = await metrics(session);
      let stale;
      let original;
      if (target === 4) {
        stale = await context.newPage();
        await stale.goto(url);
        await wait(stale, "Restored sparse checkpoint.");
        original = await download(stale, "native");
      }
      const edits = [],
        checkpoints = [];
      for (const [i, [x, y, radius]] of replay.entries()) {
        await dab(session, x, y, radius);
        edits.push(await metrics(session));
        if ((i + 1) % 4) continue;
        await button(session, "checkpoint").click();
        await wait(session, `Checkpoint ${2 + Math.floor(i / 4)} committed.`);
        const files = (await directoryFiles(session, project)).filter((name) =>
          name.endsWith(".page"),
        ).length;
        const checkpoint = await metrics(session);
        assert(checkpoint.residentBytes <= (target + warm) * 2048);
        assert(checkpoint.warmBytes <= warm * 2048);
        checkpoints.push({ files, recordBytes: files * 2060, ...checkpoint });
        if (stale && i === 11) {
          assertExactField(await download(stale, "native"), original);
          await stale.close();
          stale = undefined;
        }
      }
      const liveRecords = await session.evaluate(async (id) => {
        const root = await navigator.storage.getDirectory();
        const base = await root.getDirectoryHandle("centra-sparse-pages-v1");
        const project = await base.getDirectoryHandle(id);
        const layer = await project.getDirectoryHandle("clay");
        const keep = new Set();
        for (const slot of [0, 1]) {
          const manifest = await (await layer.getFileHandle(`checkpoint-${slot}.json`)).getFile();
          for (const { file } of JSON.parse(await manifest.slice(64).text()).records)
            keep.add(file);
        }
        return keep.size;
      }, project);
      assert.equal(checkpoints.at(-1).files, liveRecords);
      assertExactField(await download(session, "native"), expected);
      await assertExactMesh(session, baseline);
      const missesBeforeReplay = (await metrics(session)).misses;
      const history = [];
      for (const action of ["undo", "redo"]) {
        const label = action === "undo" ? "Undo complete." : "Redo complete.";
        for (let i = 0; i < 6; i++) {
          for (const page of [session, baseline]) {
            await button(page, action).click();
            await wait(page, label);
          }
          history.push({
            action,
            paged: await metrics(session),
            resident: await metrics(baseline),
          });
        }
        assertExactField(await download(session, "native"), await download(baseline, "native"));
        await assertExactMesh(session, baseline);
      }
      if (!compareWarm)
        assert(
          (await metrics(session)).misses > missesBeforeReplay,
          "Replay must reload evicted pages",
        );
      const saved = await metrics(session);
      await session.reload();
      await wait(session, "Restored sparse checkpoint.");
      const reload = await metrics(session);
      assertExactField(await download(session, "native"), expected);
      sustained.push({ target, warm, cold, edits, checkpoints, history, saved, reload });
      await session.close();
    }
    residentSaved = await metrics(baseline);
    await baseline.close();
  }
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify(
      {
        chromium: browser.version(),
        initial,
        samples,
        settled,
        sustained,
        residentEdits,
        residentSaved,
        staleLibrarySaveRefused: true,
        exactField: true,
        exactMesh: true,
        exactGLB: true,
      },
      null,
      2,
    ),
  );
} finally {
  await browser?.close();
  if (server.exitCode === null) {
    server.kill();
    await once(server, "exit");
  }
}
