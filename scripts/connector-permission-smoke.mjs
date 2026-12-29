// Run after npm run build. The HTTPS site and every connector response are
// intercepted in a disposable profile. No desktop app or public server is used.
import assert from "node:assert/strict";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, expect } from "@playwright/test";

const site = "https://editor.invalid";
const connector = "http://127.0.0.1:43126/mcp/";
const pair = `${connector}pair`;
const headers = {
  "Access-Control-Allow-Origin": site,
  "Access-Control-Allow-Headers": "content-type, authorization",
  "Access-Control-Allow-Methods": "POST",
};

function installPermission(initial) {
  const status = Object.assign(new EventTarget(), { state: initial });
  const query = navigator.permissions.query.bind(navigator.permissions);
  navigator.permissions.query = (request) =>
    request.name === "loopback-network" ? Promise.resolve(status) : query(request);
  window.decide = (state) => {
    status.state = state;
    const change = new Event("change");
    status.dispatchEvent(change);
    status.onchange?.(change);
    window.dispatchEvent(new Event("focus"));
  };
  // Drive the actual fetch abort without making the test wait thirty seconds.
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  AbortSignal.timeout = (ms) => {
    if (ms !== 30000) return timeout(ms);
    const timer = new AbortController();
    window.expirePair = () => timer.abort(new DOMException("Timed out", "TimeoutError"));
    return timer.signal;
  };
}

async function editorPage(browser, initial, onPost) {
  const page = await browser.newPage({ serviceWorkers: "block" });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(installPermission, initial);
  await page.route("**/*", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === site) {
      const path = url.pathname === "/" ? "index.html" : url.pathname;
      return route.fulfill({ path: join("dist", path) });
    }
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (request.method() === "POST" && url.href.startsWith(connector))
      return onPost(route, url, request);
    return route.abort();
  });
  return { page, errors };
}

async function check(browser, scenario) {
  const ready = ["granted", "legacy", "invalid"].includes(scenario);
  const code = {
    code: scenario === "legacy" ? "654321" : scenario === "invalid" ? "6543" : "327",
    ticket: "a".repeat(64),
  };
  let attempts = 0;
  let first;
  const { page, errors } = await editorPage(
    browser,
    ready ? "granted" : "prompt",
    (route, url, request) => {
      if (url.href === pair) {
        assert.equal(request.postDataJSON().codeDigits, 3);
        attempts++;
        if (attempts === 1 && !ready) {
          first = route;
          return;
        }
        return route.fulfill({ headers, json: code });
      }
      if (url.href === `${pair}/status` || url.href === `${pair}/cancel`)
        return route.fulfill({ headers, json: { pending: true } });
      return route.abort();
    },
  );

  await page.goto(site);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const panel = page.getByRole("region", { name: "Assistant access" });
  const decide = (state) => page.evaluate((value) => window.decide(value), state);
  const cancel = button("Cancel connection");
  await button("Pliant project menu").click();
  await button("Connect assistant…").click();
  if (!ready) {
    await expect(panel.getByText(/Chrome/)).toBeVisible();
    await expect(panel.getByText(/apps and services on this device/i)).toBeVisible();
    await expect(panel.getByText(/Allow.*reach Pliant Connector/)).toBeVisible();
    await expect(panel.getByText(/read-only/i)).toBeVisible();
    await expect(button("Connect")).toBeVisible();
    assert.equal(attempts, 0);
    await button("Connect").click();
    await expect.poll(() => !!first).toBe(true);
    await expect(cancel).toBeVisible();
    if (scenario === "in flight") {
      await decide("granted");
      await first.fulfill({ headers, json: code });
    } else {
      await page.evaluate(() => window.expirePair());
      await first.abort("timedout");
      await expect(panel.getByText(/retry automatically/i)).toBeVisible();
      await expect(cancel).toBeVisible();
      if (scenario === "cancelled") {
        await cancel.click();
        await expect(panel).toContainText(/cancelled/i);
      }
      if (scenario === "denied") {
        await decide("denied");
        await expect(button("Retry")).toBeVisible();
        await expect(
          panel.getByRole("status").filter({ hasText: /blocked|denied/i }),
        ).toBeVisible();
        await expect(panel.getByText(/browser settings/i)).toBeVisible();
      }
      await decide("granted");
      if (scenario === "cancelled" || scenario === "denied") {
        // A later permission change cannot restart a cancelled or denied attempt.
        await expect(cancel).toBeHidden();
        assert.equal(attempts, 1);
        if (scenario === "denied") await button("Retry").click();
      }
    }
  }
  if (scenario === "invalid") {
    await expect(panel).toContainText("Check your Pliant Connector version.");
    assert.equal(attempts, 1);
  } else if (scenario !== "cancelled") {
    await expect(panel.getByRole("status").filter({ hasText: code.code })).toBeVisible();
    const poll = page.waitForRequest(`${pair}/status`);
    await decide("granted");
    await poll;
    assert.equal(attempts, ready || scenario === "in flight" ? 1 : 2);
  }
  assert.deepEqual(errors, []);
  await page.close();
  console.log("PASS website permission", scenario);
}

