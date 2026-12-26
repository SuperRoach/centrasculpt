import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { createServer, preview } from "vite";
import { createBaseProject } from "../work/test-build/layers.mjs";
import { saveSculptProject } from "../work/test-build/project.mjs";
import { SDFVolume } from "../work/test-build/sdf.mjs";

const dev = process.env.HANDOFF_DEV === "1";
const base = process.env.CENTRA_PAGES_BASE || "/";
const host = "127.0.0.1",
  port = Number(process.env.HANDOFF_PORT ?? 5297);
const origin = `http://${host}:${port}${base}`;
process.env.CENTRA_HANDOFF = "1";
const server = dev
  ? await createServer({ base, server: { host, port, strictPort: true, hmr: false } })
  : await preview({
      base,
      build: { outDir: process.env.PWA_OUT_DIR || "dist" },
      preview: { host, port, strictPort: true },
    });
if (dev) await server.listen();
const project = createBaseProject(new SDFVolume(64), {
  mode: "add",
  radius: 0.2,
  strength: 0.7,
  hardness: 0.3,
  camera: { position: [2, 2, 3], target: [0, 0, 0] },
});
project.name = "Ergonomic grip";
const bytes = Buffer.from(saveSculptProject(project));
assert(bytes.length > 1024 * 1024);
let browser;
const pages = [],
  errors = [],
  signals = [];
