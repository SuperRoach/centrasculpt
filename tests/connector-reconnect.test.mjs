import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { startHost } from "../desktop/host.mjs";
import { schemaFingerprint } from "../scripts/agent-schemas.mjs";

const website = "https://preview.example";
const project = {
  project: "Case",
  projectId: "case-one",
  schema: schemaFingerprint,
  protocol: 1,
  version: "test",
  codeDigits: 3,
  rememberCodex: true,
};
const tab = () => ({ tabId: randomUUID(), projectId: "case-two" });
const claim = (page, offer) => ({
  ...page,
  project: "Second case",
  schema: schemaFingerprint,
  protocol: 1,
  offer,
});

async function fixture(t) {
  const home = await mkdtemp(join(tmpdir(), "pliant-reconnect-"));
  const start = () =>
    startHost({
      dist: join(home, "editor"),
      directory: join(home, ".pliant-connector"),
      port: 0,
      website,
    });
  let host = await start();
  const clients = [];
  async function close() {
    await Promise.all(clients.splice(0).map((client) => client.close()));
    await host.close();
  }
  t.after(async () => {
    await close();
    await rm(home, { recursive: true, force: true });
  });
  async function chat() {
    const seen = new Set(host.snapshot().assistants.map((a) => a.id));
    const client = new Client({ name: "test", version: "1" });
    clients.push(client);
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: ["desktop/helper.mjs", "Codex"],
        env: { HOME: home, USERPROFILE: home },
      }),
    );
    await client.listTools();
    for (let i = 0; i < 150; i++) {
      const assistant = host.snapshot().assistants.find((a) => !seen.has(a.id));
      if (assistant)
        return {
          id: assistant.id,
          call: async (name) => (await client.callTool({ name, arguments: {} })).structuredContent,
        };
      await delay(20);
    }
    assert.fail("The Codex helper did not attach");
  }
  async function post(path, data, token, origin = website) {
    const response = await fetch(`${host.url}/mcp/${path}`, {
      method: "POST",
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(data),
    });
    return { status: response.status, ...(await response.json()) };
  }
  async function pair(assistant, remember = true) {
    const { ticket } = await post("pair", project);
    const [editor] = host.snapshot().editors;
    assert.equal(editor.canRemember, true);
    await host.approve(assistant.id, editor.id, undefined, remember);
    const { token, browserKey } = await post("pair/status", {}, ticket);
    const first = { projectId: project.projectId, client: "first", editing: false };
    assert.equal((await post("approve", first, token)).approved, true);
    await post("revoke", first, token);
    assert.equal(host.snapshot().rememberedCodex, remember);
    if (remember) {
      assert.match(browserKey, /^[a-f0-9]{64}$/);
      assert.notEqual(browserKey, token);
      assert(!JSON.stringify(host.snapshot()).includes(browserKey));
    } else assert.equal(browserKey, undefined);
    return browserKey;
  }
  return {
    get host() {
      return host;
    },
    chat,
    post,
    pair,
    async restart() {
      await close();
      host = await start();
    },
  };
}

// Keep sending readiness for longer than the chat arbitration interval.
async function readiness(post, key, tabs, expectOffer = false) {
  const until = Date.now() + (expectOffer ? 6000 : 2400);
  do {
    for (const current of tabs) {
      const result = await post("codex/ready", current, key);
      assert.equal(result.status, 200);
      if (expectOffer && result.offer) return result.offer;
      assert.equal(result.offer, undefined);
    }
    await delay(120);
  } while (Date.now() < until);
  assert(!expectOffer, "No pairing offer for the requesting Codex chat");
}

test("only a remembered website pairing can receive offers and passive checks never connect", async (t) => {
  const { host, chat, post, pair } = await fixture(t);
  const codex = await chat();
  await pair(codex, false);
  const page = tab();
  assert.equal((await post("codex/ready", page, "0".repeat(64))).status, 403);
  const key = await pair(codex);
  assert.equal((await post("codex/ready", page, "0".repeat(64))).status, 403);
  assert.equal((await post("codex/ready", page, key, host.url)).status, 403);
  assert.equal((await post("poll", { ...page, client: "forged" }, key)).status, 403);
  assert.equal((await codex.call("get_connection_status")).value.state, "approval_required");
  assert.equal((await codex.call("scene_summary")).ok, false);
  await readiness(post, key, [page]);
  assert.equal(host.snapshot().active, null);
});

test("a new Codex chat can reconnect after restart with a fresh read-only project grant", async (t) => {
  const f = await fixture(t);
  const { post, chat, pair } = f;
  const key = await pair(await chat());
  await f.restart();
  assert.equal(f.host.snapshot().rememberedCodex, true);
  const codex = await chat();
  const page = tab();
  assert.equal((await post("codex/ready", page, key)).offer, undefined);
  const request = codex.call("connect_to_pliant");
  const connect = claim(page, await readiness(post, key, [page], true));
  const { assistant, token } = await post("codex/connect", connect, key);
  assert.equal(assistant, "Codex");
  assert.match(token, /^[a-f0-9]{64}$/);
  assert.notEqual(token, key);
  const session = { client: "second", projectId: page.projectId };
  assert.equal((await post("approve", { ...session, editing: true }, token)).status, 403);
  assert.equal((await post("approve", { ...session, editing: false }, token)).approved, true);
  await post("poll", { ...session, ready: true }, token);
  assert.equal((await request).value.state, "read_only");
  assert.equal(f.host.snapshot().active.assistantId, codex.id);
  assert.equal(f.host.snapshot().active.project, "Second case");
  await post("revoke", session, token);
  assert.equal((await post("poll", session, token)).status, 403);
  assert.notEqual((await post("codex/connect", connect, key)).status, 200);
  assert.equal(f.host.snapshot().active, null);
  await f.host.forgetCodex();
  assert.equal(f.host.snapshot().rememberedCodex, false);
  await f.restart();
  assert.equal(f.host.snapshot().rememberedCodex, false);
  assert.equal((await post("codex/ready", page, key)).status, 403);
});

test("a project switch cancels an outstanding Codex offer before it can be claimed", async (t) => {
  const { host, chat, post, pair } = await fixture(t);
  const codex = await chat();
  const key = await pair(codex);
  const page = tab();
  await post("codex/ready", page, key);
  const request = codex.call("connect_to_pliant");
  const offer = await readiness(post, key, [page], true);
  const replacement = { ...page, projectId: "other-project" };
  assert.equal((await post("codex/ready", replacement, key)).offer, undefined);
  for (const target of [page, replacement]) {
    assert.equal((await post("codex/connect", claim(target, offer), key)).status, 403);
  }
  assert.equal((await request).value.state, "approval_required");
  assert.equal(host.snapshot().active, null);
});

for (const conflict of ["tabs", "chats"]) {
  test(`competing ${conflict} require manual pairing`, async (t) => {
    const { host, post, pair, chat } = await fixture(t);
    const first = await chat();
    const key = await pair(first);
    const pages = conflict === "tabs" ? [tab(), tab()] : [tab()];
    const chats = conflict === "chats" ? [first, await chat()] : [first];
    for (const page of pages) await post("codex/ready", page, key);
    const requests = Promise.all(chats.map((c) => c.call("connect_to_pliant")));
    await readiness(post, key, pages);
    assert.equal(host.snapshot().active, null);
    await host.forgetCodex();
    await requests;
    assert.equal(host.snapshot().active, null);
  });
}
