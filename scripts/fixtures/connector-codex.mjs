// Use local MCP discovery, tool RPCs and a cancelled test pairing. No model
// turn, saved user configuration, or pre-existing project is used.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { schemaFingerprint, toolCatalogFingerprint } from "../agent-schemas.mjs";

export async function launchConnectorCodex(root, helper, host, clients) {
  const cmd = helper ? resolve(helper) : process.execPath;
  const args = helper ? ["Codex"] : [resolve("desktop/helper.mjs"), "Codex"];
  const directory = JSON.stringify(root);
  const config = `mcp_servers={pliant={command=${JSON.stringify(cmd)},args=${JSON.stringify(args)},env={HOME=${directory},USERPROFILE=${directory}}}}`;
  const proc = spawn(
    process.env.CODEX_EXECUTABLE || "codex",
    ["app-server", "--config", config, "--log-dir", root],
    {
      stdio: ["pipe", "pipe", "ignore"],
      cwd: root,
      env: { ...process.env, CODEX_HOME: root },
    },
  );
  const lines = createInterface({ input: proc.stdout });
  const pending = new Map();
  let last = 0;
  const closed = new Promise((done) => proc.on("close", done));
  clients.push({
    close: async () => {
      lines.close();
      proc.stdin.end();
      proc.kill();
      await closed;
    },
  });
  const fail = (error) => {
    for (const cb of pending.values()) cb({ error });
  };
  proc.on("error", (e) => fail(e.message));
  proc.on("exit", (code) => fail("Codex exited with " + code));
  const send = (m) => proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
  function rpc(method, params) {
    const id = ++last;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        pending.delete(id);
        reject(new Error(method + " timed out"));
      }, 45000);
      pending.set(id, (response) => {
        clearTimeout(timeout);
        pending.delete(id);
        if (response.error) reject(new Error(JSON.stringify(response.error)));
        else resolve(response.result);
      });
      send({ id, method, params });
    });
  }
  lines.on("line", (line) => {
    try {
      const msg = JSON.parse(line);
      if (!msg.method) pending.get(msg.id)?.(msg);
    } catch {
      /* Skip non-RPC startup diagnostics. */
    }
  });
  await rpc("initialize", { clientInfo: { name: "pliant-connector-test", version: "1.0.0" } });
  send({ method: "initialized" });
  async function startThread() {
    const { thread } = await rpc("thread/start", {
      cwd: root,
      ephemeral: true,
      sandbox: "read-only",
      approvalPolicy: "never",
    });
    const threadId = thread.id;
    const catalog = await rpc("mcpServerStatus/list", {
      serverName: "pliant",
      threadId,
      detail: "toolsAndAuthOnly",
    });
    const items = Object.values(catalog.data.find((s) => s.name === "pliant").tools);
    // Older packaged helpers expose only the editor tools. New Codex helpers
    // also offer an explicit local pairing action outside that shared schema.
    const shared = items.filter((tool) => tool.name !== "connect_to_pliant");
    assert.equal(toolCatalogFingerprint(shared), schemaFingerprint);
    if (!helper) assert.equal(items.length, shared.length + 1);
    async function call(tool, args = {}) {
      const data = await rpc("mcpServer/tool/call", {
        threadId,
        server: "pliant",
        tool,
        arguments: args,
      });
      return (
        data.structuredContent ?? JSON.parse(data.content.find((item) => item.type === "text").text)
      );
    }
    return { threadId, call, count: items.length };
  }

  async function identify({ call }) {
    for (let i = 0; i < 15; i++) {
      const status = await call("get_connection_status");
      const { assistants, requester } = await host.snapshot();
      const active = assistants.find((a) => a.id.slice(0, 8) === status.value?.connectionId);
      if (active) {
        assert.equal(status.value.state, "approval_required");
        assert.equal(requester?.assistantId, active.id);
        return active.id;
      }
      await delay(250);
    }
    throw new Error("No matching Codex assistant process.");
  }

  const primary = await startThread();
  const second = await startThread();
  assert.notEqual(primary.threadId, second.threadId);
  assert.equal(
    (await host.snapshot()).requester?.assistantId,
    undefined,
    "Discovery suggested a chat",
  );

  // Exercise the second chat first. Cancel its temporary editor request so the
  // browser checks begin with only the primary chat asking for access.
  const secondId = await identify(second);
  const post = async (path, body, ticket) => {
    const response = await fetch(host.url + "/mcp/" + path, {
      method: "POST",
      headers: {
        Origin: host.url,
        "Content-Type": "application/json",
        ...(ticket ? { Authorization: "Bearer " + ticket } : {}),
      },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, 200);
    return response.json();
  };
  const request = await post("pair", {
    project: "Temporary pairing check",
    projectId: "codex-request-check",
    schema: schemaFingerprint,
    protocol: 1,
    codeDigits: 3,
  });
  await post("pair/cancel", {}, request.ticket);
  assert.equal((await host.snapshot()).editors.length, 0);
  assert.equal((await host.snapshot()).requester?.assistantId, undefined);
  const id = await identify(primary);
  assert.notEqual(id, secondId, "Two Codex chats shared one assistant");
  assert.ok((await host.snapshot()).assistants.some((a) => a.id === secondId));
  console.log(
    "Codex app-server verified",
    primary.count,
    "tools and two distinct requesting chats.",
  );
  return { id, call: primary.call };
}
