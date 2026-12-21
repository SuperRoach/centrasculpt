// Run after npm run build. Uses a disposable Chromium session and the Pi 4 example.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { chromium } from "@playwright/test";

const fixture = "work/phase-15/semantics/USB-housing.form";
if (!existsSync(fixture)) await import("./example-semantics.mjs");
const port = process.env.CENTRA_MANUFACTURING_SMOKE_PORT ?? "5274";
const url = `http://127.0.0.1:${port}`;
const server = spawn(
  process.execPath,
  [
    "node_modules/vite/bin/vite.js",
    "preview",
    "--host",
    "127.0.0.1",
    "--port",
    port,
    "--strictPort",
  ],
  { stdio: "inherit" },
);
let browser;

async function checkSculpting(browser, errors) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1024 } });
  page.on("pageerror", (error) => errors.push(error.message));
  const modules = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (/\/assets\/manufacturing-[^/]+\.js$/.test(path)) modules.push(path);
  });
  await page.goto(url);
  await page.locator('#sculpt-layout[aria-pressed="true"]').waitFor();
  await page.locator("#add.active").waitFor();
  const panel = page.locator("#manufacturing-profiles");
  assert(await panel.isHidden());

  // A non-default brush and radius catch inspections that reset sculpt settings.
  await page.locator("#subtract").click();
  await page.locator("#radius").press("ArrowRight");
  const radius = await page.locator("#radius").inputValue();
  const history = page.locator("#history-info");
  const stroke = async () => {
    assert.equal(await page.locator("#sculpt-layout").getAttribute("aria-pressed"), "true");
    assert.equal(await page.locator("#subtract").getAttribute("aria-pressed"), "true");
    assert.equal(await page.locator("#radius").inputValue(), radius);
    const canvas = page.locator("#viewport > canvas").first();
    const box = await canvas.boundingBox();
    const x = box.x + box.width / 2,
      y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 24, y + 8, { steps: 3 });
    await page.mouse.up();
    await history.filter({ hasText: "1 undo · 0 redo" }).waitFor({ state: "attached" });
    await page.locator("#undo").click();
    await history.filter({ hasText: "0 undo · 1 redo" }).waitFor({ state: "attached" });
  };
  await stroke();
  await page.locator("#open-export").click();
  await panel.locator(":scope > summary").waitFor();
  assert.deepEqual(modules, [], "Sculpting and ordinary export loaded profile modules.");
  await panel.locator(":scope > summary").click();
  await panel.getByRole("button", { name: "Inspect model" }).click();
  await panel
    .getByRole("status")
    .filter({ hasText: /Sampled at/ })
    .waitFor({ timeout: 120000 });
  assert.ok(modules.length, "The request listener must observe the lazy profile import.");
  await page.locator("#close-export").click();
  assert(await panel.isHidden());
  assert.equal(await history.textContent(), "0 undo · 1 redo");
  await stroke();
  await page.context().close();
  console.log(
    "PASS: real desktop strokes and Undo before and after inspection, brush retained, profile modules loaded on demand.",
  );
}

