import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { chromium } from "@playwright/test";

const port = Number(process.env.ENCLOSURE_SMOKE_PORT ?? 5296),
  origin = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, [
  "node_modules/vite/bin/vite.js",
  "preview",
  "--host",
  "127.0.0.1",
  "--port",
  String(port),
  "--strictPort",
]);
let browser;
try {
  await mkdir("work/phase-11-8", { recursive: true });
  await new Promise((resolve, reject) => {
    server.stdout.on("data", (data) => {
      if (data.toString().includes(origin)) resolve();
    });
    server.stderr.on("data", (data) => process.stderr.write(data));
    server.on("exit", (code) => reject(new Error(`Server exited ${code}`)));
  });
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
  });
  const page = await browser.newPage({ viewport: { width: 1366, height: 850 } });
  const errors = [];
  page.on("pageerror", (e) => {
    errors.push(e.message);
    console.error(e);
  });
  page.setDefaultTimeout(Number(process.env.ENCLOSURE_SMOKE_TIMEOUT_MS ?? 30000));
  await page.goto(origin, { waitUntil: "domcontentloaded" });
  await page.locator("#sculpt-layout").waitFor();
  await page.click("#build-layout");
  await page.locator(".build-shortcuts").getByText("Enclosure").click();
  const panel = page.locator(".enclosure-panel");
  const status = panel.locator(".enclosure-status");
  const width = panel.locator('[data-enclosure-field="innerWidthMm"]');
  const solid = () => status.filter({ hasText: "Solid preview samples" }).waitFor();
  const snap = async (name) => {
    await page.screenshot({ path: "work/phase-11-8/" + name + ".png" });
    console.log(name, await status.innerText());
  };
  const create = panel.getByRole("button", { name: "Create enclosure", exact: true });
  await snap("initial");
  await panel.getByText("Frame preview", { exact: true }).click();
  await solid();
  await snap("solid");
  await width.fill("42");
  await width.fill("38");
  await width.fill("");
  assert(await create.isDisabled());
  assert.match(await status.innerText(), /last valid/);
  await width.fill("36");
  await panel.getByText("X-ray", { exact: true }).click();
  await solid();
  await snap("xray");
  await panel.getByText("Technical", { exact: true }).click();
  await panel
    .locator('.enclosure-views button[aria-pressed="true"]')
    .filter({ hasText: "Technical" })
    .waitFor();
  await page.mouse.move(20, 20);
  const dimensions = page.locator(".enclosure-size-tag:visible");
  await dimensions.nth(2).waitFor();
  assert.deepEqual(await dimensions.allTextContents(), ["W 42 mm", "H 17 mm", "D 26 mm"]);
  for (const tag of await dimensions.all()) {
    const box = await tag.boundingBox(),
      viewport = await page.locator("#viewport").boundingBox();
    assert(
      box &&
        box.x >= viewport.x &&
        box.x + box.width <= viewport.x + viewport.width &&
        box.y >= viewport.y &&
        box.y + box.height <= viewport.y + viewport.height,
    );
  }
  await snap("technical");
  await panel.getByText("Solid", { exact: true }).click();
  await dimensions.first().waitFor({ state: "hidden" });
  const createStarted = performance.now();
  await create.click();
  await status.filter({ hasText: "Enclosure updated" }).waitFor();
  console.log("Enclosure evaluated view after create (ms)", performance.now() - createStarted);
  await width.fill("44");
  await solid();
  await snap("update");
  await panel.locator(".enclosure-cancel").click();
  assert(await panel.getByText("Apply changes", { exact: true }).isDisabled());
  await panel.getByText("Cutouts & mounting", { exact: true }).click();
  const feature = panel.locator(".enclosure-feature-panel");
  await feature.getByLabel("U from wall centre (mm)", { exact: true }).fill("3");
  await solid();
  await snap("cutout");
  await feature.getByRole("button", { name: "Apply attachment" }).click();
  await feature
    .getByRole("button", { name: "Apply attachment" })
    .filter({ hasText: "Save feature" })
    .waitFor();
  await feature.getByLabel("U from wall centre (mm)", { exact: true }).fill("5");
  await feature.getByRole("button", { name: "Cancel attachment preview" }).click();
  await panel.getByLabel("Live preview").uncheck();
  await width.fill("39");
  await panel.getByText("Preview changes", { exact: true }).click();
  await panel
    .locator(".enclosure-actions button:enabled")
    .filter({ hasText: "Apply changes" })
    .waitFor();
  assert.deepEqual(errors, []);
  console.log("Live and manual previews passed.");
} catch (e) {
  for (const page of browser?.contexts()[0].pages() ?? []) {
    console.error(await page.locator(".enclosure-panel").innerText());
    await page.screenshot({ path: "work/phase-11-8/error.png" });
  }
  throw e;
} finally {
  await browser?.close();
  server.kill();
}
