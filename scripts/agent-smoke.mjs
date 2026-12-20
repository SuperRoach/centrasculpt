// Actual browser + stdio MCP smoke, isolated browser profile and configurable unused Vite port.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { chromium } from "@playwright/test";

import { pi5Features, pi5Parameters } from "./fixtures/pi5-enclosure.mjs";

const followup = process.argv.includes("--followup");
const pi5 = process.argv.includes("--pi5") || followup;
const sparsePersistence = process.argv.includes("--sparse-bake");
async function loadSparseBakeFixture(page) {
  await import("./compile-core.mjs");
  const { newClayVolume } = await import("../work/test-build/clay-volume.mjs");
  const { LayerStack, SculptProject, SdfLayer } = await import("../work/test-build/layers.mjs");
  const { evaluatePrimitive } = await import("../work/test-build/parametric-primitive.mjs");
  const { saveSculptProject } = await import("../work/test-build/project.mjs");
  const layer = (primitive, name, order) => {
    const steps = evaluatePrimitive(primitive, 33, 63 ** 3);
    let next = steps.next();
    while (!next.done) next = steps.next();
    return new SdfLayer(next.value, { primitive, name, order });
  };
  const body = layer(
    { kind: "box", width: 0.5, height: 0.35, depth: 0.5 },
    "Sparse Bake source",
    0,
  );
  const cutter = layer({ kind: "cylinder", diameter: 0.13, height: 0.5 }, "Sparse Bake cutter", 1);
  body.booleanModifiers = [
    { id: "fixture-cut", sourceId: cutter.id, operation: "difference", enabled: true },
  ];
  const starter = new SdfLayer(newClayVolume(64), { name: "Default sparse starter", order: 2 });
  const project = new SculptProject(new LayerStack([body, cutter, starter], body.id), {
    mode: "add",
    radius: 0.22,
    strength: 0.8,
    hardness: 0.6,
    camera: { position: [2.4, 1.7, 3.3], target: [0, 0, 0] },
  });
  await page.locator("#project-file").setInputFiles({
    name: "Sparse Bake fixture.form",
    mimeType: "application/octet-stream",
    buffer: Buffer.from(saveSculptProject(project)),
  });
  await page.locator('[data-library-action="library:open"]').click();
  await page
    .locator("#project-message")
    .filter({ hasText: /^Opened / })
    .waitFor();
  await page.locator('[data-surface-view="separate"]').click();
}

const port = Number(process.env.AGENT_SMOKE_PORT ?? 5197);
const hostnameValue = hostname().toLowerCase();
const machineLocalHostname = hostnameValue.endsWith(".local")
  ? hostnameValue
  : `${hostnameValue}.local`;
