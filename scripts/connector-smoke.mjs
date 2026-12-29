// Exercise the production editor twice, once over a local HTTPS staging origin.
// The test never connects to a public site or reads an existing assistant setup.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { chromium } from "@playwright/test";
import { startHost } from "../desktop/host.mjs";
import { serveEditor } from "../desktop/runtime-editor.mjs";
import { startNativeTest } from "../desktop/smoke-host.mjs";
import { saveSculptProject } from "../work/test-build/project.mjs";
import { checkConnectorAssets } from "./connector-assets.mjs";
import { launchConnectorCodex } from "./fixtures/connector-codex.mjs";
import { createHeadlessEditor } from "./headless-enclosure.mjs";

const helper = process.argv.find((arg) => arg.startsWith("--helper="))?.slice(9);
const root = await mkdtemp(join(tmpdir(), "pliant-browser-"));
const directory = join(root, ".pliant-connector");
const native = process.argv.includes("--native");
const dist = resolve(native ? "work/connector/resources/editor" : "dist");
if (native && !helper) throw new Error("Choose a staged --helper for the native test.");
const clients = [];
let staging, host, browser, page;
const errors = [];
async function waitFor(check, title) {
  for (let i = 0; i < 120; i++) {
    if (await check()) return;
    await delay(125);
  }
  throw new Error("Timeout waiting for " + title);
}
async function startAssistant(label) {
  const c = new Client({ name: "pliant-smoke", version: "1" });
  const base = new Set((await host.snapshot()).assistants.map((a) => a.id));
  clients.push(c);
  await c.connect(
    new StdioClientTransport({
      command: helper ? resolve(helper) : process.execPath,
      args: helper ? [label] : [resolve("desktop/helper.mjs"), label],
      env: { HOME: root, USERPROFILE: root, PATH: process.env.PATH },
      stderr: "inherit",
    }),
  );
  const match = async () =>
    (await host.snapshot()).assistants.find((a) => !base.has(a.id) && a.label === label);
  await waitFor(match, "assistant");
  return {
    id: (await match()).id,
    call: async (name, args = {}) => {
      const result = await c.callTool({ name, arguments: args });
      assert(result.structuredContent, result.content[0].text.slice(0, 400));
      return result.structuredContent;
    },
  };
}
async function sample() {
  const { layers, api } = createHeadlessEditor();
  try {
    const source = { kind: "box", width: 80, height: 20, depth: 30 };
    const made = await api.batch(
      [
        { as: "body", command: { type: "primitive.create", unit: "mm", source } },
        { command: { type: "object.rename", id: "$body", name: "Case" } },
      ],
      { expectedRevision: api.revision },
    );
    assert(made.ok, JSON.stringify(made.error));
    const id = made.value.aliases.body;
    assert.equal(api.objectMetadata(id).dimensionsMM[0], 80);
    return {
      source,
      file: {
        name: "Case.form",
        mimeType: "application/octet-stream",
        buffer: Buffer.from(saveSculptProject(layers.project)),
      },
    };
  } finally {
    layers.dispose();
  }
}

async function checkReviewToolbar() {
  const original = page.viewportSize();
  await page.setViewportSize({ width: 1106, height: 716 });
  // The expanded request made the panel tall enough to cover Undo with its editing switch.
  await page.locator("#local-agent-panel .agent-action details[open] pre").waitFor();
  await page.locator("#local-agent-panel").evaluate((panel) => {
    panel.scrollTop = panel.scrollHeight;
  });
  for (const id of ["undo", "redo"]) {
    const reachable = await page.locator(`header #${id}`).evaluate((button) => {
      const { x, y, width, height } = button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    });
    assert(reachable, `The open assistant review obscures ${id} at 1106 × 716`);
  }
  await page.setViewportSize(original);
}

