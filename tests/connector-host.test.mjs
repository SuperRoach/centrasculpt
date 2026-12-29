import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { startHost } from "../desktop/host.mjs";
import { schemaFingerprint, tools } from "../scripts/agent-schemas.mjs";

const website = "https://preview.example";
const sample = {
  project: "Case",
  projectId: "same-file",
  schema: schemaFingerprint,
  protocol: 1,
  version: "test",
};
const tab = { client: "first", projectId: sample.projectId };
async function waitFor(predicate) {
  for (let i = 0; i < 150; i++) {
    if (await predicate()) return;
    await delay(20);
  }
  assert.fail("Timed out waiting for connector");
}
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "pliant-test-"));
  const directory = join(root, "private");
  const dist = join(root, "editor");
  await mkdir(dist);
  await writeFile(join(dist, "index.html"), "local editor");
  const host = await startHost({ dist, port: 0, website, directory });
  const clients = [];
  t.after(async () => {
    await Promise.all(clients.map((c) => c.close()));
    await host.close();
    await assert.rejects(readFile(join(directory, "active.json")), /ENOENT/);
    await rm(root, { recursive: true, force: true });
  });
  async function post(path, data, token, origin = website) {
    const response = await fetch(host.url + "/mcp/" + path, {
      method: "POST",
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
        ...(token ? { Authorization: "Bearer " + token } : {}),
      },
      body: JSON.stringify(data),
    });
    return { status: response.status, ...(await response.json()) };
  }
  async function client(label) {
    const before = new Set(host.snapshot().assistants.map((a) => a.id));
    const c = new Client({ name: "test", version: "1" });
    clients.push(c);
    await c.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [
          "--input-type=module",
          "-e",
          `import {runAdapter} from './desktop/adapter.mjs'; await runAdapter(${JSON.stringify(label)},{directory:${JSON.stringify(directory)}})`,
        ],
        stderr: "pipe",
      }),
    );
    await waitFor(() => host.snapshot().assistants.some((a) => !before.has(a.id)));
    const id = host.snapshot().assistants.find((a) => !before.has(a.id)).id;
    const catalog = await c.listTools();
    const expected = Object.keys(tools);
    if (label === "Codex") expected.push("connect_to_pliant");
    assert.deepEqual(catalog.tools.map((t) => t.name).sort(), expected.sort());
    return {
      id,
      close: () => c.close(),
      call: async (name, args = {}) =>
        (await c.callTool({ name, arguments: args })).structuredContent,
    };
  }
  async function pair(assistant, origin = website) {
    const { ticket, code } = await post("pair", sample, undefined, origin);
    const editor = host.snapshot().editors.find((e) => e.code === code);
    assert.ok(editor);
    assert.equal(JSON.stringify(host.snapshot()).includes(ticket), false);
    assert.equal((await post("pair/status", {}, ticket, origin)).pending, true);
    await host.approve(assistant.id, editor.id);
    const { token } = await post("pair/status", {}, ticket, origin);
    assert.match(token, /^[a-f0-9]{64}$/);
    assert.equal((await post("pair/status", {}, ticket, origin)).status, 403);
    assert.equal((await post("approve", { ...tab, editing: true }, token, origin)).status, 403);
    assert.equal((await post("approve", { ...tab, editing: false }, token, origin)).approved, true);
    return token;
  }
  return { host, client, post, pair };
}

test("connector serves the built editor and limits pairing to a matching origin and protocol", async (t) => {
  const { host, post } = await fixture(t);
  assert.equal(await (await fetch(host.url)).text(), "local editor");
  assert.equal((await fetch(host.url + "/active.json")).status, 404);
  assert.equal(
    (await post("pair", sample, undefined, "https://preview.example.evil.test")).status,
    403,
  );
  assert.equal((await post("pair", { ...sample, schema: "old" })).status, 409);
  assert.equal((await post("pair", { ...sample, protocol: 2 })).status, 409);
  assert.equal((await post("call", {})).status, 404);
  assert.equal(host.snapshot().editors.length, 0);
  const { ticket } = await post("pair", sample);
  assert.equal((await post("pair/status", {}, ticket, host.url)).status, 403);
  const other = await post("pair", sample);
  await post("pair/cancel", {}, ticket);
  assert.equal(host.snapshot().editors.length, 1);
  host.reject(host.snapshot().editors[0].id);
  assert.equal((await post("pair/status", {}, other.ticket)).status, 403);
});

test("only editors requesting three digits receive a short pairing number", async (t) => {
  const { post } = await fixture(t);
  for (const codeDigits of [undefined, 2, 4, 6, "3"]) {
    const { code } = await post("pair", { ...sample, codeDigits });
    assert.equal(typeof code, "string");
    assert.match(code, /^\d{6}$/);
  }
});

