// Actual Codex Desktop/CLI app-server MCP catalogue and calls, using only an isolated synthetic editor.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { startAgentBridge } from "./agent-bridge.mjs";
import { schemaFingerprint, toolCatalogFingerprint, tools } from "./agent-schemas.mjs";
import { pi5Features, pi5Parameters } from "./fixtures/pi5-enclosure.mjs";
import { createHeadlessEditor } from "./headless-enclosure.mjs";

const { agentExecutor } = await import("../work/test-build/agent-access.mjs");
const serverName = "centra_sculpt_smoke";
const adapter = resolve(process.argv[2] ?? "scripts/agent-mcp.mjs");
const directory = await mkdtemp(join(tmpdir(), "centra-codex-smoke-"));
const bridge = await startAgentBridge();
const { layers } = createHeadlessEditor();
const execute = agentExecutor(
  layers,
  () => true,
  () => false,
  () => {},
);
const browserHeaders = {
  Authorization: `Bearer ${bridge.browserToken}`,
  Origin: "http://127.0.0.1:5173",
  "Content-Type": "application/json",
};
const post = (path, data = {}) =>
  fetch(bridge.url + path, {
    method: "POST",
    headers: browserHeaders,
    body: JSON.stringify({ client: "isolated-codex-smoke", projectId: layers.project.id, ...data }),
  });

let child, lines, timer;
const pending = new Map();
let sequence = 0,
  stderrBytes = 0;
