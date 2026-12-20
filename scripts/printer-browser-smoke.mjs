import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import { build } from "vite";

// Keep the whole test in memory. No real printer or API key is involved.
const [{ output }] = await build({
  configFile: false,
  logLevel: "error",
  build: { write: false, lib: { entry: "src/printer.ts", name: "Printer", formats: ["iife"] } },
});
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
});
try {
  const page = await browser.newPage();
  const requests = [];
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.hostname === "centra.invalid")
      return route.fulfill({
        contentType: "text/html",
        body: "<button id='open'>Printer</button>",
      });
    if (url.hostname !== "printer.invalid") return route.abort();
    const headers = {
      "Access-Control-Allow-Origin": "https://centra.invalid",
      "Access-Control-Allow-Methods": "GET, POST",
      "Access-Control-Allow-Headers": "X-Api-Key",
    };
    if (req.method() === "OPTIONS") return route.fulfill({ headers, status: 204 });
    requests.push(req);
    switch (url.pathname) {
      case "/api/job":
        return route.fulfill({ headers, json: { state: "Operational" } });
      case "/printer/objects/query":
        return route.fulfill({
          headers,
          json: {
            result: {
              status: {
                print_stats: { state: "printing", filename: "Grip.gcode" },
                virtual_sdcard: { progress: 0.5 },
              },
            },
          },
        });
      case "/server/files/upload": {
        const path = req.postData()?.match(/filename="([^"]+)"/)?.[1];
        return route.fulfill({
          headers,
          status: 201,
          json: { result: { item: { path, root: "gcodes" } } },
        });
      }
      default:
        return route.abort();
    }
  });
  await page.goto("https://centra.invalid/");
  const styles = await readFile("src/style.css", "utf8");
  await page.addStyleTag({ content: styles.replace(/^@import.*$/gm, "") });
  await page.addStyleTag({ content: output.find((o) => o.fileName.endsWith(".css")).source });
  await page.addScriptTag({ content: output.find((o) => o.type === "chunk").code });
  await page.evaluate(() => {
    const panel = window.Printer.printerPanel({ ready: () => true, notify: () => {} });
    document.querySelector("#open").onclick = panel.show;
  });
  const dialog = page.locator("dialog");
  const key = dialog.locator("[type=password]");
  const address = dialog.locator("[type=url]");
  const upload = dialog.locator("#printer-upload");
  const connect = dialog.locator("#printer-connect");
  const pick = () =>
    dialog.locator("[type=file]").setInputFiles({
      name: "Grip.gcode",
      mimeType: "text/plain",
      buffer: Buffer.from("; inert test"),
    });
  await page.click("#open");
  await address.fill("https://printer.invalid");
  await expect(dialog.locator(".printer-http")).toBeHidden();
  await key.fill("temporary-key");
  await pick();
  await expect(upload).toBeDisabled();
  assert.equal(requests.length, 0);
  await connect.click();
  await expect(dialog.locator("output")).toHaveText("Operational");
  await expect(upload).toBeEnabled();
  assert.equal(requests[0].headers()["x-api-key"], "temporary-key");
  await dialog.locator("select").selectOption("moonraker");
  await expect(key).toHaveValue("");
  await expect(upload).toBeDisabled();
  await address.fill("http://printer.local");
  await expect(connect).toBeDisabled();
  await dialog.locator("[type=checkbox]").check();
  await expect(connect).toBeEnabled();
  await address.fill("https://printer.invalid");
  await connect.click();
  await expect(dialog.locator("output")).toHaveText("printing · Grip.gcode · 50%");
  assert.equal(requests[1].headers()["x-api-key"], undefined);
  assert.equal(requests.length, 2);
  await expect(upload).toBeDisabled();
  await pick();
  await upload.click();
  await expect(dialog.locator("#printer-feedback")).toHaveText(/Uploaded Grip-[a-f\d]{12}\.gcode/);
  await expect(upload).toBeDisabled();
  assert.equal(requests.length, 3);
  assert.doesNotMatch(requests[2].postData(), /name="(print|select)"/);
  await mkdir("work/pwa", { recursive: true });
  await dialog.screenshot({ path: "work/pwa/printer.png" });
  await page.setViewportSize({ width: 340, height: 520 });
  assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await key.fill("temporary-key");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.click("#open");
  await expect(key).toHaveValue("");
  await expect(upload).toBeDisabled();
  assert.deepEqual(errors, []);
  console.log("Printer status, explicit upload, secret reset and narrow layout passed.");
} finally {
  await browser.close();
}