test("short numbers distinguish eight pending tabs but cannot grant access", async (t) => {
  const { host, post, client } = await fixture(t);
  const assistant = await client("Codex");
  const request = { ...sample, codeDigits: 3 };
  const tabs = await Promise.all(Array.from({ length: 8 }, () => post("pair", request)));
  for (const { code, ticket } of tabs) {
    assert.equal(typeof code, "string");
    assert.match(code, /^\d{3}$/);
    assert.match(ticket, /^[a-f0-9]{64}$/);
  }
  assert.equal(new Set(tabs.map((tab) => tab.code)).size, 8);
  assert.equal((await post("pair", request)).status, 429);
  const { code, ticket } = tabs[3];
  const editor = host.snapshot().editors.find((item) => item.code === code);
  assert.ok(editor);
  await assert.rejects(host.approve(assistant.id, code));
  assert.equal(host.snapshot().active, null);
  await host.approve(assistant.id, editor.id);
  assert.equal((await post("pair/status", {}, code)).status, 403);
  assert.equal((await post("pair/status", {}, tabs[0].ticket)).pending, true);
  const { token } = await post("pair/status", {}, ticket);
  assert.match(token, /^[a-f0-9]{64}$/);
  assert.equal((await post("pair/status", {}, ticket)).status, 403);
  const start = { ...tab, editing: false };
  assert.equal((await post("approve", start, code)).status, 403);
  assert.equal((await post("approve", start, token)).approved, true);
  assert.equal(host.snapshot().active.mode, "read-only");
});

test("only a Codex request suggests a chat and explicit approval still starts read-only", async (t) => {
  const { host, client, post } = await fixture(t);
  const idle = await client("Codex");
  const chat = await client("Codex");
  const other = await client("Other MCP");
  // client() connects and lists the available tools without requesting a project.
  assert.equal(host.snapshot().requester, null);
  await other.call("get_connection_status");
  await other.call("scene_summary");
  await idle.call("get_capabilities");
  await idle.call("get_connection_status", { selectSessionId: "default" });
  assert.equal(host.snapshot().requester, null);

  const status = await chat.call("get_connection_status");
  assert.equal(status.value.state, "approval_required");
  const { requester } = host.snapshot();
  assert.equal(requester.assistantId, chat.id);
  assert.ok(requester.key);
  const { ticket } = await post("pair", sample);
  const editor = host.snapshot().editors[0];
  assert.equal((await chat.call("scene_summary")).ok, false);
  assert.equal(host.snapshot().requester.key, requester.key);
  assert.equal((await post("pair/status", {}, ticket)).pending, true);
  await assert.rejects(host.approve(idle.id, editor.id, requester.key));
  assert.equal(host.snapshot().active, null);

  await host.approve(chat.id, editor.id, requester.key);
  assert.equal(host.snapshot().requester, null);
  const { token } = await post("pair/status", {}, ticket);
  assert.equal((await post("approve", { ...tab, editing: true }, token)).status, 403);
  assert.equal((await post("approve", { ...tab, editing: false }, token)).approved, true);
  assert.equal((await chat.call("get_connection_status")).value.state, "read_only");
  assert.equal((await idle.call("scene_summary")).ok, false);
  assert.equal((await idle.call("get_connection_status")).value.state, "approval_required");
  assert.equal(host.snapshot().active.assistantId, chat.id);
  assert.equal(host.snapshot().requester, null);

  await post("revoke", tab, token);
  assert.equal((await chat.call("get_connection_status")).value.state, "approval_required");
  assert.equal(host.snapshot().requester, null);
});

test("competing chats invalidate the suggestion until a new request or a manual choice", async (t) => {
  const { host, client, post } = await fixture(t);
  const a = await client("Codex");
  const b = await client("Codex");
  const { ticket } = await post("pair", sample);
  const editor = host.snapshot().editors[0];
  assert.equal(host.snapshot().requester, null);
  assert.equal((await a.call("scene_summary")).ok, false);
  const { requester } = host.snapshot();
  assert.equal(requester.assistantId, a.id);
  assert.ok(requester.key);
  await b.call("get_connection_status");
  await a.call("get_connection_status");
  assert.equal(host.snapshot().requester.ambiguous, true);
  assert.equal(host.snapshot().requester.assistantId, undefined);
  await assert.rejects(host.approve(a.id, editor.id, requester.key));
  assert.equal(host.snapshot().active, null);
  await post("pair/cancel", {}, ticket);
  assert.equal(host.snapshot().requester, null);

  await post("pair", sample);
  const next = host.snapshot().editors[0];
  await a.call("scene_summary");
  assert.notEqual(host.snapshot().requester.key, requester.key);
  await assert.rejects(host.approve(a.id, next.id, requester.key));
  await b.call("scene_summary");
  await host.approve(b.id, next.id);
  assert.equal(host.snapshot().active.assistantId, b.id);
  assert.equal(host.snapshot().requester, null);
});