async function device() {
  const context = await browser.newContext({
    viewport: { width: 1250, height: 800 },
    deviceScaleFactor: 0.65,
  });
  const page = await context.newPage();
  pages.push(page);
  page.setDefaultTimeout(20000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (request) => {
    if (request.url().endsWith("/__centra-handoff")) signals.push(request.postData());
  });
  await page.goto(origin, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#project-menu-toggle");
  return page;
}
async function show(page, expected = "#handoff-create") {
  await page.click("#project-menu-toggle");
  await page.click("#project-more summary");
  await page.click('[data-project-menu="quest-handoff"]');
  await page.waitForSelector(expected);
}
async function pair(sender, receiver) {
  await show(sender);
  await show(receiver);
  await sender.click("#handoff-create");
  await sender.waitForSelector("#handoff-code");
  const code = await sender.textContent("#handoff-code");
  assert.match(code, /^\d{8}$/);
  await receiver.fill("#handoff-entry", code);
  await receiver.click("#quest-handoff button[type=submit]");
  await Promise.all([sender, receiver].map((p) => p.waitForSelector("#handoff-confirm")));
  const check = await sender.textContent("#handoff-code");
  assert.match(check, /^[A-F0-9]{6} [A-F0-9]{6}$/);
  assert.equal(await receiver.textContent("#handoff-code"), check);
}
async function status(page, match) {
  await page.locator("#quest-handoff p").filter({ hasText: match }).waitFor();
}
async function transfer(sender, receiver) {
  await pair(sender, receiver);
  await sender.click("#handoff-confirm");
  await status(sender, /other device to approve/);
  assert.equal(await receiver.textContent("#handoff-confirm"), "Accept copy");
  await receiver.click("#handoff-confirm");
  await status(sender, /Copy delivered/);
  await status(receiver, /Received .*grip.form/);
  assert.equal(await receiver.textContent("#handoff-confirm"), "Open copy");
  await sender.click("#handoff-cancel");
}

async function manualTransfer() {
  const page = await device();
  await page.waitForSelector("#header-save:enabled");
  // No WebRTC and no native share sheet. Only a download and the local file
  // picker are available. The test never invokes the OS sharing implementation.
  await page.evaluate(() => {
    Object.defineProperty(window, "RTCPeerConnection", { value: undefined });
    Object.defineProperty(navigator, "share", { value: undefined, configurable: true });
  });
  await show(page, "#handoff-download");
  assert.ok(await page.locator("#handoff-share").isHidden());
  await page.setInputFiles("#handoff-file", {
    name: "Grip.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("wrong extension"),
  });
  await status(page, /ending in .form/);
  const pick = page.waitForEvent("filechooser");
  await page.click("#handoff-open");
  await (await pick).setFiles({
    name: "Ergonomic grip.form",
    mimeType: "application/x-centra-sculpt",
    buffer: bytes,
  });
  await page
    .locator("#project-message")
    .filter({ hasText: /Received .*grip.form/ })
    .waitFor({ state: "attached" });

  await page.evaluate(() => {
    window.sharedFiles = [];
    Object.defineProperties(navigator, {
      canShare: {
        value: ({ files }) =>
          files?.length === 1 &&
          files[0].name.endsWith(".form") &&
          files[0].type === "application/x-centra-sculpt",
      },
      share: {
        value: async ({ files }) => {
          window.sharedFiles.push(files[0].name);
          throw new DOMException("Mock cancelled", "AbortError");
        },
      },
    });
  });
  await show(page, "#handoff-share");
  await page.click("#handoff-share");
  await page.waitForSelector("#handoff-confirm");
  assert.deepEqual(await page.evaluate(() => window.sharedFiles), []);
  await page.click("#handoff-confirm");
  await status(page, /Sharing cancelled/);
  assert.deepEqual(await page.evaluate(() => window.sharedFiles), ["Ergonomic grip.form"]);
  const download = page.waitForEvent("download");
  await page.click("#handoff-download");
  const copy = await download;
  assert.equal(copy.suggestedFilename(), "Ergonomic grip.form");
  assert.equal(await copy.failure(), null);
  await status(page, /Download requested/);
  await page.click("#handoff-cancel");
  console.log(
    "Manual handoff validated file selection, explicit mock sharing, cancellation and download.",
  );
}

try {
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
  });
  const desktop = await device(),
    headset = await device();
  await desktop.evaluate((payload) => {
    const dt = new DataTransfer();
    dt.items.add(
      new File([Uint8Array.from(atob(payload), (c) => c.charCodeAt(0))], "Ergonomic grip.form"),
    );
    document.body.dispatchEvent(
      new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }),
    );
  }, bytes.toString("base64"));
  await desktop.waitForFunction(() => document.title.startsWith("Ergonomic grip.form"));
  console.log("Loaded fixture, pairing two devices");
  await pair(desktop, headset);
  await headset.click("#handoff-cancel");
  await status(desktop, /cancelled|disconnected/);
  await desktop.click("#handoff-cancel");

  console.log("Cancelled first session, sending copy");
  await transfer(desktop, headset);
  assert.match(await desktop.title(), /^Ergonomic grip.form/);
  await headset.click("#handoff-confirm");
  await headset
    .locator("#project-message")
    .filter({ hasText: /Received .*grip.form/ })
    .waitFor({ state: "attached" });
  await desktop.locator("#viewport > canvas").first().click();
  await desktop.waitForSelector("#header-save:is([data-state=unsaved],[data-state=autosaved])");
  console.log("Received copy, sending back");
  await transfer(headset, desktop);
  const guard = desktop.waitForEvent("dialog");
  const open = desktop.click("#handoff-confirm");
  const dialog = await guard;
  await dialog.dismiss();
  assert.match(dialog.message(), /Replace unsaved work/);
  await open;
  assert.match(await desktop.title(), /^Ergonomic grip.form/);
  await desktop.waitForSelector("#header-save:is([data-state=unsaved],[data-state=autosaved])");
  await manualTransfer();
  assert.deepEqual(errors, []);
  assert(signals.some((data) => data.includes('"answer"')));
  assert(signals.every((data) => data.length <= 16384 && !data.includes("Ergonomic")));
  console.log(
    "Two isolated Chromium contexts paired, cancelled, transferred a .form in both directions and preserved dirty work.",
  );
} catch (error) {
  console.error(error.message);
  for (const page of pages)
    console.error(
      await page.locator("#quest-handoff").textContent({ timeout: 2000 }),
      await page.locator("#project-message").textContent({ timeout: 2000 }),
    );
  console.error(errors);
  throw error;
} finally {
  await browser?.close();
  await server.close();
}
