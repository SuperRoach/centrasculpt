// Run after npm run build. The HTTPS site and every connector response are
// intercepted in a disposable profile. No desktop app or public server is used.
import assert from "node:assert/strict";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";

const site = "https://editor.invalid";
const pair = "http://127.0.0.1:43126/mcp/pair";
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

async function check(browser, scenario) {
  const page = await browser.newPage({ serviceWorkers: "block" });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const ready = ["granted", "legacy", "invalid"].includes(scenario);
  const code = {
    code: scenario === "legacy" ? "654321" : scenario === "invalid" ? "6543" : "327",
    ticket: "a".repeat(64),
  };
  await page.addInitScript(installPermission, ready ? "granted" : "prompt");
  let attempts = 0;
  let first;
  await page.route("**/*", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === site) {
      const path = url.pathname === "/" ? "index.html" : url.pathname;
      return route.fulfill({ path: join("dist", path) });
    }
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (url.href === pair && request.method() === "POST") {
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
  });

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
        await expect(panel.getByRole("status")).toContainText(/blocked|denied/i);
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
} finally {
  await browser.close();
}
