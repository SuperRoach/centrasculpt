import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { schemaFingerprint, toolCatalogFingerprint, tools } from "../../scripts/agent-schemas.mjs";
import { adapterProfile } from "../adapter.mjs";
import { serveAssistants } from "../runtime-ipc.mjs";
import { helperName, labels } from "../setup.mjs";

const command = join(
  import.meta.dirname,
  "../../work/connector/resources",
  helperName(process.platform),
);
test("the executable rejects unknown labels and extra arguments", () => {
  for (const args of [["not-an-assistant"], ["Codex", "file.js"]]) {
    const result = spawnSync(command, args, { timeout: 8000 });
    assert.ifError(result.error);
    assert.equal(result.status, 2);
    assert.equal(result.stdout.length, 0);
  }
});

test("Codex declines discovery modes that share a helper across chats", {
  timeout: 15000,
}, async (t) => {
  const home = await mkdtemp(join(tmpdir(), "pliant-discovery-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const transport = new StdioClientTransport({
    command,
    args: ["Codex"],
    env: { HOME: home, USERPROFILE: home, PATH: "" },
  });
  try {
    const response = new Promise((resolve, reject) => {
      transport.onmessage = resolve;
      transport.onerror = reject;
    });
    await transport.start();
    await transport.send({
      jsonrpc: "2.0",
      id: 1,
      method: "server/discover",
      params: {
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    });
    assert.equal((await response).error?.code, -32022);
  } finally {
    await transport.close();
  }
});

test("the compact helper advertises its tools before Connector opens", {
  timeout: 20000,
}, async (t) => {
  const home = await mkdtemp(join(tmpdir(), "pliant-offline-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const client = new Client({ name: "offline", version: "1.0" });
  try {
    await client.connect(
      new StdioClientTransport({
        command,
        args: ["Codex"],
        cwd: home,
        env: { HOME: home, USERPROFILE: home, PATH: "" },
      }),
    );
    const catalog = (await client.listTools()).tools;
    const profile = adapterProfile("Codex");
    assert.equal(client.getInstructions(), profile.instructions);
    assert.equal(catalog.length, profile.metadata.tools.length);
    const status = await client.callTool({ name: "get_connection_status", arguments: {} });
    assert.equal(status.isError, true);
    assert.equal(status.structuredContent.value.state, "disconnected");
    assert.deepEqual(status.structuredContent.value.adapter, profile.metadata.adapter);
  } finally {
    await client.close();
  }
});

test("standalone helper registers each label and transports an MCP request with no external runtime", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "pliant-test-"));
  const directory = join(home, ".pliant-connector");
  t.after(() => rm(home, { recursive: true, force: true }));
  for (const label of labels) {
    await t.test(label, { timeout: 20000 }, async () => {
      let ready;
      const attached = new Promise((resolve) => {
        ready = resolve;
      });
      const stop = await serveAssistants({
        directory,
        attached: ready,
        detached() {},
        call: async (id, name) => ({
          ok: true,
          value: { id, tool: name },
          ...(name === "capture_scene_preview"
            ? { image: { mimeType: "image/png", data: "iVBORw0KGgo=" } }
            : {}),
        }),
      });
      const client = new Client({ name: "smoke", version: "1.0.0" });
      try {
        await client.connect(
          new StdioClientTransport({
            command,
            args: [label],
            cwd: home,
            env: { HOME: home, USERPROFILE: home, PATH: "", NODE_OPTIONS: "--require=invalid.cjs" },
          }),
        );
        const identity = await attached;
        assert.equal(identity.label, label);
        const catalog = (await client.listTools()).tools;
        assert.equal(
          toolCatalogFingerprint(catalog.filter((t) => t.name !== "connect_to_pliant")),
          schemaFingerprint,
        );
        const expected = Object.keys(tools);
        if (label === "Codex") expected.push("connect_to_pliant");
        assert.deepEqual(catalog.map((t) => t.name).sort(), expected.sort());
        const readOnly = (name) => catalog.find((t) => t.name === name).annotations.readOnlyHint;
        assert.equal(readOnly("inspect_enclosure"), true);
        assert.equal(readOnly("update_enclosure"), false);
        assert.equal(readOnly("cancel_transaction"), false);
        const reply = await client.callTool({ name: "get_connection_status", arguments: {} });
        const data = reply.structuredContent.value;
        assert.equal(data.id, identity.id);
        assert.equal(data.tool, "get_connection_status");
        assert.equal(data.adapter.schemaFingerprint, schemaFingerprint);
        assert.deepEqual(data.tools.sort(), expected);
        const preview = await client.callTool({ name: "capture_scene_preview", arguments: {} });
        assert.deepEqual(preview.content[1], {
          type: "image",
          data: "iVBORw0KGgo=",
          mimeType: "image/png",
        });
        assert.deepEqual(JSON.parse(preview.content[0].text), preview.structuredContent);
        assert(!("image" in preview.structuredContent));
        if (label === "Codex") {
          assert.equal(readOnly("connect_to_pliant"), false);
          assert.match(client.getInstructions(), /connect_to_pliant once/);
          const invalid = await client.callTool({
            name: "connect_to_pliant",
            arguments: { project: "unapproved" },
          });
          assert.equal(invalid.isError, true);
          const request = await client.callTool({ name: "connect_to_pliant", arguments: {} });
          assert.equal(request.structuredContent.value.tool, "connect_to_pliant");
          assert.equal(request.structuredContent.value.id, identity.id);
        }
      } finally {
        await client.close();
        await stop();
      }
    });
  }
});
