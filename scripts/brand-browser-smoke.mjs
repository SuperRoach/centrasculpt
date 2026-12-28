import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { chromium, expect } from "@playwright/test";
import { createServer, preview } from "vite";

const address = { host: "127.0.0.1", port: 0 };
const base = process.env.CENTRA_PAGES_BASE || "/";
const site = await preview({ configFile: false, base, preview: address });
const docs = await createServer({
  configFile: false,
  server: { ...address, watch: null, hmr: false },
});
const origin = (server) => `http://127.0.0.1:${server.httpServer.address().port}`;
let browser;
try {
  await docs.listen();
  await mkdir("work/brand", { recursive: true });
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
  });
  const errors = [];
  const page = await browser.newPage({
    viewport: { width: 1366, height: 850 },
    serviceWorkers: "block",
  });
  page.on("pageerror", (error) => errors.push(error.message));
  page.setDefaultTimeout(15000);

  // Hold back the bundle to see what renders while the editor is starting.
  let resume;
  const gate = new Promise((done) => {
    resume = done;
  });
  await page.route("**/assets/editor-*.js", async (route) => {
    await gate;
    await route.continue();
  });
  await page.goto(origin(site) + base, { waitUntil: "commit" });
  const motion = async (selector) =>
    page
      .locator(selector + " .pliant-merge")
      .evaluate((element) => getComputedStyle(element).animationName);
  await expect(page.getByText("Loading Pliant…")).toBeVisible();
  assert.equal(await motion(".pliant-start"), "pliant-knead");
  resume();
  const menu = page.getByRole("button", { name: "Pliant project menu", exact: true });
  await menu.waitFor();
  await page.evaluate(() => document.fonts.ready);
  await expect(page).toHaveTitle("Pliant");
  const mark = menu.locator(".pliant-mark");
  const fixed = mark.locator("circle");
  const lobe = mark.locator(".pliant-merge g");
  const path = lobe.locator("path").first();
  const atRest = await path.getAttribute("d");
  const angle = await lobe.getAttribute("transform");
  const box = await mark.boundingBox();
  const anchor = await fixed.boundingBox();
  const target = await menu.boundingBox();
  assert.equal(await motion("#project-menu-toggle"), "none");
  await page.mouse.move(box.x + box.width * 0.15, box.y + box.height * 0.37);
  await expect(path).not.toHaveAttribute("d", atRest);
  await expect(lobe).not.toHaveAttribute("transform", angle);
  assert.deepEqual(await fixed.boundingBox(), anchor);
  assert.deepEqual(await menu.boundingBox(), target);
  await page.mouse.move(450, 90);
  await expect(lobe).toHaveAttribute("transform", angle);
  await expect(path).toHaveAttribute("d", atRest);
  await menu.press("Enter");
  const more = page.locator("#project-more summary");
  const handoff = page.locator('[data-project-menu="quest-handoff"]');
  await expect(handoff).toBeHidden();
  await more.press("Enter");
  await expect(handoff).toBeVisible();
  await page.keyboard.press("Escape");
  await menu.press("Enter");
  await expect(handoff).toBeHidden();
  await page.locator("#project-menu").screenshot({ path: "work/brand/menu.png" });
  await page.locator('[data-project-menu="about"]').click();
  await expect(page.locator("#about-version")).toHaveText(/^Version \d+\.\d+\.\d+$/);
  await expect(page.getByRole("heading", { name: "Pliant", exact: true })).toBeVisible();
  await expect(page.locator("#about-dialog a")).toHaveAttribute("href", base + "about");
  await page.locator("#about-dialog").screenshot({ path: "work/brand/about.png" });
  await page.keyboard.press("Escape");
  async function checkLibrary(expected) {
    await menu.press("Enter");
    // Sample synchronously while the request to list local projects is in flight.
    const names = await page.locator('[data-project-menu="library"]').evaluate((open) => {
      open.click();
      return ["#project-menu-toggle", ".library-status"].map(
        (selector) =>
          getComputedStyle(document.querySelector(selector + " .pliant-merge")).animationName,
      );
    });
    assert.deepEqual(names, [expected, expected]);
    await expect(menu).toHaveAttribute("data-busy", "false");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Project library" })).toBeHidden();
  }
  await page.emulateMedia({ reducedMotion: "reduce" });
  await checkLibrary("none");
  await page.mouse.move(box.x + 5, box.y + 5);
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  await expect(lobe).toHaveAttribute("transform", angle);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await checkLibrary("pliant-knead");
  for (const width of [1366, 800, 390, 361, 320]) {
    await page.setViewportSize({ width, height: 850 });
    await expect(mark).toBeVisible();
    const bounds = await menu.boundingBox();
    assert(bounds.width >= 44 && bounds.height >= 44);
    const save = await page.locator("#header-save").boundingBox();
    assert(save.x + save.width <= width, "Save clipped at " + width);
    await menu.click();
    await expect(page.locator("#project-menu")).toBeVisible();
    await page.keyboard.press("Escape");
  }
  console.log(
    "Pliant startup, pointer deformation, return, keyboard, busy and reduced motion passed.",
  );

  for (const path of ["about", "about/"]) {
    await page.goto(origin(site) + base + path);
    await expect(page).toHaveTitle(/^About Pliant/);
    await expect(page.locator(".launch")).toHaveAttribute("href", base);
    await page.evaluate(() => document.fonts.ready);
    for (const width of [1366, 800, 390, 320]) {
      await page.setViewportSize({ width, height: 850 });
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await expect(page.locator("#pip")).toBeEnabled();
    }
  }
  await page.locator(".menu").press("Enter");
  await expect(page.locator("nav")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("nav")).toBeHidden();
  const pip = page.locator("#pip");
  await pip.click();
  await expect(page.locator("#outfit")).toContainText("sunglasses");
  await expect(page.locator(".confetti")).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await pip.press("Space");
  await expect(page.locator("#outfit")).toContainText("beret");
  assert.equal(await page.locator(".confetti").count(), 0);
  await pip.press("Enter");
  await expect(page.locator("#outfit")).toContainText("VR");
  await pip.press("Escape");
  await expect(page.locator("#outfit")).toContainText("usual self");
  await page.locator(".photo").click();
  await page.locator("#preview img").evaluate((img) => img.decode());
  await page.keyboard.press("Escape");
  await expect(page.locator(".photo")).toBeFocused();
  const [sample] = await Promise.all([
    page.waitForEvent("download"),
    page.locator(".download").click(),
  ]);
  assert.equal(sample.suggestedFilename(), "Pip.form");
  assert.equal(await sample.failure(), null);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  console.log(
    "About page, mobile navigation, Pip, screenshot preview and project download passed.",
  );

  const unexpected = [];
  const checkRequest = (request) => {
    if (
      !request.url().startsWith(origin(site) + base) ||
      request.method() !== "GET" ||
      /\/assets\/editor-|\/mcp\//.test(request.url())
    )
      unexpected.push(request.url());
  };
  page.on("request", checkRequest);
  await page.getByText("Can I use an AI assistant?").press("Enter");
  await page.getByRole("link", { name: "Explore Pliant Connector" }).press("Enter");
  await expect(page).toHaveTitle(/^Pliant Connector/);
  await page.evaluate(() => document.fonts.ready);
  for (const width of [1366, 980, 390, 320]) {
    await page.setViewportSize({ width, height: 850 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.getByRole("button", { name: "Approve change" }).press("Enter");
    await expect(page.locator("#measurement")).toContainText("100 mm");
    await expect(page.locator(".case-100")).toBeVisible();
    await page.getByRole("button", { name: "Undo change" }).press("Space");
    await expect(page.locator("#measurement")).toContainText("80 mm");
    await expect(page.locator(".case-80")).toBeVisible();
  }
  await page.getByText("Claude Desktop", { exact: true }).press("Enter");
  await expect(page.getByText(".mcpb", { exact: true })).toBeVisible();
  page.off("request", checkRequest);
  assert.deepEqual(unexpected, []);
  console.log("Connector setup, keyboard example, responsive layout and isolated startup passed.");

  async function checkGuide(url) {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(url);
    const loading = page.getByRole("button", { name: "Loading", exact: true });
    const interactive = page.getByRole("button", { name: "Interactive", exact: true });
    await loading.click();
    await expect(loading).toHaveAttribute("aria-pressed", "true");
    assert.equal(await motion(".stage"), "pliant-knead");
    const animated = page.locator(".stage .pliant-merge");
    const firstFrame = await animated.evaluate((el) => getComputedStyle(el).transform);
    await expect(animated).not.toHaveCSS("transform", firstFrame);
    await interactive.click();
    assert.equal(await motion(".stage"), "none");
    await expect(interactive).toHaveAttribute("aria-pressed", "true");
    await page.locator(".stage .pliant-mark").waitFor();
    await page.evaluate(() => document.fonts.ready);
    await page.mouse.move(0, 0);
    await page.screenshot({ path: "work/brand/guide.png", fullPage: true });
    await page.click("#reverse");
    assert.equal(await page.getAttribute("#download", "download"), "pliant-mark-light.svg");
    const [logo] = await Promise.all([page.waitForEvent("download"), page.click("#wordmark")]);
    assert.equal(logo.suggestedFilename(), "pliant-logo-light.png");
    assert.equal(await logo.failure(), null);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await loading.press("Enter");
    await expect(loading).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#hint")).toContainText("merged frame");
    assert.equal(await motion(".stage"), "none");
    const pose = page.locator(".stage .pliant-merge");
    await expect(pose).not.toHaveCSS("transform", "none");
    await interactive.press("Space");
    await expect(pose).toHaveCSS("transform", "none");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.setViewportSize({ width: 320, height: 720 });
    await page.screenshot({ path: "work/brand/narrow.png", fullPage: true });
    assert(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth &&
          Array.from(document.images).every((img) => img.naturalWidth > 0),
      ),
    );
  }
  await checkGuide(origin(docs) + "/docs/brand.html");
  await page.context().setOffline(true);
  await checkGuide(pathToFileURL("docs/brand.html").href);
  const portable = "work/Pliant Brand Guide.html";
  if (existsSync(portable)) {
    await checkGuide(pathToFileURL(portable).href);
  }
  assert.deepEqual(errors, []);
  console.log("Pliant brand guide, dark background, loading preview and narrow layout passed.");
} finally {
  await browser?.close();
  await docs.close();
  await site.close();
}