test("decline, expiry and detach clear a Codex suggestion without selecting a replacement", async (t) => {
  const { host, client, post } = await fixture(t);
  const chat = await client("Codex");
  await client("Codex");
  await post("pair", sample);
  await chat.call("get_connection_status");
  assert.equal(host.snapshot().requester.assistantId, chat.id);
  host.reject(host.snapshot().editors[0].id);
  assert.equal(host.snapshot().requester, null);

  const { ticket } = await post("pair", sample);
  const editor = host.snapshot().editors[0];
  await chat.call("scene_summary");
  const { requester } = host.snapshot();
  const clock = t.mock.method(Date, "now", () => requester.until);
  await assert.rejects(host.approve(chat.id, editor.id, requester.key));
  clock.mock.restore();
  assert.equal(host.snapshot().requester, null);
  assert.equal((await post("pair/status", {}, ticket)).pending, true);
  await chat.call("get_connection_status");
  assert.equal(host.snapshot().requester.assistantId, chat.id);
  await chat.close();
  await waitFor(() => host.snapshot().assistants.length === 1);
  assert.equal(host.snapshot().requester, null);
  assert.equal(host.snapshot().active, null);
});

test("stdio sessions are independent, single-use and restricted to the approved tab and project", async (t) => {
  const { host, post, client, pair } = await fixture(t);
  const a = await client("Codex"),
    b = await client("Codex");
  for (const [assistant, name] of [
    [a, "Codex 1"],
    [b, "Codex 2"],
  ]) {
    const status = (await assistant.call("get_connection_status")).value;
    assert.equal(status.state, "approval_required");
    assert.equal(status.connectionId, assistant.id.slice(0, 8));
    assert.equal(status.connectionName, name);
    assert.ok(status.nextAction.includes(name));
  }
  const token = await pair(a);
  const approved = (await a.call("get_connection_status")).value;
  assert.equal(approved.state, "read_only");
  assert.equal(approved.connectionId, a.id.slice(0, 8));
  assert.equal(approved.connectionName, "Codex 1");
  assert.equal((await b.call("get_connection_status")).value.state, "approval_required");
  assert.equal((await post("poll", { ...tab, client: "other" }, token)).status, 403);
  assert.equal((await post("poll", tab, token, host.url)).status, 403);
  assert.equal((await a.call("undo", { expectedRevision: "0" })).ok, false);
  const read = a.call("scene_summary");
  let job;
  await waitFor(async () => {
    job = (await post("poll", tab, token)).job;
    return job;
  });
  assert.equal(job.name, "scene_summary");
  await post("result", { ...tab, id: job.id, result: { ok: true, value: { width: 80 } } }, token);
  assert.equal((await read).value.width, 80);
  assert.equal(
    (await post("permission", { ...tab, editing: true, mode: "review" }, token)).editing,
    true,
  );
  assert.equal((await a.call("get_connection_status")).value.mode, "review");
  for (const name of ["list_agent_jobs", "scene_summary"])
    assert.equal((await b.call(name)).ok, false);
  const stop = host.disconnect(false);
  assert.equal((await post("poll", tab, token)).stopping, "wait");
  assert.equal((await a.call("scene_summary")).ok, false);
  await post("revoke", tab, token);
  await stop;
  const token2 = await pair(b, host.url);
  assert.equal((await b.call("get_connection_status")).value.mode, "read-only");
  const cancel = host.disconnect(true);
  assert.equal((await post("poll", tab, token2, host.url)).stopping, "cancel");
  assert.equal((await b.call("scene_summary")).ok, false);
  await post("revoke", tab, token2, host.url);
  await cancel;
  const token3 = await pair(b, host.url);
  assert.equal((await post("poll", tab, token)).status, 403);
  assert.equal((await post("poll", tab, token2, host.url)).status, 403);
  assert.equal(
    (await post("poll", { ...tab, projectId: "another" }, token3, host.url)).status,
    403,
  );
  assert.equal(host.snapshot().active, null);
  await pair(a);
  await a.close();
  await waitFor(() => !host.snapshot().active);
  assert.equal((await b.call("get_connection_status")).value.connectionName, "Codex 2");
  assert.equal((await b.call("scene_summary")).ok, false);
});
