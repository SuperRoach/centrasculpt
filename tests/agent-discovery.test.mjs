import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { startAgentBridge } from "../scripts/agent-bridge.mjs";
import { negotiate } from "../scripts/agent-discovery.mjs";
import { publishSession } from "../scripts/agent-session.mjs";

async function adapter(t) {
  const dir = await mkdtemp(join(tmpdir(), "centra-connect-"));
  const pointer = join(dir, "pointer.json");
  const client = new Client({ name: "discovery-test", version: "1" });
  t.after(async () => {
    await client.close();
    await rm(dir, { recursive: true, force: true });
  });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [resolve("scripts/agent-mcp.mjs")],
      env: { ...process.env, CENTRA_AGENT_DISCOVERY_FILE: pointer },
    }),
  );
  return {
    dir,
    pointer,
    call: async (args = {}, name = "get_connection_status") =>
      (await client.callTool({ name, arguments: args })).structuredContent,
  };
}
test("status discovers two editors and pins one without silently retargeting", async (t) => {
  const { pointer, call } = await adapter(t);
  const a = await startAgentBridge({ origin: "http://127.0.0.1:5489" });
  const b = await startAgentBridge({ origin: "http://127.0.0.1:5490" });
  t.after(async () => {
    await a.close();
    await b.close();
  });
  const removeA = await publishSession(a.sessionFile, pointer);
  await publishSession(b.sessionFile, pointer);
  const r = await call();
  assert.equal(r.value.instances.length, 2);
  assert.equal(r.value.adapter.protocol, 1);
  assert.ok(r.value.adapter.checkout.root);
  assert.equal(r.value.origin, "http://127.0.0.1:5490");
  assert(!JSON.stringify(r).includes(a.token));
  const id = r.value.instances.find((i) => i.origin.endsWith(":5489")).sessionId;
  assert.equal((await call({ selectSessionId: id })).value.sessionId, id);
  assert.equal((await call()).value.sessionId, id);
  assert.equal((await call({ selectSessionId: "unknown" })).ok, false);
  await removeA();
  await a.close();
  assert.match((await call({}, "scene_summary")).error.message, /Pinned session/);
  const reset = await call({ selectSessionId: "default" });
  assert.equal(reset.value.instances.length, 1);
  assert.equal(reset.value.origin, r.value.origin);
});
test("legacy status probes only scene_summary and preserves browser approval", async (t) => {
  const { dir, pointer, call } = await adapter(t);
  const requests = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const data = JSON.parse(body);
    requests.push([req.url, data.name]);
    const status = req.url === "/status";
    res.writeHead(status ? 404 : 403, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        ok: false,
        error: {
          code: "agent_access",
          message: status ? "Unknown endpoint." : "Approve connection in the active editor first.",
        },
      }),
    );
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  const path = join(dir, "legacy.json");
  await writeFile(
    path,
    JSON.stringify({
      url: "http://127.0.0.1:" + server.address().port,
      origin: "http://127.0.0.1:5489",
      token: "test",
      sessionId: "old",
    }),
  );
  await publishSession(path, pointer);
  const result = await call();
  assert.equal(result.value.state, "approval_required");
  assert.equal(result.value.legacy, true);
  assert.deepEqual(requests, [
    ["/status", "get_connection_status"],
    ["/call", "scene_summary"],
  ]);
  assert.throws(() => negotiate({ protocols: [2] }), /No shared/);
  assert.equal(negotiate({ protocols: [2, 1] }), 1);
});
