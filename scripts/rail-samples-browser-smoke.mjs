// Use only an isolated Chromium profile and fresh local project.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { preview } from "vite";

const server = await preview({ preview: { host: "127.0.0.1", port: 5399, strictPort: true } });
let browser;
try {
  browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(server.resolvedUrls.local[0]);
  await page.click("#build-layout");
  const panel = page.locator(".enclosure-panel");
  await panel.locator(":scope > summary").click();
  const samples = page.locator("#rail-samples");
  const history = () => page.textContent("#history-info");
  const initial = await history();
  assert(await samples.isHidden());
  await panel.getByLabel("Lid style").selectOption("slide-on");
  await samples.locator("summary").click();
  const download = samples.getByRole("button", { name: /Download fit samples/ });
  for (const input of await samples.locator("input").all()) await input.fill("20");
  await download.click();
  await samples.getByText(/do not fit/).waitFor();
  for (const input of await samples.locator("input").all()) await input.fill("180");
  const [file] = await Promise.all([page.waitForEvent("download"), download.click()]);
  assert.match(file.suggestedFilename(), /rail samples\.3mf$/);
  const model = strFromU8(unzipSync(await readFile(await file.path()))["3D/3dmodel.model"]);
  assert.equal(model.match(/<item /g).length, 6);
  assert.equal(await history(), initial);
  assert(
    await samples.locator('[role="group"] button').evaluateAll(
      (buttons) =>
        buttons.length === 3 &&
        buttons.every((button) => {
          const text = document.createRange();
          text.selectNodeContents(button);
          return text.getClientRects().length === 1;
        }),
    ),
    "Each clearance choice should fit on a single line",
  );
  await samples.screenshot({ path: "work/rail-samples.png" });

  const gap = panel.locator('[data-enclosure-field="clearanceMm"]');
  const choose = async (value) => {
    await samples.getByRole("button", { name: new RegExp(`Use ${value} mm`) }).click();
    assert.equal(await gap.inputValue(), String(Number(value)));
  };
  const commit = async (name) => {
    try {
      await panel.getByRole("button", { name, exact: true }).click();
      await panel
        .locator(".enclosure-status")
        .filter({ hasText: "Enclosure updated" })
        .waitFor({ timeout: 60000 });
    } catch (error) {
      console.error(name, await panel.locator(".enclosure-status").textContent(), errors);
      throw error;
    }
  };
  await choose("0.10");
  await commit("Create enclosure");
  const afterCreate = await history();
  await choose("0.20");
  assert.equal(await history(), afterCreate);
  await commit("Apply changes");
  assert.match(await history(), /2 undo/);
  await page.click("#undo");
  await page.waitForFunction(
    () => document.querySelector('[data-enclosure-field="clearanceMm"]').value === "0.1",
  );
  assert.deepEqual(errors, []);
  console.log("Slide-on fit samples passed bed limits, download, create, update and undo.");
} finally {
  await browser?.close();
  await server.close();
}
