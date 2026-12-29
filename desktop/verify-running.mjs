// CI launches the installed app and helper with the same isolated user profile.
// Never request pairing, grant access or load a user project in this check.
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { basename, isAbsolute, join, relative, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { schemaFingerprint, toolCatalogFingerprint } from "../scripts/agent-schemas.mjs";
import pkg from "./package.json" with { type: "json" };
import { helperName } from "./setup.mjs";

const { CI, PLIANT_TEST_RUNNING, HOME, USERPROFILE } = process.env;
if (CI !== "true" || PLIANT_TEST_RUNNING !== "1") {
  throw new Error("This check requires an isolated CI run with PLIANT_TEST_RUNNING=1.");
}
assert(HOME && isAbsolute(HOME), "Expected an isolated HOME");
if (process.platform === "win32") assert.equal(USERPROFILE, HOME);
const helper = process.argv[2];
assert(helper && isAbsolute(helper), "Supply the absolute path to the installed helper");
assert.equal(basename(helper), helperName(process.platform));

const dist = join(import.meta.dirname, "../dist");
const origin = "http://127.0.0.1:43126/";
async function get(path, encoding, timeout = 15000) {
  const response = await fetch(origin + path, {
    redirect: "error",
    headers: { "Accept-Encoding": encoding },
    signal: AbortSignal.timeout(timeout),
  });
  assert.equal(response.status, 200, `Failed to serve /${path}`);
  return {
    bytes: Buffer.from(await response.arrayBuffer()),
    encoding: response.headers.get("content-encoding"),
  };
}

async function waitForEditor() {
  const deadline = Date.now() + 40000;
  while (true) {
    try {
      return await get("", "identity", 2000);
    } catch (error) {
      if (Date.now() >= deadline) throw error;
      await delay(300);
    }
  }
}

async function checkEditor() {
  const root = await waitForEditor();
  assert(root.bytes.equals(await readFile(join(dist, "index.html"))), "Wrong editor on port 43126");
  let files = 0;
  let compressed = 0;
  for (const entry of await readdir(dist, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const source = join(entry.parentPath, entry.name);
    const path = relative(dist, source).split(sep).map(encodeURIComponent).join("/");
    const expected = await readFile(source);
    const plain = await get(path, "identity");
    assert.equal(plain.encoding, null);
    assert(plain.bytes.equals(expected), `Unexpected local editor content at /${path}`);
    // Fetch decodes Brotli, so compare the original bytes for both representations.
    const packed = await get(path, "br");
    if (packed.encoding === "br") compressed++;
    assert(packed.bytes.equals(expected), `Unexpected compressed content at /${path}`);
    files++;
  }
  assert(compressed > 0, "No Brotli assets were served");
  console.log(`Verified ${files} offline editor files, including ${compressed} Brotli assets.`);
}

async function checkAssistant() {
  const client = new Client({ name: "pliant-installer-check", version: pkg.version });
  const transport = new StdioClientTransport({
    command: helper,
    args: ["Codex"],
    cwd: HOME,
    env: { HOME, USERPROFILE: HOME, PATH: "" },
  });
  const options = { timeout: 15000 };
  try {
    await client.connect(transport, options);
    assert.equal(client.getServerVersion()?.version, pkg.version);
    const { tools } = await client.listTools(undefined, options);
    const shared = tools.filter((tool) => tool.name !== "connect_to_pliant");
    assert.equal(shared.length + 1, tools.length);
    assert.equal(toolCatalogFingerprint(shared), schemaFingerprint);
    // A disconnected helper can list tools. Only a successful authenticated
    // socket or named pipe handshake can return a chat identity from the host.
    const status = await client.callTool(
      { name: "get_connection_status", arguments: {} },
      undefined,
      options,
    );
    assert.equal(status.structuredContent?.ok, true, "Installed helper cannot reach Connector");
    const { value } = status.structuredContent;
    assert.equal(value.state, "approval_required");
    assert.match(value.connectionName, /^Codex [1-9]\d*$/);
    assert.match(value.connectionId, /^[0-9a-f]{8}$/);
    assert.equal(value.adapter.buildVersion, pkg.version);
    assert.equal(value.adapter.schemaFingerprint, schemaFingerprint);
    console.log(`Verified Codex IPC and ${tools.length} MCP tools for Connector ${pkg.version}.`);
  } finally {
    await client.close();
  }
}

await checkEditor();
await checkAssistant();