async function testEditor(url, assistant, inactive) {
  const { source, file } = await sample();
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    ignoreHTTPSErrors: true,
    serviceWorkers: "block",
  });
  const requests = [];
  page = await context.newPage();
  page.setDefaultTimeout(native ? 35000 : 12000);
  if (native) {
    // Redirect the fixed production loopback endpoint inside this test profile
    // only. An installed Connector may already own port 43126.
    await page.route("http://127.0.0.1:43126/mcp/**", async (route) => {
      const target = host.url + new URL(route.request().url()).pathname;
      try {
        const response = await route.fetch({ url: target, maxRedirects: 0 });
        await route.fulfill({ response });
      } catch {
        await route.abort().catch(() => {});
      }
    });
    if (url.startsWith("https:"))
      await context.grantPermissions(["local-network-access"], { origin: url });
  }
  if (process.env.PLIANT_TRACE) {
    const trace = (...args) => console.log(Date.now() % 100000, ...args);
    page.on("requestfailed", (r) => trace("failed", r.url().split("?")[0], r.failure()));
    page.on("request", (r) => {
      if (r.url().includes("/mcp/")) trace("request", r.url().split("?")[0]);
    });
    page.on("response", (r) => {
      if (r.url().includes("/mcp/")) trace("response", r.url().split("?")[0], r.status());
    });
    page.on("console", (m) => trace(m.text().slice(0, 120)));
  }
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("request", (req) => requests.push(req.url()));
  page.on("console", (entry) => {
    if (entry.type() === "error") console.error(entry.text().slice(0, 160));
  });
  page.on("response", (response) => {
    if (response.url().includes("/mcp/") && !response.ok())
      console.error(response.url().split("?")[0], response.status());
  });
  await page.goto(url);
  await page.locator("canvas:visible").first().waitFor();
  await page.locator("#project-file").setInputFiles(file);
  await page.locator('[data-library-action="library:open"]').click();
  await page
    .locator("#project-message")
    .filter({ hasText: /^Opened / })
    .waitFor({ state: "attached" });
  assert.equal(await page.locator("#local-agent-panel").count(), 0);
  assert(!requests.some((path) => /agent-browser-|\/mcp\//.test(path)));
  assert.equal((await assistant.call("scene_summary")).ok, false);
  await page.locator("#project-menu-toggle").click();
  await page.locator('[data-project-menu="connect"]').click();
  const state = page.locator(".agent-access-status");
  if (url.startsWith("https:")) {
    const guide = page.locator(".agent-local-access");
    await guide
      .or(state.filter({ hasText: /Match \d{3} in Pliant Connector/ }))
      .filter({ visible: true })
      .first()
      .waitFor();
    if (await guide.isVisible())
      await page.getByRole("button", { name: "Connect", exact: true }).click();
  }
  const panel = page.locator("#local-agent-panel");
  const editing = panel.getByRole("checkbox", { name: "Allow editing", exact: true });
  const review = page.getByRole("checkbox", { name: "Review before applying" });
  const pair = async () => {
    const editor = async () => (await host.snapshot()).editors.find((e) => e.origin === url);
    await waitFor(editor, "pairing code");
    assert.match((await editor()).code, /^\d{3}$/);
    await state
      .filter({ hasText: "Match " + (await editor()).code + " in Pliant Connector" })
      .waitFor();
    await host.approve(assistant.id, (await editor()).id);
    await state.filter({ hasText: "Connected · read-only" }).waitFor();
    assert.equal((await host.snapshot()).active.mode, "read-only");
    await panel.getByText("Allow editing", { exact: true }).waitFor();
    assert.equal(await editing.isChecked(), false);
    assert.equal(await review.isChecked(), false);
    assert(await review.isEnabled());
    assert.match(await page.locator("#agent-edit-scope").innerText(), /without further review/);
  };
  await pair();
  const call = assistant.call;
  const ok = async (name, args) => {
    const result = await call(name, args);
    assert(result.ok, name + " " + JSON.stringify(result.error));
    return result;
  };
  // Library import gives every object a new identity, including a reopened file.
  const id = (await ok("list_objects")).value.find((item) => item.name === "Case")?.id;
  assert(id);
  const width = async () => (await ok("get_object", { id })).value.dimensionsMM[0];
  assert.equal(await width(), 80);
  assert.equal((await inactive.call("scene_summary")).ok, false);
  const resize = async () => ({
    unit: "mm",
    source: { ...source, width: 100 },
    id,
    expectedRevision: (await ok("scene_summary")).revision,
  });
  const direct = await resize();
  assert.equal((await call("update_primitive", direct)).ok, false);
  await editing.check();
  await state.filter({ hasText: "Connected · direct" }).waitFor();
  assert.doesNotMatch(
    await panel.textContent(),
    /Turn off editing to (?:return to read-only|go read-only)|assistant or browser may still ask/i,
  );
  assert.equal((await ok("get_connection_status")).value.mode, "direct");
  const resized = await ok("update_primitive", direct);
  assert.equal(await width(), 100);
  await ok("undo", { expectedRevision: resized.revision });
  assert.equal(await width(), 80);
  assert.equal((await ok("scene_summary")).value.actionReview, null);
  await editing.uncheck();
  await state.filter({ hasText: "Connected · read-only" }).waitFor();

  // Opt in before enabling edits, without ever granting direct access.
  await review.check();
  const update = await resize();
  assert.equal((await host.snapshot()).active.mode, "read-only");
  assert.equal((await call("update_primitive", update)).ok, false);
  await editing.check();
  await state.filter({ hasText: "Connected · review" }).waitFor();
  assert.equal((await ok("get_connection_status")).value.mode, "review");
  assert.equal((await call("update_primitive", update)).error?.code, "review_required");
  assert.equal(await width(), 80);
  await checkReviewToolbar();
  const approve = () => page.getByRole("button", { name: "Approve once", exact: true }).click();
  await approve();
  assert.equal((await ok("scene_summary")).value.actionReview.state, "approved");
  const made = await ok("update_primitive", update);
  assert.equal(await width(), 100);
  assert.equal((await call("update_primitive", update)).ok, false);
  assert.equal((await inactive.call("scene_summary")).ok, false);
  const undo = { expectedRevision: made.revision };
  assert.equal((await call("undo", undo)).error?.code, "review_required");
  await approve();
  const restored = await ok("undo", undo);
  assert.equal(await width(), 80);
  const save = { name: "Reviewed case", expectedRevision: restored.revision };
  assert.equal((await call("save_current_project", save)).error?.code, "review_required");
  await approve();
  await ok("save_current_project", save);
  await review.uncheck();
  await state.filter({ hasText: "Connected · direct" }).waitFor();
  await ok("update_primitive", await resize());
  assert.equal(await width(), 100);
  await page.locator("#undo").click();
  assert.equal(await width(), 80);
  const download = page.waitForEvent("download");
  await ok("export_current_project", { expectedRevision: (await ok("scene_summary")).revision });
  assert.match((await download).suggestedFilename(), /\.form$/);

  // A fresh grant must inherit neither editing nor a pending or approved request.
  await review.check();
  await state.filter({ hasText: "Connected · review" }).waitFor();
  const pending = await resize();
  assert.equal((await call("update_primitive", pending)).error?.code, "review_required");
  await approve();
  await page.getByRole("button", { name: "Revoke access" }).click();
  await waitFor(async () => !(await host.snapshot()).active, "editor revocation");
  assert.equal((await call("scene_summary")).ok, false);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await pair();
  assert.equal((await ok("scene_summary")).value.actionReview, null);
  assert.equal((await call("update_primitive", pending)).ok, false);
  assert.equal(await width(), 80);
  await host.disconnect(false);
  assert.equal((await call("scene_summary")).ok, false);
  assert.equal((await host.snapshot()).active, null);
  await context.close();
  console.log(
    "PASS",
    url,
    "read 80, direct resize and Undo, opt-in review, one-use approval, Library save, manual Undo, export, revoke, reconnect read-only, disconnect.",
  );
}
try {
  await checkConnectorAssets();
  const key = join(root, "test.key"),
    cert = join(root, "test.crt");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-keyout",
      key,
      "-out",
      cert,
      "-days",
      "1",
      "-subj",
      "/CN=localhost",
    ],
    { stdio: "ignore" },
  );
  staging = createServer(
    { key: await readFile(key), cert: await readFile(cert) },
    (req, res) => void serveEditor(req, res, dist).catch(() => res.destroy()),
  );
  await new Promise((done, reject) => staging.once("error", reject).listen(0, "127.0.0.1", done));
  const website = "https://127.0.0.1:" + staging.address().port;
  host = native
    ? await startNativeTest({ home: root, helper: resolve(helper), editor: dist, website })
    : await startHost({ dist, directory, website });
  const codex = process.argv.includes("--codex");
  const first = codex
      ? await launchConnectorCodex(root, helper, host, clients)
      : await startAssistant("Codex"),
    second = await startAssistant("Other MCP");
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
  });
  console.log("Chromium", browser.version(), helper ? "standalone helper" : "source helper");
  await testEditor(host.url, first, second);
  if (codex) await testEditor(website, first, second);
  else await testEditor(website, second, first);
  assert.deepEqual(errors, []);
} catch (error) {
  if (page && !page.isClosed()) {
    console.error("Panel", await page.locator("#local-agent-panel").allInnerTexts(), errors);
    await page.screenshot({ path: "work/connector-failure.png" });
  }
  throw error;
} finally {
  await browser?.close();
  await Promise.all(clients.map((c) => c.close()));
  await host?.close();
  staging?.closeAllConnections();
  staging?.close();
  await rm(root, { recursive: true, force: true });
}
