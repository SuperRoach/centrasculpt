// Run after npm run build. Uses disposable browser storage and the ignored rail copy.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import { preview } from "vite";

const port = Number(process.env.SAVE_SMOKE_PORT ?? 53944);
const fixture = process.argv[2] ?? "work/phase-11-4/rail-test-bevel.form";
const server = await preview({
  preview: { host: "127.0.0.1", port, strictPort: true, open: false },
});
let browser;
try {
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
  });
  const page = await browser.newPage({ viewport: { width: 1100, height: 760 } });
  page.setDefaultTimeout(60000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) => d.accept());
  await page.goto(`http://127.0.0.1:${port}/?deferHiddenMeshes=1&reuseNativeRecords=1`);
  const dialog = page.locator('[aria-label="Project library"]');
  const file = page.locator("#project-file");
  const download = async () => {
    await page.locator("#project-menu-toggle").click();
    const [item] = await Promise.all([
      page.waitForEvent("download"),
      page.locator('[data-project-menu="download-current"]').click(),
    ]);
    return readFileSync(await item.path());
  };
  await page.locator("#header-save").click();
  await page.locator("#header-save[data-state=saved]").waitFor();
  const original = await download();
  assert((await download()).equals(original));
  const status = page.locator("#project-message");
  await file.setInputFiles({
    name: "broken.form",
    mimeType: "application/octet-stream",
    buffer: original.subarray(0, 100),
  });
  await status.filter({ hasText: /invalid|truncated|corrupt|metadata|length|size/i }).waitFor();
  assert((await download()).equals(original));
  await file.setInputFiles(fixture);
  await dialog.locator('[data-library-action="library:open"]').click();
  await page.locator(".opening-orbit").waitFor();
  await page.mouse.move(500, 400);
  await page.mouse.down({ button: "right" });
  await page.mouse.move(560, 420, { steps: 4 });
  await page.mouse.up({ button: "right" });
  await page.keyboard.press("Control+z");
  await page.locator(".opening-status").filter({ hasText: "Source preview" }).waitFor();
  await page.locator(".opening-cancel").click();
  await dialog.locator(".library-status.error").waitFor();
  await dialog.locator('[data-library-action="close"]').click();
  assert((await download()).equals(original));
  console.log(
    "PASS corrupt import, repeat downloads, orbit and cancel during assembly restoration preserve previous project",
  );
  await file.setInputFiles(fixture);
  await dialog.locator('[data-library-action="library:open"]').click();
  await page.locator(".opening-orbit").waitFor();
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await dialog.locator(".library-status.error").waitFor();
  await dialog.locator('[data-library-action="close"]').click();
  assert((await download()).equals(original));
  console.log("PASS interrupted worker, rollback and retry");
  await file.setInputFiles(fixture);
  await dialog.locator('[data-library-action="library:open"]').click();
  await dialog.waitFor({ state: "hidden" });
  const prior = await download();
  const metadata = JSON.parse(prior.subarray(16, 16 + prior.readUInt32LE(12)).toString());
  assert(metadata.displayPreferences.assemblyPreview);
  await file.setInputFiles(fixture);
  await dialog.locator('[data-library-action="library:open"]').click();
  await page.locator(".opening-status").filter({ hasText: "Source preview" }).waitFor();
  await page.locator(".opening-cancel").click();
  await dialog.locator(".library-status.error").waitFor();
  await dialog.locator('[data-library-action="close"]').click();
  assert((await download()).equals(prior));
  assert.deepEqual(errors, []);
  console.log(
    "PASS interrupted replacement restores the prior rail assembly and exact native bytes",
  );
} finally {
  await browser?.close();
  await server.close();
}