const origin = `http://${process.env.AGENT_SMOKE_HOST ?? machineLocalHostname}:${port}`;
const output = process.env.AGENT_SMOKE_REPORT ?? "work/phase-7-3";
await mkdir(output, { recursive: true });
const waitUntil = async (check, message) => {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(message);
};
function start(agent) {
  const child = spawn(
    process.execPath,
    [
      "node_modules/vite/bin/vite.js",
      "--host",
      sparsePersistence ? "127.0.0.1" : "0.0.0.0",
      "--port",
      `${port}`,
    ],
    {
      env: {
        ...process.env,
        CENTRA_AGENT: agent ? "1" : "0",
        CENTRA_AGENT_DISCOVERY_FILE: resolve(output, "smoke-session.json"),
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let text = "";
  child.stdout.on("data", (data) => {
    text += data;
  });
  child.stderr.on("data", (data) => {
    text += data;
  });
  return { child, text: () => text };
}
async function stop(server) {
  if (server.child.exitCode !== null) return;
  const exited = new Promise((r) => server.child.once("exit", r));
  server.child.kill("SIGTERM");
  await exited;
}
let server = start(true);
let browser, client, normal, smokePage;
smoke: try {
  await waitUntil(
    () => /Agent session: (.+session.json)/.test(server.text()) && server.text().includes("Local:"),
    `Agent Vite failed: ${server.text()}`,
  );
  let sessionFile = server.text().match(/Agent session: (.+session.json)/)[1];
  let session = JSON.parse(await readFile(sessionFile, "utf8"));
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  smokePage = page;
  page.on("console", (entry) => {
    if (entry.type() === "error") console.error("Browser console:", entry.text());
  });
  page.on("requestfailed", (request) =>
    console.error("Browser request:", request.url(), request.failure()?.errorText),
  );
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  assert.equal(
    (await fetch(`${origin}/__centra_agent_session`)).status,
    403,
    "discovery requires explicit request header",
  );
  assert.equal(
    (
      await fetch(`${origin}/__centra_agent_session`, {
        headers: {
          "X-Centra-Agent-Discovery": "1",
          Origin: "https://untrusted.example",
        },
      })
    ).status,
    403,
    "cross-origin discovery refused",
  );
  const discovery = await fetch(`${origin}/__centra_agent_session`, {
    headers: { "X-Centra-Agent-Discovery": "1" },
  });
  assert.equal(discovery.status, 200);
  const browserSession = await discovery.json();
  assert.deepEqual(Object.keys(browserSession), ["token"]);
  assert.equal(new URL(session.url).hostname, "127.0.0.1");
  for (const [path, token, requestOrigin] of [
    ["/approve", browserSession.token, "https://untrusted.example"],
    ["/approve", session.token, origin],
    ["/call", browserSession.token, origin],
  ]) {
    assert.equal(
      (
        await fetch(`${origin}/__centra_agent${path}`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, Origin: requestOrigin },
        })
      ).status,
      403,
      "The editor forwards only same-origin, browser-token requests to browser routes",
    );
  }
  await page.goto(origin);
  if (sparsePersistence) {
    await page.locator("#mesh-info").filter({ hasText: "Sparse" }).waitFor({ state: "attached" });
    await loadSparseBakeFixture(page);
  }
  await page.getByRole("button", { name: "Open local agent access", exact: true }).click();
  await page.getByRole("button", { name: "Approve connection", exact: true }).waitFor();
  for (const viewport of [
    { width: 1440, height: 1000 },
    { width: 390, height: 600 },
    { width: 320, height: 360 },
  ]) {
    await page.setViewportSize(viewport);
    const panel = await page.locator("#local-agent-panel").evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return {
        top: Math.round(rect.top),
        bottom: Math.round(rect.bottom),
        height: Math.round(rect.height),
        viewportHeight: window.innerHeight,
        scrollHeight: element.scrollHeight,
        clientHeight: element.clientHeight,
      };
    });
    assert(
      panel.top >= -1 && panel.bottom <= panel.viewportHeight + 1,
      `Local Agent Access panel exceeds ${viewport.width}×${viewport.height}: ${JSON.stringify(panel)}`,
    );
    assert(
      panel.height <= panel.viewportHeight,
      `panel height exceeds viewport: ${JSON.stringify(panel)}`,
    );
    const panelBox = await page.locator("#local-agent-panel").boundingBox();
    const launcherBox = await page
      .getByRole("button", { name: "Open local agent access", exact: true })
      .boundingBox();
    assert(panelBox && launcherBox, "agent panel and launcher are visible together");
    assert(
      panelBox.width <= (viewport.width <= 640 ? 280 : 310),
      `agent panel stays compact at ${viewport.width}px: ${panelBox.width}px`,
    );
    assert.equal(panelBox.x, launcherBox.x, "panel aligns with the launcher");
    assert.equal(
      launcherBox.y - (panelBox.y + panelBox.height),
      8,
      "panel opens above the launcher",
    );
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  client = new Client({ name: "centra-browser-smoke", version: "1" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [resolve("scripts/agent-mcp.mjs")],
      env: { ...process.env, CENTRA_AGENT_DISCOVERY_FILE: resolve(output, "smoke-session.json") },
      stderr: "pipe",
    }),
  );
  const call = async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    return result.structuredContent;
  };
  assert.equal((await call("scene_summary")).ok, false, "disabled before approval");
  await page.getByRole("button", { name: "Approve connection", exact: true }).click();
  await page.getByText("Connected · read-only", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Dismiss agent access", exact: true }).click();
  await page.getByRole("button", { name: "Open local agent access", exact: true }).waitFor();
  await page.getByRole("button", { name: "Open local agent access", exact: true }).click();
  const before = await call("scene_summary");
  assert(before.ok, JSON.stringify(before));
  const args = {
    expectedRevision: before.revision,
    unit: "mm",
    source: { kind: "box", width: 20, height: 30, depth: 40 },
  };
  assert.equal((await call("create_primitive", args)).ok, false, "read-only rejects writes");
  await page
    .getByRole("checkbox", { name: "Remember editing choice on this browser", exact: true })
    .check();
  await page.getByRole("checkbox", { name: "Allow editing (includes Undo)", exact: true }).check();
  await page.getByRole("button", { name: "Open local agent access", exact: true }).click();
  await page.getByText("Connected · editing allowed", { exact: true }).waitFor();
  if (pi5) {
    const state = await call("get_connection_status");
    assert.equal(state.value.state, "editing");
    const revision = (await call("scene_summary")).revision;
    const request = {
      expectedRevision: revision,
      parameters: pi5Parameters,
      features: pi5Features,
      transactionId: "pi5-browser",
      waitForApply: false,
    };
    await page.getByRole("checkbox", { name: "Review before applying", exact: true }).check();
    assert.equal((await call("create_enclosure", request)).error.code, "review_required");
    await page.getByRole("checkbox", { name: "Review before applying", exact: true }).uncheck();
    const observer = new Client({ name: "centra-observer-smoke", version: "1" });
    await observer.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [resolve("scripts/agent-mcp.mjs"), sessionFile],
        stderr: "pipe",
      }),
    );
    try {
      assert.equal(
        (await observer.callTool({ name: "get_connection_status", arguments: {} }))
          .structuredContent.value.state,
        "editing",
      );
      const started = await call("create_enclosure", request);
      assert(started.ok, JSON.stringify(started));
    } finally {
      await observer.close();
    }
    const activeStatus = (await call("get_connection_status")).value;
    assert.equal(activeStatus.state, "editing");
    const jobs = (await call("list_agent_jobs")).value;
    assert([...jobs.active, ...jobs.recent].some((item) => item.id === request.transactionId));
    if (jobs.active.some((item) => item.id === request.transactionId))
      assert.equal(activeStatus.busy, true);
    let receipt, lastState;
    const expires = Date.now() + 125000;
    while (Date.now() < expires) {
      receipt = await call("get_transaction", { transactionId: request.transactionId });
      const state = receipt.value?.status ?? receipt.error?.message;
      if (state !== lastState) console.log(`Pi 5 transaction: ${state}`);
      lastState = state;
      if (receipt.value?.status && receipt.value.status !== "applying") break;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    assert.equal(receipt.value.status, "committed", JSON.stringify(receipt));
    const result = receipt.value.result;
    assert.equal(result.value.changes.created.length, 20);
    assert.deepEqual(await call("create_enclosure", request), result);
    const { base: baseId, lid: lidId } = result.value.partIds;
    assert.equal((await call("inspect_enclosure", { baseId, lidId })).value.features.length, 8);
    const fit = await call("inspect_parts", {
      expectedRevision: result.revision,
      partA: baseId,
      partB: lidId,
    });
    assert.equal(fit.value.fitAccuracy, "analytic_recipe", JSON.stringify(fit));
    if (followup) {
      const pollArtifact = async (jobId) => {
        const deadline = Date.now() + 305000;
        while (Date.now() < deadline) {
          const status = await call("get_artifact_job", { jobId });
          if (status.value?.state && status.value.state !== "running") return status.value;
          await new Promise((resolve) => setTimeout(resolve, 250));
        }
        throw new Error(`Artifact job ${jobId} did not complete.`);
      };
      const pollTransaction = async (transactionId) => {
        const deadline = Date.now() + 305000;
        while (Date.now() < deadline) {
          const status = await call("get_transaction", { transactionId });
          if (status.value?.status && status.value.status !== "applying") return status.value;
          await new Promise((resolve) => setTimeout(resolve, 250));
        }
        throw new Error(`Transaction ${transactionId} did not complete.`);
      };
      const features = result.value.features;
      const parameters = { ...pi5Parameters, innerWidthMm: 94 };
      const featureChanges = [
        {
          type: "set",
          attachmentId: features[0].sourceIds[0],
          definition: { ...features[0].definition, heightMm: 5 },
        },
        {
          type: "set",
          attachmentId: features[2].sourceIds[0],
          definition: { ...features[2].definition, widthMm: 12 },
        },
        { type: "remove", attachmentId: features[6].sourceIds[0] },
        {
          type: "set",
          definition: { ...features[6].definition, name: "Replacement vent", widthMm: 8 },
        },
      ];
      const refinement = {
        expectedRevision: result.revision,
        baseId,
        lidId,
        parameters,
        featureChanges,
        transactionId: "browser-refine",
        waitForApply: false,
      };
      const previewArgs = {
        jobId: "browser-update-preview",
        capture: {
          type: "enclosure",
          options: {
            expectedRevision: result.revision,
            baseId,
            lidId,
            parameters,
            featureChanges,
            mode: "xray",
          },
        },
      };
      assert((await call("start_preview_job", previewArgs)).ok);
      const jobsWithPreview = (await call("list_agent_jobs")).value;
      assert(
        [...jobsWithPreview.active, ...jobsWithPreview.recent].some(
          (item) => item.id === previewArgs.jobId && item.kind === "artifact",
        ),
      );
      const preview = await pollArtifact(previewArgs.jobId);
      assert.equal(preview.state, "complete", JSON.stringify(preview));
      assert.equal(preview.result.value.renderState, "draft");
      const previewImage = await client.callTool({
        name: "get_preview_image",
        arguments: { jobId: previewArgs.jobId },
      });
      assert(!previewImage.isError, JSON.stringify(previewImage.structuredContent));
      assert(previewImage.content.some((c) => c.type === "image"));
      assert((await call("update_enclosure", refinement)).ok);
      const refined = await pollTransaction(refinement.transactionId);
      assert.equal(refined.status, "committed", JSON.stringify(refined));
      assert.deepEqual(refined.result.value.partIds, result.value.partIds);
      assert.deepEqual(refined.result.value.features[0].sourceIds, features[0].sourceIds);
      assert.deepEqual(await call("update_enclosure", refinement), refined.result);
      const currentRevision = refined.result.revision;
      assert(
        (
          await client.callTool({
            name: "get_preview_image",
            arguments: { jobId: previewArgs.jobId },
          })
        ).isError,
      );
      const captureArgs = {
        jobId: "browser-committed-preview",
        capture: {
          type: "enclosure",
          options: { expectedRevision: currentRevision, baseId, lidId, mode: "xray" },
        },
      };
      assert((await call("start_preview_job", captureArgs)).ok);
      const captured = await pollArtifact(captureArgs.jobId);
      assert.equal(captured.state, "complete", JSON.stringify(captured));
      const imageReply = await client.callTool({
        name: "get_preview_image",
        arguments: { jobId: captureArgs.jobId },
      });
      assert(!imageReply.isError, JSON.stringify(imageReply.structuredContent));
      const png = imageReply.content.find((c) => c.type === "image");
      assert(png);
      await writeFile(`${output}/pi5-refined.png`, Buffer.from(png.data, "base64"));
      const saveArgs = {
        jobId: "browser-background-save",
        expectedRevision: currentRevision,
        name: "Pi 5 refined enclosure",
      };
      assert((await call("start_save_job", saveArgs)).ok);
      const saved = await pollArtifact(saveArgs.jobId);
      assert.equal(saved.state, "complete", JSON.stringify(saved));
      assert.equal(saved.result.value.name, saveArgs.name);
      const nativeArgs = {
        jobId: "browser-native-export",
        expectedRevision: currentRevision,
        format: "form",
      };
      const nativeDownload = page.waitForEvent("download", { timeout: 305000 });
      assert((await call("start_export_job", nativeArgs)).ok);
      const native = await pollArtifact(nativeArgs.jobId);
      assert.equal(native.state, "complete", JSON.stringify(native));
      assert.equal(native.result.value.status, "download_requested");
      await (await nativeDownload).saveAs(`${output}/pi5-refined.form`);
      const retry = await call("start_export_job", nativeArgs);
      assert.equal(retry.value.state, "complete");
      assert.deepEqual(retry.value.result, native.result);
      const stlArgs = {
        jobId: "browser-part-stl",
        expectedRevision: currentRevision,
        format: "stl",
        partId: baseId,
        quality: "fast",
      };
      const stlDownload = page.waitForEvent("download", { timeout: 305000 });
      assert((await call("start_export_job", stlArgs)).ok);
      const stl = await pollArtifact(stlArgs.jobId);
      assert.equal(stl.state, "complete", JSON.stringify(stl));
      assert.equal(stl.result.value.report.boundaryEdges, 0);
      assert.equal(stl.result.value.report.nonManifoldEdges, 0);
      await (await stlDownload).saveAs(`${output}/pi5-refined-base.stl`);
      const jobsAfterExport = (await call("list_agent_jobs")).value;
      assert(
        jobsAfterExport.recent.some(
          (item) => item.id === stlArgs.jobId && item.state === "complete",
        ),
      );
      const undoRefinement = await call("undo", { expectedRevision: currentRevision });
      assert(undoRefinement.ok, JSON.stringify(undoRefinement));
      assert.equal(
        (await call("inspect_enclosure", { baseId, lidId })).value.parameters.innerWidthMm,
        pi5Parameters.innerWidthMm,
      );
      assert((await call("undo", { expectedRevision: undoRefinement.revision })).ok);
      assert.equal((await call("scene_summary")).value.objects, before.value.objects);
      assert.deepEqual(pageErrors, []);
      console.log(
        "PASS: Pi 5 shared connection, background job discovery, async refinement, draft and committed PNG, retained image, named native save/download, STL download, stable retries and one Undo per operation",
      );
      break smoke;
    }
    const capture = await client.callTool({
      name: "capture_enclosure_preview",
      arguments: { expectedRevision: result.revision, baseId, lidId, mode: "xray" },
    });
    assert(!capture.isError, JSON.stringify(capture.structuredContent));
    const png = capture.content.find((item) => item.type === "image");
    assert(png);
    await writeFile(`${output}/pi5-enclosure.png`, Buffer.from(png.data, "base64"));
    const saved = await call("save_current_project", {
      expectedRevision: result.revision,
      name: "Pi 5 enclosure",
    });
    assert(saved.ok, JSON.stringify(saved));
    const download = page.waitForEvent("download");
    const exported = await call("export_current_project", { expectedRevision: result.revision });
    assert(exported.ok, JSON.stringify(exported));
    await (await download).saveAs(`${output}/pi5-enclosure.form`);
    assert((await call("undo", { expectedRevision: result.revision })).ok);
    const after = await call("scene_summary");
    assert.equal(after.value.objects, before.value.objects);
    assert.deepEqual(pageErrors, []);
    console.log(
      "PASS: Pi 5 direct MCP enclosure, 20 sources, fit, PNG, save, native download, idempotent retry and one Undo",
    );
    break smoke;
  }
  if (sparsePersistence) {
    await page.locator('#local-agent-panel[data-state="editing"]').waitFor({ state: "attached" });
    const objects = await call("list_objects");
    assert(objects.ok, JSON.stringify(objects));
    const source = objects.value.find((item) => item.name === "Sparse Bake source");
    assert(source);
    const id = source.id;
    const starter = objects.value.find((item) => item.name === "Default sparse starter");
    assert(starter);
    const duplicate = await call("object_duplicate", {
      id: starter.id,
      expectedRevision: (await call("scene_summary")).revision,
    });
    assert(duplicate.ok, JSON.stringify(duplicate));
    await page.locator("#mesh-info").filter({ hasText: "Sparse" }).waitFor({ state: "attached" });
    const undoDuplicate = await call("undo", { expectedRevision: duplicate.revision });
    assert(undoDuplicate.ok, JSON.stringify(undoDuplicate));
    const bake = await call("boolean_bake", {
      id,
      storage: "sparse",
      expectedRevision: undoDuplicate.revision,
    });
    assert(bake.ok, JSON.stringify(bake));
    await page.locator("#mesh-info").filter({ hasText: "Sparse" }).waitFor({ state: "attached" });
    const undo = await call("undo", { expectedRevision: bake.revision });
    assert(undo.ok, JSON.stringify(undo));
    assert.equal((await call("get_booleans", { id })).value[0].operation, "difference");
    assert.deepEqual(pageErrors, []);
    console.log("PASS: browser-approved stdio MCP sparse Boolean Bake, sparse duplicate and Undo");
    break smoke;
  }
  const nearMM = (actual, expected, tolerance = 1e-9) => {
    assert.equal(actual.length, expected.length);
    expected.forEach((value, axis) => {
      assert(
        Math.abs(actual[axis] - value) <= tolerance,
        `${JSON.stringify(actual)} differs from ${JSON.stringify(expected)} mm`,
      );
    });
  };
  async function precisionPrint() {
    await page.locator('#local-agent-panel[data-state="editing"]').waitFor({ state: "attached" });
    const printRequest = {
      expectedRevision: (await call("scene_summary")).revision,
      transactionId: "smoke-print-taper",
      measureBounds: "$tier",
      steps: [
        {
          as: "tier",
          command: {
            type: "primitive.create",
            unit: "mm",
            source: {
              kind: "tapered-box",
              bottomWidth: 20,
              bottomDepth: 20,
              topWidth: 40,
              topDepth: 25,
              height: 8,
            },
          },
        },
        { command: { type: "object.colour", id: "$tier", colour: "#ee8800" } },
      ],
    };
    const printBatch = await call("apply_changes", printRequest);
    assert(printBatch.ok, JSON.stringify(printBatch));
    const tier = printBatch.value.aliases.tier;
    nearMM(printBatch.value.evaluatedBounds.max, [20, 4, 12.5], 0.5);
    const position = page.getByRole("spinbutton", { name: "Position X (mm)", exact: true });
    await position.fill("11.25");
    await position.press("Enter");
    const positioned = await call("get_object", { id: tier });
    nearMM(positioned.value.worldTransform.positionMM, [11.25, 0, 0]);
    const print = await client.callTool({
      name: "inspect_print_mesh",
      arguments: {
        expectedRevision: positioned.revision,
        objectId: tier,
        direction: [0, 1, 0],
        sectionNormal: [0, 0, 1],
        sectionOffsetMM: 0,
        viewpoint: "underside",
      },
    });
    assert(print.structuredContent.ok, JSON.stringify(print.structuredContent));
    assert(print.structuredContent.value.printInspection.overhang.faces > 0);
    assert(print.structuredContent.value.printInspection.section.segments > 0);
    const printPng = print.content.find((block) => block.type === "image");
    assert.equal(printPng.mimeType, "image/png");
    await writeFile(`${output}/print-inspection.png`, Buffer.from(printPng.data, "base64"));
    const restartScene = await call("list_objects");
    await stop(server);
    await page
      .locator(
        '#local-agent-panel[data-state="reconnecting"], #local-agent-panel[data-state="disconnected"]',
      )
      .waitFor({ state: "attached" });
    await client.close();
    server = start(true);
    await waitUntil(
      () =>
        /Agent session: (.+session.json)/.test(server.text()) && server.text().includes("Local:"),
      "Restarted agent Vite failed",
    );
    client = new Client({ name: "centra-precision-restart", version: "1" });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [resolve("scripts/agent-mcp.mjs")],
        env: { ...process.env, CENTRA_AGENT_DISCOVERY_FILE: resolve(output, "smoke-session.json") },
        stderr: "pipe",
      }),
    );
    await page
      .getByText("Approval required · new agent session", { exact: true })
      .waitFor({ state: "attached" });
    await page.getByRole("button", { name: "Approve connection", exact: true }).click();
    await page.locator('#local-agent-panel[data-state="editing"]').waitFor({ state: "attached" });
    assert.deepEqual(await call("list_objects"), restartScene);
    const receipt = await call("get_transaction", { transactionId: "smoke-print-taper" });
    assert.equal(receipt.value.status, "committed");
    assert.deepEqual(receipt.value.result, printBatch);
    assert.deepEqual(await call("apply_changes", printRequest), printBatch);
    assert.deepEqual(await call("list_objects"), restartScene);
    assert.deepEqual(pageErrors, []);
    console.log(
      "PASS: one MCP batch, browser position in mm, evaluated print report/PNG, and receipt after bridge restart.",
    );
  }
  if (process.argv.includes("--precision-print")) {
    await precisionPrint();
    break smoke;
  }
  // Reload remembers only desired editing mode; connection still requires a fresh explicit click.
  await page.reload();
  await page.getByRole("button", { name: "Open local agent access", exact: true }).click();
  assert.equal(
    await page
      .getByRole("checkbox", { name: "Allow editing (includes Undo)", exact: true })
      .isDisabled(),
    true,
  );
  await page.getByRole("button", { name: "Approve connection", exact: true }).click();
  await page.locator('#local-agent-panel[data-state="editing"]').waitFor({ state: "attached" });
  if (await page.locator("#local-agent-panel").evaluate((node) => node.hidden))
    await page.getByRole("button", { name: "Open local agent access", exact: true }).click();
  assert.equal(
    await page
      .getByRole("checkbox", { name: "Allow editing (includes Undo)", exact: true })
      .isChecked(),
    true,
  );
  assert.equal(await page.locator(".agent-history li").count(), 0);
  args.expectedRevision = (await call("scene_summary")).revision;
  const made = await call("create_primitive", args);
  await page.locator('.agent-history li[data-outcome="committed"]').first().waitFor();
  assert.equal(await page.locator('.agent-history li[data-outcome="committed"]').count(), 1);
  assert(made.ok, JSON.stringify(made));
  const id = made.value.results[0].id;
  const object = await call("get_object", { id });
  assert.deepEqual(object.value.dimensionsMM, [20, 30, 40]);
  assert.equal((await call("scene_summary")).value.objects, before.value.objects + 1);
  assert.equal((await call("create_primitive", args)).error.code, "revision_conflict");
  const moved = await call("move_object", {
    id,
    expectedRevision: object.revision,
    unit: "mm",
    mode: "set",
    translation: [before.value.millimetresPerModelUnit * 1.2, 0, 0],
  });
  assert(moved.ok, JSON.stringify(moved));
  await page
    .getByText(object.value.name, { exact: true })
    .filter({ visible: true })
    .first()
    .waitFor();
  await page.waitForTimeout(2200); // Commit pulse has expired; framing must move the camera, not geometry.
  const canvasBefore = await page.locator("#viewport canvas").first().screenshot();
  const revisionBeforeShow = (await call("scene_summary")).revision;
  const poseBeforeShow = (await call("get_object", { id })).value.worldTransform;
  const latestChange = page.locator('.agent-history li[data-outcome="committed"]').first();
  await latestChange.getByRole("button", { name: "Show me", exact: true }).click();
  await latestChange.getByText("Framed affected objects.", { exact: true }).waitFor();
  const canvasAfter = await page.locator("#viewport canvas").first().screenshot();
  assert(!canvasBefore.equals(canvasAfter), "Show me changes the desktop camera view");
  assert.equal((await call("scene_summary")).revision, revisionBeforeShow);
  assert.deepEqual((await call("get_object", { id })).value.worldTransform, poseBeforeShow);

  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  const rotated = await call("rotate_object", {
    id,
    expectedRevision: moved.revision,
    rotationDegrees: [0, 30, 0],
    mode: "by",
  });
  assert(rotated.ok, JSON.stringify(rotated));
  assert(
    Math.abs(
      (await call("get_object", { id })).value.worldTransform.rotationRadians[1] - Math.PI / 6,
    ) < 1e-8,
  );
  const highlightedImage = await page.screenshot({ path: `${output}/browser-created.png` });
  const expandedPanel = await page.locator("#local-agent-panel").evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return {
      top: Math.round(rect.top),
      bottom: Math.round(rect.bottom),
      height: Math.round(rect.height),
      viewportHeight: window.innerHeight,
      position: style.position,
      insetBlockStart: style.insetBlockStart,
      insetBlockEnd: style.insetBlockEnd,
      maxHeight: style.maxHeight,
      scrollHeight: element.scrollHeight,
      clientHeight: element.clientHeight,
    };
  });
  assert.equal(expandedPanel.position, "fixed", "agent panel stays anchored to the viewport");
  assert(
    expandedPanel.top >= -1 && expandedPanel.bottom <= expandedPanel.viewportHeight + 1,
    `expanded Local Agent Access panel exceeds viewport: ${JSON.stringify(expandedPanel)}`,
  );
  const upperBorderPixels = await page.evaluate(
    async (bytes) => {
      const bitmap = await createImageBitmap(
        new Blob([new Uint8Array(bytes)], { type: "image/png" }),
      );
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext("2d");
      context.drawImage(bitmap, 0, 0);
      bitmap.close();
      // The box's upper silhouette is against studio grey, with no grid behind it.
      const pixels = context.getImageData(700, 250, 150, 30).data;
      let green = 0;
      for (let i = 0; i < pixels.length; i += 4)
        if (
          pixels[i + 1] > 100 &&
          pixels[i + 1] > pixels[i] * 1.25 &&
          pixels[i + 1] > pixels[i + 2] * 1.1
        )
          green++;
      return green;
    },
    [...highlightedImage],
  );
  assert(
    upperBorderPixels > 50,
    `visible green upper border against grey background: ${upperBorderPixels}`,
  );
  await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  const previewRevision = (await call("scene_summary")).revision;
  for (const viewpoint of ["front", "isometric"]) {
    const preview = await client.callTool({
      name: "capture_scene_preview",
      arguments: {
        objectId: id,
        viewpoint,
        width: 384,
        height: 256,
        expectedRevision: previewRevision,
      },
    });
    assert(preview.structuredContent.ok, JSON.stringify(preview.structuredContent));
    const image = preview.content.find((block) => block.type === "image");
    assert.equal(image.mimeType, "image/png");
    const bytes = Buffer.from(image.data, "base64");
    assert.equal(bytes.readUInt32BE(16), 384);
    assert.equal(bytes.readUInt32BE(20), 256);
    assert.equal(bytes.length, preview.structuredContent.value.bytes);
    await writeFile(`${output}/model-${viewpoint}.png`, bytes);
  }
  assert.equal((await call("scene_summary")).revision, previewRevision);
  const updated = await call("update_primitive", {
    ...args,
    id,
    expectedRevision: rotated.revision,
    source: { kind: "box", width: 24, height: 30, depth: 40 },
  });
  assert(updated.ok, JSON.stringify(updated));
  assert.deepEqual((await call("get_object", { id })).value.primitive, {
    kind: "box",
    width: 24,
    height: 30,
    depth: 40,
  });
  assert((await call("undo", { expectedRevision: updated.revision })).ok);
  const restored = await call("get_object", { id });
  assert.deepEqual(restored.value.primitive, args.source);
  assert((await call("undo", { expectedRevision: restored.revision })).ok);
  const unrotated = await call("get_object", { id });
  assert((await call("undo", { expectedRevision: unrotated.revision })).ok);
  const unmoved = await call("get_object", { id });
  assert((await call("undo", { expectedRevision: unmoved.revision })).ok);
  assert.equal((await call("scene_summary")).value.objects, before.value.objects);
  const oldCreate = page
    .locator('.agent-history li[data-outcome="committed"]')
    .filter({ hasText: "Create primitive" })
    .first();
  await oldCreate.getByRole("button", { name: "Show me", exact: true }).click();
  await oldCreate
    .getByText("These objects are hidden, deleted or unavailable.", { exact: true })
    .waitFor();
  const caps = await call("get_capabilities");
  assert(caps.ok);
  assert(caps.value.tools.includes("boolean_create"));
  assert.equal(caps.value.limits.layers, 25);
  const steps = [
    {
      as: "body",
      command: {
        type: "primitive.create",
        unit: "mm",
        source: { kind: "box", width: 30, height: 20, depth: 30 },
      },
    },
    {
      as: "hole",
      command: {
        type: "primitive.create",
        unit: "mm",
        source: { kind: "cylinder", diameter: 8, height: 30 },
      },
    },
    {
      command: { type: "boolean.create", id: "$body", sourceId: "$hole", operation: "difference" },
    },
    { as: "group", command: { type: "group.create", name: "MCP assembly" } },
    { command: { type: "object.parent", id: "$body", parentId: "$group" } },
    { command: { type: "object.rename", id: "$body", name: "Editable body" } },
    { command: { type: "part.define", objectId: "$body", clearanceMM: 0.3 } },
    { command: { type: "part.assign", objectId: "$hole", partId: "$body" } },
  ];
  const revision = (await call("scene_summary")).revision;
  const historyBeforePreview = await page
    .locator('.agent-history li[data-outcome="committed"]')
    .count();
  const preview = await call("dry_run_changes", { expectedRevision: revision, steps });
  assert(preview.ok, JSON.stringify(preview));
  assert.equal(preview.value.geometryValidation, "source_caches_only");
  assert.equal(
    await page.locator('.agent-history li[data-outcome="committed"]').count(),
    historyBeforePreview,
  );
  assert.equal((await call("scene_summary")).revision, revision);
  const proposed = await call("propose_changes", {
    expectedRevision: revision,
    steps,
    title: "Editable enclosure body",
    description:
      "Create a body and cylindrical cutter, subtract the cutter, group and define a printable part.",
  });
  assert(proposed.ok, JSON.stringify(proposed));
  const proposalId = proposed.value.id;
  assert.equal((await call("scene_summary")).revision, revision);
  assert.equal(
    (await call("apply_approved_proposal", { proposalId })).error.code,
    "permission_denied",
  );
  await page.getByRole("button", { name: "Reject proposal", exact: true }).click();
  assert.equal((await call("apply_approved_proposal", { proposalId })).ok, false);
  const replacement = await call("propose_changes", {
    expectedRevision: revision,
    steps,
    title: "Editable enclosure body",
    description: "Revised plan: create body, subtract cutter and group parts.",
  });
  assert(replacement.ok, JSON.stringify(replacement));
  await page.getByRole("button", { name: "Approve this exact plan", exact: true }).click();
  await page.screenshot({ path: `${output}/browser-proposal.png` });
  const batch = await call("apply_approved_proposal", { proposalId: replacement.value.id });
  assert.equal(
    (await call("get_proposal", { proposalId: replacement.value.id })).value.state,
    "applied",
  );
  assert.equal(
    (await call("apply_approved_proposal", { proposalId: replacement.value.id })).ok,
    true,
  );
  assert(batch.ok, JSON.stringify(batch));
  assert.equal(
    await page.locator('.agent-history li[data-outcome="committed"]').count(),
    historyBeforePreview + 1,
  );
  assert.equal(
    await page
      .locator('.agent-history li[data-outcome="committed"]')
      .filter({ hasText: "Editable enclosure body" })
      .count(),
    1,
  );
  const body = batch.value.aliases.body;
  assert.equal((await call("get_booleans", { id: body })).value[0].operation, "difference");
  const diagnostics = await call("get_geometry_diagnostics", { id: body });
  assert(diagnostics.ok, JSON.stringify(diagnostics));
  assert.equal(diagnostics.value.topologyAccuracy, "exact_on_exported_mesh");
  assert((await call("get_hierarchy")).ok);
  const sparseBake = await call("boolean_bake", {
    id: body,
    storage: "sparse",
    expectedRevision: batch.revision,
  });
  assert(sparseBake.ok, JSON.stringify(sparseBake));
  await page.locator('[data-surface-view="separate"]').click();
  await page.locator("#mesh-info").filter({ hasText: "Sparse" }).waitFor({ state: "attached" });
  const undoBake = await call("undo", { expectedRevision: (await call("scene_summary")).revision });
  assert(undoBake.ok, JSON.stringify(undoBake));
  assert.equal((await call("get_booleans", { id: body })).value[0].operation, "difference");
  assert((await call("undo", { expectedRevision: undoBake.revision })).ok);
  assert.equal((await call("scene_summary")).value.objects, before.value.objects);
  // Phase 7.5.1: actual holder challenge through published tools/list and browser consent.
  const holderRevision = (await call("scene_summary")).revision;
  const holderHistory = await page.locator('.agent-history li[data-outcome="committed"]').count();
  const holderSteps = [
    {
      as: "body",
      command: {
        type: "primitive.create",
        unit: "mm",
        source: { kind: "box", width: 90, height: 20, depth: 40 },
      },
    },
    {
      command: {
        type: "object.transform",
        id: "$body",
        unit: "mm",
        transform: { position: [0, 13, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
      },
    },
    {
      as: "base",
      command: {
        type: "primitive.create",
        unit: "mm",
        source: { kind: "box", width: 110, height: 16, depth: 50 },
      },
    },
    {
      command: {
        type: "object.transform",
        id: "$base",
        unit: "mm",
        transform: { position: [0, 4, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
      },
    },
  ];
  for (const [index, x] of [-24, 0, 24].entries()) {
    const alias = `slot${index + 1}`;
    holderSteps.push(
      {
        as: alias,
        command: {
          type: "primitive.create",
          unit: "mm",
          source: { kind: "box", width: 8, height: 22, depth: 14 },
        },
      },
      {
        command: {
          type: "object.transform",
          id: `$${alias}`,
          unit: "mm",
          transform: { position: [x, 13, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
        },
      },
    );
  }
  holderSteps.push(
    { command: { type: "boolean.create", id: "$body", sourceId: "$base", operation: "union" } },
    ...[1, 2, 3].map((index) => ({
      command: {
        type: "boolean.create",
        id: "$body",
        sourceId: `$slot${index}`,
        operation: "difference",
      },
    })),
  );
  const holder = await call("propose_changes", {
    expectedRevision: holderRevision,
    title: "90 mm three-slot holder with 110 mm base",
    description:
      "Create a 90 × 20 × 40 mm editable body, three 8 × 22 × 14 mm cutters at X −24/0/+24 mm, and a 110 × 16 × 50 mm wider base at Y 4 mm. Union the base, subtract each cutter, then inspect evaluated bounds and front/isometric captures.",
    steps: holderSteps,
  });
  assert(holder.ok, JSON.stringify(holder));
  assert.equal(
    (await call("scene_summary")).revision,
    holderRevision,
    "staging leaves scene unchanged",
  );
  assert.equal(
    (await call("list_objects")).value.length,
    before.value.objects,
    "no staged objects appear in editor",
  );
  assert.equal(
    await page.locator('.agent-history li[data-outcome="committed"]').count(),
    holderHistory,
  );
  await page.getByRole("button", { name: "Approve this exact plan", exact: true }).click();
  const appliedHolder = await call("apply_approved_proposal", { proposalId: holder.value.id });
  assert(appliedHolder.ok, JSON.stringify(appliedHolder));
  assert.equal(
    await page.locator('.agent-history li[data-outcome="committed"]').count(),
    holderHistory + 1,
  );
  assert.equal((await call("scene_summary")).value.objects, before.value.objects + 5);
  const holderIds = appliedHolder.value.aliases;
  assert.deepEqual(Object.keys(holderIds).sort(), ["base", "body", "slot1", "slot2", "slot3"]);
  const bodyObject = await call("get_object", { id: holderIds.body });
  nearMM(bodyObject.value.dimensionsMM, [90, 20, 40]);
  const baseObject = await call("get_object", { id: holderIds.base });
  nearMM(baseObject.value.dimensionsMM, [110, 16, 50]);
  for (const [index, x] of [-24, 0, 24].entries()) {
    const cutter = await call("get_object", { id: holderIds[`slot${index + 1}`] });
    nearMM(cutter.value.dimensionsMM, [8, 22, 14]);
    nearMM(cutter.value.worldTransform.positionMM, [x, 13, 0]);
  }
  const holderBooleans = await call("get_booleans", { id: holderIds.body });
  assert.deepEqual(
    holderBooleans.value.map(({ sourceId, operation }) => [sourceId, operation]),
    [
      [holderIds.base, "union"],
      [holderIds.slot1, "difference"],
      [holderIds.slot2, "difference"],
      [holderIds.slot3, "difference"],
    ],
  );
  const evaluatedRevision = (await call("scene_summary")).revision;
  const bounds = await call("get_bounds", { id: holderIds.body });
  assert(bounds.ok, JSON.stringify(bounds));
  const evaluated = await call("get_geometry_diagnostics", { id: holderIds.body });
  assert(evaluated.ok, JSON.stringify(evaluated));
  assert.equal(
    evaluated.value.topologyAccuracy,
    "unsupported",
    "non-print-part diagnostics report their limit",
  );
  let measuredBounds;
  for (const viewpoint of ["front", "isometric"]) {
    const preview = await client.callTool({
      name: "capture_scene_preview",
      arguments: {
        objectId: holderIds.body,
        viewpoint,
        width: 384,
        height: 256,
        expectedRevision: evaluatedRevision,
      },
    });
    assert(preview.structuredContent.ok, JSON.stringify(preview.structuredContent));
    assert.equal(preview.structuredContent.revision, evaluatedRevision);
    const image = preview.content.find((block) => block.type === "image");
    assert.equal(image.mimeType, "image/png");
    const png = Buffer.from(image.data, "base64");
    assert.equal(png.readUInt32BE(16), 384);
    assert.equal(png.readUInt32BE(20), 256);
    assert.equal(png.length, preview.structuredContent.value.bytes);
    assert.equal(preview.structuredContent.value.revision, evaluatedRevision);
    const currentBounds = preview.structuredContent.value.bounds;
    const scaleToMm = preview.structuredContent.value.millimetresPerModelUnit;
    const evaluatedBoundsMM = [currentBounds.min, currentBounds.max].map((point) =>
      point.map((coordinate) => coordinate * scaleToMm),
    );
    nearMM(evaluatedBoundsMM[0], [-55, -4, -25], 1e-4);
    nearMM(evaluatedBoundsMM[1], [55, 23, 25], 1e-4);
    if (measuredBounds) assert.deepEqual(currentBounds, measuredBounds);
    measuredBounds = currentBounds;
    await writeFile(`${output}/holder-${viewpoint}.png`, png);
  }
  assert.equal((await call("scene_summary")).revision, evaluatedRevision);
  const holderUndo = await call("undo", { expectedRevision: evaluatedRevision });
  assert(holderUndo.ok, JSON.stringify(holderUndo));
  assert.equal((await call("scene_summary")).value.objects, before.value.objects);
  assert.equal(
    await page.locator('.agent-history li[data-outcome="committed"]').count(),
    holderHistory + 2,
    "proposal apply and Undo each append a committed activity; Undo does not erase session history",
  );
  assert.equal((await call("get_object", { id: holderIds.body })).error.code, "not_found");
  assert.equal((await call("get_capabilities")).value.limits.layers, 25);
  // Phase 7.2: actual staged desktop authoring, native API reflow, approved attachment edit.
  const enclosureParameters = {
    units: "mm",
    name: "Associative enclosure",
    innerWidthMm: 24,
    innerDepthMm: 20,
    innerHeightMm: 14,
    wallThicknessMm: 3,
    floorThicknessMm: 3,
    cornerRadiusMm: 4,
    lid: { type: "friction-fit", clearanceMm: 0.3, lipDepthMm: 4, thicknessMm: 3 },
  };
  const enclosure = await call("create_enclosure", {
    expectedRevision: (await call("scene_summary")).revision,
    parameters: enclosureParameters,
  });
  assert(enclosure.ok, JSON.stringify(enclosure));
  assert.match(client.getInstructions(), /capture_enclosure_preview/);
  const pair = enclosure.value.partIds;
  const enclosureImage = async (args) => {
    const result = await client.callTool({ name: "capture_enclosure_preview", arguments: args });
    assert(result.structuredContent.ok, JSON.stringify(result.structuredContent));
    assert(result.content.some((item) => item.type === "image"));
    assert.equal(result.structuredContent.value.fitVerified, false);
    return result.structuredContent.value;
  };
  await page.click("#build-layout");
  await page.locator(".enclosure-panel > summary").click();
  await page.getByRole("button", { name: "Edit selected enclosure", exact: true }).click();
  await page.getByText("Cutouts & mounting", { exact: true }).click();
  await page.getByLabel("U from wall centre (mm)", { exact: true }).fill("1");
  const beforeFeature = (await call("scene_summary")).revision;
  await page.getByRole("button", { name: "Preview attachment", exact: true }).click();
  await page.getByRole("button", { name: "Apply attachment", exact: true }).waitFor();
  await waitUntil(
    async () =>
      await page.getByRole("button", { name: "Apply attachment", exact: true }).isEnabled(),
    "Attachment preview not ready",
  );
  assert.equal((await call("scene_summary")).revision, beforeFeature);
  assert((await call("scene_summary")).value.enclosurePreview.pending);
  assert.equal((await call("undo", { expectedRevision: beforeFeature })).error.code, "busy");
  assert(
    (
      await call("set_enclosure_preview_mode", {
        mode: "technical",
        expectedRevision: beforeFeature,
      })
    ).ok,
  );
  await page.screenshot({ path: `${output}/browser-associative-preview.png` });
  await page.getByRole("button", { name: "Apply attachment", exact: true }).click();
  await waitUntil(async () => {
    const r = await call("list_enclosure_features", { baseId: pair.base, lidId: pair.lid });
    return r.ok && r.value.length === 1;
  }, "Attachment did not commit");
  await waitUntil(
    async () => !(await call("scene_summary")).value?.busy,
    "Attachment preview still busy",
  );
  const attachment = (await call("list_enclosure_features", { baseId: pair.base, lidId: pair.lid }))
    .value[0];
  const resized = await call("update_enclosure", {
    expectedRevision: (await call("scene_summary")).revision,
    baseId: pair.base,
    lidId: pair.lid,
    parameters: {
      ...enclosureParameters,
      innerDepthMm: 24,
      wallThicknessMm: 3.5,
      cornerRadiusMm: 4,
    },
  });
  assert(resized.ok, JSON.stringify(resized));
  const proposal = await call("propose_enclosure", {
    expectedRevision: resized.revision,
    title: "Move associated port",
    description: "Keep the front wall association and move U to 2 mm.",
    recipe: {
      type: "feature-set",
      baseId: pair.base,
      lidId: pair.lid,
      attachmentId: attachment.sourceIds[0],
      definition: { ...attachment.definition, uMm: 2 },
    },
  });
  if (proposal.ok) {
    for (const mode of ["technical", "xray"]) {
      const image = await enclosureImage({
        expectedRevision: resized.revision,
        proposalId: proposal.value.id,
        mode,
      });
      assert.equal(image.renderState, "draft");
    }
    const openAccess = page.getByRole("button", {
      name: "Open local agent access",
      exact: true,
    });
    const accessPanel = page.locator("#local-agent-panel");
    if (await accessPanel.evaluate((panel) => panel.hidden)) await openAccess.click();
    await page
      .locator('.agent-proposal [role="status"]')
      .filter({ hasText: "awaiting approval" })
      .waitFor({ state: "visible", timeout: 5000 });
    const approvePlan = page.getByRole("button", {
      name: "Approve this exact plan",
      exact: true,
    });
    assert.equal(await approvePlan.isEnabled(), true, "staged proposal needs browser approval");
    await page.locator(".agent-proposal img").waitFor();
    await approvePlan.click();
    const portApplied = await call("apply_approved_proposal", { proposalId: proposal.value.id });
    assert(portApplied.ok, JSON.stringify(portApplied));
    await enclosureImage({
      expectedRevision: portApplied.revision,
      baseId: pair.base,
      lidId: pair.lid,
      mode: "solid",
    });
    assert.equal(
      (
        await call("get_enclosure_feature", {
          baseId: pair.base,
          lidId: pair.lid,
          attachmentId: attachment.sourceIds[0],
        })
      ).value.definition.uMm,
      2,
    );
  } else {
    assert.match(proposal.error.message, /128 MiB source budget/);
    assert.equal((await call("scene_summary")).revision, resized.revision);
  }
  for (let i = 0; i < (proposal.ok ? 4 : 3); i++)
    assert((await call("undo", { expectedRevision: (await call("scene_summary")).revision })).ok);
  assert.equal((await call("scene_summary")).value.objects, before.value.objects);
  const restartScene = await call("list_objects");
  await page.evaluate(() => {
    window.__centraRestartMarker = "preserve-scene";
  });
  await stop(server);
  await page
    .locator(
      '#local-agent-panel[data-state="reconnecting"], #local-agent-panel[data-state="disconnected"]',
    )
    .waitFor({ state: "attached" });
  await client.close();
  server = start(true);
  await waitUntil(
    () => /Agent session: (.+session.json)/.test(server.text()) && server.text().includes("Local:"),
    "Restarted agent Vite failed",
  );
  sessionFile = server.text().match(/Agent session: (.+session.json)/)[1];
  session = JSON.parse(await readFile(sessionFile, "utf8"));
  client = new Client({ name: "centra-restart-smoke", version: "1" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [resolve("scripts/agent-mcp.mjs")],
      env: { ...process.env, CENTRA_AGENT_DISCOVERY_FILE: resolve(output, "smoke-session.json") },
      stderr: "pipe",
    }),
  );
  assert.equal((await call("scene_summary")).ok, false, "restart needs fresh approval");
  await page
    .getByText("Approval required · new agent session", { exact: true })
    .waitFor({ state: "attached" });
  assert.equal(
    await page.locator("#local-agent-panel").evaluate((node) => node.hidden),
    false,
    "restart offers approval automatically",
  );
  const panel = page.locator("#local-agent-panel");
  if (await panel.evaluate((node) => node.hidden))
    await page.getByRole("button", { name: "Open local agent access", exact: true }).click();
  await page.getByRole("button", { name: "Approve connection", exact: true }).click();
  await page
    .getByText("Connected · editing allowed", { exact: true })
    .waitFor({ state: "attached" });
  assert.equal(
    await page.evaluate(() => window.__centraRestartMarker),
    "preserve-scene",
    "no page reload on restart",
  );
  assert.deepEqual(
    await call("list_objects"),
    restartScene,
    "unsaved scene and revision survive restart",
  );
  await client.close();
  client = undefined;
  await page
    .getByText("Connected · editing allowed", { exact: true })
    .waitFor({ state: "attached" });
  if (await panel.evaluate((node) => node.hidden))
    await page.getByRole("button", { name: "Open local agent access", exact: true }).click();
  await page.getByRole("button", { name: "Revoke access", exact: true }).click();
  assert.equal(await page.locator(".agent-history li").count(), 0);
  // Ordinary editor history remains functional after MCP exits and explicit revocation.
  const redo = page.locator("#redo");
  await redo.click();
  await page
    .getByText("Associative enclosure Base", { exact: true })
    .filter({ visible: true })
    .first()
    .waitFor();
  await page.screenshot({ path: `${output}/browser-disconnected-redo.png` });
  assert.deepEqual(pageErrors, []);
  await stop(server);
  await assert.rejects(readFile(sessionFile), "temporary credentials cleaned on shutdown");
  await assert.rejects(fetch(session.url), "bridge closed on Vite shutdown");
  normal = start(false);
  await waitUntil(() => normal.text().includes("Local:"), "Normal Vite failed");
  const normalRequests = [];
  page.on("request", (request) => normalRequests.push(request.url()));
  await page.goto(origin);
  await page.locator("canvas:visible").first().waitFor();
  assert.equal(
    await page.getByRole("button", { name: "Approve connection", exact: true }).count(),
    0,
  );
  assert(
    !normalRequests.some((url) => /agent-browser|centra-agent/.test(url)),
    "normal startup does not load the browser adapter",
  );
  const assets = await readdir("dist/assets");
  for (const file of assets.filter((name) => name.endsWith(".js"))) {
    const content = await readFile(`dist/assets/${file}`, "utf8");
    for (const marker of [
      session.token,
      "Local agent access (development)",
      "centra-agent",
      "@modelcontextprotocol",
      "Agent activity outlines",
      "centra.agent.editing-choice",
      "capture_scene_preview",
      "capture_enclosure_preview",
      "set_enclosure_preview_mode",
      "preview-image",
      "evaluated-live-display",
    ])
      assert(
        !content.includes(marker),
        `production asset contains agent marker: ${marker.slice(0, 20)}`,
      );
  }
  console.log(
    "PASS: real browser startup, stdio MCP, approval/read-only, live scene, visible box creation/transform/editor row/mm dimensions, update/stale revision, Undo restores original scene, client shutdown/explicit revocation/ordinary Redo, Vite shutdown/credential cleanup, normal startup, production isolation.",
  );
} catch (error) {
  if (smokePage) {
    console.error(
      "Agent panel:",
      await smokePage
        .locator("#local-agent-panel")
        .textContent({ timeout: 1000 })
        .catch(() => "unavailable"),
    );
    await smokePage.screenshot({ path: `${output}/smoke-failure.png` }).catch(() => {});
  }
  console.error("Agent server:", server.text().slice(-4000));
  throw error;
} finally {
  await client?.close();
  await browser?.close();
  await stop(server);
  if (normal) await stop(normal);
}