async function checkRememberedEditing(browser) {
  const ticket = "a".repeat(64);
  const token = "b".repeat(64);
  const modes = [];
  let pending, approval, editing;
  const { page, errors } = await editorPage(browser, "granted", (route, url, request) => {
    const reply = (json) => route.fulfill({ headers, json });
    if (url.href === pair) return reply({ ticket, code: "327" });
    if (url.href === `${pair}/status`) {
      pending = route;
      return;
    }
    if (url.pathname === "/mcp/approve") {
      editing = request.postDataJSON().editing;
      approval = route;
      return;
    }
    if (url.pathname === "/mcp/permission") {
      const data = request.postDataJSON();
      editing = data.editing;
      modes.push(data.mode);
      return reply({ approved: true, editing });
    }
    if (url.pathname === "/mcp/poll") return reply({ approved: true, editing, job: null });
    if (url.pathname === "/mcp/revoke") return reply({});
    return route.abort();
  });
  const checkbox = (name) => page.getByRole("checkbox", { name, exact: true });
  const edit = checkbox("Allow editing");
  const remember = checkbox("Remember editing for Codex");
  const status = page.locator(".agent-access-status");
  const connected = (mode) => expect(status).toContainText(`Connected · ${mode}`);
  const connect = async (assistant, mode, forget = false) => {
    // A fresh project on each visit must still wait for both steps of the handshake.
    pending = approval = undefined;
    modes.length = 0;
    await page.goto(site);
    await page.getByRole("button", { name: "Pliant project menu" }).click();
    await page.getByRole("button", { name: "Connect assistant…" }).click();
    await expect.poll(() => !!pending).toBe(true);
    if (forget) {
      await expect(remember).toBeChecked();
      await remember.uncheck();
    }
    assert.equal(approval, undefined);
    await pending.fulfill({ headers, json: { assistant, token } });
    await expect.poll(() => !!approval).toBe(true);
    assert.equal(editing, false);
    assert.deepEqual(modes, []);
    await approval.fulfill({ headers, json: { approved: true, editing: false } });
    await connected(mode);
    assert.deepEqual(modes, mode === "read-only" ? [] : [mode]);
    await expect(edit).toBeChecked({ checked: mode !== "read-only" });
  };

  await connect("Codex", "read-only");
  await expect(remember).toBeHidden();
  const launcher = page.getByRole("button", { name: "Open assistant access", exact: true });
  const panel = page.locator("#local-agent-panel");
  await page.getByRole("button", { name: "Dismiss agent access" }).press("Escape");
  await expect(launcher).toBeFocused();
  await expect(launcher).toHaveAttribute("aria-expanded", "false");
  await expect(panel).toHaveJSProperty("inert", true);
  await expect(panel).toBeHidden();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await launcher.click();
  await expect(launcher).toHaveAttribute("aria-expanded", "true");
  await expect(panel).toHaveJSProperty("inert", false);
  assert.equal(await panel.evaluate((el) => el.getAnimations({ subtree: true }).length), 0);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await edit.check();
  await connected("direct");
  await expect(remember).not.toBeChecked();
  await connect("Codex", "read-only");
  await edit.check();
  await connected("direct");
  await remember.check();
  const stored = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
  assert(!stored.includes(ticket) && !stored.includes(token));
  await connect("Claude Desktop", "read-only");
  await connect("Codex", "direct");
  await expect(remember).toBeChecked();
  await remember.uncheck();
  await expect(edit).toBeChecked();
  assert.deepEqual(modes, ["direct"]);
  await remember.check();
  await checkbox("Review before applying").check();
  await connected("review");
  await connect("Codex", "review");
  await expect(checkbox("Review before applying")).toBeChecked();
  await edit.uncheck();
  await connected("read-only");
  await connect("Codex", "read-only");
  await edit.check();
  await connected("direct");
  await remember.check();
  await connect("Codex", "read-only", true);
  await connect("Codex", "read-only");
  assert.deepEqual(errors, []);
  await page.close();
  console.log("PASS remembered website editing, review, assistant isolation and opt-out");
}

