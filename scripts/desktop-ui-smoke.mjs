import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { createServer } from "vite";

const server = await createServer({
  configFile: false,
  logLevel: "error",
  server: { host: "127.0.0.1", port: 0 },
});
let browser;
try {
  await server.listen();
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
  });
  for (const width of [1366, 320]) {
    const mobile = width === 320;
    const page = await browser.newPage({
      viewport: { width, height: 850 },
      hasTouch: mobile,
      reducedMotion: "reduce",
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.setDefaultTimeout(10000);
    // Exercise Copy without changing the system clipboard.
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", {
        value: {
          writeText: async (text) => {
            window.example = text;
          },
        },
      });
    });
    await page.goto(new URL("docs/desktop-ui.html", server.resolvedUrls.local[0]).href, {
      waitUntil: "domcontentloaded",
    });
    await page.locator(".source").first().waitFor();
    assert.equal(await page.locator(".source").count(), 6);
    await page.click("#project-menu-toggle");
    await page.click('#project-menu a[href="#navigation"]');
    assert(await page.locator("#project-menu").isHidden());
    for (const tab of ["build", "studio", "sculpt"]) {
      const button = page.locator(`#${tab}-layout`);
      await button.press("Enter");
      assert.equal(await button.getAttribute("aria-pressed"), "true");
      assert.equal(await page.locator('.workspace-tabs [aria-pressed="true"]').count(), 1);
      assert(await page.locator("#" + (await button.getAttribute("aria-controls"))).isVisible());
    }
    await page.locator("#dimensions > summary").press("Space");
    await page.locator("#dimensions details > summary").press("Enter");
    assert(await page.locator("#dimensions details p").isVisible());
    await page.locator("#camera-options").press("Enter");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    assert.equal(await page.textContent("#view-state"), "Top");
    assert.match(await page.getAttribute("#camera-options", "aria-label"), /Top$/);
    const brush = page.locator('[data-wheel="workspace"] .wheel-toggle');
    await brush.press("Enter");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    assert.equal(await brush.locator(".fluid-caption").textContent(), "Subtract");
    assert.equal(await page.textContent("#active-tool strong"), "Subtract");
    const layer = page.locator('[data-wheel="layer"] .wheel-toggle');
    await layer.press("Enter");
    await page.keyboard.press("ArrowDown");
    assert(await page.locator('[data-wheel-option="rotate"]:focus').count());
    await page.keyboard.press("Escape");
    assert(await page.locator('[data-wheel="layer"] .wheel-toggle:focus').count());
    await page.click("#flip-view");
    assert.equal(await page.getAttribute("#flip-view", "aria-label"), "Flip back");
    await page.click("#fit-options");
    await page.keyboard.press("Escape");
    assert(await page.locator("#fit-options:focus").count());
    await page.click("#fit-options");
    await page.click("#frame-selected");
    assert.equal(await page.textContent("#view-state"), "Fit selected");
    if (mobile) await page.tap("#toggle-layers");
    else await page.click("#toggle-layers");
    assert(await page.locator("#layers-panel").isVisible());
    await page.click(mobile ? "#close-layers" : "#toggle-layers");
    assert(await page.locator("#layers-panel").isHidden());
    await page.click("#undo");
    assert(await page.isDisabled("#undo"));
    await page.click("#redo");
    assert(await page.isDisabled("#redo"));
    await page.click(".primary-action");
    assert.match(await page.textContent("#action-state"), /Create copy/);
    for (const source of await page.locator(".source").all()) {
      await source.locator("summary").click();
      const code = await source.locator("pre").textContent();
      assert(code.trim());
      await source.locator("button").click();
      assert.equal(await page.evaluate(() => window.example), code);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    assert.deepEqual(errors, []);
    await page.close();
    console.log(`Desktop UI standard passed at ${width}px`);
  }
} finally {
  await browser?.close();
  await server.close();
}