function rejectPending(error) {
  for (const item of pending.values()) {
    clearTimeout(item.timer);
    item.reject(error);
  }
  pending.clear();
}
function rpc(method, params) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`Codex RPC timeout: ${method} (stderr bytes ${stderrBytes})`));
    }, 45000);
    pending.set(id, { resolve, reject, timer });
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
  });
}
const notify = (method) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method })}\n`);

try {
  assert.equal((await post("/approve", { editing: true })).status, 200);
  let polling = false,
    running = false;
  timer = setInterval(async () => {
    if (polling) return;
    polling = true;
    try {
      const response = await post("/poll", { ready: !running });
      const { job } = await response.json();
      if (job && !running) {
        running = true;
        void execute(job, AbortSignal.timeout(Math.max(1, job.deadline - Date.now())))
          .then((result) => post("/result", { id: job.id, result }))
          .catch((e) => console.error("Synthetic editor operation:", e.message))
          .finally(() => {
            running = false;
          });
      }
    } catch {
      /* The isolated bridge is closing. */
    } finally {
      polling = false;
    }
  }, 100);
  // Explicit test configuration only. The user's configured live server and discovery files are untouched.
  const config = `mcp_servers={${serverName}={command=${JSON.stringify(process.execPath)},args=[${JSON.stringify(adapter)},${JSON.stringify(bridge.sessionFile)}]}}`;
  child = spawn(
    process.env.CODEX_EXECUTABLE ?? "codex",
    ["app-server", "--config", config, "--log-dir", directory],
    { stdio: ["pipe", "pipe", "pipe"] },
  );
  child.stderr.on("data", (chunk) => {
    stderrBytes += chunk.length;
  });
  child.on("error", rejectPending);
  child.on("exit", (code) => rejectPending(new Error(`Codex app-server exited (${code}).`)));
  lines = createInterface({ input: child.stdout });
  lines.on("line", (line) => {
    try {
      const response = JSON.parse(line);
      const item = pending.get(response.id);
      if (!item || response.method) return;
      pending.delete(response.id);
      clearTimeout(item.timer);
      if (response.error) item.reject(new Error(JSON.stringify(response.error)));
      else item.resolve(response.result);
    } catch {
      /* Ignore non-protocol output. */
    }
  });
  const init = await rpc("initialize", {
    clientInfo: { name: "centra-codex-smoke", version: "1.0.0" },
  });
  notify("initialized");
  const expected = Object.keys(tools).sort();
  const catalogue = async (threadId) => {
    const status = await rpc("mcpServerStatus/list", {
      serverName,
      threadId,
      detail: "toolsAndAuthOnly",
    });
    const server = status.data.find((item) => item.name === serverName);
    assert(server, "Codex did not discover the isolated MCP server.");
    assert.deepEqual(Object.keys(server.tools).sort(), expected);
    assert.equal(toolCatalogFingerprint(Object.values(server.tools)), schemaFingerprint);
    return server;
  };
  await catalogue(undefined);
  const thread = await rpc("thread/start", {
    cwd: process.cwd(),
    ephemeral: true,
    sandbox: "read-only",
    approvalPolicy: "never",
  });
  const threadId = thread.thread.id;
  const registered = await catalogue(threadId);
  const call = async (tool, args = {}) => {
    const result = await rpc("mcpServer/tool/call", {
      threadId,
      server: serverName,
      tool,
      arguments: args,
    });
    return (
      result.structuredContent ??
      JSON.parse(result.content.find((item) => item.type === "text").text)
    );
  };
  const waitForTransaction = async (transactionId) => {
    for (let i = 0; i < 200; i++) {
      const result = await call("get_transaction", { transactionId });
      if (result.value?.status !== "applying") return result.value;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`Transaction ${transactionId} did not finish.`);
  };
  const status = await call("get_connection_status");
  assert.equal(status.value.state, "editing");
  assert.equal(status.value.adapter.schemaMatch, true);
  assert.equal(status.value.adapter.schemaFingerprint, schemaFingerprint);
  const caps = await call("get_capabilities");
  assert.deepEqual(caps.value.tools.sort(), expected);
  const initial = await call("scene_summary");
  const proposal = await call("propose_enclosure", {
    expectedRevision: initial.revision,
    title: "Codex discovery regression",
    description: "Optional review of isolated Pi 5 recipe",
    recipe: { type: "create", parameters: pi5Parameters, features: pi5Features },
  });
  assert(proposal.ok, JSON.stringify(proposal.error));
  assert.equal(proposal.value.state, "awaiting approval");
  assert.equal(
    (await call("apply_approved_proposal", { proposalId: proposal.value.id })).error.code,
    "permission_denied",
  );
  assert((await call("cancel_proposal", { proposalId: proposal.value.id })).ok);
  const create = {
    expectedRevision: initial.revision,
    parameters: pi5Parameters,
    features: pi5Features,
    transactionId: "codex-create-pi5",
    waitForApply: false,
  };
  assert((await call("create_enclosure", create)).ok);
  const made = await waitForTransaction(create.transactionId);
  assert.equal(made.status, "committed", JSON.stringify(made));
  assert.equal(made.result.value.changes.created.length, 20);
  assert.deepEqual(await call("create_enclosure", create), made.result);
  const { base: baseId, lid: lidId } = made.result.value.partIds;
  const features = made.result.value.features;
  const update = {
    expectedRevision: made.result.revision,
    baseId,
    lidId,
    parameters: { ...pi5Parameters, innerWidthMm: 94 },
    featureChanges: [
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
    ],
    transactionId: "codex-refine-pi5",
    waitForApply: false,
  };
  assert((await call("update_enclosure", update)).ok);
  const refined = await waitForTransaction(update.transactionId);
  assert.equal(refined.status, "committed", JSON.stringify(refined));
  assert.deepEqual(refined.result.value.partIds, made.result.value.partIds);
  assert.deepEqual(refined.result.value.features[0].sourceIds, features[0].sourceIds);
  assert.deepEqual(await call("update_enclosure", update), refined.result);
  const fit = await call("inspect_parts", {
    expectedRevision: refined.result.revision,
    partA: baseId,
    partB: lidId,
  });
  assert.equal(fit.value.fitAccuracy, "analytic_recipe");
  const undoRefine = await call("undo", { expectedRevision: refined.result.revision });
  assert(undoRefine.ok);
  assert.equal(
    (await call("inspect_enclosure", { baseId, lidId })).value.parameters.innerWidthMm,
    pi5Parameters.innerWidthMm,
  );
  assert((await call("undo", { expectedRevision: undoRefine.revision })).ok);
  assert.equal((await call("scene_summary")).value.objects, initial.value.objects);
  console.log(
    JSON.stringify(
      {
        codex: init.userAgent ?? "initialized",
        tools: Object.keys(registered.tools).length,
        schemaFingerprint,
        proposal: "discovered and exact approval required",
        directSources: 20,
        creationCommands: made.progress.total,
        refinementCommands: refined.progress.total,
        stableRetry: true,
        oneUndoPerOperation: true,
        nominalFitMM: fit.value.fit.nominalClearanceMM,
      },
      null,
      2,
    ),
  );
  console.log(
    "PASS: actual Codex MCP discovery, schema fingerprint, direct compound creation and refinement, optional review and recovery",
  );
} finally {
  clearInterval(timer);
  lines?.close();
  if (child) {
    child.stdin.end();
    child.kill();
    await new Promise((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) resolve();
      else child.once("close", resolve);
    });
  }
  await bridge.close();
  layers.dispose();
  await rm(directory, { recursive: true, force: true });
}