async function checkRememberedPairing(browser) {
  const browserKey = "c".repeat(64);
  const offer = "d".repeat(64);
  const actions = [];
  let ready = 0;
  let editing = false;
  let forgotten = false;
  let target;
  const { page, errors } = await editorPage(browser, "granted", (route, url, request) => {
    const reply = (json, status = 200) => route.fulfill({ headers, json, status });
    const data = request.postDataJSON();
    if (url.href === pair) {
      assert.equal(data.rememberCodex, true);
      actions.push("pair");
      return reply({ ticket: "a".repeat(64), code: "327" });
    }
    if (url.href === `${pair}/status`)
      return reply({ assistant: "Codex", token: "b".repeat(64), browserKey });
    if (url.pathname === "/mcp/codex/ready") {
      ready++;
      assert.equal(request.headers().authorization, `Bearer ${browserKey}`);
      if (forgotten) return reply({}, 403);
      target = data;
      return reply({ offer });
    }
    if (url.pathname === "/mcp/codex/connect") {
      assert.equal(request.headers().authorization, `Bearer ${browserKey}`);
      assert.equal(data.tabId, target.tabId);
      assert.equal(data.projectId, target.projectId);
      assert.equal(data.offer, offer);
      actions.push("reconnect");
      return reply({ assistant: "Codex", token: "e".repeat(64) });
    }
    if (url.pathname === "/mcp/approve" || url.pathname === "/mcp/permission") {
      editing = data.editing;
      actions.push(editing ? data.mode : "read-only");
      return reply({ approved: true, editing });
    }
    if (url.pathname === "/mcp/poll") return reply({ approved: true, editing, job: null });
    if (url.pathname === "/mcp/revoke" || url.pathname === "/mcp/codex/leave") return reply({});
    return route.abort();
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const checkbox = (name) => page.getByRole("checkbox", { name, exact: true });
  const status = page.locator(".agent-access-status");
  const saved = () => page.evaluate((key) => Object.values(localStorage).includes(key), browserKey);
  await page.goto(site);
  await expect(button("Pliant project menu")).toBeVisible();
  assert.equal(ready, 0);
  assert.deepEqual(actions, []);
  await button("Pliant project menu").click();
  await button("Connect assistant…").click();
  await expect(status).toContainText("Connected · read-only");
  assert.equal(await saved(), true);
  await checkbox("Allow editing").check();
  await expect(status).toContainText("Connected · direct");
  await checkbox("Remember editing for Codex").check();
  assert.equal(ready, 0);

  // Reload and wait for the Codex offer without clicking either Connect button.
  await page.reload();
  await expect(status).toContainText("Connected · direct", { timeout: 10000 });
  assert.deepEqual(actions, ["pair", "read-only", "direct", "reconnect", "read-only", "direct"]);
  await expect(checkbox("Remember editing for Codex")).toBeChecked();
  forgotten = true;
  await button("Revoke access").click();
  await expect.poll(saved).toBe(false);
  const stopped = ready;
  await delay(1300);
  assert.equal(ready, stopped, "A forgotten pairing kept announcing this tab");
  assert.deepEqual(errors, []);
  await page.close();
  console.log("PASS remembered Codex pairing, automatic editing and forgotten browser");
}

const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
});
try {
  for (const scenario of [
    "late grant",
    "in flight",
    "cancelled",
    "denied",
    "granted",
    "legacy",
    "invalid",
  ])
    await check(browser, scenario);
  await checkRememberedEditing(browser);
  await checkRememberedPairing(browser);
} finally {
  await browser.close();
}
