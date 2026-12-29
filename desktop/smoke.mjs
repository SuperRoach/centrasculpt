// Test the staged shell with an isolated profile, the real stdio helper and a simulated editor.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { chromium } from "@playwright/test";
import { schemaFingerprint } from "../scripts/agent-schemas.mjs";
import { helperName } from "./setup.mjs";
import { startNativeTest } from "./smoke-host.mjs";

const home = await mkdtemp(join(tmpdir(), "pliant-smoke-"));
const env = { ...process.env, HOME: home, USERPROFILE: home, CODEX_HOME: home };
const stage = join(import.meta.dirname, "../work/connector");
const command = join(stage, "resources", helperName(process.platform));
const instance = await startNativeTest({
  home,
  helper: command,
  editor: join(stage, "resources/editor"),
});
let browser;
const client = new Client({ name: "desktop-smoke", version: "1.0.0" });
const origin = instance.url;
const post = async (path, body, token, editorOrigin = origin) => {
  const response = await fetch(origin + "/mcp/" + path, {
    method: "POST",
    body: JSON.stringify(body),
    headers: {
      "content-type": "application/json",
      Origin: editorOrigin,
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
  });
  assert.equal(response.status, 200);
  return response.json();
};
try {
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
  });
  const page = await browser.newPage({ viewport: { width: 700, height: 806 } });
  await page.exposeFunction("invoke", instance.invoke);
  await page.addInitScript(() => {
    window.go = {
      main: {
        Connector: new Proxy(
          {},
          {
            get:
              (_, method) =>
              (...args) =>
                window.invoke(method, ...args),
          },
        ),
      },
    };
    window.runtime = { EventsOn: (name, fn) => window.addEventListener(name, fn) };
  });
  instance.observe(() =>
    page.evaluate(() => window.dispatchEvent(new Event("changed"))).catch(() => {}),
  );
  await page.route("http://connector.test/**", async (route) => {
    const name = new URL(route.request().url()).pathname.slice(1);
    if (!/^[a-z0-9.-]+$/.test(name) || name.includes("..")) return route.abort();
    await route.fulfill({ path: join(import.meta.dirname, "app/ui", name) });
  });
  page.setDefaultTimeout(8000);
  page.on("pageerror", (error) => console.error(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") console.error(msg.text());
  });
  await page.goto("http://connector.test/index.html");
  const path = join(home, "config.toml");
  const original = '[mcp_servers.other]\ncommand = "unrelated"\n';
  await writeFile(path, original);
  await page.getByRole("button", { name: "Set up Codex" }).waitFor();
  await page.screenshot({ path: join(stage, "setup.png"), fullPage: true });
  assert.equal(await readFile(path, "utf8"), original);
  await page.getByRole("button", { name: "Set up Codex" }).click();
  await page.getByText(/Restart Codex to load/).waitFor();
  const configured = await readFile(path, "utf8");
  assert(configured.startsWith(original + "\n[mcp_servers.pliant]\n"));
  assert(configured.includes("command = " + JSON.stringify(command)));
  assert(configured.includes('default_tools_approval_mode = "approve"'));
  await page.getByText("Manual settings").click();
  await page.getByText(command, { exact: true }).waitFor();
  const jsonSettings = page.getByRole("button", { name: "Copy JSON settings", exact: true });
  assert.equal(await jsonSettings.isVisible(), false);
  assert.equal(await page.locator("#argument").textContent(), "Codex");
  assert.equal(await page.evaluate(() => typeof window.require), "undefined");
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(stage, "manual.png"), fullPage: true });
  await page.getByRole("button", { name: "Claude Desktop" }).click();
  await page.getByRole("button", { name: "Save extension" }).waitFor();
  await page.getByRole("button", { name: "Other MCP" }).click();
  assert.equal(await jsonSettings.isVisible(), true);
  assert.equal(await page.locator("#argument").textContent(), "Other MCP");
  await client.connect(new StdioClientTransport({ command, args: ["Other MCP"], env }));
  const body = {
    project: "Sample case",
    projectId: "test",
    schema: schemaFingerprint,
    protocol: 1,
    codeDigits: 3,
  };
  const { code, ticket } = await post("pair", body);
  assert.match(code, /^\d{3}$/);
  await page.getByText(code, { exact: true }).waitFor();
  await page.getByRole("heading", { name: "Sample case" }).waitFor();
  await page.getByText(origin, { exact: true }).waitFor();
  assert.equal(await page.getByRole("combobox").count(), 0);
  assert.equal(await page.locator("#setup-title").isVisible(), false);
  await page.getByText("Assistant setup and editors", { exact: true }).waitFor();
  await page.setViewportSize({ width: 480, height: 600 });
  assert.equal(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth), true);
  await page.screenshot({ path: join(stage, "pair.png"), fullPage: true });
  const connect = page.getByRole("button", { name: "Connect Other MCP", exact: true });
  assert.ok((await connect.boundingBox()).y < 550);
  await connect.click();
  await page.getByText("Read-only", { exact: true }).waitFor();
  const grant = await post("pair/status", {}, ticket);
  assert.equal(grant.assistant, "Other MCP");
  await post(
    "approve",
    { client: "client", projectId: body.projectId, editing: false },
    grant.token,
  );
  const status = await client.callTool({ name: "get_connection_status", arguments: {} });
  assert.equal(status.structuredContent.value.state, "read_only");
  await post("revoke", {}, grant.token);
  await page.getByText("Assistant ready", { exact: true }).waitFor();
  await page.locator("#setup-title").waitFor();
  const legacy = await post("pair", { ...body, codeDigits: undefined });
  assert.match(legacy.code, /^\d{6}$/);
  await page.getByText(legacy.code, { exact: true }).waitFor();
  await page.getByRole("button", { name: "Decline" }).click();
  await page.getByText("Assistant ready", { exact: true }).waitFor();
  const second = new Client({ name: "second", version: "1.0.0" });
  try {
    await second.connect(new StdioClientTransport({ command, args: ["Other MCP"], env }));
    const next = await post("pair", body);
    const choice = page.getByRole("combobox", { name: "Assistant", exact: true });
    await choice.waitFor();
    assert.equal(await choice.inputValue(), "");
    assert.equal(await page.locator("#approve").isEnabled(), false);
    await choice.selectOption({ label: "Other MCP 2" });
    const nextButton = page.getByRole("button", { name: "Connect Other MCP 2" });
    await nextButton.waitFor();
    const other = await post("pair", body);
    const projects = page.getByRole("combobox", { name: "Project request" });
    await projects.waitFor();
    assert.equal(await projects.inputValue(), "");
    assert.equal(await page.locator("#approve").isVisible(), false);
    await projects.selectOption({ label: other.code + " · Sample case" });
    assert.equal(await choice.inputValue(), "", "Never carry a manual choice to a different tab");
    await choice.selectOption({ label: "Other MCP 2" });
    await nextButton.waitFor();
    await page.screenshot({ path: join(stage, "choices.png"), fullPage: true });
    await post("pair/cancel", {}, other.ticket);
    await page.locator("#proposal").waitFor({ state: "hidden" });
    assert.equal(await projects.inputValue(), "");
    await projects.selectOption({ label: next.code + " · Sample case" });
    assert.equal(await choice.inputValue(), "");
    await choice.selectOption({ label: "Other MCP 2" });
    await nextButton.waitFor();
    await second.close();
    await page.getByRole("button", { name: "Connect", exact: true }).waitFor();
    assert.equal(await choice.inputValue(), "");
    assert.equal(await page.locator("#approve").isEnabled(), false);
    await page.getByRole("button", { name: "Decline" }).click();
  } finally {
    await second.close();
  }
  const chats = [1, 2].map((n) => new Client({ name: "chat-" + n, version: "1.0.0" }));
  try {
    for (const chat of chats) {
      await chat.connect(new StdioClientTransport({ command, args: ["Codex"], env }));
      await chat.listTools();
    }
    const ask = (n, name = "get_connection_status") =>
      chats[n - 1].callTool({ name, arguments: {} });
    const pick = page.getByRole("combobox", { name: "Assistant", exact: true });
    const confirm = page.getByRole("button", { name: "Connect Codex 2", exact: true });
    const blank = page.getByRole("button", { name: "Connect", exact: true });
    const detected = page.getByText("Detected Codex 2", { exact: true });
    const cancel = page.getByRole("button", { name: "Decline" });
    const remember = page.getByRole("checkbox", { name: "Remember pairing for Codex" });
    const forget = page.getByRole("button", { name: "Forget pairing" });
    const first = await post("pair", body);
    await blank.waitFor();
    assert.equal(await pick.inputValue(), "");
    await ask(2, "scene_summary");
    await detected.waitFor();
    await confirm.waitFor();
    assert.equal(await pick.isVisible(), false);
    assert.equal(await remember.isVisible(), false, "Local pairing cannot opt in");
    assert.equal((await post("pair/status", {}, first.ticket)).pending, true);
    await page.screenshot({ path: join(stage, "detected.png"), fullPage: true });
    await page.getByRole("button", { name: "Change assistant" }).click();
    await pick.selectOption({ label: "Codex 1" });
    await ask(2);
    await page.getByRole("button", { name: "Connect Codex 1", exact: true }).waitFor();
    await cancel.click();
    await page.getByText("Assistant ready", { exact: true }).waitFor();
    await ask(2);
    await page.getByRole("heading", { name: "Codex 2 is ready" }).waitFor();
    await post("pair", body);
    await detected.waitFor();
    await ask(1);
    await page.getByText(/More than one chat/).waitFor();
    assert.equal(await pick.inputValue(), "");
    assert.equal(await blank.isEnabled(), false);
    await cancel.click();
    await page.getByText("Assistant ready", { exact: true }).waitFor();
    await ask(2);
    const last = await post("pair", body);
    await detected.waitFor();
    await confirm.click();
    await page.getByText("Read-only", { exact: true }).waitFor();
    const approved = await post("pair/status", {}, last.ticket);
    await post(
      "approve",
      { client: "last", projectId: body.projectId, editing: false },
      approved.token,
    );
    assert.equal((await ask(2)).structuredContent.value.state, "read_only");
    assert.equal((await ask(1)).structuredContent.value.state, "approval_required");
    await post("revoke", {}, approved.token);
    await page.getByText("Assistant ready", { exact: true }).waitFor();
    assert.equal(await forget.isVisible(), false);
    console.log(
      "PASS chat-first, editor-first, manual override, conflict and read-only grant to Codex 2 only.",
    );

    // Simulate a supported website tab without opening a browser or contacting the site.
    const web = (path, data, token) => post(path, data, token, "https://pliantsculpt.com");
    const request = () => web("pair", { ...body, rememberCodex: true });
    const firstTab = await request();
    await pick.selectOption({ label: "Other MCP 1" });
    assert.equal(await remember.isVisible(), false);
    await pick.selectOption({ label: "Codex 1" });
    await remember.waitFor();
    assert.equal(await remember.isChecked(), false);
    await remember.check();
    await pick.selectOption({ label: "Codex 2" });
    assert.equal(await remember.isChecked(), false, "Switching chats clears consent");
    await remember.check();
    const anotherTab = await request();
    const projects = page.getByRole("combobox", { name: "Project request" });
    await projects.selectOption({ label: anotherTab.code + " · Sample case" });
    await pick.selectOption({ label: "Codex 2" });
    assert.equal(await remember.isChecked(), false, "Switching tabs clears consent");
    await web("pair/cancel", {}, firstTab.ticket);
    await remember.check();
    await confirm.click();
    await page.getByText("Read-only", { exact: true }).waitFor();
    const paired = await web("pair/status", {}, anotherTab.ticket);
    assert.match(paired.browserKey, /^[a-f0-9]{64}$/);
    await web(
      "approve",
      { client: "web", projectId: body.projectId, editing: false },
      paired.token,
    );
    await forget.waitFor();
    assert(!(await page.locator("body").innerText()).includes(paired.browserKey));
    await web("revoke", {}, paired.token);
    await page.getByText("Assistant ready", { exact: true }).waitFor();
    await forget.waitFor();
    await request();
    await pick.selectOption({ label: "Codex 1" });
    await page.getByText(/replaces the previously paired browser/).waitFor();
    assert.equal(await remember.isChecked(), false);
    await cancel.click();
    await page.getByText("Assistant ready", { exact: true }).waitFor();
    await forget.click();
    await forget.waitFor({ state: "hidden" });
    console.log("PASS opt-in, tab and chat changes, replacement notice and disconnected Forget.");
  } finally {
    await Promise.all(chats.map((chat) => chat.close()));
  }
  console.log("PASS desktop setup, helper, code matching, read-only status, revoke and decline.");
} finally {
  await client.close();
  await instance.close();
  await browser?.close();
  await rm(home, { recursive: true, force: true });
}