try {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(url)).ok) break;
    } catch (error) {
      if (i === 59) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
    args: ["--enable-unsafe-swiftshader"],
  });
  const errors = [];
  await checkSculpting(browser, errors);
  const page = await browser.newPage({ viewport: { width: 1440, height: 1024 } });
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(url);
  const open = page.locator("#open-export");
  const panel = page.locator("#manufacturing-profiles");
  const disclosure = panel.locator(":scope > summary");
  const status = panel.getByRole("status");
  const report = panel.getByRole("region", { name: "Manufacturing results" });
  const button = (name) => panel.getByRole("button", { name, exact: true });
  const inspect = button("Inspect model");
  const history = page.locator("#history-info");
  const downloads = async (control) => {
    const event = page.waitForEvent("download");
    await control.click();
    return readFile(await (await event).path());
  };
  async function snapshot() {
    await page.getByRole("button", { name: "Pliant Sculpt project menu" }).click();
    return downloads(page.getByRole("button", { name: "Download .form", exact: true }));
  }

  await page.locator("#project-file").setInputFiles(fixture);
  await page.locator('[data-library-action="library:open"]').click();
  await page
    .locator("#project-message")
    .filter({ hasText: /^Opened / })
    .waitFor({ timeout: 190000 });
  const before = await snapshot();
  const undo = await history.textContent();
  assert(await panel.isHidden());
  await open.click();
  assert.equal(await panel.locator("input,select").count(), 0);
  await disclosure.click();
  await inspect.waitFor();
  assert.equal(await status.textContent(), "");
  assert.equal(await report.textContent(), "");
  await panel.getByLabel("Object or part").selectOption({ label: "USB housing Base" });
  await panel.getByLabel("Check fit against").selectOption({ label: "USB housing Lid" });
  await panel.getByLabel("Screw diameter").fill("1.8");
  await inspect.click();
  await status.filter({ hasText: /Sampled at/ }).waitFor({ timeout: 120000 });
  const screening = await report.textContent();
  assert.match(screening, /Checks with different outcomes/);
  assert.match(screening, /FDM example/);
  assert.match(screening, /Resin example/);
  assert.match(screening, /Lid fit/);
  assert.match(screening, /Post 4 predicted radial clearance/);

  await panel.getByLabel("Compare with").selectOption("");
  assert.equal(await report.textContent(), "");
  await panel.getByText("Limits and test coupons", { exact: true }).first().click();
  await panel.getByText("Calibrate with a hole coupon", { exact: true }).first().click();
  await panel.getByLabel("Nominal diameter (mm)", { exact: true }).first().fill("2");
  await inspect.click();
  await status.filter({ hasText: /calibration coupon/ }).waitFor();
  await panel.getByLabel("Measured diameter (mm)", { exact: true }).first().fill("1.9");
  assert(await panel.getByLabel("Hole diameter compensation (mm)").first().isDisabled());
  await panel.getByText("Validate with a second hole", { exact: true }).first().click();
  await panel.getByLabel("Validation nominal").first().fill("3");
  await panel.getByLabel("Validation measured").first().fill("2.5");
  await panel.getByLabel("Allowed error").first().fill("0.05");

  const settings = await downloads(button("Download profiles"));
  const data = JSON.parse(settings);
  assert.equal(data.length, 1);
  assert.equal(data[0].coupon.measuredDiameterMM, 1.9);
  assert.equal(data[0].validationCoupon.toleranceMM, 0.05);
  const upload = (buffer) =>
    panel
      .locator('input[type="file"]')
      .setInputFiles({ name: "test.json", mimeType: "application/json", buffer });
  await upload(Buffer.from('[{"name":"Incomplete"}]'));
  await status.filter({ hasText: /Check profile/ }).waitFor();
  await panel.getByLabel("Profile A").selectOption("other");
  await upload(settings);
  await status.filter({ hasText: /Loaded profile settings/ }).waitFor();
  assert.equal(await panel.getByLabel("Profile A").inputValue(), "fdm");
  await inspect.click();
  await status.filter({ hasText: /Sampled at/ }).waitFor({ timeout: 120000 });
  assert.match(await report.textContent(), /0\.1 mm from calibration coupon/);
  assert.match(await report.textContent(), /Validation coupon diameter error/);
  assert.doesNotMatch(await report.textContent(), /Resin example/);

  await panel.getByLabel("Build direction").selectOption("-Z");
  // Press both buttons in one task to cover even a fast host.
  await panel.evaluate((element) => {
    const press = (name) =>
      [...element.querySelectorAll("button")].find((b) => b.textContent === name).click();
    press("Inspect model");
    press("Cancel inspection");
  });
  assert.equal(await status.textContent(), "Inspection cancelled.");
  assert.equal(await report.textContent(), "");
  await page.locator("#close-export").click();
  assert(await panel.isHidden());
  assert.deepEqual(await snapshot(), before);
  assert.equal(await history.textContent(), undo);
  assert.deepEqual(errors, []);
  console.log(
    "PASS: profiles are opt-in, differences reported, calibration and validation checked, profile JSON round trips, cancellation preserves native project and history.",
  );
} finally {
  await browser?.close();
  server.kill();
}
