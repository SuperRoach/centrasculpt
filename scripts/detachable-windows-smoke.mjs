import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { createServer, preview } from "vite";

const serverOptions = { host: "127.0.0.1", port: 5392, strictPort: true };
const server = process.env.WINDOWS_PREVIEW
  ? await preview({ build: { outDir: process.env.PWA_OUT_DIR || "dist" }, preview: serverOptions })
  : await (await createServer({ server: { ...serverOptions, watch: null, hmr: false } })).listen();
let browser;
try {
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
  });
  const context = await browser.newContext({ viewport: { width: 1366, height: 850 } });
  context.setDefaultTimeout(15000);
  const errors = [];
  context.on("weberror", (error) => {
    errors.push(error.error().message);
    console.error(error.error());
  });
  const editor = await context.newPage();
  await editor.goto(server.resolvedUrls.local[0], { waitUntil: "domcontentloaded" });
  await editor.locator("#toggle-layers").waitFor();
  if (process.env.WINDOWS_PREVIEW) {
    await editor.waitForFunction(
      () => document.getElementById("offline-status")?.textContent === "Ready offline",
    );
    await context.setOffline(true);
    await editor.reload({ waitUntil: "domcontentloaded" });
    await editor.locator("#toggle-layers").waitFor();
  }
  const chooser = async () => {
    await editor.click("#project-menu-toggle");
    await editor.click("#project-more summary");
    await editor.click('[data-project-menu="windows"]');
    await editor.locator("#detachable-windows[open]").waitFor();
  };
  const layers = editor.locator('[data-window="layers"]');
  const images = editor.locator('[data-window="images"]');
  async function popup(button) {
    const [page] = await Promise.all([context.waitForEvent("page"), button.click()]);
    await page.locator(".window-toolbar").waitFor();
    assert.match(await page.title(), / — Pliant$/);
    const icon = (tab) =>
      tab
        .locator('link[rel="icon"]')
        .first()
        .evaluate((link) => link.href);
    assert.equal(await icon(page), await icon(editor));
    return page;
  }
  const width = () => editor.locator("#viewport").evaluate((node) => node.offsetWidth);
  const toggle = editor.locator("#toggle-layers");
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  await editor.locator("main > .layers-panel").waitFor();
  const original = await width();
  // Only the blocked-window scenario is mocked. Later windows are real popups.
  await chooser();
  await editor.evaluate(() => {
    window.originalLayers = document.querySelector(".layers-panel");
    const open = window.open;
    window.open = () => {
      window.open = open;
      return null;
    };
  });
  await layers.click();
  await editor.locator('#detachable-windows [role="alert"]').waitFor();
  assert.equal(await editor.locator("main > .layers-panel").count(), 1);
  await editor.screenshot({ path: "work/pwa/windows.png" });

  const inspector = await popup(layers);
  await inspector.setViewportSize({ width: 380, height: 780 });
  assert.equal(await editor.locator(".layers-panel").count(), 0);
  await inspector.waitForFunction(() => getComputedStyle(document.body).display === "flex");
  assert((await width()) > original);
  await inspector.locator("#new-layer-resolution").selectOption("64");
  await inspector.click("#new-layer");
  await inspector.locator(".hierarchy-row").nth(1).waitFor();
  const rename = inspector.locator(".active [data-layer-focus=rename]");
  await rename.fill("Grip detail");
  await rename.press("Enter");
  await inspector.getByRole("button", { name: "Grip detail", exact: true }).waitFor();
  await inspector.screenshot({ path: "work/pwa/windows-layers.png" });
  const field = inspector.locator('[data-transform-field="px"]');
  const before = await field.inputValue();
  await field.fill("12.5");
  await field.press("Enter");
  await editor.click("#undo");
  assert.equal(await field.inputValue(), before);
  await editor.click("#redo");
  assert.equal(await field.inputValue(), "12.5");

  await inspector.locator(".hierarchy-row.active input[type=color]").click();
  await editor.locator(".desktop-colour-picker[open]").waitFor();
  await inspector.locator(".layers-panel[inert]").waitFor();
  await editor.click(".cancel-colour");
  await inspector.locator(".layers-panel:not([inert])").waitFor();
  await editor.click("#camera-options");
  await editor.click('.shading-options [data-render-style="matte"]');
  await inspector.locator('[data-render-style="matte"][aria-pressed=true]').waitFor();

  await chooser();
  const viewer = await popup(images);
  await viewer.setViewportSize({ width: 440, height: 400 });
  await viewer.getByText(/Import a PNG/).waitFor();
  await editor
    .locator("#reference-panel input[type=file]")
    .setInputFiles(["public/icons/form-256.png", "public/icons/pliant-512.png"]);
  const image = viewer.locator(".reference-window-frame img");
  await image.waitFor();
  await viewer.getByLabel("Reference image").selectOption({ label: "pliant-512.png" });
  await viewer.waitForFunction(() => document.querySelector("img").naturalWidth === 512);
  assert((await image.boundingBox()).height < 400);
  await viewer.screenshot({ path: "work/pwa/windows-images.png" });
  await viewer.getByRole("button", { name: "100%" }).click();
  assert.equal((await image.boundingBox()).height, 512);

  await inspector.getByRole("button", { name: "Dock layers" }).click();
  const docked = editor.locator("main > .layers-panel");
  await docked.waitFor();
  assert.equal(await toggle.getAttribute("aria-expanded"), "true");
  assert.equal(await toggle.getAttribute("aria-controls"), "layers-panel");
  assert((await toggle.locator("svg").count()) > 0);
  assert(await docked.evaluate((panel) => panel === window.originalLayers));
  assert.equal(await width(), original);
  assert.equal(await editor.locator('[data-transform-field="px"]').inputValue(), "12.5");

  await chooser();
  const second = await popup(layers);
  await second.close();
  await docked.waitFor();
  await editor.getByRole("button", { name: "Grip detail", exact: true }).waitFor();
  await editor.click("#reset-transform");
  assert.equal(await editor.locator('[data-transform-field="px"]').inputValue(), "0");
  await chooser();
  await Promise.all([viewer.waitForEvent("close"), images.click()]);
  await chooser();
  const last = await popup(layers);
  await Promise.all([last.waitForEvent("close"), editor.close()]);
  assert.deepEqual(errors, []);
  console.log(
    "Detached Layers, undo/redo, dialog focus, image viewer, docking and cleanup passed.",
  );
} finally {
  await browser?.close();
  await server.close();
}
